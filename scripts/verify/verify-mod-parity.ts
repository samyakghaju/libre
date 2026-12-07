/**
 * Each car's config against the mod data it was taken from: every value a config tags as taken from its source equals
 * what the source's files say, read in the source's own units and converted here.
 *
 *   npx tsx scripts/verify/verify-mod-parity.ts
 *
 * The data folders are local reference material (`REALISM_REF`, see `scripts/lib/mod-data.ts`), not part of the
 * repository: a car whose folder is absent is skipped with a note, so the suite passes in a clone and in CI.
 *
 * Where a config departs from its source on purpose (a value fitted to telemetry, a model this sim has and the source
 * doesn't), the key is left out of that car's list here and the reason is in the config.
 */
import { compoundData, F12026_CAR_CONFIG, turboSteadyBoost, type CarPhysicsConfig, type TyreGeometry, type TyresCompoundData } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { AMG_GT3_CONFIG } from '../../src/lib/sim/gt3/AmgGt3Config';
import { modBodyHeightM, modCornerStops, type ModCornerStops } from '../../src/lib/sim/mod-suspension';
import { MTR_496R_CONFIG, MTR_496R_ELECTRONICS } from '../../src/lib/sim/proto/Mtr496rConfig';
import { SUZUKI_LIANA_CONFIG, SUZUKI_LIANA_ELECTRONICS } from '../../src/lib/sim/road/SuzukiLianaConfig';
import { MTR_496R_SIM_PROFILE } from '../../src/lib/sim/proto/Mtr496rSim';
import { SUZUKI_LIANA_SIM_PROFILE } from '../../src/lib/sim/road/SuzukiLianaSim';
import { VW_SCIROCCO_CONFIG, VW_SCIROCCO_ELECTRONICS } from '../../src/lib/sim/road/VwSciroccoConfig';
import { VW_SCIROCCO_SIM_PROFILE } from '../../src/lib/sim/road/VwSciroccoSim';
import { BMW_M1_PROCAR_CONFIG, BMW_M1_PROCAR_ELECTRONICS } from '../../src/lib/sim/classic/BmwM1ProcarConfig';
import { BMW_M1_PROCAR_SIM_PROFILE } from '../../src/lib/sim/classic/BmwM1ProcarSim';
import { CHAPARRAL_2D_67_CONFIG, CHAPARRAL_2D_CONFIG, CHAPARRAL_2D_ELECTRONICS } from '../../src/lib/sim/classic/Chaparral2dConfig';
import { CHAPARRAL_2D_67_SIM_PROFILE, CHAPARRAL_2D_SIM_PROFILE } from '../../src/lib/sim/classic/Chaparral2dSim';
import { PORSCHE_934_RSR_CONFIG, PORSCHE_934_RSR_ELECTRONICS } from '../../src/lib/sim/classic/Porsche934RsrConfig';
import { PORSCHE_934_RSR_SIM_PROFILE } from '../../src/lib/sim/classic/Porsche934RsrSim';
import { F12007_CONFIG, F12007_ELECTRONICS } from '../../src/lib/sim/f1-2007/F12007Config';
import { BMW_M6_GT3_CONFIG, BMW_M6_GT3_ELECTRONICS } from '../../src/lib/sim/gt3/BmwM6Gt3Config';
import { BMW_M6_GT3_SIM_PROFILE } from '../../src/lib/sim/gt3/BmwM6Gt3Sim';
import { ZONDA_C12R_CONFIG, ZONDA_C12R_ELECTRONICS } from '../../src/lib/sim/proto/ZondaC12rConfig';
import { ZONDA_C12R_SIM_PROFILE } from '../../src/lib/sim/proto/ZondaC12rSim';
import { F12007_SIM_PROFILE } from '../../src/lib/sim/f1-2007/F12007Sim';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import { KA100_KART_SIM_PROFILE } from '../../src/lib/sim/kart/Ka100Sim';
import type { CarSimProfile } from '../../src/lib/sim/f12026-car/F12026CarSim';
import { lutAt, lutGap, modDir, ModData, type Lut } from '../lib/mod-data';
import { acBrakes } from '../cars/ac-physics-patch';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tyreGaugePressureOfGas } from '../../src/lib/sim/tyre-pressure';
import { AC_PHYSICS_HZ } from '../../src/lib/sim/ac-physics-rate';

const failures: string[] = [];
let checks = 0;
const fmt = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(6)).toString() : String(v));
/** `ours` equals `theirs` within `tol` (relative, or absolute for values near zero) */
function eq(name: string, ours: number, theirs: number, tol = 1e-6): void {
  checks++;
  const ok = Number.isFinite(ours) && Number.isFinite(theirs) && Math.abs(ours - theirs) <= tol * Math.max(1, Math.abs(theirs));
  if (!ok) {
    failures.push(name);
    console.log(`FAIL  ${name.padEnd(62)} ours ${fmt(ours)}, source ${fmt(theirs)}`);
  }
}
/** Two tables agree within `tol` over the range both cover */
function sameCurve(name: string, ours: Lut, theirs: Lut, tol: number): void {
  checks++;
  const gap = lutGap(ours, theirs);
  if (!(gap <= tol)) {
    failures.push(name);
    console.log(`FAIL  ${name.padEnd(62)} tables differ by ${fmt(gap)} (${ours.length} vs ${theirs.length} points)`);
  }
}
const scale = (lut: Lut, k: number): Lut => lut.map(([x, y]) => [x, y * k]);
const upTo = (lut: Lut, xMax: number): Lut => lut.filter(([x]) => x <= xMax);
const G = 9.81;

function section(title: string, id: string, run: (mod: ModData) => void, wholeSource = true): void {
  const mod = new ModData(modDir(id));
  if (!mod.present) {
    console.log(`SKIP  ${title}: its source data isn't on this machine (${id})`);
    return;
  }
  const before = failures.length;
  const from = checks;
  run(mod);
  console.log(`${failures.length === before ? 'PASS' : 'FAIL'}  ${title}: ${checks - from} values against the source`);
  if (wholeSource && process.argv.includes('--unread')) listUnread(mod);
}

const PHYSICS_FILES = ['car.ini', 'suspensions.ini', 'tyres.ini', 'drivetrain.ini', 'engine.ini', 'brakes.ini', 'aero.ini', 'electronics.ini'];

/** Sections and keys with no physics in them (names, graphics, pit stops, damage, debug) */
const NOT_PHYSICS_SECTION = /^(HEADER|INFO|GRAPHICS|GRAPHICS_OFFSETS|DISCS_GRAPHICS|PIT_STOP|RULES|DAMAGE|COMPOUND_DEFAULT|_EXTENSION|EXPLOSION)$/;
const NOT_PHYSICS_KEY = /^(NAME|SHORT_NAME|TYPE_HINT|GRAPHICS_.*|DEBUG.*|COCKPIT_ADJUSTABLE|SUPPORTS_SHIFTER|PRESENT|ACTIVE|WEAR_CURVE|PERFORMANCE_CURVE)$/;

/**
 * Source keys no check reads, and why the config does not carry them, matched on `file [SECTION] KEY` (a compound's
 * `_1`, `_2` sections count as one). Anything the source has that is neither checked nor listed here prints as
 * unexplained: a key to carry, or to add here with its reason.
 */
const NOT_CARRIED: [RegExp, string][] = [
  [/^tyres\.ini \[THERMAL_(FRONT|REAR)\] /, "tyre heat flow: this sim's own thermal model, not yet fitted to these"],
  [/^tyres\.ini \[(FRONT|REAR)\] (DY0|DY1|DX0|DX1|DY_REF|DX_REF)$/, 'replaced by the load curves the data also gives'],
  [/^tyres\.ini \[(FRONT|REAR)\] (FLEX|XMU)$/, 'not read by this tyre data version, or carried in a derived form (the Liana: peak angle against load)'],
  [/^tyres\.ini \[(FRONT|REAR)\] DCAMBER_LUT_SMOOTH$/, 'the camber table is read linearly between its points (where the config carries it)'],
  [/^tyres\.ini \[(FRONT|REAR)\] (COMBINED_FACTOR_1|FALLOFF_YSPEED_MULT|FALLOFF_LEVEL_CURVE|FALLOFF_SPEED_CURVE|SAT_PEAK_K|SAT_MULT|SAT_MIN_REF|SAT_LOAD_K|SAT_MULT_K|SIDEWALL_K_MULT|SIDEWALL_K_MULT_X)$/, "an extension's tyre terms (falloff with heat and yaw speed, self-aligning torque, sidewall stiffness): not modelled"],
  [/^tyres\.ini \[THERMAL2_(FRONT|REAR)(_\d+)?\] /, "an extension's three-layer tyre heat: this sim's own layers, not fitted to these"],
  [/^engine\.ini \[ENGINE_DATA\] DEFAULT_TURBO_ADJUSTMENT$/, "the driver's boost knob: not fitted (the car runs its full boost)"],
  [/^tyres\.ini \[(FRONT|REAR)\] DCAMBER_LUT(_SMOOTH)?$/, "names a table that isn't in the data; the camber terms stand in"],
  [/^tyres\.ini \[(FRONT|REAR)\] PRESSURE_FLEX_GAIN$/, 'not carried for this tyre data version (the Liana)'],
  [/^tyres\.ini \[(FRONT|REAR)\] (ANGULAR_INERTIA|ROLLING_RESISTANCE_[01]|ROLLING_RESISTANCE_SLIP|PRESSURE_RR_GAIN|RADIUS_ANGULAR_K|BRAKE_DX_MOD)$/, "taken from another data set or this sim's own (f12026 tyres, the other compounds' wheels)"],
  [/^tyres\.ini \[(FRONT|REAR)\] (CAMBER_SPRING_MULT|ROLLING_RADIUS_MULT|RADIUS_ANGULAR_K_2|DX_CAMBER_REF|DX_CAMBER_MULT|DROPOFF_FACTOR_.)$/, "an extension's tyre terms: not modelled"],
  [/^tyres\.ini \[(VIRTUALKM|ADDITIONAL1|THERMAL_MODEL)\] /, 'the other wear-by-distance and blanket settings: not carried'],
  [/^car\.ini \[CONTROLS\] (FFMULT|STEER_ASSIST)$/, "force feedback scaling: this sim's own"],
  [/^car\.ini \[CONTROLS\] LINEAR_STEER_ROD_RATIO$/, 'rack travel: steering is by road-wheel angle (STEER_LOCK / STEER_RATIO) on the solved geometry'],
  [/^car\.ini \[FUEL\] (FUEL|MAX_FUEL)$/, "fuel load: the sim's own (car-setup)"],
  [/^car\.ini \[FUEL\] CONSUMPTION$/, 'fuel use: a constant flow on this car (its profile has no per-rpm rule)'],
  [/^suspensions\.ini \[(FRONT|REAR)\] (TYPE|RIM_OFFSET)$/, 'the config states the suspension type itself; rim offset is graphics'],
  [/^suspensions\.ini \[(FRONT|REAR)\] TOE_OUT$/, 'static toe is a setup value here (the data gives a rod length, not an angle): not converted'],
  [/^suspensions\.ini \[(FRONT|REAR)\] WBTYRE_BOTTOM$/, "a strut's lower ball joint is STRUT_TYRE"],
  [/^suspensions\.ini \[HEAVE_(FRONT|REAR)\] BUMPSTOP_DN$/, 'no droop stop on a heave element'],
  [/^suspensions\.ini \[HEAVE_(FRONT|REAR)\] BUMP_STOP_RATE$/, "the element's packers lie past its own bump stop, which is rigid"],
  [/^drivetrain\.ini \[GEARS\] GEAR_7$/, 'past the gear count: unused'],
  [/^drivetrain\.ini \[GEARBOX\] (VALID_SHIFT_RPM_WINDOW|CONTROLS_WINDOW_GAIN)$/, 'H-pattern shift rules: not modelled'],
  [/^drivetrain\.ini \[(DOWNSHIFT_PROFILE|AUTOBLIP)\] POINT_/, 'the clutch is out from the paddle and the blip holds until the revs are there: the other points of the profiles are not used'],
  [/^drivetrain\.ini \[(AUTOCLUTCH|DOWNSHIFT_PROFILE|AUTOBLIP|DOWNSHIFT_PROTECTION|AUTO_SHIFTER|TRACTION)\] /, "clutch and auto-shift rules: this sim's own gearbox logic"],
  [/^engine\.ini \[ENGINE_DATA\] (ALTITUDE_SENSITIVITY|AMBIENT_EFFECT)$/, 'air density against engine torque: carried only where the car is not fitted to measurements made in one air'],
  [/^engine\.ini \[(COAST_REF|COAST_DATA|COAST_CURVE)\] /, 'the overrun torque is the reference line (COAST_REF) alone'],
  [/^brakes\.ini \[TEMPS_(FRONT|REAR)\] (TRANSFER|COOL_TRANSFER|TORQUE_K|COOL_SPEED_FACTOR)$/, "brake heat: this sim's own disc model by material (the pads' PERF_CURVE is carried)"],
  [/^brakes\.ini \[DATA\] (HANDBRAKE_TORQUE|ADJUST_STEP)$/, 'no handbrake or bias adjuster on this car'],
  [/^aero\.ini \[WING_\d+\] ZONE_/, 'slipstream and damage zones: not modelled per element'],
  [/^aero\.ini \[(WING_0|FIN_0|WING_1)\] /, 'the body (and the Liana\'s boot) as constant drag and lift; the 496R\'s fin has no tables'],
  [/^electronics\.ini \[(ABS|TRACTION_CONTROL)\] CURVE$/, 'the switch positions are listed in the config'],
  [/^electronics\.ini \[ABS_V2\] (CURVE|CHANNELS)$/, "the switch positions are listed in the config; the ABS (an aid the car doesn't have) works per wheel"],
  [/^drivetrain\.ini \[UPSHIFT_PROFILE\] \*$/, 'the auto clutch has no up-shift profile (UPSHIFT_PROFILE=NONE): unused'],
  [/^electronics\.ini \[EDL\] /, 'electronic diff lock by the brakes: not fitted to this car (PRESENT 0), or its switches'],
  [/^tyres\.ini \[(FRONT|REAR)\] (TREAD_COVER|TREAD_DEPTH)$/, "a wet tyre's tread on a copy of a dry compound: the rain tyres are derived (F1 2007)"],
  [/^car\.ini \[FUEL_EXT\] KG_PER_LITER$/, "fuel density: the sim's own"],
  [/^engine\.ini \[OVERLAP\] /, 'valve overlap (FREQUENCY 0, GAIN 0 in the F1 2007): not modelled'],
  [/^suspensions\.ini \[(FRONT|REAR)\] MOTION_RATIO$/, "a motion-ratio table (the M6): SPRING_RATE is taken as the wheel rate its own comment names; the table's effect on it is not documented, so it is left out"],
  [/^tyres\.ini \[(FRONT|REAR)\] CAMBER_GAIN$/, 'a key no documented tyre data version reads (the M6): not carried'],
  [/^engine\.ini \[MAP\] /, 'engine maps: the default one (MAP_4 on the M6) is a flat 1.0, so the power curve stands as it is; the others are not offered'],
  [/^engine\.ini \[FUEL_CONSUMPTION\] /, 'fuel use from thermal efficiency: the profile\'s flow per 1000 rpm stands in'],
  [/^brakes\.ini \[TEMPS_(FRONT|REAR)\] (COOL_SPEED_FACTOR_0|CORE_TRANSFER_IN|CORE_TRANSFER_OUT|CORE_TRANSFER_AIR|RADIATION_CONSTANT)$/, "an extension's brake core heat: this sim's own disc model by material"],
  [/^aero\.ini \[FIN_1\] (LUT_AOA_CL|LUT_GH_CL|LUT_GH_CD|ANGLE|YAW_CL_GAIN|ZONE_)/, 'a side fin with no lift (CL_GAIN 0) on a flat height table: only its drag against yaw is carried'],
  [/^electronics\.ini \[(ABS_EXT|ABS_TARGET_CONTROLLER_\d|ABS_GAIN_CONTROLLER_\d)\] /, "an extension's ABS controllers (slip window and gain loops): the ABS here is one slip target a level"],
];

