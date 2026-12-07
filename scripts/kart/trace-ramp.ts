import { makeCar, DT } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import * as THREE from 'three';
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const kmh = Number(process.argv[2] ?? 50);
const rate = Number(process.argv[3] ?? 0.02);
const vs = kmh / 3.6;
const D = 180 / Math.PI;
const car = makeCar(cfg);
car.reset(0, 0, 0, vs);
const q = new THREE.Quaternion();
const loc = (v: THREE.Vector3) => v.clone().applyQuaternion(q.copy(car.quaternion).invert());
const hold = () => Math.max(0, Math.min(1, (vs - loc(car.velocity).z) * 1.5 + 0.35));
for (let t = 0; t < 1.5; t += DT) car.step(DT, { throttle: hold(), brake: 0, steer: 0 });
const maxSteer = cfg.chassis.maxRoadWheelDeg / D;
let prevV = car.velocity.clone();
let ayF = 0;
let next = 0;
console.log('  t     δ°    ay_g  yaw°/s   β°    αF°   αR°   Fz LF  RF  LR  RR      Fx LR  RR    κ LR    RR   thr');
for (let t = 0; t < 40; t += DT) {
  const delta = Math.min(maxSteer, rate * t);
  const thr = hold();
  car.step(DT, { throttle: thr, brake: 0, steer: delta / maxSteer });
  const a = car.velocity.clone().sub(prevV).divideScalar(DT);
  prevV = car.velocity.clone();
  const al = loc(a);
  ayF += (al.x / 9.81 - ayF) * 0.05;
  const lv = loc(car.velocity);
  const beta = Math.atan2(lv.x, lv.z) * D;
  if (t >= next) {
    next += 0.5 * (0.02 / rate);
    const w = car.wheels;
    console.log(
      [t.toFixed(1).padStart(5), (delta * D).toFixed(2).padStart(6), Math.abs(ayF).toFixed(2).padStart(6), (car.angularVelocity.y * D).toFixed(1).padStart(7), beta.toFixed(1).padStart(6),
        (Math.abs(w[0].slipAngleRad + w[1].slipAngleRad) * 0.5 * D).toFixed(1).padStart(6), (Math.abs(w[2].slipAngleRad + w[3].slipAngleRad) * 0.5 * D).toFixed(1).padStart(6),
        '  ', ...w.map((x) => x.fz.toFixed(0).padStart(4)), '   ', w[2].fx.toFixed(0).padStart(5), w[3].fx.toFixed(0).padStart(5), '  ', w[2].slipRatio.toFixed(3).padStart(6), w[3].slipRatio.toFixed(3).padStart(6), thr.toFixed(2).padStart(5)].join(' ')
    );
  }
  if (Math.abs(beta) > 25 || delta >= maxSteer) break;
}
