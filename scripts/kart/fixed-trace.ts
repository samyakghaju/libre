/** Fixed steer at a held speed, per-wheel state every 0.04 s. npx tsx scripts/kart/fixed-trace.ts <spec> <kmh> <deg> [settleS] */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
const [spec = 'base', k = '70', d = '10', s = '4'] = process.argv.slice(2);
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const car = makeCar(cfg, variant(spec));
const vs = Number(k) / 3.6;
car.reset(0, 0, 0, vs);
warmTyres(car);
const q = new THREE.Quaternion();
const lv = new THREE.Vector3();
const local = () => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
const thr = () => Math.max(0, Math.min(1, (vs - local().z) * 1.5 + 0.35));
const max = cfg.chassis.maxRoadWheelDeg;
const D = 180 / Math.PI;
let t = 0;
for (; t < Number(s); t += DT) car.step(DT, { throttle: thr(), brake: 0, steer: (Math.min(1, t / 1) * Number(d)) / max });
console.log(' t     ay    yaw°/s  β°   | Fz LF RF LR RR        | use LF RF LR RR      | α° LF RF LR RR       | twist° tempF tempR');
for (let i = 0; i < 40; i++) {
  for (let j = 0; j < 20; j++, t += DT) car.step(DT, { throttle: thr(), brake: 0, steer: Number(d) / max });
  const l = local();
  const w = car.wheels as any[];
  const ay = (Math.hypot(l.x, l.z) * Math.abs(car.angularVelocity.y)) / 9.81;
  console.log(
    t.toFixed(2), ay.toFixed(2).padStart(5), (car.angularVelocity.y * D).toFixed(1).padStart(7), (Math.atan2(l.x, l.z) * D).toFixed(1).padStart(5), '|',
    w.map((x) => x.fz.toFixed(0).padStart(4)).join(' '), '|', w.map((x) => x.circleFraction.toFixed(2)).join(' '), '|',
    w.map((x) => (x.slipAngleRad * D).toFixed(1).padStart(5)).join(''), '|', (((car as any).twistRad ?? (car as any).torsionTwistRad ?? 0) * D).toFixed(2),
    w[0].surfaceTempC.toFixed(0), w[2].surfaceTempC.toFixed(0)
  );
}
