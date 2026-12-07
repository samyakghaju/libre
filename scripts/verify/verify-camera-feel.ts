/**
 * The camera effects at speed (render/camera-feel.ts): off by default, the views exactly as before at 0, only where they
 * apply (the views on the car; the chase cameras when asked), never in a headset, on three screens or in the menus:
 *   npx tsx scripts/verify/verify-camera-feel.ts
 */
import assert from "node:assert/strict";
import * as THREE from "three";
import { getActiveTrackData } from "../../src/lib/track-data";
import { F1Physics2026 } from "../../src/lib/f1-physics-2026";
import { CameraRig, type CameraRigFrame } from "../../src/lib/render/camera-rig";
import { ALL_CAMERA_MODES } from "../../src/lib/render/camera-modes";
import { CAMERA_FEEL_FOV_MAX_DEG, cameraBuffet, cameraFeelFrame, NO_CAMERA_FEEL, onCarView, type CameraFeelFrame } from "../../src/lib/render/camera-feel";
import { DEFAULT_CAMERA_FEEL, DEFAULT_PLAYER_SETTINGS, parsePlayerSettings, type CameraFeelSettings } from "../../src/lib/settings/player-settings";
import type { CameraMode } from "../../src/types/f1";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const track = getActiveTrackData(1200);
const fresh = (): CameraFeelFrame => ({ fovAddDeg: 0, shake: 0, vignette: 0, radialBlur: 0 });
const ALL: CameraFeelSettings = { speedFov: 1, vignette: 1, radialBlur: 1, shake: 1, outside: true };

check("the defaults are all off, and a save without them reads as off", () => {
  assert.deepEqual(DEFAULT_PLAYER_SETTINGS.cameraFeel, { speedFov: 0, vignette: 0, radialBlur: 0, shake: 0, outside: false });
  assert.deepEqual(parsePlayerSettings({}).cameraFeel, DEFAULT_CAMERA_FEEL);
  assert.equal(parsePlayerSettings({}).graphics.roadDetailBlur, false);
  assert.equal(parsePlayerSettings({}).graphics.displayTimePose, false);
  assert.equal(parsePlayerSettings({}).graphics.lowLatencyCanvas, false);
  assert.equal(parsePlayerSettings({}).gamepadEvents, false);
  // Out-of-range saves are clamped
  assert.deepEqual(parsePlayerSettings({ cameraFeel: { speedFov: 7, vignette: -1, radialBlur: "x", shake: 0.5, outside: 1 } }).cameraFeel, {
    speedFov: 1,
    vignette: 0,
    radialBlur: 0,
    shake: 0.5,
    outside: false,
  });
});

check("at the defaults every view, at every speed, gets nothing", () => {
  for (const mode of ALL_CAMERA_MODES) {
    for (const speedKmh of [0, 120, 340]) {
      const out = cameraFeelFrame(DEFAULT_CAMERA_FEEL, { mode, speedKmh, inVr: false, triple: false, menu: false }, fresh());
      assert.deepEqual(out, NO_CAMERA_FEEL, `${mode} at ${speedKmh}`);
    }
  }
});

check("turned up: the views on the car get them, the chase cameras only when asked, never the rest", () => {
  for (const mode of ALL_CAMERA_MODES) {
    const on = cameraFeelFrame({ ...ALL, outside: false }, { mode, speedKmh: 340, inVr: false, triple: false, menu: false }, fresh());
    assert.equal(on.fovAddDeg > 0, onCarView(mode), `${mode} without outside`);
    const out = cameraFeelFrame(ALL, { mode, speedKmh: 340, inVr: false, triple: false, menu: false }, fresh());
    assert.equal(out.fovAddDeg > 0, onCarView(mode) || mode.startsWith("chase"), `${mode} with outside`);
  }
  const top = cameraFeelFrame(ALL, { mode: "cockpit", speedKmh: 340, inVr: false, triple: false, menu: false }, fresh());
  assert.ok(Math.abs(top.fovAddDeg - CAMERA_FEEL_FOV_MAX_DEG) < 1e-9 && top.vignette === 1 && top.radialBlur === 1 && top.shake === 1);
  const slow = cameraFeelFrame(ALL, { mode: "cockpit", speedKmh: 40, inVr: false, triple: false, menu: false }, fresh());
  assert.equal(slow.fovAddDeg, 0, "no widening below the ramp");
  assert.equal(slow.radialBlur, 0, "no blur at town speeds");
});

