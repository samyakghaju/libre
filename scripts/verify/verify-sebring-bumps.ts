/**
 * Verification suite for Sebring's WWII concrete runway slab bump physics (`src/lib/sim/road-texture.ts`):
 *  - Analytical gradient (dhdx, dhdz) matches central finite differences across Turn 1, Turn 17 (Sunset Bend),
 *    and zone transition borders.
 *  - RMS displacement and peak slab/seam amplitudes follow real Sebring hierarchy:
 *    Turn 17 (Sunset Bend) > Turn 1 > Sebring connecting asphalt > smooth Grade-1 GP asphalt.
 *  - Contact-patch enveloping attenuates narrow expansion-joint seams smoothly.
 *  - Driving a real VehiclePhysics car through Turn 1 & Sunset Bend generates noticeably stronger suspension
 *    excitation and kerbHit/FFB kicks than on smooth asphalt, without losing wheel contact or destabilising.
 */
import { circuitRoadProfile, roadTextureHeightM, type RoadTextureSlope } from '../../src/lib/sim/road-texture';
import { VehiclePhysics } from '../../src/lib/sim/f12026-car/VehiclePhysics';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { FlatGroundQuery } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import { AMG_GT3_CONFIG } from '../../src/lib/sim/gt3/AmgGt3Config';

let failed = 0;
function check(ok: boolean, msg: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failed++;
}

const sebring = circuitRoadProfile('sebring');
check(sebring !== null, 'circuitRoadProfile("sebring") returns Sebring concrete runway profile');
check(circuitRoadProfile('monaco') === null && circuitRoadProfile(undefined) === null, 'Other circuits keep default smooth asphalt (null profile)');
if (!sebring) process.exit(1);

// 1. Finite-difference gradient check across Turn 1, Turn 17 Sunset Bend, and edge fades
const slope: RoadTextureSlope = { dhdx: 0, dhdz: 0 };
const eps = 1e-4;
const testPoints: [string, number, number][] = [
  ['Turn 1 interior', 310, 250],
  ['Turn 1 fade border', 142, 205],
  ['Sunset Bend interior', -500, 355],
  ['Sunset Bend fade border', -290, 390],
  ['Connecting asphalt', 0, 0],
];
let maxGradErr = 0;
for (const [, x, z] of testPoints) {
  for (let i = 0; i < 40; i++) {
    const px = x + i * 0.43;
    const pz = z + i * 0.29;
    roadTextureHeightM(px, pz, 0.08, slope, sebring);
    const numDx = (roadTextureHeightM(px + eps, pz, 0.08, undefined, sebring) - roadTextureHeightM(px - eps, pz, 0.08, undefined, sebring)) / (2 * eps);
    const numDz = (roadTextureHeightM(px, pz + eps, 0.08, undefined, sebring) - roadTextureHeightM(px, pz - eps, 0.08, undefined, sebring)) / (2 * eps);
    maxGradErr = Math.max(maxGradErr, Math.abs(slope.dhdx - numDx), Math.abs(slope.dhdz - numDz));
  }
}
check(maxGradErr < 1e-3, `Analytical slope matches finite differences (max err ${maxGradErr.toExponential(2)})`);

// 2. RMS height comparison along 120 m lines in each zone
function sampleRmsMm(x0: number, z0: number, dirX: number, dirZ: number, profile: ReturnType<typeof circuitRoadProfile>): { rmsMm: number; peakMm: number } {
  let sum2 = 0;
  let peak = 0;
  const n = 1200;
  for (let i = 0; i < n; i++) {
    const d = i * 0.1;
    const h = roadTextureHeightM(x0 + dirX * d, z0 + dirZ * d, 0.075, undefined, profile);
    sum2 += h * h;
    if (Math.abs(h) > peak) peak = Math.abs(h);
  }
  return { rmsMm: Math.sqrt(sum2 / n) * 1000, peakMm: peak * 1000 };
}

const smooth = sampleRmsMm(0, 0, 1, 0, null);
const sebAsph = sampleRmsMm(0, 0, 1, 0, sebring);
const turn1 = sampleRmsMm(220, 265, 0.85, -0.52, sebring);
const sunset = sampleRmsMm(-490, 445, 0.55, -0.83, sebring);

