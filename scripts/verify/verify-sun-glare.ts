/**
 * The low sun's glare (src/lib/render/sun-glare.ts, playtest 4 Dec 2026 #12): facing a clear sun 5-25° up the exposure
 * dips by 0.4 stops and the bloom's threshold rises from 1.1 to 1.5; away from it, higher or lower, or behind cloud,
 * nothing changes. The glare eases in and out at the same pace whatever the frame rate.
 *
 *   npx tsx scripts/verify/verify-sun-glare.ts
 */
import { easeSunGlare, SUN_GLARE, sunGlareBloomThreshold, sunGlareExposureScale, sunGlareTarget } from "../../src/lib/render/sun-glare";

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(84)} ${detail}`);
  if (!ok) failed++;
};
const rad = (deg: number) => (deg * Math.PI) / 180;
/** A unit direction `azimuthDeg` to the right of +z and `elevationDeg` up */
const dir = (azimuthDeg: number, elevationDeg: number) => ({
  x: Math.sin(rad(azimuthDeg)) * Math.cos(rad(elevationDeg)),
  y: Math.sin(rad(elevationDeg)),
  z: Math.cos(rad(azimuthDeg)) * Math.cos(rad(elevationDeg)),
});
const glare = (sunAz: number, sunEl: number, { viewAz = 0, viewEl = -4, cloud = 0, rain = 0 } = {}) =>
  sunGlareTarget(dir(viewAz, viewEl), dir(sunAz, sunEl), sunEl, cloud, rain);
const f = (v: number) => v.toFixed(3);

// The stream's moment: Chang's main straight at 17:02, the sun 14° up and ~27° right of the nose
const stream = glare(27, 14);
check("the stream's straight (sun 14° up, 27° right): full glare", stream > 0.99, f(stream));
check("... the exposure 0.4 stops down", Math.abs(Math.log2(sunGlareExposureScale(stream)) + 0.4) < 0.01, f(sunGlareExposureScale(stream)));
check("... the bloom's threshold 1.1 to ~1.5", Math.abs(sunGlareBloomThreshold(1.1, stream) - 1.5) < 0.01, f(sunGlareBloomThreshold(1.1, stream)));
check("the same, the view level instead of pitched down", glare(27, 14, { viewEl: 0 }) > 0.99);

// Facing away
check("the sun behind: none", glare(180, 14) === 0);
check("the sun square to the side: none", glare(90, 14) === 0);
const edge = glare(50, 14);
check("the sun ~51° off the view's axis: part of it", edge > 0.1 && edge < 0.9, f(edge));
let monotonic = true;
for (let az = 0, last = 2; az <= 90; az += 1) {
  const g = glare(az, 14);
  if (g > last + 1e-9) monotonic = false;
  last = g;
}
check("turning away from the sun the glare only falls", monotonic);

// The sun's height
check("the sun on the horizon (1°): none", glare(0, 1) === 0);
const rising = glare(0, 3.5);
check("the sun 3.5° up: part of it", rising > 0.1 && rising < 0.9, f(rising));
check("the sun 5-25° up: all of it", [5, 10, 14, 20, 25].every((e) => glare(0, e) > 0.99));
const fading = glare(0, 30);
check("the sun 30° up: part of it", fading > 0.1 && fading < 0.9, f(fading));
check("a high sun (35° and up): none", [35, 45, 60, 80].every((e) => glare(0, e, { viewEl: e }) === 0));
check("night (the sun 10° under): none", glare(0, -10) === 0);

// Cloud and rain
check("a clear sky or thin cloud (0.3): all of it", glare(0, 14, { cloud: 0.3 }) > 0.99);
const half = glare(0, 14, { cloud: 0.55 });
check("half cloud: part of it", half > 0.1 && half < 0.9, f(half));
check("overcast (0.8 and up): none", glare(0, 14, { cloud: 0.8 }) === 0 && glare(0, 14, { cloud: 1 }) === 0);
check("heavy rain under a thin sky: none", glare(0, 14, { cloud: 0.2, rain: 1 }) === 0);

// Bad input
check("a zero-length view gives none", sunGlareTarget({ x: 0, y: 0, z: 0 }, dir(0, 14), 14, 0, 0) === 0);
check("a NaN view gives none", sunGlareTarget({ x: NaN, y: 0, z: 1 }, dir(0, 14), 14, 0, 0) === 0);

// The dip and the threshold at the ends
check("no glare: the exposure and the threshold as they were", sunGlareExposureScale(0) === 1 && sunGlareBloomThreshold(1.1, 0) === 1.1);
check("held to 0..1", sunGlareExposureScale(3) === sunGlareExposureScale(1) && sunGlareExposureScale(-1) === 1 && sunGlareBloomThreshold(1.1, 5) === sunGlareBloomThreshold(1.1, 1));

// The ease
const closed = easeSunGlare(0, 1, SUN_GLARE.closeS);
check(`toward the sun: 63 % of the way in ${SUN_GLARE.closeS} s`, Math.abs(closed - (1 - Math.exp(-1))) < 1e-9, f(closed));
const opened = easeSunGlare(1, 0, SUN_GLARE.openS);
check(`away from it: 63 % of the way back in ${SUN_GLARE.openS} s (slower)`, Math.abs(opened - Math.exp(-1)) < 1e-9 && SUN_GLARE.openS > SUN_GLARE.closeS, f(opened));
let stepped = 0;
for (let i = 0; i < 30; i++) stepped = easeSunGlare(stepped, 1, 1 / 60);
check("the same at 60 fps as in one half-second step", Math.abs(stepped - easeSunGlare(0, 1, 0.5)) < 1e-9, f(stepped));
check("no time, no change", easeSunGlare(0.3, 1, 0) === 0.3 && easeSunGlare(0.3, 1, NaN) === 0.3);
let over = 0;
for (let i = 0; i < 200; i++) over = Math.max(over, easeSunGlare(0.9, 1, i * 0.05));
check("never past its target", over <= 1);

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nAll sun glare checks passed");
