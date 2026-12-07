/**
 * Verification suite for road-frame aerodynamics & normal forces (Rank 1) and roll/sideslip/unsteady-lag
 * aerodynamics (Rank 7).
 *
 *   npx tsx scripts/verify/verify-aero-road-frame.ts
 */
import * as THREE from 'three';
import { VehiclePhysics, type VehicleInputs } from '../../src/lib/sim/f12026-car/VehiclePhysics';
import {
  axleRoadClearance,
  convectiveAeroLagAlpha,
  createWingAeroLagState,
  evaluateAeroSideForce,
  resolveAeroSideForceParams,
  roadNormalStrutScale,
  roadRelativeRollRad,
  wagnerAeroBlend,
} from '../../src/lib/sim/f12026-car/aero-road-frame';
import { beginSettle, clearSettleMemo, settleMemoStats } from '../../src/lib/sim/f12026-car/settle-memo';
import { evaluateRollAeroFactor } from '../../src/lib/sim/aero-wake';
import { FlatGroundQuery, type GroundHit, type GroundQuery } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import { DEFAULT_SURFACE_TABLE } from '../../src/lib/sim/track-surfaces';
import { F12026_CAR_CONFIG, type CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { LC26_CAR_CONFIG } from '../../src/lib/sim/f12026-car/Lc26Config';
import { LC26_TUNED_CONFIG } from '../../src/lib/sim/f12026-car/Lc26Tune';
import { AMG_GT3_CONFIG } from '../../src/lib/sim/gt3/AmgGt3Config';
import { LC_LMDH_CONFIG } from '../../src/lib/sim/proto/LcLmdhConfig';
import { SUZUKI_LIANA_CONFIG } from '../../src/lib/sim/road/SuzukiLianaConfig';

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  const tag = cond ? 'PASS' : 'FAIL';
  console.log(`${tag}  ${name.padEnd(62)} ${detail}`);
  if (cond) passed++;
  else failures.push(`${name}: ${detail}`);
}

const DT = 1 / 120;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** Smooth tilted plane y = x * tan(bank) + z * tan(grade) */
class TiltedGround implements GroundQuery {
  readonly smooth = true;
  readonly stateless = true;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly slopeX: number;
  readonly slopeZ: number;
  constructor(bankDeg: number, gradeDeg: number) {
    this.slopeX = Math.tan(bankDeg * DEG2RAD);
    this.slopeZ = Math.tan(gradeDeg * DEG2RAD);
    const len = Math.hypot(this.slopeX, 1, this.slopeZ);
    this.nx = -this.slopeX / len;
    this.ny = 1 / len;
    this.nz = -this.slopeZ / len;
  }
  query(x: number, z: number, probeY: number, out: GroundHit): boolean {
    const h = this.slopeX * x + this.slopeZ * z;
    if (h > probeY) return false;
    out.height = h;
    out.nx = this.nx;
    out.ny = this.ny;
    out.nz = this.nz;
    out.surface = 'road';
    out.grip = DEFAULT_SURFACE_TABLE.road.friction;
    out.props = DEFAULT_SURFACE_TABLE.road;
    out.source = 'flat';
    return true;
  }
}

/** Flat road with a 25 mm step bump between z = 10 m and z = 11.5 m */
class StepBumpGround implements GroundQuery {
  readonly smooth = true;
  readonly stateless = true;
  query(_x: number, z: number, probeY: number, out: GroundHit): boolean {
    const h = z > 10 && z < 11.5 ? 0.025 : 0;
    if (h > probeY) return false;
    out.height = h;
    out.nx = 0;
    out.ny = 1;
    out.nz = 0;
    out.surface = 'road';
    out.grip = DEFAULT_SURFACE_TABLE.road.friction;
    out.props = DEFAULT_SURFACE_TABLE.road;
    out.source = 'flat';
    return true;
  }
}

