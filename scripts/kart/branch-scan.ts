/** The three-wheel branch: turn in to δ1 at a frozen straight-line throttle, unwind to δ2 once the inside rear drops
 *  under 50 N, hold 2.5 s. Per δ2: mean g, lift share and sideslip of the last second.
 *  npx tsx scripts/kart/branch-scan.ts <spec> <kmh> <δ1> <δ2 ...> */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
export function branch(spec: string, kmh: number, d1: number, d2: number) {
  const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
  const car = makeCar(cfg, variant(spec));
  const vs = kmh / 3.6;
  car.reset(0, 0, 0, vs);
  warmTyres(car);
  const q = new THREE.Quaternion(), lv = new THREE.Vector3();
  const local = () => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
  const max = cfg.chassis.maxRoadWheelDeg;
  let thr0 = 0, integ = 0, unwindAt = Infinity, n = 0, ay = 0, lift = 0, beta = 0, spun = false, v = 0;
  const T = 5;
  for (let t = 0; t < T; t += DT) {
    const hold = Math.max(0, Math.min(1, (vs - local().z) * 1.5 + 0.35));
    if (t < 0.2) thr0 += (hold - thr0) * 0.05;
    // A slow driver's throttle: the straight-line value plus a slow integral on the speed (the path's), no quick term
    const speed = car.velocity.length();
    if (t >= 0.2) integ = Math.max(-0.3, Math.min(0.7, integ + (vs - speed) * 0.25 * DT));
    const th = t < 0.2 ? hold : Math.max(0, Math.min(1, thr0 + integ));
    const d = t < 0.5 ? (t / 0.5) * d1 : t < unwindAt ? d1 : t < unwindAt + 0.3 ? d1 + ((t - unwindAt) / 0.3) * (d2 - d1) : d2;
    car.step(DT, { throttle: th, brake: 0, steer: d / max });
    const w = car.wheels as any[];
    if (unwindAt === Infinity && w[3].fz < 50 && t > 0.3) unwindAt = t;
    if (unwindAt === Infinity && t > 2.5) break;
    const l = local();
    const b = Math.atan2(l.x, l.z) * 57.3;
    if (Math.abs(b) > 15) { spun = true; break; }
    if (t > T - 1) { n++; ay += (Math.hypot(l.x, l.z) * Math.abs(car.angularVelocity.y)) / 9.81; lift += w[3].fz < 10 ? 1 : 0; beta += b; v += Math.hypot(l.x, l.z) * 3.6; }
  }
  const m = Math.max(1, n);
  return { lifted: unwindAt < Infinity, ay: ay / m, lift: lift / m, beta: beta / m, spun, v: v / m };
}
if (process.argv[1]?.endsWith('branch-scan.ts')) {
  const [spec, k, d1, ...d2s] = process.argv.slice(2);
  const out = d2s.map((d2) => { const r = branch(spec, Number(k), Number(d1), Number(d2)); return `${d2}°: ${r.spun ? 'SPIN' : !r.lifted ? 'no lift' : `${r.ay.toFixed(2)}g up ${(r.lift * 100).toFixed(0)}% β ${r.beta.toFixed(1)} ${r.v.toFixed(0)}km/h`}`; });
  console.log(`${spec} ${k} km/h turn-in ${d1}° →`, out.join(' | '));
}
