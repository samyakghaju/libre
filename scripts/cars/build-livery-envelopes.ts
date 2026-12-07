/**
 * Bakes the body envelope of each F1 car (`lc26`, `lc25`) for the unfolded livery layout: the highest body surface over
 * each point of the floor plan, from the car's own paint triangles (src/lib/render/livery-projection.ts explains how
 * the game uses it). Writes `public/cars/<folder>/model/<model>-livery-envelope.bin`, which the game loads when an
 * unfolded livery goes on the car and the template generator reads, so templates and the game always agree.
 *
 * Run it again after a body model changes:
 *   npx tsx scripts/cars/build-livery-envelopes.ts [lc26] [lc25]
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildF1UnfoldHeights,
  decodeF1UnfoldEnvelope,
  encodeF1UnfoldEnvelope,
  F1_UNFOLD_PROFILES,
} from "../../src/lib/render/livery-projection";
import { F1_UNFOLD_ENVELOPE_FILES } from "../../src/lib/render/livery-envelope-files";
import { LIVERY_TEMPLATE_TARGETS, loadPaintGeometry } from "./build-livery-templates";

const ROOT = process.cwd();

async function main(): Promise<void> {
  const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  for (const carId of ["lc26", "lc25"] as const) {
    if (only.length && !only.includes(carId)) continue;
    const target = LIVERY_TEMPLATE_TARGETS.find((t) => t.id === carId);
    if (!target) throw new Error(`${carId}: no template target`);
    const { triangles } = await loadPaintGeometry(target, join(ROOT, "public/cars", target.glbRelPath));
    const profile = F1_UNFOLD_PROFILES[carId];
    const heights = buildF1UnfoldHeights(
      triangles.map((t) => [t.v0, t.v1, t.v2] as const),
      profile
    );
    const bytes = encodeF1UnfoldEnvelope(heights, profile);
    const env = decodeF1UnfoldEnvelope(bytes);
    let maxS = 0;
    for (let zi = 0; zi < env.nz; zi++) {
      const o = (zi * env.nx + env.nx - 1) * 4;
      maxS = Math.max(maxS, env.values[o] + env.xMax + env.values[o + 1]);
    }
    const out = join(ROOT, "public", F1_UNFOLD_ENVELOPE_FILES[carId]);
    writeFileSync(out, bytes);
    console.log(`${carId}: ${triangles.length} paint triangles -> ${out} (${bytes.byteLength} B), widest unfolded half ${maxS.toFixed(3)} m`);
  }
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : err);
  process.exit(1);
});
