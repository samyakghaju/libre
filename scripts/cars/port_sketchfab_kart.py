"""Put GRIP420's Sketchfab "Go Kart" on LibreCorsa's ported-car rig (the KA100 kart's body).

usage: uv run --no-project --python 3.12 --with numpy --with pillow python -I scripts/cars/port_sketchfab_kart.py \
           <go-kart.glb> public/cars/ka100/model/ka100.glb [<f1-2007-honda.glb>]

With a ported F1 2007 GLB (scripts/cars/port_ac_car.py), that mod's driver is sat in the kart as a figure of its own
(scripts/cars/kart_driver.py); the kart's model is the same with or without it.

Source: "Go Kart" by GRIP420 (https://sketchfab.com/GRIP420),
https://sketchfab.com/3d-models/go-kart-db54b705c0e546229fb43c55d7e7ad3f, licensed under Creative Commons
Attribution-NonCommercial-NoDerivatives 4.0 (https://creativecommons.org/licenses/by-nc-nd/4.0/).

NoDerivatives allows technical changes made to use the work in another format (CC BY-NC-ND 4.0 §2(a)(4)), and this
port makes only those: the model is moved into the rig's axes (metres, +X left, +Y up, +Z forward, the four tyres on
y = 0), and its meshes are regrouped into the nodes the rig turns (each wheel's tyre and rim, the steering wheel).
Every vertex, UV, material and texture is the author's, unchanged; nothing is added, removed, recoloured or rescaled.

Output node layout (read by src/lib/ported-car-model.ts):
    CAR (extras: wheelCentres, tyreRadius, tyreHalfWidth, wheelbaseM, trackWidthM, steer, cameras, source)
      BODY            frame, seat, bodywork, axle, pedals, engine
      STEER           steering-wheel pivot (local +Z down the column into the floor pan)
      WHEEL_xx        hub pivot at the tread centre; children WHEEL_xx_RIM and WHEEL_xx_TYRE (one primitive each)
      DRIVER          the F1 2007 driver, posed in the seat, with its steering clip (optional; render/ported-driver.ts)
"""
import json
import os
import sys

import numpy as np

# The GT3 porter's GLB reader and writer, from this folder (named here rather than taken from the working directory)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from port_sketchfab_gt3 import GlbWriter, SourceGlb, make_steer_frame, subset_prim  # noqa: E402
from kart_driver import add_kart_driver  # noqa: E402

CORNERS = ('RF', 'LF', 'RR', 'LR')
WHEEL_MAT = 1
# The wheels' texture keeps the rims in one block of its atlas, the tyres beside and below it
RIM_UV_BOX = ((0.08, 0.24), (0.27, 0.43))


def components(pos, tris):
    """Connected parts of a mesh (vertices at one position are one, across UV seams): a label per triangle"""
    _, weld = np.unique(np.round(pos, 5), axis=0, return_inverse=True)
    weld = weld.ravel()
    parent = np.arange(weld.max() + 1)

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for t in weld[tris]:
        r0, r1, r2 = find(t[0]), find(t[1]), find(t[2])
        parent[r1] = r0
        parent[find(r2)] = r0
    roots = np.array([find(v) for v in range(len(parent))])
    return roots[weld[tris[:, 0]]]


def read_mesh(src, mesh_idx, M):
    """A mesh's one primitive, positions and normals through M (4x4), triangles wound for M's handedness"""
    prim = src.j['meshes'][mesh_idx]['primitives'][0]
    assert prim.get('mode', 4) == 4
    pos = src.accessor(prim['attributes']['POSITION']).astype(np.float64)
    nrm = src.accessor(prim['attributes']['NORMAL']).astype(np.float64)
    uv0 = src.accessor(prim['attributes']['TEXCOORD_0']).astype(np.float32)
    tris = src.accessor(prim['indices']).ravel().reshape(-1, 3).astype(np.uint32)
    R, t = M[:3, :3], M[:3, 3]
    pos = pos @ R.T + t
    nrm = nrm @ np.linalg.inv(R)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
    if np.linalg.det(R) < 0:
        tris = tris[:, ::-1].copy()
    return pos, nrm, uv0, tris, prim['material']


def side(x):
    # +X is the car's left
    return 'L' if x > 0 else 'R'


