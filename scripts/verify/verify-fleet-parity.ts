/**
 * Verification suite for Physics V3 Rank 6 (fleet-wide physical feature parity & per-car FFB scale):
 *   - Fleet completeness: chassisTorsion, halfshaft, steerComplianceDegPerKN, period-accurate powerSteering,
 *     prototype plankPhysics, and untouched AMG GT3 / LC26 guard
 *   - Single-wheel kerb-strike torsion check (twist and reduced diagonal warp vs rigid body)
 *   - Throttle-step halfshaft compliance check (twist and 5–20 Hz driveline shuffle oscillation)
 *   - Steering compliance and parked power-steering headroom checks
 *   - Fleet-wide FFB peak audit (150 km/h steer ramp on all 16 cars + RISE Motordrome autopilot lap p98 when hosted)
 *
 *   REALISM_REF=~/Documents/GitHub/_realism-ref NEXT_PUBLIC_HOSTED_CONTENT=1 npx tsx scripts/verify/verify-fleet-parity.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { VehiclePhysics } from '../../src/lib/sim/f12026-car/VehiclePhysics';
import { FlatGroundQuery, type GroundHit, type GroundQuery } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import { DEFAULT_SURFACE_TABLE } from '../../src/lib/sim/track-surfaces';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { F12026_CAR_CONFIG } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { LC26_CAR_CONFIG } from '../../src/lib/sim/f12026-car/Lc26Config';
import { LC25_CAR_CONFIG } from '../../src/lib/sim/f12025-car/Lc25Config';
import { F12007_CONFIG } from '../../src/lib/sim/f1-2007/F12007Config';
import { AMG_GT3_CONFIG } from '../../src/lib/sim/gt3/AmgGt3Config';
import { BMW_M6_GT3_CONFIG } from '../../src/lib/sim/gt3/BmwM6Gt3Config';
import { LC_LMDH_CONFIG, LC_LMDH_LONG_CONFIG } from '../../src/lib/sim/proto/LcLmdhConfig';
import { MTR_496R_CONFIG } from '../../src/lib/sim/proto/Mtr496rConfig';
import { ZONDA_C12R_CONFIG } from '../../src/lib/sim/proto/ZondaC12rConfig';
import { BMW_M1_PROCAR_CONFIG } from '../../src/lib/sim/classic/BmwM1ProcarConfig';
import { PORSCHE_934_RSR_CONFIG } from '../../src/lib/sim/classic/Porsche934RsrConfig';
import { CHAPARRAL_2D_CONFIG, CHAPARRAL_2D_67_CONFIG } from '../../src/lib/sim/classic/Chaparral2dConfig';
import { NISSAN_R32_CONFIG } from '../../src/lib/sim/classic/NissanR32Config';
import { NISSAN_R33_CONFIG } from '../../src/lib/sim/classic/NissanR33Config';
import { SUZUKI_LIANA_CONFIG } from '../../src/lib/sim/road/SuzukiLianaConfig';
import { VW_SCIROCCO_CONFIG } from '../../src/lib/sim/road/VwSciroccoConfig';
import { vehicleModelSpec } from '../../src/lib/cars/vehicle-models';
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import { SIM_REALISM_FLAGS } from '../../src/lib/sim/sim-realism';
import type { VehicleModelId } from '../../src/types/f1';
import { hasFile, noteSkip } from '../lib/hosted-files';

const DT = 1 / 120;
const RAD2DEG = 180 / Math.PI;
const flat = new FlatGroundQuery(0);
let passed = 0;

function check(name: string, fn: () => string | void): void {
  const detail = fn();
  passed++;
  console.log(`  ok  ${name}${detail ? `  (${detail})` : ''}`);
}

interface FleetEntry {
  id: VehicleModelId;
  cfg: CarPhysicsConfig;
  carClass: 'f1' | 'proto' | 'gt3' | 'touring' | 'classic' | 'road';
  assisted: boolean;
}

const FLEET: readonly FleetEntry[] = [
  { id: 'f12026-car', cfg: F12026_CAR_CONFIG as unknown as CarPhysicsConfig, carClass: 'f1', assisted: true },
  { id: 'lc26', cfg: LC26_CAR_CONFIG as unknown as CarPhysicsConfig, carClass: 'f1', assisted: true },
  { id: 'lc25', cfg: LC25_CAR_CONFIG as unknown as CarPhysicsConfig, carClass: 'f1', assisted: true },
  { id: 'f1-2007', cfg: F12007_CONFIG as unknown as CarPhysicsConfig, carClass: 'f1', assisted: true },
  { id: 'lc-lmdh', cfg: LC_LMDH_CONFIG as unknown as CarPhysicsConfig, carClass: 'proto', assisted: true },
  { id: 'mtr-496r', cfg: MTR_496R_CONFIG as unknown as CarPhysicsConfig, carClass: 'proto', assisted: true },
  { id: 'zonda-c12r', cfg: ZONDA_C12R_CONFIG as unknown as CarPhysicsConfig, carClass: 'proto', assisted: true },
  { id: 'amg-gt3', cfg: AMG_GT3_CONFIG as unknown as CarPhysicsConfig, carClass: 'gt3', assisted: true },
  { id: 'bmw-m6-gt3', cfg: BMW_M6_GT3_CONFIG as unknown as CarPhysicsConfig, carClass: 'gt3', assisted: true },
  { id: 'nissan-r32-jtcc', cfg: NISSAN_R32_CONFIG as unknown as CarPhysicsConfig, carClass: 'touring', assisted: true },
  { id: 'nissan-r33-jgtc', cfg: NISSAN_R33_CONFIG as unknown as CarPhysicsConfig, carClass: 'touring', assisted: true },
  { id: 'bmw-m1-procar', cfg: BMW_M1_PROCAR_CONFIG as unknown as CarPhysicsConfig, carClass: 'classic', assisted: false },
  { id: 'porsche-934-rsr', cfg: PORSCHE_934_RSR_CONFIG as unknown as CarPhysicsConfig, carClass: 'classic', assisted: false },
  { id: 'chaparral-2d', cfg: CHAPARRAL_2D_CONFIG as unknown as CarPhysicsConfig, carClass: 'classic', assisted: false },
  { id: 'chaparral-2d-67', cfg: CHAPARRAL_2D_67_CONFIG as unknown as CarPhysicsConfig, carClass: 'classic', assisted: false },
  { id: 'liana', cfg: SUZUKI_LIANA_CONFIG as unknown as CarPhysicsConfig, carClass: 'road', assisted: true },
  { id: 'vw-scirocco-gtx', cfg: VW_SCIROCCO_CONFIG as unknown as CarPhysicsConfig, carClass: 'road', assisted: true },
];

// ---------------------------------------------------------------------------
// 1. Fleet config parity & class hierarchy
// ---------------------------------------------------------------------------
console.log('1. Fleet config parity & class hierarchy');

check('every vehicle config sets chassisTorsion, halfshaft, and steerComplianceDegPerKN', () => {
  for (const e of [...FLEET, { id: 'lc-lmdh-long', cfg: LC_LMDH_LONG_CONFIG as unknown as CarPhysicsConfig }]) {
    assert.ok(e.cfg.chassis.chassisTorsion, `${e.id} missing chassisTorsion`);
    assert.ok(e.cfg.differential.halfshaft, `${e.id} missing halfshaft`);
    assert.ok((e.cfg.chassis.steerComplianceDegPerKN ?? 0) > 0, `${e.id} missing steerComplianceDegPerKN`);
  }
  return `${FLEET.length} models + LC-LMDH long trim`;
});

check('chassis torsional stiffness follows class hierarchy (road/classic < touring < GT3 < proto/F1)', () => {
  const bands: Record<FleetEntry['carClass'], [number, number]> = {
    road: [9_000, 14_000],
    classic: [10_000, 18_000],
    touring: [20_000, 25_000],
    gt3: [30_000, 35_000],
    proto: [40_000, 50_000],
    f1: [45_000, 55_000],
  };
  for (const e of FLEET) {
    const k = e.cfg.chassis.chassisTorsion!.torsionalStiffnessNmPerDeg;
    const [lo, hi] = bands[e.carClass];
    assert.ok(k >= lo && k <= hi, `${e.id} (${e.carClass}) torsion ${k} outside [${lo}, ${hi}]`);
  }
  return '10–12k road, 12.5–15k classic, 20–24k touring, 31.5–32k GT3, 40–46k proto, 45–55k F1';
});

check('powerSteering matches historical assist (present on assisted cars, absent on unassisted 1960s–70s classics)', () => {
  for (const e of FLEET) {
    if (e.assisted) {
      assert.ok(e.cfg.chassis.powerSteering, `${e.id} should have powerSteering`);
      assert.ok(e.cfg.chassis.powerSteering.maxRatio > 0, `${e.id} powerSteering maxRatio > 0`);
    } else {
      assert.equal(e.cfg.chassis.powerSteering, undefined, `${e.id} should remain unassisted`);
    }
  }
  return '12 assisted, 4 unassisted vintage racers';
});

check('endurance prototypes share plankPhysics while F1 fleet stays on linear floor contact', () => {
  assert.ok(LC_LMDH_CONFIG.aero.plankPhysics, 'LC-LMDH has plankPhysics');
  assert.ok(MTR_496R_CONFIG.aero.plankPhysics, 'MTR 496R has plankPhysics');
  assert.equal((F12007_CONFIG.aero as { plankPhysics?: unknown }).plankPhysics, undefined, 'F1 2007 omits plankPhysics like LC25/LC26');
  assert.equal((LC25_CAR_CONFIG.aero as { plankPhysics?: unknown }).plankPhysics, undefined);
  return 'LC-LMDH & MTR 496R wearing skid block; F1 linear plank';
});

check('AMG GT3 and LC26 configs remain untouched', () => {
  assert.equal((AMG_GT3_CONFIG.chassis as { ffbReferenceNm?: number }).ffbReferenceNm, undefined);
  assert.equal(AMG_GT3_CONFIG.chassis.steerComplianceDegPerKN, 0.3);
  assert.equal(AMG_GT3_CONFIG.chassis.powerSteering?.steeringRatio, 12.6);
  assert.equal(AMG_GT3_CONFIG.chassis.chassisTorsion?.torsionalStiffnessNmPerDeg, 31_500);
  assert.equal((LC26_CAR_CONFIG.chassis as { ffbReferenceNm?: number }).ffbReferenceNm, undefined);
  assert.equal(LC26_CAR_CONFIG.chassis.steerComplianceDegPerKN, 0.05);
  assert.equal(LC26_CAR_CONFIG.chassis.chassisTorsion?.torsionalStiffnessNmPerDeg, 50_000);
  return 'AMG GT3 & LC26 invariants intact';
});

// ---------------------------------------------------------------------------
// 2. Single-wheel kerb-strike chassis torsion check
// ---------------------------------------------------------------------------
console.log('\n2. Kerb-strike chassis torsion (diagonal warp relief)');

/** Single-sided 50 mm raised kerb under left wheels only (x > 0.25, z in [20, 26]) */
class LeftKerbGround implements GroundQuery {
  readonly smooth = true;
  readonly stateless = true;
  query(x: number, z: number, probeY: number, out: GroundHit): boolean {
    let h = 0;
    let dh = 0;
    if (x > 0.25 && z > 20 && z < 26) {
      const u = (z - 20) / 6;
      h = 0.05 * Math.sin(Math.PI * u) ** 2;
      dh = ((0.05 * Math.PI) / 6) * Math.sin(2 * Math.PI * u);
    }
    if (h > probeY) return false;
    const n = Math.hypot(dh, 1);
    out.height = h;
    out.nx = 0;
    out.ny = 1 / n;
    out.nz = -dh / n;
    out.surface = 'road';
    out.grip = DEFAULT_SURFACE_TABLE.road.friction;
    out.props = DEFAULT_SURFACE_TABLE.road;
    out.source = 'flat';
    return true;
  }
}