/** With `--unread`: the source's physics keys this suite never read, grouped by why they are not carried */
function listUnread(mod: ModData): void {
  const byReason = new Map<string, Set<string>>();
  const note = (id: string) => {
    const reason = NOT_CARRIED.find(([re]) => re.test(id))?.[1] ?? 'UNEXPLAINED';
    let set = byReason.get(reason);
    if (!set) byReason.set(reason, (set = new Set()));
    set.add(id);
  };
  // A compound's numbered sections (FRONT_2, THERMAL_REAR_1) are one kind
  const kind = (name: string) => name.replace(/^((?:THERMAL_)?(?:FRONT|REAR))_\d+$/, '$1');
  for (const file of PHYSICS_FILES) {
    if (!mod.has(file)) continue;
    const { keys, sections } = mod.unread(file);
    for (const [name, left] of Object.entries(keys)) {
      if (NOT_PHYSICS_SECTION.test(name)) continue;
      for (const key of left) if (!NOT_PHYSICS_KEY.test(key)) note(`${file} [${kind(name)}] ${key}`);
    }
    // A section never opened: one line for it, unless it is another compound's (a tyre the car here doesn't fit)
    for (const name of sections) {
      if (NOT_PHYSICS_SECTION.test(name) || /^(THERMAL_)?(FRONT|REAR)(_\d+)?$/.test(name)) continue;
      note(`${file} [${name}] *`);
    }
  }
  for (const [reason, ids] of [...byReason].sort(([a], [b]) => (a === 'UNEXPLAINED' ? 1 : b === 'UNEXPLAINED' ? -1 : a.localeCompare(b)))) {
    console.log(`        ${reason}:`);
    console.log(`          ${[...ids].map((id) => id.replace(/\.ini/, '')).join(', ')}`);
  }
}

// ---------------------------------------------------------------------------
// Parts shared by the cars
// ---------------------------------------------------------------------------

/** A compound's data for one axle: the front's, with the rear's overrides on top */
function axleTyre(compound: TyresCompoundData, axle: 'front' | 'rear') {
  const rear = axle === 'rear' ? compound.rearOverride : undefined;
  return {
    geometry: compound[axle] as TyreGeometry,
    model: { ...compound.modelData, ...rear?.modelData },
    camber: { ...compound.camberData, ...rear?.camberData },
    pressure: { ...compound.pressureData, ...rear?.pressureData },
    thermal: { ...compound.thermalData, ...rear?.thermalData },
    wear: compound.wear,
  };
}
type AxleTyre = ReturnType<typeof axleTyre>;

/** tyres.ini keys → what the config holds for them */
const TYRE_KEYS: Record<string, (t: AxleTyre) => number | undefined> = {
  WIDTH: (t) => t.geometry.width,
  RADIUS: (t) => t.geometry.radius,
  RIM_RADIUS: (t) => t.geometry.rimRadius,
  DAMP: (t) => t.model.verticalDamping,
  FRICTION_LIMIT_ANGLE: (t) => t.model.friction_limit_angle,
  FLEX_GAIN: (t) => t.model.peakSlipLoadGain,
  PRESSURE_FLEX_GAIN: (t) => t.model.peakSlipPressureGain,
  COMBINED_FACTOR: (t) => t.model.combinedExponent,
  CX_MULT: (t) => t.model.longStiffnessMult,
  SPEED_SENSITIVITY: (t) => t.model.speedSensitivity,
  XMU: (t) => t.model.curveFullness,
  FALLOFF_LEVEL: (t) => t.model.falloff_level,
  FALLOFF_SPEED: (t) => t.model.falloff_slope,
  RELAXATION_LENGTH: (t) => t.model.relaxationLengthY,
  // Newtons per kN of load, and per kN per (m/s)²
  ROLLING_RESISTANCE_0: (t) => t.model.rollingResistance * 1000,
  ROLLING_RESISTANCE_1: (t) => (t.model.rollingResistanceSpeedSq ?? 0) * 1000,
  CAMBER_GAIN: (t) => t.camber.camberGain,
  DCAMBER_0: (t) => t.camber.dcamber0,
  DCAMBER_1: (t) => t.camber.dcamber1,
  PRESSURE_IDEAL: (t) => t.pressure.optimalPsi,
  PRESSURE_D_GAIN: (t) => t.pressure.pressureGripLossPerPsi,
  FZ0: (t) => t.model.Fz0,
  LS_EXPY: (t) => t.model.lsExpY,
  LS_EXPX: (t) => t.model.lsExpX,
  BRAKE_DX_MOD: (t) => t.model.brakeDxMod,
  // Millimetres of radius per rad/s of spin
  RADIUS_ANGULAR_K: (t) => (t.geometry.radiusGrowthPerRadS ?? NaN) * 1000,
  // Thousandths of the free-rolling drag per unit of slip over the peak slip
  ROLLING_RESISTANCE_SLIP: (t) => (t.model.rollingResistanceSlipGain ?? NaN) * 1000,
  PRESSURE_RR_GAIN: (t) => t.pressure.pressureRollingGain,
  // The garage pressure, where the config takes the data's
  PRESSURE_STATIC: (t) => t.pressure.setPsi,
};

interface TyreCheck {
  /** tyres.ini section (`FRONT`, `REAR_2`, …) and its thermal section */
  sectionName: string;
  thermalName: string;
  keys: string[];
  /** Tables to compare: load curves up to this load (N), the radial rate, wear, temperature, the tread's gains */
  loadCurvesToN?: number;
  rate?: boolean;
  wear?: boolean;
  thermalCurve?: boolean;
  tread?: boolean;
}

function checkTyre(label: string, mod: ModData, tyre: AxleTyre, c: TyreCheck): void {
  const num = (key: string) => mod.num('tyres.ini', c.sectionName, key);
  for (const key of c.keys) eq(`${label} ${key}`, TYRE_KEYS[key](tyre) ?? NaN, num(key));
  if (c.loadCurvesToN) {
    sameCurve(`${label} DY_CURVE`, upTo(tyre.model.dyCurve ?? [], c.loadCurvesToN), mod.lutOf('tyres.ini', c.sectionName, 'DY_CURVE'), 1e-3);
    sameCurve(`${label} DX_CURVE`, upTo(tyre.model.dxCurve ?? [], c.loadCurvesToN), mod.lutOf('tyres.ini', c.sectionName, 'DX_CURVE'), 1e-3);
  }
  if (c.rate) {
    // RATE at the static pressure, growing by PRESSURE_SPRING_GAIN per psi
    const scaleRate = tyre.geometry.verticalRateScale ?? 1;
    for (const psi of [num('PRESSURE_STATIC'), num('PRESSURE_IDEAL')])
      eq(`${label} RATE at ${psi} psi`, lutAt(tyre.pressure.pressureSpringCurve, psi) * scaleRate, num('RATE') + num('PRESSURE_SPRING_GAIN') * (psi - num('PRESSURE_STATIC')), 1e-3);
  }
  if (c.wear) sameCurve(`${label} WEAR_CURVE`, tyre.wear?.curve ?? [], mod.lutOf('tyres.ini', c.sectionName, 'WEAR_CURVE'), 0.05);
  if (c.thermalCurve) sameCurve(`${label} PERFORMANCE_CURVE`, tyre.thermal.thermalPerformanceCurve, mod.lutOf('tyres.ini', c.thermalName, 'PERFORMANCE_CURVE'), 1e-3);
  if (c.tread) {
    const t = (key: string) => mod.num('tyres.ini', c.thermalName, key);
    eq(`${label} GRAIN_GAIN`, tyre.thermal.tread?.grainGain ?? NaN, t('GRAIN_GAIN'));
    eq(`${label} GRAIN_GAMMA`, tyre.thermal.tread?.grainGamma ?? NaN, t('GRAIN_GAMMA'));
    eq(`${label} BLISTER_GAIN`, tyre.thermal.tread?.blisterGain ?? NaN, t('BLISTER_GAIN'));
    eq(`${label} BLISTER_GAMMA`, tyre.thermal.tread?.blisterGamma ?? NaN, t('BLISTER_GAMMA'));
  }
}

/** Mass, inertia box (its yaw unless `ownYaw`), steering, wheelbase, tracks, hub masses, weight split */
function checkChassis(label: string, mod: ModData, config: CarPhysicsConfig, ownYaw = false): void {
  const ch = config.chassis;
  const mass = mod.num('car.ini', 'BASIC', 'TOTALMASS');
  eq(`${label} TOTALMASS`, ch.totalMassKg, mass);
  const [w, h, l] = mod.vec('car.ini', 'BASIC', 'INERTIA');
  const box = (a: number, b: number) => (mass / 12) * (a * a + b * b);
  eq(`${label} INERTIA pitch`, ch.inertia.pitch, box(h, l));
  eq(`${label} INERTIA roll`, ch.inertia.roll, box(w, h));
  if (!ownYaw) eq(`${label} INERTIA yaw`, ch.inertia.yaw, box(w, l));
  eq(`${label} STEER_LOCK / STEER_RATIO`, ch.maxRoadWheelDeg, mod.num('car.ini', 'CONTROLS', 'STEER_LOCK') / mod.num('car.ini', 'CONTROLS', 'STEER_RATIO'));
  const s = (sec: string, key: string) => mod.num('suspensions.ini', sec, key);
  eq(`${label} WHEELBASE`, ch.wheelbase, s('BASIC', 'WHEELBASE'));
  eq(`${label} CG_LOCATION`, ch.frontWeightFraction, s('BASIC', 'CG_LOCATION'));
  eq(`${label} TRACK front`, ch.trackWidthFront, s('FRONT', 'TRACK'));
  eq(`${label} TRACK rear`, ch.trackWidthRear, s('REAR', 'TRACK'));
  eq(`${label} HUB_MASS front`, ch.unsprungMassFront, s('FRONT', 'HUB_MASS'));
  eq(`${label} HUB_MASS rear`, ch.unsprungMassRear, s('REAR', 'HUB_MASS'));
  const tank = mod.vec('car.ini', 'FUELTANK', 'POSITION');
  eq(`${label} FUELTANK POSITION y`, ch.fuelTank?.y ?? NaN, tank[1]);
  eq(`${label} FUELTANK POSITION z`, ch.fuelTank?.z ?? NaN, tank[2]);
  eq(`${label} ANGULAR_INERTIA front`, ch.wheelInertiaFront, mod.num('tyres.ini', 'FRONT', 'ANGULAR_INERTIA'));
  eq(`${label} ANGULAR_INERTIA rear`, ch.wheelInertiaRear, mod.num('tyres.ini', 'REAR', 'ANGULAR_INERTIA'));
}

/** Rate of a stop the source data gives no rate for: a strut's or a heave element's own bump stop (N/m) */
const RIGID_STOP_RATE = 500_000;

const HARDPOINT_KEYS = ['WBCAR_TOP_FRONT', 'WBCAR_TOP_REAR', 'WBCAR_BOTTOM_FRONT', 'WBCAR_BOTTOM_REAR', 'WBTYRE_TOP', 'WBTYRE_BOTTOM', 'WBCAR_STEER', 'WBTYRE_STEER'];

/** The stops of an axle from static ride, as the source's design-position data gives them */
function sourceStops(mod: ModData, axle: 'FRONT' | 'REAR'): ModCornerStops {
  const s = (sec: string, key: string) => mod.num('suspensions.ini', sec, key);
  const sprungKg = mod.num('car.ini', 'BASIC', 'TOTALMASS') - 2 * s('FRONT', 'HUB_MASS') - 2 * s('REAR', 'HUB_MASS');
  const front = s('BASIC', 'CG_LOCATION');
  const heave = `HEAVE_${axle}`;
  const hasHeave = Number.isFinite(s(heave, 'SPRING_RATE'));
  return modCornerStops({
    staticLoadN: (sprungKg * G * (axle === 'FRONT' ? front : 1 - front)) / 2,
    springRate: s(axle, 'SPRING_RATE'),
    rodLength: s(axle, 'ROD_LENGTH'),
    packerRange: s(axle, 'PACKER_RANGE'),
    bumpStopUp: s(axle, 'BUMPSTOP_UP'),
    bumpStopDn: s(axle, 'BUMPSTOP_DN'),
    heave: hasHeave ? { springRate: s(heave, 'SPRING_RATE'), rodLength: s(heave, 'ROD_LENGTH'), packerRange: s(heave, 'PACKER_RANGE'), bumpStopUp: s(heave, 'BUMPSTOP_UP') } : undefined,
  });
}

/** Springs, bars, dampers, hardpoints, stops (from static ride) and the CG height they put the body at */
/**
 * `slightProgression`: a spring progression the config leaves out, held to under 1 % of the rate by the farthest stop.
 * `noRide`: the data names no ride-height pickups (car.ini has no [RIDE]); the car's own section checks the plane it
 * reads the ride at instead
 */
function checkSuspension(label: string, mod: ModData, config: CarPhysicsConfig, opts: { hardpoints: { front: number[]; rear: number[] }; strutFront?: boolean; slightProgression?: boolean; noRide?: boolean }): void {
  const s = (sec: string, key: string) => mod.num('suspensions.ini', sec, key);
  const stops = { FRONT: sourceStops(mod, 'FRONT'), REAR: sourceStops(mod, 'REAR') };
  for (const axle of ['FRONT', 'REAR'] as const) {
    const lower = axle === 'FRONT' ? 'front' : 'rear';
    const sus = config.suspensions[lower];
    const damp = config.suspensions.dampers_controller[lower];
    const name = `${label} ${lower}`;
    eq(`${name} STATIC_CAMBER`, sus.staticCamber, s(axle, 'STATIC_CAMBER'));
    eq(`${name} SPRING_RATE`, sus.springs.wheel_rate, s(axle, 'SPRING_RATE'));
    eq(`${label} ARB ${lower}`, sus.arb, s('ARB', axle));
    eq(`${name} DAMP_BUMP`, damp.base.slow_bump, s(axle, 'DAMP_BUMP'));
    eq(`${name} DAMP_FAST_BUMP`, damp.base.fast_bump, s(axle, 'DAMP_FAST_BUMP'));
    eq(`${name} DAMP_REBOUND`, damp.base.slow_rebound, s(axle, 'DAMP_REBOUND'));
    eq(`${name} DAMP_FAST_REBOUND`, damp.base.fast_rebound, s(axle, 'DAMP_FAST_REBOUND'));
    eq(`${name} DAMP_FAST_BUMPTHRESHOLD`, damp.fastThresholdMs ?? NaN, s(axle, 'DAMP_FAST_BUMPTHRESHOLD'));
    eq(`${name} DAMP_FAST_REBOUNDTHRESHOLD`, damp.fastReboundThresholdMs ?? NaN, s(axle, 'DAMP_FAST_REBOUNDTHRESHOLD'));

    // Packers and bump stop from static ride: the nearer is the config's first stop, the farther its second
    const st = stops[axle];
    const near = Math.min(st.packerGapM, st.bumpStopGapM);
    const far = Math.max(st.packerGapM, st.bumpStopGapM);
    eq(`${name} first stop from static ride`, sus.bumpStop.range, near, 1e-4);
    if (sus.bumpStop.hardStop) eq(`${name} second stop from static ride`, sus.bumpStop.hardStop.range, far, 1e-4);
    eq(`${name} droop from static ride`, sus.droopTravel, st.droopM, 1e-4);
    // The packers work at BUMP_STOP_RATE, and so does a wishbone corner's bump stop (a strut's is rigid); where the two
    // meet at the same travel their rates add
    const packerRate = s(axle, 'BUMP_STOP_RATE');
    const stopRate = opts.strutFront && axle === 'FRONT' ? RIGID_STOP_RATE : packerRate;
    const together = Math.abs(st.packerGapM - st.bumpStopGapM) < 1e-4;
    const packerFirst = st.packerGapM <= st.bumpStopGapM;
    eq(`${name} BUMP_STOP_RATE at the first stop`, sus.bumpStop.rate, together ? packerRate + stopRate : packerFirst ? packerRate : stopRate);
    if (sus.bumpStop.hardStop) eq(`${name} BUMP_STOP_RATE at the second stop`, sus.bumpStop.hardStop.rate, packerFirst ? stopRate : packerRate);
    // This model's corner springs are linear
    if (opts.slightProgression) {
      const added = (s(axle, 'PROGRESSIVE_SPRING_RATE') * far) / s(axle, 'SPRING_RATE');
      eq(`${name} PROGRESSIVE_SPRING_RATE under 1 % by the farthest stop`, added < 0.01 ? 0 : added, 0);
    } else eq(`${name} PROGRESSIVE_SPRING_RATE`, 0, s(axle, 'PROGRESSIVE_SPRING_RATE'));

    const heave = `HEAVE_${axle}`;
    if (Number.isFinite(s(heave, 'SPRING_RATE'))) {
      eq(`${name} heave SPRING_RATE`, sus.heave.rate, s(heave, 'SPRING_RATE'));
      eq(`${name} heave PROGRESSIVE_SPRING_RATE`, sus.heave.progressiveRate ?? 0, s(heave, 'PROGRESSIVE_SPRING_RATE'));
      eq(`${name} heave first stop from static ride`, sus.heave.packerGap, Math.min(st.heavePackerGapM, st.heaveBumpStopGapM), 1e-4);
      // A heave element's packers work at its BUMP_STOP_RATE; its own bump stop is rigid
      eq(`${name} heave BUMP_STOP_RATE at the first stop`, sus.heave.packerRate, st.heavePackerGapM <= st.heaveBumpStopGapM ? s(heave, 'BUMP_STOP_RATE') : RIGID_STOP_RATE);
      eq(`${name} heave DAMP_BUMP`, damp.heave.slow_bump, s(heave, 'DAMP_BUMP'));
      eq(`${name} heave DAMP_FAST_BUMP`, damp.heave.fast_bump, s(heave, 'DAMP_FAST_BUMP'));
      eq(`${name} heave DAMP_REBOUND`, damp.heave.slow_rebound, s(heave, 'DAMP_REBOUND'));
      eq(`${name} heave DAMP_FAST_REBOUND`, damp.heave.fast_rebound, s(heave, 'DAMP_FAST_REBOUND'));
      eq(`${name} heave DAMP_FAST_BUMPTHRESHOLD`, damp.heaveFastThresholdMs ?? NaN, s(heave, 'DAMP_FAST_BUMPTHRESHOLD'));
      eq(`${name} heave DAMP_FAST_REBOUNDTHRESHOLD`, damp.heaveFastReboundThresholdMs ?? NaN, s(heave, 'DAMP_FAST_REBOUNDTHRESHOLD'));
    }

    // A strut's top mount is the upright's upper joint; its lower ball joint (where the lower arm meets the upright,
    // WBTYRE_BOTTOM) the lower one, which the strut's own foot (STRUT_TYRE) may or may not share
    for (const i of opts.hardpoints[lower]) {
      const key = opts.strutFront && axle === 'FRONT' && i === 4 ? 'STRUT_CAR' : HARDPOINT_KEYS[i];
      const theirs = mod.vec('suspensions.ini', axle, key);
      const ours = sus.hardpoints?.[i] ?? [NaN, NaN, NaN];
      for (let k = 0; k < 3; k++) eq(`${name} ${key}[${k}]`, ours[k], theirs[k]);
    }
  }

  // CG height: at each axle the tyre's loaded radius (at its ideal pressure) less the wheel centre's height in the body
  // frame, BASEY + the static offset; the CG is the weight split along between
  const bodyHeight = (axle: 'FRONT' | 'REAR') => {
    const t = (key: string) => mod.num('tyres.ini', axle, key);
    const rate = t('RATE') + t('PRESSURE_SPRING_GAIN') * (t('PRESSURE_IDEAL') - t('PRESSURE_STATIC'));
    const sprungKg = mod.num('car.ini', 'BASIC', 'TOTALMASS') - 2 * s('FRONT', 'HUB_MASS') - 2 * s('REAR', 'HUB_MASS');
    const share = axle === 'FRONT' ? s('BASIC', 'CG_LOCATION') : 1 - s('BASIC', 'CG_LOCATION');
    const cornerN = (sprungKg * G * share) / 2 + s(axle, 'HUB_MASS') * G;
    return modBodyHeightM(t('RADIUS'), cornerN / rate, s(axle, 'BASEY'), stops[axle].staticOffsetM);
  };
  const front = bodyHeight('FRONT');
  const rear = bodyHeight('REAR');
  eq(`${label} CG height`, config.chassis.cgHeight, front + (rear - front) * (1 - s('BASIC', 'CG_LOCATION')), 1e-4);
  if (opts.noRide) {
    eq(`${label} front ride height at the floor plane`, config.aero.front_target_height, front + config.aero.floorOffsetY, 1e-4);
    eq(`${label} rear ride height at the floor plane`, config.aero.rear_target_height, rear + config.aero.floorOffsetY, 1e-4);
    return;
  }
  eq(`${label} PICKUP_FRONT_HEIGHT`, config.aero.front_target_height, front + mod.num('car.ini', 'RIDE', 'PICKUP_FRONT_HEIGHT'), 1e-4);
  eq(`${label} PICKUP_REAR_HEIGHT`, config.aero.rear_target_height, rear + mod.num('car.ini', 'RIDE', 'PICKUP_REAR_HEIGHT'), 1e-4);
}

