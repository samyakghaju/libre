/** Step steer and lift-off for variants. npx tsx scripts/kart/transient.ts <spec> ... */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres, stepSteer } from './probe-kart-feel';
import { variant } from './variants';
const D = 180 / Math.PI;
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
function liftOff(spec: string, kmh: number, deg: number) {
  const car = makeCar(cfg, variant(spec));
  const vs = kmh / 3.6;
  car.reset(0, 0, 0, vs);
  warmTyres(car);
  const q = new THREE.Quaternion(), lv = new THREE.Vector3();
  const local = () => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
  const max = cfg.chassis.maxRoadWheelDeg;
  for (let t = 0; t < 3; t += DT) car.step(DT, { throttle: Math.max(0, Math.min(1, (vs - local().z) * 1.5 + 0.35)), brake: 0, steer: (Math.min(1, t / 0.5) * deg) / max });
  const r0 = Math.abs(car.angularVelocity.y);
  let rMax = r0, bMax = 0;
  for (let t = 0; t < 1; t += DT) {
    car.step(DT, { throttle: 0, brake: 0, steer: deg / max });
    rMax = Math.max(rMax, Math.abs(car.angularVelocity.y));
    const l = local();
    bMax = Math.max(bMax, Math.abs(Math.atan2(l.x, l.z) * D));
  }
  return { gain: ((rMax - r0) / r0) * 100, bMax };
}
for (const spec of process.argv.slice(2)) {
  const out: string[] = [];
  for (const [k, d] of [[50, 4], [50, 10], [70, 3], [70, 8]] as const) {
    const s = stepSteer(cfg, k, d, variant(spec));
    out.push(`${k}/${d}°: ${s.ay.toFixed(2)}g t63 ${(s.t63 * 1000).toFixed(0)}ms os ${s.overshootPct.toFixed(0)}%`);
  }
  for (const [k, d] of [[50, 10], [70, 8]] as const) {
    const l = liftOff(spec, k, d);
    out.push(`lift ${k}/${d}°: yaw +${l.gain.toFixed(0)}% β ${l.bMax.toFixed(1)}°`);
  }
  console.log(spec.padEnd(44), out.join(' | '));
}
