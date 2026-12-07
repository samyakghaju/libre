/**
 * Headless checks of tilt steering's angle math and calibration (src/lib/input/tilt-steer.ts, issues #241 and #258).
 * A simulated device is posed the way a player holds it (which way the screen is turned, how far it leans back, how
 * far it is turned like a wheel), and the beta and gamma a browser would report for that pose (W3C DeviceOrientation)
 * go through the game's math, independently of how the math reads them:
 * - turning the screen like a wheel steers, the right way, in portrait and both landscapes (window.orientation 90 and
 *   −90, screen.orientation.angle 90 and 270), and leaning it forward or back never does (#258: an iPad steered with
 *   the forward tilt);
 * - the frame angle comes from window.orientation first (iOS), then screen.orientation.angle (Android), then the
 *   window's shape;
 * - over the range people drive in, the steering is exactly what the raw angles gave before (the feel is unchanged),
 *   and past it (a landscape screen leaning past upright) it no longer jumps to full lock;
 * - a straight ahead captured in one landscape still steers straight after the screen flips to the other; the old raw
 *   offsets doubled it;
 * - dead zone, range, invert and the saved zero, the Recentre average, and the saved settings.
 *
 *   npx tsx scripts/verify/verify-tilt-calibration.ts
 */
import {
  TILT_DEAD_ZONE_DEG,
  TILT_LINEARITY_DEFAULT,
  TILT_LINEARITY_MAX,
  TILT_LINEARITY_MIN,
  TILT_ZERO_MAX_DEG,
  averageTiltDeg,
  parseTiltZero,
  quarterTurn,
  screenTiltDeg,
  sensorFrameAngle,
  smoothTiltDeg,
  tiltSteerValue,
  tiltToSteer,
  wrapDeg,
} from '../../src/lib/input/tilt-steer';
import {
  DEFAULT_PLAYER_SETTINGS,
  DEFAULT_TOUCH_SETTINGS,
  TOUCH_STEER_SENSITIVITY_MAX,
  TOUCH_STEER_SENSITIVITY_MIN,
  parsePlayerSettings,
} from '../../src/lib/settings/player-settings';
import { SETTINGS_SPLIT } from '../../src/lib/account/save-model';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(96)} ${detail}`);
  if (!ok) failures.push(name);
};
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const RAD = Math.PI / 180;

// ---- The simulated device

type V3 = [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** `v` turned by `deg` about the unit axis `k` (Rodrigues) */
function rotate(v: V3, k: V3, deg: number): V3 {
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  return add(add(scale(v, c), scale(cross(k, v), s)), scale(k, dot(k, v) * (1 - c)));
}

interface Pose {
  /** Which way the screen is turned from the device's natural (portrait) frame: window.orientation's angle */
  screenAngle: number;
  /** How far the screen leans back from upright, degrees (0 upright facing the player, 90 flat facing the sky,
   * negative leaning towards the player past upright) */
  leanBackDeg: number;
  /** Turned like a steering wheel, degrees, clockwise as the player sees it (steering right) positive */
  wheelDeg: number;
  /** Which way the player faces (compass), degrees: no effect on steering */
  headingDeg?: number;
}

/**
 * The beta and gamma a browser reports for a pose: the screen's axes placed in the world (x east, y north, z up),
 * the device's axes from them by the screen's turn, then the W3C Z-X'-Y'' angles of that frame with beta in
 * [−180, 180) and gamma in [−90, 90)
 */
function sensorReading(p: Pose): { alpha: number; beta: number; gamma: number } {
  // The player faces north: the screen upright in front of them, its normal pointing back at them
  let right: V3 = [1, 0, 0];
  let up: V3 = [0, 0, 1];
  let normal: V3 = [0, -1, 0];
  // Lean back about the screen's left-right axis: the top goes away from the player
  up = rotate(up, right, -p.leanBackDeg);
  normal = rotate(normal, right, -p.leanBackDeg);
  // Turn like a wheel about the screen's normal: clockwise as the player sees it
  right = rotate(right, normal, -p.wheelDeg);
  up = rotate(up, normal, -p.wheelDeg);
  // Face another way: about the world's vertical
  const h = p.headingDeg ?? 0;
  right = rotate(right, [0, 0, 1], h);
  up = rotate(up, [0, 0, 1], h);
  normal = rotate(normal, [0, 0, 1], h);
  // The device's axes: the screen's right in the device frame is (cos θ, −sin θ), its up (sin θ, cos θ)
  const t = p.screenAngle * RAD;
  const devX = add(scale(right, Math.cos(t)), scale(up, Math.sin(t)));
  const devY = add(scale(right, -Math.sin(t)), scale(up, Math.cos(t)));
  const devZ = normal;
  // Rotation matrix with the device's axes as columns: its third row is world up in the device's axes
  const m20 = devX[2];
  const m21 = devY[2];
  const m22 = devZ[2];
  const s = m22 < 0 ? -1 : 1;
  const cosB = s * Math.hypot(m20, m22);
  let beta = Math.atan2(m21, cosB) / RAD;
  let gamma = Math.atan2(-m20 * s, m22 * s) / RAD;
  if (beta >= 180) beta -= 360;
  if (gamma >= 90) gamma -= 180;
  // Alpha: the device's heading (no part in steering, kept to show it changes nothing)
  const alpha = (Math.atan2(-devY[0], devY[1]) / RAD + 360) % 360;
  return { alpha, beta, gamma };
}

/** The tilt the game reads from a pose, with the frame angle the browser gives */
const tiltOf = (p: Pose, frameAngle = p.screenAngle) => {
  const r = sensorReading(p);
  return screenTiltDeg(r.beta, r.gamma, frameAngle) as number;
};

// The pre-#258 steering, kept here to show the feel has not moved (raw beta in landscape, raw gamma in portrait)
function legacyTiltToSteer(beta: number, gamma: number, angleDeg: number, rangeDeg: number): number {
  const angle = ((angleDeg % 360) + 360) % 360;
  const landscape = angle === 90 || angle === 270;
  const raw = landscape ? beta : gamma;
  const sign = landscape ? (angle === 90 ? 1 : -1) : angle === 180 ? -1 : 1;
  const magnitude = Math.abs(raw) - TILT_DEAD_ZONE_DEG;
  if (magnitude <= 0) return 0;
  return sign * Math.sign(raw) * Math.min(1, magnitude / (rangeDeg - TILT_DEAD_ZONE_DEG));
}

// The simulated device itself: a flat portrait device reads 0/0, upright reads beta 90
{
  const flat = sensorReading({ screenAngle: 0, leanBackDeg: 90, wheelDeg: 0 });
  const upright = sensorReading({ screenAngle: 0, leanBackDeg: 0, wheelDeg: 0 });
  check('simulated device: flat on a table reads beta 0, gamma 0; upright reads beta 90', near(flat.beta, 0) && near(flat.gamma, 0) && near(upright.beta, 90, 1e-4), `flat ${flat.beta.toFixed(2)}/${flat.gamma.toFixed(2)} upright ${upright.beta.toFixed(2)}`);
  // Landscape at 90 (turned counter-clockwise, top to the left), screen leaning back 45°: turning right lifts the
  // device's top edge (on the left), so beta goes up
  const right = sensorReading({ screenAngle: 90, leanBackDeg: 45, wheelDeg: 10 });
  check('simulated device: landscape 90 turned right reads positive beta (W3C)', right.beta > 0, `beta ${right.beta.toFixed(2)}`);
}

// ---- Which way the screen is turned

check('iPad, iOS: window.orientation wins over a screen angle of 0 in landscape (#241)', sensorFrameAngle(0, 90) === 90);
check('iOS, the other landscape: window.orientation −90 is kept (the math reads it as 270)', sensorFrameAngle(0, -90) === -90 && quarterTurn(-90) === 270);
check('older iOS without screen.orientation: window.orientation alone', sensorFrameAngle(undefined, 90) === 90 && sensorFrameAngle(undefined, -90) === -90 && sensorFrameAngle(undefined, 0) === 0);
check('Android: screen.orientation.angle when window.orientation is missing', sensorFrameAngle(90, undefined) === 90 && sensorFrameAngle(270, undefined) === 270 && sensorFrameAngle(180, undefined) === 180);
check('a broken legacy reading falls back to the screen angle', sensorFrameAngle(270, Number.NaN) === 270);
check('neither: a landscape window is taken as 90, a portrait one as 0', sensorFrameAngle(undefined, undefined, true) === 90 && sensorFrameAngle(undefined, undefined, false) === 0 && sensorFrameAngle(undefined, undefined) === 0);
check('quarter turns: −90→270, 450→90, 359→0, 181→180, NaN→0', quarterTurn(-90) === 270 && quarterTurn(450) === 90 && quarterTurn(359) === 0 && quarterTurn(181) === 180 && quarterTurn(Number.NaN) === 0);
check('wrapDeg keeps −180..180', near(wrapDeg(190), -170) && near(wrapDeg(-190), 170) && near(wrapDeg(180), 180) && near(wrapDeg(-180), 180) && near(wrapDeg(720), 0));

// ---- Turning steers, leaning never does: every orientation, every lean, any heading

const ORIENTATIONS: { name: string; screenAngle: number; frames: number[] }[] = [
  { name: 'portrait', screenAngle: 0, frames: [0] },
  { name: 'portrait upside down', screenAngle: 180, frames: [180] },
  { name: 'landscape 90 (window.orientation 90 / screen 90)', screenAngle: 90, frames: [90] },
  { name: 'landscape 270 (window.orientation −90 / screen 270)', screenAngle: 270, frames: [-90, 270] },
];
// Portrait is read about the screen's own upright axis (as gamma always was): leaning back from upright the screen
// must face up for it, so its leans start at 20°; landscape is good from leaning towards the player to flat
const LEANS = { portrait: [20, 30, 45, 60, 75, 85], landscape: [-20, -10, 0, 15, 30, 45, 60, 75] };

for (const o of ORIENTATIONS) {
  const landscape = o.screenAngle === 90 || o.screenAngle === 270;
  const leans = landscape ? LEANS.landscape : LEANS.portrait;
  for (const frame of o.frames) {
    let leanSteers = 0;
    let wrongWay = 0;
    let worst = '';
    for (const lean of leans) {
      for (const heading of [0, 73, 200]) {
        const straight = tiltOf({ screenAngle: o.screenAngle, leanBackDeg: lean, wheelDeg: 0, headingDeg: heading }, frame);
        if (Math.abs(straight) > 1e-6) {
          leanSteers++;
          worst = `lean ${lean}: ${straight.toFixed(3)}°`;
        }
        for (const wheel of [-40, -15, -3, 3, 15, 40]) {
          const tilt = tiltOf({ screenAngle: o.screenAngle, leanBackDeg: lean, wheelDeg: wheel, headingDeg: heading }, frame);
          if (Math.sign(tilt) !== Math.sign(wheel)) {
            wrongWay++;
            worst = `lean ${lean} wheel ${wheel}: ${tilt.toFixed(2)}°`;
          }
        }
      }
    }
    check(`${o.name}, frame ${frame}: leaning back or forward alone never steers (#258)`, leanSteers === 0, worst);
    check(`${o.name}, frame ${frame}: turning like a wheel steers the way it turns`, wrongWay === 0, worst);
  }
}

