/**
 * Verification suite for Physics V3 Rank 8 (physical flat-spot radius geometry) and Rank 10
 * (wider bump-kinematics LUT, MacPherson strut kinematics, and suspension bushing compliance):
 *
 *   REALISM_REF=~/Documents/GitHub/_realism-ref NEXT_PUBLIC_HOSTED_CONTENT=1 npx tsx scripts/verify/verify-flatspot-suspension.ts
 */
import assert from 'node:assert/strict';
import { VehiclePhysics } from '../../src/lib/sim/f12026-car/VehiclePhysics';
import { FlatGroundQuery } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import {
  createFlatSpotSample,
  evaluateFlatSpotGeometry,
  FLAT_SPOT_MAX_DROP_M,
} from '../../src/lib/sim/f12026-car/flat-spot';
import {
  buildDoubleWishboneHardpoints,
  solveCornerKinematics3D,
} from '../../src/lib/sim/suspension-kinematics';
import { F12026_CAR_CONFIG, type CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { LC26_CAR_CONFIG } from '../../src/lib/sim/f12026-car/Lc26Config';
import { LC25_CAR_CONFIG } from '../../src/lib/sim/f12025-car/Lc25Config';
import { AMG_GT3_CONFIG } from '../../src/lib/sim/gt3/AmgGt3Config';
import { BMW_M6_GT3_CONFIG } from '../../src/lib/sim/gt3/BmwM6Gt3Config';
import { MTR_496R_CONFIG } from '../../src/lib/sim/proto/Mtr496rConfig';
import { LC_LMDH_CONFIG } from '../../src/lib/sim/proto/LcLmdhConfig';
import { F12007_CONFIG } from '../../src/lib/sim/f1-2007/F12007Config';
import { SUZUKI_LIANA_CONFIG } from '../../src/lib/sim/road/SuzukiLianaConfig';
import { VW_SCIROCCO_CONFIG } from '../../src/lib/sim/road/VwSciroccoConfig';
import { PORSCHE_934_RSR_CONFIG } from '../../src/lib/sim/classic/Porsche934RsrConfig';
import { BMW_M1_PROCAR_CONFIG } from '../../src/lib/sim/classic/BmwM1ProcarConfig';
import { NISSAN_R32_CONFIG } from '../../src/lib/sim/classic/NissanR32Config';
import { NISSAN_R33_CONFIG } from '../../src/lib/sim/classic/NissanR33Config';
import { CHAPARRAL_2D_CONFIG } from '../../src/lib/sim/classic/Chaparral2dConfig';

const DT = 1 / 120;
const RAD2DEG = 180 / Math.PI;
let passed = 0;

function check(name: string, fn: () => string | void): void {
  const detail = fn();
  passed++;
  console.log(`  ok  ${name}${detail ? `  (${detail})` : ''}`);
}

console.log('Rank 8: Physical flat-spot radius geometry');

check('clean tyre bypasses flat-spot radius drop cleanly', () => {
  const wear = new Float32Array(16).fill(0.02);
  const s = createFlatSpotSample();
  evaluateFlatSpotGeometry(0, 1.2, 100, wear, 0.33, 0.06, s);
  assert.equal(s.radiusDropM, 0);
  assert.equal(s.radiusDropRateMs, 0);
  evaluateFlatSpotGeometry(0.004, 1.2, 100, wear, 0.33, 0.06, s);
  assert.equal(s.radiusDropM, 0);
  return '0.00 mm';
});

check('flat-spot radius drop peaks on the worn sector, envelopes with patch length, and caps realistically', () => {
  const wear = new Float32Array(16).fill(0.01);
  wear[4] = 0.01 + 0.03;
  wear[3] = 0.01 + 0.01;
  wear[5] = 0.01 + 0.01;
  const centerRad = ((4 + 0.5) / 16) * 2 * Math.PI;
  const oppositeRad = centerRad + Math.PI;
  const sPeak = createFlatSpotSample();
  const sOpp = createFlatSpotSample();
  const sLongPatch = createFlatSpotSample();
  evaluateFlatSpotGeometry(0.54, centerRad, 100, wear, 0.33, 0.04, sPeak);
  evaluateFlatSpotGeometry(0.54, oppositeRad, 100, wear, 0.33, 0.04, sOpp);
  evaluateFlatSpotGeometry(0.54, centerRad, 100, wear, 0.33, 0.09, sLongPatch);
  assert.ok(sPeak.radiusDropM > 0.001 && sPeak.radiusDropM < FLAT_SPOT_MAX_DROP_M, `peak ${sPeak.radiusDropM}`);
  assert.equal(sOpp.radiusDropM, 0);
  assert.ok(sLongPatch.radiusDropM < sPeak.radiusDropM, 'longer patch envelopes flat spot more smoothly');
  // Extreme wear saturates at cap
  const extreme = new Float32Array(16);
  extreme[4] = 0.4;
  extreme[3] = 0.3;
  extreme[5] = 0.3;
  const sMax = createFlatSpotSample();
  evaluateFlatSpotGeometry(1, centerRad, 100, extreme, 0.33, 0.04, sMax);
  assert.equal(sMax.radiusDropM, FLAT_SPOT_MAX_DROP_M);
  return `peak ${(sPeak.radiusDropM * 1000).toFixed(2)} mm, enveloped ${(sLongPatch.radiusDropM * 1000).toFixed(2)} mm, cap ${(sMax.radiusDropM * 1000).toFixed(2)} mm`;
});

check('1.5 s lockup from 220 km/h builds a physical flat spot and once-per-rev Fz bounce', () => {
  const car = new VehiclePhysics({ ground: new FlatGroundQuery(0), config: F12026_CAR_CONFIG, airDensity: 1.2 });
  car.reset(0, 0, 0, 220 / 3.6);
  for (let t = 0; t < 0.4; t += DT) car.step(DT, { throttle: 0.4, brake: 0, steer: 0 });
  for (let t = 0; t < 1.5; t += DT) car.step(DT, { throttle: 0, brake: 1, steer: 0 });
  const sev = car.wheels[0].flatSpotSeverity;
  assert.ok(sev > 0.15, `expected flatSpotSeverity > 0.15, got ${sev}`);
  const wear = car.wheels[0].circumferentialWear.slice();
  // Roll at 150 km/h and verify non-zero local radius drop
  car.reset(0, 0, 0, 150 / 3.6);
  car.wheels[0].circumferentialWear.set(wear);
  car.wheels[0].flatSpotSeverity = sev;
  let maxDropMm = 0;
  for (let t = 0; t < 0.5; t += DT) {
    car.step(DT, { throttle: 0.3, brake: 0, steer: 0 });
    maxDropMm = Math.max(maxDropMm, car.wheels[0].flatSpotRadiusDropM * 1000);
  }
  assert.ok(maxDropMm > 0.35 && maxDropMm < 1.5, `maxDropMm=${maxDropMm}`);
  return `severity ${sev.toFixed(3)}, peak radius drop ${maxDropMm.toFixed(2)} mm`;
});

for (const [label, cfg, minBounceN, maxBounceN] of [
  ['F1 2026', F12026_CAR_CONFIG, 450, 1100],
  ['AMG GT3', AMG_GT3_CONFIG, 600, 1400],
] as const) {
  check(`${label}: single-wheel flat spot creates realistic once-per-rev Fz bounce and FFB vibration without pull`, () => {
    const measure = (sev: number) => {
      const car = new VehiclePhysics({ ground: new FlatGroundQuery(0), config: cfg, airDensity: 1.2 });
      car.reset(0, 0, 0, 150 / 3.6);
      if (sev > 0) {
        const peakW = sev / 18;
        car.wheels[0].circumferentialWear[4] = peakW;
        car.wheels[0].circumferentialWear[3] = peakW / 3;
        car.wheels[0].circumferentialWear[5] = peakW / 3;
        car.wheels[0].flatSpotSeverity = sev;
      }
      let pedal = 0.3;
      const binSum = new Float64Array(16);
      const binCnt = new Int32Array(16);
      const ffbSum = new Float64Array(16);
      for (let t = 0; t < 3.5; t += DT) {
        pedal = Math.max(0, Math.min(1, pedal + (car.telemetry.speedKmh < 150 ? 0.01 : -0.01)));
        car.step(DT, { throttle: pedal, brake: 0, steer: 0 });
        const ffb = car.takeFfbAverage();
        if (t > 1.0) {
          const sec = (((Math.floor((car.wheels[0].rotationRad / (2 * Math.PI)) * 16) % 16) + 16) % 16);
          binSum[sec] += car.wheels[0].fz;
          ffbSum[sec] += ffb;
          binCnt[sec]++;
        }
      }
      const fzBins = Array.from({ length: 16 }, (_, i) => binSum[i] / Math.max(1, binCnt[i]));
      const ffbBins = Array.from({ length: 16 }, (_, i) => ffbSum[i] / Math.max(1, binCnt[i]));
      return {
        fzP2P: Math.max(...fzBins) - Math.min(...fzBins),
        minSec: fzBins.indexOf(Math.min(...fzBins)),
        ffbP2P: Math.max(...ffbBins) - Math.min(...ffbBins),
        ffbMean: ffbBins.reduce((a, b) => a + b, 0) / 16,
      };
    };
    const clean = measure(0);
    const flat = measure(0.9);
    assert.ok(flat.fzP2P >= minBounceN && flat.fzP2P <= maxBounceN, `Fz p2p ${flat.fzP2P} N`);
    assert.ok(flat.fzP2P > clean.fzP2P * 2.2, `flat ${flat.fzP2P} vs clean ${clean.fzP2P}`);
    assert.ok(Math.abs(flat.minSec - 4) <= 1, `Fz trough at sector ${flat.minSec}, expected near 4`);
    assert.ok(flat.ffbP2P > 0.018 && flat.ffbP2P < 0.08, `FFB vibration p2p ${flat.ffbP2P}`);
    assert.ok(Math.abs(flat.ffbMean) < 0.002, `FFB DC pull ${flat.ffbMean} must stay near zero`);
    assert.ok(flat.ffbP2P / Math.max(1e-5, Math.abs(flat.ffbMean)) > 15, 'vibration must dominate DC bias');
    return `Fz p2p ${clean.fzP2P.toFixed(0)}→${flat.fzP2P.toFixed(0)} N (trough@sec ${flat.minSec}), FFB vib ${flat.ffbP2P.toFixed(4)}, mean ${flat.ffbMean.toFixed(5)}`;
  });
}

check('flat-spotted front wheel re-locks earlier under threshold braking', () => {
  let flFirst = 0;
  const trials = 16;
  for (let trial = 0; trial < trials; trial++) {
    const car = new VehiclePhysics({ ground: new FlatGroundQuery(0), config: F12026_CAR_CONFIG, airDensity: 1.2 });
    car.reset(0, 0, 0, 180 / 3.6);
    const rot = (trial / trials) * 2 * Math.PI;
    car.wheels[0].rotationRad = rot;
    car.wheels[1].rotationRad = rot;
    const peakW = 0.65 / 18;
    car.wheels[0].circumferentialWear[4] = peakW;
    car.wheels[0].circumferentialWear[3] = peakW / 3;
    car.wheels[0].circumferentialWear[5] = peakW / 3;
    car.wheels[0].flatSpotSeverity = 0.65;
    let flT = NaN;
    let frT = NaN;
    for (let t = 0; t < 2.0; t += DT) {
      car.step(DT, { throttle: 0, brake: Math.min(0.85, t * 1.1), steer: 0 });
      const v = Math.max(5, car.velocity.length());
      if (Number.isNaN(flT) && car.wheels[0].omega * car.wheels[0].rollingRadius < 0.5 * v) flT = t;
      if (Number.isNaN(frT) && car.wheels[1].omega * car.wheels[1].rollingRadius < 0.5 * v) frT = t;
      if (!Number.isNaN(flT) && !Number.isNaN(frT)) break;
    }
    if (!Number.isNaN(flT) && (Number.isNaN(frT) || flT < frT)) flFirst++;
  }
  assert.ok(flFirst >= 14, `expected FL to lock first >= 14/16, got ${flFirst}/16`);
  return `flat-spotted FL locked first ${flFirst}/${trials} trials`;
});

console.log('\nRank 10: Wider bump kinematics LUT, MacPherson strut geometry & bushing compliance');

check('bump LUT no longer clamps at ±80 mm for long-travel road/classic cars', () => {
  const cars = [
    ['Porsche 934 rear', PORSCHE_934_RSR_CONFIG.suspensions.rear],
    ['BMW M1 rear', BMW_M1_PROCAR_CONFIG.suspensions.rear],
    ['Liana rear', SUZUKI_LIANA_CONFIG.suspensions.rear],
  ] as const;
  const details: string[] = [];
  for (const [name, spec] of cars) {
    const hp = buildDoubleWishboneHardpoints(spec.hardpoints, false, spec.actuation);
    const k80 = solveCornerKinematics3D(hp, 0.08, 0, true, 0.31);
    const k120 = solveCornerKinematics3D(hp, 0.12, 0, true, 0.31);
    const kNeg80 = solveCornerKinematics3D(hp, -0.08, 0, true, 0.31);
    const kNeg120 = solveCornerKinematics3D(hp, -0.12, 0, true, 0.31);
    assert.ok(Math.abs(k120.uprightCamberRad - k80.uprightCamberRad) > 0.003, `${name} still clamped at +80 mm`);
    assert.ok(Math.abs(kNeg120.uprightCamberRad - kNeg80.uprightCamberRad) > 0.003, `${name} still clamped at -80 mm`);
    details.push(`${name}: ${(k80.uprightCamberRad * RAD2DEG).toFixed(2)}°→${(k120.uprightCamberRad * RAD2DEG).toFixed(2)}°`);
  }
  return details.join('; ');
});

check('all 15 built-in cars solve finite kinematics across [-150 mm, +150 mm] and ±20 deg steer', () => {
  const all = [
    F12026_CAR_CONFIG, LC26_CAR_CONFIG, LC25_CAR_CONFIG, AMG_GT3_CONFIG, BMW_M6_GT3_CONFIG,
    MTR_496R_CONFIG, LC_LMDH_CONFIG, F12007_CONFIG, SUZUKI_LIANA_CONFIG, VW_SCIROCCO_CONFIG,
    PORSCHE_934_RSR_CONFIG, BMW_M1_PROCAR_CONFIG, NISSAN_R32_CONFIG, NISSAN_R33_CONFIG, CHAPARRAL_2D_CONFIG,
  ];
  for (const c of all) {
    for (const [spec, isFront] of [[c.suspensions.front, true], [c.suspensions.rear, false]] as const) {
      const hp = buildDoubleWishboneHardpoints(spec.hardpoints, isFront, spec.actuation, {
        isStrut: spec.type === 'SuspensionType_Strut',
      });
      for (const z of [-0.15, -0.1, 0, 0.1, 0.15]) {
        for (const st of isFront ? [-0.35, 0, 0.35] : [0]) {
          const k = solveCornerKinematics3D(hp, z, st, true, 0.32);
          assert.ok(
            Number.isFinite(k.uprightCamberRad) &&
              Number.isFinite(k.wheelSteerRad) &&
              Number.isFinite(k.contactInboardPerBump) &&
              Number.isFinite(k.tieRodLeverageNorm)
          );
        }
      }
    }
  }
  return '15 cars × 2 axles × 5 travels finite';
});

check('MacPherson strut solver keeps upper strut mount fixed and telescopes strut length on strut cars', () => {
  const strutCars = [
    ['Porsche 934', PORSCHE_934_RSR_CONFIG],
    ['VW Scirocco', VW_SCIROCCO_CONFIG],
    ['Suzuki Liana', SUZUKI_LIANA_CONFIG],
  ] as const;
  const notes: string[] = [];
  for (const [name, c] of strutCars) {
    const spec = c.suspensions.front;
    assert.equal(spec.type, 'SuspensionType_Strut');
    const hpStrut = buildDoubleWishboneHardpoints(spec.hardpoints, true, spec.actuation, { isStrut: true });
    const hpDwb = buildDoubleWishboneHardpoints(spec.hardpoints, true, spec.actuation, { isStrut: false });
    const kDroop = solveCornerKinematics3D(hpStrut, -0.06, 0, true, 0.31);
    const kStatic = solveCornerKinematics3D(hpStrut, 0, 0, true, 0.31);
    const kBump = solveCornerKinematics3D(hpStrut, 0.08, 0, true, 0.31);
    const kDwbBump = solveCornerKinematics3D(hpDwb, 0.08, 0, true, 0.31);
    // Upper strut tower mount must stay fixed on the chassis
    for (let j = 0; j < 3; j++) {
      assert.ok(Math.abs(kDroop.tyreTop[j] - kStatic.tyreTop[j]) < 1e-9, `${name} top mount moved in droop`);
      assert.ok(Math.abs(kBump.tyreTop[j] - kStatic.tyreTop[j]) < 1e-9, `${name} top mount moved in bump`);
    }
    const len = (k: typeof kStatic) =>
      Math.hypot(k.tyreTop[0] - k.tyreBottom[0], k.tyreTop[1] - k.tyreBottom[1], k.tyreTop[2] - k.tyreBottom[2]);
    const lDroop = len(kDroop);
    const lStatic = len(kStatic);
    const lBump = len(kBump);
    assert.ok(lDroop > lStatic + 0.05 && lBump < lStatic - 0.065, `${name} strut did not telescope: ${lDroop}/${lStatic}/${lBump}`);
    assert.ok(Math.abs(kBump.uprightCamberRad - kDwbBump.uprightCamberRad) > 0.001, `${name} strut matched DWB identically`);
    notes.push(`${name}: L ${(lDroop * 1000).toFixed(0)}/${(lStatic * 1000).toFixed(0)}/${(lBump * 1000).toFixed(0)} mm`);
  }
  return notes.join('; ');
});

check('lateral camber compliance causes outer-wheel camber loss (larger on road cars than spherical-bearing race cars)', () => {
  const cornerCompliance = (cfg: CarPhysicsConfig, kmh: number, steer: number) => {
    const car = new VehiclePhysics({ ground: new FlatGroundQuery(0), config: cfg, airDensity: 1.2 });
    car.reset(0, 0, 0, kmh / 3.6);
    let pedal = 0.3;
    for (let t = 0; t < 2.5; t += DT) {
      pedal = Math.max(0, Math.min(1, pedal + (car.telemetry.speedKmh < kmh ? 0.015 : -0.015)));
      car.step(DT, { throttle: pedal, brake: 0, steer: -steer * Math.min(1, t / 0.5) });
    }
    // Left turn (inp.steer < 0): outer wheels are FR (index 1) and RR (index 3), Fy > 0
    return {
      latG: Math.abs(car.telemetry.latG),
      frFy: car.wheels[1].fy,
      frCamberLossDeg: -car.wheels[1].camberComplianceRad * RAD2DEG,
      rrCamberLossDeg: -car.wheels[3].camberComplianceRad * RAD2DEG,
      rrLatToeDeg: car.wheels[3].rearToeComplianceRad * RAD2DEG,
    };
  };
  const liana = cornerCompliance(SUZUKI_LIANA_CONFIG, 95, 0.22);
  const porsche = cornerCompliance(PORSCHE_934_RSR_CONFIG, 120, 0.18);
  const gt3 = cornerCompliance(AMG_GT3_CONFIG, 140, 0.18);
  assert.ok(liana.frCamberLossDeg > 0.25 && liana.frCamberLossDeg > porsche.frCamberLossDeg * 0.7, `liana=${liana.frCamberLossDeg}`);
  assert.ok(porsche.frCamberLossDeg > gt3.frCamberLossDeg * 2.5, `porsche=${porsche.frCamberLossDeg} vs gt3=${gt3.frCamberLossDeg}`);
  assert.ok(gt3.frCamberLossDeg > 0.04, `gt3 camber compliance too small: ${gt3.frCamberLossDeg}`);
  assert.ok(liana.rrLatToeDeg > 0.1 && porsche.rrLatToeDeg > 0.08 && gt3.rrLatToeDeg > 0.005, 'rear passive lateral toe-in active');
  return `outer front camber loss: Liana ${liana.frCamberLossDeg.toFixed(2)}°, 934 ${porsche.frCamberLossDeg.toFixed(2)}°, GT3 ${gt3.frCamberLossDeg.toFixed(2)}° | rear lat toe-in: Liana ${liana.rrLatToeDeg.toFixed(2)}°, 934 ${porsche.rrLatToeDeg.toFixed(2)}°`;
});

check('heavy straight-line braking induces symmetric rear braking toe-out compliance with zero yaw bias', () => {
  const car = new VehiclePhysics({ ground: new FlatGroundQuery(0), config: PORSCHE_934_RSR_CONFIG, airDensity: 1.2 });
  car.reset(0, 0, 0, 180 / 3.6);
  for (let t = 0; t < 0.3; t += DT) car.step(DT, { throttle: 0.3, brake: 0, steer: 0 });
  for (let t = 0; t < 0.5; t += DT) car.step(DT, { throttle: 0, brake: 0.65, steer: 0 });
  // Braking Fx < 0 -> toe-out: RL steers +left (> 0), RR steers -right (< 0), equal and opposite
  const rlDeg = car.wheels[2].rearToeComplianceRad * RAD2DEG;
  const rrDeg = car.wheels[3].rearToeComplianceRad * RAD2DEG;
  assert.ok(rlDeg > 0.05, `expected RL braking toe-out (+left), got ${rlDeg}`);
  assert.ok(rrDeg < -0.05, `expected RR braking toe-out (-right), got ${rrDeg}`);
  assert.ok(Math.abs(rlDeg + rrDeg) < 0.02, `expected symmetric toe-out, got RL=${rlDeg}, RR=${rrDeg}`);
  return `RL ${rlDeg.toFixed(3)}°, RR ${rrDeg.toFixed(3)}° at Fx=${car.wheels[2].fx.toFixed(0)} N`;
});

console.log(`\nAll ${passed} flat-spot & suspension V3 checks passed.`);
