/**
 * Verification suite for Physics V3 dry contact-skin flash heating / WLF overheating (Rank 2)
 * and per-wheel dynamic track evolution / per-wheel water cooling (Rank 5).
 *
 * Run: npx tsx scripts/verify/verify-physics-v3-thermal-track.ts
 */
import { FlatGroundQuery } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import { VehiclePhysics } from '../../src/lib/sim/f12026-car/VehiclePhysics';
import {
  dryOverheatSensitivityForCompound,
  evaluateDryOverheatGrip,
  stepBandFlashTemps,
} from '../../src/lib/sim/f12026-car/tyre-flash-thermal';
import { AMG_GT3_CONFIG } from '../../src/lib/sim/gt3/AmgGt3Config';
import { createAmgGt3Sim } from '../../src/lib/sim/gt3/AmgGt3Sim';
import { F12026_CAR_CONFIG, compoundData } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { SUZUKI_LIANA_CONFIG } from '../../src/lib/sim/road/SuzukiLianaConfig';
import { SIM_REALISM_FLAGS } from '../../src/lib/sim/sim-realism';
import {
  TRACK_EVOLUTION_LANES,
  TRACK_EVOLUTION_SECTORS,
  TrackEvolutionState,
  projectWheelsToTrackSLat,
} from '../../src/lib/sim/track-evolution';
import { TrackEnvironment } from '../../src/lib/sim/track-environment';
import { DEFAULT_SESSION_CONDITIONS } from '../../src/lib/sim/weather';
import { createFlatTestTrack } from '../lib/flat-track';