# The driver's seat in the kart (m, model space): hip joints 0.09 m over the seat pan (its top 0.14 m up, its back at
# z -0.41), heels on the floor pan short of the pedals (z 0.59-0.68), toes up onto them. The helmet's two paints as
# single colours (white and the kart's blue)
KART_SEAT = {
    'hips': np.array([0.0, 0.235, -0.27]),
    'heel': np.array([0.0, 0.12, 0.45]),
    'foot_elev': 25.0,
    'helmet': {'driver_helmet_paint': (0.92, 0.92, 0.92), 'driver_helmet_paint2': (0.06, 0.17, 0.42)},
}


def port(src_path, dst_path, driver_path=None):
    src = SourceGlb(src_path)
    nodes = src.j['nodes']
    # Sketchfab's root node turns the OBJ's axes (y, z flipped), in centimetres
    root = np.array(nodes[0]['matrix'], dtype=np.float64).reshape(4, 4).T
    to_m = np.diag([0.01, 0.01, 0.01, 1.0])
    mesh_nodes = [n for n in nodes if 'mesh' in n]
    assert all('matrix' not in n and 'translation' not in n and 'rotation' not in n for n in nodes[1:]), 'unexpected node transform'
    M = to_m @ root

    meshes = [read_mesh(src, n['mesh'], M) for n in mesh_nodes]

    # Each wheel: the tyre (and on the fronts, the rim with it) is one part of the wheel material's meshes
    tyre_parts = {c: [] for c in CORNERS}
    rim_parts = {c: [] for c in CORNERS}
    body_meshes = []
    for pos, nrm, uv0, tris, mat in meshes:
        if mat != WHEEL_MAT:
            body_meshes.append((pos, nrm, uv0, tris, mat))
            continue
        label = components(pos, tris)
        for lab in np.unique(label):
            mask = label == lab
            v = pos[tris[mask].ravel()]
            ctr = 0.5 * (v.min(0) + v.max(0))
            corner = side(ctr[0]) + ('F' if ctr[2] > 0 else 'R')
            uvc = uv0[tris[mask]].mean(1)
            (u0, v0), (u1, v1) = RIM_UV_BOX
            rim = (uvc[:, 0] > u0) & (uvc[:, 0] < u1) & (uvc[:, 1] > v0) & (uvc[:, 1] < v1)
            if rim.any():
                rim_parts[corner].append(subset_prim(pos, nrm, uv0, None, tris, mask & _expand(mask, rim)))
            if (~rim).any():
                tyre_parts[corner].append(subset_prim(pos, nrm, uv0, None, tris, mask & _expand(mask, ~rim)))

    # The tyres' centres and sizes; then the whole kart pitched and lifted so all four tyres stand on y = 0 (the
    # export has the rears 15 mm below the fronts' ground)
    geo = {}
    for c in CORNERS:
        assert len(tyre_parts[c]) == 1 and rim_parts[c], f'{c}: {len(tyre_parts[c])} tyres, {len(rim_parts[c])} rims'
        tp = tyre_parts[c][0][0]
        ctr = 0.5 * (tp.min(0) + tp.max(0))
        r = float(np.hypot(tp[:, 1] - ctr[1], tp[:, 2] - ctr[2]).max())
        geo[c] = (ctr, r)
    f_ground = np.mean([geo[c][0][1] - geo[c][1] for c in ('LF', 'RF')])
    r_ground = np.mean([geo[c][0][1] - geo[c][1] for c in ('LR', 'RR')])
    f_z = np.mean([geo[c][0][2] for c in ('LF', 'RF')])
    r_z = np.mean([geo[c][0][2] for c in ('LR', 'RR')])
    pitch = np.arctan2(f_ground - r_ground, f_z - r_z)
    # Rotation about X by the pitch takes the front ground point down onto the rear's line
    cp, sp = np.cos(pitch), np.sin(pitch)
    level = np.eye(4)
    level[1, 1], level[1, 2], level[2, 1], level[2, 2] = cp, -sp, sp, cp
    lift = np.eye(4)
    p_rear = level @ np.array([0, r_ground, r_z, 1.0])
    lift[1, 3] = -p_rear[1]
    L = lift @ level

    def apply(part):
        p, n, u, u1, t = part
        p = p @ L[:3, :3].T + L[:3, 3]
        n = n @ L[:3, :3].T
        return p, n, u, u1, t

    body_meshes = [(*apply((p, n, u, None, t))[:3], t, m) for p, n, u, t, m in body_meshes]
    tyre_parts = {c: [apply(p) for p in v] for c, v in tyre_parts.items()}
    rim_parts = {c: [apply(p) for p in v] for c, v in rim_parts.items()}

    # The steering wheel: the body material's one mesh that is a single ring-sized part above the seat front
    steer_idx = None
    for i, (p, _, _, t, _) in enumerate(body_meshes):
        lab = components(p, t)
        size = p.max(0) - p.min(0)
        if len(np.unique(lab)) == 1 and 0.25 < size[0] < 0.35 and p[:, 1].min() > 0.2:
            assert steer_idx is None, 'two steering wheel candidates'
            steer_idx = i
    assert steer_idx is not None, 'no steering wheel found'
    sp_pos = body_meshes[steer_idx][0]
    steer_pivot = 0.5 * (sp_pos.min(0) + sp_pos.max(0))
    steer_pivot[0] = 0.0
    # The column: the thin rod from under the wheel's hub down to the floor pan's front
    column = None
    for p, _, _, t, _ in body_meshes:
        lab = components(p, t)
        for l in np.unique(lab):
            v = p[t[lab == l].ravel()]
            mn, mx = v.min(0), v.max(0)
            if mx[0] - mn[0] < 0.03 and abs(mn[0] + mx[0]) < 0.01 and mx[1] - mn[1] > 0.2 and mx[2] - mn[2] > 0.2:
                assert column is None, 'two steering column candidates'
                top = v[np.argmax(v[:, 1])]
                bottom = v[np.argmin(v[:, 1])]
                column = bottom - top
    assert column is not None, 'no steering column found'
    column_axis = column / np.linalg.norm(column)
    M_steer = make_steer_frame(steer_pivot, column_axis)
    M_steer_inv = np.linalg.inv(M_steer)

    writer = GlbWriter(use_quantization=False)
    writer.j['asset']['generator'] = 'scripts/cars/port_sketchfab_kart.py'
    # Materials, textures and images as the author made them (the images' bytes copied, not re-encoded)
    writer.j['samplers'] = json.loads(json.dumps(src.j['samplers']))
    for img in src.j['images']:
        bv = writer.add_view(src.view_bytes(img['bufferView']))
        writer.j['images'].append({'bufferView': bv, 'mimeType': img['mimeType']})
    writer.j['textures'] = json.loads(json.dumps(src.j['textures']))
    writer.j['materials'] = json.loads(json.dumps(src.j['materials']))

    body_kids = []
    steer_kids = []
    for i, (p, n, u, t, m) in enumerate(body_meshes):
        if i == steer_idx:
            pl = p @ M_steer_inv[:3, :3].T + M_steer_inv[:3, 3]
            nl = n @ M_steer_inv[:3, :3].T
            steer_kids.append(writer.add_mesh_node('STEER_WHEEL', [writer.add_primitive(pl, nl, u, t, m)]))
        else:
            body_kids.append(writer.add_mesh_node(f'BODY_{i}', [writer.add_primitive(p, n, u, t, m)]))

    def merge(parts):
        out_p, out_n, out_u, out_t, off = [], [], [], [], 0
        for p, n, u, _, t in parts:
            out_p.append(p)
            out_n.append(n)
            out_u.append(u)
            out_t.append(t + off)
            off += len(p)
        return np.vstack(out_p), np.vstack(out_n), np.vstack(out_u), np.vstack(out_t)

    wheel_nodes = []
    wheel_centres, tyre_radius, tyre_half_width = {}, {}, {}
    for c in CORNERS:
        tp, tn, tu, tt = merge(tyre_parts[c])
        rp, rn, ru, rt = merge(rim_parts[c])
        centre = 0.5 * (tp.min(0) + tp.max(0))
        wheel_centres[f'WHEEL_{c}'] = [round(float(v), 5) for v in centre]
        tyre_radius[c] = round(float(np.hypot(tp[:, 1] - centre[1], tp[:, 2] - centre[2]).max()), 5)
        tyre_half_width[c] = round(float(0.5 * (tp[:, 0].max() - tp[:, 0].min())), 5)
        rim = writer.add_mesh_node(f'WHEEL_{c}_RIM', [writer.add_primitive(rp - centre, rn, ru, rt, WHEEL_MAT)])
        tyre = writer.add_mesh_node(f'WHEEL_{c}_TYRE', [writer.add_primitive(tp - centre, tn, tu, tt, WHEEL_MAT)])
        wheel_nodes.append(writer.add_node(f'WHEEL_{c}', children=[rim, tyre], translation=centre))

    lf, rf = wheel_centres['WHEEL_LF'], wheel_centres['WHEEL_RF']
    lr, rr = wheel_centres['WHEEL_LR'], wheel_centres['WHEEL_RR']
    sx, sy, sz = (float(v) for v in steer_pivot)
    # A sitting driver's eyes about 0.43 m over the steering wheel and 0.37 m behind it; chase views close in for a
    # 1.8 m kart
    cameras = {
        'cockpit': {'pos': [0.0, round(sy + 0.43, 3), round(sz - 0.37, 3)], 'pitchDeg': -9, 'fov': 64},
        # High over the driver's helmet (its top about 1.07 m up), looking down the track past it
        'tcam': {'pos': [0.0, round(sy + 1.03, 3), round(sz - 1.0, 3)], 'pitchDeg': -14, 'fov': 62},
        'dash': {'pos': [0.0, round(sy + 0.12, 3), round(sz + 0.12, 3)], 'pitchDeg': -4, 'fov': 62},
        'bumper': {'pos': [0.0, 0.22, round(lf[2] + 0.42, 3)], 'pitchDeg': -2, 'fov': 64},
        'nearChase': {'pos': [0.0, 1.15, round(lr[2] - 2.6, 3)], 'pitchDeg': -11, 'fov': 60},
        'farChase': {'pos': [0.0, 1.5, round(lr[2] - 4.0, 3)], 'pitchDeg': -11, 'fov': 60},
    }
    source = {
        **src.j.get('asset', {}).get('extras', {}),
        'converted': 'scripts/cars/port_sketchfab_kart.py: moved into the rig axes and regrouped into wheel and steering nodes; geometry, materials and textures unchanged',
    }
    extras = {
        'wheelCentres': wheel_centres,
        'tyreRadius': tyre_radius,
        'tyreHalfWidth': tyre_half_width,
        'wheelbaseM': round(float(lf[2] - lr[2]), 5),
        'trackWidthM': {'front': round(float(lf[0] - rf[0]), 5), 'rear': round(float(lr[0] - rr[0]), 5)},
        'steer': {'pivot': [round(float(v), 5) for v in steer_pivot], 'columnAxis': [round(float(v), 5) for v in column_axis]},
        'cameras': cameras,
        'source': source,
    }
    body = writer.add_node('BODY', children=body_kids)
    steer = writer.add_node('STEER', children=steer_kids, matrix=M_steer)
    kids = [body, steer, *wheel_nodes]
    if driver_path:
        seat = {**KART_SEAT, 'steer_pivot': np.array(steer_pivot), 'column_axis': np.array(column_axis)}
        driver, posed = add_kart_driver(writer, driver_path, seat)
        kids.append(driver)
        # The cockpit view from the driver's eyes, as the F1 car had it from the same head
        eye = posed['eye']
        # Looking well down: the wheel is 0.5 m under a kart driver's eyes, and the nose and wheel top only come into
        # view past 20 degrees down
        cameras['cockpit'] = {'pos': [0.0, round(float(eye[1]), 3), round(float(eye[2]), 3)], 'pitchDeg': -22, 'fov': 72}
        # Beside the helmet over the right shoulder (the rig's own, behind the eye, is inside the upright head)
        cameras['shoulder'] = {'pos': [-0.22, round(float(eye[1]) + 0.07, 3), round(float(eye[2]) - 0.15, 3)], 'pitchDeg': -8, 'fov': 66}
        source['driver'] = 'F1 2007 by Cimmerian Iter (https://www.gtplanet.net/forum/members/kakauiyt.314068/), used with permission'
    car = writer.add_node('CAR', children=kids, extras=extras)
    writer.j['scenes'][0]['nodes'] = [car]
    writer.j['asset']['extras'] = source
    writer.save(dst_path)
    return extras, np.degrees(pitch), len(body_kids)


def _expand(mask, sub):
    """`sub` (one value per triangle of `mask`) spread back over every triangle"""
    out = np.zeros_like(mask)
    out[np.flatnonzero(mask)] = sub
    return out


if __name__ == '__main__':
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    extras, pitch_deg, n_body = port(*sys.argv[1:])
    print(f'wrote {sys.argv[2]} ({os.path.getsize(sys.argv[2]) / 1e6:.2f} MB), levelled {pitch_deg:+.2f} deg, {n_body} body meshes')
    print(json.dumps({k: extras[k] for k in ('wheelCentres', 'tyreRadius', 'tyreHalfWidth', 'wheelbaseM', 'trackWidthM', 'steer')}, indent=1))
