/**
 * The relay servers' own CPU time for a full field, in this process: the race server (cloudflare/api/race.ts) and a
 * server-relayed room (cloudflare/api/room.ts) with fake sockets and storage, every car sending a realistic state at
 * 20 Hz for a simulated stretch, the server's ticks run on the simulated clock. Reports the CPU milliseconds the
 * object's handlers took per second of racing: its packets in, its ticks (bundles out, race control), split.
 *
 *   npx tsx scripts/online/bench-relay-cpu.ts [cars] [seconds]
 *
 * V8 here as in workerd; the runtime's own socket work (framing, TLS) is not in it.
 */
import { RaceServer } from '../../cloudflare/api/race';
import { RoomServer } from '../../cloudflare/api/room';
import type { Env } from '../../cloudflare/api/types';
import { raceSlot, RACE_COUNTDOWN_MS } from '../../src/lib/net/race-schedule';
import { scheduledRace } from '../../src/lib/net/race-rotation';
import { encodeState, PROTOCOL_VERSION, stateInfoJson } from '../../src/lib/net/wire';
import type { StatePacketFields } from '../../src/lib/net/state-codec';
import { FakeSocket, fakeState } from '../lib/fake-cloudflare';

Object.assign(globalThis, { WebSocketRequestResponsePair: class { constructor(public request: string, public response: string) {} } });

const CARS = Number(process.argv[2] ?? 24);
const SECONDS = Number(process.argv[3] ?? 20);
const HZ = 20;

const statePacket = (id: string, k: number, seq: number, extra: Record<string, unknown>) =>
  ({
    peerId: id, driverCode: 'BOT', teamColorHex: '#3366ff', timestampMs: seq * 50, sendDelayMs: 0.4, seq,
    pos: [100 + k * 40 + seq * 2.5, 1.2, -40], quat: [0, 0, 0, 1], linVel: [50, 0, 0], angVel: [0, 0, 0], steerAngle: 0.05,
    wheelRPMs: [1400, 1400, 1400, 1400], throttle: 1, brake: 0, trackS: 900 + k * 40 + seq * 2.5, speedKmh: 180,
    name: `Bot ${k}`, ...extra,
  }) as unknown as StatePacketFields;

interface Timed {
  inMs: number;
  tickMs: number;
}

async function drive(
  label: string,
  cars: { ws: FakeSocket; id: string; extra: Record<string, unknown> }[],
  send: (ws: FakeSocket, data: ArrayBuffer) => Promise<void>,
  ticks: (() => unknown)[],
  advance: (ms: number) => void,
): Promise<void> {
  const t: Timed = { inMs: 0, tickMs: 0 };
  const steps = SECONDS * HZ;
  for (let s = 0; s < steps; s++) {
    for (let k = 0; k < cars.length; k++) {
      const c = cars[k];
      const p = statePacket(c.id, k, s, c.extra);
      const data = encodeState(p, s % 5 === 0 ? stateInfoJson(p) : undefined);
      const t0 = performance.now();
      await send(c.ws, data);
      t.inMs += performance.now() - t0;
      advance(50 / cars.length);
    }
    for (const c of cars) c.ws.sent.length = 0;
    const t1 = performance.now();
    while (ticks.length > 0) await ticks.shift()!();
    t.tickMs += performance.now() - t1;
  }
  const out = cars.reduce((n, c) => n + c.ws.binaryMessages, 0);
  console.log(
    `${label}: ${cars.length} cars, ${SECONDS} s at ${HZ} Hz: in ${(t.inMs / SECONDS).toFixed(1)} ms/s, ticks ${(t.tickMs / SECONDS).toFixed(1)} ms/s, ` +
      `total ${((t.inMs + t.tickMs) / SECONDS).toFixed(1)} ms of CPU per second; ${(out / SECONDS).toFixed(0)} messages out/s`,
  );
}

async function race(stewardMode: string): Promise<void> {
  const slot = raceSlot(Math.ceil(Date.UTC(2026, 10, 11, 12) / 900_000) + 1, 900);
  // The server's own pick for that race: its circuit and car
  const rules = { race: scheduledRace(slot.index, 900) };
  let now = slot.startsMs - 40_000;
  const ticks: (() => unknown)[] = [];
  const st = fakeState();
  const puts = new Map<string, { n: number; bytes: number }>();
  const put = st.storage.put.bind(st.storage);
  st.storage.put = async <T>(key: string, value: T) => {
    const p = puts.get(key) ?? { n: 0, bytes: 0 };
    p.n++;
    p.bytes += JSON.stringify(value).length;
    puts.set(key, p);
    return put(key, value);
  };
  const server = new RaceServer(st, { STEWARD_MODE: stewardMode } as unknown as Env, () => now, (run) => ticks.push(run));
  const cars: { ws: FakeSocket; id: string; extra: Record<string, unknown> }[] = [];
  for (let k = 0; k < CARS; k++) {
    const ws = new FakeSocket();
    const id = `peer_c${String(k).padStart(2, '0')}`;
    await server.connect(ws, id, `${'t'.repeat(10)}${String(k).padStart(6, '0')}`, slot, String(PROTOCOL_VERSION));
    await server.webSocketMessage(ws, JSON.stringify({ ctl: { type: 'hello', name: `Bot ${k}`, code: 'BOT', color: '#3366ff', vehicle: rules.race.vehicle }, from: id }));
    cars.push({ ws, id, extra: {} });
  }
  now = slot.startsMs - RACE_COUNTDOWN_MS;
  await server.alarm();
  const start = cars[0].ws.sent.map((m) => m.ctl as { type?: string; start?: { id: string; grid: string[] } } | undefined).find((c) => c?.type === 'start')?.start;
  if (!start) throw new Error('no start');
  now = slot.startsMs + 10_000;
  for (const c of cars) c.extra = { vehicle: rules.race.vehicle, trackId: rules.race.trackId, race: { id: start.id, dist: 0, fin: null, best: null } };
  puts.clear();
  await drive(`race server (race control ${stewardMode}, grid ${start.grid.length})`, cars, (ws, d) => server.webSocketMessage(ws, d), ticks, (ms) => (now += ms));
  const calls = cars[0].ws.sent.length;
  console.log(`  storage writes while racing: ${[...puts].map(([k, p]) => `${k} ×${p.n} (${(p.bytes / Math.max(1, p.n) / 1000).toFixed(1)} kB each)`).join(', ') || 'none'}; ${calls}`);
}

async function room(): Promise<void> {
  let now = 1_000_000;
  const ticks: (() => unknown)[] = [];
  const server = new RoomServer(fakeState(), {} as Env, async () => [], () => now, Math.random, (run) => ticks.push(run));
  const cars: { ws: FakeSocket; id: string; extra: Record<string, unknown> }[] = [];
  for (let k = 0; k < CARS; k++) {
    const ws = new FakeSocket();
    const id = `peer_r${String(k).padStart(2, '0')}`;
    await server.connect(k === 0 ? 'host' : 'guest', `${'t'.repeat(10)}${String(k).padStart(6, '0')}`, ws, 'private', PROTOCOL_VERSION);
    await server.webSocketMessage(ws, JSON.stringify({ t: 'join', peerId: id, vehicle: 'lc26' }));
    cars.push({ ws, id, extra: { vehicle: 'lc26' } });
  }
  await drive(`room server (${cars.length} players)`, cars, (ws, d) => server.webSocketMessage(ws, d), ticks, (ms) => (now += ms));
}

void (async () => {
  await room();
  await race('off');
  await race('log');
  await race('enforce');
})();