// The #258 report: an iPad in landscape, held leaning back, tilted forward and back steered. Now it does not, and
// turning it does, with the angle the browser gives on iPadOS (window.orientation 90, screen angle 0)
{
  const frame = sensorFrameAngle(0, 90);
  const forward = sensorReading({ screenAngle: 90, leanBackDeg: 10, wheelDeg: 0 });
  const back = sensorReading({ screenAngle: 90, leanBackDeg: 60, wheelDeg: 0 });
  const turn = sensorReading({ screenAngle: 90, leanBackDeg: 35, wheelDeg: 12 });
  check(
    'iPad landscape (#258): forward and back tilts give no steering, a wheel turn does',
    tiltToSteer(forward, frame, 30) === 0 && tiltToSteer(back, frame, 30) === 0 && tiltToSteer(turn, frame, 30) > 0.2,
    `turn ${tiltToSteer(turn, frame, 30).toFixed(2)}`,
  );
  // And what the old frame angle (screen angle 0, read as portrait) made of the same forward and back tilts
  check(
    'iPad landscape read as portrait (the #241 bug) would steer with the forward tilt: the frame angle matters',
    Math.abs(tiltToSteer(back, 0, 30)) > 0.5 || Math.abs(tiltToSteer(forward, 0, 30)) > 0.5,
  );
}

