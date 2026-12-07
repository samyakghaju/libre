/**
 * Handling probe for the kart against other cars, on flat ground at 500 Hz:
 *  - steer ramp at a steady speed: lateral g against road-wheel angle, the limit, the slip angles there, inside rear lift
 *  - step steer: how fast the yaw rate and lateral g build (10–90 % rise, overshoot)
 *  - lift-off mid-corner: the yaw kick
 *
 *   npx tsx scripts/kart/probe-kart-feel.ts [ka100|liana|gt3|934] ...
 */
import { FlatGroundQuery } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import { VehiclePhysics } from '../../src/lib/sim/f12026-car/VehiclePhysics';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import { SUZUKI_LIANA_CONFIG } from '../../src/lib/sim/road/SuzukiLianaConfig';
import { AMG_GT3_CONFIG } from '../../src/lib/sim/gt3/AmgGt3Config';
import { PORSCHE_934_RSR_CONFIG } from '../../src/lib/sim/classic/Porsche934RsrConfig';
import * as THREE from 'three';

const CARS: Record<string, CarPhysicsConfig> = {
  ka100: KA100_KART_CONFIG as unknown as CarPhysicsConfig,
  liana: SUZUKI_LIANA_CONFIG as unknown as CarPhysicsConfig,
  gt3: AMG_GT3_CONFIG as unknown as CarPhysicsConfig,
  '934': PORSCHE_934_RSR_CONFIG as unknown as CarPhysicsConfig,
};
export const DT = 1 / 500;
const flat = new FlatGroundQuery(0);
const D = 180 / Math.PI;
const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : 'n/a');

/** KART_TYRE_C: one temperature for every tyre, or "front,rear" (°C) */
const TYRE_C = String(process.env.KART_TYRE_C ?? 75).split(',').map(Number);
export const START_TYRE_C = TYRE_C[0];
export function warmTyres(car: VehiclePhysics, c0?: number): void {
  for (const [i, w] of (car.wheels as any[]).entries()) {
    const c = c0 ?? (i < 2 ? TYRE_C[0] : TYRE_C[TYRE_C.length - 1]);
    w.surfaceTempC = c;
    w.coreTempC = c;
    w.bandTempsC = [c, c, c];
    w.bandCarcassTempsC = [c, c, c];
    w.bandCoreTempsC = [c, c, c];
    w.gasTempC = c;
    w.rimTempC = c;
    if (w.circumferentialTempsC) w.circumferentialTempsC.fill(c);
  }
}
export function makeCar(cfg: CarPhysicsConfig, mod?: (c: CarPhysicsConfig) => void): VehiclePhysics {
  const c = structuredClone(cfg);
  mod?.(c);
  return new VehiclePhysics({ ground: flat, config: c, airDensity: 1.225 });
}
const q = new THREE.Quaternion();
const lv = new THREE.Vector3();
/** Body-frame velocity: x left/right, z forward */
const localVel = (car: VehiclePhysics) => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
const sideslipDeg = (car: VehiclePhysics) => {
  const v = localVel(car);
  return Math.atan2(v.x, v.z) * D;
};
const holdThrottle = (car: VehiclePhysics, vMs: number) => Math.max(0, Math.min(1, (vMs - localVel(car).z) * 1.5 + 0.35));

/** Settle at speed going straight */
function rolling(cfg: CarPhysicsConfig, vMs: number, mod?: (c: CarPhysicsConfig) => void) {
  const car = makeCar(cfg, mod);
  car.reset(0, 0, 0, vMs);
  warmTyres(car);
  for (let t = 0; t < 1.5; t += DT) car.step(DT, { throttle: holdThrottle(car, vMs), brake: 0, steer: 0 });
  return car;
}

/** Slow steer ramp at a held speed: lateral g (the body's real lateral acceleration, filtered) against the road-wheel
 * angle until the body slides past 12° of sideslip or the lock ends */
