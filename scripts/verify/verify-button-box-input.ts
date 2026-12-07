/**
 * Rims, button boxes and wheel setup from the 2 Dec 2026 playtest (#11), with fake Gamepad objects:
 *   npx tsx scripts/verify/verify-button-box-input.ts
 *
 * Covers: buttons past 64 survive a save, D-pads / joysticks / hats the browser reports as axes bind and read in a
 * drive, Neutral never takes a gear paddle, the header names the steering device, a set rotation survives a wheel type
 * change and the wheel setting itself up, and the rotation field takes whole degrees.
 */
import assert from "node:assert/strict";
import {
  AXIS_PRESS_MIN_MOVE,
  DEFAULT_WHEEL_SETTINGS,
  DeviceInputReader,
  MAX_PAD_BUTTONS,
  WHEEL_TYPE_DEFAULTS,
  autoConfigureWheel,
  axisPressDown,
  buttonBindingDown,
  carWheelLockDeg,
  decodeHatDirections,
  newlyPressedAxis,
  newlyPressedButton,
  resetObservedHatAxesForTests,
  sameButtonBinding,
  snapshotButtons,
  wheelRimAngleDeg,
  wheelSteerValue,
  type ButtonBinding,
  type PadLike,
  type WheelSettings,
} from "../../src/lib/input/device-input";
import { DEFAULT_PAD_BUTTONS } from "../../src/lib/input/bindings";
import { captureWheelButton, padButtonIsGearForNeutral, parseRotation, playerPad, wheelTypePatch } from "../../src/lib/input/wheel-setup";
import { DEFAULT_PLAYER_SETTINGS, parsePlayerSettings } from "../../src/lib/settings/player-settings";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const RIM = "Ascher Racing Artura PRO (Vendor: 1209 Product: a5c1)";
const BASE = "SIMAGIC Alpha EVO (Vendor: 3670 Product: 0501)";

/** A non-standard rim / button box with `buttons` buttons, `pressed` held, and these axes */
function rim(axes: number[], pressed: number[] = [], buttons = 128, id = RIM, index = 0): PadLike {
  return {
    id,
    index,
    mapping: "",
    axes,
    buttons: Array.from({ length: buttons }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })),
  };
}

function base(steer = 0): PadLike {
  return { id: BASE, index: 1, mapping: "", axes: [steer, -1, -1, -1], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) };
}

/** A wheel steering on the base, with these rim buttons bound */
function wheelWith(buttons: Partial<WheelSettings["buttons"]>): WheelSettings {
  return {
    ...DEFAULT_WHEEL_SETTINGS,
    steer: { padId: BASE, axis: 0, center: 0, invert: false },
    buttons: { ...DEFAULT_WHEEL_SETTINGS.buttons, ...buttons },
  };
}

/** Runs the capture as the settings screen does: a baseline at the start, then frame after frame */
function capture(frames: PadLike[][], exclude?: (padId: string, axis: number) => boolean): ButtonBinding | null {
  const baseline = snapshotButtons(frames[0]);
  let prev = baseline;
  for (const pads of frames.slice(1)) {
    const hit = newlyPressedButton(prev, pads) ?? newlyPressedAxis(baseline, prev, pads, exclude);
    prev = snapshotButtons(pads);
    if (hit) return hit;
  }
  return null;
}

/** The actions a reader fires over these frames (rising edges) */
function firedOver(wheel: WheelSettings, frames: PadLike[][]): string[] {
  const reader = new DeviceInputReader();
  const out: string[] = [];
  for (const pads of frames) {
    const f = reader.read(pads, { wheel, padButtons: DEFAULT_PAD_BUTTONS }, 1 / 60, "amg-gt3");
    out.push(...f.pressed);
  }
  return out;
}

