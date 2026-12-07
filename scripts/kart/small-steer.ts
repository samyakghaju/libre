import { makeCar, DT } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import * as THREE from 'three';
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const D = 180 / Math.PI;
const vs = 50 / 3.6;
for (const open of [false, true]) {
  const car = makeCar(cfg, (c) => { if (open) (c.differential as any) = { type: 'Open', settings: { power: 0, coast: 0, preload: 0, friction_faces: 1, power_ramp_deg: 45, coast_ramp_deg: 45 } }; });
  car.reset(0, 0, 0, vs);
  const q = new THREE.Quaternion();
  const loc = (v: THREE.Vector3) => v.clone().applyQuaternion(q.copy(car.quaternion).invert());
  const hold = () => Math.max(0, Math.min(1, (vs - loc(car.velocity).z) * 1.5 + 0.35));
  const max = cfg.chassis.maxRoadWheelDeg / D;
  for (let t = 0; t < 4; t += DT) car.step(DT, { throttle: hold(), brake: 0, steer: t < 1 ? 0 : (2 / D) / max });
  const w = car.wheels;
  const lv = loc(car.velocity);
  console.log(open ? 'OPEN' : 'LOCKED', 'yaw', (car.angularVelocity.y * D).toFixed(2), '°/s  β', (Math.atan2(lv.x, lv.z) * D).toFixed(2));
  for (const x of w) console.log(`  ${x.name} steer ${(x.steerRad * D).toFixed(2)} toe ${(x.toeRad * D).toFixed(2)} compl ${(x.complianceRad * D).toFixed(2)} twist ${(x.twistSteerRad * D).toFixed(2)} α ${(x.slipAngleRad * D).toFixed(2)} fy ${x.fy.toFixed(0)} fx ${x.fx.toFixed(0)} fz ${x.fz.toFixed(0)} κ ${x.slipRatio.toFixed(4)} mz ${x.mz.toFixed(1)}`);
}
