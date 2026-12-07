/**
 * Load test of the online relays: bot clients with the game's own codec against a local `wrangler dev` (Miniflare),
 * each sending a realistic car state at 20 Hz, as the game does to a server. Measures messages and bytes a second in
 * and out, per client and in all, the end-to-end delay (every bot runs on this machine's clock, so a packet's stamp
 * against its arrival is its trip), and the CPU the local runtime (workerd) used meanwhile.
 *
 *   npx wrangler dev --local --port 8799 --var RACE_SLOT_S:60      (in another shell; never --remote)
 *   npx tsx scripts/online/load-mp-relay.ts race 24 [seconds] [base] [--contacts]
 *   npx tsx scripts/online/load-mp-relay.ts room 24 [seconds] [base]
 *
 * --contacts: race control works hard. The cars drive in pairs a few metres apart and every car reports a contact with
 * its pair's other car twice a second from lights out, so race control looks at an incident on every pair every few
 * seconds and calls them (run wrangler with `--var STEWARD_MODE:enforce` too for its penalties and the result's tallies).
 *
 * race: the bots enter the next scheduled race (a 60 s slot: up to a minute's wait for its grid), then drive.
 * room: a host and guests on a room code, over its room server's sockets only (no WebRTC here): past 8 cars the room
 * server says so and passes the cars on. Bundles are read here without the codec's helper, so the script also runs
 * against a build from before them (whose server sends one message per car).
 */
import { execSync } from 'node:child_process';
import { decodeState, encodeState, PROTOCOL_VERSION, stateInfoJson, StateInfoMemory } from '../../src/lib/net/wire';
import type { StatePacketFields } from '../../src/lib/net/state-codec';
import { RACE_SCHEDULE_VERSION } from '../../src/lib/net/race-schedule';

const CONTACTS = process.argv.includes('--contacts');
const [mode = 'race', carsArg = '24', secondsArg = '20', base = 'http://localhost:8799'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const CARS = Number(carsArg);
const SECONDS = Number(secondsArg);
const HZ = 20;
const wsBase = base.replace(/^http/, 'ws');
const token = () => Array.from({ length: 32 }, () => 'abcdef0123456789'[Math.floor(Math.random() * 16)]).join('');

/** A binary message's state packets: a bundle's (marker 0xFB, version, count, then length + bytes each), or itself */
function packetsOf(data: ArrayBuffer): Uint8Array[] {
  const bytes = new Uint8Array(data);
  if (bytes[0] !== 0xfb) return [bytes];
  const v = new DataView(data);
  const out: Uint8Array[] = [];
  let o = 3;
  for (let i = 0; i < bytes[2]; i++) {
    const len = v.getUint16(o, true);
    out.push(bytes.subarray(o + 2, o + 2 + len));
    o += 2 + len;
  }
  return out;
}

/** The CPU seconds the local Workers runtime has used so far (all its processes) */
function workerdCpuS(): number {
  try {
    const out = execSync('ps -A -o cputime=,comm=', { encoding: 'utf8' });
    let total = 0;
    for (const line of out.split('\n')) {
      if (!/workerd/.test(line)) continue;
      const t = line.trim().split(/\s+/)[0];
      const parts = t.split(':').map(Number);
      total += parts.reduce((acc, p) => acc * 60 + p, 0);
    }
    return total;
  } catch {
    return NaN;
  }
}

interface Bot {
  id: string;
  ws: WebSocket;
  seq: number;
  sentMsgs: number;
  sentBytes: number;
  gotMsgs: number;
  gotBytes: number;
  gotCars: number;
  delays: number[];
  memory: StateInfoMemory;
  raceId?: string;
  vehicle?: string;
  trackId?: string;
  started: boolean;
  /** Told the race is full: the circuit's grid seats fewer cars than the bots (grid-slots.ts `raceSeatsOn`) */
  full?: boolean;
  relay?: string;
  /** A race's lights out (this machine's clock is the local server's): held on the grid until then, as a car is */
  lightsOutMs?: number;
  timer?: ReturnType<typeof setInterval>;
}

let measuring = false;
/** Race control's calls the bots heard while measuring, by kind */
const callsHeard = new Map<string, number>();

/** A bot's socket, tried again a few seconds later while the Worker's per-address limit (30 sockets a minute) says no */
async function newBot(id: string, url: string, onText: (bot: Bot, msg: Record<string, unknown>) => void): Promise<Bot> {
  for (let tries = 0; ; tries++) {
    try {
      return await openBot(id, url, onText);
    } catch (err) {
      if (tries >= 20) throw err;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

function openBot(id: string, url: string, onText: (bot: Bot, msg: Record<string, unknown>) => void): Promise<Bot> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    const bot: Bot = { id, ws, seq: 0, sentMsgs: 0, sentBytes: 0, gotMsgs: 0, gotBytes: 0, gotCars: 0, delays: [], memory: new StateInfoMemory(), started: false };
    ws.onopen = () => resolve(bot);
    ws.onerror = (e) => reject(e);
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        if (!measuring) {
          // Still learn the slow fields
          for (const p of packetsOf(ev.data)) {
            const d = decodeState(p, bot.memory);
            if (d.ok && d.info) bot.memory.set(d.packet.peerId as string, d.info);
          }
          return;
        }
        bot.gotMsgs++;
        bot.gotBytes += ev.data.byteLength;
        const now = Date.now();
        for (const p of packetsOf(ev.data)) {
          const d = decodeState(p, bot.memory);
          if (!d.ok) continue;
          if (d.info) bot.memory.set(d.packet.peerId as string, d.info);
          bot.gotCars++;
          bot.delays.push(now - (d.packet.timestampMs as number));
        }
        return;
      }
      if (typeof ev.data !== 'string' || ev.data === 'pong') return;
      try {
        onText(bot, JSON.parse(ev.data));
      } catch {
        // Not JSON
      }
    };
  });
}

