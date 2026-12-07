/**
 * Splits a converted circuit's site-wide mesh chunks by position, so the game can cull what is out of view or out of
 * reach.
 *
 *   node scripts/tracks/split-track-chunks.mjs <in.glb> <out.glb> [--cell 500] [--min-chunk-tris 5000] [--min-piece-tris 1000]
 *
 * port_ac_track.py merges a mod's meshes of one material into chunks of up to 65,534 vertices in the order its files
 * list them, so a chunk of a material used round the circuit (the road, the barriers, the catch fence, the lines)
 * spans the whole site. three culls a mesh by its bounding sphere, which for such a chunk always meets the view: the
 * main view, the shadow cascades and the car's reflection probe (which films only 350 m round the car) drew all of
 * Las Vegas' 7-8 million triangles every frame, the probe once more for every cube face.
 *
 * Every `<name>_chunkN` mesh under `Track_Model` wider than 1.25 cells on the ground and of at least `--min-chunk-tris`
 * triangles is cut into its connected parts (the mod's own objects), and the parts are grouped by the cell (`--cell`
 * metres square, on x/z) their box centre falls in. A group of fewer than `--min-piece-tris` triangles joins the
 * nearest group that has enough. Every piece is one more draw wherever it is in view, so the small chunks (a site-wide
 * chunk of a few hundred triangles costs next to nothing drawn whole) and the stray parts stay merged: on Las Vegas the
 * chunks of 5,000 triangles or more hold 97 % of the wide chunks' triangles. Each group becomes its own node and mesh
 * with the chunk's material, extras and transform, and only the vertices it uses. The first group keeps the chunk's name; the others take the next free `_chunkN` numbers of the same
 * name, the names TrackColliderQuery matches a track's `barrierMeshes` by. Attribute types are kept (the quantized
 * ones too) and the vertex order within a part is unchanged.
 *
 * Physics (`Track_Collider_*`, `Track_Surface_*`, nodes with `collider`, `hidden` or `keepShape` extras, and anything
 * outside `Track_Model`), unindexed meshes and meshes of more than one primitive are left as they are.
 *
 * port_ac_track.py runs this on its raw output when a circuit's settings carry `splitChunksM`, before
 * compress-track-glb.mjs: an uncompressed input is written uncompressed. A model that is already compressed (one on R2)
 * is written compressed again, its quantized attributes as they are but without meshopt's filters: a second filter
 * pass is lossy (normals moved by a step), so the file comes out a few per cent larger (Las Vegas 82.7 -> 85.4 MB).
 *
 * Before writing, the output is read back and checked against the input: every material's triangles (world-space
 * corners and the other attributes at each corner) are the same set, and every physics vertex is bit-exact.
 */
import { readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const CELL_M = Number(flag("--cell", "500"));
const MIN_CHUNK_TRIS = Number(flag("--min-chunk-tris", "5000"));
const MIN_PIECE_TRIS = Number(flag("--min-piece-tris", "1000"));
const [inPath, outPath] = args;
if (!inPath || !outPath || !(CELL_M > 0) || !(MIN_CHUNK_TRIS >= 0) || !(MIN_PIECE_TRIS >= 0)) {
  console.error("usage: node scripts/tracks/split-track-chunks.mjs <in.glb> <out.glb> [--cell 500] [--min-chunk-tris 5000] [--min-piece-tris 1000]");
  process.exit(2);
}
/** A chunk narrower than this on the ground is left whole: its parts would mostly share one cell anyway */
const MIN_SPAN_M = CELL_M * 1.25;
const CHUNK_NAME = /^(.*)_chunk(\d+)$/;

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });

function isCompressed(file) {
  const buf = readFileSync(file);
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString("utf8"));
  return (json.extensionsUsed ?? []).includes("EXT_meshopt_compression");
}

const isPhysicsNode = (node) => {
  const extras = node.getExtras() ?? {};
  return /^Track_(Collider|Surface)_/.test(node.getName()) || Boolean(extras.collider || extras.hidden || extras.keepShape);
};

const trackModel = (doc) => doc.getRoot().listNodes().find((n) => n.getName() === "Track_Model") ?? null;

const transformPoint = (m, x, y, z) => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
];