// ---------------------------------------------------------------------------
// 1. Unit checks: road-frame geometry & side-force math
// ---------------------------------------------------------------------------
console.log('\n== 1. Road-frame geometry & side-force unit checks');
{
  const nOut = new THREE.Vector3();
  const wFlatL = { grounded: true, hardpointWorld: { x: 0.8, y: 0.4, z: 1.4 }, ground: { nx: 0, ny: 1, nz: 0 } };
  const wFlatR = { grounded: true, hardpointWorld: { x: -0.8, y: 0.4, z: 1.4 }, ground: { nx: 0, ny: 1, nz: 0 } };
  const flatClr = axleRoadClearance({ x: 0, y: 0.045, z: 1.4 }, wFlatL, wFlatR, 0, 0, nOut);
  check('axleRoadClearance flat ground bit-identical', flatClr === 0.045 && nOut.y === 1, `clr=${flatClr}`);

  // 25° bank + 10° grade: plane y = x*tan(25°) + z*tan(10°), car aligned with road normal n
  const gnd = new TiltedGround(25, 10);
  const n = new THREE.Vector3(gnd.nx, gnd.ny, gnd.nz);
  const hCg = 0.40;
  const floorOffsetY = -0.355; // true perpendicular clearance = 0.045 m
  const planePt = new THREE.Vector3(0, 1.4 * gnd.slopeZ, 1.4);
  const hpMid = planePt.clone().addScaledVector(n, hCg);
  const pickup = hpMid.clone().addScaledVector(n, floorOffsetY);
  const gMid = gnd.slopeX * hpMid.x + gnd.slopeZ * hpMid.z;
  const wTiltL = { grounded: true, hardpointWorld: { x: hpMid.x + 0.7, y: hpMid.y, z: hpMid.z }, ground: { nx: gnd.nx, ny: gnd.ny, nz: gnd.nz } };
  const wTiltR = { grounded: true, hardpointWorld: { x: hpMid.x - 0.7, y: hpMid.y, z: hpMid.z }, ground: { nx: gnd.nx, ny: gnd.ny, nz: gnd.nz } };
  const gL = gnd.slopeX * wTiltL.hardpointWorld.x + gnd.slopeZ * wTiltL.hardpointWorld.z;
  const gR = gnd.slopeX * wTiltR.hardpointWorld.x + gnd.slopeZ * wTiltR.hardpointWorld.z;
  const tiltClr = axleRoadClearance(pickup, wTiltL, wTiltR, gL, gR, nOut);
  const oldWorldYClr = pickup.y - gMid;
  check(
    'axleRoadClearance exact on combined 25° bank + 10° grade',
    Math.abs(tiltClr - 0.045) < 1e-9,
    `roadNormal=${(tiltClr * 1000).toFixed(3)} mm (old worldY=${(oldWorldYClr * 1000).toFixed(1)} mm)`
  );

  // Road-relative roll is 0 when body left axis ex is perpendicular to road normal
  const exBank = new THREE.Vector3(Math.cos(25 * DEG2RAD), Math.sin(25 * DEG2RAD), 0);
  const nBank = new THREE.Vector3(-Math.sin(25 * DEG2RAD), Math.cos(25 * DEG2RAD), 0);
  const rollOnBank = roadRelativeRollRad(exBank, nBank, nBank);
  check('roadRelativeRollRad is 0° when car sits flat on 25° bank', Math.abs(rollOnBank) < 1e-12, `roll=${(rollOnBank * RAD2DEG).toFixed(6)}°`);

  // Strut scale bit-identical on flat rolled car, exact on 25° bank
  const eyFlatRolled = new THREE.Vector3(-Math.sin(3 * DEG2RAD), Math.cos(3 * DEG2RAD), 0);
  const flatScale = roadNormalStrutScale(true, { nx: 0, ny: 1, nz: 0 }, eyFlatRolled, eyFlatRolled.y);
  check('roadNormalStrutScale bit-identical on flat rolled car', flatScale === 1 / eyFlatRolled.y, `scale=${flatScale.toFixed(6)}`);
  const bankScale = roadNormalStrutScale(true, { nx: nBank.x, ny: nBank.y, nz: 0 }, nBank, nBank.y);
  check('roadNormalStrutScale equals g.ny when aligned with 25° bank', Math.abs(bankScale - nBank.y) < 1e-12, `scale=${bankScale.toFixed(6)} vs cos25=${nBank.y.toFixed(6)}`);

  // Side force & yaw damping signs
  const fOut = new THREE.Vector3();
  const lmdhSide = resolveAeroSideForceParams(LC_LMDH_CONFIG.aero, LC_LMDH_CONFIG.chassis);
  const lianaSide = resolveAeroSideForceParams(SUZUKI_LIANA_CONFIG.aero, SUZUKI_LIANA_CONFIG.chassis);
  check('Shark-fin prototype side CoP is further rear than wingless road car', lmdhSide.posZ < lianaSide.posZ - 0.3, `lmdh=${lmdhSide.posZ.toFixed(2)} m vs liana=${lianaSide.posZ.toFixed(2)} m`);

  // Crosswind blowing toward +X => air = velocity - wind = (-10, 0, 70) => force must push toward +X (> 0)
  const crossN = evaluateAeroSideForce(
    { x: -10, y: 0, z: 70 },
    { x: 0, y: 0, z: 0 },
    { x: 1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 0, z: 1 },
    1.225,
    lmdhSide,
    fOut
  );
  const yawTorqueWind = lmdhSide.posZ * crossN;
  check('Crosswind toward +X pushes car +X and weathercocks nose into wind', crossN > 1000 && yawTorqueWind < -600, `Fside=${crossN.toFixed(0)} N, tauY=${yawTorqueWind.toFixed(0)} Nm`);

  // Pure positive yaw rate r = +0.5 rad/s at 70 m/s forward => opposing yaw damping torque tauY < 0
  const dampN = evaluateAeroSideForce(
    { x: 0, y: 0, z: 70 },
    { x: 0, y: 0.5, z: 0 },
    { x: 1, y: 0, z: 0 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: 0, z: 1 },
    1.225,
    lmdhSide,
    fOut
  );
  const yawDampTorque = lmdhSide.posZ * dampN;
  check('Rear side CoP produces stabilizing aerodynamic yaw damping', yawDampTorque < -20, `tauY=${yawDampTorque.toFixed(1)} Nm at r=0.5 rad/s`);

  const alpha60 = convectiveAeroLagAlpha(0.0005, 3.0, 60);
  check('Convective lag alpha is smooth and bounded at 60 m/s', alpha60 > 0.01 && alpha60 < 0.05, `alpha(0.5ms)=${alpha60.toFixed(4)}`);

  // Flat-road invariance under pitched braking dive & steady-state Wagner identity
  const pitchDivRad = 1.5 * DEG2RAD;
  const exPitched = { x: 1, y: 0, z: 0 };
  const eyPitched = { x: 0, y: Math.cos(pitchDivRad), z: Math.sin(pitchDivRad) };
  const flatDivePickup = { x: 0, y: 0.021, z: 1.8 };
  const flatDiveClr = axleRoadClearance(flatDivePickup, wFlatL, wFlatR, 0, 0, nOut);
  const flatDiveRoll = roadRelativeRollRad(exPitched, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 });
  const flatDiveStrut = roadNormalStrutScale(true, { nx: 0, ny: 1, nz: 0 }, eyPitched, eyPitched.y);
  const steadyWagner = wagnerAeroBlend(4.694, 4.694);
  check(
    'Flat-road aero helpers are bit-identical to non-road-frame math under dive',
    flatDiveClr === flatDivePickup.y && flatDiveRoll === 0 && flatDiveStrut === 1 / eyPitched.y && steadyWagner === 4.694,
    `clr=${flatDiveClr}, roll=${flatDiveRoll}, strutErr=${Math.abs(flatDiveStrut - 1 / eyPitched.y)}, wagner=${steadyWagner}`
  );
}

