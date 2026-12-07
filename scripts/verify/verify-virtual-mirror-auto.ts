/**
 * When the HUD's rear-view mirror shows (src/lib/render/virtual-mirror-auto.ts): Off never; Always in every view near
 * the car (a cockpit whose own mirrors cover the sides too: #367); Auto only with other cars about, and in the chase
 * views only during a race (playtest 4 Dec 2026: the mirror was hard to find, and chase views never had it on Auto).
 * Never in the views far from the car.
 *
 *   npx tsx scripts/verify/verify-virtual-mirror-auto.ts
 */
import { ALL_CAMERA_MODES, CAMERA_MODES, isChaseCameraMode } from "../../src/lib/render/camera-modes";
import { virtualMirrorWanted, type VirtualMirrorScene } from "../../src/lib/render/virtual-mirror-auto";
import type { VirtualMirrorMode } from "../../src/lib/settings/player-settings";
import type { CameraMode } from "../../src/types/f1";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(86)} ${detail}`);
  if (!ok) failed++;
}

const scene = (mode: CameraMode, setting: VirtualMirrorMode, over: Partial<VirtualMirrorScene> = {}): VirtualMirrorScene => ({
  view: CAMERA_MODES[mode].virtualMirror,
  setting,
  carMirrorsCoverSides: false,
  racing: false,
  peersOnTrack: 0,
  ...over,
});
const shown = (mode: CameraMode, setting: VirtualMirrorMode, over: Partial<VirtualMirrorScene> = {}) =>
  virtualMirrorWanted(scene(mode, setting, over));

const chase = ALL_CAMERA_MODES.filter(isChaseCameraMode);
const far = ALL_CAMERA_MODES.filter((m) => CAMERA_MODES[m].virtualMirror === "never");
check("four chase views", chase.length === 4, chase.join(", "));
check("chase views follow the race rule (onRequest)", chase.every((m) => CAMERA_MODES[m].virtualMirror === "onRequest"));
check(
  "far views never show it (TV, helicopter, free)",
  far.length === 3 && far.every((m) => !shown(m, "always", { racing: true }) && !shown(m, "auto", { racing: true })),
  far.join(", ")
);

// Off: never, whatever the view or the race
check(
  "Off: never shown",
  ALL_CAMERA_MODES.every((m) => !shown(m, "off", { racing: true, peersOnTrack: 3 }))
);

// Auto in a race: the chase views now too (D2), the onboard views as before
for (const m of chase) check(`Auto, AI or online race: shown in ${m}`, shown(m, "auto", { racing: true }));
check("Auto, race: shown from the T-cam", shown("tv_pod", "auto", { racing: true }));
check("Auto, race: shown from the dash and the nose", shown("dash", "auto", { racing: true }) && shown("nose", "auto", { racing: true }));
check("Auto, race: cockpit whose mirrors cover the sides keeps its own", !shown("cockpit", "auto", { racing: true, carMirrorsCoverSides: true }));
check("Auto, race: cockpit without side mirrors gets it", shown("cockpit", "auto", { racing: true }));

// Auto driving alone: nowhere
check("Auto, practice alone: not in the chase view", !shown("chase", "auto"));
check("Auto, practice alone: not from the T-cam", !shown("tv_pod", "auto"));
// Auto in an online room's practice: the onboard views as before, the chase views only in a race
check("Auto, room practice with players on track: shown from the T-cam", shown("tv_pod", "auto", { peersOnTrack: 2 }));
check("Auto, room practice with players on track: not in the chase view (races only)", !shown("chase", "auto", { peersOnTrack: 2 }));

// Always: every view near the car, alone too
for (const m of chase) check(`Always, alone: shown in ${m}`, shown(m, "always"));
check("Always, alone: shown from the T-cam", shown("tv_pod", "always"));
check("Always: a cockpit whose mirrors cover the sides gets it too (#367)", shown("cockpit", "always", { carMirrorsCoverSides: true }));
check("Always, in a room race: the LC26's cockpit gets it (#367)", shown("cockpit", "always", { carMirrorsCoverSides: true, racing: true, peersOnTrack: 5 }));
check("Auto: a cockpit whose mirrors cover the sides keeps its own, in a race too", !shown("cockpit", "auto", { carMirrorsCoverSides: true, racing: true }));
check("Always: a cockpit without side mirrors gets it", shown("cockpit", "always"));

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nAll virtual mirror checks passed");
