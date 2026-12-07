/**
 * The room host's frame cost with 0, 1 and 2 AI drivers (src/lib/sim/room-ai.ts): a host and a guest racing at RISE
 * short (scripts/lib/room-race-harness.ts), the host's whole frame timed (the road, its car, the link, the AI cars and
 * their contact), racing frames only, the first seconds left out. Bundle it: tsx's interop adds ~40 % to the physics.
 *
 *   npx esbuild scripts/online/bench-room-ai.ts --bundle --platform=node --format=esm --outfile=<scratch>/bench-room-ai.mjs \
 *     --banner:js="import { createRequire } from 'module'; const require = createRequire(import.meta.url);"
 *   node <scratch>/bench-room-ai.mjs [seconds]
 */
import { loadCircuit, RoomRaceHarness } from '../lib/room-race-harness';

const TRACK = 'rwanda_official_short';
const RACE_S = Number(process.argv[2] ?? 60);
const WARMUP_S = 8;

const circuit = loadCircuit(TRACK);
if (!circuit) {
  console.log(`SKIP  ${TRACK} isn't here`);
  process.exit(0);
}
const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return { mean, p50: s[Math.floor(s.length * 0.5)] ?? NaN, p95: s[Math.floor(s.length * 0.95)] ?? NaN, max: s[s.length - 1] ?? NaN };
};
const fmt = (v: number) => v.toFixed(2).padStart(6);

console.log(`room host frame cost, ${TRACK}, host + 1 guest, ${RACE_S} s racing (first ${WARMUP_S} s left out), ms per 60 Hz frame`);
console.log('pass  AI   frame mean   p50    p95    max   | AI cars mean   p95 | host car mean | AI made (ms)');
for (const pass of [1, 2]) {
  for (const n of pass === 1 ? [0, 1, 2] : [2, 1, 0]) {
    const h = new RoomRaceHarness(circuit.track, circuit.root, { trackId: TRACK, vehicle: 'lc26', aiDrivers: n, laps: 5, guest: true });
    h.startRace(500);
    const frames = Math.round(RACE_S * 60);
    for (let i = 0; i < frames; i++) h.step();
    const skip = WARMUP_S * 60;
    const f = stats(h.hostFrameMs.slice(skip));
    const ai = stats(h.aiMs.slice(skip));
    const car = stats(h.hostCarMs.slice(skip));
    console.log(
      `  ${pass}    ${n}   ${fmt(f.mean)}   ${fmt(f.p50)} ${fmt(f.p95)} ${fmt(f.max)}   | ${n === 0 ? '     -      -' : `${fmt(ai.mean)} ${fmt(ai.p95)}`} | ${fmt(car.mean)}        | ${n === 0 ? '-' : fmt(h.roomAi.lastBuildMs)}`,
    );
  }
}