// Upright in landscape the reading is the wheel angle itself; leaning back it shrinks with the lean, as the raw beta did
{
  let worstUpright = 0;
  for (const wheel of [-60, -30, -10, -1, 1, 10, 30, 60]) {
    worstUpright = Math.max(worstUpright, Math.abs(tiltOf({ screenAngle: 90, leanBackDeg: 0, wheelDeg: wheel }) - wheel));
    worstUpright = Math.max(worstUpright, Math.abs(tiltOf({ screenAngle: 270, leanBackDeg: 0, wheelDeg: wheel }) - wheel));
  }
  check('landscape, upright: the reading is the wheel angle', worstUpright < 1e-6, `worst ${worstUpright.toExponential(1)}°`);
  const lean45 = tiltOf({ screenAngle: 90, leanBackDeg: 45, wheelDeg: 20 });
  const expected = Math.asin(Math.cos(45 * RAD) * Math.sin(20 * RAD)) / RAD;
  check('landscape, leaning back 45°: a 20° turn reads asin(cos 45° · sin 20°)', near(lean45, expected, 1e-6), `${lean45.toFixed(3)}° vs ${expected.toFixed(3)}°`);
}

// ---- The feel is unchanged: over the range people drive in, exactly what the raw angles gave

{
  let worst = 0;
  let where = '';
  for (const angle of [0, 90, 180, 270, -90]) {
    for (let beta = -89; beta <= 89; beta += 4) {
      for (let gamma = -89; gamma <= 89; gamma += 4) {
        for (const range of [10, 30, 60]) {
          const now = tiltToSteer({ alpha: 0, beta, gamma }, angle, range);
          const before = legacyTiltToSteer(beta, gamma, angle, range);
          const d = Math.abs(now - before);
          if (d > worst) {
            worst = d;
            where = `angle ${angle} beta ${beta} gamma ${gamma} range ${range}`;
          }
        }
      }
    }
  }
  check('|beta| and |gamma| under 90°, every orientation and range: steering identical to before', worst < 1e-9, worst ? `worst ${worst.toExponential(1)} at ${where}` : '');
}

