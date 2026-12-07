/**
 * The car registry's rules (`src/lib/cars/car-registry.ts`, `src/lib/cars/f1-mod-physics.ts`): the cars with their own
 * vehicle model stay on it whatever the F1 physics switch says, no car takes the switch while there is no ported F1
 * car, a folded car's old id opens the car that took its place, each class's year groups hold its cars once, and no
 * class is named after a car. The ported GT3s' GLBs are
 * checked by `scripts/verify/verify-ported-gt3.ts`.
 *
 *   npx tsx scripts/verify/verify-ported-cars.ts
 */
import * as THREE from "three";
import { CAR_CLASSES, carById, CARS, carsByYear, carsInClass, carThumbUrl, resolveCarId } from "../../src/lib/cars/car-registry";
import { carPhysics, carTakesPhysicsSwitch } from "../../src/lib/cars/f1-mod-physics";
import { carSurfaceKind, isInteriorGlassMaterial, isWindowStickerMaterial } from "../../src/lib/render/car-surface";
import { cleanPortedCarMaterial } from "../../src/lib/render/ported-car-materials";
import { carListed } from "../../src/lib/hosted-content";
import { lapGoesOnBoards } from "../../src/lib/sim/lap-types";

let passed = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (!cond) {
    console.error(`FAIL ${name}${detail ? ` (${detail})` : ""}`);
    process.exit(1);
  }
  passed++;
  console.log(`  ok  ${name}${detail ? `  (${detail})` : ""}`);
}

console.log("Registry checks");
for (const native of ["lc26", "lc25", "amg-gt3", "bmw-m4-gt3", "mtr-496r", "zonda-c12r", "lc-lmdh", "nissan-r33-jgtc", "nissan-r32-jtcc", "bmw-m1-procar", "vw-scirocco-gtx", "chaparral-2d", "chaparral-2d-67", "porsche-934-rsr", "f1-2007", "bmw-m6-gt3", "ka100"] as const) {
  // A hosted car is only listed where hosted content is on; elsewhere carById falls back to another car
  if (!carListed(native)) {
    console.log(`  SKIP  ${native}: hosted on librecorsa.org only, not listed in this copy`);
    continue;
  }
  check(
    `${native}: physics switch leaves it on its own model`,
    !carTakesPhysicsSwitch(native) && carPhysics(native, "lc26") === carById(native).physics && carPhysics(native, "f12026-car") === carById(native).physics
  );
}
// A preview car (the KA100) is reached by its link where its files are, and stays out of every list and class
if (carListed("ka100")) {
  check("The KA100 preview opens by its link", resolveCarId("ka100") === "ka100" && carById("ka100").preview === true);
  check(
    "The KA100 preview is in no list or class",
    !CARS.some((c) => c.id === "ka100") && CAR_CLASSES.every((k) => !carsInClass(k.id).some((c) => c.id === "ka100") && !carsByYear(k.id).some((g) => g.cars.some((c) => c.id === "ka100")))
  );
  check("Its laps stay off the boards and the weekly challenge", !lapGoesOnBoards({ trackId: "rwanda_official", vehicle: "ka100" }) && lapGoesOnBoards({ trackId: "rwanda_official", vehicle: "liana" }));
} else console.log("  SKIP  ka100: hosted on librecorsa.org only, not listed in this copy");
const switched = CARS.filter((c) => carTakesPhysicsSwitch(c.id)).map((c) => c.id);
check("No car takes the F1 physics switch (no ported F1 car is listed)", switched.length === 0, switched.join(", "));