export function steerRamp(cfg: CarPhysicsConfig, kmh: number, rateRadS = 0.02, mod?: (c: CarPhysicsConfig) => void) {
  const vs = kmh / 3.6;
  const car = rolling(cfg, vs, mod);
  const maxSteer = cfg.chassis.maxRoadWheelDeg / D;
  let best = { ay: 0, deltaDeg: 0, aF: 0, aR: 0, rearInFz: 0, beta: 0 };
  let liftAt = NaN;
  let ayAt1deg = NaN;
  let ayAt2deg = NaN;
  let ayF = 0;
  let prev = car.velocity.clone();
  const acc = new THREE.Vector3();
  let spun = false;
  for (let t = 0; t < 60; t += DT) {
    const delta = Math.min(maxSteer, rateRadS * t);
    car.step(DT, { throttle: holdThrottle(car, vs), brake: 0, steer: delta / maxSteer });
    acc.copy(car.velocity).sub(prev).divideScalar(DT).applyQuaternion(q.copy(car.quaternion).invert());
    prev.copy(car.velocity);
    ayF += (Math.abs(acc.x) / 9.81 - ayF) * 0.02;
    const ay = ayF;
    const dDeg = delta * D;
    if (Number.isNaN(ayAt1deg) && dDeg >= 1) ayAt1deg = ay;
    if (Number.isNaN(ayAt2deg) && dDeg >= 2) ayAt2deg = ay;
    // Steering right (+): the right wheels (1, 3) are inside
    const inRear = car.wheels[3];
    if (Number.isNaN(liftAt) && inRear.fz < 10) liftAt = ay;
    if (ay > best.ay)
      best = {
        ay,
        deltaDeg: dDeg,
        aF: Math.abs(0.5 * (car.wheels[0].slipAngleRad + car.wheels[1].slipAngleRad)) * D,
        aR: Math.abs(0.5 * (car.wheels[2].slipAngleRad + car.wheels[3].slipAngleRad)) * D,
        rearInFz: inRear.fz,
        beta: sideslipDeg(car),
      };
    if (Math.abs(sideslipDeg(car)) > 12) {
      spun = true;
      break;
    }
    if (delta >= maxSteer || localVel(car).z < vs * 0.6) break;
  }
  return { ...best, liftAt, ayAt1deg, ayAt2deg, spun };
}

/** Step steer to a road-wheel angle in 0.05 s: rise times of the yaw rate and lateral g */
export function stepSteer(cfg: CarPhysicsConfig, kmh: number, deltaDeg: number, mod?: (c: CarPhysicsConfig) => void) {
  const vs = kmh / 3.6;
  const car = rolling(cfg, vs, mod);
  const maxSteer = cfg.chassis.maxRoadWheelDeg / D;
  const r: number[] = [];
  for (let t = 0; t < 3; t += DT) {
    const delta = (Math.min(1, t / 0.05) * deltaDeg) / D;
    car.step(DT, { throttle: holdThrottle(car, vs), brake: 0, steer: delta / maxSteer });
    r.push(Math.abs(car.angularVelocity.y));
  }
  const ss = r.slice(-250).reduce((a, b) => a + b, 0) / 250;
  const peak = Math.max(...r);
  const tAt = (frac: number) => r.findIndex((x) => x >= frac * ss) * DT;
  return {
    yawSS: ss,
    gainPerDeg: ss / deltaDeg,
    t10: tAt(0.1),
    t63: tAt(0.63),
    t90: tAt(0.9),
    overshootPct: ((peak - ss) / ss) * 100,
    ay: (ss * vs) / 9.81,
  };
}

/** Lift-off at 85 % of the limit: the yaw rate's rise in the half second after the throttle closes */
export function liftOff(cfg: CarPhysicsConfig, kmh: number, deltaDeg: number) {
  const vs = kmh / 3.6;
  const car = rolling(cfg, vs);
  const maxSteer = cfg.chassis.maxRoadWheelDeg / D;
  for (let t = 0; t < 3; t += DT) car.step(DT, { throttle: holdThrottle(car, vs), brake: 0, steer: Math.min(1, t / 0.5) * (deltaDeg / D / maxSteer) });
  const r0 = Math.abs(car.angularVelocity.y);
  const b0 = sideslipDeg(car);
  let rMax = r0;
  let bMax = Math.abs(b0);
  for (let t = 0; t < 0.6; t += DT) {
    car.step(DT, { throttle: 0, brake: 0, steer: deltaDeg / D / maxSteer });
    rMax = Math.max(rMax, Math.abs(car.angularVelocity.y));
    bMax = Math.max(bMax, Math.abs(sideslipDeg(car)));
  }
  return { yawGainPct: ((rMax - r0) / r0) * 100, beta0: Math.abs(b0), betaMax: bMax };
}

