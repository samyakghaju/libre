/** Fixed steer, held speed: per-wheel load, lateral force, force/load and use, averaged over the last 1.5 s.
 *  npx tsx scripts/kart/axle-share.ts <spec> <kmh> <deg> */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
const [spec = 'base', k = '30', d = '12'] = process.argv.slice(2);
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const car = makeCar(cfg, variant(spec));
const vs = Number(k) / 3.6;
car.reset(0, 0, 0, vs);
warmTyres(car);
const q = new THREE.Quaternion(), lv = new THREE.Vector3();
const local = () => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
const max = cfg.chassis.maxRoadWheelDeg;
const acc = { fz: [0, 0, 0, 0], fy: [0, 0, 0, 0], fx: [0, 0, 0, 0], use: [0, 0, 0, 0], muY: [0, 0, 0, 0], n: 0, ay: 0, beta: 0, thr: 0 };
for (let t = 0; t < 4; t += DT) {
  const thr = Math.max(0, Math.min(1, (vs - local().z) * 1.5 + 0.35));
  car.step(DT, { throttle: thr, brake: 0, steer: (Math.min(1, t / 1) * Number(d)) / max });
  const l = local();
  if (Math.abs(Math.atan2(l.x, l.z)) > 15 / 57.3) { console.log('SPIN at', t.toFixed(2)); break; }
  if (t < 2.5) continue;
  const w = car.wheels as any[];
  acc.n++;
  acc.ay += (Math.hypot(l.x, l.z) * Math.abs(car.angularVelocity.y)) / 9.81;
  acc.beta += Math.atan2(l.x, l.z) * 57.3;
  acc.thr += thr;
  w.forEach((x, i) => { acc.fz[i] += x.fz; acc.fy[i] += x.fy; acc.fx[i] += x.fx; acc.use[i] += x.circleFraction; acc.muY[i] += x.muY; });
}
const n = Math.max(1, acc.n);
const a = (x: number[]) => x.map((v) => (v / n).toFixed(0).padStart(6)).join('');
const b = (x: number[]) => x.map((v) => (v / n).toFixed(2).padStart(6)).join('');
console.log(`${spec} ${k} km/h δ${d}: ay ${(acc.ay / n).toFixed(2)} g β ${(acc.beta / n).toFixed(1)}° thr ${(acc.thr / n).toFixed(2)}`);
console.log('      LF    RF    LR    RR');
console.log('Fz ' + a(acc.fz));
console.log('Fy ' + a(acc.fy));
console.log('Fx ' + a(acc.fx));
console.log('muY' + b(acc.muY));
console.log('use' + b(acc.use));
const fyF = (acc.fy[0] + acc.fy[1]) / n, fyR = (acc.fy[2] + acc.fy[3]) / n;
console.log(`front Fy share ${(fyF / (fyF + fyR) * 100).toFixed(0)} %  front Fz share ${((acc.fz[0] + acc.fz[1]) / (acc.fz.reduce((x, y) => x + y)) * 100).toFixed(0)} %`);