const kerbGround = new LeftKerbGround();
const kerbWarpDropPct: Record<string, number> = {};

for (const [label, raw, minTwistDeg] of [
  ['VW Scirocco', VW_SCIROCCO_CONFIG, 0.12],
  ['Porsche 934', PORSCHE_934_RSR_CONFIG, 0.1],
  ['BMW M6 GT3', BMW_M6_GT3_CONFIG, 0.08],
  ['F1 2007', F12007_CONFIG, 0.04],
] as const) {
  check(`${label}: single-wheel kerb strike twists chassis and relieves diagonal warp vs rigid`, () => {
    const runKerb = (rigid: boolean) => {
      const cfg = structuredClone(raw) as unknown as CarPhysicsConfig;
      if (rigid) delete cfg.chassis.chassisTorsion;
      const car = new VehiclePhysics({ ground: kerbGround, config: cfg, airDensity: 1.2 });
      car.reset(0, 0, 0, 28);
      let maxTwist = 0;
      let maxDiagDiff = 0;
      // Step at the solver's 500 Hz fixed dt so sharp kerb-landing load peaks are never aliased between samples
      const kerbDt = VehiclePhysics.FIXED_DT;
      for (let t = 0; t < 1.2; t += kerbDt) {
        car.step(kerbDt, { throttle: 0.2, brake: 0, steer: 0 });
        if (car.position.z > 18 && car.position.z < 28) {
          maxTwist = Math.max(maxTwist, Math.abs(car.chassisTwistRad * RAD2DEG));
          const diag = Math.abs(car.wheels[0].fz + car.wheels[3].fz - (car.wheels[1].fz + car.wheels[2].fz));
          maxDiagDiff = Math.max(maxDiagDiff, diag);
        }
      }
      assert.ok(car.stateIsSane(), `${label} state sane`);
      return { maxTwist, maxDiagDiff };
    };
    const flex = runKerb(false);
    const rig = runKerb(true);
    const dropPct = (1 - flex.maxDiagDiff / rig.maxDiagDiff) * 100;
    kerbWarpDropPct[label] = dropPct;
    assert.ok(flex.maxTwist >= minTwistDeg, `twist ${flex.maxTwist.toFixed(3)}° < ${minTwistDeg}°`);
    assert.equal(rig.maxTwist, 0);
    assert.ok(dropPct > 2.5, `diagonal warp relief ${dropPct.toFixed(1)}% <= 2.5%`);
    return `twist ${flex.maxTwist.toFixed(3)}°, diag warp ${flex.maxDiagDiff.toFixed(0)} N vs ${rig.maxDiagDiff.toFixed(0)} N rigid (-${dropPct.toFixed(1)}%)`;
  });
}