// ---- Past the range the raw angles went wrong; this does not

{
  // Landscape leaning towards the player past upright (held high): the browser's beta jumps to near ±180
  const p = { screenAngle: 90, leanBackDeg: -15, wheelDeg: 8 };
  const r = sensorReading(p);
  const now = tiltToSteer(r, 90, 30);
  const before = legacyTiltToSteer(r.beta, r.gamma, 90, 30);
  check(
    'landscape leaning past upright: a gentle right turn steers gently right (raw beta gave full lock)',
    now > 0.1 && now < 0.5 && Math.abs(before) === 1,
    `beta ${r.beta.toFixed(1)}: now ${now.toFixed(2)}, before ${before.toFixed(2)}`,
  );
  // Continuous through upright: a sweep of leans at a fixed turn never jumps
  let jump = 0;
  let prev: number | null = null;
  for (let lean = -30; lean <= 85; lean += 1) {
    const t = tiltOf({ screenAngle: 270, leanBackDeg: lean, wheelDeg: 15 });
    if (prev !== null) jump = Math.max(jump, Math.abs(t - prev));
    prev = t;
  }
  check('landscape: sweeping the lean through upright, the reading moves smoothly', jump < 1, `largest step ${jump.toFixed(2)}° per 1°`);
  // Portrait tipped past upright (screen facing down): raw gamma swapped left and right
  const q = sensorReading({ screenAngle: 0, leanBackDeg: -30, wheelDeg: 10 });
  check(
    'portrait leaning past upright: a right turn still steers right (raw gamma steered left)',
    tiltToSteer(q, 0, 30) > 0 && legacyTiltToSteer(q.beta, q.gamma, 0, 30) < 0,
    `beta ${q.beta.toFixed(1)} gamma ${q.gamma.toFixed(1)}`,
  );
}

// ---- Dead zone, range, invert and straight ahead

check('inside the 2° dead zone: straight', tiltSteerValue(1.9, 30) === 0 && tiltSteerValue(-1.9, 30) === 0);
check('full lock at the range, and no further', near(tiltSteerValue(30, 30), 1) && tiltSteerValue(80, 30) === 1 && tiltSteerValue(-80, 30) === -1);
check('half way through the range past the dead zone: half lock', near(tiltSteerValue(2 + 14, 30), 0.5));
check('a smaller range steers more for the same tilt', tiltSteerValue(10, 15) > tiltSteerValue(10, 45));
check('invert swaps left and right', near(tiltSteerValue(12, 30, { invert: true }), -tiltSteerValue(12, 30)) && tiltSteerValue(12, 30, { invert: true }) < 0);
check('a straight ahead of 10°: 10° is straight, 0° steers left', tiltSteerValue(10, 30, { zeroDeg: 10 }) === 0 && tiltSteerValue(0, 30, { zeroDeg: 10 }) < 0);
check('straight ahead measured across ±180° (portrait leaning far): 170° zero, −175° reads 15° right', near(tiltSteerValue(-175, 30, { zeroDeg: 170 }), tiltSteerValue(15, 30)));
check('no reading, or a range inside the dead zone: straight', tiltSteerValue(null, 30) === 0 && tiltSteerValue(20, 2) === 0 && tiltSteerValue(Number.NaN, 30) === 0);
check('no beta or no gamma: no reading', screenTiltDeg(null, 10, 90) === null && screenTiltDeg(10, null, 0) === null);
check('alpha (the compass) never steers', tiltToSteer({ alpha: 0, beta: 12, gamma: 3 }, 90, 30) === tiltToSteer({ alpha: 271, beta: 12, gamma: 3 }, 90, 30));

