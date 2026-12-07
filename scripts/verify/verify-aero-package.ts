/**
 * Garage aero packages: what the garage quotes for a package (`aeroPackageEffect`) is what the car does. On every car
 * whose packages differ, High adds downforce and drag against Balanced and Low takes them away (or leaves them, on a
 * car whose Low is its Balanced); a car whose packages are all one wing angle hides the choice (`hasOneAeroPackage`).
 * Then the running sim at 200 km/h on a flat straight: the downforce each package adds or takes away is the quote's,
 * within a quarter of it or 8 kg.
 * Run: npx tsx scripts/verify/verify-aero-package.ts
 */
import { VEHICLE_MODELS } from "../../src/lib/cars/vehicle-models";
import { AERO_PACKAGE_QUOTE_KMH, aeroPackageEffect, hasOneAeroPackage } from "../../src/lib/sim/aero-package";
import type { AeroSetupPreset, VehicleModelId } from "../../src/types/f1";
import { createFlatTestTrack } from "../lib/flat-track";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok " : "FAIL "} ${name}${detail ? `  (${detail})` : ""}`);
}

const kg = (n: number) => `${n >= 0 ? "+" : ""}${(n / 9.81).toFixed(0)} kg`;

console.log("Quotes against Balanced");
const oneWing: string[] = [];
for (const id of Object.keys(VEHICLE_MODELS) as VehicleModelId[]) {
  const profile = VEHICLE_MODELS[id].simProfile;
  if (!profile) continue;
  const pk = profile.aeroPackagesDeg;
  if (hasOneAeroPackage(pk)) {
    oneWing.push(id);
    continue;
  }
  const aero = profile.config.aero;
  const low = aeroPackageEffect(aero, pk, "low_downforce");
  const high = aeroPackageEffect(aero, pk, "high_downforce");
  const bal = aeroPackageEffect(aero, pk, "balanced");
  check(`${id}: Balanced quotes nothing against itself`, bal.downforceN === 0 && bal.dragN === 0);
  check(`${id}: High adds downforce and drag`, high.downforceN > 0 && high.dragN > 0, `${kg(high.downforceN)}, drag ${kg(high.dragN)}`);
  const lowSame = pk.low_downforce[0] === pk.balanced[0] && pk.low_downforce[1] === pk.balanced[1];
  check(
    `${id}: Low takes downforce and drag away${lowSame ? " (its Low is its Balanced)" : ""}`,
    lowSame ? low.downforceN === 0 && low.dragN === 0 : low.downforceN < 0 && low.dragN < 0,
    `${kg(low.downforceN)}, drag ${kg(low.dragN)}`
  );
}
console.log(`  (one package, choice hidden: ${oneWing.join(", ") || "none"})`);

console.log(`\nThe running car at ${AERO_PACKAGE_QUOTE_KMH} km/h`);
const track = createFlatTestTrack(20000);
function liveDownforceN(id: VehicleModelId, preset: AeroSetupPreset): number {
  const car = VEHICLE_MODELS[id].createSim(track, null);
  car.aeroPreset = preset;
  car.resetToStartGrid(false);
  for (let i = 0; i < 60 * 60; i++) {
    const v = car.telemetry.speedKmh;
    car.step(1 / 60, { throttle: v < AERO_PACKAGE_QUOTE_KMH - 1 ? 1 : 0, brake: 0 });
    const v2 = car.telemetry.speedKmh;
    if (v2 >= AERO_PACKAGE_QUOTE_KMH - 0.5 && v2 <= AERO_PACKAGE_QUOTE_KMH + 1) return car.telemetry.downforceN ?? NaN;
  }
  return NaN;
}
for (const id of ["f12026-car", "lc-lmdh", "f1-2007"] as VehicleModelId[]) {
  const profile = VEHICLE_MODELS[id]?.simProfile;
  if (!profile) continue;
  const bal = liveDownforceN(id, "balanced");
  for (const preset of ["low_downforce", "high_downforce"] as const) {
    const quote = aeroPackageEffect(profile.config.aero, profile.aeroPackagesDeg, preset).downforceN;
    const live = liveDownforceN(id, preset) - bal;
    const ok = Number.isFinite(live) && Math.abs(live - quote) <= Math.max(0.25 * Math.abs(quote), 8 * 9.81);
    check(`${id} ${preset}: the car's downforce moves as quoted`, ok, `quote ${kg(quote)}, car ${kg(live)}`);
  }
}

console.log(failed ? `\n${failed} aero package check(s) failed.` : `\nAll ${passed} aero package checks passed.`);
if (failed) process.exit(1);