// ---------------------------------------------------------------------------
// 2. Rank 1 integration: bank & grade ride height, downforce, balance, load
// ---------------------------------------------------------------------------
console.log('\n== 2. Rank 1: Synthetic bank & grade at 215 km/h and rest');

interface ProbeRow {
  rhF: number;
  rhR: number;
  df: number;
  bal: number;
  fzFL: number;
  fzFR: number;
  rollVsRoad: number;
}

function measureTilted(cfg: CarPhysicsConfig, bankDeg: number, gradeDeg: number, speedKmh: number): ProbeRow {
  const gnd = new TiltedGround(bankDeg, gradeDeg);
  const car = new VehiclePhysics({ ground: gnd, config: cfg });
  const v0 = speedKmh / 3.6;
  car.reset(0, 0, 0, v0);
  const inp: VehicleInputs = v0 > 0 ? { throttle: 0.35, brake: 0, steer: 0 } : { throttle: 0, brake: 1, steer: 0 };
  for (let i = 0; i < 4; i++) car.step(DT, inp);
  const ex = new THREE.Vector3(1, 0, 0).applyQuaternion(car.quaternion);
  const nRoad = new THREE.Vector3(gnd.nx, gnd.ny, gnd.nz);
  const rollVsRoad = Math.asin(Math.max(-1, Math.min(1, ex.dot(nRoad)))) * RAD2DEG;
  return {
    rhF: car.telemetry.aeroHeightFront * 1000,
    rhR: car.telemetry.aeroHeightRear * 1000,
    df: car.telemetry.downforceN,
    bal: car.telemetry.AERO_BALANCE,
    fzFL: car.wheels[0].fz,
    fzFR: car.wheels[1].fz,
    rollVsRoad,
  };
}