if (process.argv[1]?.endsWith('probe-kart-feel.ts')) {
  const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['ka100'];
  for (const id of ids) {
    const cfg = CARS[id];
    console.log(`\n=== ${id}  (lock ${f(cfg.chassis.maxRoadWheelDeg, 1)}° road wheel, wheelbase ${cfg.chassis.wheelbase} m, ${cfg.chassis.totalMassKg} kg)`);
    const speeds = id === 'ka100' ? [30, 50, 70] : [60, 100, 140];
    for (const kmh of speeds) {
      const s = steerRamp(cfg, kmh);
      console.log(
        `ramp ${kmh} km/h: max ${f(s.ay)} g at δ ${f(s.deltaDeg, 1)}°${s.spun ? ' then spun' : ''}  αF ${f(s.aF, 1)}° αR ${f(s.aR, 1)}° β ${f(s.beta, 1)}°  ` +
          `inner rear lifts at ${f(s.liftAt)} g  ay@1° ${f(s.ayAt1deg)} g ay@2° ${f(s.ayAt2deg)} g`
      );
    }
    for (const kmh of speeds) {
      // a road-wheel angle for about half the limit: from the ramp's 1° figure
      const s = steerRamp(cfg, kmh);
      const deltaDeg = Math.max(0.3, Math.min(s.deltaDeg * 0.5, (0.5 / Math.max(0.05, s.ayAt1deg)) * 1));
      const st = stepSteer(cfg, kmh, deltaDeg);
      console.log(
        `step ${kmh} km/h δ ${f(deltaDeg, 2)}°: ${f(st.ay)} g, yaw gain ${f(st.gainPerDeg * D, 1)} °/s per °, rise t10 ${f(st.t10, 3)} t63 ${f(st.t63, 3)} t90 ${f(st.t90, 3)} s, overshoot ${f(st.overshootPct, 0)} %`
      );
      const lo = liftOff(cfg, kmh, s.deltaDeg * 0.7);
      console.log(`lift-off ${kmh} km/h: yaw +${f(lo.yawGainPct, 0)} %  β ${f(lo.beta0, 1)}° → ${f(lo.betaMax, 1)}°`);
    }
  }
}

/**
 * Skidpad: a driver holding the yaw rate for a radius (PI on the steering) while the speed creeps up 0.25 m/s each
 * second; per speed step the road-wheel angle it took, the lateral g, the inside rear's load and the sideslip. Ends when
 * the yaw rate can't be held or the body slides past 10°
 */