function startDriving(bot: Bot): void {
  if (bot.timer) return;
  let lastInfo = -Infinity;
  // Spread along the road, 40 m apart, as a field is once it has left the grid (race control sees no contact); with
  // --contacts in pairs 4 m apart, each car reporting a touch with the other twice a second
  const n = Number(bot.id.slice(-2));
  const gap = CONTACTS ? 40 * Math.floor(n / 2) + 4 * (n % 2) : 40 * n;
  const other = `${bot.id.slice(0, -2)}${String(n ^ 1).padStart(2, '0')}`;
  let moved = 0;
  let lastContact = -Infinity;
  const tick = () => {
    const now = Date.now();
    bot.seq++;
    if (CONTACTS && bot.raceId && bot.lightsOutMs !== undefined && now >= bot.lightsOutMs && now - lastContact >= 500 && bot.ws.readyState === WebSocket.OPEN) {
      lastContact = now;
      bot.ws.send(JSON.stringify({ ctl: { type: 'contact', id: bot.raceId, other, t: now, closing: 6 }, from: bot.id }));
    }
    // Still on the grid before the lights: the same spot, at a standstill
    const rolling = bot.lightsOutMs === undefined || now >= bot.lightsOutMs;
    const s = rolling ? moved++ : 0;
    const p = {
      peerId: bot.id, driverCode: 'BOT', teamColorHex: '#3366ff', timestampMs: now, sendDelayMs: 0.4, seq: bot.seq,
      pos: [100 + gap + s * 2.5, 1.2, -40 + Math.sin(s / 20) * 8], quat: [0, Math.sin(s / 40) * 0.3, 0, 0.95], linVel: rolling ? [49.8, 0.1, 3.2] : [0, 0, 0],
      angVel: [0.01, 0.12, 0], steerAngle: 0.07, wheelRPMs: [1420, 1421, 1415, 1416], throttle: 0.92, brake: 0, trackS: 900 + gap + s * 2.5,
      speedKmh: rolling ? 181.4 : 0, name: `Load bot ${bot.id.slice(-2)}`, vehicle: bot.vehicle, trackId: bot.trackId,
      ...(bot.raceId ? { race: { id: bot.raceId, dist: 900 + gap + s * 2.5, fin: null, best: null } } : {}),
    } as unknown as StatePacketFields;
    const withInfo = now - lastInfo >= 250;
    if (withInfo) lastInfo = now;
    const buf = encodeState(p, withInfo ? stateInfoJson(p) : undefined);
    if (bot.ws.readyState !== WebSocket.OPEN) return;
    bot.ws.send(buf);
    if (measuring) {
      bot.sentMsgs++;
      bot.sentBytes += buf.byteLength;
    }
  };
  // Each bot on a phase of its own, as real players are
  setTimeout(() => {
    tick();
    bot.timer = setInterval(tick, 1000 / HZ);
  }, Math.random() * (1000 / HZ));
}