// The Mercedes-AMG GT3 took the GT3 Evo's body: the Evo's old id opens it, and its picture is the Evo's
check("A saved or linked amg-gt3-evo opens the amg-gt3", resolveCarId("amg-gt3-evo") === "amg-gt3" && resolveCarId("amg-gt3") === "amg-gt3" && resolveCarId("nope") === null);
if (carListed("lc26")) check("A saved or linked vf26 opens the lc26", resolveCarId("vf26") === "lc26" && resolveCarId("lc26") === "lc26"); // keep-old-id
else console.log("  SKIP  lc26: hosted on librecorsa.org only, not listed in this copy");
check("The amg-gt3's picture is beside its model", carThumbUrl("amg-gt3") === "/cars/amg-gt3-evo/thumb.webp", carThumbUrl("amg-gt3"));

const f1Cars = carsInClass("f1").map((c) => c.id);
check(
  "F1 class has the 2026 and 2025 Prototypes and F1 2007, where this copy lists them",
  f1Cars.join(",") === ["lc26", "lc25", "f1-2007"].filter(carListed).join(","),
  f1Cars.join(", ")
);

// The menus group each class by year, newest first; no heading may be a single car's name
check(
  "Year groups hold every car of their class once, newest first",
  CAR_CLASSES.every((k) => {
    const groups = carsByYear(k.id);
    const grouped = groups.flatMap((g) => g.cars.map((c) => c.id));
    const own = carsInClass(k.id).map((c) => c.id);
    const newestFirst = groups.every((g, i) => i === 0 || groups[i - 1].year > g.year);
    return newestFirst && grouped.length === own.length && own.every((id) => grouped.includes(id));
  })
);
check(
  "No class is named after a car",
  CAR_CLASSES.every((k) => {
    const name = k.title.toLowerCase();
    return !name.includes("liana") && !CARS.some((c) => c.title.toLowerCase() === name || c.badge.toLowerCase() === name);
  }),
  CAR_CLASSES.map((k) => k.title).join(", ")
);

console.log("\nInterior glass and window sticker material checks (issue #371)");
{
  const mk = (name: string, kn5: string[], opacity: number, acFinish = true) => {
    const m = new THREE.MeshStandardMaterial({ name, transparent: true, opacity });
    m.userData = { kn5, ...(acFinish ? { acFinish: { roughness: 0.1 } } : {}) };
    return m;
  };
  const r32GlassIn = mk("glass_008", ["Glass_IN"], 0.153);
  cleanPortedCarMaterial(r32GlassIn);
  check("R32 Glass_IN is interior glass, skips Fresnel, and caps opacity", isInteriorGlassMaterial(r32GlassIn) && carSurfaceKind(r32GlassIn) === null && r32GlassIn.opacity <= 0.14, `opacity=${r32GlassIn.opacity}`);

  const r32StickerIn = mk("glass_062", ["window_sticker_in"], 1);
  cleanPortedCarMaterial(r32StickerIn);
  check("R32 window_sticker_in is classified as sticker and skips glass Fresnel", isWindowStickerMaterial(r32StickerIn) && carSurfaceKind(r32StickerIn) === null);

  const r32StickerExt = mk("glass_073", ["window_sticker_ext"], 1);
  cleanPortedCarMaterial(r32StickerExt);
  check("R32 window_sticker_ext skips glass Fresnel so clear pixels stay transparent", isWindowStickerMaterial(r32StickerExt) && carSurfaceKind(r32StickerExt) === null);

  const r32GlassOut = mk("glass_030", ["Glass_OUT"], 0.153);
  cleanPortedCarMaterial(r32GlassOut);
  check("R32 Glass_OUT keeps exterior glass Fresnel", !isInteriorGlassMaterial(r32GlassOut) && carSurfaceKind(r32GlassOut) === "glass" && r32GlassOut.opacity === 0.153);

  const m1IntGlass = mk("glass_027", ["INT_GLASS2"], 0.25);
  cleanPortedCarMaterial(m1IntGlass);
  check("BMW M1 Procar INT_GLASS2 skips Fresnel and caps opacity", isInteriorGlassMaterial(m1IntGlass) && carSurfaceKind(m1IntGlass) === null && m1IntGlass.opacity <= 0.14);
}

console.log(`\nCar registry: all ${passed} checks passed.`);
