/** As the sideslip grows in a fixed-steer run (slow speed-holding throttle): each tyre's slip angle over its peak, use
 *  and load. npx tsx scripts/kart/peak-check.ts <spec> <kmh> <deg> */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
const [spec = 'base', k = '50', d = '8'] = process.argv.slice(2);
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const car = makeCar(cfg, variant(spec));
const vs = Number(k) / 3.6;
car.reset(0, 0, 0, vs);
warmTyres(car);
const q = new THREE.Quaternion(), lv = new THREE.Vector3();
const local = () => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
const max = cfg.chassis.maxRoadWheelDeg;
let thr0 = 0, integ = 0, lastB = -1;
console.log('  t    β°   thr  | α/αpeak LF RF LR RR    | use LF RF LR RR       | Fz LF RF LR RR');
for (let t = 0; t < 4; t += DT) {
  const hold = Math.max(0, Math.min(1, (vs - local().z) * 1.5 + 0.35));
  if (t < 0.2) thr0 += (hold - thr0) * 0.05;
  if (t >= 0.2) integ = Math.max(-0.3, Math.min(0.7, integ + (vs - car.velocity.length()) * 0.25 * DT));
  const th = t < 0.2 ? hold : Math.max(0, Math.min(1, thr0 + integ));
  car.step(DT, { throttle: th, brake: 0, steer: (Math.min(1, t / 0.5) * Number(d)) / max });
  const l = local();
  const b = Math.abs(Math.atan2(l.x, l.z) * 57.3);
  const w = car.wheels as any[];
  if (b > lastB + 1 || (Math.round(t / DT) % 100 === 0 && b < 1)) {
    lastB = Math.max(lastB, Math.floor(b));
    console.log(t.toFixed(2).padStart(5), b.toFixed(1).padStart(5), th.toFixed(2), ' |', w.map((x) => (Math.abs(x.slipAngleRad) / Math.max(1e-4, x.peakSlipAngleRad)).toFixed(2)).join(' '), ' |', w.map((x) => x.circleFraction.toFixed(2)).join(' '), ' |', w.map((x) => x.fz.toFixed(0).padStart(4)).join(''));
  }
  if (b > 15) break;
}
