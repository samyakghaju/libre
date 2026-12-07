import { makeCar, DT, warmTyres } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { tyre, fw, all } from './cs-sweep';
import * as THREE from 'three';
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const D = 180 / Math.PI;
const mod = process.argv[2] === 'new' ? all(tyre(7, 6), fw(0.42)) : () => {};
const ayT = Number(process.argv[3] ?? 0.8);
const fixedDeg = process.argv[4] !== undefined ? Number(process.argv[4]) : NaN;
const vs = 60 / 3.6;
const car = makeCar(cfg, mod);
car.reset(0, 0, 0, vs);
warmTyres(car);
const max = cfg.chassis.maxRoadWheelDeg / D;
const q = new THREE.Quaternion();
const loc = (v: THREE.Vector3) => v.clone().applyQuaternion(q.copy(car.quaternion).invert());
const hold = () => Math.max(0, Math.min(1, (vs - loc(car.velocity).z) * 1.5 + 0.35));
let delta = 0;
let next = 0;
for (let t = 0; t < 8; t += DT) {
  const v = car.velocity.length();
  const want = -Math.min(ayT, 0.2 + t * 0.4) * 9.81 / v;
  const e = want - car.angularVelocity.y;
  delta = Number.isFinite(fixedDeg) ? (Math.min(1, t) * fixedDeg) / D : Math.max(-max, Math.min(max, delta - e * DT * 0.6));
  car.step(DT, { throttle: hold(), brake: 0, steer: delta / max });
  if (t > 6 && t >= next) {
    next = t + 0.01;
    const e3 = new THREE.Euler().setFromQuaternion(car.quaternion, 'YXZ');
    console.log(`t ${t.toFixed(2)} δ ${(delta * D).toFixed(2)} yaw ${(car.angularVelocity.y * D).toFixed(1)} pitch ${(e3.x * D).toFixed(2)} roll ${(e3.z * D).toFixed(2)} y ${(car.position.y * 1000).toFixed(1)}mm  fz ${car.wheels.map((w) => w.fz.toFixed(0).padStart(4)).join(' ')}  fy ${car.wheels.map((w) => w.fy.toFixed(0).padStart(5)).join(' ')}`);
  }
}