// ---- Calibration: straight ahead captured in one orientation still holds after a flip

for (const lean of [0, 25, 45]) {
  // A player who holds the screen 6° turned right as their straight ahead, leaning back `lean`
  const habit = { leanBackDeg: lean, wheelDeg: 6 };
  const zero = tiltOf({ screenAngle: 90, ...habit });
  // Flipped to the other landscape, held the same way as they see it
  const flipped = tiltOf({ screenAngle: 270, ...habit });
  const flippedFrame = tiltOf({ screenAngle: 270, ...habit }, sensorFrameAngle(270, -90));
  check(`lean ${lean}°: a zero taken at 90 reads straight after a flip to −90/270`, near(tiltSteerValue(flipped, 30, { zeroDeg: zero }), 0) && near(flippedFrame, flipped));
  // Turning from that straight ahead steers the same amount both ways round
  const turned90 = tiltSteerValue(tiltOf({ screenAngle: 90, leanBackDeg: lean, wheelDeg: 18 }), 30, { zeroDeg: zero });
  const turned270 = tiltSteerValue(tiltOf({ screenAngle: 270, leanBackDeg: lean, wheelDeg: 18 }), 30, { zeroDeg: zero });
  check(`lean ${lean}°: turning right from it steers right by the same amount in either landscape`, turned90 > 0 && near(turned90, turned270, 1e-9), `${turned90.toFixed(3)} / ${turned270.toFixed(3)}`);
  // The raw offsets this replaced: beta captured at 90, subtracted at 270, where beta steers the other way
  const at90 = sensorReading({ screenAngle: 90, ...habit });
  const at270 = sensorReading({ screenAngle: 270, ...habit });
  const oldAfterFlip = legacyTiltToSteer(at270.beta - at90.beta, at270.gamma - at90.gamma, 270, 30);
  check(`lean ${lean}°: the old raw offset steered after the same flip (twice the habit)`, Math.abs(oldAfterFlip) > 0.2, `old ${oldAfterFlip.toFixed(2)}`);
}
{
  // Portrait reads the same hold on another scale (its tilt about the screen's upright axis, as raw gamma did), so
  // a zero taken in landscape is only roughly right there: same side, small. Landscape to landscape is exact (above)
  const zero = tiltOf({ screenAngle: 90, leanBackDeg: 0, wheelDeg: 6 });
  const portrait = tiltOf({ screenAngle: 0, leanBackDeg: 30, wheelDeg: 6 });
  check('portrait reads the same 6° hold on its own scale: same side, under 12°', portrait > 0 && portrait < 12, `${portrait.toFixed(2)}° vs ${zero.toFixed(2)}° in landscape`);
}

// ---- Recentre's average and the saved zero

check('average of readings', near(averageTiltDeg([1, 2, 3]) as number, 2));
check('average either side of ±180°: ±180, not 0', near(Math.abs(averageTiltDeg([179, -179]) as number), 180));
check('no readings: no zero', averageTiltDeg([]) === null && averageTiltDeg([Number.NaN]) === null);
check('a saved zero: a number clamped to ±90°, anything else none', parseTiltZero(-3.5) === -3.5 && parseTiltZero(120) === TILT_ZERO_MAX_DEG && parseTiltZero(-400) === -TILT_ZERO_MAX_DEG && parseTiltZero(null) === null && parseTiltZero('5') === null && parseTiltZero(undefined) === null);

// ---- The saved settings

