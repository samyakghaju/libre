/**
 * Track limits judge a tyre by its whole tread: a car is off the track only once no tyre touches it (the standard
 * four-wheels-off rule), not once every tyre's centre is past the edge.
 *
 * On VIR, Oschersleben and Chang (the circuits a player found too strict), at spots round the lap where the road ends
 * in a plain edge, the GT3 is slid outward across it:
 *   - with the centres of the tyres nearest the track 5 cm past the edge (part of their tread still on it) the car is
 *     on the track, although every tyre's centre is off it;
 *   - with them 45 cm past (the whole tread past the edge) it is off the track;
 *   - a car well inside is on the track.
 *
 *   npx tsx scripts/verify/verify-tread-limits.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import { setActiveTrack, getActiveTrackData, type RawTrackJson } from '../../src/lib/track-data';
import { VEHICLE_MODELS } from '../../src/lib/cars/vehicle-models';
import { createGroundHit } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import { loadGlbGeometry, trackModelFiles } from '../lib/glb-geometry';

const H = 1 / 120;
const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? `: ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

for (const id of ['vir', 'oschersleben', 'chang']) {
  const path = `public/tracks/${id}/track_data.json`;
  if (!existsSync(path)) {
    console.log(`  [SKIP] ${id}: no ${path}`);
    continue;
  }
  const raw = JSON.parse(readFileSync(path, 'utf8')) as RawTrackJson;
  setActiveTrack(id, raw);
  const track = getActiveTrackData(1200);
  const files = trackModelFiles(track);
  if (!existsSync(files.path) || (files.shared && !existsSync(files.shared))) {
    console.log(`  [SKIP] ${id}: no ${files.path}`);
    continue;
  }
  const car = VEHICLE_MODELS['amg-gt3'].createSim(track, loadGlbGeometry(files.path, files.shared)) as any;
  const ground = car.vehicle.getGround();
  const hit = createGroundHit();
  const halfTrack = 0.5 * car.vehicle.config.chassis.trackWidthFront;
  /** Where the track ends on one side: the first 0.5 m outward the table does not count as the track (NaN past a kerb) */
  const edgeAt = (s: number, side: number): number => {
    const q = track.getSampleAtDistance(s);
    const b = q.binormal;
    let run = 0;
    let lastValid = '';
    for (let lat = 0; lat <= q.width / 2 + 8; lat += 0.05) {
      const x = q.position.x + b.x * lat * side;
      const z = q.position.z + b.z * lat * side;
      if (ground.query(x, z, q.position.y + b.y * lat * side + 3, hit) && hit.props.validTrack) {
        run = 0;
        lastValid = hit.surface;
      } else if ((run += 0.05) >= 0.5) return lastValid === 'road' ? lat - run + 0.05 : NaN;
    }
    return NaN;
  };
  /** The car at s, the centres of its tyres nearest the track d past the edge, settled: [game's verdict, every tyre's centre off] */
  const place = (s: number, side: number, edge: number, d: number): [boolean, boolean] => {
    car.teleportToDistance(s, 1, side * (edge + d + halfTrack));
    for (let k = 0; k < 12; k++) car.step(H, { throttle: 0, brake: 0, steering: 0 });
    const centresOff = car.vehicle.wheels.every((w: any) => !w.grounded || !w.ground.props.validTrack);
    return [Boolean(car.telemetry.offTrack), centresOff];
  };
  let spots = 0;
  const onAtTread: string[] = [];
  const offPast: string[] = [];
  const onInside: string[] = [];
  let centresOffAtTread = 0;
  for (let s = 100; s < track.totalLengthM - 100 && spots < 12; s += 157) {
    for (const side of [-1, 1]) {
      // A plain edge along the car's length (no kerb starting or ending under it), taken where it is innermost
      const along = [-2, -1.2, 0, 1.2, 2].map((ds) => edgeAt(s + ds, side));
      if (!along.every((e) => e > 0)) continue;
      const edge = Math.min(...along);
      if (Math.max(...along) - edge > 0.1) continue;
      spots++;
      const tag = `${s}${side < 0 ? 'L' : 'R'}`;
      const [offInside] = place(s, side, edge, -0.6);
      if (offInside) onInside.push(tag);
      const [offTread, centresOff] = place(s, side, edge, 0.05);
      if (centresOff) centresOffAtTread++;
      if (offTread) onAtTread.push(tag);
      const [offWhole] = place(s, side, edge, 0.45);
      if (!offWhole) offPast.push(tag);
    }
  }
  console.log(`${id}: ${spots} spots with a plain road edge`);
  check(`${id}: at least 6 spots`, spots >= 6, `${spots}`);
  check(`${id}: a car with its tyres nearest the track 0.6 m inside the edge is on the track`, onInside.length === 0, onInside.join(' '));
  check(`${id}: the inner tyres' centres 5 cm past the edge (every centre off at most spots): still on the track`,
    onAtTread.length === 0 && centresOffAtTread >= spots / 2, `${onAtTread.join(' ')} centres off at ${centresOffAtTread}/${spots}`);
  check(`${id}: the whole tread 45 cm past the edge: off the track`, offPast.length === 0, offPast.join(' '));
}

console.log(failures.length ? `\n${failures.length} check(s) failed: ${failures.join(', ')}` : '\nAll tread track-limit checks passed.');
process.exit(failures.length ? 1 : 0);