/** Engine, gearbox, clutch, differential, brakes */
/**
 * `dataFrontShare`: a car whose default tune moves the brake bias off the data's checks the data's own share instead.
 * `advancedBrakes`: the torque and its front share from the line pressure and calipers (`acBrakes`), MAX_TORQUE the AI's
 * copy of it
 */
function checkDriveline(label: string, mod: ModData, config: CarPhysicsConfig, opts: { dataFrontShare?: number; advancedBrakes?: boolean } = {}): void {
  const e = (sec: string, key: string) => mod.num('engine.ini', sec, key);
  const d = (sec: string, key: string) => mod.num('drivetrain.ini', sec, key);
  // power.lut is torque at the wheels' side of the driveline: the config's crank power × its efficiency, as torque. A
  // turbo car's curve carries the full-throttle boost: taken off here, as torque ∝ 1 + boost
  const power = mod.lut('power.lut');
  const turbo = config.engine.turbo;
  let worst = 0;
  for (const [rpm, nm] of power) {
    if (rpm <= 0 || rpm > e('ENGINE_DATA', 'LIMITER')) continue;
    const boost = turbo ? 1 + turboSteadyBoost(turbo, rpm) : 1;
    const ours = ((lutAt(config.engine.powerCurve, rpm) * 1000 * 30) / (Math.PI * rpm)) * config.gearbox.efficiency / boost;
    worst = Math.max(worst, Math.abs(ours - nm) / Math.max(1, nm));
  }
  eq(`${label} power.lut (worst point, relative)`, worst, 0, 2e-3);
  eq(`${label} engine MINIMUM`, config.engine.idleRpm, e('ENGINE_DATA', 'MINIMUM'));
  eq(`${label} engine LIMITER`, config.gearbox.gears.redline_rpm, e('ENGINE_DATA', 'LIMITER'));
  eq(`${label} engine + gearbox INERTIA`, config.engine.inertia, e('ENGINE_DATA', 'INERTIA') + d('GEARBOX', 'INERTIA'));
  // The limiter's cut lasts one of its cycles
  eq(`${label} LIMITER_HZ`, config.engine.limiterCutS ?? NaN, 1 / e('ENGINE_DATA', 'LIMITER_HZ'));
  // The overrun line: nothing at idle, the reference torque at the reference speed, straight between
  eq(`${label} COAST_REF`, lutAt(config.engine.coastCurve, e('COAST_REF', 'RPM')), e('COAST_REF', 'TORQUE'));
  eq(`${label} COAST_REF at idle`, lutAt(config.engine.coastCurve, e('ENGINE_DATA', 'MINIMUM')), 0);
  const coastMidRpm = (e('ENGINE_DATA', 'MINIMUM') + e('COAST_REF', 'RPM')) / 2;
  eq(`${label} COAST_REF half way`, lutAt(config.engine.coastCurve, coastMidRpm), e('COAST_REF', 'TORQUE') / 2);
  const count = d('GEARS', 'COUNT');
  eq(`${label} gear COUNT`, config.gearbox.ratios.length, count);
  for (let g = 1; g <= count; g++) eq(`${label} GEAR_${g}`, config.gearbox.ratios[g - 1], d('GEARS', `GEAR_${g}`));
  eq(`${label} GEAR_R`, config.gearbox.reverse, Math.abs(d('GEARS', 'GEAR_R')));
  eq(`${label} FINAL`, config.gearbox.finalDrive, d('GEARS', 'FINAL'));
  const diff = config.differential.settings;
  eq(`${label} diff POWER`, diff.power, d('DIFFERENTIAL', 'POWER'));
  eq(`${label} diff COAST`, diff.coast, d('DIFFERENTIAL', 'COAST'));
  eq(`${label} diff PRELOAD`, diff.preload, d('DIFFERENTIAL', 'PRELOAD'));
  eq(`${label} clutch MAX_TORQUE`, config.clutch.maxTorqueNm, d('CLUTCH', 'MAX_TORQUE'));
  eq(`${label} autoclutch MIN_RPM`, config.clutch.biteRpm, d('AUTOCLUTCH', 'MIN_RPM'));
  eq(`${label} autoclutch MAX_RPM`, config.clutch.lockRpm, d('AUTOCLUTCH', 'MAX_RPM'));
  shiftData(label, config, mod);
  if (opts.advancedBrakes) {
    const adv = acBrakes(mod);
    eq(`${label} brake torque from the calipers`, config.brakes.maxTorqueNm, adv.maxTorqueNm, 1e-4);
    eq(`${label} brake front share by torque`, config.brakes.front_bias, adv.frontShare, 1e-4);
    eq(`${label} brake MAX_TORQUE (the AI's copy) within 2 %`, Math.abs(mod.num('brakes.ini', 'DATA', 'MAX_TORQUE') / adv.maxTorqueNm - 1) < 0.02 ? 0 : 1, 0);
    return;
  }
  eq(`${label} brake MAX_TORQUE`, config.brakes.maxTorqueNm, mod.num('brakes.ini', 'DATA', 'MAX_TORQUE'));
  eq(`${label} brake FRONT_SHARE`, opts.dataFrontShare ?? config.brakes.front_bias, mod.num('brakes.ini', 'DATA', 'FRONT_SHARE'));
}

/**
 * What the simulator's profile carries from the data: the steering ratio (the hand-speed limit's rim lock), the fuel
 * flow per rpm, and the pads' friction against temperature (one curve for all four, so front and rear must agree; no
 * `[TEMPS_*]` in the data means constant brakes, a flat curve)
 */
function checkProfile(label: string, mod: ModData, config: CarPhysicsConfig, profile: CarSimProfile): void {
  eq(`${label} STEER_RATIO`, profile.steerRatio ?? NaN, mod.num('car.ini', 'CONTROLS', 'STEER_RATIO'));
  eq(`${label} FUEL CONSUMPTION`, profile.fuelLPerS1000Rpm ?? NaN, mod.num('car.ini', 'FUEL', 'CONSUMPTION'));
  const ours = config.brakes.padMuCurve ?? [];
  if (mod.sections('brakes.ini').includes('TEMPS_FRONT')) {
    sameCurve(`${label} brake PERF_CURVE front`, ours, mod.lutOf('brakes.ini', 'TEMPS_FRONT', 'PERF_CURVE'), 1e-9);
    sameCurve(`${label} brake PERF_CURVE rear`, ours, mod.lutOf('brakes.ini', 'TEMPS_REAR', 'PERF_CURVE'), 1e-9);
  } else {
    checks++;
    if (!(ours.length > 0 && ours.every(([, y]) => y === 1))) {
      failures.push(`${label} constant brakes`);
      console.log(`FAIL  ${`${label} constant brakes`.padEnd(62)} the data has no [TEMPS_*]: the pad curve must be flat at 1`);
    }
  }
}

// ---------------------------------------------------------------------------
// The cars
// ---------------------------------------------------------------------------

const V10_SHAPE = ['FRICTION_LIMIT_ANGLE', 'FLEX_GAIN', 'PRESSURE_FLEX_GAIN', 'COMBINED_FACTOR', 'CX_MULT', 'SPEED_SENSITIVITY', 'FALLOFF_LEVEL', 'FALLOFF_SPEED'];
const ALL = [0, 1, 2, 3, 4, 5, 6, 7];

