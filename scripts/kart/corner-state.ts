import { makeCar, DT, warmTyres } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { tyre, fw, all } from './cs-sweep';
import * as THREE from 'three';
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const D = 180 / Math.PI;
const variant = process.argv[2] ?? 'base';
const mod = variant === 'new' ? all(tyre(7, 6), fw(0.42)) : () => {};
// steady corner: hold a yaw rate for ay target at 60 km/h with a slow PI
const vs = 60 / 3.6;
for (const ayT of [0.5, 0.8, 1.0, 1.2]) {
  const car = makeCar(cfg, mod);
  car.reset(0, 0, 0, vs);
  warmTyres(car);
  const max = cfg.chassis.maxRoadWheelDeg / D;
  const q = new THREE.Quaternion();
  const loc = (v: THREE.Vector3) => v.clone().applyQuaternion(q.copy(car.quaternion).invert());
  const hold = () => Math.max(0, Math.min(1, (vs - loc(car.velocity).z) * 1.5 + 0.35));
  let delta = 0;
  let ok = true;
  for (let t = 0; t < 8; t += DT) {
    const v = car.velocity.length();
    const want = -Math.min(ayT, 0.2 + t * 0.4) * 9.81 / v;
    const e = want - car.angularVelocity.y;
    delta = Math.max(-max, Math.min(max, delta - e * DT * 0.6));
    car.step(DT, { throttle: hold(), brake: 0, steer: delta / max });
    const lv = loc(car.velocity);
    if (Math.abs(Math.atan2(lv.x, lv.z) * D) > 12) { ok = false; break; }
  }
  const v = car.velocity.length();
  console.log(`\n[${variant}] target ${ayT} g: got ${(Math.abs(car.angularVelocity.y) * v / 9.81).toFixed(2)} g at δ ${(delta * D).toFixed(1)}°${ok ? '' : ' SPUN'}`);
  for (const w of car.wheels as any[]) console.log(`  ${w.name} fz ${w.fz.toFixed(0).padStart(4)} fy ${w.fy.toFixed(0).padStart(5)} fx ${w.fx.toFixed(0).padStart(5)} μ(load) ${w.muY.toFixed(2)} use ${w.circleFraction.toFixed(2)} α ${(w.slipAngleRad * D).toFixed(1)}° peak ${(w.peakSlipAngleRad * D).toFixed(1)}° κ ${w.slipRatio.toFixed(3)} camber ${(w.camberLeftRad * D).toFixed(1)}°`);
}
