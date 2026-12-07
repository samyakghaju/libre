/**
 * Ultra's glare held to High's (webgpu/post.ts):
 *  - the bloom's input capped at BLOOM.inputCap in luminance: the sun's disk (~360 in the scene on both renderers)
 *    spread far wider through BloomNode's mips than through WebGL's mipmap bloom, and with the lens dirt it lit covered
 *    the car in white into a low sun; the rain light and the lit ground under the lamps stay under the cap (the crowd's
 *    camera flashes, ~38, glowed within a level of uncapped);
 *  - the bloom and the lens light composited with WebGL's blend (postprocessing's BloomEffect default, SCREEN:
 *    dst + src - min(dst x src, 1)), not added.
 *
 *   node scripts/verify/run-verify.mjs ultra-glare
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(96)} ${detail}`);
  if (!ok) failures.push(name);
};
const root = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const post = read("src/lib/render/webgpu/post.ts");
const bloomConst = /const BLOOM = \{ strength: ([\d.]+), radius: ([\d.]+), threshold: ([\d.]+), smoothWidth: ([\d.]+), inputCap: ([\d.]+) \} as const;/.exec(post);
check("BLOOM keeps the values fitted to WebGL's glow (strength 0.13, radius 0, threshold 1.1, smoothing 0.1)", bloomConst !== null && bloomConst.slice(1, 5).join(",") === "0.13,0,1.1,0.1", bloomConst?.slice(1, 5).join(",") ?? "missing");
const cap = Number(bloomConst?.[5]);
// At night the lit ground under the lamps peaks at 5-6 in the scene and the rear rain light at ~2 (0xff1100 x 10); the
// crowd's camera flashes reach ~38 and the sun's disk ~360
check("the cap sits over the lit ground at night (5-6) and far under the sun (~360)", cap >= 8 && cap <= 32, String(cap));
const rain = /const REAR_RAIN_EMISSIVE_INTENSITY = ([\d.]+);/.exec(read("src/lib/render/golden-hour-environment.ts"));
check("...the rear rain light's emissive (red, its luminance ~0.22 of its intensity) under it", rain !== null && Number(rain[1]) * 0.2126 < cap, rain?.[1] ?? "missing");
check(
  "the bloom reads its input capped in luminance",
  /const capped = bloomIn\.mul\(min\(float\(BLOOM\.inputCap\)\.div\(max\(dot\(bloomIn, LUMA\), 1e-4\)\), 1\.0\)\);\s*const b = bloom\(vec4\(capped, 1\.0\)/.test(post)
);
check("...of the finite pixels only (#161, #244)", /const bloomIn = finiteRgb\(hdr\.rgb/.test(post));
check("screenBlend is postprocessing's SCREEN (dst + src - min(dst x src, 1))", /dst\.add\(src\)\.sub\(min\(dst\.mul\(src\), vec3\(1\.0\)\)\)/.test(post));
check("the bloom goes on the image with it", /color = vec4\(screenBlend\(seen\.rgb as unknown as THREE\.Node<"vec3">, b\.rgb as unknown as THREE\.Node<"vec3">\), 1\.0\);/.test(post));
check("...and the lens light drawn from the bloom", /color = vec4\(screenBlend\(color\.rgb as unknown as THREE\.Node<"vec3">, lensLight\), 1\.0\);/.test(post));
check("nothing adds the bloom straight on", !/seen\.rgb\.add\(b\.rgb\)/.test(post));

// WebGL's bloom is the reference: its blend stays postprocessing's default (SCREEN)
const env = read("src/lib/render/golden-hour-environment.ts");
const webglBloom = env.slice(env.indexOf("new BloomEffect({"), env.indexOf("});", env.indexOf("new BloomEffect({")));
check("WebGL's BloomEffect keeps the default blend (SCREEN), the one Ultra matches", webglBloom.length > 0 && !/blendFunction/.test(webglBloom));

if (failures.length) {
  console.log(`\n${failures.length} failed`);
  process.exit(1);
}
console.log("\nall passed");