check('softer vintage/road unibodies relieve more diagonal kerb warp than stiffer GT3/F1 tubs', () => {
  assert.ok(kerbWarpDropPct['VW Scirocco'] > kerbWarpDropPct['BMW M6 GT3'], 'Scirocco > M6 GT3');
  assert.ok(kerbWarpDropPct['Porsche 934'] > kerbWarpDropPct['F1 2007'], '934 > F1 2007');
  assert.ok(kerbWarpDropPct['BMW M6 GT3'] > kerbWarpDropPct['F1 2007'], 'M6 GT3 > F1 2007');
  return `Scirocco -${kerbWarpDropPct['VW Scirocco'].toFixed(1)}% > 934 -${kerbWarpDropPct['Porsche 934'].toFixed(1)}% > M6 -${kerbWarpDropPct['BMW M6 GT3'].toFixed(1)}% > F1 07 -${kerbWarpDropPct['F1 2007'].toFixed(1)}%`;
});

// ---------------------------------------------------------------------------
// 3. Throttle-step halfshaft compliance check (5–20 Hz shuffle)
// ---------------------------------------------------------------------------
console.log('\n3. Throttle-step halfshaft compliance (5–20 Hz driveline shuffle)');

function dominantHz(sig: number[], dt: number, lo: number, hi: number): { hz: number; amp: number } {
  const n = sig.length;
  const mean = sig.reduce((a, b) => a + b, 0) / n;
  const x = sig.map((v) => v - mean);
  let bestHz = 0;
  let bestAmp = 0;
  for (let hz = lo; hz <= hi; hz += 0.25) {
    let re = 0;
    let im = 0;
    const w = 2 * Math.PI * hz * dt;
    for (let i = 0; i < n; i++) {
      re += x[i] * Math.cos(w * i);
      im += x[i] * Math.sin(w * i);
    }
    const amp = (2 * Math.hypot(re, im)) / n;
    if (amp > bestAmp) {
      bestAmp = amp;
      bestHz = hz;
    }
  }
  return { hz: bestHz, amp: bestAmp };
}

