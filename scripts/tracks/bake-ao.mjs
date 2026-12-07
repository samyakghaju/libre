/**
 * Baked ambient occlusion for a circuit GLB (lighting-look.ts BAKED_AO; the runtime is src/lib/render/vertex-occlusion.ts,
 * the same `_OCCLUSION` vertex attribute the ported cars carry). Three steps, the middle one in Blender:
 *
 *   node scripts/tracks/bake-ao.mjs export <circuit.glb> <work.bin>
 *   <blender> -b --factory-startup -P scripts/tracks/bake_ao.py -- <work.bin> <ao.bin> [--rays 24] [--distance 4]
 *   node scripts/tracks/bake-ao.mjs apply <circuit.glb> <ao.bin> <out.glb>
 *
 * `export` writes every drawn triangle mesh of the circuit in world space (positions, normals, indices; one block per
 * node and primitive, in a fixed order), leaving out the hidden physics meshes (Track_Collider_* / Track_Surface_*,
 * `collider` / `hidden` extras) and instanced nodes. Blender ray-casts each vertex's hemisphere against all of it.
 * `apply` writes each primitive's occlusion as `_OCCLUSION` (normalized unsigned byte, 1 = open sky) into a copy of
 * the original file: every other property, extension and texture stays as it was (meshopt compressed again when the
 * input was). A mesh drawn by several nodes takes its first node's occlusion.
 *
 * Blender 5.3 (Steam): ~/Library/Application Support/Steam/steamapps/common/Blender/Blender.app/Contents/MacOS/Blender
 * Outputs of a local bake go under ~/Documents/GitHub/_track-opt/ao/<circuit>/ (not into public/tracks: the hosted
 * file goes to R2 by the owner).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

const ATTRIBUTE = "_OCCLUSION";
const MAGIC = 0x4f41434c; // "LCAO"

const isPhysicsNode = (node) => {
  const extras = node.getExtras() ?? {};
  return /^Track_(Collider|Surface)_/.test(node.getName()) || Boolean(extras.collider || extras.hidden);
};

/** The drawn nodes with a mesh, in a fixed order (depth first through each scene), with their world matrix */
function drawnNodes(doc) {
  const out = [];
  const walk = (node, hidden) => {
    const h = hidden || isPhysicsNode(node);
    const instanced = Boolean(node.getExtension("EXT_mesh_gpu_instancing"));
    if (!h && !instanced && node.getMesh()) out.push(node);
    for (const child of node.listChildren()) walk(child, h);
  };
  for (const scene of doc.getRoot().listScenes()) for (const node of scene.listChildren()) walk(node, false);
  return out;
}

/** Triangle primitives of a mesh (mode 4) */
const triangles = (mesh) => mesh.listPrimitives().filter((p) => p.getMode() === 4 && p.getAttribute("POSITION"));

async function openIo() {
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
}

/** The blocks `export` writes and `apply` reads back, in the same order */
function blocks(doc) {
  const seen = new Set();
  const list = [];
  for (const node of drawnNodes(doc)) {
    for (const prim of triangles(node.getMesh())) {
      list.push({ node, prim, receiver: !seen.has(prim) });
      seen.add(prim);
    }
  }
  return list;
}

async function exportBake(input, output) {
  const io = await openIo();
  const doc = await io.read(input);
  const list = blocks(doc);
  const header = [];
  const chunks = [];
  let vertsTotal = 0;
  for (const { node, prim, receiver } of list) {
    const m = node.getWorldMatrix();
    // normals transform by the inverse transpose; circuits use rotation + uniform or axis scale, so the matrix's
    // upper 3x3 with a renormalize is close enough for a hemisphere
    const pos = prim.getAttribute("POSITION");
    const nrm = prim.getAttribute("NORMAL");
    const n = pos.getCount();
    const p = new Float32Array(n * 3);
    const q = new Float32Array(n * 3);
    const el = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      pos.getElement(i, el);
      const [x, y, z] = el;
      p[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
      p[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
      p[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      if (nrm) {
        nrm.getElement(i, el);
        const [a, b, c] = el;
        const nx = m[0] * a + m[4] * b + m[8] * c;
        const ny = m[1] * a + m[5] * b + m[9] * c;
        const nz = m[2] * a + m[6] * b + m[10] * c;
        const len = Math.hypot(nx, ny, nz) || 1;
        q[i * 3] = nx / len;
        q[i * 3 + 1] = ny / len;
        q[i * 3 + 2] = nz / len;
      } else q[i * 3 + 1] = 1;
    }
    const idx = prim.getIndices();
    const index = idx ? Uint32Array.from(idx.getArray()) : Uint32Array.from({ length: n }, (_, i) => i);
    header.push({ name: node.getName(), vertices: n, indices: index.length, receiver });
    chunks.push(Buffer.from(p.buffer), Buffer.from(q.buffer), Buffer.from(index.buffer));
    vertsTotal += n;
  }
  const json = Buffer.from(JSON.stringify({ blocks: header }));
  const head = Buffer.alloc(8);
  head.writeUInt32LE(MAGIC, 0);
  head.writeUInt32LE(json.length, 4);
  writeFileSync(output, Buffer.concat([head, json, ...chunks]));
  console.log(`${input}: ${header.length} blocks, ${vertsTotal} vertices (${header.filter((b) => b.receiver).length} receiving) -> ${output}`);
}

async function applyBake(input, aoFile, output) {
  const io = await openIo();
  const doc = await io.read(input);
  const list = blocks(doc);
  const buf = readFileSync(aoFile);
  if (buf.readUInt32LE(0) !== MAGIC) throw new Error(`${aoFile}: not an occlusion bake`);
  const count = buf.readUInt32LE(4);
  if (count !== list.length) throw new Error(`${aoFile}: ${count} blocks, the circuit has ${list.length} (baked from another file?)`);
  let off = 8;
  let written = 0;
  let mean = 0;
  let verts = 0;
  for (const { prim, receiver } of list) {
    const n = prim.getAttribute("POSITION").getCount();
    const ao = new Float32Array(buf.buffer.slice(buf.byteOffset + off, buf.byteOffset + off + n * 4));
    off += n * 4;
    if (!receiver) continue;
    const bytes = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const v = Math.min(1, Math.max(0, ao[i]));
      bytes[i] = Math.round(v * 255);
      mean += v;
    }
    verts += n;
    const accessor = doc.createAccessor().setType("SCALAR").setArray(bytes).setNormalized(true);
    const buffer = doc.getRoot().listBuffers()[0];
    if (buffer) accessor.setBuffer(buffer);
    prim.setAttribute(ATTRIBUTE, accessor);
    written++;
  }
  await io.write(output, doc);
  console.log(`${output}: ${ATTRIBUTE} on ${written} primitives, ${verts} vertices, mean ${(mean / Math.max(1, verts)).toFixed(3)}`);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "export" && args.length === 2) await exportBake(args[0], args[1]);
else if (cmd === "apply" && args.length === 3) await applyBake(args[0], args[1], args[2]);
else {
  console.error("usage: node scripts/tracks/bake-ao.mjs export <circuit.glb> <work.bin>\n       node scripts/tracks/bake-ao.mjs apply <circuit.glb> <ao.bin> <out.glb>");
  process.exit(1);
}