section('MTR 496R', 'mt_mtr_496r', (mod) => {
  const config = MTR_496R_CONFIG;
  checkChassis('496R', mod, config);
  checkProfile('496R', mod, config, MTR_496R_SIM_PROFILE);
  checkSuspension('496R', mod, config, { hardpoints: { front: ALL, rear: ALL } });
  checkDriveline('496R', mod, config);
  eq('496R AUTO_SHIFTER UP', config.gearbox.gears.upshift_rpm, mod.num('drivetrain.ini', 'AUTO_SHIFTER', 'UP'));
  eq('496R AUTO_SHIFTER DOWN', config.gearbox.gears.downshift_rpm, mod.num('drivetrain.ini', 'AUTO_SHIFTER', 'DOWN'));
  eq('496R AUTO_CUTOFF_TIME', config.gearbox.shiftTimeS, mod.num('drivetrain.ini', 'GEARBOX', 'AUTO_CUTOFF_TIME') / 1000);
  eq('496R CHANGE_DN_TIME', config.gearbox.downshiftTimeS, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_DN_TIME') / 1000);
  eq('496R brake ADJUST_STEP', config.brakes.ebbStep, mod.num('brakes.ini', 'DATA', 'ADJUST_STEP') / 100);
  eq('496R TC SLIP_RATIO_LIMIT', MTR_496R_ELECTRONICS.tcDefault, mod.num('electronics.ini', 'TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'));
  eq('496R TC RATE_HZ', MTR_496R_ELECTRONICS.tcRateHz, mod.num('electronics.ini', 'TRACTION_CONTROL', 'RATE_HZ'));
  eq('496R TC MIN_SPEED_KMH', MTR_496R_ELECTRONICS.tcMinSpeedKmh, mod.num('electronics.ini', 'TRACTION_CONTROL', 'MIN_SPEED_KMH'));

  eq('496R VIRTUALKM USE_LOAD', compoundData(config, config.compoundSlots.soft).wear?.loadScaled ? 1 : 0, mod.num('tyres.ini', 'VIRTUALKM', 'USE_LOAD'));
  // Wear by load counts the load per 2000 N, not per the tyre's FZ0
  eq('496R VIRTUALKM USE_LOAD load per 2000 N', compoundData(config, config.compoundSlots.soft).wear?.loadRefN ?? NaN, mod.num('tyres.ini', 'VIRTUALKM', 'USE_LOAD') ? 2000 : NaN);
  // Slick Soft / Medium / Hard are the first three compounds
  const keys = [...V10_SHAPE, 'WIDTH', 'RADIUS', 'RIM_RADIUS', 'RADIUS_ANGULAR_K', 'DAMP', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX', 'BRAKE_DX_MOD'];
  (['soft', 'medium', 'hard'] as const).forEach((slot, i) => {
    const compound = compoundData(config, config.compoundSlots[slot]);
    const suffix = i ? `_${i}` : '';
    for (const axle of ['front', 'rear'] as const) {
      const AX = axle.toUpperCase();
      checkTyre(`496R ${slot} ${axle}`, mod, axleTyre(compound, axle), {
        sectionName: `${AX}${suffix}`,
        thermalName: `THERMAL_${AX}${suffix}`,
        keys,
        loadCurvesToN: 20_000,
        rate: true,
        wear: true,
        thermalCurve: true,
        tread: true,
      });
    }
  });

  // Aero: each element's area (chord × span), position, angle and its tables with their gains folded in. The diffuser's
  // angle tables are moved along by the body's static rake, so only their values are compared.
  const wings: [string, string][] = [['FRONT_WING', 'WING_1'], ['REAR_WING', 'WING_2'], ['VENTURI_FLOOR', 'WING_3']];
  for (const [name, sec] of wings) {
    const wing = config.aero.wings.find((w) => w.name === name);
    const a = (key: string) => mod.num('aero.ini', sec, key);
    if (!wing) {
      eq(`496R ${sec} present`, NaN, 1);
      continue;
    }
    eq(`496R ${sec} CHORD × SPAN`, wing.area, a('CHORD') * a('SPAN'));
    eq(`496R ${sec} POSITION z`, wing.positionZ, mod.vec('aero.ini', sec, 'POSITION')[2]);
    eq(`496R ${sec} ANGLE`, wing.angleDeg, a('ANGLE'));
    const cl = scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CL'), a('CL_GAIN'));
    const cd = scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CD'), a('CD_GAIN'));
    if (name === 'VENTURI_FLOOR') {
      wing.lutAOA_CL.forEach(([, y], i) => eq(`496R ${sec} LUT_AOA_CL[${i}]`, y, cl[i]?.[1] ?? NaN, 1e-4));
      wing.lutAOA_CD.forEach(([, y], i) => eq(`496R ${sec} LUT_AOA_CD[${i}]`, y, cd[i]?.[1] ?? NaN, 1e-4));
    } else {
      sameCurve(`496R ${sec} LUT_AOA_CL × CL_GAIN`, wing.lutAOA_CL, cl, 1e-3);
      sameCurve(`496R ${sec} LUT_AOA_CD × CD_GAIN`, wing.lutAOA_CD, cd, 1e-3);
    }
    // 10° of yaw: CL × (1 + YAW_CL_GAIN × the angle in radians)
    eq(`496R ${sec} YAW_CL_GAIN`, lutAt(wing.lutYaw_CL_mult ?? [], 10), 1 + (a('YAW_CL_GAIN') * 10 * Math.PI) / 180, 1e-3);
    // Ground-height tables, read at the element's own height: the config's are moved by the element's height below
    // the ride-height pickup its axle reads (the splitter 4 mm under the front one)
    const drop = name === 'FRONT_WING' ? mod.num('car.ini', 'RIDE', 'PICKUP_FRONT_HEIGHT') - mod.vec('aero.ini', sec, 'POSITION')[1] : 0;
    const shift = (lut: Lut): Lut => lut.map(([x, y]) => [x + drop, y]);
    const ghCl = mod.lutOf('aero.ini', sec, 'LUT_GH_CL');
    const ghCd = mod.lutOf('aero.ini', sec, 'LUT_GH_CD');
    if (ghCl.length) sameCurve(`496R ${sec} LUT_GH_CL`, wing.lutGH_CL_mult, shift(ghCl), 1e-3);
    if (ghCd.length) sameCurve(`496R ${sec} LUT_GH_CD`, wing.lutGH_CD_mult, shift(ghCd), 1e-3);
  }
});

section('Suzuki Liana', 'suzuki_liana', (mod) => {
  const config = SUZUKI_LIANA_CONFIG;
  checkChassis('Liana', mod, config);
  checkProfile('Liana', mod, config, SUZUKI_LIANA_SIM_PROFILE);
  // The front is a strut: its top mount and lower ball joint, the lower arm and the tie rod are the source's; the
  // virtual upper arm is this model's
  checkSuspension('Liana', mod, config, { hardpoints: { front: [2, 3, 4, 5, 6, 7], rear: ALL }, strutFront: true });
  checkDriveline('Liana', mod, config);
  eq('Liana ALTITUDE_SENSITIVITY', config.engine.airDensitySensitivity ?? NaN, mod.num('engine.ini', 'ENGINE_DATA', 'ALTITUDE_SENSITIVITY'));
  const edl = (key: string) => mod.num('electronics.ini', 'EDL', key);
  const lock = config.differential.brakeLock;
  eq('Liana EDL BRAKE_TORQUE_POWER', lock?.power.torqueNm ?? NaN, edl('BRAKE_TORQUE_POWER'));
  eq('Liana EDL DEAD_ZONE_POWER', lock?.power.deadZone ?? NaN, edl('DEAD_ZONE_POWER'));
  eq('Liana EDL MAX_SPIN_POWER', lock?.power.fullSpin ?? NaN, edl('MAX_SPIN_POWER'));
  eq('Liana EDL BRAKE_TORQUE_COAST', lock?.coast.torqueNm ?? NaN, edl('BRAKE_TORQUE_COAST'));
  eq('Liana EDL DEAD_ZONE_COAST', lock?.coast.deadZone ?? NaN, edl('DEAD_ZONE_COAST'));
  eq('Liana EDL MAX_SPIN_COAST', lock?.coast.fullSpin ?? NaN, edl('MAX_SPIN_COAST'));
  eq('Liana CHANGE_UP_TIME', config.gearbox.shiftTimeS, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_UP_TIME') / 1000);
  eq('Liana CHANGE_DN_TIME', config.gearbox.downshiftTimeS, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_DN_TIME') / 1000);
  eq('Liana HANDBRAKE_TORQUE', config.brakes.handbrakeTorqueNm, mod.num('brakes.ini', 'DATA', 'HANDBRAKE_TORQUE'));
  const el = (sec: string, key: string) => mod.num('electronics.ini', sec, key);
  eq('Liana ABS SLIP_RATIO_LIMIT', SUZUKI_LIANA_ELECTRONICS.absDefault, el('ABS', 'SLIP_RATIO_LIMIT'));
  eq('Liana ABS RATE_HZ', SUZUKI_LIANA_ELECTRONICS.absRateHz, el('ABS', 'RATE_HZ'));
  eq('Liana TC SLIP_RATIO_LIMIT', SUZUKI_LIANA_ELECTRONICS.tcDefault, el('TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'));
  eq('Liana TC RATE_HZ', SUZUKI_LIANA_ELECTRONICS.tcRateHz, el('TRACTION_CONTROL', 'RATE_HZ'));
  eq('Liana TC MIN_SPEED_KMH', SUZUKI_LIANA_ELECTRONICS.tcMinSpeedKmh, el('TRACTION_CONTROL', 'MIN_SPEED_KMH'));

  // The street tyre is the first compound: an older tyre data version, with a linear load law and no falloff
  const compound = compoundData(config, config.compoundSlots.soft);
  const keys = ['WIDTH', 'RADIUS', 'RIM_RADIUS', 'DAMP', 'FRICTION_LIMIT_ANGLE', 'XMU', 'SPEED_SENSITIVITY', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_STATIC', 'PRESSURE_D_GAIN'];
  for (const axle of ['front', 'rear'] as const) {
    const AX = axle.toUpperCase();
    const tyre = axleTyre(compound, axle);
    checkTyre(`Liana ${axle}`, mod, tyre, { sectionName: AX, thermalName: `THERMAL_${AX}`, keys, rate: true, wear: true, thermalCurve: true, tread: true });
    // μ = DY0 + DY1 per 2000 N of load
    const t = (key: string) => mod.num('tyres.ini', AX, key);
    for (const fz of [2000, 4000, 6000]) {
      eq(`Liana ${axle} DY0 + DY1 at ${fz} N`, lutAt(tyre.model.dyCurve ?? [], fz), t('DY0') + (t('DY1') * fz) / 2000, 1e-4);
      eq(`Liana ${axle} DX0 + DX1 at ${fz} N`, lutAt(tyre.model.dxCurve ?? [], fz), t('DX0') + (t('DX1') * fz) / 2000, 1e-4);
    }
    eq(`Liana ${axle} no falloff`, tyre.model.use_slip_falloff ? 1 : 0, 0);
  }
});

section('VW Scirocco GTX 16V', 'pfa_vw_scirocco_53b', (mod) => {
  const config = VW_SCIROCCO_CONFIG;
  checkChassis('Scirocco', mod, config);
  checkProfile('Scirocco', mod, config, VW_SCIROCCO_SIM_PROFILE);
  // The front is a strut (its virtual upper arm is this model's); the rear's two arms share one pivot axis in the data,
  // and are solved here as two parallel arms on it (the config says why): only the lower arm's pivots, the ball joints
  // and the toe link's body end are the source's own
  checkSuspension('Scirocco', mod, config, { hardpoints: { front: [2, 3, 4, 5, 6, 7], rear: [2, 3, 4, 5] }, strutFront: true });
  checkDriveline('Scirocco', mod, config);
  eq('Scirocco ALTITUDE_SENSITIVITY', config.engine.airDensitySensitivity ?? NaN, mod.num('engine.ini', 'ENGINE_DATA', 'ALTITUDE_SENSITIVITY'));
  eq('Scirocco CHANGE_DN_TIME', config.gearbox.downshiftTimeS, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_DN_TIME') / 1000);
  eq('Scirocco HANDBRAKE_TORQUE', config.brakes.handbrakeTorqueNm, mod.num('brakes.ini', 'DATA', 'HANDBRAKE_TORQUE'));
  const el = (sec: string, key: string) => mod.num('electronics.ini', sec, key);
  eq('Scirocco ABS SLIP_RATIO_LIMIT', VW_SCIROCCO_ELECTRONICS.absDefault, el('ABS', 'SLIP_RATIO_LIMIT'));
  eq('Scirocco ABS RATE_HZ', VW_SCIROCCO_ELECTRONICS.absRateHz, el('ABS', 'RATE_HZ'));
  eq('Scirocco TC SLIP_RATIO_LIMIT', VW_SCIROCCO_ELECTRONICS.tcDefault, el('TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'));
  eq('Scirocco TC RATE_HZ', VW_SCIROCCO_ELECTRONICS.tcRateHz, el('TRACTION_CONTROL', 'RATE_HZ'));
  eq('Scirocco TC MIN_SPEED_KMH', VW_SCIROCCO_ELECTRONICS.tcMinSpeedKmh, el('TRACTION_CONTROL', 'MIN_SPEED_KMH'));

  // The street tyre in every slot, with the load tables and falloff of the newer tyre data
  const compound = compoundData(config, config.compoundSlots.soft);
  const keys = ['WIDTH', 'RADIUS', 'RIM_RADIUS', 'DAMP', 'XMU', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_STATIC', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX', 'BRAKE_DX_MOD', 'RADIUS_ANGULAR_K', ...V10_SHAPE.filter((k) => k !== 'COMBINED_FACTOR')];
  for (const axle of ['front', 'rear'] as const) {
    const AX = axle.toUpperCase();
    checkTyre(`Scirocco ${axle}`, mod, axleTyre(compound, axle), { sectionName: AX, thermalName: `THERMAL_${AX}`, keys, loadCurvesToN: 24_000, rate: true, wear: true, thermalCurve: true, tread: true });
  }
});

section('BMW M1 Procar', 'pddw_bmw_procar_m1', (mod) => {
  const config = BMW_M1_PROCAR_CONFIG;
  checkChassis('M1', mod, config);
  checkProfile('M1', mod, config, BMW_M1_PROCAR_SIM_PROFILE);
  checkSuspension('M1', mod, config, { hardpoints: { front: ALL, rear: ALL } });
  checkDriveline('M1', mod, config);
  eq('M1 ALTITUDE_SENSITIVITY', config.engine.airDensitySensitivity ?? NaN, mod.num('engine.ini', 'ENGINE_DATA', 'ALTITUDE_SENSITIVITY'));
  eq('M1 CHANGE_DN_TIME', config.gearbox.downshiftTimeS, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_DN_TIME') / 1000);
  const el = (sec: string, key: string) => mod.num('electronics.ini', sec, key);
  eq('M1 ABS SLIP_RATIO_LIMIT', BMW_M1_PROCAR_ELECTRONICS.absDefault, el('ABS', 'SLIP_RATIO_LIMIT'));
  eq('M1 ABS RATE_HZ', BMW_M1_PROCAR_ELECTRONICS.absRateHz, el('ABS', 'RATE_HZ'));
  eq('M1 TC SLIP_RATIO_LIMIT', BMW_M1_PROCAR_ELECTRONICS.tcDefault, el('TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'));
  eq('M1 TC RATE_HZ', BMW_M1_PROCAR_ELECTRONICS.tcRateHz, el('TRACTION_CONTROL', 'RATE_HZ'));
  eq('M1 TC MIN_SPEED_KMH', BMW_M1_PROCAR_ELECTRONICS.tcMinSpeedKmh, el('TRACTION_CONTROL', 'MIN_SPEED_KMH'));

  // The "Vintage Slicks" in every dry slot: the newer tyre data, peak μ at FZ0 falling with load by a power law
  const compound = compoundData(config, config.compoundSlots.soft);
  const keys = ['WIDTH', 'RADIUS', 'RIM_RADIUS', 'DAMP', 'XMU', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_STATIC', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX', 'BRAKE_DX_MOD', 'RADIUS_ANGULAR_K', ...V10_SHAPE.filter((k) => k !== 'COMBINED_FACTOR')];
  for (const axle of ['front', 'rear'] as const) {
    const AX = axle.toUpperCase();
    const tyre = axleTyre(compound, axle);
    checkTyre(`M1 ${axle}`, mod, tyre, { sectionName: AX, thermalName: `THERMAL_${AX}`, keys, rate: true, wear: true, thermalCurve: true, tread: true });
    eq(`M1 ${axle} DY_REF`, tyre.model.Dy0, mod.num('tyres.ini', AX, 'DY_REF'));
    eq(`M1 ${axle} DX_REF`, tyre.model.Dx0, mod.num('tyres.ini', AX, 'DX_REF'));
  }
});

// The Chaparral 2Ds, 1966 and 1967: one data set each, the same electronics, tyres and brakes
for (const [title, folder, label, config, profile] of [
  ['Chaparral 2D (1966)', 'wsc_legends_chaparral_2d_66', '2D 66', CHAPARRAL_2D_CONFIG, CHAPARRAL_2D_SIM_PROFILE],
  ['Chaparral 2D (1967)', 'wsc_legends_chaparral_2d_67', '2D 67', CHAPARRAL_2D_67_CONFIG, CHAPARRAL_2D_67_SIM_PROFILE],
] as const) {
  section(title, folder, (mod) => {
    const c = config as unknown as CarPhysicsConfig;
    checkChassis(label, mod, c);
    checkProfile(label, mod, c, profile);
    // The front tie rod's inner joint departs from the data (the reason is in the config): the data's, as its note gives it
    checkSuspension(label, mod, c, { hardpoints: { front: [0, 1, 2, 3, 4, 5, 7], rear: ALL } });
    const steerJoint = mod.vec('suspensions.ini', 'FRONT', 'WBCAR_STEER');
    eq(`${label} front WBCAR_STEER as noted (0.4238, 0.0535, 0.114)`, [0.4238, 0.0535, 0.114].every((v, k) => v === steerJoint[k]) ? 1 : 0, 1);
    // The default tune moves the bias forward from the data's 56 % (Chaparral2dConfig BRAKES)
    checkDriveline(label, mod, c, { dataFrontShare: 0.56 });
    eq(`${label} ALTITUDE_SENSITIVITY`, c.engine.airDensitySensitivity ?? NaN, mod.num('engine.ini', 'ENGINE_DATA', 'ALTITUDE_SENSITIVITY'));
    eq(`${label} CHANGE_DN_TIME`, c.gearbox.downshiftTimeS ?? NaN, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_DN_TIME') / 1000);
    // No down-shift protection in the data: the box takes one up to the engine's damage threshold
    eq(`${label} DAMAGE RPM_THRESHOLD`, c.gearbox.gears.redline_rpm + (c.gearbox.downshift?.overRevRpm ?? NaN), mod.num('engine.ini', 'DAMAGE', 'RPM_THRESHOLD'));
    const el = (sec: string, key: string) => mod.num('electronics.ini', sec, key);
    eq(`${label} ABS SLIP_RATIO_LIMIT`, CHAPARRAL_2D_ELECTRONICS.absDefault, el('ABS', 'SLIP_RATIO_LIMIT'));
    eq(`${label} ABS RATE_HZ`, CHAPARRAL_2D_ELECTRONICS.absRateHz, el('ABS', 'RATE_HZ'));
    eq(`${label} TC SLIP_RATIO_LIMIT`, CHAPARRAL_2D_ELECTRONICS.tcDefault, el('TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'));
    eq(`${label} TC RATE_HZ`, CHAPARRAL_2D_ELECTRONICS.tcRateHz, el('TRACTION_CONTROL', 'RATE_HZ'));
    eq(`${label} TC MIN_SPEED_KMH`, CHAPARRAL_2D_ELECTRONICS.tcMinSpeedKmh, el('TRACTION_CONTROL', 'MIN_SPEED_KMH'));
    // "LM60" in every dry slot: the newer tyre data, peak μ at FZ0 falling with load by a power law
    const compound = compoundData(c, c.compoundSlots.soft);
    const keys = ['WIDTH', 'RADIUS', 'RIM_RADIUS', 'DAMP', 'XMU', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_STATIC', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX', 'BRAKE_DX_MOD', 'RADIUS_ANGULAR_K', ...V10_SHAPE.filter((k) => k !== 'COMBINED_FACTOR')];
    for (const axle of ['front', 'rear'] as const) {
      const AX = axle.toUpperCase();
      const tyre = axleTyre(compound, axle);
      checkTyre(`${label} ${axle}`, mod, tyre, { sectionName: AX, thermalName: `THERMAL_${AX}`, keys, rate: true, wear: true, thermalCurve: true, tread: true });
      eq(`${label} ${axle} DY_REF`, tyre.model.Dy0, mod.num('tyres.ini', AX, 'DY_REF'));
      eq(`${label} ${axle} DX_REF`, tyre.model.Dx0, mod.num('tyres.ini', AX, 'DX_REF'));
    }
  });
}

// Pfalzdriver's Porsche 934 Turbo RSR: a turbo, a strut front, two tyre sets (the slicks in the soft and medium slots,
// the data's default; the Group 4 tyres in the hard)
section('Porsche 934 Turbo RSR', 'pfa_porsche_934t_rsr_rr', (mod) => {
  const config = PORSCHE_934_RSR_CONFIG as unknown as CarPhysicsConfig;
  const profile = PORSCHE_934_RSR_SIM_PROFILE;
  checkChassis('934', mod, config);
  // The profile's steering and fuel; the pads' friction against temperature is one curve here, the front's: the rear's
  // is the same to 600 °C and falls to 70 % at 800 where the front's falls to 80 %
  eq('934 STEER_RATIO', profile.steerRatio ?? NaN, mod.num('car.ini', 'CONTROLS', 'STEER_RATIO'));
  eq('934 FUEL CONSUMPTION', profile.fuelLPerS1000Rpm ?? NaN, mod.num('car.ini', 'FUEL', 'CONSUMPTION'));
  const pads = config.brakes.padMuCurve ?? [];
  sameCurve('934 brake PERF_CURVE front', pads, mod.lutOf('brakes.ini', 'TEMPS_FRONT', 'PERF_CURVE'), 1e-9);
  sameCurve('934 brake PERF_CURVE rear (to 600 °C)', upTo(pads, 600), upTo(mod.lutOf('brakes.ini', 'TEMPS_REAR', 'PERF_CURVE'), 600), 1e-9);
  // The front is a strut (its virtual upper arm is this model's)
  checkSuspension('934', mod, config, { hardpoints: { front: [2, 3, 4, 5, 6, 7], rear: ALL }, strutFront: true });
  // The strut's foot (STRUT_TYRE) is the upright's lower ball joint, the config's sixth hardpoint
  const foot = mod.vec('suspensions.ini', 'FRONT', 'STRUT_TYRE');
  for (let k = 0; k < 3; k++) eq(`934 front STRUT_TYRE[${k}]`, config.suspensions.front.hardpoints?.[5][k] ?? NaN, foot[k]);
  checkDriveline('934', mod, config);
  eq('934 ALTITUDE_SENSITIVITY', config.engine.airDensitySensitivity ?? NaN, mod.num('engine.ini', 'ENGINE_DATA', 'ALTITUDE_SENSITIVITY'));
  eq('934 CHANGE_DN_TIME', config.gearbox.downshiftTimeS ?? NaN, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_DN_TIME') / 1000);
  // No down-shift protection in the data: the box takes one up to the engine's damage threshold
  eq('934 DAMAGE RPM_THRESHOLD', config.gearbox.gears.redline_rpm + (config.gearbox.downshift?.overRevRpm ?? NaN), mod.num('engine.ini', 'DAMAGE', 'RPM_THRESHOLD'));
  eq('934 AUTO_SHIFTER UP', config.gearbox.gears.upshift_rpm, mod.num('drivetrain.ini', 'AUTO_SHIFTER', 'UP'));
  eq('934 AUTO_SHIFTER DOWN', config.gearbox.gears.downshift_rpm, mod.num('drivetrain.ini', 'AUTO_SHIFTER', 'DOWN'));
  eq('934 HANDBRAKE_TORQUE', config.brakes.handbrakeTorqueNm ?? NaN, mod.num('brakes.ini', 'DATA', 'HANDBRAKE_TORQUE'));
  eq('934 brake ADJUST_STEP', config.brakes.ebbStep, mod.num('brakes.ini', 'DATA', 'ADJUST_STEP') / 100);
  const el = (sec: string, key: string) => mod.num('electronics.ini', sec, key);
  const E = PORSCHE_934_RSR_ELECTRONICS;
  eq('934 ABS SLIP_RATIO_LIMIT', E.absDefault, el('ABS_V2', 'SLIP_RATIO_LIMIT'));
  eq('934 ABS RATE_HZ', E.absRateHz, el('ABS_V2', 'RATE_HZ'));
  eq('934 TC SLIP_RATIO_LIMIT', E.tcDefault, el('TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'));
  eq('934 TC RATE_HZ', E.tcRateHz, el('TRACTION_CONTROL', 'RATE_HZ'));
  eq('934 TC MIN_SPEED_KMH', E.tcMinSpeedKmh, el('TRACTION_CONTROL', 'MIN_SPEED_KMH'));

  // The turbo: the boost law, its cap, the lags ((1 − LAG) of the gap closed each step, 333 a second) and the gauge
  const turbo = config.engine.turbo!;
  const t = (key: string) => mod.num('engine.ini', 'TURBO_0', key);
  eq('934 TURBO MAX_BOOST', turbo.maxBoost, t('MAX_BOOST'));
  eq('934 TURBO WASTEGATE (no lower than MAX_BOOST)', turbo.maxBoost, Math.min(t('MAX_BOOST'), t('WASTEGATE')));
  eq('934 TURBO REFERENCE_RPM', turbo.referenceRpm, t('REFERENCE_RPM'));
  eq('934 TURBO GAMMA', turbo.gamma, t('GAMMA'));
  eq('934 TURBO LAG_UP', turbo.spoolUpS, 1 / ((1 - t('LAG_UP')) * AC_PHYSICS_HZ), 1e-3);
  eq('934 TURBO LAG_DN', turbo.spoolDownS, 1 / ((1 - t('LAG_DN')) * AC_PHYSICS_HZ), 1e-3);
  eq('934 TURBO DISPLAY_MAX_BOOST', turbo.displayMaxBoostBar, t('DISPLAY_MAX_BOOST'));
  eq('934 TURBO the throttle inside the boost law', turbo.throttleInBoostLaw ? 1 : 0, 1);
  // The boost controller's wastegate (ctrl_turbo0.ini, by rpm) stands above the turbo's own boost at every rpm, so the
  // config leaves it out
  const ctrl = mod.lutOf('ctrl_turbo0.ini', 'CONTROLLER_0', 'LUT');
  let ctrlBinds = 0;
  for (let rpm = 0; rpm <= mod.num('engine.ini', 'ENGINE_DATA', 'LIMITER'); rpm += 25) {
    if (lutAt(ctrl, rpm) < turboSteadyBoost(turbo, rpm) - 1e-9) ctrlBinds++;
  }
  eq('934 ctrl_turbo0 never under the turbo\'s boost', ctrl.length ? ctrlBinds : NaN, 0);

  // The slicks (FRONT_1 / REAR_1): the newer tyre data, peak μ at FZ0 falling with load by a power law. One wear and
  // one temperature curve, the front's: the rear's wear runs 41 % longer past 2 km and its grip comes in later
  // (58–75 °C), but from 75 to 130 °C they agree within 0.2 %
  const slick = compoundData(config, config.compoundSlots.soft);
  const slickKeys = ['WIDTH', 'RADIUS', 'RIM_RADIUS', 'DAMP', 'XMU', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_STATIC', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX', 'RADIUS_ANGULAR_K', ...V10_SHAPE.filter((k) => k !== 'COMBINED_FACTOR')];
  for (const axle of ['front', 'rear'] as const) {
    const AX = axle.toUpperCase();
    const tyre = axleTyre(slick, axle);
    checkTyre(`934 slick ${axle}`, mod, tyre, { sectionName: `${AX}_1`, thermalName: `THERMAL_${AX}_1`, keys: slickKeys, rate: true, wear: axle === 'front', thermalCurve: axle === 'front', tread: true });
    eq(`934 slick ${axle} DY_REF`, tyre.model.Dy0, mod.num('tyres.ini', `${AX}_1`, 'DY_REF'));
    eq(`934 slick ${axle} DX_REF`, tyre.model.Dx0, mod.num('tyres.ini', `${AX}_1`, 'DX_REF'));
    eq(`934 slick ${axle} no BRAKE_DX_MOD`, tyre.model.brakeDxMod ?? NaN, Number.isFinite(mod.num('tyres.ini', `${AX}_1`, 'BRAKE_DX_MOD')) ? NaN : 0);
    sameCurve(`934 slick ${axle} DCAMBER_LUT`, slick.camberData.dcamberLut ?? [], mod.lutOf('tyres.ini', `${AX}_1`, 'DCAMBER_LUT'), 1e-9);
  }
  const from75 = (lut: Lut): Lut => lut.filter(([x]) => x >= 75 && x <= 130);
  sameCurve('934 slick rear PERFORMANCE_CURVE (75–130 °C)', from75(slick.thermalData.thermalPerformanceCurve), from75(mod.lutOf('tyres.ini', 'THERMAL_REAR_1', 'PERFORMANCE_CURVE')), 2e-3);
  eq('934 VIRTUALKM USE_LOAD', slick.wear?.loadScaled ? 1 : 0, mod.num('tyres.ini', 'VIRTUALKM', 'USE_LOAD'));
  eq('934 COMPOUND_DEFAULT is the slicks (soft)', mod.num('tyres.ini', 'COMPOUND_DEFAULT', 'INDEX'), 1);

  // The Group 4 tyres (FRONT / REAR): grip from the load tables, the newer shape data, the same curves front and rear
  const g4 = compoundData(config, config.compoundSlots.hard);
  const g4Keys = ['WIDTH', 'RADIUS', 'RIM_RADIUS', 'DAMP', 'XMU', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_STATIC', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX', 'BRAKE_DX_MOD', 'RADIUS_ANGULAR_K', ...V10_SHAPE];
  for (const axle of ['front', 'rear'] as const) {
    const AX = axle.toUpperCase();
    const tyre = axleTyre(g4, axle);
    checkTyre(`934 Group 4 ${axle}`, mod, tyre, { sectionName: AX, thermalName: `THERMAL_${AX}`, keys: g4Keys, loadCurvesToN: 24_000, rate: true, wear: true, thermalCurve: true, tread: true });
    sameCurve(`934 Group 4 ${axle} DCAMBER_LUT`, g4.camberData.dcamberLut ?? [], mod.lutOf('tyres.ini', AX, 'DCAMBER_LUT'), 1e-9);
  }

  // Aero: the body as a constant drag at its 0° CD, no lift; the spoiler and the wing with their tables × the gains
  const a0 = (key: string) => mod.num('aero.ini', 'WING_0', key);
  eq('934 WING_0 CHORD × SPAN × CD(0°) × CD_GAIN', config.aero.drag, a0('CHORD') * a0('SPAN') * lutAt(mod.lutOf('aero.ini', 'WING_0', 'LUT_AOA_CD'), 0) * a0('CD_GAIN'), 1e-4);
  eq('934 WING_0 CL_GAIN (no lift)', config.aero.front_lift + config.aero.rear_lift, a0('CL_GAIN'));
  eq('934 WING_0 POSITION y', config.aero.dragCentreY ?? NaN, mod.vec('aero.ini', 'WING_0', 'POSITION')[1]);
  for (const [name, sec] of [['FRONT_WING', 'WING_1'], ['REAR_WING', 'WING_2']] as const) {
    const wing = config.aero.wings.find((w) => w.name === name);
    const a = (key: string) => mod.num('aero.ini', sec, key);
    if (!wing) {
      eq(`934 ${sec} present`, NaN, 1);
      continue;
    }
    const pos = mod.vec('aero.ini', sec, 'POSITION');
    eq(`934 ${sec} CHORD × SPAN`, wing.area, a('CHORD') * a('SPAN'));
    eq(`934 ${sec} POSITION z`, wing.positionZ, pos[2]);
    eq(`934 ${sec} POSITION y`, wing.dragY ?? NaN, pos[1], 1e-3);
    eq(`934 ${sec} ANGLE`, wing.angleDeg, a('ANGLE'));
    sameCurve(`934 ${sec} LUT_AOA_CL × CL_GAIN`, wing.lutAOA_CL, scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CL'), a('CL_GAIN')), 1e-3);
    sameCurve(`934 ${sec} LUT_AOA_CD × CD_GAIN`, wing.lutAOA_CD, scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CD'), a('CD_GAIN')), 1e-3);
    // No yaw gain in the data
    eq(`934 ${sec} no YAW_CL_GAIN`, lutAt(wing.lutYaw_CL_mult ?? [], 10), Number.isFinite(a('YAW_CL_GAIN')) ? NaN : 1);
    // Ground-height tables at the element's own height: the spoiler sits above the front pickup the config reads
    const drop = name === 'FRONT_WING' ? mod.num('car.ini', 'RIDE', 'PICKUP_FRONT_HEIGHT') - pos[1] : 0;
    const shift = (lut: Lut): Lut => lut.map(([x, y]) => [x + drop, y]);
    const ghCl = mod.lutOf('aero.ini', sec, 'LUT_GH_CL');
    const ghCd = mod.lutOf('aero.ini', sec, 'LUT_GH_CD');
    if (ghCl.length) sameCurve(`934 ${sec} LUT_GH_CL`, wing.lutGH_CL_mult, shift(ghCl), 1e-3);
    if (ghCd.length) sameCurve(`934 ${sec} LUT_GH_CD`, wing.lutGH_CD_mult, shift(ghCd), 1e-3);
  }
});

// vityaz's BMW M6 GT3: two turbos as one, the one dry tyre from its load tables, nine aero elements and two fins
section('BMW M6 GT3', 'bm_bmw_m6_gt3', (mod) => {
  const config = BMW_M6_GT3_CONFIG as unknown as CarPhysicsConfig;
  checkChassis('M6', mod, config);
  checkProfile('M6', mod, config, BMW_M6_GT3_SIM_PROFILE);
  checkSuspension('M6', mod, config, { hardpoints: { front: ALL, rear: ALL }, slightProgression: true });
  checkDriveline('M6', mod, config, { advancedBrakes: true });
  eq('M6 ALTITUDE_SENSITIVITY', config.engine.airDensitySensitivity ?? NaN, mod.num('engine.ini', 'ENGINE_DATA', 'ALTITUDE_SENSITIVITY'));
  eq('M6 CHANGE_DN_TIME', config.gearbox.downshiftTimeS ?? NaN, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_DN_TIME') / 1000);
  eq('M6 AUTO_SHIFTER UP', config.gearbox.gears.upshift_rpm, mod.num('drivetrain.ini', 'AUTO_SHIFTER', 'UP'));
  eq('M6 AUTO_SHIFTER DOWN', config.gearbox.gears.downshift_rpm, mod.num('drivetrain.ini', 'AUTO_SHIFTER', 'DOWN'));
  eq('M6 HANDBRAKE_TORQUE', config.brakes.handbrakeTorqueNm ?? NaN, mod.num('brakes.ini', 'DATA', 'HANDBRAKE_TORQUE'));
  eq('M6 brake ADJUST_STEP', config.brakes.ebbStep, mod.num('brakes.ini', 'DATA', 'ADJUST_STEP') / 100);
  const el = (sec: string, key: string) => mod.num('electronics.ini', sec, key);
  const E = BMW_M6_GT3_ELECTRONICS;
  eq('M6 ABS SLIP_RATIO_LIMIT', E.absDefault, el('ABS', 'SLIP_RATIO_LIMIT'));
  eq('M6 ABS RATE_HZ', E.absRateHz, el('ABS', 'RATE_HZ'));
  eq('M6 TC SLIP_RATIO_LIMIT', E.tcDefault, el('TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'));
  eq('M6 TC RATE_HZ', E.tcRateHz, el('TRACTION_CONTROL', 'RATE_HZ'));
  eq('M6 TC MIN_SPEED_KMH', E.tcMinSpeedKmh, el('TRACTION_CONTROL', 'MIN_SPEED_KMH'));
  // Every switch position the data lists is on the config's table: the ABS's, and the TC's the autopilot keeps (the
  // driver's TC levels are on the one scale, tc-levels.ts)
  const onTable = (table: readonly number[], v: number) => (table.some((x) => Math.abs(x - v) < 1e-9) ? v : NaN);
  for (const [, v] of mod.lutOf('electronics.ini', 'ABS', 'CURVE')) eq(`M6 ABS CURVE position ${v}`, onTable(E.absLevels, v), v);
  for (const [, v] of mod.lutOf('electronics.ini', 'TRACTION_CONTROL', 'CURVE')) eq(`M6 TC CURVE position ${v}`, onTable(E.autopilotTcLevels, v), v);

  // The two turbos as one: their boosts add, so the cap and the gauge are the two's sum; the law and the lags are each's
  const turbo = config.engine.turbo!;
  const t = (n: number, key: string) => mod.num('engine.ini', `TURBO_${n}`, key);
  for (const key of ['MAX_BOOST', 'WASTEGATE', 'DISPLAY_MAX_BOOST', 'REFERENCE_RPM', 'GAMMA', 'LAG_UP', 'LAG_DN']) eq(`M6 TURBO_1 ${key} as TURBO_0's`, t(1, key), t(0, key));
  eq('M6 TURBO MAX_BOOST (both)', turbo.maxBoost, Math.min(t(0, 'MAX_BOOST'), t(0, 'WASTEGATE')) + Math.min(t(1, 'MAX_BOOST'), t(1, 'WASTEGATE')));
  eq('M6 TURBO DISPLAY_MAX_BOOST (both)', turbo.displayMaxBoostBar, t(0, 'DISPLAY_MAX_BOOST') + t(1, 'DISPLAY_MAX_BOOST'));
  eq('M6 TURBO REFERENCE_RPM', turbo.referenceRpm, t(0, 'REFERENCE_RPM'));
  eq('M6 TURBO GAMMA', turbo.gamma, t(0, 'GAMMA'));
  eq('M6 TURBO LAG_UP', turbo.spoolUpS, 1 / ((1 - t(0, 'LAG_UP')) * AC_PHYSICS_HZ), 1e-3);
  eq('M6 TURBO LAG_DN', turbo.spoolDownS, 1 / ((1 - t(0, 'LAG_DN')) * AC_PHYSICS_HZ), 1e-3);
  eq('M6 TURBO the throttle inside the boost law', turbo.throttleInBoostLaw ? 1 : 0, 1);
  // The anti-lag in the car's script: each turbo held at its base boost under 20 % pedal, in gear, over 500 rpm
  const scriptPath = join(mod.dir, 'script.lua');
  const script = existsSync(scriptPath) ? readFileSync(scriptPath, 'utf8') : '';
  const luaNum = (key: string) => {
    const m = script.match(new RegExp(`${key}\\s*=\\s*([0-9.]+)(?:\\s*/\\s*([0-9.]+))?`));
    return m ? Number(m[1]) / (m[2] ? Number(m[2]) : 1) : NaN;
  };
  eq('M6 script anti-lag baseBoost (both turbos)', turbo.antiLag?.boost ?? NaN, 2 * luaNum('baseBoost'));
  eq('M6 script anti-lag minRpmForBoost', turbo.antiLag?.minRpm ?? NaN, luaNum('minRpmForBoost'));
  eq('M6 script anti-lag under gas 0.2', turbo.antiLag?.belowPlate ?? NaN, /gas < 0\.2/.test(script) ? 0.2 : NaN);

  // The one dry tyre (FRONT / REAR): grip from its load tables
  const dry = compoundData(config, config.compoundSlots.soft);
  const keys = [...V10_SHAPE, 'WIDTH', 'RADIUS', 'RIM_RADIUS', 'RADIUS_ANGULAR_K', 'DAMP', 'XMU', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_STATIC', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX', 'BRAKE_DX_MOD'];
  for (const axle of ['front', 'rear'] as const) {
    const AX = axle.toUpperCase();
    const tyre = axleTyre(dry, axle);
    checkTyre(`M6 dry ${axle}`, mod, tyre, { sectionName: AX, thermalName: `THERMAL_${AX}`, keys, loadCurvesToN: 20_000, rate: true, wear: true, thermalCurve: true, tread: false });
    // No graining or blistering in the data's heat section
    eq(`M6 dry ${axle} no GRAIN_GAIN`, tyre.thermal.tread?.grainGain ?? 0, Number.isFinite(mod.num('tyres.ini', `THERMAL_${AX}`, 'GRAIN_GAIN')) ? NaN : 0);
    eq(`M6 dry ${axle} no BLISTER_GAIN`, tyre.thermal.tread?.blisterGain ?? 0, Number.isFinite(mod.num('tyres.ini', `THERMAL_${AX}`, 'BLISTER_GAIN')) ? NaN : 0);
    sameCurve(`M6 dry ${axle} DCAMBER_LUT`, dry.camberData.dcamberLut ?? [], mod.lutOf('tyres.ini', AX, 'DCAMBER_LUT'), 1e-9);
    // The peak μ at FZ0 is the load table's there
    eq(`M6 dry ${axle} μ at FZ0 from DY_CURVE`, tyre.model.Dy0, lutAt(mod.lutOf('tyres.ini', AX, 'DY_CURVE'), mod.num('tyres.ini', AX, 'FZ0')), 1e-4);
    eq(`M6 dry ${axle} μ at FZ0 from DX_CURVE`, tyre.model.Dx0, lutAt(mod.lutOf('tyres.ini', AX, 'DX_CURVE'), mod.num('tyres.ini', AX, 'FZ0')), 1e-4);
  }
  eq('M6 VIRTUALKM USE_LOAD', dry.wear?.loadScaled ? 1 : 0, mod.num('tyres.ini', 'VIRTUALKM', 'USE_LOAD'));

  // Aero, element by element in the data's order. The pitch-reading ones (the body, floor and diffuser) have their angle
  // tables moved along by the static rake, so only their values are compared; their ground-height tables are moved by
  // the element's height under the floor plane the config reads
  const order = ['WING_0', 'WING_1', 'WING_2', 'WING_3', 'WING_4', 'WING_5', 'WING_6', 'WING_7', 'WING_8', 'FIN_0', 'FIN_1'];
  eq('M6 aero element count', config.aero.wings.length, order.length);
  order.forEach((sec, i) => {
    const wing = config.aero.wings[i];
    if (!wing) return;
    const a = (key: string) => mod.num('aero.ini', sec, key);
    const pos = mod.vec('aero.ini', sec, 'POSITION');
    eq(`M6 ${sec} CHORD × SPAN`, wing.area, a('CHORD') * a('SPAN'), 1e-4);
    eq(`M6 ${sec} POSITION z`, wing.positionZ, pos[2]);
    eq(`M6 ${sec} POSITION y`, wing.dragY ?? NaN, pos[1], 1e-3);
    if (sec.startsWith('FIN')) {
      // No side force (CL_GAIN 0); the drag as the body slides, from the side table × CD_GAIN
      eq(`M6 ${sec} CL_GAIN (no side force)`, lutAt(wing.lutAOA_CL, 0), a('CL_GAIN'));
      sameCurve(`M6 ${sec} LUT_AOA_CD × CD_GAIN (by yaw)`, (wing.lutYaw_CD_mult ?? []).map(([x, y]) => [x, y * lutAt(wing.lutAOA_CD, 0)] as [number, number]), upTo(scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CD'), a('CD_GAIN')), 90).filter(([x]) => x >= 0), 1e-3);
      return;
    }
    eq(`M6 ${sec} ANGLE`, wing.angleDeg, a('ANGLE'));
    const cl = scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CL'), a('CL_GAIN'));
    const cd = scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CD'), a('CD_GAIN'));
    if (wing.name === 'VENTURI_FLOOR') {
      eq(`M6 ${sec} CL points`, wing.lutAOA_CL.length, cl.length);
      wing.lutAOA_CL.forEach(([, y], k) => eq(`M6 ${sec} LUT_AOA_CL[${k}] × CL_GAIN`, y, cl[k]?.[1] ?? NaN, 1e-4));
      wing.lutAOA_CD.forEach(([, y], k) => eq(`M6 ${sec} LUT_AOA_CD[${k}] × CD_GAIN`, y, cd[k]?.[1] ?? NaN, 1e-4));
    } else {
      sameCurve(`M6 ${sec} LUT_AOA_CL × CL_GAIN`, wing.lutAOA_CL, cl, 1e-3);
      sameCurve(`M6 ${sec} LUT_AOA_CD × CD_GAIN`, wing.lutAOA_CD, cd, 1e-3);
    }
    eq(`M6 ${sec} YAW_CL_GAIN`, lutAt(wing.lutYaw_CL_mult ?? [], 10), 1 + (a('YAW_CL_GAIN') * 10 * Math.PI) / 180, 1e-3);
    const drop = wing.name === 'VENTURI_FLOOR' ? config.aero.floorOffsetY - pos[1] : 0;
    const shift = (lut: Lut): Lut => lut.map(([x, y]) => [x + drop, y]);
    const ghCl = mod.lutOf('aero.ini', sec, 'LUT_GH_CL');
    const ghCd = mod.lutOf('aero.ini', sec, 'LUT_GH_CD');
    // A table that is 1 at every height is no table (wing_0.lut)
    const flat = (lut: Lut) => lut.every(([, y]) => y === 1);
    if (ghCl.length && !flat(ghCl)) sameCurve(`M6 ${sec} LUT_GH_CL`, wing.lutGH_CL_mult, shift(ghCl), 1e-3);
    else eq(`M6 ${sec} no LUT_GH_CL`, lutAt(wing.lutGH_CL_mult, 0.05), 1);
    if (ghCd.length && !flat(ghCd)) sameCurve(`M6 ${sec} LUT_GH_CD`, wing.lutGH_CD_mult, shift(ghCd), 1e-3);
    else eq(`M6 ${sec} no LUT_GH_CD`, lutAt(wing.lutGH_CD_mult, 0.05), 1);
  });
});

// Cimmerian Iter's F1 2007, from the Ferrari F2007's data (the eleven teams share all but their wheelbases, tracks and
// CG): heave springs at both ends, the four dry compounds (Super Soft, Soft, Medium, Hard in their own slots) and their
// warm-up, and the wings and the floor as seven aero elements
section('F1 2007', 'cim_2007_ferrari', (mod) => {
  const config = F12007_CONFIG as unknown as CarPhysicsConfig;
  const profile = F12007_SIM_PROFILE;
  checkChassis('2007', mod, config);
  checkProfile('2007', mod, config, profile);
  checkSuspension('2007', mod, config, { hardpoints: { front: ALL, rear: ALL } });
  checkDriveline('2007', mod, config);
  eq('2007 ALTITUDE_SENSITIVITY', config.engine.airDensitySensitivity ?? NaN, mod.num('engine.ini', 'ENGINE_DATA', 'ALTITUDE_SENSITIVITY'));
  eq('2007 CHANGE_DN_TIME', config.gearbox.downshiftTimeS ?? NaN, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_DN_TIME') / 1000);
  eq('2007 AUTO_SHIFTER UP', config.gearbox.gears.upshift_rpm, mod.num('drivetrain.ini', 'AUTO_SHIFTER', 'UP'));
  eq('2007 AUTO_SHIFTER DOWN', config.gearbox.gears.downshift_rpm, mod.num('drivetrain.ini', 'AUTO_SHIFTER', 'DOWN'));
  eq('2007 HANDBRAKE_TORQUE', config.brakes.handbrakeTorqueNm ?? NaN, mod.num('brakes.ini', 'DATA', 'HANDBRAKE_TORQUE'));
  eq('2007 brake ADJUST_STEP', config.brakes.ebbStep, mod.num('brakes.ini', 'DATA', 'ADJUST_STEP') / 100);
  const el = (sec: string, key: string) => mod.num('electronics.ini', sec, key);
  const E = F12007_ELECTRONICS;
  eq('2007 ABS SLIP_RATIO_LIMIT', E.absDefault, el('ABS', 'SLIP_RATIO_LIMIT'));
  eq('2007 ABS RATE_HZ', E.absRateHz, el('ABS', 'RATE_HZ'));
  eq('2007 TC SLIP_RATIO_LIMIT', E.tcDefault, el('TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'));
  eq('2007 TC RATE_HZ', E.tcRateHz, el('TRACTION_CONTROL', 'RATE_HZ'));
  eq('2007 TC MIN_SPEED_KMH', E.tcMinSpeedKmh, el('TRACTION_CONTROL', 'MIN_SPEED_KMH'));
  // The TC's switch positions (its CURVE) are the loosest of the autopilot's table, in their order (the driver's TC
  // levels are on the one scale, tc-levels.ts)
  const tcCurve = mod.lutOf('electronics.ini', 'TRACTION_CONTROL', 'CURVE');
  const apTc = E.autopilotTcLevels;
  tcCurve.forEach(([, slip], i) => eq(`2007 TC CURVE[${i}]`, apTc[apTc.length - tcCurve.length + i], slip));
  // The autopilot's semi-pro TC (level 6 of its table) is the data's slip limit, and the driver's Pro TC the level
  // nearest it on the scale
  eq('2007 autopilot TC level 6 is SLIP_RATIO_LIMIT', apTc[12 - profile.autopilotTc!.semi_pro], el('TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'));
  eq('2007 Pro TC is the level nearest SLIP_RATIO_LIMIT', E.tcLevels[12 - profile.assistDials.pro.tcLevel], el('TRACTION_CONTROL', 'SLIP_RATIO_LIMIT'), 0.0015);

  // The garage's ranges [setup.ini]: cold pressures, camber, and the wing packages on the wings' own steps and limits
  const st = (sec: string, key: string) => mod.num('setup.ini', sec, key);
  eq('2007 setup PRESSURE MIN', profile.coldPsiRange[0], st('PRESSURE_LF', 'MIN'));
  eq('2007 setup PRESSURE MAX', profile.coldPsiRange[1], st('PRESSURE_LF', 'MAX'));
  eq('2007 setup CAMBER front MIN', profile.frontCamberRange[0], st('CAMBER_LF', 'MIN'));
  eq('2007 setup CAMBER front MAX', profile.frontCamberRange[1], st('CAMBER_LF', 'MAX'));
  eq('2007 setup CAMBER rear MIN', profile.rearCamberRange[0], st('CAMBER_LR', 'MIN'));
  eq('2007 setup CAMBER rear MAX', profile.rearCamberRange[1], st('CAMBER_LR', 'MAX'));
  for (const [preset, [front, rear]] of Object.entries(profile.aeroPackagesDeg)) {
    for (const [sec, wingIdx, offset] of [['WING_1', 0, front], ['WING_2', 1, rear]] as const) {
      const pos = config.aero.wings[wingIdx].angleDeg + offset;
      const onStep = Math.abs(pos / st(sec, 'STEP') - Math.round(pos / st(sec, 'STEP'))) < 1e-9 && pos >= st(sec, 'MIN') && pos <= st(sec, 'MAX');
      eq(`2007 ${preset} ${sec} on a setup step`, onStep ? 1 : 0, 1);
    }
  }

  // Super Soft, Soft, Medium and Hard (FRONT / REAR, FRONT_1–3 / REAR_1–3): grip from the load tables, the newer
  // shape data. One wear curve, the front's; the temperature curves are the same front and rear
  const keys = ['WIDTH', 'RADIUS', 'RIM_RADIUS', 'RADIUS_ANGULAR_K', 'DAMP', 'XMU', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX', 'BRAKE_DX_MOD', ...V10_SHAPE.filter((k) => k !== 'COMBINED_FACTOR')];
  const add1 = (key: string) => mod.num('tyres.ini', 'ADDITIONAL1', key);
  /**
   * The warm-up [THERMAL_*]: the tread 36 cores heavy; the sliding heat, the tread's rolling heat, its air cooling
   * (11/12 of SURFACE_TRANSFER, COOL_FACTOR × at 200 km/h) and the road (a twelfth) at the data's rates on this axle's
   * size; the core (the bulk) joined by 36 × CORE_TRANSFER and warmed by INTERNAL_CORE_TRANSFER × ROLLING_K
   * (F12007Config)
   */
  const checkHeat = (label: string, tyre: AxleTyre, thermalName: string, size: number) => {
    const t = (key: string) => mod.num('tyres.ini', thermalName, key);
    const th = tyre.thermal;
    const core = th.subsurfaceHeatCapacity ?? NaN;
    const tread = th.surfaceHeatCapacity;
    const R = tyre.geometry.radius;
    const ST = t('SURFACE_TRANSFER');
    eq(`${label} the tread: 36 × the core's heat capacity`, tread, 36 * core, 2e-3);
    eq(`${label} FRICTION_K: sliding heat into the tread`, (th.slipHeatShare / (tread * size)) * 12, ST * t('FRICTION_K'), 2e-3);
    eq(`${label} FRICTION_K: from the peak force`, th.slipHeatAtPeak ? 1 : 0, 1);
    eq(`${label} SURFACE_ROLLING_K`, ((th.surfaceHysteresis ?? NaN) / (tread * size)) * 12 * 1000 * R, ST * t('SURFACE_ROLLING_K'), 2e-3);
    eq(`${label} SURFACE_TRANSFER: air at rest (11/12)`, (th.surfaceCooling[0] / tread) * 12 / 11, ST, 2e-3);
    eq(`${label} SURFACE_TRANSFER: no speed-linear cooling`, th.surfaceCooling[1], 0);
    const g200 = th.surfaceCooling[0] + (th.surfaceCooling[2] ?? 0) * (200 / 3.6) ** 2;
    eq(`${label} COOL_FACTOR: × at 200 km/h`, g200 / th.surfaceCooling[0], t('COOL_FACTOR'), 2e-3);
    eq(`${label} SURFACE_TRANSFER: the road (1/12)`, ((th.roadConductance ?? NaN) / tread) * 12, ST, 2e-3);
    eq(`${label} CORE_TRANSFER: 36 × of the core`, (th.surfaceToSubsurfaceTransfer ?? NaN) / (36 * core), t('CORE_TRANSFER'), 5e-3);
    eq(
      `${label} INTERNAL_CORE_TRANSFER × ROLLING_K`,
      ((th.hysteresis * (th.rollingHeatToSubsurface ?? NaN)) / (core * size)) * 1000 * R,
      t('INTERNAL_CORE_TRANSFER') * t('ROLLING_K'),
      5e-3
    );
    eq(`${label} CAMBER_TEMP_SPREAD_K over the three strips`, (th.stripCamberShift ?? NaN) * 3, add1('CAMBER_TEMP_SPREAD_K'), 1e-6);
  };
  (['supersoft', 'soft', 'medium', 'hard'] as const).forEach((slot, i) => {
    const compound = compoundData(config, config.compoundSlots[slot]!);
    for (const axle of ['front', 'rear'] as const) {
      const AX = axle.toUpperCase();
      const sec = i === 0 ? AX : `${AX}_${i}`;
      const tyre = axleTyre(compound, axle);
      checkTyre(`2007 ${slot} ${axle}`, mod, tyre, { sectionName: sec, thermalName: `THERMAL_${sec}`, keys, loadCurvesToN: 24_000, rate: true, wear: axle === 'front', thermalCurve: true, tread: true });
      eq(`2007 ${slot} ${axle} the tables at FZ0 (DY)`, tyre.model.Dy0, lutAt(mod.lutOf('tyres.ini', sec, 'DY_CURVE'), mod.num('tyres.ini', sec, 'FZ0')), 1e-4);
      eq(`2007 ${slot} ${axle} the tables at FZ0 (DX)`, tyre.model.Dx0, lutAt(mod.lutOf('tyres.ini', sec, 'DX_CURVE'), mod.num('tyres.ini', sec, 'FZ0')), 1e-4);
      sameCurve(`2007 ${slot} ${axle} DCAMBER_LUT`, tyre.camber.dcamberLut ?? [], mod.lutOf('tyres.ini', sec, 'DCAMBER_LUT'), 1e-9);
      eq(`2007 ${slot} ${axle} BLANKETS_TEMP`, tyre.pressure.coldRefC, add1('BLANKETS_TEMP'));
      checkHeat(`2007 ${slot} ${axle}`, tyre, `THERMAL_${sec}`, tyre.geometry.width / compound.front.width);
      // The pressure: set at the blankets' temperature on the data's static pressure and its rise per °C, and rising by
      // that much past it (the carcass stretching)
      const gain = add1('PRESSURE_TEMPERATURE_GAIN');
      eq(`2007 ${slot} ${axle} PRESSURE_STATIC at BLANKETS_TEMP`, tyre.pressure.setPsi ?? NaN, mod.num('tyres.ini', sec, 'PRESSURE_STATIC') + gain * (add1('BLANKETS_TEMP') - 26), 3e-3);
      const stretch = tyre.thermal.rimGas?.carcassVolumeStretchPerPsi ?? NaN;
      const rise = (tyreGaugePressureOfGas(tyre.pressure.setPsi ?? NaN, tyre.pressure.coldRefC, tyre.pressure.coldRefC + 20, stretch) - (tyre.pressure.setPsi ?? NaN)) / 20;
      eq(`2007 ${slot} ${axle} PRESSURE_TEMPERATURE_GAIN past the blankets`, rise, gain, 0.05);
    }
    // The rear's COMBINED_FACTOR is the combined-slip exponent; the front's is 0, which stands for the friction circle
    eq(`2007 ${slot} rear COMBINED_FACTOR`, axleTyre(compound, 'rear').model.combinedExponent ?? NaN, mod.num('tyres.ini', i === 0 ? 'REAR' : `REAR_${i}`, 'COMBINED_FACTOR'));
    eq(`2007 ${slot} front COMBINED_FACTOR 0: the friction circle`, axleTyre(compound, 'front').model.combinedExponent ?? NaN, mod.num('tyres.ini', i === 0 ? 'FRONT' : `FRONT_${i}`, 'COMBINED_FACTOR') === 0 ? 2 : NaN);
  });
  // The data's default compound is the car's: its softest, which a new car starts on
  eq('2007 COMPOUND_DEFAULT 0, the Super Soft, has its own slot', config.compoundSlots.supersoft === 'PhysicsTyreCompound_F1_SuperSoft' && mod.num('tyres.ini', 'COMPOUND_DEFAULT', 'INDEX') === 0 ? 1 : 0, 1);
  const soft = compoundData(config, config.compoundSlots.soft);
  eq('2007 VIRTUALKM USE_LOAD', soft.wear?.loadScaled ? 1 : 0, mod.num('tyres.ini', 'VIRTUALKM', 'USE_LOAD'));
  eq('2007 VIRTUALKM USE_LOAD load per 2000 N', soft.wear?.loadRefN ?? NaN, 2000);
  // What the config leaves out: the Super Soft's copy "Slick" (FRONT_6), and the Intermediate and Wet (FRONT_4,
  // FRONT_5), which carry the Hard's dry grip (the rain tyres are derived instead)
  for (const AX of ['FRONT', 'REAR']) {
    sameCurve(`2007 ${AX}_6 (Slick) is the Super Soft`, mod.lutOf('tyres.ini', `${AX}_6`, 'DY_CURVE'), mod.lutOf('tyres.ini', AX, 'DY_CURVE'), 0);
    for (const n of [4, 5]) sameCurve(`2007 ${AX}_${n} (${n === 4 ? 'Intermediate' : 'Wet'}) has the Hard's grip`, mod.lutOf('tyres.ini', `${AX}_${n}`, 'DY_CURVE'), mod.lutOf('tyres.ini', `${AX}_3`, 'DY_CURVE'), 0);
  }

  // Aero: the body as a constant drag, no lift
  const a0 = (key: string) => mod.num('aero.ini', 'WING_0', key);
  eq('2007 WING_0 CHORD × SPAN × CD(0°) × CD_GAIN', config.aero.drag, a0('CHORD') * a0('SPAN') * lutAt(mod.lutOf('aero.ini', 'WING_0', 'LUT_AOA_CD'), 0) * a0('CD_GAIN'), 1e-4);
  eq('2007 WING_0 no lift', config.aero.front_lift + config.aero.rear_lift, a0('CHORD') * a0('SPAN') * lutAt(mod.lutOf('aero.ini', 'WING_0', 'LUT_AOA_CL'), 0) * a0('CL_GAIN'));
  eq('2007 WING_0 POSITION y', config.aero.dragCentreY ?? NaN, mod.vec('aero.ini', 'WING_0', 'POSITION')[1]);
  // The other six elements, in the data's order: the wings on their setup positions; the floor's pitch elements, whose
  // tables move by the static rake (only their values are compared, then the move); its ground-height elements, which
  // sit level with the pickups their axle reads
  const a = config.aero;
  const rake = (Math.asin((a.rear_target_height - a.front_target_height) / config.chassis.wheelbase) * 180) / Math.PI;
  ['WING_1', 'WING_2', 'WING_3', 'WING_4', 'WING_5', 'WING_6'].forEach((sec, i) => {
    const wing = a.wings[i];
    const n = (key: string) => mod.num('aero.ini', sec, key);
    const pos = mod.vec('aero.ini', sec, 'POSITION');
    const label = `2007 ${sec} (${mod.text('aero.ini', sec, 'NAME')})`;
    if (!wing) {
      eq(`${label} present`, NaN, 1);
      return;
    }
    eq(`${label} CHORD × SPAN`, wing.area, n('CHORD') * n('SPAN'));
    eq(`${label} POSITION z`, wing.positionZ, pos[2]);
    eq(`${label} POSITION y`, wing.dragY ?? NaN, pos[1]);
    eq(`${label} ANGLE`, wing.angleDeg, n('ANGLE'));
    eq(`${label} reads its own axle's pickup`, wing.heightRef === (pos[2] >= 0 ? 'front' : 'rear') ? 1 : 0, 1);
    const cl = scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CL'), n('CL_GAIN'));
    const cd = scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CD'), n('CD_GAIN'));
    if (sec === 'WING_3' || sec === 'WING_5') {
      eq(`${label} a floor element (reads the pitch)`, wing.name === 'VENTURI_FLOOR' ? 1 : 0, 1);
      eq(`${label} LUT_AOA_CL points`, wing.lutAOA_CL.length, cl.length);
      wing.lutAOA_CL.forEach(([x, y], k) => {
        eq(`${label} LUT_AOA_CL[${k}] × CL_GAIN`, y, cl[k]?.[1] ?? NaN, 1e-4);
        eq(`${label} LUT_AOA_CL[${k}] moved by the static rake`, x - (cl[k]?.[0] ?? NaN), rake, 1e-4);
      });
      if (n('CD_GAIN') === 0) eq(`${label} no drag (CD_GAIN 0)`, Math.max(...wing.lutAOA_CD.map(([, y]) => Math.abs(y))), 0);
      else wing.lutAOA_CD.forEach(([x, y], k) => {
        eq(`${label} LUT_AOA_CD[${k}] × CD_GAIN`, y, cd[k]?.[1] ?? NaN, 1e-4);
        eq(`${label} LUT_AOA_CD[${k}] moved by the static rake`, x - (cd[k]?.[0] ?? NaN), rake, 1e-4);
      });
    } else {
      eq(`${label} a ${i < 2 ? 'wing' : 'floor element'}`, wing.name === (i === 0 ? 'FRONT_WING' : i === 1 ? 'REAR_WING' : 'VENTURI_FLOOR') ? 1 : 0, 1);
      sameCurve(`${label} LUT_AOA_CL × CL_GAIN`, wing.lutAOA_CL, cl, 1e-3);
      sameCurve(`${label} LUT_AOA_CD × CD_GAIN`, wing.lutAOA_CD, cd, 1e-3);
    }
    // Ground-height tables against the pickup the element's axle reads: moved by the element's height below it (none)
    const pickup = mod.num('car.ini', 'RIDE', pos[2] >= 0 ? 'PICKUP_FRONT_HEIGHT' : 'PICKUP_REAR_HEIGHT');
    const drop = i < 2 ? 0 : pickup - pos[1];
    eq(`${label} level with the pickup`, i < 2 ? 0 : drop, 0);
    const shift = (lut: Lut): Lut => lut.map(([x, y]) => [x + drop, y]);
    sameCurve(`${label} LUT_GH_CL`, wing.lutGH_CL_mult, shift(mod.lutOf('aero.ini', sec, 'LUT_GH_CL')), 1e-3);
    sameCurve(`${label} LUT_GH_CD`, wing.lutGH_CD_mult, shift(mod.lutOf('aero.ini', sec, 'LUT_GH_CD')), 1e-3);
    // 10° of yaw: CL × (1 + YAW_CL_GAIN × the angle in radians)
    eq(`${label} YAW_CL_GAIN`, lutAt(wing.lutYaw_CL_mult ?? [], 10), 1 + (n('YAW_CL_GAIN') * 10 * Math.PI) / 180, 1e-3);
  });
  eq('2007 seven elements, no more', a.wings.length + 1, mod.sections('aero.ini').filter((s) => /^WING_\d+$/.test(s)).length);
  // The plank is the body's ground collider [colliders.ini COLLIDER_0]
  const centre = mod.vec('colliders.ini', 'COLLIDER_0', 'CENTRE');
  const size = mod.vec('colliders.ini', 'COLLIDER_0', 'SIZE');
  eq('2007 COLLIDER_0 underside', a.plank?.y ?? NaN, centre[1] - size[1] / 2);
  eq('2007 COLLIDER_0 front', a.plank?.frontZ ?? NaN, centre[2] + size[2] / 2);
  eq('2007 COLLIDER_0 rear', a.plank?.rearZ ?? NaN, centre[2] - size[2] / 2);
});

/** A gear change by the car's own data: the time between gears, the ignition cut, the down-shift's clutch and blip */
// Exzzeria's Pagani Zonda C12R: one dry tyre on the newer tyre data's reference grip, a body that neither lifts nor
// drags, two wings and two diffuser elements, brakes on the rear wheels alone, no driver aids
section('Pagani Zonda C12R', 'exzzeria_pagani_zonda_c12r', (mod) => {
  const config = ZONDA_C12R_CONFIG as unknown as CarPhysicsConfig;
  // Its own yaw inertia, the front tie rod's inner joint and the tyres' peak slip angle depart from the data (the
  // reasons are in the config): the data's values here, as the config's notes give them
  const inertiaBox = mod.vec('car.ini', 'BASIC', 'INERTIA');
  eq('C12R INERTIA as noted (1 × 0.5 × 2.5 m)', [1, 0.5, 2.5].every((v, k) => v === inertiaBox[k]) ? 1 : 0, 1);
  checkChassis('C12R', mod, config, true);
  checkProfile('C12R', mod, config, ZONDA_C12R_SIM_PROFILE);
  checkSuspension('C12R', mod, config, { hardpoints: { front: [0, 1, 2, 3, 4, 5, 7], rear: ALL }, noRide: true });
  const steerJoint = mod.vec('suspensions.ini', 'FRONT', 'WBCAR_STEER');
  eq('C12R front WBCAR_STEER as noted (0.5, 0.1, 0.125)', [0.5, 0.1, 0.125].every((v, k) => v === steerJoint[k]) ? 1 : 0, 1);
  for (const AX of ['FRONT', 'REAR']) eq(`C12R ${AX} FRICTION_LIMIT_ANGLE as noted (15°)`, 15, mod.num('tyres.ini', AX, 'FRICTION_LIMIT_ANGLE'));
  checkDriveline('C12R', mod, config);
  eq('C12R ALTITUDE_SENSITIVITY', config.engine.airDensitySensitivity ?? NaN, mod.num('engine.ini', 'ENGINE_DATA', 'ALTITUDE_SENSITIVITY'));
  eq('C12R CHANGE_DN_TIME', config.gearbox.downshiftTimeS ?? NaN, mod.num('drivetrain.ini', 'GEARBOX', 'CHANGE_DN_TIME') / 1000);
  // No auto-shifter in the data: up where its AI shifts
  eq('C12R ai.ini GEARS UP', config.gearbox.gears.upshift_rpm, mod.num('ai.ini', 'GEARS', 'UP'));
  eq('C12R HANDBRAKE_TORQUE', config.brakes.handbrakeTorqueNm ?? NaN, mod.num('brakes.ini', 'DATA', 'HANDBRAKE_TORQUE'));
  // The ABS the data has switched off: its slip and rate, for the presets that fit one
  const E = ZONDA_C12R_ELECTRONICS;
  eq('C12R ABS PRESENT (none)', 0, mod.num('electronics.ini', 'ABS', 'PRESENT'));
  eq('C12R ABS SLIP_RATIO_LIMIT', E.absDefault, mod.num('electronics.ini', 'ABS', 'SLIP_RATIO_LIMIT'));
  eq('C12R ABS RATE_HZ', E.absRateHz, mod.num('electronics.ini', 'ABS', 'RATE_HZ'));
  eq('C12R no TRACTION_CONTROL', mod.sections('electronics.ini').includes('TRACTION_CONTROL') ? 1 : 0, 0);

  // The plane the ride is read at, and the plank: the ground collider's underside and its length
  const centre = mod.vec('colliders.ini', 'COLLIDER_0', 'CENTRE');
  const size = mod.vec('colliders.ini', 'COLLIDER_0', 'SIZE');
  eq('C12R floor plane: COLLIDER_0 underside', config.aero.floorOffsetY, centre[1] - size[1] / 2);
  eq('C12R plank y', config.aero.plank?.y ?? NaN, centre[1] - size[1] / 2);
  eq('C12R plank front', config.aero.plank?.frontZ ?? NaN, centre[2] + size[2] / 2);
  eq('C12R plank rear', config.aero.plank?.rearZ ?? NaN, centre[2] - size[2] / 2);

  // The one dry tyre (FRONT / REAR): the newer data's reference μ at FZ0, no load tables
  const dry = compoundData(config, config.compoundSlots.soft);
  const keys = [...V10_SHAPE.filter((k) => k !== 'COMBINED_FACTOR' && k !== 'FRICTION_LIMIT_ANGLE'), 'WIDTH', 'RADIUS', 'RIM_RADIUS', 'RADIUS_ANGULAR_K', 'DAMP', 'XMU', 'RELAXATION_LENGTH', 'ROLLING_RESISTANCE_0', 'ROLLING_RESISTANCE_1', 'ROLLING_RESISTANCE_SLIP', 'PRESSURE_RR_GAIN', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_STATIC', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX', 'BRAKE_DX_MOD'];
  for (const axle of ['front', 'rear'] as const) {
    const AX = axle.toUpperCase();
    const tyre = axleTyre(dry, axle);
    checkTyre(`C12R dry ${axle}`, mod, tyre, { sectionName: AX, thermalName: `THERMAL_${AX}`, keys, rate: true, wear: true, thermalCurve: true, tread: true });
    eq(`C12R dry ${axle} DY_REF`, tyre.model.Dy0, mod.num('tyres.ini', AX, 'DY_REF'));
    eq(`C12R dry ${axle} DX_REF`, tyre.model.Dx0, mod.num('tyres.ini', AX, 'DX_REF'));
    // No COMBINED_FACTOR in the data: Assetto Corsa's friction circle
    eq(`C12R dry ${axle} no COMBINED_FACTOR`, tyre.model.combinedExponent ?? NaN, Number.isFinite(mod.num('tyres.ini', AX, 'COMBINED_FACTOR')) ? NaN : 2);
  }

  // Aero, element by element: the body lifts and drags nothing; the diffusers read the body's pitch, so only their table
  // values are compared (their angles move by the static rake)
  const a0 = (key: string) => mod.num('aero.ini', 'WING_0', key);
  eq('C12R WING_0 (body) CL_GAIN', config.aero.front_lift + config.aero.rear_lift, a0('CL_GAIN'));
  eq('C12R WING_0 (body) CD_GAIN', config.aero.drag, a0('CD_GAIN'));
  const order = ['WING_1', 'WING_2', 'WING_3', 'WING_4'];
  eq('C12R aero element count (the body apart)', config.aero.wings.length, order.length);
  order.forEach((sec, i) => {
    const wing = config.aero.wings[i];
    if (!wing) return;
    const a = (key: string) => mod.num('aero.ini', sec, key);
    const pos = mod.vec('aero.ini', sec, 'POSITION');
    eq(`C12R ${sec} CHORD × SPAN`, wing.area, a('CHORD') * a('SPAN'), 1e-4);
    eq(`C12R ${sec} POSITION z`, wing.positionZ, pos[2]);
    eq(`C12R ${sec} POSITION y`, wing.dragY ?? NaN, pos[1], 1e-3);
    eq(`C12R ${sec} ANGLE`, wing.angleDeg, a('ANGLE'));
    const cl = scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CL'), a('CL_GAIN'));
    const cd = scale(mod.lutOf('aero.ini', sec, 'LUT_AOA_CD'), a('CD_GAIN'));
    if (wing.name === 'VENTURI_FLOOR') {
      eq(`C12R ${sec} CL points`, wing.lutAOA_CL.length, cl.length);
      wing.lutAOA_CL.forEach(([, y], k) => eq(`C12R ${sec} LUT_AOA_CL[${k}] × CL_GAIN`, y, cl[k]?.[1] ?? NaN, 1e-4));
      wing.lutAOA_CD.forEach(([, y], k) => eq(`C12R ${sec} LUT_AOA_CD[${k}] × CD_GAIN`, y, cd[k]?.[1] ?? NaN, 1e-4));
    } else {
      sameCurve(`C12R ${sec} LUT_AOA_CL × CL_GAIN`, wing.lutAOA_CL, cl, 1e-3);
      sameCurve(`C12R ${sec} LUT_AOA_CD × CD_GAIN`, wing.lutAOA_CD, cd, 1e-3);
    }
    // No ground-height or yaw tables in the data
    eq(`C12R ${sec} no LUT_GH_CL`, lutAt(wing.lutGH_CL_mult, 0.05), mod.text('aero.ini', sec, 'LUT_GH_CL') === undefined ? 1 : NaN);
    eq(`C12R ${sec} no YAW_CL_GAIN`, lutAt(wing.lutYaw_CL_mult ?? [], 10), Number.isFinite(a('YAW_CL_GAIN')) ? NaN : 1);
  });
});

function shiftData(label: string, config: CarPhysicsConfig, mod: ModData): void {
  const d = (sec: string, key: string) => mod.num('drivetrain.ini', sec, key);
  const gb = config.gearbox;
  eq(`${label} CHANGE_UP_TIME`, gb.upshiftNeutralS ?? NaN, d('GEARBOX', 'CHANGE_UP_TIME') / 1000);
  eq(`${label} AUTO_CUTOFF_TIME`, gb.upshiftCutS ?? NaN, d('GEARBOX', 'AUTO_CUTOFF_TIME') / 1000);
  const dn = gb.downshift;
  eq(`${label} CHANGE_DN_TIME (between gears)`, dn?.neutralS ?? NaN, d('GEARBOX', 'CHANGE_DN_TIME') / 1000);
  eq(`${label} DOWNSHIFT_PROFILE POINT_1`, dn?.clutchReleaseS ?? NaN, d('DOWNSHIFT_PROFILE', 'POINT_1') / 1000);
  eq(`${label} DOWNSHIFT_PROFILE POINT_2`, dn?.clutchHomeS ?? NaN, d('DOWNSHIFT_PROFILE', 'POINT_2') / 1000);
  eq(`${label} AUTOBLIP LEVEL`, dn?.blip?.level ?? NaN, d('AUTOBLIP', 'LEVEL'));
  eq(`${label} AUTOBLIP POINT_0`, dn?.blip?.riseS ?? NaN, d('AUTOBLIP', 'POINT_0') / 1000);
  // A car whose data has no down-shift protection takes its over-rev from elsewhere (the config says where)
  if (dn?.overRevRpm !== undefined && Number.isFinite(d('DOWNSHIFT_PROTECTION', 'OVERREV')))
    eq(`${label} DOWNSHIFT_PROTECTION OVERREV`, dn.overRevRpm, d('DOWNSHIFT_PROTECTION', 'OVERREV'));
}

// The GT3's base is a data set this machine doesn't hold; what it took from its second reference is checked here
section('AMG GT3 (second reference)', 'gt3_ref', (mod) => {
  const config = AMG_GT3_CONFIG;
  const s = (sec: string, key: string) => mod.num('suspensions.ini', sec, key);
  // The anti-roll bars and CX_MULT are tuned off the reference for the GT3's turn-in (AmgGt3Config.ts says how)
  // The endurance balance of performance's trim moves the springs (168 / 132 N/mm), the coast lock (0.58) and the
  // preload (60 Nm) off the reference's: those are held to the trim, the rest to the reference
  eq('GT3 front SPRING_RATE (the endurance trim)', config.suspensions.front.springs.wheel_rate, 168_000);
  eq('GT3 rear SPRING_RATE (the endurance trim)', config.suspensions.rear.springs.wheel_rate, 132_000);
  const diff = config.differential.settings;
  eq('GT3 diff POWER', diff.power, mod.num('drivetrain.ini', 'DIFFERENTIAL', 'POWER'));
  eq('GT3 diff COAST (the endurance trim)', diff.coast, 0.58);
  eq('GT3 diff PRELOAD (the endurance trim)', diff.preload, 60);
  // The gear change is this reference's; the limiter stays the base data set's
  shiftData('GT3', config, mod);
  const compound = compoundData(config, config.compoundSlots.soft);
  const keys = ['FLEX_GAIN', 'PRESSURE_FLEX_GAIN', 'COMBINED_FACTOR', 'SPEED_SENSITIVITY', 'FALLOFF_LEVEL', 'FALLOFF_SPEED', 'PRESSURE_D_GAIN', 'BRAKE_DX_MOD', 'DCAMBER_0', 'DCAMBER_1', 'DAMP'];
  for (const axle of ['front', 'rear'] as const) {
    const AX = axle.toUpperCase();
    checkTyre(`GT3 ${axle}`, mod, axleTyre(compound, axle), { sectionName: AX, thermalName: `THERMAL_${AX}`, keys, tread: true, wear: false });
  }
  // One wear curve per compound, the front's: the reference's grip against distance, the distances × the endurance
  // soft's tread life (0.47)
  const softLife = 0.47;
  sameCurve('GT3 front WEAR_CURVE (distances × the endurance soft\'s 0.47)', (compound.wear?.curve ?? []).map(([km, pct]) => [km / softLife, pct] as [number, number]), mod.lutOf('tyres.ini', 'FRONT', 'WEAR_CURVE'), 0.05);
  eq('GT3 VIRTUALKM USE_LOAD', compound.wear?.loadScaled ? 1 : 0, mod.num('tyres.ini', 'VIRTUALKM', 'USE_LOAD'));
}, false);

// The f12026 car's tyres: C3 / C2 / C1 (the third to fifth compounds) as soft / medium / hard. Its grip above 4 kN is
// this sim's own (the data's falls further than a tyre does at a Formula 1 car's loads), so the load curves are
// compared up to there.
section('f12026 tyres', 'f1_2026_tyres', (mod) => {
  const config = F12026_CAR_CONFIG;
  const keys = [...V10_SHAPE, 'WIDTH', 'RADIUS', 'RIM_RADIUS', 'DAMP', 'RELAXATION_LENGTH', 'CAMBER_GAIN', 'DCAMBER_0', 'DCAMBER_1', 'PRESSURE_IDEAL', 'PRESSURE_D_GAIN', 'FZ0', 'LS_EXPY', 'LS_EXPX'];
  (['soft', 'medium', 'hard'] as const).forEach((slot, i) => {
    const compound = compoundData(config, config.compoundSlots[slot]);
    for (const axle of ['front', 'rear'] as const) {
      const AX = axle.toUpperCase();
      checkTyre(`f12026 ${slot} ${axle}`, mod, axleTyre(compound, axle), {
        sectionName: `${AX}_${i + 2}`,
        thermalName: `THERMAL_${AX}_${i + 2}`,
        keys,
        loadCurvesToN: 4000,
        rate: true,
        tread: true,
      });
    }
  });
});

// ohyeah2389's kart mod, KA100 Senior (the base data with the KA100's car.addon.ini on top): no springs, a solid
// axle and a frame that flexes. Its suspension is the extension's multibody layout, which this model carries as the
// kingpin and tie-rod points on a stiff corner and one twist spring (the reasons in the config), so the generic
// suspension and driveline checks don't apply; these are the values the config takes as they are
section('KA100 kart', 'ohyeah_modular_kart_ka100', (mod) => {
  const config = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
  const ch = config.chassis;
  const s = (sec: string, key: string) => mod.num('suspensions.ini', sec, key);
  const mass = mod.num('car.ini', 'BASIC', 'TOTALMASS');
  eq('KA100 TOTALMASS', ch.totalMassKg, mass);
  // The body here is the kart less its hubs (they ride at their wheels): the INERTIA box of the body's own mass, its yaw
  // with the hubs' m·r² about the body's CG, and the whole kart's front weight (hubs included) the data's CG_LOCATION
  const hubF = s('FRONT', 'HUB_MASS');
  const hubR = s('REAR', 'HUB_MASS');
  const body = mass - 2 * hubF - 2 * hubR;
  const [w, h, l] = mod.vec('car.ini', 'BASIC', 'INERTIA');
  const box = (a: number, b: number) => (body / 12) * (a * a + b * b);
  const wb = s('BASIC', 'WHEELBASE');
  const fw = ch.frontWeightFraction;
  const hubYaw =
    2 * hubF * ((ch.trackWidthFront / 2) ** 2 + (wb * (1 - fw)) ** 2) + 2 * hubR * ((ch.trackWidthRear / 2) ** 2 + (wb * fw) ** 2);
  eq('KA100 INERTIA pitch', ch.inertia.pitch, box(h, l));
  eq('KA100 INERTIA roll', ch.inertia.roll, box(w, h));
  eq('KA100 INERTIA yaw (+ hubs)', ch.inertia.yaw, box(w, l) + hubYaw);
  eq('KA100 STEER_LOCK / STEER_RATIO', ch.maxRoadWheelDeg, mod.num('car.ini', 'CONTROLS', 'STEER_LOCK') / mod.num('car.ini', 'CONTROLS', 'STEER_RATIO'));
  eq('KA100 WHEELBASE', ch.wheelbase, wb);
  eq('KA100 CG_LOCATION (whole kart)', (fw * body + 2 * hubF) / mass, s('BASIC', 'CG_LOCATION'));
  // The track at the wheels: TRACK less the rims' offset each side
  eq('KA100 TRACK front', ch.trackWidthFront, s('FRONT', 'TRACK') - 2 * s('FRONT', 'RIM_OFFSET'));
  eq('KA100 TRACK rear', ch.trackWidthRear, s('REAR', 'TRACK') - 2 * s('REAR', 'RIM_OFFSET'));
  eq('KA100 HUB_MASS front', ch.unsprungMassFront, s('FRONT', 'HUB_MASS'));
  eq('KA100 HUB_MASS rear', ch.unsprungMassRear, s('REAR', 'HUB_MASS'));
  const tank = mod.vec('car.ini', 'FUELTANK', 'POSITION');
  eq('KA100 FUELTANK POSITION y', ch.fuelTank?.y ?? NaN, tank[1]);
  eq('KA100 FUELTANK POSITION z', ch.fuelTank?.z ?? NaN, tank[2]);
  eq('KA100 ANGULAR_INERTIA front', ch.wheelInertiaFront, mod.num('tyres.ini', 'FRONT', 'ANGULAR_INERTIA'));
  eq('KA100 ANGULAR_INERTIA rear', ch.wheelInertiaRear, mod.num('tyres.ini', 'REAR', 'ANGULAR_INERTIA'));
  eq('KA100 STEER_RATIO', KA100_KART_SIM_PROFILE.steerRatio ?? NaN, mod.num('car.ini', 'CONTROLS', 'STEER_RATIO'));
  eq('KA100 FUEL CONSUMPTION', KA100_KART_SIM_PROFILE.fuelLPerS1000Rpm ?? NaN, mod.num('car.ini', 'FUEL', 'CONSUMPTION'));

  // The kingpin (J0 top, J1 bottom) and the tie rod at the setup's default holes (DJ0_POS_A_2 on the steering shaft,
  // DJ0_POS_B on the spindle) as the front's upright and steering points
  const front = config.suspensions.front.hardpoints ?? [];
  const points: [number, string][] = [[4, 'J0_POS'], [5, 'J1_POS'], [6, 'DJ0_POS_A_2'], [7, 'DJ0_POS_B']];
  for (const [i, key] of points) {
    const p = mod.vec('suspensions.ini', 'FRONT', key);
    for (let k = 0; k < 3; k++) eq(`KA100 front ${key}[${k}]`, front[i]?.[k] ?? NaN, p[k]);
  }

  // Engine and driveline
  const e = (sec: string, key: string) => mod.num('engine.ini', sec, key);
  const d = (sec: string, key: string) => mod.num('drivetrain.ini', sec, key);
  const power = mod.lut('power.lut');
  let worst = 0;
  for (const [rpm, nm] of power) {
    if (rpm <= 0 || rpm > e('ENGINE_DATA', 'LIMITER')) continue;
    const ours = ((lutAt(config.engine.powerCurve, rpm) * 1000 * 30) / (Math.PI * rpm)) * config.gearbox.efficiency;
    worst = Math.max(worst, Math.abs(ours - nm) / Math.max(1, nm));
  }
  eq('KA100 power.lut (worst point, relative)', worst, 0, 2e-3);
  eq('KA100 engine LIMITER', config.gearbox.gears.redline_rpm, e('ENGINE_DATA', 'LIMITER'));
  eq('KA100 engine + gearbox INERTIA', config.engine.inertia, e('ENGINE_DATA', 'INERTIA') + d('GEARBOX', 'INERTIA'));
  eq('KA100 LIMITER_HZ', config.engine.limiterCutS ?? NaN, 1 / e('ENGINE_DATA', 'LIMITER_HZ'), 0.02);
  eq('KA100 COAST_REF', lutAt(config.engine.coastCurve, e('COAST_REF', 'RPM')), e('COAST_REF', 'TORQUE'));
  eq('KA100 gear COUNT', config.gearbox.ratios.length, d('GEARS', 'COUNT'));
  eq('KA100 GEAR_1', config.gearbox.ratios[0], d('GEARS', 'GEAR_1'));
  eq('KA100 FINAL', config.gearbox.finalDrive, d('GEARS', 'FINAL'));
  const diff = config.differential.settings;
  eq('KA100 diff POWER', diff.power, d('DIFFERENTIAL', 'POWER'));
  eq('KA100 diff COAST', diff.coast, d('DIFFERENTIAL', 'COAST'));
  eq('KA100 clutch MAX_TORQUE', config.clutch.maxTorqueNm, d('CLUTCH', 'MAX_TORQUE'));
  eq('KA100 autoclutch MIN_RPM', config.clutch.biteRpm, d('AUTOCLUTCH', 'MIN_RPM'));
  eq('KA100 autoclutch MAX_RPM', config.clutch.lockRpm, d('AUTOCLUTCH', 'MAX_RPM'));
  eq('KA100 brake FRONT_SHARE', config.brakes.front_bias, mod.num('brakes.ini', 'DATA', 'FRONT_SHARE'));

  // The slicks
  const compound = compoundData(config, config.compoundSlots.soft);
  for (const axle of ['front', 'rear'] as const) {
    const AX = axle.toUpperCase();
    const t = (key: string) => mod.num('tyres.ini', AX, key);
    const tyre = axleTyre(compound, axle);
    eq(`KA100 ${axle} WIDTH`, tyre.geometry.width, t('WIDTH'));
    eq(`KA100 ${axle} RADIUS`, tyre.geometry.radius, t('RADIUS'));
    eq(`KA100 ${axle} RIM_RADIUS`, tyre.geometry.rimRadius, t('RIM_RADIUS'));
    eq(`KA100 ${axle} RADIUS_ANGULAR_K`, tyre.geometry.radiusGrowthPerRadS ?? NaN, t('RADIUS_ANGULAR_K') / 1000);
    // The data's peak slip angle sets the drive and braking peak (its slip ratio); the cornering peak is this port's
    // own estimate (a kart slick's 7° / 6° at every load, Ka100Config)
    const fla = Math.tan((t('FRICTION_LIMIT_ANGLE') * Math.PI) / 180);
    eq(`KA100 ${axle} FRICTION_LIMIT_ANGLE (slip ratio)`, tyre.model.slip_ratio_limit ?? NaN, Number((fla / (1 + fla)).toFixed(3)));
    eq(`KA100 ${axle} FALLOFF_LEVEL`, tyre.model.falloff_level ?? NaN, t('FALLOFF_LEVEL'));
    eq(`KA100 ${axle} FALLOFF_SPEED`, tyre.model.falloff_slope ?? NaN, t('FALLOFF_SPEED'));
    eq(`KA100 ${axle} RELAXATION_LENGTH`, tyre.model.relaxationLengthY ?? NaN, t('RELAXATION_LENGTH'));
    eq(`KA100 ${axle} ROLLING_RESISTANCE_0`, tyre.model.rollingResistance ?? NaN, t('ROLLING_RESISTANCE_0') / 1000);
    eq(`KA100 ${axle} ROLLING_RESISTANCE_1`, tyre.model.rollingResistanceSpeedSq ?? NaN, t('ROLLING_RESISTANCE_1') / 1000);
    eq(`KA100 ${axle} ROLLING_RESISTANCE_SLIP`, tyre.model.rollingResistanceSlipGain ?? NaN, t('ROLLING_RESISTANCE_SLIP') / 1000);
    eq(`KA100 ${axle} BRAKE_DX_MOD`, tyre.model.brakeDxMod ?? NaN, t('BRAKE_DX_MOD'));
  }
}, false);

console.log(failures.length ? `\n${failures.length} of ${checks} value(s) differ from their source.` : `\nAll ${checks} checked values match their source.`);
if (failures.length) process.exitCode = 1;