check("buttons past 64 (a rim's 70th) bind, read in a drive and survive save / load; the cap is the browser's 128", () => {
  resetObservedHatAxesForTests();
  const idle = rim([0, 0, 0, 0]);
  const hit = capture([[idle], [rim([0, 0, 0, 0], [70])]]);
  assert.deepEqual(hit, { padId: RIM, button: 70 });
  const wheel = wheelWith({ restart: hit, mfdNext: { padId: RIM, button: 99 } });
  const saved = parsePlayerSettings(JSON.parse(JSON.stringify({ ...DEFAULT_PLAYER_SETTINGS, wheel })));
  assert.deepEqual(saved.wheel.buttons.restart, { padId: RIM, button: 70 }, "button 70 kept on load (dropped at 64 before)");
  assert.deepEqual(saved.wheel.buttons.mfdNext, { padId: RIM, button: 99 });
  assert.equal(MAX_PAD_BUTTONS, 128);
  const tooHigh = parsePlayerSettings({ wheel: { buttons: { restart: { padId: RIM, button: 128 } } } });
  assert.equal(tooHigh.wheel.buttons.restart, null, "past the browser's cap is not a button");
  const fired = firedOver(saved.wheel, [[base(), idle], [base(), rim([0, 0, 0, 0], [70])], [base(), rim([0, 0, 0, 0], [99])]]);
  assert.deepEqual(fired, ["restart", "mfdNext"]);
});

check("a D-pad or joystick reported as axes (−1 / 0 / +1) binds each direction and reads it in a drive", () => {
  resetObservedHatAxesForTests();
  const at = (x: number, y: number) => rim([0, 0, 0, 0, 0, 0, x, y]);
  // Held for two frames: a position, not an axis passing through
  const right = capture([[at(0, 0)], [at(1, 0)], [at(1, 0)]]);
  assert.deepEqual(right, { padId: RIM, button: -1, axisPress: { axis: 6, value: 1, rest: 0 } });
  const up = capture([[at(0, 0)], [at(0, -1)], [at(0, -1)]]);
  assert.deepEqual(up, { padId: RIM, button: -1, axisPress: { axis: 7, value: -1, rest: 0 } });
  assert.equal(capture([[at(0, 0)], [at(1, 0)]]), null, "one frame is not enough: a moving axis isn't bound mid-travel");
  assert.ok(!sameButtonBinding(right, up));
  const wheel = wheelWith({ mfdNext: right, mfdUp: up });
  const saved = parsePlayerSettings(JSON.parse(JSON.stringify({ ...DEFAULT_PLAYER_SETTINGS, wheel })));
  assert.deepEqual(saved.wheel.buttons.mfdNext, right, "an axis binding survives save / load");
  const fired = firedOver(saved.wheel, [[base(), at(0, 0)], [base(), at(1, 0)], [base(), at(1, 0)], [base(), at(0, 0)], [base(), at(0, -1)]]);
  assert.deepEqual(fired, ["mfdNext", "mfdUp"], "each direction fires once on its press");
  assert.ok(axisPressDown(0.7, right!.axisPress!) && !axisPressDown(0.3, right!.axisPress!) && !axisPressDown(-1, right!.axisPress!));
});

check("the steering and pedal axes never bind as a button; a pedal on its way down never does either", () => {
  resetObservedHatAxesForTests();
  const steering = (v: number) => base(v);
  const exclude = (padId: string, axis: number) => padId === BASE && axis === 0;
  assert.equal(capture([[steering(0)], [steering(0.6)], [steering(0.6)], [steering(0.6)]], exclude), null, "turning the wheel");
  // An unbound pedal moving every frame is never stable for two frames
  const pedal = (v: number) => rim([0, 0, v]);
  assert.equal(capture([[pedal(-1)], [pedal(-0.7)], [pedal(-0.4)], [pedal(-0.1)], [pedal(0.2)]]), null);
});

