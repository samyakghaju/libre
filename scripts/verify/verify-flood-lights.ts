/**
 * WebGL's floodlights on the cars (src/lib/render/flood-lights.ts): the nearest lamps reach the car shader's shared
 * uniforms, none by day or when turned off, the onboard views' lamp count, the crossfade, and the pools handed out of
 * the cars' pool light (setPoolHandoff) by the same weights; the car patch carries the lamp loop.
 *
 *   node scripts/verify/run-verify.mjs flood-lights
 */
import * as THREE from "three";
import { CAR_FLOOD_GLSL, CAR_FLOOD_SLOTS, carFloodUniforms, createFloodLights } from "../../src/lib/render/flood-lights";
import { FLOOD } from "../../src/lib/render/lighting-look";
import type { VenueLampLight, VenueNightLighting } from "../../src/lib/render/venue-night-lighting";

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(78)} ${detail}`);
  if (!ok) failures.push(name);
};

// Six lamps along x, 30 m apart, each 12 m up over its pool
const lamp = (x: number): VenueLampLight => ({
  x,
  y: 12,
  z: 0,
  targetX: x,
  targetY: 0,
  targetZ: 4,
  color: new THREE.Color(1, 0.9, 0.8),
  intensity: 400,
  distance: 30,
  angle: 0.8,
  penumbra: 0.75,
  pool: { x, z: 4, radiusM: 20, weight: 1, srgb: [1, 1, 1] },
});
const lamps = [0, 30, 60, 90, 120, 150].map(lamp);
let handed: ReadonlyArray<{ light: VenueLampLight; weight: number }> = [];
const venue = (mode: "floodlit" | "lamps") =>
  ({
    mode,
    lampLights: lamps,
    setPoolHandoff: (slots: ReadonlyArray<{ light: VenueLampLight; weight: number }>) => {
      handed = slots.map((s) => ({ ...s }));
    },
  }) as unknown as VenueNightLighting;

const u = carFloodUniforms;
const cam = new THREE.Vector3(62, 1, 0);
const settle = (f: ReturnType<typeof createFloodLights>, night: number, maxLamps?: number) => {
  for (let i = 0; i < 40; i++) f!.update(night, cam, 0.1, maxLamps);
};

const flood = createFloodLights(venue("lamps"), FLOOD.webglLightsHigh);
check("Lamps on the cars: at most the shader's slots", flood !== null && FLOOD.webglLightsHigh <= CAR_FLOOD_SLOTS);
settle(flood, 0);
check("By day no lamp reaches the cars, and no pool is handed out", u.uLcFloodCount.value === 0 && handed.length === 0);
settle(flood, 1);
const heads = u.uLcFloodPos.value.slice(0, u.uLcFloodCount.value).map((v) => v.x).sort((a, b) => a - b);
check("At night the nearest four lamps light the cars", u.uLcFloodCount.value === 4 && heads.join(",") === "30,60,90,120", heads.join(","));
const c0 = u.uLcFloodColor.value[0];
check(
  "Moonlit: full lamp strength, the cone's outer cosine below its inner one",
  Math.abs(c0.x - 400) < 1e-6 && u.uLcFloodAxis.value[0].w < c0.w && Math.abs(u.uLcFloodAxis.value[0].y - 12 / Math.hypot(12, 4)) < 1e-6
);
check("Their pools leave the cars' pool light by the same (full) weights", handed.length === 4 && handed.every((h) => h.weight === 1));

flood!.update(1, cam, 0.1, FLOOD.onboardLamps);
const fading = u.uLcFloodCount.value;
settle(flood, 1, FLOOD.onboardLamps);
check(
  "Onboard views: the lamps past the count fade out, the nearest one stays",
  fading === 4 && u.uLcFloodCount.value === FLOOD.onboardLamps && u.uLcFloodPos.value[0].x === 60 && handed.length === 1,
  `while fading ${fading}`
);
settle(flood, 1);
check("Back in the chase view, four again", u.uLcFloodCount.value === 4);

flood!.setEnabled(false);
flood!.update(1, cam, 0.1);
check("Turned off: no lamp, no pool handed out", u.uLcFloodCount.value === 0 && handed.length === 0);
flood!.setEnabled(true);
settle(flood, 1);
check("Turned on again: the lamps come back", u.uLcFloodCount.value === 4);
flood!.dispose();
check("Disposed: nothing left on the cars", u.uLcFloodCount.value === 0 && handed.length === 0);

const lit = createFloodLights(venue("floodlit"), FLOOD.webglLightsHigh);
settle(lit, 1);
check(
  "Floodlit: the lamps add their share on top of the key light",
  Math.abs(u.uLcFloodColor.value[0].x - 400 * FLOOD.carShareFloodlit) < 1e-6,
  `${u.uLcFloodColor.value[0].x.toFixed(1)}`
);
lit!.dispose();
check("No lamps, no lights", createFloodLights({ mode: "lamps", lampLights: [], setPoolHandoff: () => {} } as unknown as VenueNightLighting, 4) === null);
check(
  "The car shader's lamps: three's own direct light, a uniform count, the cone and the range",
  CAR_FLOOD_GLSL.includes("RE_Direct( lcFlood") && CAR_FLOOD_GLSL.includes("uLcFloodCount") && CAR_FLOOD_GLSL.includes("getSpotAttenuation") && CAR_FLOOD_GLSL.includes("getDistanceAttenuation")
);
check(
  "Each lamp slot its own block behind the count, no loop (ANGLE over Metal drew the loop slowly)",
  !CAR_FLOOD_GLSL.includes("for (") && CAR_FLOOD_GLSL.includes(`uLcFloodCount > ${CAR_FLOOD_SLOTS - 1}.5`) && CAR_FLOOD_GLSL.includes(`uLcFloodPos[ ${CAR_FLOOD_SLOTS - 1} ]`)
);

if (failures.length) {
  console.error(`\n${failures.length} flood light check(s) failed`);
  process.exit(1);
}
console.log("\nAll flood light checks passed.");
