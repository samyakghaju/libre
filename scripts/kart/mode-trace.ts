/** Every 2 ms for 0.3 s at fixed steer: wheel loads, front steer and slip, body rates. */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
const [spec = 'base', k = '30', d = '5', every = '3'] = process.argv.slice(2);
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const car = makeCar(cfg, variant(spec));
const vs = Number(k) / 3.6;
car.reset(0, 0, 0, vs);
warmTyres(car);
const q = new THREE.Quaternion();
const lv = new THREE.Vector3();
const local = (v: THREE.Vector3) => lv.copy(v).applyQuaternion(q.copy(car.quaternion).invert());
const max = cfg.chassis.maxRoadWheelDeg;
const D = 180 / Math.PI;
const thr = () => Math.max(0, Math.min(1, (vs - local(car.velocity).z) * 1.5 + 0.35));
let t = 0;
for (; t < 4; t += DT) car.step(DT, { throttle: thr(), brake: 0, steer: (Math.min(1, t / 1) * Number(d)) / max });
console.log('  ms   Fz LF  RF  LR  RR |  fy LF  RF  LR  RR | steer LF RF | α LF  RF   LR   RR | p r y °/s (body x pitch, z roll, y yaw)');
for (let i = 0; i < 150; i++) {
  car.step(DT, { throttle: thr(), brake: 0, steer: Number(d) / max });
  t += DT;
  if (i % Number(every)) continue;
  const w = car.wheels as any[];
  const av = local(car.angularVelocity.clone());
  console.log(
    String(i * 2).padStart(4), w.map((x) => x.fz.toFixed(0).padStart(4)).join(''), '|', w.map((x) => x.fy.toFixed(0).padStart(5)).join(''), '|',
    (w[0].steerRad * D).toFixed(2), (w[1].steerRad * D).toFixed(2), '|', w.map((x) => (x.slipAngleRad * D).toFixed(1).padStart(5)).join(''), '|',
    (av.x * D).toFixed(0).padStart(4), (av.z * D).toFixed(0).padStart(4), (av.y * D).toFixed(1).padStart(6)
  );
}