for (const [label, raw, gear, kmh] of [
  ['BMW M6 GT3 (RWD)', BMW_M6_GT3_CONFIG, 3, 120],
  ['MTR 496R (RWD proto)', MTR_496R_CONFIG, 3, 130],
  ['F1 2007 (RWD F1)', F12007_CONFIG, 4, 160],
  ['BMW M1 Procar (RWD classic)', BMW_M1_PROCAR_CONFIG, 3, 120],
  ['Porsche 934 (RWD turbo)', PORSCHE_934_RSR_CONFIG, 3, 120],
  ['Nissan R32 (AWD)', NISSAN_R32_CONFIG, 3, 120],
  ['VW Scirocco (FWD)', VW_SCIROCCO_CONFIG, 3, 80],
] as const) {
  check(`${label}: throttle step winds halfshafts and excites damped 5–20 Hz shuffle`, () => {
    const runStep = (rigid: boolean) => {
      const cfg = structuredClone(raw) as unknown as CarPhysicsConfig;
      if (rigid) delete cfg.differential.halfshaft;
      const car = new VehiclePhysics({ ground: flat, config: cfg, airDensity: 1.2 });
      car.reset(0, 0, 0, kmh / 3.6);
      car.autoShift = false;
      car.gear = gear;
      for (let t = 0; t < 0.6; t += 1 / 240) car.step(1 / 240, { throttle: 0.05, brake: 0, steer: 0 });
      const stepDt = 1 / 500;
      const ax: number[] = [];
      let maxTwistRad = 0;
      for (let t = 0; t < 0.4; t += stepDt) {
        const v0 = car.velocity.z;
        car.step(stepDt, { throttle: 1, brake: 0, steer: 0 });
        ax.push((car.velocity.z - v0) / stepDt / 9.81);
        maxTwistRad = Math.max(maxTwistRad, Math.abs((car as unknown as { shaftTwistMeanRad: number }).shaftTwistMeanRad));
      }
      assert.ok(car.stateIsSane(), `${label} state sane`);
      return { maxTwistDeg: maxTwistRad * RAD2DEG, ax };
    };
    const flex = runStep(false);
    const rig = runStep(true);
    const diff = flex.ax.map((v, i) => v - rig.ax[i]);
    const peakDeltaG = Math.max(...diff.map(Math.abs));
    const dft = dominantHz(diff, 1 / 500, 4, 24);
    assert.ok(flex.maxTwistDeg > 1.5 && flex.maxTwistDeg < 20, `twist ${flex.maxTwistDeg.toFixed(2)}°`);
    assert.equal(rig.maxTwistDeg, 0);
    assert.ok(peakDeltaG > 0.01 && peakDeltaG < 0.4, `peak Δg ${peakDeltaG.toFixed(3)}`);
    assert.ok(dft.hz >= 5 && dft.hz <= 20, `shuffle ${dft.hz.toFixed(1)} Hz outside 5–20 Hz`);
    return `twist ${flex.maxTwistDeg.toFixed(2)}°, shuffle ${dft.hz.toFixed(1)} Hz, Δg peak ${peakDeltaG.toFixed(3)} g`;
  });
}