check("hats off the 8-way grid (degrees, 4-way, centre inside the range) bind by their own positions", () => {
  resetObservedHatAxesForTests();
  const deg = (d: number | null) => rim([0, 0, 0, 0, 0, 0, 0, 0, 0, d === null ? (2 * 65535) / 35999 - 1 : (2 * d * 100) / 35999 - 1]);
  // A hat in hundredths of a degree: south sat between the 8-way steps and was refused before
  const south = capture([[deg(null)], [deg(180)], [deg(180)]]);
  assert.ok(south?.axisPress && south.axisPress.axis === 9, JSON.stringify(south));
  const west = capture([[deg(null)], [deg(270)], [deg(270)]]);
  assert.ok(west?.axisPress && !sameButtonBinding(south, west), "west is its own binding");
  const wheel = wheelWith({ mfdDown: south, mfdPrev: west });
  assert.deepEqual(firedOver(wheel, [[base(), deg(null)], [base(), deg(180)], [base(), deg(null)], [base(), deg(270)]]), ["mfdDown", "mfdPrev"]);
  // Centre inside the range (0 = centre, 1..8 the directions on −1..+1): north is a quarter step from rest
  const inRange = (k: number) => rim([0, 0, 0, 0, 0, 0, 0, 0, 0, (2 * k) / 8 - 1]);
  const north = capture([[inRange(0)], [inRange(1)], [inRange(1)]]);
  assert.ok(north?.axisPress, "a quarter-range step is a press (" + AXIS_PRESS_MIN_MOVE + " min)");
  const east = capture([[inRange(0)], [inRange(3)], [inRange(3)]]);
  const w2 = wheelWith({ mfdUp: north, mfdNext: east });
  assert.deepEqual(firedOver(w2, [[base(), inRange(0)], [base(), inRange(1)], [base(), inRange(2)], [base(), inRange(3)]]), ["mfdUp", "mfdNext"], "NE fires neither");
  // The 8-way grid still binds as D-pad directions, exactly as before
  resetObservedHatAxesForTests();
  const grid = (v: number) => rim([0, 0, 0, 0, 0, 0, 0, 0, 0, v]);
  assert.deepEqual(capture([[grid(9 / 7)], [grid(-3 / 7)]]), { padId: RIM, button: -1, hat: { axis: 9, dir: "right" } });
  assert.deepEqual(decodeHatDirections(-3 / 7 + 0.05), [], "off the grid is not the nearest 8-way direction");
});

check("Neutral never takes a gear paddle: both paddles together are Neutral, and a button of its own still binds", () => {
  const up: ButtonBinding = { padId: RIM, button: 4 };
  const down: ButtonBinding = { padId: RIM, button: 5 };
  const buttons = wheelWith({ shiftUp: up, shiftDown: down }).buttons;
  assert.deepEqual(captureWheelButton(buttons, "neutral", up), { kind: "paddleForNeutral" });
  assert.deepEqual(captureWheelButton(buttons, "neutral", down), { kind: "paddleForNeutral" });
  const own = captureWheelButton(buttons, "neutral", { padId: RIM, button: 30 });
  assert.equal(own.kind, "bound");
  assert.ok(own.kind === "bound" && sameButtonBinding(own.buttons.neutral, { padId: RIM, button: 30 }) && sameButtonBinding(own.buttons.shiftUp, up));
  // Any other action may still take a paddle, and says where from
  const moved = captureWheelButton(buttons, "camera", up);
  assert.ok(moved.kind === "bound" && moved.movedFrom === "shiftUp" && moved.buttons.shiftUp === null);
  // Both paddles pressed together in a drive: Neutral, with no Neutral button bound
  const reader = new DeviceInputReader();
  const wheel = wheelWith({ shiftUp: up, shiftDown: down });
  reader.read([base(), rim([0])], { wheel, padButtons: DEFAULT_PAD_BUTTONS }, 1 / 60);
  const both = reader.read([base(), rim([0], [4, 5])], { wheel, padButtons: DEFAULT_PAD_BUTTONS }, 1 / 60);
  assert.ok(both.pressed.has("neutral"));
  // A controller: Gear up's button stays on Gear up
  assert.equal(padButtonIsGearForNeutral("neutral", DEFAULT_PAD_BUTTONS.shiftUp as number, DEFAULT_PAD_BUTTONS), true);
  assert.equal(padButtonIsGearForNeutral("neutral", 15, DEFAULT_PAD_BUTTONS), false);
  assert.equal(padButtonIsGearForNeutral("camera", DEFAULT_PAD_BUTTONS.shiftUp as number, DEFAULT_PAD_BUTTONS), false);
});

