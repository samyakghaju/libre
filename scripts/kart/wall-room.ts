/** Where a circuit's barrier colliders stand against its centreline and racing line: per metre of lap, the distance
 *  to the first wall either side (a ray across the road), the edges, and the room the line leaves to the wall.
 *  npx tsx scripts/kart/wall-room.ts <track> [line: f1|gt3|road] [warnBelowM] */
import { readFileSync } from 'node:fs';
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import { trackColliders } from '../../src/lib/sim/track-colliders';
import { WALL_SEGMENT_STRIDE } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import { aiLineOffsetM } from '../../src/lib/sim/speed-profile';
import { loadGlbGeometry } from '../lib/glb-geometry';

const [trackId = 'speedvegas_kart', line = 'gt3', warnA = '1.2'] = process.argv.slice(2);
const raw = JSON.parse(readFileSync(`public/tracks/${trackId}/track_data.json`, 'utf8')) as RawTrackJson;
setActiveTrack(trackId, raw);
const track = getActiveTrackData(1200);
const root = loadGlbGeometry(`public/tracks/${trackId}/${trackId}.glb`);
const segs = trackColliders(root).walls.toBuffers().segments;
const n = segs.length / WALL_SEGMENT_STRIDE;
console.log(`${n} wall segments`);

/** Distance along the ray from (px,pz) in direction (dx,dz) to the first segment it crosses, within maxM */
function ray(px: number, pz: number, dx: number, dz: number, y: number, maxM = 10): number {
  let best = maxM;
  for (let i = 0; i < n; i++) {
    const o = i * WALL_SEGMENT_STRIDE;
    if (y < segs[o + 4] - 1 || y > segs[o + 5] + 1) continue;
    const ax = segs[o], az = segs[o + 1], bx = segs[o + 2], bz = segs[o + 3];
    const ex = bx - ax, ez = bz - az;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((ax - px) * ez - (az - pz) * ex) / den;
    const u = ((ax - px) * dz - (az - pz) * dx) / den;
    if (t > 0 && t < best && u >= 0 && u <= 1) best = t;
  }
  return best;
}

const warn = Number(warnA);
const L = track.totalLengthM;
let lastBad = -10;
for (let s = 0; s < L; s += 1) {
  const sp = track.getSampleAtDistance(s);
  const r = sp.binormal; // right across the road
  const y = sp.position.y;
  const right = ray(sp.position.x, sp.position.z, r.x, r.z, y);
  const left = ray(sp.position.x, sp.position.z, -r.x, -r.z, y);
  const lo = aiLineOffsetM(sp, line as 'gt3');
  // room from the line to the wall on the side the line leans to
  const roomR = right - lo;
  const roomL = left + lo;
  const room = Math.min(roomR, roomL);
  const bad = room < warn;
  if (bad || s % 10 === 0) {
    if (bad && s - lastBad > 1) console.log('---');
    console.log(`s ${s.toFixed(0).padStart(4)} curv ${(sp.curvature).toFixed(3).padStart(7)} hw ${(sp.width / 2).toFixed(2)} wallL ${left.toFixed(2).padStart(5)} wallR ${right.toFixed(2).padStart(5)} dataL ${(sp.wallLeftM ?? NaN).toFixed(2)} dataR ${(sp.wallRightM ?? NaN).toFixed(2)} line ${lo.toFixed(2).padStart(6)} roomL ${roomL.toFixed(2).padStart(5)} roomR ${roomR.toFixed(2).padStart(5)}${bad ? '  <<' : ''}`);
    if (bad) lastBad = s;
  }
}
