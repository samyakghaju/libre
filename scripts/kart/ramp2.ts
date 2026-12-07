/**
 * Steer up, then down, at a held speed: per 0.5° of road-wheel angle the lateral g, yaw gain, the inside rear's load,
 * the fronts' and rears' grip use (circle fraction) and slip angles. Marks the inside rear's lift and the g step across it.
 *   npx tsx scripts/kart/ramp2.ts <variant> <kmh> [maxDeg] [degPerS]
 */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { VARIANTS } from './variants';

const D = 180 / Math.PI;
const q = new THREE.Quaternion();
const lv = new THREE.Vector3();
export function ramp2(variant: string, kmh: number, maxDeg = 20, rate = 1, quiet = false) {
  const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
  const car = makeCar(cfg, VARIANTS[variant]);
  const vs = kmh / 3.6;
  car.reset(0, 0, 0, vs);
  warmTyres(car);
  const local = () => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
  const thr = () => Math.max(0, Math.min(1, (vs - local().z) * 1.5 + 0.35));
  for (let t = 0; t < 1.5; t += DT) car.step(DT, { throttle: thr(), brake: 0, steer: 0 });
  const maxSteer = cfg.chassis.maxRoadWheelDeg / D;
  const T = (2 * maxDeg) / rate;
  type Row = { d: number; up: boolean; ay: number; yawG: number; inR: number; cfF: number; cfR: number; aF: number; aR: number; beta: number; v: number };
  const rows: Row[] = [];
  let acc: any = null;
  let bin = -1;
  let liftUp = NaN;
  let liftCfF = NaN;
  let liftD = NaN;
  let spun = false;
  const ayHist: number[] = [];
  for (let t = 0; t < T; t += DT) {
    const up = t < T / 2;
    const dDeg = up ? rate * t : rate * (T - t);
    car.step(DT, { throttle: thr(), brake: 0, steer: dDeg / D / maxSteer });
    const l = local();
    const v = Math.hypot(l.x, l.z);
    const r = Math.abs(car.angularVelocity.y);
    const ay = (v * r) / 9.81;
    ayHist.push(ay);
    const w = car.wheels as any[];
    const beta = Math.abs(Math.atan2(l.x, l.z) * D);
    if (beta > 15) {
      spun = true;
      break;
    }
    if (up && Number.isNaN(liftUp) && w[3].fz < 10) {
      liftUp = ay;
      liftD = dDeg;
      liftCfF = 0.5 * (w[0].circleFraction + w[1].circleFraction);
    }
    const b = Math.floor(dDeg / 0.5) + (up ? 0 : 1000);
    if (b !== bin) {
      if (acc && acc.n) rows.push({ d: acc.d / acc.n, up: acc.up, ay: acc.ay / acc.n, yawG: (acc.r / acc.n) * D / Math.max(0.1, acc.d / acc.n), inR: acc.inR / acc.n, cfF: acc.cfF / acc.n, cfR: acc.cfR / acc.n, aF: acc.aF / acc.n, aR: acc.aR / acc.n, beta: acc.beta / acc.n, v: acc.v / acc.n });
      acc = { n: 0, d: 0, up, ay: 0, r: 0, inR: 0, cfF: 0, cfR: 0, aF: 0, aR: 0, beta: 0, v: 0 };
      bin = b;
    }
    acc.n++;
    acc.d += dDeg;
    acc.ay += ay;
    acc.r += r;
    acc.inR += w[3].fz;
    acc.cfF += 0.5 * (w[0].circleFraction + w[1].circleFraction);
    acc.cfR += 0.5 * (w[2].circleFraction + w[3].circleFraction);
    acc.aF += 0.5 * Math.abs(w[0].slipAngleRad + w[1].slipAngleRad) * D;
    acc.aR += 0.5 * Math.abs(w[2].slipAngleRad + w[3].slipAngleRad) * D;
    acc.beta += beta;
    acc.v += v;
  }
  const best = Math.max(...rows.map((r) => r.ay));
  // the g step across the lift: the largest rise in 0.3 s
  let step = 0;
  const n = Math.round(0.3 / DT);
  for (let i = n; i < ayHist.length / 2; i++) step = Math.max(step, ayHist[i] - ayHist[i - n]);
  if (!quiet) {
    console.log(`${variant} ${kmh} km/h: best ${best.toFixed(2)} g, lift ${liftUp.toFixed(2)} g at δ ${liftD.toFixed(1)}° (front use ${liftCfF.toFixed(2)}), max 0.3 s rise ${step.toFixed(2)} g${spun ? ', SPUN' : ''}`);
    console.log('  δ°   dir  ay g  yaw°/s/° inRearN  useF  useR  αF°   αR°   β°   v');
    for (const r of rows)
      if (Math.abs(r.d - Math.round(r.d)) < 0.3 || r.d < 3)
        console.log(`  ${r.d.toFixed(1).padStart(4)} ${r.up ? 'up ' : 'dn '}  ${r.ay.toFixed(2)}  ${r.yawG.toFixed(1).padStart(5)}  ${r.inR.toFixed(0).padStart(5)}   ${r.cfF.toFixed(2)}  ${r.cfR.toFixed(2)}  ${r.aF.toFixed(1).padStart(4)}  ${r.aR.toFixed(1).padStart(4)}  ${r.beta.toFixed(1).padStart(4)}  ${(r.v * 3.6).toFixed(0)}`);
  }
  return { best, liftUp, liftD, liftCfF, step, spun, rows };
}
if (process.argv[1]?.endsWith('ramp2.ts')) {
  const [v = 'base', k = '50', m = '20', r = '1'] = process.argv.slice(2);
  ramp2(v, Number(k), Number(m), Number(r));
}
