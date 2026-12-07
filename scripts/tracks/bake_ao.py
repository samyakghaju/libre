"""Bakes per-vertex ambient occlusion for a circuit in Blender (the middle step of scripts/tracks/bake-ao.mjs).

    <blender> -b --factory-startup -P scripts/tracks/bake_ao.py -- <work.bin> <ao.bin> [--rays 16] [--distance 4]

Reads the world-space triangles `bake-ao.mjs export` wrote, builds one Blender mesh of all of them and its BVH, and
casts `--rays` cosine-weighted rays (from 6 cm off the surface, hits nearer than 4 cm ignored) over each receiving vertex's hemisphere (a fixed set turned by a per-vertex angle,
so neighbours don't band). A hit at distance d occludes by 1 - (d / distance)^2, so near walls and the car-sized
gaps under barriers darken most and nothing past `--distance` metres counts. Writes one float per vertex, every block
in order (1 = open sky), for `bake-ao.mjs apply`.
"""
import math
import struct
import sys
import time
import json

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

MAGIC = 0x4F41434C


def args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if len(argv) < 2:
        raise SystemExit("usage: blender -b --factory-startup -P bake_ao.py -- <work.bin> <ao.bin> [--rays N] [--distance M]")
    opts = {"rays": 16, "distance": 4.0}
    i = 2
    while i < len(argv):
        if argv[i] == "--rays":
            opts["rays"] = int(argv[i + 1])
        elif argv[i] == "--distance":
            opts["distance"] = float(argv[i + 1])
        i += 2
    return argv[0], argv[1], opts


def read_work(path):
    data = open(path, "rb").read()
    magic, jlen = struct.unpack_from("<II", data, 0)
    if magic != MAGIC:
        raise SystemExit(f"{path}: not a bake work file")
    header = json.loads(data[8 : 8 + jlen])
    off = 8 + jlen
    blocks = []
    for b in header["blocks"]:
        n, m = b["vertices"], b["indices"]
        p = np.frombuffer(data, np.float32, n * 3, off).reshape(n, 3)
        off += n * 12
        q = np.frombuffer(data, np.float32, n * 3, off).reshape(n, 3)
        off += n * 12
        idx = np.frombuffer(data, np.uint32, m, off)
        off += m * 4
        blocks.append((b, p, q, idx))
    return blocks


def build_bvh(blocks):
    verts = np.concatenate([p for _, p, _, _ in blocks]).astype(np.float32)
    tris = []
    base = 0
    for _, p, _, idx in blocks:
        tris.append(idx.astype(np.int64) + base)
        base += len(p)
    tris = np.concatenate(tris).astype(np.int32)
    tris = tris[: len(tris) - len(tris) % 3]
    mesh = bpy.data.meshes.new("bake_ao")
    mesh.vertices.add(len(verts))
    mesh.vertices.foreach_set("co", verts.ravel())
    mesh.loops.add(len(tris))
    mesh.loops.foreach_set("vertex_index", tris)
    nt = len(tris) // 3
    mesh.polygons.add(nt)
    mesh.polygons.foreach_set("loop_start", np.arange(0, len(tris), 3, dtype=np.int32))
    mesh.update(calc_edges=False)
    obj = bpy.data.objects.new("bake_ao", mesh)
    bpy.context.scene.collection.objects.link(obj)
    deps = bpy.context.evaluated_depsgraph_get()
    print(f"[bake_ao] BVH over {len(verts)} vertices, {nt} triangles", flush=True)
    return BVHTree.FromObject(obj, deps)


def hemisphere(k):
    """`k` cosine-weighted directions round +Z (a Fibonacci spiral over the disc, lifted onto the hemisphere)"""
    out = []
    golden = math.pi * (3 - math.sqrt(5))
    for i in range(k):
        r = math.sqrt((i + 0.5) / k)
        a = i * golden
        x, y = r * math.cos(a), r * math.sin(a)
        out.append((x, y, math.sqrt(max(0.0, 1 - x * x - y * y))))
    return np.array(out, np.float32)


def bake(blocks, bvh, rays, distance):
    dirs0 = hemisphere(rays)
    results = []
    rng = np.random.default_rng(7)
    t0 = time.time()
    done = 0
    total = sum(len(p) for b, p, _, _ in blocks if b["receiver"])
    for b, p, q, _ in blocks:
        n = len(p)
        ao = np.ones(n, np.float32)
        if b["receiver"] and n:
            nrm = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-6)
            # a tangent frame per vertex, turned by a random angle about the normal
            up = np.where(np.abs(nrm[:, 1:2]) < 0.9, np.array([[0, 1, 0]], np.float32), np.array([[1, 0, 0]], np.float32))
            t = np.cross(up, nrm)
            t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-6)
            s = np.cross(nrm, t)
            ang = rng.random(n).astype(np.float32) * 2 * math.pi
            c, si = np.cos(ang)[:, None], np.sin(ang)[:, None]
            t, s = t * c + s * si, s * c - t * si
            # past the quantization step of the hosted positions (16-bit over the circuit: ~2-3 cm), so a vertex
            # doesn't hit its own or a coplanar neighbour's triangle
            origin = p + nrm * 0.06
            for i in range(n):
                o = origin[i]
                occ = 0.0
                ti, sii, ni = t[i], s[i], nrm[i]
                for d in dirs0:
                    v = ti * d[0] + sii * d[1] + ni * d[2]
                    hit = bvh.ray_cast(o, v, distance)
                    if hit[0] is not None and hit[3] > 0.04:
                        f = hit[3] / distance
                        occ += 1 - f * f
                ao[i] = 1 - occ / rays
            done += n
            el = time.time() - t0
            print(f"[bake_ao] {done}/{total} vertices, {el:.0f} s", flush=True)
        results.append(ao)
    return results


def main():
    work, out, opts = args()
    blocks = read_work(work)
    bvh = build_bvh(blocks)
    res = bake(blocks, bvh, opts["rays"], opts["distance"])
    with open(out, "wb") as f:
        f.write(struct.pack("<II", MAGIC, len(res)))
        for ao in res:
            f.write(ao.astype(np.float32).tobytes())
    allv = np.concatenate([a for (b, _, _, _), a in zip(blocks, res) if b["receiver"]]) if res else np.ones(1)
    print(f"[bake_ao] wrote {out}: mean occlusion {allv.mean():.3f}, darkest 1% {np.percentile(allv, 1):.3f}", flush=True)


main()
