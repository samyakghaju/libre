/** Steady state at fixed steer angles, each from a fresh start: mean lateral g (± spread), inside rear load and lift
 *  share, front grip use, yaw gain. npx tsx scripts/kart/ss-curve.ts <spec> [kmh ...] */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
const D = 180 / Math.PI;
export function ssPoint(spec: string, kmh: number, deg: number, rampS = 1) {
  const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
  const car = makeCar(cfg, variant(spec));
  const vs = kmh / 3.6;
  car.reset(0, 0, 0, vs);
  warmTyres(car);
  const q = new THREE.Quaternion();
  const lv = new THREE.Vector3();
  const local = () => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
  const thr = () => Math.max(0, Math.min(1, (vs - local().z) * 1.5 + 0.35));
  const max = cfg.chassis.maxRoadWheelDeg;
  let n = 0, ay = 0, ay2 = 0, inR = 0, lifted = 0, useF = 0, useR = 0, r = 0, beta = 0;
  let spun = false;
  for (let t = 0; t < 4.5; t += DT) {
    car.step(DT, { throttle: thr(), brake: 0, steer: (Math.min(1, t / rampS) * deg) / max });
    const l = local();
    const b = Math.atan2(l.x, l.z) * D;
    if (Math.abs(b) > 15) { spun = true; break; }
    if (t < 2.5) continue;
    const w = car.wheels as any[];
    const a = (Math.hypot(l.x, l.z) * Math.abs(car.angularVelocity.y)) / 9.81;
    n++; ay += a; ay2 += a * a; inR += w[3].fz; lifted += w[3].fz < 10 ? 1 : 0;
    useF += 0.5 * (w[0].circleFraction + w[1].circleFraction); useR += 0.5 * (w[2].circleFraction + w[3].circleFraction);
    r += Math.abs(car.angularVelocity.y); beta += Math.abs(b);
  }
  const m = Math.max(1, n);
  return { deg, ay: ay / m, sd: Math.sqrt(Math.max(0, ay2 / m - (ay / m) ** 2)), inR: inR / m, lift: lifted / m, useF: useF / m, useR: useR / m, yawG: (r / m) * D / deg, beta: beta / m, spun };
}
const DEGS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 17, 20, 24, 28];
export function ssCurve(spec: string, kmh: number) {
  const out = [];
  for (const d of DEGS) {
    const p = ssPoint(spec, kmh, d);
    out.push(p);
    if (p.spun) break;
  }
  return out;
}
if (process.argv[1]?.endsWith('ss-curve.ts')) {
  const [spec = 'base', ...ks] = process.argv.slice(2);
  for (const k of ks.length ? ks.map(Number) : [30, 50, 70]) {
    const c = ssCurve(spec, k);
    console.log(`${spec} ${k} km/h (neutral yaw gain ${((k / 3.6 / 1.05)).toFixed(1)} °/s/°)`);
    console.log('  δ°: ' + c.map((p) => String(p.deg).padStart(5)).join(''));
    console.log('  ay: ' + c.map((p) => (p.spun ? ' SPIN' : p.ay.toFixed(2).padStart(5))).join(''));
    console.log('  ±:  ' + c.map((p) => p.sd.toFixed(2).padStart(5)).join(''));
    console.log('  RR: ' + c.map((p) => p.inR.toFixed(0).padStart(5)).join(''));
    console.log('  up%:' + c.map((p) => (p.lift * 100).toFixed(0).padStart(5)).join(''));
    console.log('  uF: ' + c.map((p) => p.useF.toFixed(2).padStart(5)).join(''));
    console.log('  uR: ' + c.map((p) => p.useR.toFixed(2).padStart(5)).join(''));
    console.log('  yG: ' + c.map((p) => p.yawG.toFixed(1).padStart(5)).join(''));
  }
}
