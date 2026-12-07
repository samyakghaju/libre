/**
 * A room host's upload in a direct (WebRTC) room: N players, everyone sending its state at the game's rate, the host
 * passing them on. Counts what the host's data channels send over a few seconds: messages and bytes a second, and the
 * bytes on the wire with each message's packet overhead (IPv4 + UDP + DTLS + SCTP, about 85 bytes).
 *
 *   npx tsx scripts/online/bench-room-upload.ts [players ...]
 *
 * The channels are plain objects and the clock is the script's: the numbers are the game's own sends, not a network's.
 * Runs against any build of multiplayer-sync.ts (it only uses its public update and its channel handlers), so the
 * same script measures a build before bundling and after.
 */
import { MultiplayerSyncManager } from '../../src/lib/sim/multiplayer-sync';
import { encodeState, PROTOCOL_VERSION, stateInfoJson } from '../../src/lib/net/wire';
import type { StatePacketFields } from '../../src/lib/net/state-codec';
import { carPhysicsVersion } from '../../src/lib/sim/lap-types';

/** IPv4 20 + UDP 8 + DTLS record ~29 + SCTP common header 12 + DATA chunk 16 */
const WIRE_OVERHEAD_BYTES = 85;
const SECONDS = 5;
const HZ = 60;

interface FakeChannel {
  label: string;
  readyState: 'open';
  sent: number[];
  send(d: string | ArrayBuffer): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
}
const channel = (label: string): FakeChannel => ({
  label,
  readyState: 'open',
  sent: [],
  send(d) {
    if (d instanceof ArrayBuffer) this.sent.push(d.byteLength);
  },
  close() {},
  onopen: null,
  onclose: null,
  onmessage: null,
});

function run(players: number) {
  let now = 10_000;
  const host = new MultiplayerSyncManager({ clock: () => now });
  host.hostLocal();
  const i = host as unknown as {
    rtcPeers: Map<string, unknown>;
    bindDataChannel(id: string, dc: FakeChannel): void;
    bindControlChannel(e: unknown, ctl: FakeChannel): void;
  };
  const guests = Array.from({ length: players - 1 }, (_, k) => {
    const entry = { remoteId: `room_guest_${k}`, pc: { close() {}, onconnectionstatechange: null }, dc: channel('f1-telemetry'), ctl: channel('f1-control') };
    i.rtcPeers.set(entry.remoteId, entry);
    i.bindDataChannel(entry.remoteId, entry.dc);
    i.bindControlChannel(entry, entry.ctl);
    const id = `peer_g${k}`;
    entry.ctl.onmessage?.({ data: JSON.stringify({ ctl: { type: 'hello', name: `Guest ${k}`, code: 'GST', color: '#ff0000', proto: PROTOCOL_VERSION, sim: carPhysicsVersion('lc26'), ai: true }, from: id }) });
    return { id, entry, seq: 0 };
  });
  const fields = (peerId: string, seq: number, t: number) =>
    ({
      peerId, driverCode: 'GST', teamColorHex: '#ff0000', timestampMs: t, seq, pos: [100 + seq, 1, 50], quat: [0, 0.2, 0, 0.98],
      linVel: [50, 0, 3], angVel: [0, 0.1, 0], steerAngle: 0.05, wheelRPMs: [1400, 1400, 1400, 1400], throttle: 0.9, brake: 0,
      trackS: 1200 + seq, speedKmh: 180, name: peerId, vehicle: 'lc26', trackId: 'rwanda_official_short',
      race: { id: 'r1', dist: 1200 + seq, fin: null, best: 81_234 },
    }) as unknown as StatePacketFields;
  const own = { driverCode: 'HST', teamColorHex: '#ffffff', pos: [0, 1, 0], quat: [0, 0, 0, 1], linVel: [50, 0, 0], angVel: [0, 0, 0], steerAngle: 0, wheelRPMs: [1400, 1400, 1400, 1400], throttle: 1, brake: 0, trackS: 100, speedKmh: 180 };
  const frames = SECONDS * HZ;
  let infoEvery = 0;
  for (let f = 0; f < frames; f++) {
    now += 1000 / HZ;
    // Each guest's packet arrives (the slow fields every 250 ms, as the game sends them)
    const withInfo = infoEvery++ % 15 === 0;
    for (const g of guests) {
      const p = fields(g.id, g.seq++, now);
      g.entry.dc.onmessage?.({ data: encodeState(p, withInfo ? stateInfoJson(p) : undefined) });
    }
    host.update(now, own as unknown as Parameters<MultiplayerSyncManager['update']>[1]);
  }
  const sends = guests.flatMap((g) => g.entry.dc.sent);
  const msgs = sends.length / SECONDS;
  const bytes = sends.reduce((a, b) => a + b, 0) / SECONDS;
  const wire = bytes + msgs * WIRE_OVERHEAD_BYTES;
  return { players, msgs, bytes, wire };
}

const counts = process.argv.slice(2).map(Number).filter((n) => n >= 2);
console.log(`protocol ${PROTOCOL_VERSION}: a room host's upload, direct (WebRTC), every car at ${HZ} Hz`);
console.log('players  messages/s   payload kB/s   on the wire Mbit/s');
for (const n of counts.length > 0 ? counts : [4, 8, 16, 24]) {
  const r = run(n);
  console.log(`${String(r.players).padStart(7)}  ${r.msgs.toFixed(0).padStart(10)}  ${(r.bytes / 1000).toFixed(1).padStart(13)}  ${((r.wire * 8) / 1e6).toFixed(2).padStart(19)}`);
}
