/** The verify's yaw-rate driver on a corner: throttle held at its straight-line value (freeze) or holding speed (hold).
 *  npx tsx scripts/kart/corner-loop.ts <spec> <kmh> <g> [hold|freeze] */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar } from './probe-kart-feel';
import { variant } from './variants';
const [spec = 'base', ks = '60', gs = '1.5', mode = 'freeze'] = process.argv.slice(2);
const kmh = Number(ks), g = Number(gs);
const car = makeCar(KA100_KART_CONFIG as unknown as CarPhysicsConfig, variant(spec));
const vs = kmh / 3.6;
car.reset(0, 0, 0, vs);
const hold = () => Math.max(0, Math.min(1, (vs - car.velocity.length()) * 2 + 0.5));
let thr0 = 0;
for (let t = 0; t < 1; t += DT) { const h = hold(); thr0 += (h - thr0) * 0.01; car.step(DT, { throttle: h, brake: 0, steer: 0 }); }
const q = new THREE.Quaternion(), lv = new THREE.Vector3();
let integ = 0;
const out: string[] = [];
for (let t = 0, i = 0; t < 8; t += DT, i++) {
  const v = car.velocity.length();
  const target = Math.min(g, 0.3 + t * 0.3);
  const e = (target * 9.81) / Math.max(1, v) + car.angularVelocity.y;
  integ = Math.max(-1, Math.min(1, integ + e * DT * 1.5));
  const steer = Math.max(-1, Math.min(1, 0.6 * e + integ));
  const thr = mode === 'hold' ? hold() : thr0;
  car.step(DT, { throttle: thr, brake: 0, steer });
  lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
  const beta = (Math.atan2(lv.x, lv.z) * 180) / Math.PI;
  const w = car.wheels as any[];
  if (i % 100 === 0 || Math.abs(beta) > 15) out.push(`${t.toFixed(1)}s ay ${(Math.abs(car.angularVelocity.y * v) / 9.81).toFixed(2)} δ ${(steer * KA100_KART_CONFIG.chassis.maxRoadWheelDeg).toFixed(1)} β ${beta.toFixed(1)} RR ${w[3].fz.toFixed(0)} RF ${w[1].fz.toFixed(0)} v ${(v * 3.6).toFixed(0)} thr ${thr.toFixed(2)} T ${w.map((x) => x.surfaceTempC.toFixed(0)).join('/')}`);
  if (Math.abs(beta) > 15) { out.push('SPIN'); break; }
}
console.log(`${spec} ${kmh} km/h ${g} g ${mode} (straight-line throttle ${thr0.toFixed(2)})\n  ` + out.join('\n  '));
