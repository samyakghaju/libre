/**
 * The kart through its sim and the steering assist on a real circuit: a key or a stick held into a turn at a held speed.
 * Per 0.1 s: speed, road-wheel angle, lateral g, the inside rear's load, sideslip and surface.
 *   NEXT_PUBLIC_HOSTED_CONTENT=1 npx tsx scripts/kart/assist-probe.ts [track] [s0] [kmh] [key|stick|stick50|wheel<deg>]
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import { createKa100KartSim } from '../../src/lib/sim/kart/Ka100Sim';
import { loadGlbGeometry } from '../lib/glb-geometry';
const [trackId = 'spielberg_inner', s0 = '0', kmh = '50', mode = 'key'] = process.argv.slice(2);
let raw: RawTrackJson;
try { raw = JSON.parse(readFileSync(`public/tracks/${trackId}/track_data.json`, 'utf8')); } catch { raw = JSON.parse(readFileSync(`public/tracks/${trackId.split('_')[0]}/track_data.json`, 'utf8')); }
setActiveTrack(trackId, raw);
const track = getActiveTrackData(1200);
const root = loadGlbGeometry(`public${track.meshUrl}`);
const sim = createKa100KartSim(track, root);
const vs = Number(kmh) / 3.6;
sim.teleportToDistance(Number(s0), vs, 0);
const v = (sim as any).vehicle;
const q = new THREE.Quaternion(), lv = new THREE.Vector3();
const local = () => lv.copy(v.velocity).applyQuaternion(q.copy(v.quaternion).invert());
const DT = 1 / 120;
const max = v.config.chassis.maxRoadWheelDeg;
let integ = 0;
for (let t = 0; t < 4; t += DT) {
  const steering = t > 1;
  const speed = v.velocity.length();
  integ = Math.max(-0.5, Math.min(0.8, integ + (vs - speed) * 0.4 * DT));
  const throttle = Math.max(0, Math.min(1, 0.3 + integ + (t < 1 ? (vs - local().z) * 1.5 : 0)));
  const inp: any = { throttle, brake: 0 };
  if (steering) {
    if (mode === 'key') inp.kbSteer = 1;
    else if (mode === 'stick') inp.padSteer = 1;
    else if (mode === 'stick50') inp.padSteer = 0.5;
    else if (mode.startsWith('wheel')) inp.analogSteer = Number(mode.slice(5)) / max;
  } else if (mode === 'key') inp.kbSteer = 0;
  else if (mode.startsWith('stick')) inp.padSteer = 0;
  sim.step(DT, inp);
  if (Math.round(t / DT) % 12 === 0 && t > 0.9) {
    const l = local();
    const w = v.wheels;
    const steerDeg = (0.5 * (w[0].steerRad + w[1].steerRad) * 180) / Math.PI;
    console.log(
      `${t.toFixed(1)}s v ${(speed * 3.6).toFixed(0)} δ ${steerDeg.toFixed(1)}° ay ${((speed * Math.abs(v.angularVelocity.y)) / 9.81).toFixed(2)} β ${((Math.atan2(l.x, l.z) * 180) / Math.PI).toFixed(1)} ` +
        `Fz ${w.map((x: any) => x.fz.toFixed(0)).join('/')} thr ${throttle.toFixed(2)} ${w.map((x: any) => x.ground.surface?.[0] ?? '?').join('')}`
    );
  }
}