// ---------------------------------------------------------------------------
// 4. Steering compliance & parked power-steering headroom
// ---------------------------------------------------------------------------
console.log('\n4. Steering compliance & parked power steering');

for (const [label, raw, kmh] of [
  ['F1 2007', F12007_CONFIG, 180],
  ['LC-LMDH', LC_LMDH_CONFIG, 160],
  ['BMW M6 GT3', BMW_M6_GT3_CONFIG, 140],
  ['Porsche 934', PORSCHE_934_RSR_CONFIG, 120],
  ['Suzuki Liana', SUZUKI_LIANA_CONFIG, 100],
] as const) {
  check(`${label}: steering compliance bends front wheels at configured deg/kN`, () => {
    const cfg = raw as unknown as CarPhysicsConfig;
    const expected = cfg.chassis.steerComplianceDegPerKN ?? 0;
    const car = new VehiclePhysics({ ground: flat, config: cfg, airDensity: 1.2 });
    car.reset(0, 0, 0, kmh / 3.6);
    for (let t = 0; t < 2; t += DT) car.step(DT, { throttle: 0.35, brake: 0, steer: -0.12 * Math.min(1, t) });
    const w = car.wheels[1];
    const measured = ((Math.abs(w.complianceRad) * RAD2DEG) / Math.max(1, Math.abs(w.fy))) * 1000;
    assert.ok(Math.abs(measured - expected) < 0.02, `${measured.toFixed(3)} vs ${expected}`);
    return `${(Math.abs(w.complianceRad) * RAD2DEG).toFixed(2)}° at ${(Math.abs(w.fy) / 1000).toFixed(1)} kN (${measured.toFixed(3)} °/kN)`;
  });
}