const RANK1_CARS: Array<[string, CarPhysicsConfig, number]> = [
  ['AMG GT3 (applyAero)', AMG_GT3_CONFIG as unknown as CarPhysicsConfig, 4],
  ['F1 2026 (applyMapAero)', F12026_CAR_CONFIG as unknown as CarPhysicsConfig, 2],
  ['LC26 (applyAero)', LC26_CAR_CONFIG as unknown as CarPhysicsConfig, 4],
];

for (const [label, cfg, dfTolPct] of RANK1_CARS) {
  const flat215 = measureTilted(cfg, 0, 0, 215);
  const bank15 = measureTilted(cfg, 15, 0, 215);
  const bank25 = measureTilted(cfg, 25, 0, 215);
  const flatRest = measureTilted(cfg, 0, 0, 0);
  const grade10Rest = measureTilted(cfg, 0, 10, 0);
  const bank15Rest = measureTilted(cfg, 15, 0, 0);

  const dfErr15 = ((bank15.df - flat215.df) / flat215.df) * 100;
  const dfErr25 = ((bank25.df - flat215.df) / flat215.df) * 100;
  const balErr25 = bank25.bal - flat215.bal;
  const fzAsym25 = Math.abs(bank25.fzFL - bank25.fzFR) / (0.5 * (bank25.fzFL + bank25.fzFR)) * 100;

  check(
    `${label} 15° bank @ 215 km/h DF & RH match flat`,
    Math.abs(dfErr15) < dfTolPct && Math.abs(bank15.rhF - flat215.rhF) < 3,
    `RH=${bank15.rhF.toFixed(1)}/${bank15.rhR.toFixed(1)} vs ${flat215.rhF.toFixed(1)}/${flat215.rhR.toFixed(1)}mm, DF=${bank15.df.toFixed(0)}N (${dfErr15 >= 0 ? '+' : ''}${dfErr15.toFixed(2)}%)`
  );
  check(
    `${label} 25° bank @ 215 km/h DF, balance & roll match flat`,
    Math.abs(dfErr25) < dfTolPct && Math.abs(balErr25) < 1.0 && Math.abs(bank25.rollVsRoad) < 0.1 && fzAsym25 < 8,
    `RH=${bank25.rhF.toFixed(1)}mm, DF=${bank25.df.toFixed(0)}N (${dfErr25 >= 0 ? '+' : ''}${dfErr25.toFixed(2)}%), bal=${bank25.bal.toFixed(1)}% (${balErr25 >= 0 ? '+' : ''}${balErr25.toFixed(2)}pt), roll=${bank25.rollVsRoad.toFixed(2)}°, FzAsym=${fzAsym25.toFixed(1)}%`
  );
  check(
    `${label} 10° grade & 15° bank @ rest RH matches flat`,
    Math.abs(grade10Rest.rhF - flatRest.rhF) < 2.5 && Math.abs(bank15Rest.rhF - flatRest.rhF) < 2.5,
    `flat=${flatRest.rhF.toFixed(1)}mm, grade10=${grade10Rest.rhF.toFixed(1)}mm, bank15=${bank15Rest.rhF.toFixed(1)}mm`
  );
}