const pct = (xs: number[], q: number) => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

async function measure(bots: Bot[], label: string): Promise<void> {
  // A second to settle, then the window
  await new Promise((r) => setTimeout(r, 1500));
  const cpu0 = workerdCpuS();
  const t0 = Date.now();
  measuring = true;
  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  measuring = false;
  const dt = (Date.now() - t0) / 1000;
  const cpu1 = workerdCpuS();
  const sum = (f: (b: Bot) => number) => bots.reduce((a, b) => a + f(b), 0);
  const delays = bots.flatMap((b) => b.delays);
  console.log(`\n${label}: ${bots.length} clients, ${dt.toFixed(1)} s, protocol ${PROTOCOL_VERSION}`);
  console.log(`  in to the server   ${(sum((b) => b.sentMsgs) / dt).toFixed(0)} messages/s, ${(sum((b) => b.sentBytes) / dt / 1000).toFixed(1)} kB/s`);
  console.log(`  out of the server  ${(sum((b) => b.gotMsgs) / dt).toFixed(0)} messages/s, ${(sum((b) => b.gotBytes) / dt / 1000).toFixed(1)} kB/s, ${(sum((b) => b.gotCars) / dt).toFixed(0)} car states/s`);
  console.log(`  per client         up ${(sum((b) => b.sentBytes) / dt / bots.length / 1000).toFixed(2)} kB/s (${(sum((b) => b.sentMsgs) / dt / bots.length).toFixed(1)} msg/s), down ${(sum((b) => b.gotBytes) / dt / bots.length / 1000).toFixed(2)} kB/s (${(sum((b) => b.gotMsgs) / dt / bots.length).toFixed(1)} msg/s)`);
  console.log(`  end to end delay   p50 ${pct(delays, 0.5)} ms, p95 ${pct(delays, 0.95)} ms, p99 ${pct(delays, 0.99)} ms, max ${pct(delays, 1)} ms`);
  console.log(`  workerd CPU        ${Number.isFinite(cpu1 - cpu0) ? ((cpu1 - cpu0) / dt).toFixed(3) : '?'} s per second (every workerd process: the runtime's sockets and HTTP too)`);
  if (callsHeard.size > 0) console.log(`  race control       ${[...callsHeard].map(([k, v]) => `${k} ${(v / bots.length).toFixed(0)}`).join(', ')} calls (as each car heard them)`);
}