check('every power-steering car stays unclipped when parked at 30 % lock', () => {
  const parkedSummary: string[] = [];
  for (const e of FLEET.filter((x) => x.assisted)) {
    const car = new VehiclePhysics({ ground: flat, config: e.cfg, airDensity: 1.2 });
    car.reset(0, 0, 0, 0);
    for (let t = 0; t < 0.35; t += DT) car.step(DT, { throttle: 0, brake: 1, steer: 0 });
    for (let k = 1; k <= 60; k++) car.step(DT, { throttle: 0, brake: 1, steer: (0.3 * k) / 60 });
    let sum = 0;
    for (let k = 0; k < 30; k++) {
      car.step(DT, { throttle: 0, brake: 1, steer: 0.3 });
      sum += Math.abs(car.telemetry.ffbTorqueNorm);
    }
    const mean = sum / 30;
    assert.ok(mean > 0.3 && mean < 0.99, `${e.id} parked norm ${mean.toFixed(3)} out of [0.30, 0.99)`);
    parkedSummary.push(`${e.id}:${mean.toFixed(2)}`);
  }
  return parkedSummary.join(' ');
});

// ---------------------------------------------------------------------------
// 5. Fleet-wide FFB peak audit (150 km/h steer ramp + RISE autopilot lap p98)
// ---------------------------------------------------------------------------
console.log('\n5. Fleet-wide FFB peak audit');

check('150 km/h steady-corner ramp peaks in [0.55, 0.98] across all 16 cars without clipping', () => {
  const rows: string[] = [];
  for (const e of FLEET) {
    const car = new VehiclePhysics({ ground: flat, config: e.cfg, airDensity: 1.2 });
    car.reset(0, 0, 0, 150 / 3.6);
    let pedal = 0.5;
    let peak = 0;
    for (let t = 0; t < 5.0; t += DT) {
      const steer = t < 0.5 ? 0 : Math.min(0.55, ((t - 0.5) / 4.0) * 0.55);
      pedal = THREE.MathUtils.clamp(pedal + (car.telemetry.speedKmh < 150 ? 0.04 : -0.04), 0, 1);
      car.step(DT, { throttle: pedal, brake: 0, steer: -steer });
      if (t >= 0.5) peak = Math.max(peak, Math.abs(car.telemetry.ffbTorqueNorm));
    }
    const ref = e.cfg.chassis.ffbReferenceNm ?? 600;
    assert.ok(peak >= 0.55 && peak <= 0.98, `${e.id} (ref ${ref} Nm) 150 km/h peak ${peak.toFixed(3)} outside [0.55, 0.98]`);
    rows.push(`${e.id}=${peak.toFixed(2)}@${ref}`);
  }
  return rows.join(', ');
});

const riseFile = 'public/tracks/rwanda_official_short/track_data.json';
if (!hasFile(riseFile)) {
  noteSkip('RISE Motordrome autopilot lap FFB p98 audit', riseFile);
} else {
  const json = JSON.parse(readFileSync(riseFile, 'utf8')) as RawTrackJson;
  setActiveTrack('rwanda_official_short', json);
  const track = getActiveTrackData(1200);
  check('RISE Motordrome autopilot lap p98 |ffbTorqueNorm| sits in [0.46, 0.88] with < 0.5 % clipping across fleet', () => {
    const rows: string[] = [];
    const lapDt = 1 / 60;
    for (const e of FLEET) {
      const sim = vehicleModelSpec(e.id).createSim(track, null);
      (sim as unknown as { setSimRealism?: (f: (typeof SIM_REALISM_FLAGS)['standard']) => void }).setSimRealism?.(SIM_REALISM_FLAGS.standard);
      sim.resetToStartGrid(true);
      sim.aiAutopilot = true;
      const samples: number[] = [];
      let clipped = 0;
      const lap0 = sim.telemetry.lapCount;
      for (let t = 0; t < 240 && sim.telemetry.lapCount < lap0 + 1; t += lapDt) {
        sim.step(lapDt, {});
        const f = Math.abs(sim.telemetry.ffbTorqueNorm ?? 0);
        samples.push(f);
        if (f >= 0.99) clipped++;
      }
      assert.equal(sim.telemetry.lapCount, lap0 + 1, `${e.id} completed RISE lap`);
      samples.sort((a, b) => a - b);
      const p98 = samples[Math.min(samples.length - 1, Math.floor(0.98 * (samples.length - 1)))];
      const clipPct = (100 * clipped) / Math.max(1, samples.length);
      assert.ok(p98 >= 0.46 && p98 <= 0.88, `${e.id} RISE p98=${p98.toFixed(3)} outside [0.46, 0.88]`);
      assert.ok(clipPct < 0.5, `${e.id} RISE clip=${clipPct.toFixed(2)}% >= 0.5%`);
      rows.push(`${e.id}:${p98.toFixed(2)}`);
    }
    return rows.join(' ');
  });
}

console.log(`\nAll ${passed} fleet parity checks passed.`);