export function skidpad(cfg: CarPhysicsConfig, radiusM: number, mod?: (c: CarPhysicsConfig) => void) {
  const maxSteer = cfg.chassis.maxRoadWheelDeg / D;
  let vs = Math.sqrt(0.3 * 9.81 * radiusM);
  const car = rolling(cfg, vs, mod);
  let integ = 0;
  const rows: { ay: number; deltaDeg: number; inRearN: number; beta: number; aF: number; aR: number; liftShare: number }[] = [];
  let acc = { n: 0, ay: 0, delta: 0, inRear: 0, beta: 0, aF: 0, aR: 0, lifted: 0 };
  for (let t = 0; t < 120; t += DT) {
    if (t > 2) vs += 0.25 * DT;
    const v = Math.hypot(localVel(car).x, localVel(car).z);
    const want = -v / radiusM; // turning right: yaw rate negative
    const e = want - car.angularVelocity.y;
    integ = Math.max(-maxSteer, Math.min(maxSteer, integ - e * DT * 0.8));
    const delta = Math.max(-maxSteer, Math.min(maxSteer, integ - 0.25 * e));
    car.step(DT, { throttle: holdThrottle(car, vs), brake: 0, steer: delta / maxSteer });
    const beta = Math.abs(sideslipDeg(car));
    if (t > 3) {
      acc.n++;
      acc.ay += (v * v) / radiusM / 9.81;
      acc.delta += delta * D;
      acc.inRear += car.wheels[3].fz;
      acc.beta += beta;
      acc.aF += Math.abs(0.5 * (car.wheels[0].slipAngleRad + car.wheels[1].slipAngleRad)) * D;
      acc.aR += Math.abs(0.5 * (car.wheels[2].slipAngleRad + car.wheels[3].slipAngleRad)) * D;
      if (car.wheels[3].fz < 10) acc.lifted++;
      if (acc.n === 500) {
        rows.push({ ay: acc.ay / 500, deltaDeg: acc.delta / 500, inRearN: acc.inRear / 500, beta: acc.beta / 500, aF: acc.aF / 500, aR: acc.aR / 500, liftShare: acc.lifted / 500 });
        acc = { n: 0, ay: 0, delta: 0, inRear: 0, beta: 0, aF: 0, aR: 0, lifted: 0 };
      }
    }
    if (beta > 10 || (t > 4 && Math.abs(e) > 0.25)) break;
  }
  return rows;
}

/**
 * Constant steer, rising speed (ISO 4138's constant-steer method): the road wheels held at δ while the speed creeps up
 * 0.3 m/s each second. Per 0.5 s: lateral g (v·r), the path radius, the inside rear's load, sideslip and slip angles.
 * Ends at a spin (sideslip past 15°) or when the lateral g has fallen 0.15 below its best (the front has let go)
 */
export function constantSteer(cfg: CarPhysicsConfig, deltaDeg: number, mod?: (c: CarPhysicsConfig) => void, v0 = 4) {
  const maxSteer = cfg.chassis.maxRoadWheelDeg / D;
  let vs = v0;
  const car = rolling(cfg, vs, mod);
  const rows: { v: number; ay: number; R: number; inRearN: number; beta: number; aF: number; aR: number; liftShare: number }[] = [];
  let acc = { n: 0, ay: 0, r: 0, v: 0, inRear: 0, beta: 0, aF: 0, aR: 0, lifted: 0 };
  let best = 0;
  let spun = false;
  for (let t = 0; t < 120; t += DT) {
    const steer = Math.min(1, t / 1) * (deltaDeg / D) / maxSteer;
    if (t > 2) vs += 0.3 * DT;
    car.step(DT, { throttle: holdThrottle(car, vs), brake: 0, steer });
    const lv = localVel(car);
    const v = Math.hypot(lv.x, lv.z);
    const r = Math.abs(car.angularVelocity.y);
    const beta = Math.abs(sideslipDeg(car));
    if (beta > 15) {
      spun = true;
      break;
    }
    if (t > 3) {
      acc.n++;
      acc.ay += (v * r) / 9.81;
      acc.r += r;
      acc.v += v;
      acc.inRear += car.wheels[3].fz;
      acc.beta += beta;
      acc.aF += Math.abs(0.5 * (car.wheels[0].slipAngleRad + car.wheels[1].slipAngleRad)) * D;
      acc.aR += Math.abs(0.5 * (car.wheels[2].slipAngleRad + car.wheels[3].slipAngleRad)) * D;
      if (car.wheels[3].fz < 10) acc.lifted++;
      if (acc.n === 250) {
        const n = acc.n;
        const row = { v: acc.v / n, ay: acc.ay / n, R: acc.v / Math.max(1e-3, acc.r), inRearN: acc.inRear / n, beta: acc.beta / n, aF: acc.aF / n, aR: acc.aR / n, liftShare: acc.lifted / n };
        rows.push(row);
        best = Math.max(best, row.ay);
        acc = { n: 0, ay: 0, r: 0, v: 0, inRear: 0, beta: 0, aF: 0, aR: 0, lifted: 0 };
        if (row.ay < best - 0.15) break;
      }
    }
  }
  return { rows, best, spun };
}