async function race(): Promise<void> {
  const bots: Bot[] = [];
  const onText = (bot: Bot, msg: Record<string, unknown>) => {
    const ctl = msg.ctl as Record<string, unknown> | undefined;
    if (msg.t === 'full') bot.full = true;
    else if (msg.t && msg.t !== 'welcome') console.log(`${bot.id}: ${JSON.stringify(msg).slice(0, 160)}`);
    if (ctl?.type === 'steward' && measuring) {
      const kind = (ctl.call as { kind?: string } | undefined)?.kind ?? '?';
      callsHeard.set(kind, (callsHeard.get(kind) ?? 0) + 1);
    }
    if (ctl?.type === 'lobby') {
      const settings = (ctl.lobby as { settings: { vehicle?: string; trackId?: string } }).settings;
      if (!bot.vehicle) {
        bot.vehicle = settings.vehicle;
        bot.trackId = settings.trackId;
        bot.ws.send(JSON.stringify({ ctl: { type: 'hello', name: `Load bot ${bot.id.slice(-2)}`, code: 'BOT', color: '#3366ff', vehicle: settings.vehicle, trackId: settings.trackId, proto: PROTOCOL_VERSION }, from: bot.id }));
      }
    } else if (ctl?.type === 'start') {
      const start = ctl.start as { id: string; lightsStartHostMs: number; holdMs: number; startType?: string };
      bot.raceId = start.id;
      bot.lightsOutMs = start.startType === 'rolling' ? start.lightsStartHostMs : start.lightsStartHostMs + 5000 + start.holdMs;
      bot.started = true;
      startDriving(bot);
    }
  };
  // Every bot in the same race: start early in a slot's entry window (entries close 35 s before its lights)
  const slotMs = (((await (await fetch(`${base}/api/config`)).json()) as { raceSlotS: number }).raceSlotS ?? 60) * 1000;
  for (;;) {
    const now = Date.now();
    const startsMs = Math.ceil((now + 35_000) / slotMs) * slotMs;
    if (startsMs - 35_000 - now > Math.min(30_000, slotMs / 2)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  for (let i = 0; i < CARS; i++) {
    const id = `peer_load${String(i).padStart(2, '0')}`;
    bots.push(await newBot(id, `${wsBase}/api/races/next?peer=${id}&token=${token()}&v=${PROTOCOL_VERSION}&sched=${RACE_SCHEDULE_VERSION}&vehicle=`, onText));
  }
  // As the game: a clock ping every 2 s (a car silent at the grid's making has gone)
  const pinger = setInterval(() => {
    for (const b of bots) if (b.ws.readyState === WebSocket.OPEN) b.ws.send(JSON.stringify({ ctl: { type: 'ping', t0: Date.now() }, from: b.id, to: 'race_server' }));
  }, 2000);
  console.log(`${bots.length} bots in the next race; waiting for its grid…`);
  const t0 = Date.now();
  while (!bots.every((b) => b.started || b.full)) {
    if (Date.now() - t0 > 120_000) throw new Error(`no start: ${bots.filter((b) => b.started).length} started`);
    await new Promise((r) => setTimeout(r, 200));
  }
  const seated = bots.filter((b) => b.started);
  if (seated.length < bots.length) console.log(`${bots.length - seated.length} bots told the race is full (${bots[0].trackId}): ${seated.length} race`);
  const lightsOut = bots[0].lightsOutMs ?? Date.now();
  console.log(`grid made; lights out in ${((lightsOut - Date.now()) / 1000).toFixed(0)} s`);
  while (Date.now() < lightsOut + 1000) await new Promise((r) => setTimeout(r, 200));
  await measure(seated, `scheduled race, ${seated.length} cars on ${seated[0].trackId}${CONTACTS ? ', contacts reported' : ''}`);
  clearInterval(pinger);
  for (const b of bots) {
    clearInterval(b.timer);
    b.ws.close();
  }
}

async function room(): Promise<void> {
  const code = `L${Math.random().toString(36).slice(2, 7).toUpperCase()}`.slice(0, 6);
  const bots: Bot[] = [];
  const onText = (bot: Bot, msg: Record<string, unknown>) => {
    if (msg.t === 'welcome') {
      bot.relay = msg.relay as string;
      bot.ws.send(JSON.stringify({ t: 'join', peerId: bot.id, vehicle: 'lc26' }));
    } else if (msg.t === 'relay') {
      bot.relay = msg.mode as string;
    } else if (msg.t === 'full' || msg.t === 'nohost' || msg.t === 'taken' || msg.t === 'error') {
      console.log(`${bot.id}: ${JSON.stringify(msg)}`);
    }
  };
  for (let i = 0; i < CARS; i++) {
    const id = `peer_room${String(i).padStart(2, '0')}`;
    const url = i === 0 ? `${wsBase}/api/rooms/${code}?role=host&token=${token()}&v=${PROTOCOL_VERSION}` : `${wsBase}/api/rooms/${code}?role=guest&token=${token()}&v=${PROTOCOL_VERSION}`;
    const bot = await newBot(id, url, onText);
    bot.vehicle = 'lc26';
    bot.trackId = 'rwanda_official_short';
    bots.push(bot);
    await new Promise((r) => setTimeout(r, 30));
  }
  await new Promise((r) => setTimeout(r, 500));
  const relays = bots.map((b) => b.relay);
  console.log(`room ${code}: ${bots.length} players, relay ${[...new Set(relays)].join('/')}`);
  for (const b of bots) startDriving(b);
  await measure(bots, `server-relayed room, ${bots.length} players`);
  for (const b of bots) {
    clearInterval(b.timer);
    b.ws.close();
  }
}

(mode === 'room' ? room() : race())
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