check("the header names the device bound to the steering, not the rim the browser lists first", () => {
  const pads = [rim([0]), base()];
  assert.equal(playerPad(pads, BASE)?.id, BASE);
  // Before the steering is bound: a wheel base known by name still wins over a rim
  assert.equal(playerPad(pads, null)?.id, BASE);
  const pad = { id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)", mapping: "standard" };
  assert.equal(playerPad([{ id: RIM, mapping: "" }, pad], null)?.id, pad.id, "a controller over an unknown button box");
  assert.equal(playerPad([{ id: RIM, mapping: "" }], null)?.id, RIM);
  assert.equal(playerPad([], BASE), undefined);
});

check("a rotation the player set survives a wheel type change and the wheel setting itself up", () => {
  const set = { ...DEFAULT_WHEEL_SETTINGS, rotationDeg: 640 };
  assert.equal(wheelTypePatch(set, "belt_gear").rotationDeg, 640);
  assert.equal(wheelTypePatch(set, "belt_gear").steerSmoothingS, WHEEL_TYPE_DEFAULTS.belt_gear.steerSmoothingS);
  // Still at its type's default: the new type's
  assert.equal(wheelTypePatch(DEFAULT_WHEEL_SETTINGS, "belt_gear").rotationDeg, WHEEL_TYPE_DEFAULTS.belt_gear.rotationDeg);
  const auto = autoConfigureWheel([{ ...base(), id: "Logitech G29 Driving Force Racing Wheel" }], set);
  assert.equal(auto?.rotationDeg, 640, "auto setup keeps it");
  const fresh = autoConfigureWheel([{ ...base(), id: "Logitech G29 Driving Force Racing Wheel" }], DEFAULT_WHEEL_SETTINGS);
  assert.equal(fresh?.rotationDeg, WHEEL_TYPE_DEFAULTS.belt_gear.rotationDeg);
});

check("rotation entry takes whole degrees (640 stays 640), and the rim on screen turns 1:1 with the wheel at that rotation", () => {
  assert.equal(parseRotation("640"), 640);
  assert.equal(parseRotation(" 640° "), 640);
  assert.equal(parseRotation("639.6"), 640);
  assert.equal(parseRotation("90"), 180);
  assert.equal(parseRotation("9999"), 2520);
  assert.equal(parseRotation("abc"), null);
  assert.equal(parseRotation(""), null);
  const parsed = parsePlayerSettings({ wheel: { rotationDeg: 641 } });
  assert.equal(parsed.wheel.rotationDeg, 641, "one degree steps are kept");
  // The on-screen rim turns steer × half the car's lock (drive-session.ts steerLockDeg); at a rotation the wheel's
  // driver really has, that is the rim's own angle, up to the car's lock
  const binding = { center: 0, invert: false };
  for (const [rotation, car] of [[640, "amg-gt3"], [900, "amg-gt3"], [640, "mtr-496r"], [1080, "liana"]] as const) {
    const lock = carWheelLockDeg(car);
    for (const raw of [0.05, 0.2, 0.35, 0.5]) {
      const rimDeg = wheelRimAngleDeg(raw, binding, rotation);
      if (Math.abs(rimDeg) > lock / 2) continue;
      const screenDeg = wheelSteerValue(raw, binding, rotation, 0, lock) * (lock / 2);
      assert.ok(Math.abs(screenDeg - rimDeg) < 1e-9, `${rotation}° on ${car} at ${raw}: ${screenDeg} vs ${rimDeg}`);
    }
  }
  // The old 10° slider step: 650° set on a 640° wheel turned the on-screen rim 1.6 % too far
  const over = wheelSteerValue(0.5, binding, 650, 0, 640) * 320 - wheelRimAngleDeg(0.5, binding, 640);
  assert.ok(over > 2 && over < 3, `${over}`);
});

console.log(`\n${passed} checks passed`);