const failures: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name.padEnd(70)} ${detail}`);
  if (!cond) failures.push(name);
}
const fmt = (n: number, d = 3) => (Number.isFinite(n) ? n.toFixed(d) : 'NaN');

function warmCarTo(car: VehiclePhysics, tempC: number): void {
  for (const w of car.wheels) {
    w.bandTempsC = [tempC, tempC, tempC];
    w.bandCarcassTempsC = [tempC, tempC, tempC];
    w.bandCoreTempsC = [tempC, tempC, tempC];
    w.bandFlashC = [0, 0, 0];
    w.surfaceTempC = tempC;
    w.flashTempC = 0;
    w.coreTempC = tempC;
    w.gasTempC = tempC;
  }
}

// ============================================================================
// 1. Rank 2: Dry contact-skin flash heating & WLF viscoelastic overheating
// ============================================================================
console.log('== Rank 2: Dry surface flash heating & overheating grip loss');
{
  const dt = 1 / 120;

  // 1a. Normal operating window and clean peak-slip limit cornering hold flash = 0 and thermalGrip = 1.000
  const cleanCar = new VehiclePhysics({
    ground: new FlatGroundQuery(0),
    config: AMG_GT3_CONFIG as never,
    compound: AMG_GT3_CONFIG.compoundSlots.soft,
    airDensity: 1.225,
  });
  cleanCar.reset(0, 0, 0, 45);
  warmCarTo(cleanCar, 78);
  for (let i = 0; i < 120; i++) cleanCar.step(dt, { throttle: 0.65, brake: 0, steer: 0.22 });
  const cleanOuter = cleanCar.wheels[0].fz > cleanCar.wheels[1].fz ? cleanCar.wheels[0] : cleanCar.wheels[1];
  check(
    'Clean cornering inside operating window holds thermalGrip = 1.000',
    cleanOuter.thermalGrip >= 0.999 && cleanOuter.flashTempC < 0.05,
    `surf=${fmt(cleanOuter.surfaceTempC, 1)} C, flash=${fmt(cleanOuter.flashTempC, 2)} C, thermalGrip=${fmt(cleanOuter.thermalGrip, 4)}`
  );

  // Sustained steady limit cornering at peak slip (u ≈ 1.0) must not trigger flash overheating
  const limitCar = new VehiclePhysics({
    ground: new FlatGroundQuery(0),
    config: AMG_GT3_CONFIG as never,
    compound: AMG_GT3_CONFIG.compoundSlots.soft,
    airDensity: 1.2,
  });
  limitCar.reset(0, 0, 0, 45);
  warmCarTo(limitCar, 78);
  for (let i = 0; i < 480; i++) {
    const err = (162 - limitCar.telemetry.speedKmh) * 0.08;
    const throttle = Math.max(0, Math.min(1, 0.45 + err));
    limitCar.step(dt, { throttle, brake: 0, steer: -0.40 * Math.min(1, (i * dt) / 1.0) });
  }
  const limitOuter = limitCar.wheels[1];
  const gt3Soft = compoundData(AMG_GT3_CONFIG as never, AMG_GT3_CONFIG.compoundSlots.soft);
  const limitDryOH = evaluateDryOverheatGrip(
    limitOuter.bandTempsC,
    limitOuter.bandFlashC,
    limitOuter.bandCarcassTempsC,
    limitOuter.bandLoadShares,
    gt3Soft.thermalData.optimalTempC[1],
    dryOverheatSensitivityForCompound(gt3Soft)
  );
  check(
    'Steady peak-slip limit cornering (u ≈ 1.0) incurs zero flash overheat loss',
    limitOuter.combinedSlip >= 0.90 && limitOuter.combinedSlip <= 1.05 && limitOuter.flashTempC < 0.05 && limitDryOH >= 0.9999,
    `u=${fmt(limitOuter.combinedSlip, 2)}, surf=${fmt(limitOuter.surfaceTempC, 1)} C, flash=+${fmt(limitOuter.flashTempC, 2)} C, dryOH=${fmt(limitDryOH, 4)}`
  );

  // 1b. 3 s heavy dry slide (~14 deg) on AMG GT3 costs 8-18% grip and recovers over 5 s
  const slideCar = new VehiclePhysics({
    ground: new FlatGroundQuery(0),
    config: AMG_GT3_CONFIG as never,
    compound: AMG_GT3_CONFIG.compoundSlots.soft,
    airDensity: 1.225,
  });
  slideCar.reset(0, 0, 0, 48);
  warmCarTo(slideCar, 78);
  let maxSlipDeg = 0;
  for (let i = 0; i < 360; i++) {
    slideCar.step(dt, { throttle: 0.9, brake: 0, steer: 0.65 });
    const outer = slideCar.wheels[0].fz > slideCar.wheels[1].fz ? slideCar.wheels[0] : slideCar.wheels[1];
    maxSlipDeg = Math.max(maxSlipDeg, Math.abs(outer.slipAngleRad) * (180 / Math.PI));
  }
  const endOuter = slideCar.wheels[0].fz > slideCar.wheels[1].fz ? slideCar.wheels[0] : slideCar.wheels[1];
  const slideGrip = endOuter.thermalGrip;
  const slideFlash = endOuter.flashTempC;
  const slideSurf = endOuter.surfaceTempC;
  // With Rank 4 lateral contact-patch load shift spreading cornering heat evenly across I/M/O and Rank 3 post-peak
  // falloff lowering sliding force, the 1-2 mm bulk-surface mean sits ~115-120 C while the contact skin (surf+flash)
  // spikes past 155 C.
  check(
    '3 s heavy dry slide on GT3 spikes flash skin and cuts grip 8-18%',
    maxSlipDeg >= 12 && slideFlash > 25 && slideSurf > 110 && slideSurf + slideFlash > 150 && slideGrip >= 0.82 && slideGrip <= 0.91,
    `maxSlip=${fmt(maxSlipDeg, 1)} deg, surf=${fmt(slideSurf, 1)} C, flash=+${fmt(slideFlash, 1)} C, skin=${fmt(slideSurf + slideFlash, 1)} C, thermalGrip=${fmt(slideGrip, 4)}`
  );

  const gripAtS: number[] = [];
  for (let s = 1; s <= 5; s++) {
    for (let i = 0; i < 120; i++) slideCar.step(dt, { throttle: 0.35, brake: 0, steer: 0 });
    gripAtS.push(endOuter.thermalGrip);
  }
  const monotonicRecovery = gripAtS.every((g, idx) => idx === 0 || g > gripAtS[idx - 1]);
  check(
    'Overheated tyre recovers grip monotonically over 5 s of clean rolling',
    monotonicRecovery && gripAtS[4] > slideGrip + 0.08 && endOuter.flashTempC < slideFlash * 0.3,
    `grip ${fmt(slideGrip, 4)} -> +1s ${fmt(gripAtS[0], 4)} -> +3s ${fmt(gripAtS[2], 4)} -> +5s ${fmt(gripAtS[4], 4)}, flash +${fmt(endOuter.flashTempC, 1)} C`
  );

  // 1c. 1.5 s lockup from 200 km/h costs >10% thermal grip
  const lockCar = new VehiclePhysics({
    ground: new FlatGroundQuery(0),
    config: AMG_GT3_CONFIG as never,
    compound: AMG_GT3_CONFIG.compoundSlots.soft,
    airDensity: 1.225,
  });
  lockCar.reset(0, 0, 0, 55);
  warmCarTo(lockCar, 78);
  for (let i = 0; i < 180; i++) lockCar.step(dt, { throttle: 0, brake: 1.0, steer: 0 });
  const fl = lockCar.wheels[0];
  check(
    '1.5 s front lockup spikes flash skin and cuts thermalGrip >10%',
    fl.flashTempC > 20 && fl.thermalGrip < 0.89 && fl.thermalGrip > 0.78,
    `surf=${fmt(fl.surfaceTempC, 1)} C, flash=+${fmt(fl.flashTempC, 1)} C, thermalGrip=${fmt(fl.thermalGrip, 4)}`
  );

  // 1d. Bulk/carcass overheating still penalizes grip even when flash skin has cooled
  const bulkHotMult = evaluateDryOverheatGrip([82, 82, 82], [0, 0, 0], [130, 130, 130], [1 / 3, 1 / 3, 1 / 3], 85, 0.95);
  check(
    'Overheated carcass/bulk penalizes grip even after surface skin cools',
    bulkHotMult < 0.965 && bulkHotMult > 0.80,
    `bulk=130 C (window 85 C) -> mult=${fmt(bulkHotMult, 4)}`
  );

  // 1e. Class sensitivity: F1 & GT3 slicks lose more grip than road tyres at identical +60 C overheat
  const f1Sens = dryOverheatSensitivityForCompound(compoundData(F12026_CAR_CONFIG, F12026_CAR_CONFIG.compoundSlots.soft));
  const gt3Sens = dryOverheatSensitivityForCompound(compoundData(AMG_GT3_CONFIG as never, AMG_GT3_CONFIG.compoundSlots.soft));
  const roadSens = dryOverheatSensitivityForCompound(compoundData(SUZUKI_LIANA_CONFIG as never, SUZUKI_LIANA_CONFIG.compoundSlots.soft));
  const f1Drop = 1 - evaluateDryOverheatGrip([175, 175, 175], [0, 0, 0], [120, 120, 120], [1 / 3, 1 / 3, 1 / 3], 115, f1Sens);
  const gt3Drop = 1 - evaluateDryOverheatGrip([145, 145, 145], [0, 0, 0], [90, 90, 90], [1 / 3, 1 / 3, 1 / 3], 85, gt3Sens);
  const roadDrop = 1 - evaluateDryOverheatGrip([145, 145, 145], [0, 0, 0], [90, 90, 90], [1 / 3, 1 / 3, 1 / 3], 85, roadSens);
  check(
    'Overheating sensitivity scales by class (F1 >= GT3 > road tyre)',
    f1Sens >= gt3Sens && gt3Sens > roadSens && f1Drop > roadDrop * 1.6 && gt3Drop > roadDrop * 1.5,
    `sens F1=${f1Sens} GT3=${gt3Sens} road=${roadSens} | drop@+60C: ${(f1Drop * 100).toFixed(1)}% / ${(gt3Drop * 100).toFixed(1)}% / ${(roadDrop * 100).toFixed(1)}%`
  );

  // 1f. Realism scaling (Casual scales overheat grip loss down vs Full)
  const casualCar = new VehiclePhysics({
    ground: new FlatGroundQuery(0),
    config: AMG_GT3_CONFIG as never,
    compound: AMG_GT3_CONFIG.compoundSlots.soft,
    airDensity: 1.225,
  });
  casualCar.realism = { ...SIM_REALISM_FLAGS.casual };
  casualCar.reset(0, 0, 0, 55);
  warmCarTo(casualCar, 78);
  for (let i = 0; i < 180; i++) casualCar.step(dt, { throttle: 0, brake: 1.0, steer: 0 });
  check(
    'Casual realism scales down dry overheating grip loss vs Full',
    casualCar.wheels[0].thermalGrip > fl.thermalGrip + 0.06,
    `casual=${fmt(casualCar.wheels[0].thermalGrip, 4)} vs full=${fmt(fl.thermalGrip, 4)}`
  );

  // 1g. Water film quenches dry flash heating
  const dryFlash: [number, number, number] = [0, 0, 0];
  const wetFlash: [number, number, number] = [0, 0, 0];
  const even: [number, number, number] = [1 / 3, 1 / 3, 1 / 3];
  for (let i = 0; i < 200; i++) {
    stepBandFlashTemps(dryFlash, even, 30_000, 2.0, 40, 0, 1, 0.008);
    stepBandFlashTemps(wetFlash, even, 30_000, 2.0, 40, 1.0, 1, 0.008);
  }
  check(
    'Standing water film quenches micro-asperity dry flash heating',
    dryFlash[1] > 20 && wetFlash[1] < dryFlash[1] * 0.35,
    `dry +${fmt(dryFlash[1], 1)} C vs wet +${fmt(wetFlash[1], 1)} C`
  );
}

// ============================================================================
// 2. Rank 5: Per-wheel track evolution (256 x 5 grid) & per-wheel water cooling
// ============================================================================
console.log('\n== Rank 5: Per-wheel track evolution grid & per-wheel water cooling');
{
  // 2a. Grid dimensions and longitudinal localization
  const evo = new TrackEvolutionState(5200);
  evo.reset('green');
  for (let i = 0; i < 400; i++) evo.depositWheelPass(500, 0, 0, 40_000, 0.25);
  const atZone = evo.sample(500, 0, 0);
  const awayZone = evo.sample(560, 0, 0); // 60 m away: previously in the same 81 m 64-sector bucket
  check(
    '256-sector × 5-lane grid keeps 60 m braking-zone rubber localized',
    TRACK_EVOLUTION_SECTORS === 256 &&
      TRACK_EVOLUTION_LANES === 5 &&
      atZone.rubberLevel > 0.16 &&
      awayZone.rubberLevel < 0.09,
    `sectors=${TRACK_EVOLUTION_SECTORS}, lanes=${TRACK_EVOLUTION_LANES}, @500m=${fmt(atZone.rubberLevel, 3)}, @560m=${fmt(awayZone.rubberLevel, 3)}`
  );

  // 2b. Organic lateral lane evolution (off-line lane builds rubber independently)
  const laneEvo = new TrackEvolutionState(5200);
  laneEvo.reset('green');
  for (let i = 0; i < 400; i++) laneEvo.depositWheelPass(800, 2.5, 0, 40_000, 0.25);
  const rightLane = laneEvo.sample(800, 2.5, 0);
  const leftLane = laneEvo.sample(800, -2.5, 0);
  check(
    'Alternative +2.5 m lane builds rubber independently of -2.5 m lane',
    rightLane.rubberLevel > leftLane.rubberLevel + 0.08 && rightLane.gripMultiplier > leftLane.gripMultiplier + 0.005,
    `+2.5m rubber=${fmt(rightLane.rubberLevel, 3)} grip=${fmt(rightLane.gripMultiplier, 4)} vs -2.5m rubber=${fmt(leftLane.rubberLevel, 3)} grip=${fmt(leftLane.gripMultiplier, 4)}`
  );

  // 2c. Time Trial holdFullGrip(true) remains uniform and immutable
  const tt = new TrackEvolutionState(5200);
  tt.reset('green');
  tt.holdFullGrip(true);
  tt.reset('green');
  for (let i = 0; i < 300; i++) tt.depositWheelPass(1200, 4.5, 0, 35_000, 0.1);
  tt.weatherWash(1, 300);
  const ttA = tt.sample(100, 0, 0);
  const ttB = tt.sample(2600, 0, 0);
  const ttOff = tt.sample(1200, 4.5, 0);
  check(
    'Time Trial holdFullGrip(true) stays uniform, deterministic, and marble-free',
    tt.meanRacingLineRubber() === 1 &&
      Math.abs(ttA.gripMultiplier - ttB.gripMultiplier) < 1e-12 &&
      ttA.gripMultiplier > 1.02 &&
      ttOff.marbleLevel === 0,
    `meanRubber=${tt.meanRacingLineRubber()}, grip=${fmt(ttA.gripMultiplier, 4)}, offLineMarbles=${ttOff.marbleLevel}`
  );

  // 2d. Snapshot export/import preserves 256 x 5 lane grid
  const snap = laneEvo.exportSurfaceState();
  const restored = new TrackEvolutionState(5200);
  restored.reset('natural');
  restored.importSurfaceState(snap);
  check(
    'SurfaceStateSnapshot round-trips 256-sector × 5-lane state',
    snap.sectors === 256 &&
      snap.lanes === 5 &&
      Math.abs(restored.sample(800, 2.5, 0).rubberLevel - rightLane.rubberLevel) < 1e-6 &&
      Math.abs(restored.sample(800, -2.5, 0).rubberLevel - leftLane.rubberLevel) < 1e-6,
    `restored +2.5m=${fmt(restored.sample(800, 2.5, 0).rubberLevel, 3)}, -2.5m=${fmt(restored.sample(800, -2.5, 0).rubberLevel, 3)}`
  );

  // 2e. Actual-wheel track projection reflects wheelbase, track width, and yaw heading
  const outS: [number, number, number, number] = [0, 0, 0, 0];
  const outLat: [number, number, number, number] = [0, 0, 0, 0];
  // Car at (0, 100) facing +Z with tangent (0, 1) and binormal (-1, 0) (+right = -X), wheelbase 2.7 m, track 1.68 m
  projectWheelsToTrackSLat(
    100,
    2.0,
    5000,
    { x: -2.0, z: 100 },
    { x: 0, z: 1 },
    { x: -1, z: 0 },
    [
      { worldPos: { x: -2.84, z: 101.35 } }, // FR (+0.84 right, +1.35 fwd)
      { worldPos: { x: -1.16, z: 101.35 } }, // FL (-0.84 left, +1.35 fwd)
      { worldPos: { x: -2.84, z: 98.65 } },  // RR (+0.84 right, -1.35 rear)
      { worldPos: { x: -1.16, z: 98.65 } },  // RL (-0.84 left, -1.35 rear)
    ],
    2.7,
    0.84,
    outS,
    outLat
  );
  check(
    'projectWheelsToTrackSLat maps actual wheel geometry into (s, lat)',
    Math.abs(outS[0] - 101.35) < 1e-6 &&
      Math.abs(outS[2] - 98.65) < 1e-6 &&
      Math.abs(outLat[0] - 2.84) < 1e-6 &&
      Math.abs(outLat[1] - 1.16) < 1e-6,
    `s=[${outS.map((x) => fmt(x, 2)).join(', ')}], lat=[${outLat.map((x) => fmt(x, 2)).join(', ')}]`
  );

  // 2f. Split-mu straddling marble edge on straight flat track (AMG GT3 + TrackEnvironment)
  const flatTrack = createFlatTestTrack(5000, 30, 1000);
  const env = new TrackEnvironment(flatTrack, {
    ...DEFAULT_SESSION_CONDITIONS,
    weather: 'clear',
    timeOfDay: 'afternoon',
    surfacePreset: 'saturated',
    surfaceTimeScale: 1,
  });
  // Lay mature late-race marbles around s = 380..500
  env.trackEvolution.timeScale = 5;
  for (let s = 380; s <= 500; s += 10) {
    for (let i = 0; i < 400; i++) env.trackEvolution.depositCarPass(s, 0, 0, 100_000, 0.1);
  }
  env.trackEvolution.timeScale = 1;
  const sim = createAmgGt3Sim(flatTrack);
  sim.resetToStartGrid(true);
  // Straddle +2.6 m off racing line: FL (~+1.76 m) near clean line, FR (~+3.44 m) deep in marbles
  sim.teleportToDistance(400, 50, 2.6);
  sim.step(1 / 60, { throttle: 0, brake: 0, steerLeft: 0, steerRight: 0 });
  let peakFfb = 0;
  let peakYaw = 0;
  for (let i = 0; i < 36; i++) {
    env.update(1 / 60, [sim]);
    sim.step(1 / 60, { throttle: 0, brake: 1.0, steerLeft: 0, steerRight: 0 });
    peakFfb = Math.max(peakFfb, Math.abs(sim.vehicle.telemetry.ffbTorqueNorm));
    peakYaw = Math.max(peakYaw, Math.abs(sim.vehicle.angularVelocity.y));
  }
  const v = sim.vehicle;
  const fl = v.wheels[0];
  const fr = v.wheels[1];
  check(
    'Split-mu marble boundary gives asymmetric wheel grip, dirt pickup, yaw, and steering pull',
    v.wheelEvoGrip[0] > v.wheelEvoGrip[1] + 0.025 &&
      v.wheelMarbleLevel[1] > v.wheelMarbleLevel[0] + 0.25 &&
      fr.dirtyLevel > fl.dirtyLevel * 1.4 &&
      peakYaw > 0.01 &&
      peakFfb > 0.01,
    `evoGrip FL=${fmt(v.wheelEvoGrip[0], 3)} > FR=${fmt(v.wheelEvoGrip[1], 3)}, marble FL=${fmt(v.wheelMarbleLevel[0], 2)} < FR=${fmt(v.wheelMarbleLevel[1], 2)}, dirty FL=${fmt(fl.dirtyLevel, 4)} < FR=${fmt(fr.dirtyLevel, 4)}, peakYaw=${fmt(peakYaw * (180 / Math.PI), 2)} deg/s, peakFfb=${fmt(peakFfb, 4)}`
  );

  // 2g. Wet-line split-mu on saturated wet track (straddling wet line edge)
  const wetEnv = new TrackEnvironment(flatTrack, {
    ...DEFAULT_SESSION_CONDITIONS,
    weather: 'heavy_rain',
    timeOfDay: 'afternoon',
    surfacePreset: 'saturated',
    surfaceTimeScale: 1,
  });
  wetEnv.weather.step(180);
  const wetSim = createAmgGt3Sim(flatTrack);
  wetSim.resetToStartGrid(true);
  wetSim.teleportToDistance(400, 40, 1.5);
  wetSim.step(1 / 60, { throttle: 0.2, brake: 0, steerLeft: 0, steerRight: 0 });
  wetEnv.update(1 / 60, [wetSim]);
  const wv = wetSim.vehicle;
  // In wet conditions on a saturated line, off-line right wheel (~+2.34 m) has LESS rubber polish and HIGHER evo grip than on-line left wheel (~+0.66 m)
  check(
    'Straddling wet rubbered racing line gives higher evo grip on off-line wheels',
    wv.wheelEvoGrip[1] > wv.wheelEvoGrip[0] + 0.015,
    `wet evoGrip FL(on-line)=${fmt(wv.wheelEvoGrip[0], 4)} < FR(off-line)=${fmt(wv.wheelEvoGrip[1], 4)}`
  );

  // 2h. Per-wheel water thermal cooling (left dry 0 mm, right wet 2.0 mm)
  const coolCar = new VehiclePhysics({
    ground: new FlatGroundQuery(0),
    config: AMG_GT3_CONFIG as never,
    compound: AMG_GT3_CONFIG.compoundSlots.soft,
    airDensity: 1.225,
  });
  coolCar.reset(0, 0, 0, 50);
  warmCarTo(coolCar, 92);
  coolCar.waterMm = 0;
  coolCar.wetness = 0;
  coolCar.wheelWaterMm = [0, 2.0, 0, 2.0];
  for (let i = 0; i < 600; i++) coolCar.step(1 / 120, { throttle: 0.15, brake: 0, steer: 0 });
  const deltaSurf = coolCar.wheels[0].surfaceTempC - coolCar.wheels[1].surfaceTempC;
  const deltaRim = coolCar.wheels[0].rimTempC - coolCar.wheels[1].rimTempC;
  check(
    'Per-wheel water cools wet-side tread surface and rim while dry side stays warm',
    deltaSurf > 8 && deltaRim > 0.2,
    `LF(dry) surf=${fmt(coolCar.wheels[0].surfaceTempC, 1)} C rim=${fmt(coolCar.wheels[0].rimTempC, 1)} C | RF(2mm) surf=${fmt(coolCar.wheels[1].surfaceTempC, 1)} C rim=${fmt(coolCar.wheels[1].rimTempC, 1)} C (dSurf=${fmt(deltaSurf, 1)} C)`
  );
}

console.log(failures.length ? `\n${failures.length} check(s) failed: ${failures.join(', ')}` : '\nAll Physics V3 thermal & track evolution checks passed.');
if (failures.length) process.exitCode = 1;