/** Groups a primitive's triangles by the cell of their connected part's box centre (world x/z) */
function cellGroups(prim, world) {
  const pos = prim.getAttribute("POSITION");
  const idx = prim.getIndices().getArray();
  const nv = pos.getCount();
  if (idx.length / 3 < MIN_CHUNK_TRIS) return null;
  const wx = new Float64Array(nv);
  const wz = new Float64Array(nv);
  const el = [0, 0, 0];
  for (let i = 0; i < nv; i++) {
    pos.getElement(i, el);
    const w = transformPoint(world, el[0], el[1], el[2]);
    wx[i] = w[0];
    wz[i] = w[2];
  }
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k];
    if (wx[i] < minX) minX = wx[i];
    if (wx[i] > maxX) maxX = wx[i];
    if (wz[i] < minZ) minZ = wz[i];
    if (wz[i] > maxZ) maxZ = wz[i];
  }
  if (Math.max(maxX - minX, maxZ - minZ) < MIN_SPAN_M) return null;
  // Connected parts over shared vertices
  const parent = new Int32Array(nv);
  for (let i = 0; i < nv; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let t = 0; t < idx.length; t += 3) {
    union(idx[t], idx[t + 1]);
    union(idx[t + 1], idx[t + 2]);
  }
  const box = new Map();
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k];
    const r = find(i);
    let b = box.get(r);
    if (!b) box.set(r, (b = [Infinity, -Infinity, Infinity, -Infinity]));
    if (wx[i] < b[0]) b[0] = wx[i];
    if (wx[i] > b[1]) b[1] = wx[i];
    if (wz[i] < b[2]) b[2] = wz[i];
    if (wz[i] > b[3]) b[3] = wz[i];
  }
  const groups = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const b = box.get(find(idx[t]));
    const key = `${Math.floor((b[0] + b[1]) / 2 / CELL_M)},${Math.floor((b[2] + b[3]) / 2 / CELL_M)}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = []));
    g.push(t);
  }
  // Groups too small to be worth a draw of their own join the nearest one that is big enough (ties: the first by key)
  const cell = (key) => key.split(",").map(Number);
  const keys = [...groups.keys()].sort();
  const big = keys.filter((k) => groups.get(k).length >= MIN_PIECE_TRIS);
  if (big.length < 2) return null;
  for (const k of keys) {
    if (groups.get(k).length >= MIN_PIECE_TRIS) continue;
    const [x, z] = cell(k);
    let near = big[0];
    let best = Infinity;
    for (const b of big) {
      const [bx, bz] = cell(b);
      const d = (bx - x) ** 2 + (bz - z) ** 2;
      if (d < best) {
        best = d;
        near = b;
      }
    }
    const into = groups.get(near);
    for (const t of groups.get(k)) into.push(t);
    groups.delete(k);
  }
  // Largest group first (it keeps the chunk's name), then by cell, so a re-run names the pieces the same way
  return [...groups.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)).map(([, tris]) => tris);
}

/** A new primitive of `tris` (offsets into the index array) with only the vertices they use, in their old order */
function subPrimitive(doc, prim, tris) {
  const idx = prim.getIndices().getArray();
  const used = new Set();
  for (const t of tris) {
    used.add(idx[t]);
    used.add(idx[t + 1]);
    used.add(idx[t + 2]);
  }
  const order = [...used].sort((a, b) => a - b);
  const remap = new Map(order.map((v, i) => [v, i]));
  const buffer = doc.getRoot().listBuffers()[0];
  const out = doc.createPrimitive().setMode(prim.getMode()).setMaterial(prim.getMaterial()).setExtras({ ...prim.getExtras() });
  for (const semantic of prim.listSemantics()) {
    const src = prim.getAttribute(semantic);
    const size = src.getElementSize();
    const arr = src.getArray();
    const dst = new arr.constructor(order.length * size);
    order.forEach((v, i) => dst.set(arr.subarray(v * size, v * size + size), i * size));
    out.setAttribute(
      semantic,
      doc.createAccessor().setType(src.getType()).setArray(dst).setNormalized(src.getNormalized()).setBuffer(buffer)
    );
  }
  const IndexArray = order.length <= 65535 ? Uint16Array : Uint32Array;
  const newIdx = new IndexArray(tris.length * 3);
  tris.forEach((t, k) => {
    newIdx[k * 3] = remap.get(idx[t]);
    newIdx[k * 3 + 1] = remap.get(idx[t + 1]);
    newIdx[k * 3 + 2] = remap.get(idx[t + 2]);
  });
  out.setIndices(doc.createAccessor().setType("SCALAR").setArray(newIdx).setBuffer(buffer));
  return out;
}

/** Two independent 32-bit hashes of a string (FNV-1a and a multiply-xorshift one), for order-free sums */
function hash2(str) {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
  }
  return [a >>> 0, b >>> 0];
}

/**
 * Per material: the triangle count and two sums of triangle hashes, a triangle being its corners (world position, then
 * the other attributes) from its smallest corner on, so neither order nor the corner it starts at matter. Per physics
 * node: its world vertices, sorted
 */
function fingerprint(doc) {
  const visual = new Map();
  const physics = [];
  const model = trackModel(doc);
  const el = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    let inModel = false;
    let phys = false;
    for (let n = node; n; n = n.getParentNode()) {
      if (n === model) inModel = true;
      if (isPhysicsNode(n)) phys = true;
    }
    const world = node.getWorldMatrix();
    if (phys || !inModel) {
      const verts = [];
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute("POSITION");
        for (let i = 0; i < pos.getCount(); i++) verts.push(transformPoint(world, ...pos.getElement(i, el)).join(","));
      }
      physics.push(`${node.getName()}:${verts.sort().join(";")}`);
      continue;
    }
    for (const prim of mesh.listPrimitives()) {
      const key = prim.getMaterial()?.getName() ?? "";
      let acc = visual.get(key);
      if (!acc) visual.set(key, (acc = { n: 0, a: 0, b: 0 }));
      const pos = prim.getAttribute("POSITION");
      const others = prim.listSemantics().filter((s) => s !== "POSITION").sort().map((s) => prim.getAttribute(s));
      const corner = (i) => transformPoint(world, ...pos.getElement(i, el)).join(",") + "|" + others.map((o) => o.getElement(i, el).join(",")).join("|");
      const ix = prim.getIndices()?.getArray();
      const n = ix ? ix.length : pos.getCount();
      for (let t = 0; t < n; t += 3) {
        const c = [corner(ix ? ix[t] : t), corner(ix ? ix[t + 1] : t + 1), corner(ix ? ix[t + 2] : t + 2)];
        const r = c[0] <= c[1] && c[0] <= c[2] ? 0 : c[1] <= c[2] ? 1 : 2;
        const [ha, hb] = hash2(`${c[r]}/${c[(r + 1) % 3]}/${c[(r + 2) % 3]}`);
        acc.n++;
        acc.a = (acc.a + ha) >>> 0;
        acc.b = (acc.b + hb) >>> 0;
      }
    }
  }
  return { visual, physics: physics.sort() };
}

function sameFingerprint(a, b) {
  if (a.physics.length !== b.physics.length) return "physics node count differs";
  for (let i = 0; i < a.physics.length; i++) if (a.physics[i] !== b.physics[i]) return "a physics mesh's vertices changed";
  if (a.visual.size !== b.visual.size) return "material count differs";
  for (const [mat, x] of a.visual) {
    const y = b.visual.get(mat);
    if (!y || x.n !== y.n) return `material ${mat}: ${x.n} triangles in, ${y?.n ?? 0} out`;
    if (x.a !== y.a || x.b !== y.b) return `material ${mat}: a triangle changed`;
  }
  return null;
}

const compressed = isCompressed(inPath);
const doc = await io.read(inPath);
const before = fingerprint(doc);
const model = trackModel(doc);
if (!model) {
  console.error(`${path.basename(inPath)}: no Track_Model node`);
  process.exit(1);
}
// The next free chunk number of each name
const nextChunk = new Map();
for (const child of model.listChildren()) {
  const m = CHUNK_NAME.exec(child.getName());
  if (m) nextChunk.set(m[1], Math.max(nextChunk.get(m[1]) ?? 0, Number(m[2]) + 1));
}
let split = 0;
let pieces = 0;
for (const node of [...model.listChildren()]) {
  const m = CHUNK_NAME.exec(node.getName());
  const mesh = node.getMesh();
  if (!m || !mesh || isPhysicsNode(node) || node.listChildren().length > 0) continue;
  const prims = mesh.listPrimitives();
  if (prims.length !== 1 || !prims[0].getIndices() || prims[0].getMode() !== 4) continue;
  const prim = prims[0];
  const groups = cellGroups(prim, node.getWorldMatrix());
  if (!groups) continue;
  split++;
  pieces += groups.length;
  groups.forEach((tris, k) => {
    const sub = subPrimitive(doc, prim, tris);
    if (k === 0) {
      mesh.removePrimitive(prim);
      mesh.addPrimitive(sub);
      return;
    }
    const name = `${m[1]}_chunk${nextChunk.get(m[1])}`;
    nextChunk.set(m[1], nextChunk.get(m[1]) + 1);
    const piece = doc.createMesh(name).addPrimitive(sub).setExtras({ ...mesh.getExtras() });
    model.addChild(
      doc.createNode(name).setMesh(piece).setMatrix(node.getMatrix()).setExtras({ ...node.getExtras() })
    );
  });
  prim.dispose();
}
// Accessors the split left unused
for (const acc of doc.getRoot().listAccessors()) if (acc.listParents().length <= 1) acc.dispose();

if (compressed) {
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
} else {
  for (const ext of doc.getRoot().listExtensionsUsed()) if (ext.extensionName === "EXT_meshopt_compression") ext.dispose();
}
const glb = await io.writeBinary(doc);
const problem = sameFingerprint(before, fingerprint(await io.readBinary(glb)));
if (problem) {
  console.error(`${path.basename(inPath)}: the split changed the model (${problem}); nothing written`);
  process.exit(1);
}
writeFileSync(outPath, glb);
console.log(
  `${path.basename(inPath)}: ${split} chunks wider than ${MIN_SPAN_M} m (of ${MIN_CHUNK_TRIS}+ triangles) split into ${pieces} pieces ` +
    `of ${CELL_M} m cells (${MIN_PIECE_TRIS}+ triangles) ` +
    `(${model.listChildren().length} meshes); ${(statSync(inPath).size / 1e6).toFixed(1)} MB -> ${(glb.length / 1e6).toFixed(1)} MB, ` +
    `every triangle and physics vertex checked`
);
