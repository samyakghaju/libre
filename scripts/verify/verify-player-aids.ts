/**
 * The player's TC and ABS levels between drives, and the Intermediate preset's wet TC (src/lib/sim/player-aids.ts).
 *
 *   npx tsx scripts/verify/verify-player-aids.ts
 *
 * - Levels the player sets (the MFD, the tuner, the Garage) are kept per car and preset and come back on the next car;
 *   only the dials touched are kept; another car or preset keeps its own; choosing a preset resets to its levels.
 * - On Intermediate a car with no TC of its own (Intermediate TC off) gets a damp-track TC once the track is wet and a
 *   rain one in heavy rain, both on the one scale, and none dry; never on Pro or Assisted, never on a car with TC on
 *   Intermediate, and not once the player set a TC level. The levels hold across the thresholds (no flicker).
 * - The AI's own TC is not touched: the autopilot's table and dials stay as they were.
 */
import { ABS_SCALE } from "../../src/lib/sim/abs-levels";
import { createFlatTestTrack } from "../lib/flat-track";
import { VEHICLE_MODEL_IDS, type AssistPreset, type VehicleModelId } from "../../src/types/f1";
import type { AidDials, F12026CarSim } from "../../src/lib/sim/f12026-car/F12026CarSim";
import {
  forgetAidLevels,
  loadAidLevels,
  parseSavedAids,
  PlayerAidLevels,
  presetChosen,
  presetGivesWetTc,
  presetWetTc,
  saveAidLevels,
  touchedAidLevels,
  WET_TC_DAMP,
  WET_TC_RAIN,
} from "../../src/lib/sim/player-aids";
import { TC_LEVEL_PEAK_SHARE, TC_SCALE } from "../../src/lib/sim/tc-levels";
import { FULL_WETS_MM, LOW_GRIP_DECLARED_MM } from "../../src/lib/sim/wet-tyres";
import { TC_CARS } from "../cars/tc-levels-report";

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(80)} ${detail}`);
  if (!ok) failures.push(name);
};

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: () => null,
  length: 0,
};
const flat = createFlatTestTrack(30_000, 3000);
const make = (id: VehicleModelId, preset: AssistPreset): F12026CarSim => {
  const car = TC_CARS[id](flat);
  car.assistPreset = preset;
  return car;
};
const levels = (car: F12026CarSim) => {
  const s = car.getLiveTunerState();
  return { tc: s.tcLevel, abs: s.absLevel, tc2: s.tc2Level };
};

console.log("== Saved levels per car and preset");
{
  store.clear();
  saveAidLevels("amg-gt3", "semi_pro", { tcLevel: 5, absLevel: 4 });
  saveAidLevels("amg-gt3", "semi_pro", { absLevel: 7 });
  const got = loadAidLevels("amg-gt3", "semi_pro");
  check("a later change keeps the dials saved before", got?.tcLevel === 5 && got?.absLevel === 7, JSON.stringify(got));
  check("another preset and another car have none", loadAidLevels("amg-gt3", "pro") === null && loadAidLevels("bmw-m6-gt3", "semi_pro") === null);
  check("on the TC scale in storage", JSON.parse(store.get("lc.garage.aids.amg-gt3")!).tcScale === TC_SCALE);
  check("on the ABS scale in storage", JSON.parse(store.get("lc.garage.aids.amg-gt3")!).absScale === ABS_SCALE);
  saveAidLevels("amg-gt3", "semi_pro", { tcLevel: 40, tc2Level: 0 });
  const clamped = loadAidLevels("amg-gt3", "semi_pro");
  check("levels held in range (TC 0-12, TC2 1-12)", clamped?.tcLevel === 12 && clamped?.tc2Level === 1, JSON.stringify(clamped));
  const old = parseSavedAids("amg-gt3", { presets: { pro: { tcLevel: 9 } } });
  check("a file from before the scale converts its TC (the AMG's old 9 is TC 3)", old?.presets.pro?.tcLevel === 3, JSON.stringify(old));
  check("junk reads as nothing", parseSavedAids("amg-gt3", "x") === null && Object.keys(parseSavedAids("amg-gt3", { presets: [] })!.presets).length === 0);
  forgetAidLevels("amg-gt3", "semi_pro");
  check("forgetting the last preset removes the car's file", !store.has("lc.garage.aids.amg-gt3"));
  const touched = touchedAidLevels({ absLevel: 6, brakeBiasPct: 55 }, { tcLevel: 3, tc2Level: 6, tcSlipAngleLevel: 10, absLevel: 6 });
  check("only the aid dials a change touched are kept", JSON.stringify(touched) === '{"absLevel":6}', JSON.stringify(touched));
  check("a change of no aid dial keeps nothing", touchedAidLevels({ brakeBiasPct: 55 }, { tcLevel: 3, tc2Level: 6, tcSlipAngleLevel: 10, absLevel: 6 }) === null);
}

console.log("\n== Through a drive (the session's calls, on the real cars)");
{
  store.clear();
  const aids = new PlayerAidLevels();
  let car = make("amg-gt3", "semi_pro");
  aids.onCar(car, "amg-gt3");
  const preset = levels(car);
  // Intermediate's own levels on the AMG (TC 3, ABS 3 since ABS went on one scale), as a fresh car of it has them
  const fresh = levels(make("amg-gt3", "semi_pro"));
  check("a car with nothing saved starts on its preset's levels", preset.tc === fresh.tc && preset.abs === fresh.abs && preset.tc === 3, JSON.stringify(preset));
  car.setLiveTuner({ tcLevel: 6 });
  aids.onPlayer(car, { tcLevel: 6 });
  car.setLiveTuner({ absLevel: 4 });
  aids.onPlayer(car, { absLevel: 4 });
  // The next car (a restart, a new session, the next day)
  car = make("amg-gt3", "semi_pro");
  aids.onCar(car, "amg-gt3");
  const back = levels(car);
  check("the player's TC and ABS come back on the next car", back.tc === 6 && back.abs === 4, JSON.stringify(back));
  car.assistPreset = "pro";
  aids.onPreset(car);
  const pro = levels(car);
  check("another preset: that preset's own levels (Pro: TC 3 ABS 3)", pro.tc === 3 && pro.abs === 3, JSON.stringify(pro));
  // Settings: the player picks Intermediate again
  presetChosen("amg-gt3", "pro", "semi_pro");
  car.assistPreset = "semi_pro";
  aids.onPreset(car);
  const reset = levels(car);
  check("choosing a preset resets to its levels", reset.tc === fresh.tc && reset.abs === fresh.abs, JSON.stringify(reset));
  car = make("amg-gt3", "semi_pro");
  aids.onCar(car, "amg-gt3");
  check("and the next car starts on them too", levels(car).tc === fresh.tc && levels(car).abs === fresh.abs, JSON.stringify(levels(car)));
  presetChosen("amg-gt3", "semi_pro", "semi_pro");
  check("choosing the preset already on changes nothing", loadAidLevels("amg-gt3", "semi_pro") === null);
  // ABS on a class that bans it outside Assisted stays 0 when its saved level comes back
  store.clear();
  saveAidLevels("bmw-m1-procar", "semi_pro", { absLevel: 8 });
  const m1 = make("bmw-m1-procar", "semi_pro");
  aids.onCar(m1, "bmw-m1-procar");
  check("a saved level goes through the car's own limits", levels(m1).abs === 8 || m1.getLiveTunerState().absAllowed === false, JSON.stringify(levels(m1)));
}

console.log("\n== Intermediate's wet TC for the cars with none of their own");
check("dry: none", presetWetTc(0, 0) === 0 && presetWetTc(LOW_GRIP_DECLARED_MM, 0) === 0);
check("wet (past 0.2 mm on the line): the damp level", presetWetTc(0.5, 0) === WET_TC_DAMP);
check("heavy rain (past full wets' water): the rain level", presetWetTc(2.4, 0) === WET_TC_RAIN && presetWetTc(FULL_WETS_MM + 0.01, WET_TC_DAMP) === WET_TC_RAIN);
check("each holds across its threshold: no flicker", presetWetTc(0.15, WET_TC_DAMP) === WET_TC_DAMP && presetWetTc(1.0, WET_TC_RAIN) === WET_TC_RAIN && presetWetTc(1.0, WET_TC_DAMP) === WET_TC_DAMP);
check("off again once dried under damp, and down from rain once well under", presetWetTc(0.05, WET_TC_DAMP) === 0 && presetWetTc(0.8, WET_TC_RAIN) === WET_TC_DAMP);
check(
  "both on the one scale: the damp level in TC 5-7, the rain level in TC 8-12",
  WET_TC_DAMP >= 5 && WET_TC_DAMP <= 7 && WET_TC_RAIN >= 8 && WET_TC_RAIN <= 12 && TC_LEVEL_PEAK_SHARE.length === 12,
);
check("only Intermediate, only a car with no TC on it", presetGivesWetTc("semi_pro", 0) && !presetGivesWetTc("pro", 0) && !presetGivesWetTc("assisted", 0) && !presetGivesWetTc("semi_pro", 3));
check("never the kart, which has no TC to switch on", presetGivesWetTc("semi_pro", 0, "bmw-m1-procar") && !presetGivesWetTc("semi_pro", 0, "ka100"));

const noTc: VehicleModelId[] = [];
const withTc: VehicleModelId[] = [];
for (const id of VEHICLE_MODEL_IDS) {
  store.clear();
  const car = make(id, "semi_pro");
  const c = car as unknown as { autopilotDials: () => AidDials; vehicle: { wetness: number } };
  const apBefore = JSON.stringify(c.autopilotDials());
  const aids = new PlayerAidLevels();
  aids.onCar(car, id);
  const dryTc = car.getLiveTunerState().tcLevel;
  (dryTc === 0 ? noTc : withTc).push(id);
  let t = 0;
  const tick = (mm: number) => aids.tick(car, mm, (t += 1000));
  tick(0);
  const dry = car.getLiveTunerState().tcLevel;
  tick(0.6);
  const damp = car.getLiveTunerState().tcLevel;
  tick(2.4);
  const rain = car.getLiveTunerState().tcLevel;
  tick(0.02);
  const dried = car.getLiveTunerState().tcLevel;
  const apAfter = JSON.stringify(c.autopilotDials());
  if (dryTc === 0 && id === "ka100") {
    check(`${id}: no wet TC on a kart (dry ${dry}, wet ${damp}, rain ${rain}, dried ${dried})`, dry === 0 && damp === 0 && rain === 0 && dried === 0);
  } else if (dryTc === 0) {
    check(`${id}: Intermediate's wet TC (dry ${dry}, wet ${damp}, rain ${rain}, dried ${dried})`, dry === 0 && damp === WET_TC_DAMP && rain === WET_TC_RAIN && dried === 0);
  } else {
    check(`${id}: has TC on Intermediate (${dryTc}): left as it is in the wet`, dry === dryTc && damp === dryTc && rain === dryTc && dried === dryTc);
  }
  check(`${id}: the autopilot's own TC untouched`, apBefore === apAfter);
}
check("the cars with no TC of their own are the classics, the road cars and the kart", !noTc.some((id) => ["amg-gt3", "bmw-m6-gt3", "lc-lmdh", "mtr-496r", "f1-2007", "lc26", "lc25", "f12026-car"].includes(id)) && noTc.includes("bmw-m1-procar"), noTc.join(", "));
{
  store.clear();
  const car = make("bmw-m1-procar", "semi_pro");
  const aids = new PlayerAidLevels();
  aids.onCar(car, "bmw-m1-procar");
  let t = 0;
  aids.tick(car, 0.6, (t += 1000));
  car.setLiveTuner({ absLevel: 3 });
  aids.onPlayer(car, { absLevel: 3 });
  aids.tick(car, 2.4, (t += 1000));
  check("an ABS change of the player's leaves the wet TC working", car.getLiveTunerState().tcLevel === WET_TC_RAIN);
  car.setLiveTuner({ tcLevel: 2 });
  aids.onPlayer(car, { tcLevel: 2 });
  aids.tick(car, 0.6, (t += 1000));
  aids.tick(car, 0, (t += 1000));
  check("a TC level of the player's own: the wet TC leaves it alone", car.getLiveTunerState().tcLevel === 2);
  const next = make("bmw-m1-procar", "semi_pro");
  const aids2 = new PlayerAidLevels();
  aids2.onCar(next, "bmw-m1-procar");
  aids2.tick(next, 2.4, 5000);
  check("and on the next car too (saved)", next.getLiveTunerState().tcLevel === 2);
  const pro = make("bmw-m1-procar", "pro");
  const aids3 = new PlayerAidLevels();
  aids3.onCar(pro, "bmw-m1-procar");
  aids3.tick(pro, 2.4, 5000);
  check("Pro keeps the real car's aids in the rain (no TC)", pro.getLiveTunerState().tcLevel === 0);
  // A time trial's fresh start puts the preset's dry levels on again: the wet TC comes back with the next check
  store.clear();
  const trial = make("porsche-934-rsr", "semi_pro");
  const aids4 = new PlayerAidLevels();
  aids4.onCar(trial, "porsche-934-rsr");
  aids4.tick(trial, 0.6, 1000);
  trial.assistPreset = "semi_pro";
  const afterReset = trial.getLiveTunerState().tcLevel;
  aids4.tick(trial, 0.6, 2000);
  check("re-put after the preset is assigned again (a fresh time trial)", afterReset === 0 && trial.getLiveTunerState().tcLevel === WET_TC_DAMP);
}

console.log(`\nNo-TC cars on Intermediate: ${noTc.join(", ")}`);
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nAll checks passed");
