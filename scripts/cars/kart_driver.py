"""The F1 2007 mod's driver, sat up in a kart, for scripts/cars/port_sketchfab_kart.py.

The figure is Cimmerian Iter's (the F1 2007 mod, used with the author's permission), taken from a ported F1 2007 GLB
(scripts/cars/port_ac_car.py and ac_driver.py wrote its `DRIVER` node: the skeleton, the skinned suit and gloves, the
helmet, face and neck brace on its bones, the low-detail figure and the steering and shift clips). An F1 car lays its
driver back about 50 degrees with the wheel in front of the chest; a kart sits them upright over a wheel that leans
about 50 degrees forward. So the pose is turned at the joints, each about the car's lateral axis:

  - the pelvis and lower spine bring the hips onto the seat and the shoulders over them;
  - the shoulders turn the arms, steering clip and all, so the hands' circle lies on the kart's rim: the upper body's
    turn plus the arms' equals the kart column's lean, and the shoulders sit where the F1 arms reach the kart's hub;
  - the neck turns back by the upper body's turn, so the head looks ahead as it did;
  - each leg reaches its heel to the floor pan short of the pedals (two-bone IK), the foot tipped up onto them.

The low-detail figure (rigid, at rest) is baked into the same pose with the skin weights of the nearest full-detail
vertex. The helmet is repainted one colour (its black lining and trim kept), since every F1 2007 helmet is a real
driver's design. The suit and gloves are the Honda team's plain ones.
"""
import io
import json
import math

import numpy as np
from PIL import Image, ImageFilter

from port_sketchfab_gt3 import SourceGlb

# The joints the pose turns (everything else keeps the mod's)
CENTER, HIPS, CEST, NEK = 'DRV_RIG_Center', 'DRV_RIG_Hips', 'DRV_RIG_Cest', 'DRV_RIG_Nek'
ARMS = ('DRV_RIG_Arm_L', 'DRV_RIG_Arm_R')
LEGS = (('DRV_RIG_Leg_L', 'DRV_RIG_Shin_L', 'DRV_RIG_Hill_L', 'DRV_RIG_Foot_L'),
        ('DRV_RIG_Leg_R', 'DRV_RIG_Shin_R', 'DRV_RIG_Hill_R', 'DRV_RIG_Foot_R'))
HELMET_MATERIALS = ('driver_helmet_paint', 'driver_helmet_paint2')


# ---------------------------------------------------------------------------------------------------------------------
# Rotations
# ---------------------------------------------------------------------------------------------------------------------


