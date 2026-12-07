/** Fixed steer at a held speed: one line per 4 ms over 0.5 s after settling (body pitch/roll/heave rates, each wheel's
 *  load, slip angle and spin against the road), to see what the hop is made of.
 *  npx tsx scripts/kart/hop-series.ts <spec> <kmh> <deg> */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
const D = 180 / Math.PI;
const [spec = 'base', kmhA = '30', degA = '12'] = process.argv.slice(2);
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const car = makeCar(cfg, variant(spec));
const vs = Number(kmhA) / 3.6;
const deg = Number(degA);
car.reset(0, 0, 0, vs);
warmTyres(car);
const q = new THREE.Quaternion();
const lv = new THREE.Vector3();
const local = (v: THREE.Vector3) => lv.copy(v).applyQuaternion(q.copy(car.quaternion).invert());
const thr = () => Math.max(0, Math.min(1, (vs - local(car.velocity).z) * 1.5 + 0.35));
const max = cfg.chassis.maxRoadWheelDeg;
let t = 0;
for (; t < 4; t += DT) car.step(DT, { throttle: thr(), brake: 0, steer: (Math.min(1, t / 1) * deg) / max });
const w0 = local(car.angularVelocity.clone()).clone();
for (let i = 0; i < 0.5 / DT; i++) {
  const thv = thr();
  car.step(DT, { throttle: thv, brake: 0, steer: deg / max });
  if (i % 2) continue;
  const e = new THREE.Euler().setFromQuaternion(car.quaternion, 'YXZ');
  const w = local(car.angularVelocity.clone());
  const ws = car.wheels as any[];
  console.log(
    `${(i * DT * 1000).toFixed(0).padStart(4)}ms y ${(car.position.y * 1000).toFixed(1).padStart(6)} vy ${(car.velocity.y * 1000).toFixed(0).padStart(5)} p ${(e.x * D).toFixed(2).padStart(6)} r ${(e.z * D).toFixed(2).padStart(6)} wx ${(w.x * D).toFixed(1).padStart(6)} wz ${(w.z * D).toFixed(1).padStart(6)} yaw ${(w.y * D).toFixed(1).padStart(6)} thr ${thv.toFixed(2)} | fz ${ws.map((x) => x.fz.toFixed(0).padStart(4)).join(' ')} | fy ${ws.map((x) => x.fy.toFixed(0).padStart(5)).join(' ')} | fx ${ws.map((x) => (x.fx ?? 0).toFixed(0).padStart(5)).join(' ')} | sa ${ws.map((x) => ((x.slipAngle ?? 0) * D).toFixed(1).padStart(5)).join(' ')} | sr ${ws.map((x) => (x.slipRatio ?? 0).toFixed(3).padStart(6)).join(' ')}`,
  );
}
void w0;