check('defaults: not inverted, no saved straight ahead (taken as each drive starts)', DEFAULT_TOUCH_SETTINGS.tiltInvert === false && DEFAULT_TOUCH_SETTINGS.tiltZeroDeg === null && DEFAULT_PLAYER_SETTINGS.touch.tiltZeroDeg === null);
{
  const saved = parsePlayerSettings(JSON.parse(JSON.stringify({ touch: { tiltSteer: true, tiltInvert: true, tiltZeroDeg: 7.25 } }))).touch;
  check('invert and straight ahead survive a reload', saved.tiltInvert === true && saved.tiltZeroDeg === 7.25 && saved.tiltSteer === true);
  const legacy = parsePlayerSettings({ touch: { mode: 'on', tiltSteer: true, tiltRangeDeg: 30 } }).touch;
  check('a save from before: not inverted, no straight ahead', legacy.tiltInvert === false && legacy.tiltZeroDeg === null);
  const bad = parsePlayerSettings({ touch: { tiltInvert: 'yes', tiltZeroDeg: 'level' } }).touch;
  check('malformed: the defaults', bad.tiltInvert === false && bad.tiltZeroDeg === null);
  const cleared = parsePlayerSettings(JSON.parse(JSON.stringify({ touch: { tiltZeroDeg: null } }))).touch;
  check('a cleared straight ahead stays cleared', cleared.tiltZeroDeg === null);
}
check('tilt calibration stays on the device (each phone and tablet is held its own way)', SETTINGS_SPLIT.touch === 'device');

// ---- Tilt response curve & smoothing (#345) and touch steering sensitivity (#213)

{
  const lin1 = tiltSteerValue(9, 30, { deadZoneDeg: 2, linearity: 1 });
  const lin15 = tiltSteerValue(9, 30, { deadZoneDeg: 2, linearity: 1.5 });
  const lin2 = tiltSteerValue(9, 30, { deadZoneDeg: 2, linearity: 2 });
  check('tilt linearity > 1 softens small tilts near centre (#345)', lin1 > lin15 && lin15 > lin2 && lin2 > 0, `${lin1.toFixed(3)} > ${lin15.toFixed(3)} > ${lin2.toFixed(3)}`);
  check('tilt linearity still hits full lock at rangeDeg and keeps symmetry', near(tiltSteerValue(30, 30, { linearity: 2 }), 1) && near(tiltSteerValue(-9, 30, { linearity: 2 }), -lin2));
  check('tilt linearity clamps out-of-range exponents', near(tiltSteerValue(9, 30, { linearity: 0.2 }), lin1) && near(tiltSteerValue(9, 30, { linearity: 9 }), tiltSteerValue(9, 30, { linearity: TILT_LINEARITY_MAX })));

  // Smoothing damps step noise and wraps smoothly across ±180°
  const s1 = smoothTiltDeg(0, 10, 1 / 60);
  check('smoothTiltDeg damps a sudden sensor jump without lagging wildly', s1 > 2 && s1 < 6, `step 0→10 in 16.7ms: ${s1.toFixed(2)}°`);
  const wrapStep = smoothTiltDeg(178, -178, 1 / 60);
  check('smoothTiltDeg wraps cleanly across ±180° instead of swinging through 0°', Math.abs(wrapStep) > 175, `178→-178: ${wrapStep.toFixed(2)}°`);
  check('smoothTiltDeg initializes directly from null', smoothTiltDeg(null, 12.5, 1 / 60) === 12.5);

  // Settings persistence for tiltLinearity and steerSensitivity
  check('defaults include progressive tiltLinearity and 100 % touch steerSensitivity', DEFAULT_TOUCH_SETTINGS.tiltLinearity === TILT_LINEARITY_DEFAULT && DEFAULT_TOUCH_SETTINGS.steerSensitivity === 1);
  const parsed = parsePlayerSettings({ touch: { tiltLinearity: 1.8, steerSensitivity: 1.35 } }).touch;
  check('tiltLinearity and steerSensitivity survive reload', parsed.tiltLinearity === 1.8 && parsed.steerSensitivity === 1.35);
  const clamped = parsePlayerSettings({ touch: { tiltLinearity: 9, steerSensitivity: 0.1 } }).touch;
  check('out-of-range tiltLinearity and steerSensitivity clamp cleanly', clamped.tiltLinearity === TILT_LINEARITY_MAX && clamped.steerSensitivity === TOUCH_STEER_SENSITIVITY_MIN);
  const clampedHi = parsePlayerSettings({ touch: { tiltLinearity: 0.1, steerSensitivity: 5 } }).touch;
  check('low tiltLinearity and high steerSensitivity clamp cleanly', clampedHi.tiltLinearity === TILT_LINEARITY_MIN && clampedHi.steerSensitivity === TOUCH_STEER_SENSITIVITY_MAX);
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll tilt calibration checks passed.');