def q2m(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def m2q(m):
    tr = m[0, 0] + m[1, 1] + m[2, 2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2
        q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, 0.25 * s]
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = math.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2
        q = [0.25 * s, (m[0, 1] + m[1, 0]) / s, (m[0, 2] + m[2, 0]) / s, (m[2, 1] - m[1, 2]) / s]
    elif m[1, 1] > m[2, 2]:
        s = math.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2
        q = [(m[0, 1] + m[1, 0]) / s, 0.25 * s, (m[1, 2] + m[2, 1]) / s, (m[0, 2] - m[2, 0]) / s]
    else:
        s = math.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2
        q = [(m[0, 2] + m[2, 0]) / s, (m[1, 2] + m[2, 1]) / s, 0.25 * s, (m[1, 0] - m[0, 1]) / s]
    q = np.array(q)
    return q / np.linalg.norm(q)


def rx(deg):
    """Rotation about the car's lateral axis (+X, the left): + tips the forward (+Z) end down"""
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def elevation(v):
    """A direction's angle above the ground (deg) seen from the side: rx(a) lowers it by a"""
    return math.degrees(math.atan2(v[1], v[2]))


def wrap(deg):
    """An angle difference in (-180, 180]"""
    return -((-deg + 180.0) % 360.0 - 180.0)


# ---------------------------------------------------------------------------------------------------------------------
# The figure
# ---------------------------------------------------------------------------------------------------------------------


class Figure:
    """The DRIVER subtree's local transforms, with world (car-frame) transforms worked out from them"""

    def __init__(self, src):
        self.src = src
        N = src.j['nodes']
        self.N = N
        self.by_name = {}
        for i, n in enumerate(N):
            self.by_name.setdefault(n.get('name'), i)
        self.root = self.by_name['DRIVER']
        self.parent = {}
        for i, n in enumerate(N):
            for c in n.get('children', []):
                self.parent[c] = i
        assert self.parent.get(self.root) == self.by_name['CAR'] and not any(k in N[self.by_name['CAR']] for k in ('matrix', 'translation', 'rotation', 'scale'))
        self.order = []

        def walk(i):
            self.order.append(i)
            for c in N[i].get('children', []):
                walk(c)

        walk(self.root)
        self.R = {}
        self.t = {}
        for i in self.order:
            n = N[i]
            assert 'matrix' not in n and np.allclose(n.get('scale', [1, 1, 1]), 1), n.get('name')
            self.R[i] = q2m(n.get('rotation', [0, 0, 0, 1]))
            self.t[i] = np.array(n.get('translation', [0, 0, 0]), dtype=np.float64)
        self.R0 = {i: r.copy() for i, r in self.R.items()}

    def id(self, name):
        return self.by_name[name]

    def worlds(self, R=None, t=None):
        R = R or self.R
        t = t or self.t
        WR, Wt = {}, {}
        for i in self.order:
            p = self.parent.get(i)
            if i == self.root:
                WR[i], Wt[i] = R[i], t[i]
            else:
                WR[i] = WR[p] @ R[i]
                Wt[i] = WR[p] @ t[i] + Wt[p]
        return WR, Wt

    def turn(self, name, deg, base=None):
        """Turns a joint (and all below it) about the car's lateral axis, from the mod's pose (`base`: the old world
        rotations its parent frame is read in)"""
        i = self.id(name)
        WR0 = base or self.worlds(self.R0)[0]
        P = WR0[self.parent[i]]
        self.R[i] = P.T @ rx(deg) @ P @ self.R[i]


def mid(Wt, fig, a, b):
    return 0.5 * (Wt[fig.id(a)] + Wt[fig.id(b)])


def pose(fig, kart, quiet=False):
    """Turns the figure's joints for the kart (see the module doc); returns the DRIVER translation, the arms' turn and
    the leg/neck turns, for the clips and the report"""
    N = fig.N
    car_extras = N[fig.id('CAR')]['extras']
    f1_pivot = np.array(car_extras['steer']['pivot'])
    f1_axis = np.array(car_extras['steer']['columnAxis'])
    WR0, Wt0 = fig.worlds(fig.R0)
    S0 = mid(Wt0, fig, 'DRV_RIG_Arm_L', 'DRV_RIG_Arm_R')
    # The arms' (and the whole upper body's) total turn: the F1 column's lean onto the kart's
    alpha = elevation(f1_axis) - elevation(kart['column_axis'])
    # Where the shoulders go for the F1 arms to hold the kart's hub
    S_target = kart['steer_pivot'] - rx(alpha) @ (f1_pivot - S0)
    H_target = kart['hips']

    def shoulders_from_hips(dc, dh):
        fig.R = {i: r.copy() for i, r in fig.R0.items()}
        fig.turn(CENTER, dc, WR0)
        fig.turn(HIPS, dh, WR0)
        _, Wt = fig.worlds()
        return (mid(Wt, fig, ARMS[0], ARMS[1]) - mid(Wt, fig, 'DRV_RIG_Leg_L', 'DRV_RIG_Leg_R'))[1:]

    # The pelvis and lower spine (two turns) put the shoulders over the hips where the arms need them (Newton)
    want = (S_target - H_target)[1:]
    x = np.array([kart.get('pelvis_guess', 40.0), kart.get('spine_guess', 10.0)])
    for _ in range(40):
        f = shoulders_from_hips(*x) - want
        if np.linalg.norm(f) < 1e-6:
            break
        J = np.zeros((2, 2))
        for k in range(2):
            dx = np.zeros(2)
            dx[k] = 1e-3
            J[:, k] = (shoulders_from_hips(*(x + dx)) - shoulders_from_hips(*x)) / 1e-3
        x = x - np.linalg.solve(J, f)
    reach_err = np.linalg.norm(shoulders_from_hips(*x) - want)
    dc, dh = x
    fig.R = {i: r.copy() for i, r in fig.R0.items()}
    fig.turn(CENTER, dc, WR0)
    fig.turn(HIPS, dh, WR0)
    upper = dc + dh
    arm = alpha - upper
    for a in ARMS:
        fig.turn(a, arm, WR0)
    # The head looks ahead as it did
    neck = -upper + kart.get('head_pitch', 0.0)
    fig.turn(NEK, neck, WR0)

    # The figure moved onto the seat (the legs' turns below don't move the hips)
    WR, Wt = fig.worlds()
    shift = H_target - mid(Wt, fig, 'DRV_RIG_Leg_L', 'DRV_RIG_Leg_R')
    shift[0] = 0.0
    fig.t[fig.root] = fig.t[fig.root] + shift

    # Legs: heel to the floor short of the pedals, knee up; foot tipped onto the pedal
    WR, Wt = fig.worlds()
    leg_turns = []
    for leg, shin, hill, foot in LEGS:
        hip, knee, heel = Wt[fig.id(leg)], Wt[fig.id(shin)], Wt[fig.id(hill)]
        a = np.linalg.norm((knee - hip)[1:])
        b = np.linalg.norm((heel - knee)[1:])
        target = np.array([heel[0], kart['heel'][1], kart['heel'][2]])
        d = min(np.linalg.norm((target - hip)[1:]), 0.999 * (a + b))
        bend = math.degrees(math.acos((a * a + d * d - b * b) / (2 * a * d)))
        thigh_elev = elevation(target - hip) + bend
        d_leg = wrap(elevation(knee - hip) - thigh_elev)
        knee_new = hip + np.array([0, a * math.sin(math.radians(thigh_elev)), a * math.cos(math.radians(thigh_elev))])
        shin_elev = elevation(target - knee_new)
        d_shin = wrap(elevation(heel - knee) - d_leg - shin_elev)
        WRb = fig.worlds()[0]
        fig.turn(leg, d_leg, WRb)
        WRb = fig.worlds()[0]
        fig.turn(shin, d_shin, WRb)
        WR, Wt = fig.worlds()
        d_foot = wrap(elevation(Wt[fig.id(foot)] - Wt[fig.id(hill)]) - kart['foot_elev'])
        fig.turn(hill, d_foot, WR)
        leg_turns.append((round(d_leg, 1), round(d_shin, 1), round(d_foot, 1)))

    WR, Wt = fig.worlds()
    circle_centre = mid(Wt, fig, *ARMS) + rx(alpha) @ (f1_pivot - S0)
    # The eyes: inside the helmet, a little under its middle and towards its visor
    shell = []

    def helmet(i):
        n = N[i]
        if 'mesh' in n:
            for prim in fig.src.j['meshes'][n['mesh']]['primitives']:
                shell.append(fig.src.accessor(prim['attributes']['POSITION']).astype(np.float64) @ WR[i].T + Wt[i])
        for c in n.get('children', []):
            helmet(c)

    helmet(fig.id('DRV_HELMET'))
    shell = np.concatenate(shell)
    lo, hi = shell.min(0), shell.max(0)
    eye = np.array([0.0, 0.5 * (lo[1] + hi[1]) - 0.015, 0.5 * (lo[2] + hi[2]) + 0.06])
    report = {
        'alphaDeg': round(alpha, 2), 'pelvisDeg': round(dc, 2), 'spineDeg': round(dh, 2), 'armsDeg': round(arm, 2),
        'neckDeg': round(neck, 2), 'legs': leg_turns, 'shoulderReachErrM': float(reach_err),
        'handCircleCentre': circle_centre.round(4).tolist(), 'kartPivot': np.round(kart['steer_pivot'], 4).tolist(),
        'eye': eye.round(3).tolist(), 'helmet': [lo.round(3).tolist(), hi.round(3).tolist()],
        'hips': mid(Wt, fig, 'DRV_RIG_Leg_L', 'DRV_RIG_Leg_R').round(3).tolist(),
        'shoulders': mid(Wt, fig, *ARMS).round(3).tolist(),
        'heels': [Wt[fig.id(l[2])].round(3).tolist() for l in LEGS],
    }
    if not quiet:
        print(json.dumps(report))
    return {'alpha': alpha, 'arm': arm, 'eye': eye, 'report': report, 'WR0': WR0, 'Wt0': Wt0}


# ---------------------------------------------------------------------------------------------------------------------
# Writing it into the kart's GLB
# ---------------------------------------------------------------------------------------------------------------------


def copy_accessor(src, writer, idx, target=None, data=None, bounds=False):
    # An unchanged accessor is written once (the clips share their time keys)
    cache = writer.__dict__.setdefault('_copied', {})
    key = (id(src), idx, target, bounds)
    if data is None and key in cache:
        return cache[key]
    acc = src.j['accessors'][idx]
    assert 'sparse' not in acc
    arr = src.accessor(idx) if data is None else data
    arr = np.ascontiguousarray(arr, dtype=src.COMP_DTYPE[acc['componentType']])
    if arr.ndim == 1:
        arr = arr.reshape(-1, 1)
    out = writer.add_accessor(arr, acc['type'], acc['componentType'], target=target, normalized=acc.get('normalized', False), with_bounds=bounds)
    if data is None:
        cache[key] = out
    return out


def flat_helmet(raw, colour):
    """The helmet paint as one colour, its black lining and trim kept: the black areas wider than lettering (a mask
    opened by 1.5 % of the texture), so black sponsor text goes with the rest"""
    im = Image.open(io.BytesIO(raw)).convert('RGB')
    a = np.asarray(im).astype(np.float32) / 255
    lum = a @ np.array([0.2126, 0.7152, 0.0722])
    size = max(3, int(round(0.015 * max(im.size))) | 1)
    mask = Image.fromarray(((lum < 0.09) * 255).astype(np.uint8))
    mask = mask.filter(ImageFilter.MinFilter(size)).filter(ImageFilter.MaxFilter(size))
    keep = (np.asarray(mask) > 127)[..., None]
    out = np.where(keep, a, np.array(colour, dtype=np.float32))
    buf = io.BytesIO()
    Image.fromarray((out * 255).round().astype(np.uint8)).save(buf, format='JPEG', quality=90)
    return buf.getvalue()


def skin_rest_positions(src, prim, WR, Wt, joints, fig):
    """A skinned primitive's vertices in the car frame at the figure's given pose"""
    P = src.accessor(prim['attributes']['POSITION']).astype(np.float64)
    J = src.accessor(prim['attributes']['JOINTS_0']).astype(np.int64)
    Wt_ = src.accessor(prim['attributes']['WEIGHTS_0']).astype(np.float64)
    ibm = src.accessor(src.j['skins'][0]['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
    mats = []
    for k, node in enumerate(joints):
        M = np.eye(4)
        M[:3, :3], M[:3, 3] = WR[node], Wt[node]
        mats.append(M @ ibm[k])
    mats = np.array(mats)
    Ph = np.c_[P, np.ones(len(P))]
    out = np.zeros((len(P), 3))
    for c in range(4):
        out += Wt_[:, c:c + 1] * np.einsum('nij,nj->ni', mats[J[:, c]], Ph)[:, :3]
    return out, J, Wt_


def add_kart_driver(writer, f1_glb_path, kart, quiet=False):
    """Adds the posed figure under the writer's CAR (returns the DRIVER node index and the eye point for the cockpit
    camera)"""
    src = SourceGlb(f1_glb_path)
    fig = Figure(src)
    posed = pose(fig, kart, quiet=quiet)
    N = src.j['nodes']
    old_to_new = {}
    base = len(writer.j['nodes'])
    for k, i in enumerate(fig.order):
        old_to_new[i] = base + k

    # Materials (helmet repainted), their textures and images
    mat_map, tex_map = {}, {}
    sampler_base = len(writer.j['samplers'])
    writer.j['samplers'].extend(json.loads(json.dumps(src.j.get('samplers', []))))

    def tex(ti, recolour=None):
        key = (ti, recolour)
        if key in tex_map:
            return tex_map[key]
        t = src.j['textures'][ti]
        img = src.j['images'][t['source']]
        raw = src.view_bytes(img['bufferView'])
        mime = img['mimeType']
        if recolour is not None:
            raw, mime = flat_helmet(raw, recolour), 'image/jpeg'
        writer.j['images'].append({'bufferView': writer.add_view(raw), 'mimeType': mime})
        nt = {'source': len(writer.j['images']) - 1}
        if 'sampler' in t:
            nt['sampler'] = t['sampler'] + sampler_base
        writer.j['textures'].append(nt)
        tex_map[key] = len(writer.j['textures']) - 1
        return tex_map[key]

    def material(mi):
        if mi in mat_map:
            return mat_map[mi]
        m = json.loads(json.dumps(src.j['materials'][mi]))
        assert not m.get('extensions'), m.get('name')
        recolour = kart['helmet'].get(m.get('name'))
        pbr = m.get('pbrMetallicRoughness', {})
        for holder, key in ((pbr, 'baseColorTexture'), (pbr, 'metallicRoughnessTexture'), (m, 'normalTexture'), (m, 'occlusionTexture'), (m, 'emissiveTexture')):
            if key in holder:
                assert not holder[key].get('extensions') and holder[key].get('texCoord', 0) == 0
                holder[key]['index'] = tex(holder[key]['index'], recolour if key == 'baseColorTexture' else None)
        if recolour is not None:
            pbr['baseColorFactor'] = [1.0, 1.0, 1.0, 1.0]
        m.pop('extras', None)
        writer.j['materials'].append(m)
        mat_map[mi] = len(writer.j['materials']) - 1
        return mat_map[mi]

    # The low-detail figure baked into the pose: each vertex skinned like the nearest full-detail one of its material
    skin = src.j['skins'][0]
    joints = skin['joints']
    WR0, Wt0 = posed['WR0'], posed['Wt0']
    WR1, Wt1 = fig.worlds()
    full = {}
    for i in fig.order:
        n = N[i]
        if 'mesh' not in n or i == fig.id('DRV_LOD'):
            continue
        for prim in src.j['meshes'][n['mesh']]['primitives']:
            mname = src.j['materials'][prim['material']].get('name')
            if 'skin' in n:
                P, J, W = skin_rest_positions(src, prim, WR0, Wt0, joints, fig)
            else:
                # Rigid on its bone: one joint, its node's
                P = src.accessor(prim['attributes']['POSITION']).astype(np.float64) @ WR0[i].T + Wt0[i]
                J = np.zeros((len(P), 4), dtype=np.int64)
                bone = i
                while bone not in joints:
                    bone = fig.parent[bone]
                J[:, 0] = joints.index(bone)
                W = np.zeros((len(P), 4))
                W[:, 0] = 1
            prev = full.get(mname)
            full[mname] = (P, J, W) if prev is None else tuple(np.concatenate([a, b]) for a, b in zip(prev, (P, J, W)))
    delta = []
    for node in joints:
        M0 = np.eye(4)
        M0[:3, :3], M0[:3, 3] = WR0[node], Wt0[node]
        M1 = np.eye(4)
        M1[:3, :3], M1[:3, 3] = WR1[node], Wt1[node]
        delta.append(M1 @ np.linalg.inv(M0))
    delta = np.array(delta)

    def bake_lod(prim, lod_id):
        mname = src.j['materials'][prim['material']].get('name')
        P = src.accessor(prim['attributes']['POSITION']).astype(np.float64)
        Nn = src.accessor(prim['attributes']['NORMAL']).astype(np.float64)
        Pw = P @ WR0[lod_id].T + Wt0[lod_id]
        Nw = Nn @ WR0[lod_id].T
        FP, FJ, FW = full[mname]
        out_p, out_n = np.zeros_like(Pw), np.zeros_like(Nw)
        for s in range(0, len(Pw), 512):
            d = ((Pw[s:s + 512, None, :] - FP[None, :, :]) ** 2).sum(-1)
            near = d.argmin(1)
            Jn, Wn = FJ[near], FW[near]
            ph = np.c_[Pw[s:s + 512], np.ones(len(near))]
            for c in range(4):
                M = delta[Jn[:, c]]
                out_p[s:s + 512] += Wn[:, c:c + 1] * np.einsum('nij,nj->ni', M, ph)[:, :3]
                out_n[s:s + 512] += Wn[:, c:c + 1] * np.einsum('nij,nj->ni', M[:, :3, :3], Nw[s:s + 512])
        # Back into the LOD node's frame, where it now sits
        out_p = (out_p - Wt1[lod_id]) @ WR1[lod_id]
        out_n = out_n @ WR1[lod_id]
        out_n /= np.maximum(np.linalg.norm(out_n, axis=1, keepdims=True), 1e-9)
        return out_p, out_n

    def mesh(mesh_idx, node_id, is_lod):
        prims = []
        for prim in src.j['meshes'][mesh_idx]['primitives']:
            assert prim.get('mode', 4) == 4 and 'targets' not in prim
            attrs = {}
            baked = bake_lod(prim, node_id) if is_lod else None
            for k, a in prim['attributes'].items():
                data = None
                if baked is not None and k == 'POSITION':
                    data = baked[0]
                elif baked is not None and k == 'NORMAL':
                    data = baked[1]
                elif baked is not None and k == 'TANGENT':
                    continue
                attrs[k] = copy_accessor(src, writer, a, target=34962, data=data, bounds=(k == 'POSITION'))
            out = {'attributes': attrs, 'indices': copy_accessor(src, writer, prim['indices'], target=34963), 'material': material(prim['material'])}
            prims.append(out)
        writer.j['meshes'].append({'name': src.j['meshes'][mesh_idx].get('name', 'driver'), 'primitives': prims})
        return len(writer.j['meshes']) - 1

    for i in fig.order:
        n = N[i]
        out = {'name': n.get('name')}
        if i == fig.root or not np.allclose(fig.R[i], np.eye(3)) or 'rotation' in n:
            out['rotation'] = [float(v) for v in m2q(fig.R[i])]
        if np.any(fig.t[i] != 0) or 'translation' in n:
            out['translation'] = [float(v) for v in fig.t[i]]
        if 'mesh' in n:
            out['mesh'] = mesh(n['mesh'], i, i == fig.id('DRV_LOD'))
        if 'skin' in n:
            out['skin'] = len(writer.j.get('skins', []))
        if n.get('children'):
            out['children'] = [old_to_new[c] for c in n['children']]
        if i == fig.root:
            ex = json.loads(json.dumps(n['extras']))
            ex['source'] = 'F1 2007 by Cimmerian Iter (driver2007_B), reposed for a kart seat by scripts/cars/kart_driver.py'
            out['extras'] = ex
        writer.j['nodes'].append(out)
    assert len(src.j['skins']) == 1
    writer.j.setdefault('skins', []).append({
        'joints': [old_to_new[x] for x in joints],
        'inverseBindMatrices': copy_accessor(src, writer, skin['inverseBindMatrices']),
        'skeleton': old_to_new[skin['skeleton']],
    })

    # Clips: the arms' keys turned with the shoulders, as their rest pose was
    arm_ids = {fig.id(a) for a in ARMS}
    for anim in src.j['animations']:
        samplers, channels = [], []
        by_sampler = {}
        for ch in anim['channels']:
            by_sampler[ch['sampler']] = ch
        clave_rot = {}
        for ch in anim['channels']:
            if ch['target']['path'] == 'rotation' and N[ch['target']['node']].get('name', '').startswith('DRV_RIG_Clave_'):
                clave_rot[ch['target']['node']] = src.accessor(anim['samplers'][ch['sampler']]['output']).astype(np.float64)
        for si, s in enumerate(anim['samplers']):
            ch = by_sampler[si]
            node = ch['target']['node']
            data = None
            if node in arm_ids and ch['target']['path'] == 'rotation':
                keys = src.accessor(s['output']).astype(np.float64)
                clave = fig.parent[node]
                # The clave's world turn at each key (its own key, or its rest)
                cq = clave_rot.get(clave)
                Pw = WR0[fig.parent[clave]]
                data = np.zeros_like(keys)
                for k, q in enumerate(keys):
                    Rc = Pw @ (q2m(cq[k]) if cq is not None else fig.R0[clave])
                    data[k] = m2q(Rc.T @ rx(posed['arm']) @ Rc @ q2m(q))
                    if np.dot(data[k], q) < 0:
                        data[k] = -data[k]
            assert s.get('interpolation', 'LINEAR') != 'CUBICSPLINE'
            samplers.append({
                'input': copy_accessor(src, writer, s['input'], bounds=True),
                'output': copy_accessor(src, writer, s['output'], data=data),
                'interpolation': s.get('interpolation', 'LINEAR'),
            })
        for ch in anim['channels']:
            channels.append({'sampler': ch['sampler'], 'target': {'node': old_to_new[ch['target']['node']], 'path': ch['target']['path']}})
        writer.j.setdefault('animations', []).append({'name': anim['name'], 'channels': channels, 'samplers': samplers})
    return old_to_new[fig.root], posed
