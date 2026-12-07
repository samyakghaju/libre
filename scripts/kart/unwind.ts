/** Turn in to δ1 (lifts the rear), then unwind to δ2 and hold: does the kart settle on three wheels?
 *  npx tsx scripts/kart/unwind.ts <spec> <kmh> <δ1> <δ2> */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
const [spec = 'base', k = '50', d1s = '8', d2s = '5.5'] = process.argv.slice(2);
const [d1, d2] = [Number(d1s), Number(d2s)];
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const car = makeCar(cfg, variant(spec));
const vs = Number(k) / 3.6;
car.reset(0, 0, 0, vs);
warmTyres(car);
const q = new THREE.Quaternion(), lv = new THREE.Vector3();
const local = () => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
const max = cfg.chassis.maxRoadWheelDeg;
// THR=hold (speed hold, default), freeze (the straight-line throttle), close (that, then shut at the rear's lift)
const MODE = process.env.THR ?? 'hold';
let thr0 = 0, lifted = false;
const throttle = (t: number) => {
  const hold = Math.max(0, Math.min(1, (vs - local().z) * 1.5 + 0.35));
  if (t < 0.2) { thr0 += (hold - thr0) * 0.05; return hold; }
  if (MODE === 'hold') return hold;
  if (MODE === 'close' && lifted) return 0;
  return thr0;
};
// UNW=rr: start the unwind when the inside rear drops under 50 N (else at 1.0 s)
let unwindAt = process.env.UNW === 'rr' ? Infinity : 1.0;
const delta = (t: number) => (t < 0.5 ? (t / 0.5) * d1 : t < unwindAt ? d1 : t < unwindAt + 0.3 ? d1 + ((t - unwindAt) / 0.3) * (d2 - d1) : d2);
for (let t = 0, i = 0; t < 4; t += DT, i++) {
  const th = throttle(t);
  car.step(DT, { throttle: th, brake: 0, steer: delta(t) / max });
  if ((car.wheels[3] as any).fz < 10 && t > 0.3) lifted = true;
  if (unwindAt === Infinity && (car.wheels[3] as any).fz < 50 && t > 0.3) unwindAt = t;
  const l = local();
  const beta = Math.atan2(l.x, l.z) * 57.3;
  if (i % Number(process.env.EVERY ?? 100) === 0 || Math.abs(beta) > 15) {
    const w = car.wheels as any[];
    console.log(`${t.toFixed(1)}s δ ${delta(t).toFixed(1)} ay ${((Math.hypot(l.x, l.z) * Math.abs(car.angularVelocity.y)) / 9.81).toFixed(2)} β ${beta.toFixed(1)} RR ${w[3].fz.toFixed(0)} RF ${w[1].fz.toFixed(0)} use F ${((w[0].circleFraction + w[1].circleFraction) / 2).toFixed(2)} LR ${w[2].circleFraction.toFixed(2)} v ${(Math.hypot(l.x, l.z) * 3.6).toFixed(0)} thr ${th.toFixed(2)} LRfx ${w[2].fx.toFixed(0)}`);
    if (Math.abs(beta) > 15) { console.log('SPIN'); break; }
  }
}
