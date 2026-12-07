/**
 * Adds a fresh port's blurred rims to a car GLB already served, and nothing else:
 *
 *   node scripts/cars/splice-rim-blur.mjs <served.glb> <fresh port.glb> <out.glb>
 *
 * port_ac_car.py keeps each car's blurred rims (`WHEEL_xx_RIMBLUR`), but re-porting a car made before that would also
 * bring whatever else the porter has learnt since (new nodes, other textures). This copies only the four RIMBLUR nodes,
 * with their meshes, materials and textures, from the fresh port into the served GLB, under the same WHEEL_xx at the
 * same place (the wheels' frames must match: the script checks the wheel centres). Everything else in the served file
 * is kept as it is. Compressed inputs are read; the output is written raw (upload-hosted.mjs compresses car GLBs).
 */
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { copyToDocument, prune, unpartition } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";

const [servedPath, freshPath, outPath] = process.argv.slice(2);
if (!servedPath || !freshPath || !outPath) {
  console.error("Usage: node scripts/cars/splice-rim-blur.mjs <served.glb> <fresh port.glb> <out.glb>");
  process.exit(1);
}

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const served = await io.read(servedPath);
const fresh = await io.read(freshPath);
// Written raw: the served file's compression goes (upload-hosted.mjs compresses it again on the way up)
for (const ext of served.getRoot().listExtensionsUsed()) {
  if (ext.extensionName === "EXT_meshopt_compression") ext.dispose();
}

const nodeOf = (doc, name) => doc.getRoot().listNodes().find((n) => n.getName() === name) ?? null;
const CORNERS = ["LF", "RF", "LR", "RR"];
const pairs = [];
for (const c of CORNERS) {
  const wheelName = `WHEEL_${c}`;
  const blur = nodeOf(fresh, `${wheelName}_RIMBLUR`);
  if (!blur) continue;
  if (nodeOf(served, `${wheelName}_RIMBLUR`)) throw new Error(`${servedPath} already has ${wheelName}_RIMBLUR`);
  const target = nodeOf(served, wheelName);
  const source = nodeOf(fresh, wheelName);
  if (!target || !source) throw new Error(`${wheelName} missing`);
  const a = target.getTranslation();
  const b = source.getTranslation();
  if (a.some((v, i) => Math.abs(v - b[i]) > 1e-4)) throw new Error(`${wheelName} sits elsewhere in the fresh port: ${a} vs ${b}`);
  pairs.push([blur, target]);
}
if (pairs.length === 0) throw new Error(`${freshPath} has no blurred rims`);
// All four at once, so the materials and textures they share are copied once
const before = new Map(served.getRoot().listMaterials().map((m) => [m.getName(), m]));
const map = copyToDocument(served, fresh, pairs.map(([blur]) => blur));
for (const [blur, target] of pairs) {
  const copy = map.get(blur);
  target.addChild(copy);
  // A material the served car already has (a rim's own, which the blurred rim shares) is the served one
  copy.traverse((node) => {
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const own = before.get(prim.getMaterial()?.getName() ?? "");
      if (own) prim.setMaterial(own);
    }
  });
}
// The rim materials each blurred rim stands in for (`extras.hides`), as the served car names them: an automatic
// preset's material names (part_014) can differ between the two ports, so each hidden part is found in the served
// car's WHEEL_xx_RIM by its geometry (the same primitive, vertex for vertex)
const primsOf = (doc, name) => nodeOf(doc, name)?.getMesh()?.listPrimitives() ?? [];
const vertexCount = (prim) => prim.getAttribute("POSITION")?.getCount() ?? -1;
for (const [blur, target] of pairs) {
  const hides = blur.getExtras().hides ?? [];
  if (!hides.length) continue;
  const rim = `${target.getName()}_RIM`;
  const servedPrims = primsOf(served, rim);
  const out = new Set();
  for (const prim of primsOf(fresh, rim)) {
    if (!hides.includes(prim.getMaterial()?.getName())) continue;
    const same = (a, b) => {
      if (vertexCount(a) !== vertexCount(b)) return false;
      const pa = a.getAttribute("POSITION");
      const pb = b.getAttribute("POSITION");
      const n = pa.getCount();
      for (const i of [0, n >> 1, n - 1]) {
        const ea = pa.getElement(i, []);
        const eb = pb.getElement(i, []);
        if (ea.some((v, k) => Math.abs(v - eb[k]) > 1e-4)) return false;
      }
      return true;
    };
    const match = servedPrims.filter((p) => same(p, prim));
    if (match.length !== 1) throw new Error(`${rim}: no single served part matches ${prim.getMaterial()?.getName()}`);
    out.add(match[0].getMaterial().getName());
  }
  map.get(blur).setExtras({ ...blur.getExtras(), hides: [...out].sort() });
}
// The copies that were replaced, with their textures
await served.transform(prune({ propertyTypes: ["material", "texture"] }));
const added = pairs.length;
// One buffer, as a GLB holds (the copies came with the fresh port's)
await served.transform(unpartition());
await io.write(outPath, served);
console.log(`${outPath}: ${added} blurred rims added`);