// ---------------------------------------------------------------------------
// 3. Rank 7 integration: roll aero, crosswind/yaw, convective lag, settle-memo
// ---------------------------------------------------------------------------
console.log('\n== 3. Rank 7: Roll aero, crosswind/yaw, flow lag & settle-memo');
{
  // Roll aero on wing-element path: compare floor downforce at 0° vs ~4° roll
  const r0 = evaluateRollAeroFactor(0);
  const r4 = evaluateRollAeroFactor(4 * DEG2RAD);
  check('evaluateRollAeroFactor drops monotonically with road-relative roll', r4 < r0 && r4 > 0.95, `0°=${r0.toFixed(4)}, 4°=${r4.toFixed(4)}`);

  // Crosswind 10 m/s at 250 km/h produces drift + steering torque, and 0 wind gives 0 drift
  const flat = new FlatGroundQuery(0);
  const gt3Zero = new VehiclePhysics({ ground: flat, config: AMG_GT3_CONFIG as unknown as CarPhysicsConfig });
  gt3Zero.reset(0, 0, 0, 250 / 3.6);
  for (let i = 0; i < 120; i++) gt3Zero.step(DT, { throttle: 0.7, brake: 0, steer: 0 });
  check('Zero crosswind produces zero lateral drift on flat straight', Math.abs(gt3Zero.position.x) < 0.02, `x=${gt3Zero.position.x.toFixed(4)} m`);

  const gt3Wind = new VehiclePhysics({ ground: flat, config: AMG_GT3_CONFIG as unknown as CarPhysicsConfig });
  gt3Wind.reset(0, 0, 0, 250 / 3.6);
  gt3Wind.windWorld.set(10, 0, 0);
  for (let i = 0; i < 240; i++) gt3Wind.step(DT, { throttle: 0.7, brake: 0, steer: 0 });
  const gt3FfbRefNm = (AMG_GT3_CONFIG.chassis as { ffbReferenceNm?: number }).ffbReferenceNm ?? 600;
  const gt3DriverNm = Math.abs(gt3Wind.telemetry.ffbTorqueNorm) * gt3FfbRefNm;
  check(
    'AMG GT3 10 m/s crosswind @ 250 km/h induces lateral drift & FFB cue',
    gt3Wind.position.x > 0.7 && gt3DriverNm > 6,
    `x=${gt3Wind.position.x.toFixed(3)} m, torque=${gt3DriverNm.toFixed(1)} Nm (ffb=${gt3Wind.telemetry.ffbTorqueNorm.toFixed(4)})`
  );

  // Shark-fin LC-LMDh weathercocks upwind into +X crosswind (negative yaw & negative X drift, opposite to GT3).
  // With realistic 0.07 deg/kN prototype steering compliance (Rank 6), front tie-rod compliance under the ~1 kN
  // front lateral force reduces upwind yaw from -1.74° (infinitely rigid) to -0.95° while keeping strong upwind
  // weathercocking and >50 Nm driver rack torque; express torque in Nm so the check is independent of ffbReferenceNm.
  const lmdhWind = new VehiclePhysics({ ground: flat, config: LC_LMDH_CONFIG as unknown as CarPhysicsConfig });
  lmdhWind.reset(0, 0, 0, 250 / 3.6);
  lmdhWind.windWorld.set(10, 0, 0);
  for (let i = 0; i < 240; i++) lmdhWind.step(DT, { throttle: 0.7, brake: 0, steer: 0 });
  const lmdhEz = new THREE.Vector3(0, 0, 1).applyQuaternion(lmdhWind.quaternion);
  const lmdhYawDeg = Math.atan2(lmdhEz.x, lmdhEz.z) * RAD2DEG;
  const lmdhFfbRefNm = (LC_LMDH_CONFIG.chassis as { ffbReferenceNm?: number }).ffbReferenceNm ?? 600;
  const lmdhDriverNm = Math.abs(lmdhWind.telemetry.ffbTorqueNorm) * lmdhFfbRefNm;
  check(
    'Shark-fin LC-LMDh weathercocks into 10 m/s crosswind @ 250 km/h',
    lmdhYawDeg < -0.6 && lmdhWind.position.x < -0.5 && lmdhDriverNm > 30,
    `yaw=${lmdhYawDeg.toFixed(2)}°, x=${lmdhWind.position.x.toFixed(3)} m, torque=${lmdhDriverNm.toFixed(1)} Nm (ffb=${lmdhWind.telemetry.ffbTorqueNorm.toFixed(4)})`
  );

  // Convective flow lag must NOT induce self-excited porpoising on stiff ground-effect floors (LC26 tuned @ 300 km/h):
  // pure 15 ms first-order lag produced a 21 mm p2p 6.7 Hz limit cycle that collapsed CL·A from 4.69 to 4.53.
  {
    const lc26Stab = new VehiclePhysics({ ground: flat, config: LC26_TUNED_CONFIG as unknown as CarPhysicsConfig });
    const v300 = 300 / 3.6;
    lc26Stab.reset(0, 0, 0, v300);
    let minRhF = Infinity;
    let maxRhF = -Infinity;
    let sumCla = 0;
    let n = 0;
    for (let i = 0; i < 600; i++) {
      const t = i * DT;
      lc26Stab.step(DT, { throttle: 0.5, brake: 0, steer: 0 });
      lc26Stab.velocity.multiplyScalar(v300 / Math.max(1, lc26Stab.speedMs));
      // Inject a 0.4 m/s vertical heave impulse at t = 1 s to confirm positive net heave damping
      if (i === 120) lc26Stab.velocity.y -= 0.4;
      if (t > 3) {
        const rhF = lc26Stab.telemetry.aeroHeightFront * 1000;
        const cla = lc26Stab.telemetry.downforceN / (0.5 * lc26Stab.airDensity * v300 * v300);
        minRhF = Math.min(minRhF, rhF);
        maxRhF = Math.max(maxRhF, rhF);
        sumCla += cla;
        n++;
      }
    }
    const p2pMm = maxRhF - minRhF;
    const meanCla = sumCla / n;
    check(
      'LC26 tuned @ 300 km/h stays damped under convective lag (no porpoising)',
      p2pMm < 2.0 && meanCla >= 4.6,
      `rhF p2p=${p2pMm.toFixed(2)} mm, mean CL·A=${meanCla.toFixed(3)}`
    );
  }

  // Convective flow lag smooths 25 mm step bump downforce spikes on wing-element cars
  for (const [name, cfg, maxPct] of [
    ['AMG GT3', AMG_GT3_CONFIG as unknown as CarPhysicsConfig, 10],
    ['LC26', LC26_CAR_CONFIG as unknown as CarPhysicsConfig, 10],
  ] as const) {
    const car = new VehiclePhysics({ ground: new StepBumpGround(), config: cfg });
    car.reset(0, 0, 0, 215 / 3.6);
    const baseDf = car.telemetry.downforceN;
    let prevDf = baseDf;
    let maxStepDelta = 0;
    for (let i = 0; i < 60; i++) {
      car.step(DT, { throttle: 0.4, brake: 0, steer: 0 });
      const d = Math.abs(car.telemetry.downforceN - prevDf);
      if (i > 2) maxStepDelta = Math.max(maxStepDelta, d);
      prevDf = car.telemetry.downforceN;
    }
    const pct = (maxStepDelta / baseDf) * 100;
    check(`${name} convective flow lag caps 1-tick DF jump over 25mm step`, pct < maxPct, `maxJump=${maxStepDelta.toFixed(0)} N (${pct.toFixed(1)}% of ${baseDf.toFixed(0)} N)`);
  }

  // Settle-memo compatibility of WingAeroLagState + AeroSideForceParams
  clearSettleMemo();
  const s0 = settleMemoStats();
  const stateA = { lag: createWingAeroLagState(3), side: resolveAeroSideForceParams(AMG_GT3_CONFIG.aero, AMG_GT3_CONFIG.chassis) };
  const stateB = { lag: createWingAeroLagState(3), side: resolveAeroSideForceParams(AMG_GT3_CONFIG.aero, AMG_GT3_CONFIG.chassis) };
  const opaque = new Set<object>();
  const m1 = beginSettle(stateA, opaque, [50]);
  stateA.lag.initialized = true;
  stateA.lag.wingClA.set([1.1, 1.5, 0.9]);
  stateA.lag.dragCdA = 0.88;
  m1.store(false);
  const m2 = beginSettle(stateB, opaque, [50]);
  const s1 = settleMemoStats();
  check(
    'WingAeroLagState & AeroSideForceParams preserve settle-memo hit & copy',
    m2.applied && s1.hits === s0.hits + 1 && stateB.lag.initialized && stateB.lag.wingClA[1] === 1.5 && stateB.lag.dragCdA === 0.88,
    `applied=${m2.applied}, hits=${s1.hits - s0.hits}, wingClA[1]=${stateB.lag.wingClA[1]}`
  );
}

console.log(`\n${passed} passed, ${failures.length} failed.`);
if (failures.length) {
  console.error('Failures:\n  ' + failures.join('\n  '));
  process.exit(1);
}