check("never in a headset, on three screens or in the menus", () => {
  for (const ctx of [{ inVr: true, triple: false, menu: false }, { inVr: false, triple: true, menu: false }, { inVr: false, triple: false, menu: true }]) {
    const out = cameraFeelFrame(ALL, { mode: "cockpit", speedKmh: 340, ...ctx }, fresh());
    assert.deepEqual(out, NO_CAMERA_FEEL, JSON.stringify(ctx));
  }
});

check("the buffet is nothing at 0 and bounded when on", () => {
  const b = { pitchRad: 1, rollRad: 1, heaveM: 1 };
  cameraBuffet(1234, 300, true, 0, b);
  assert.deepEqual(b, { pitchRad: 0, rollRad: 0, heaveM: 0 });
  let max = 0;
  for (let t = 0; t < 2000; t += 7) {
    cameraBuffet(t, 340, true, 1, b);
    max = Math.max(max, Math.abs(b.pitchRad), Math.abs(b.rollRad));
    assert.ok(Math.abs(b.heaveM) < 0.01);
  }
  assert.ok(max > 0 && max < (1.5 * Math.PI) / 180, `max ${max}`);
});

/** One rig per run, the same frames: the camera's pose and FOV after each */
function run(mode: CameraMode, feel: CameraFeelFrame | undefined, over: Partial<CameraRigFrame> = {}) {
  const car = new F1Physics2026(track);
  car.resetToStartGrid(false);
  car.telemetry.speedKmh = 280;
  const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.12, 5500);
  const rig = new CameraRig(camera, track);
  const chassis = new THREE.Group();
  chassis.position.copy(car.worldPosition);
  chassis.quaternion.copy(car.worldQuaternion);
  const poses: number[][] = [];
  for (let i = 0; i < 40; i++) {
    for (let k = 0; k < 4; k++) car.telemetry.suspensionTravelMm[k] = Math.sin(i * 0.7 + k) * 6;
    rig.update({
      dt: 1 / 60,
      nowMs: 1000 + i * 16.7,
      mode,
      car,
      carPos: car.worldPosition.clone(),
      carVelocity: new THREE.Vector3(0, 0, 70),
      anchor: null,
      chassis,
      onboardFovShift: 0,
      headMovement: "natural",
      driving: true,
      inVr: false,
      menu: null,
      feel,
      ...over,
    });
    poses.push([...camera.position.toArray(), ...camera.quaternion.toArray(), camera.fov]);
  }
  return poses;
}

check("a zero frame places every view exactly as no frame at all (anchored cockpit too)", () => {
  const anchor = { pos: new THREE.Vector3(0.1, 0.8, -0.3), pitchRad: 0.05, fovDeg: 70 };
  for (const mode of ALL_CAMERA_MODES) {
    assert.deepEqual(run(mode, { ...NO_CAMERA_FEEL }), run(mode, undefined), mode);
  }
  for (const mode of ["cockpit", "dash", "tv_pod"] as CameraMode[]) {
    assert.deepEqual(run(mode, { ...NO_CAMERA_FEEL }, { anchor }), run(mode, undefined, { anchor }), `${mode} anchored`);
    assert.deepEqual(run(mode, { ...NO_CAMERA_FEEL }, { anchor, headMovement: "static" }), run(mode, undefined, { anchor, headMovement: "static" }), `${mode} locked`);
  }
});

check("turned up, the view widens and shakes; in a headset the rig ignores it", () => {
  const anchor = { pos: new THREE.Vector3(0.1, 0.8, -0.3), pitchRad: 0.05, fovDeg: 70 };
  const feel = { fovAddDeg: 8, shake: 1, vignette: 0, radialBlur: 0 };
  const plain = run("cockpit", undefined, { anchor });
  const felt = run("cockpit", feel, { anchor });
  assert.ok(Math.abs(felt[39][7] - plain[39][7] - 8) < 1e-9, "fov +8");
  assert.notDeepEqual(felt.map((p) => p.slice(3, 7)), plain.map((p) => p.slice(3, 7)), "the shake turns the lens");
  assert.deepEqual(run("cockpit", feel, { anchor, inVr: true }), run("cockpit", undefined, { anchor, inVr: true }), "VR untouched");
  const chase = run("chase", feel);
  const chasePlain = run("chase", undefined);
  assert.ok(Math.abs(chase[39][7] - chasePlain[39][7] - 8) < 1e-9, "chase fov +8 on top of its own widening");
});

console.log(`${passed} camera feel checks passed`);
