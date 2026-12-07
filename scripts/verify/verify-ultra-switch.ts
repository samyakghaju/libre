/**
 * A switch to Ultra (WebGPU) from a WebGL preset, which builds the session again in place:
 *  - node-patches.ts whenNodePatchesStart: run once, when the first WebGPU patch registers, never after; the car model
 *    templates (lc26-car-model.ts, ported-car-model.ts) drop what they loaded before it, so the session after the
 *    switch makes its cars' materials again with the patches (the LC26 carbon's sheen, unpatched, has no tangent frame
 *    and filled the scene with blown-out white for seconds after the switch).
 *  - LibreCorsaSimulator.tsx: a renderer swap (in the menus, or Switch now from the car) raises the loading screen
 *    before the session goes, and the screen is ready only once the new session is (the old one's `assetsReady` is
 *    still true when it is raised: Switch now's screen went at once and the drive never restarted).
 *  - drive-session.ts: on WebGPU, ready once the first frame after the warm-up is drawn and the GPU has finished it
 *    (with a timer for a tab that draws none); WebGL is ready at the warm-up's end as before.
 *
 *   node scripts/verify/run-verify.mjs ultra-switch
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applyNodePatch, nodePatchesActive, registerNodePatch, whenNodePatchesStart } from "../../src/lib/render/node-patches";

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(96)} ${detail}`);
  if (!ok) failures.push(name);
};
const root = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

// ---- whenNodePatchesStart ---------------------------------------------------------------------------------------

let runs = 0;
whenNodePatchesStart(() => runs++);
check("nothing runs while no WebGPU patch is registered (a WebGL session)", runs === 0 && !nodePatchesActive());
const material = { customProgramCacheKey: () => "m", needsUpdate: false } as unknown as Parameters<typeof applyNodePatch>[1];
applyNodePatch("verify-a", material);
check("...nor when a patch is applied before any is registered", runs === 0);
registerNodePatch("verify-a", () => undefined);
check("the first registered patch runs it, once", runs === 1 && nodePatchesActive());
registerNodePatch("verify-b", () => undefined);
check("...and a later one does not run it again", runs === 1);
let late = 0;
whenNodePatchesStart(() => late++);
registerNodePatch("verify-c", () => undefined);
check("one asked for once patches are registered never runs (nothing was made before)", late === 0);

// ---- the template caches ----------------------------------------------------------------------------------------

for (const [file, cache] of [
  ["src/lib/lc26-car-model.ts", "templatePromises"],
  ["src/lib/ported-car-model.ts", "templates"],
] as const) {
  const src = read(file);
  const drop = new RegExp(`whenNodePatchesStart\\(\\(\\) => \\{\\s*for \\(const url of settledTemplates\\) ${cache}\\.delete\\(url\\);`);
  check(`${file}: the templates loaded before a WebGPU session are dropped when it starts`, drop.test(src));
  check(`${file}: ...counting only those that settled (one in flight is kept: no second download)`, /\.then\(\(\) => settledTemplates\.add\((modelUrl|url)\)\)/.test(src));
}

// ---- the loading screen over a swap -----------------------------------------------------------------------------

{
  const sim = read("src/components/LibreCorsaSimulator.tsx");
  const effect = sim.slice(sim.indexOf("console.info(`[gpu] renderer swap:"), sim.indexOf("console.info(`[gpu] renderer swap:") + 800);
  check("the menus' renderer swap raises the loading screen before the session is built again", /coverRendererSwap\(\);\s*(\/\/.*\s*)*setRendererChoice\(want\);/.test(effect));
  check("...which remembers the outgoing session and shows the screen", /setSwapCover\(\{ from: sessionRef\.current \}\);\s*setLoadingVisible\(true\);/.test(sim));
  const now = sim.slice(sim.indexOf("const switchRendererNow = useCallback("), sim.indexOf("const switchRendererNow = useCallback(") + 1600);
  check("Switch now (from the car) raises it the same way, not over the outgoing session's readiness", /coverRendererSwap\(\);\s*setPhase\("loading"\);/.test(now) && !/setLoadingVisible\(true\)/.test(now));
  check("...and the drive's restart on the new session clears it", /setLoadingVisible\(false\);\s*setSwapCover\(null\);\s*startDriving\(false\);/.test(sim));
  check(
    "the loading screen is ready over a swap only once a session other than the outgoing one is (not at the menus' early offer)",
    /\(swapCover === null \? assetsReady \|\| offerMenu : assetsReady && session !== null && session !== swapCover\.from\)/.test(sim)
  );
  check("...and its fade's end clears the swap", /setLoadingVisible\(false\);\s*setSwapCover\(null\);/.test(sim));

  const ds = read("src/lib/drive-session.ts");
  check("WebGPU: ready after the first drawn frame (a timer if none comes); WebGL at the warm-up's end", /if \(prepared\) \{\s*readyAfterFrame = true;\s*readyFrameTimer = window\.setTimeout\(publishReady, READY_FRAME_WAIT_MS\);\s*\} else setAssetsReady\(true\);/.test(ds));
  check("...the frame's GPU work finished first", /void gpuLayer\.finished\(\)\.then\(publishReady, publishReady\);/.test(ds));
  check("...asked right after the main draw", /postFx\.render\(drawDtS\);\s*\} finally \{\s*(showroomGarage\.end\(\);\s*)?unlive\?\.\(\);\s*\}\s*readyOnFrameDone\(\);/.test(ds));
  check("...and a disposed session publishes nothing", /if \(!disposed && !this\.snapshot\.assetsReady\) setAssetsReady\(true\);/.test(ds));
}

if (failures.length) {
  console.log(`\n${failures.length} failed`);
  process.exit(1);
}
console.log("\nall passed");