check(sebAsph.rmsMm > smooth.rmsMm * 1.35, `Sebring asphalt RMS (${sebAsph.rmsMm.toFixed(2)} mm) > smooth GP (${smooth.rmsMm.toFixed(2)} mm)`);
check(turn1.rmsMm > sebAsph.rmsMm * 2.5 && turn1.peakMm > 6, `Turn 1 concrete RMS ${turn1.rmsMm.toFixed(2)} mm, peak ${turn1.peakMm.toFixed(1)} mm`);
check(sunset.rmsMm > turn1.rmsMm * 1.1 && sunset.peakMm > 9, `Turn 17 Sunset Bend RMS ${sunset.rmsMm.toFixed(2)} mm, peak ${sunset.peakMm.toFixed(1)} mm > Turn 1`);

// 3. Contact-patch enveloping attenuates high-frequency expansion-joint seams (check directly at a seam crossing)
let maxPointSlope = 0;
let maxPatchSlope = 0;
for (let i = 0; i < 600; i++) {
  const px = -490 + 0.55 * i * 0.1;
  const pz = 445 - 0.83 * i * 0.1;
  roadTextureHeightM(px, pz, 0, slope, sebring);
  maxPointSlope = Math.max(maxPointSlope, Math.hypot(slope.dhdx, slope.dhdz));
  roadTextureHeightM(px, pz, 0.14, slope, sebring);
  maxPatchSlope = Math.max(maxPatchSlope, Math.hypot(slope.dhdx, slope.dhdz));
}
check(maxPatchSlope < maxPointSlope * 0.9, `Tyre patch enveloping softens seam slope (${maxPointSlope.toFixed(3)} -> ${maxPatchSlope.toFixed(3)})`);

// 4. Full 500 Hz VehiclePhysics test: AMG GT3 driving at 180 km/h across smooth asphalt vs Sebring Sunset Bend
function runDrive(x0: number, z0: number, profile: ReturnType<typeof circuitRoadProfile>) {
  const car = new VehiclePhysics({
    ground: new FlatGroundQuery(0),
    config: AMG_GT3_CONFIG as unknown as CarPhysicsConfig,
    airDensity: 1.2,
  });
  car.roadProfile = profile;
  car.reset(x0, z0, Math.PI * 0.5, 50); // 180 km/h along +X
  let suspVelSum2 = 0;
  let hitSum = 0;
  let groundedCount = 0;
  let steps = 0;
  const dt = 0.002;
  for (let i = 0; i < 1000; i++) { // 2.0 s (~100 m)
    car.step(dt, { throttle: 0.35, brake: 0, steer: 0 });
    if (i >= 150) { // after initial settle
      for (const w of car.wheels) {
        suspVelSum2 += w.compressionVel * w.compressionVel;
        hitSum += Math.abs(w.kerbHit.hitN);
        if (w.grounded && w.fz > 0) groundedCount++;
      }
      steps++;
    }
  }
  return {
    suspVelRms: Math.sqrt(suspVelSum2 / (steps * 4)),
    meanHitN: hitSum / (steps * 4),
    groundedShare: groundedCount / (steps * 4),
  };
}

const driveSmooth = runDrive(-500, 390, null);
const driveSunset = runDrive(-500, 390, sebring);
check(
  driveSunset.suspVelRms > driveSmooth.suspVelRms * 3.0,
  `GT3 at 180 km/h on Sunset Bend: suspension velocity RMS ${driveSunset.suspVelRms.toFixed(3)} m/s vs smooth ${driveSmooth.suspVelRms.toFixed(3)} m/s`,
);
check(
  driveSunset.meanHitN > driveSmooth.meanHitN * 2.5,
  `GT3 FFB/kerbHit force ripple on Sunset Bend: ${driveSunset.meanHitN.toFixed(0)} N vs smooth ${driveSmooth.meanHitN.toFixed(0)} N`,
);
check(
  driveSunset.groundedShare > 0.99,
  `GT3 keeps tyres planted over Sunset Bend slabs (${(driveSunset.groundedShare * 100).toFixed(2)}% wheel contact)`,
);

if (failed > 0) process.exit(1);
console.log('ALL SEBRING BUMP CHECKS PASSED');
