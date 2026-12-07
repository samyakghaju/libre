"""
The AI lane of a layout of an Assetto Corsa circuit mod converted with no hand-written entry (port_ac_track.py with
--src, the entry read by ac_mod_entry.py): which of the mod's lane files to drive, the road's own course when none of
them is usable, and whether the lane is a lap or a run from one place to another. The game's own circuits never come
here: their entries name their lanes, and they are built as they always were.

The lane files tried, the best first (ac_mod_entry.lane_candidates): ai/fast_lane.ai; an extension's ai/fast_lane.aip (read as
a zip archive holding a fast_lane.ai, else as a lane itself: no mod this was tried on ships one, so it is untested); a
lane kept under another name (fast_lane.ai_off, _fast_lane.ai, an editor's backup); Content Manager's
data/ideal_line.ai; then another layout's lane, when it lies on this layout's road. Each must hold points, all finite,
evenly spaced, and lie on the road the layout's models drive on. With none, the course is traced from the road meshes
themselves (`traced_lane`): the outer loop of the middle lines of the road network, or a loop round one of its blocks.
"""
import io
import math
import os
import re
import struct
import zipfile

import cv2
import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

import centreline as cl
import surface as srf

LANE_POINT = [('x', '<f4'), ('y', '<f4'), ('z', '<f4'), ('s', '<f4'), ('id', '<i4')]
# A lane whose two ends are further apart than this (or than a few of its steps) is a run, not a lap
OPEN_GAP_M = 30.0
# The share of a lane's points that must lie on the layout's road (with ROAD_SLACK_M to spare): lanes of another
# layout, or of the mod before its road was moved, don't. The layout's own fast_lane.ai is let off more lightly: a lane
# the mod drives with is only refused when most of it is off the road
ON_ROAD_SHARE = 0.8
OWN_LANE_ON_ROAD_SHARE = 0.5
ROAD_SLACK_M = 4.0
# A surface besides the road that the layout's own lane runs on for this share of its points, or for this far at a
# stretch, is driven as road too (`lane_surfaces`): less, and it is the lane crossing a strip of it
LANE_SURFACE_SHARE = 0.02
LANE_SURFACE_RUN_M = 50.0
# A traced course: the shortest and the longest loop worth driving
TRACED_MIN_M = 400.0
TRACED_MAX_M = 40000.0
# A lane longer than this is a free-roam map's every road strung together (Shuto Revival Project's is 358 km), not a
# course: the longest real one, the Isle of Man's, is 61 km
MAX_LANE_M = 80000.0
# The most a layout's build can hold: its 0.5 m raster over the road and 120 m round it (centreline.build_masks).
# Fonteny's 26 km (2.6e8 cells) peaks at 10.6 GB, about what a 16 GB computer can spare; a region's map (Shuto
# Revival Project, LA Canyons: 2e9) runs out of memory on 32 GB
BUILD_MAX_CELLS = 3.0e8
# A region's map is built along its course only: its road within this distance of the lane (`along_course`)
CORRIDOR_M = 300.0


class LaneError(SystemExit):
    """A layout with no usable lane and no road to trace one on, said in words a player can act on"""


def parse_lane(data):
    """An AI lane's points (x, y, z, s, id) and its per-point extras (n, 18) or None, as port_ac_track.read_ai_lane
    reads fast_lane.ai; a zip archive (an extension's fast_lane.aip) is opened for the lane in it. Raises ValueError for a file
    that holds no lane"""
    if data[:2] == b'PK':
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            name = next((n for n in z.namelist() if n.lower().endswith('.ai')), None)
            if name is None:
                raise ValueError('the archive holds no .ai lane')
            data = z.read(name)
    if len(data) < 16:
        raise ValueError('it is empty')
    _, n, _, _ = struct.unpack_from('<4i', data, 0)
    if n <= 0 or len(data) < 16 + n * 20:
        raise ValueError('it holds no points')
    pts = np.frombuffer(data, LANE_POINT, count=n, offset=16)
    ex_off = 20 + n * 20
    ex = None
    if len(data) >= ex_off + n * 18 * 4:
        ex = np.frombuffer(data, '<f4', count=n * 18, offset=ex_off).reshape(n, 18)
    return pts, ex


class RoadMap:
    """The layout's road (its flat ROAD physics triangles) as a raster seen from above: coarse (1 m for a circuit,
    coarser for a map of a whole region), for testing a lane and tracing a course, not for the build's own edges"""

    def __init__(self, T_road, max_cells=2.0e7):
        T = T_road[cl.horizontal(T_road)]
        if len(T) == 0:
            T = T_road
        xz = T[:, :, [0, 2]]
        lo = xz.reshape(-1, 2).min(0) - 30.0
        hi = xz.reshape(-1, 2).max(0) + 30.0
        self.res = max(1.0, math.sqrt(float(np.prod(hi - lo)) / max_cells))
        self.R = srf.Raster(lo, hi, self.res)
        road = self.R.fill(self.R.zeros(), xz)
        self.road = cv2.morphologyEx(road, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        slack = max(1, int(round(ROAD_SLACK_M / self.res)))
        self.near = cv2.dilate(self.road, np.ones((2 * slack + 1, 2 * slack + 1), np.uint8))

        self._T = T
        self._height = None

    def on_road_share(self, xz):
        return float(np.mean(self.R.sample(self.near, xz) > 0))

    def heights(self, xz):
        """The road's height at each point, from its nearest triangle on the raster (each triangle's mean): where the
        road under a point can't be found exactly (a long triangle, a line off a narrow road)"""
        if self._height is None:
            h = np.zeros((self.R.H, self.R.W), np.float32)
            covered = np.zeros(h.shape, np.uint8)
            px = np.round((self._T[:, :, [0, 2]] - self.R.lo) / self.res).astype(np.int32)
            for q, v in zip(px, self._T[:, :, 1].mean(1)):
                cv2.fillConvexPoly(h, q, float(v))
                cv2.fillConvexPoly(covered, q, 1)
            _, idx = ndimage.distance_transform_edt(covered == 0, return_indices=True)
            self._height = h[idx[0], idx[1]]
        p = np.clip(np.round(self.R.to_px(xz)).astype(np.int64), 0, [self.R.W - 1, self.R.H - 1])
        return self._height[p[:, 1], p[:, 0]].astype(float)


def too_large(T_road, what='its roads spread'):
    """Why a layout's road is too large to build (a map of a whole region), or None"""
    T = T_road[cl.horizontal(T_road)]
    xz = (T if len(T) else T_road)[:, :, [0, 2]].reshape(-1, 2)
    span = xz.max(0) - xz.min(0) + 240.0
    cells = float(np.prod(span / 0.5))
    if cells <= BUILD_MAX_CELLS:
        return None
    return (f'{what} over {span[0] / 1000:.0f} by {span[1] / 1000:.0f} km, a whole region\'s map: too large to convert '
            'as one circuit (its build would need more than the 12 GB of memory or so the converter allows itself, '
            'which a 16 GB computer can spare)')


def along_course(meshes, xz):
    """A region map's road meshes along its course (`xz`, its lane): each one's triangles with a corner within
    CORRIDOR_M of the lane. Returns [(the mesh's index, its triangles there)], the meshes with none left out"""
    tree = cKDTree(xz)
    out = []
    for i, T in enumerate(meshes):
        d, _ = tree.query(T[:, :, [0, 2]].reshape(-1, 2), distance_upper_bound=CORRIDOR_M)
        near = np.isfinite(d).reshape(-1, 3).any(1)
        if near.any():
            out.append((i, T[near]))
    return out


def lane_problem(pts, road_map, share=ON_ROAD_SHARE):
    """Why a lane's points can't be driven, or None: too few, not finite, unevenly spaced (a broken or foreign file),
    or off the layout's road"""
    n = len(pts)
    if n < 50:
        return f'it has only {n} points'
    xyz = np.stack([pts['x'], pts['y'], pts['z']], 1).astype(float)
    if not np.isfinite(xyz).all() or np.abs(xyz).max() > 1e6:
        return 'its points are not numbers'
    seg = np.linalg.norm(np.diff(xyz[:, [0, 2]], axis=0), axis=1)
    if np.median(seg) <= 0.05 or np.median(seg) > 20.0 or np.percentile(seg, 99.5) > 60.0:
        return 'its points are not a lane (unevenly spaced)'
    if seg.sum() > MAX_LANE_M:
        return f'it is {seg.sum() / 1000:.0f} km long: the roads of a whole region, not a course to drive'
    if road_map is not None:
        on = road_map.on_road_share(xyz[:, [0, 2]])
        if on < share:
            return f'only {on:.0%} of it lies on the layout\'s road'
    return None


# Words in a layout's folder that say which way round or in what weather it is run, not which road
VARIANT_WORDS = {'rev', 'reverse', 'reversed', 'inverse', 'inverted', 'backwards', 'cw', 'ccw', 'wet', 'rain', 'dry',
                 'night', 'day', 'rare', 'layout'}
REVERSE_WORDS = {'rev', 'reverse', 'reversed', 'inverse', 'inverted', 'backwards'}


def folder_words(name):
    return {w for w in re.split(r'[^a-z0-9]+', name.lower()) if w}


def lender(rel, folder):
    """The layout another layout's lane file (`otherLanes`: '<layout>/ai/fast_lane.ai') belongs to, by its folder's
    name: the track folder's for the root layout's"""
    head = rel.split('/')[0]
    return folder if head.lower() in ('ai', 'data') else head


def kinship(a, b):
    """How alike two layouts' folder names are, the words for direction and weather aside: the layout a reverse or
    wet layout with no lane of its own is most likely the same road as"""
    wa, wb = folder_words(a) - VARIANT_WORDS, folder_words(b) - VARIANT_WORDS
    return len(wa & wb) / max(1, len(wa | wb))


def pick_lane(cfg, base, layout_path, road_map):
    """The layout's lane: the first of its candidate files that is usable (`lane_problem`), else another layout's, the
    layout most like it by name first (`kinship`). Returns (points, extras or None, the file it came from, whether it
    is another layout's, [why each file before it was passed over]); the points are None when no file is usable"""
    tried = []
    a = cfg.get('_auto', {})
    own = cfg.get('layout_dir') or cfg.get('folder', '')
    others = sorted(a.get('otherLanes', []), key=lambda r: -kinship(own, lender(r, cfg.get('folder', ''))))
    for rel, root in [(r, layout_path) for r in a.get('lanes', [])] + [(r, base) for r in others]:
        path = os.path.join(root, *rel.split('/'))
        own = root == layout_path and rel == 'ai/fast_lane.ai'
        try:
            with open(path, 'rb') as f:
                pts, ex = parse_lane(f.read())
            problem = lane_problem(pts, road_map, OWN_LANE_ON_ROAD_SHARE if own else ON_ROAD_SHARE)
        except (OSError, ValueError, zipfile.BadZipFile, struct.error) as e:
            problem = str(e) or type(e).__name__
        if problem is None:
            return pts, ex, rel, root != layout_path, tried
        tried.append(f'{rel}: {problem}')
    return None, None, None, False, tried


def road_surface(cfg, base, layout_path, phys_tris):
    """For a layout whose models have no asphalt road (a rally stage driven on gravel): the surface its course runs on,
    the one most of its first readable lane lies on (at least half of it), else gravel, else paved run-off. None when
    there is none"""
    cats = [c for c in ('gravel', 'runoff', 'grass', 'pit') if phys_tris.get(c)]
    if not cats:
        return None
    a = cfg.get('_auto', {})
    for rel, root in [(r, layout_path) for r in a.get('lanes', [])] + [(r, base) for r in a.get('otherLanes', [])]:
        try:
            with open(os.path.join(root, *rel.split('/')), 'rb') as f:
                pts, _ = parse_lane(f.read())
            if lane_problem(pts, None) is not None:
                continue
        except (OSError, ValueError, zipfile.BadZipFile, struct.error):
            continue
        xz = np.stack([pts['x'], pts['z']], 1).astype(float)
        share = {c: RoadMap(np.concatenate(phys_tris[c], 0), max_cells=4e6).on_road_share(xz) for c in cats}
        best = max(share, key=share.get)
        if share[best] >= 0.5:
            return best
        break
    return next((c for c in ('gravel', 'runoff') if c in cats), None)


def lane_surfaces(cfg, layout_path, phys_tris, phys_names, unlisted):
    """The surfaces besides its road that a layout's own lane runs on, when its road alone doesn't hold the lane: a wet
    layout's asphalt, which its surfaces.ini gives the grip of run-off; a rallycross's dirt, which its name makes grass;
    a road whose key its surfaces.ini leaves out (`unlisted`: (meshes, names), the meshes named as physics surfaces,
    1<KEY>..., that no key names), which the game still drives on. They are the keys that count as track in its
    surfaces.ini (not the pit lane's, a kerb's or a wall's), and the unlisted ones, under LANE_SURFACE_SHARE of the
    points of its first readable lane or LANE_SURFACE_RUN_M of it at a stretch (the Karussell's concrete on the
    Nordschleife), which must lie on the layout's ground (any of its surfaces but walls) for
    ON_ROAD_SHARE of its points: a lane in another place altogether is left alone. Only the surfaces at the lane's
    height count: not a tunnel's roof or a bridge over it. Returns ({category ('unlisted' for those): [the indices in
    its list of the meshes to drive as road]}, [(each key, what it was read as)]), or ({}, [])"""
    keys = sorted((k for k, track, pit in cfg.get('_auto', {}).get('surfaceKeys', []) if track and not pit),
                  key=len, reverse=True)
    surf = dict(phys_tris, unlisted=unlisted[0])
    names = dict(phys_names, unlisted=unlisted[1])
    for rel in cfg.get('_auto', {}).get('lanes', []):
        try:
            with open(os.path.join(layout_path, *rel.split('/')), 'rb') as f:
                pts, _ = parse_lane(f.read())
            if lane_problem(pts, None) is not None:
                continue
        except (OSError, ValueError, zipfile.BadZipFile, struct.error):
            continue
        xz = np.stack([pts['x'], pts['z']], 1).astype(float)
        tree = cKDTree(xz)
        lo, hi = xz.min(0) - 30.0, xz.max(0) + 30.0
        R = srf.Raster(lo, hi, max(1.0, math.sqrt(float(np.prod(hi - lo)) / 2.0e7)))
        # Each mesh's number on the raster, under the lane: which surface each of its points lies on. The road's own
        # meshes are drawn last, so that where a mesh lies under another (grass under the asphalt) the road's is seen;
        # of the others the smaller after the larger, so that a strip (the Karussell's concrete) isn't drawn over by
        # the edges of the surface round it
        meshes = sorted(((c, i, n[0]) for c in surf if c != 'wall' for i, n in enumerate(names[c][:len(surf[c])])),
                        key=lambda m: (m[0] in ('road', 'kerb', 'pit'), -len(surf[m[0]][m[1]])))
        label = np.full((R.H, R.W), -1, np.int32)
        for j, (c, i, _) in enumerate(meshes):
            T = surf[c][i]
            T = T[cl.horizontal(T)]
            T = T[((T[:, :, [0, 2]].max(1) >= lo) & (T[:, :, [0, 2]].min(1) <= hi)).all(1)]
            if len(T) == 0:
                continue
            # At the lane's height where it passes: the triangles more than a few metres above or below the lane
            # point nearest them are a roof, a bridge or ground under one
            d, k = tree.query(T[:, :, [0, 2]].mean(1))
            T = T[(d > 30.0) | (np.abs(T[:, :, 1].mean(1) - pts['y'][k]) < 3.0)]
            if len(T):
                R.fill(label, T[:, :, [0, 2]], j)
        slack = max(1, int(round(ROAD_SLACK_M / R.res)))
        ground = cv2.dilate((label >= 0).astype(np.uint8), np.ones((2 * slack + 1, 2 * slack + 1), np.uint8))
        if np.mean(R.sample(ground, xz) > 0) < ON_ROAD_SHARE:
            return {}, []
        under = R.sample(label, xz)
        by_key = {}
        key_of = {}
        for j, (c, i, name) in enumerate(meshes):
            if c in ('road', 'kerb', 'pit'):
                continue
            if c == 'unlisted':
                m = re.match(r'^\d+_?([A-Za-z][A-Za-z\-]*)', name)
                k = m.group(1).upper() if m else None
            else:
                k = next((k for k in keys if re.match(rf'^\d+_?{re.escape(k)}', name, re.I)), None)
            if k is not None:
                by_key.setdefault(k, []).append((c, i))
                key_of[j] = k
        # Each key's share of the lane's points, and its longest stretch along the lane: a gap of a few metres (a cell
        # of the raster lost to the surface beside it) doesn't end one
        at = np.array([key_of.get(int(j)) for j in under], dtype=object)
        s = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(xz, axis=0), axis=1))]

        def longest(k):
            p = s[at == k]
            if len(p) < 2:
                return 0.0
            cut = np.flatnonzero(np.diff(p) > 10.0)
            return float((p[np.r_[cut, len(p) - 1]] - p[np.r_[0, cut + 1]]).max())
        chosen = sorted(k for k in by_key
                        if np.mean(at == k) >= LANE_SURFACE_SHARE or longest(k) >= LANE_SURFACE_RUN_M)
        more = {}
        for k in chosen:
            for c, i in by_key[k]:
                more.setdefault(c, []).append(i)
        return more, [(k, by_key[k][0][0]) for k in chosen]
    return {}, []


def sides_usable(ex, lane_min, max_w):
    """Whether a lane's own side distances (extras 5 and 6) give a road width at most of its points: Content Manager's
    ideal line and some editors' lanes leave them zero"""
    if ex is None:
        return False
    sl, sr = ex[:, 5].astype(float), ex[:, 6].astype(float)
    w = sl + sr
    ok = np.isfinite(w) & (sl >= 0.2) & (sr >= 0.2) & (w >= lane_min) & (w <= max_w)
    return bool(ok.mean() >= 0.3)


def lane_widths(xz, road_map, fmode):
    """For a lane with no side distances of its own (`sides_usable`): the road's width at each point and the lane's
    offset to the left of the road's middle, from the road raster, as build_ac_track reads them from the extras.
    Returns (shift to the road's middle along the right-hand vector, width)"""
    rgt = cl.rights(cl.tangents(xz))
    ed = cl.edge_distances(road_map.R, road_map.road, xz, rgt, max_m=15.0, step=max(0.25, road_map.res / 2))
    w = np.clip(ed[:, 0] + ed[:, 1], 5.0, 22.0)
    sh = np.clip(0.5 * (ed[:, 1] - ed[:, 0]), -6.0, 6.0)
    sh = ndimage.gaussian_filter1d(ndimage.median_filter(sh, 15, mode=fmode), 6.0, mode=fmode)
    w = ndimage.gaussian_filter1d(ndimage.median_filter(w, 15, mode=fmode), 4.0, mode=fmode)
    return sh, w


def is_open(xz):
    """Whether a lane runs from one place to another rather than round a lap: its ends further apart than OPEN_GAP_M
    and than a few of its steps. Returns (open, the gap in m)"""
    seg = np.linalg.norm(np.diff(xz, axis=0), axis=1)
    gap = float(np.linalg.norm(xz[-1] - xz[0]))
    return gap > max(OPEN_GAP_M, 5.0 * float(np.median(seg))), gap


def gate_markers(markers):
    """The AC_AB_* start and finish gates (and AC_TIME_* splits) among a layout's markers, when it has both"""
    need = ('AC_AB_START_L', 'AC_AB_START_R', 'AC_AB_FINISH_L', 'AC_AB_FINISH_R')
    if all(k in markers for k in need):
        return {k: v for k, v in markers.items() if k.startswith(('AC_AB_', 'AC_TIME_'))}
    return None


def lane_end_gates(xz, y):
    """Start and finish gates for a run whose models mark none: `lead` m into its lane (the road before it holds the
    grid) and as far before its end, as the AC_AB_* markers port_ac_track.p2p_loop reads"""
    seg = np.linalg.norm(np.diff(xz, axis=0), axis=1)
    s = np.concatenate([[0.0], np.cumsum(seg)])
    L = float(s[-1])
    lead = min(60.0, 0.1 * L)

    def at(sq):
        return np.array([np.interp(sq, s, xz[:, 0]), np.interp(sq, s, y), np.interp(sq, s, xz[:, 1])])

    a, b = at(lead), at(L - lead)
    return {'AC_AB_START_L': a, 'AC_AB_START_R': a, 'AC_AB_FINISH_L': b, 'AC_AB_FINISH_R': b}


def orient(pts, ex, markers, closed, reverse_hint=False):
    """Another layout's lane or a traced course turned to this layout's grid: run the way its grid faces (AC_START_0,
    the pole, ahead of AC_START_1) and, round a lap, from its timing line (AC_TIME_0) when its models mark them. With
    no grid to go by (none, or one abreast), `reverse_hint` turns it: a "reverse" layout borrowing its forward one's
    lane. Returns (points, extras, whether it was turned round)"""
    xz = np.stack([pts['x'], pts['z']], 1).astype(float)
    n = len(xz)
    turned = False
    cos = None
    if 'AC_START_0' in markers and 'AC_START_1' in markers:
        fwd = (markers['AC_START_0'] - markers['AC_START_1'])[[0, 2]]
        i0 = int(np.argmin(np.linalg.norm(xz - markers['AC_START_0'][[0, 2]], axis=1)))
        tan = xz[(i0 + 1) % n] - xz[i0 - 1] if closed else xz[min(i0 + 1, n - 1)] - xz[max(i0 - 1, 0)]
        cos = float(np.dot(tan, fwd)) / max(float(np.linalg.norm(tan) * np.linalg.norm(fwd)), 1e-9)
        if abs(cos) < 0.5:
            cos = None
    if (cos is not None and cos < 0) or (cos is None and reverse_hint):
        pts = pts[::-1].copy()
        if ex is not None:
            # Its left is now its right
            ex = ex[::-1].copy()
            ex[:, [5, 6]] = ex[:, [6, 5]]
        xz = xz[::-1].copy()
        turned = True
    if closed and 'AC_TIME_0_L' in markers and 'AC_TIME_0_R' in markers:
        line = (0.5 * (markers['AC_TIME_0_L'] + markers['AC_TIME_0_R']))[[0, 2]]
        i0 = int(np.argmin(np.linalg.norm(xz - line, axis=1)))
        pts = np.roll(pts, -i0, 0)
        if ex is not None:
            ex = np.roll(ex, -i0, 0)
    return pts, ex, turned


def skeleton_core(mask):
    """The middle lines of the road raster (its skeleton) with every dead end pruned away, repeatedly: the loops of the
    road network, without the lanes, spurs and car parks that lead nowhere"""
    from skimage.morphology import skeletonize
    sk = skeletonize(mask > 0)
    ys, xs = np.nonzero(sk)
    core = np.zeros(sk.shape, np.uint8)
    if len(ys) == 0:
        return core
    ids = np.full(sk.shape, -1, np.int64)
    ids[ys, xs] = np.arange(len(ys))
    H, W = sk.shape
    pairs = []
    for dy, dx in ((-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)):
        yy, xx = ys + dy, xs + dx
        ok = (yy >= 0) & (yy < H) & (xx >= 0) & (xx < W)
        j = np.full(len(ys), -1, np.int64)
        j[ok] = ids[yy[ok], xx[ok]]
        hit = j >= 0
        pairs.append(np.stack([np.nonzero(hit)[0], j[hit]], 1))
    pairs = np.concatenate(pairs, 0)
    order = np.argsort(pairs[:, 0], kind='stable')
    pairs = pairs[order]
    start = np.searchsorted(pairs[:, 0], np.arange(len(ys) + 1))
    deg = np.diff(start)
    alive = np.ones(len(ys), bool)
    stack = list(np.nonzero(deg <= 1)[0])
    while stack:
        i = stack.pop()
        if not alive[i]:
            continue
        alive[i] = False
        for j in pairs[start[i]:start[i + 1], 1]:
            if alive[j]:
                deg[j] -= 1
                if deg[j] <= 1:
                    stack.append(j)
    core[ys[alive], xs[alive]] = 1
    return core


def doubled_back(xz, near_m=4.0, apart_m=40.0):
    """The share of a closed course's points (2 m apart) that lie within `near_m` of a point of it more than `apart_m`
    away along it: a course that runs out along a road and back along the same road. A crossing (a figure of eight)
    adds only a few"""
    n = len(xz)
    apart = int(apart_m / 2.0)
    hits = 0
    tree = cKDTree(xz)
    for i, nb in enumerate(tree.query_ball_point(xz, near_m)):
        if any(min(abs(i - j), n - abs(i - j)) > apart for j in nb):
            hits += 1
    return hits / max(1, n)


def traced_lane(T_road, road_map, markers):
    """A course for a layout with no usable AI lane, traced on its road: the outermost loop of the road network's middle
    lines (`skeleton_core`, dead ends pruned), the longest one TRACED_MIN_M to TRACED_MAX_M long, else the longest
    loop round a block inside it, smoothed. A circuit's track is most often its road network's outer loop; a free-roam
    map's is a long drive round the map. It starts at the layout's timing line or pole position when its models mark
    one (AC_TIME_0, AC_START_0), and runs the way its grid faces. Returns (points with x, y, z; the loop's length) or
    raises LaneError"""
    res = road_map.res
    core = skeleton_core(road_map.road)
    if not core.any():
        raise LaneError('it has no AI lane, and the road in its models doesn\'t close into a loop to drive')
    # The faces the middle lines enclose: each one's outer edge runs along the middle lines round it
    wall = cv2.dilate(core, np.ones((3, 3), np.uint8))
    n_faces, faces = cv2.connectedComponents((wall == 0).astype(np.uint8), connectivity=4)
    border = set(np.unique(np.concatenate([faces[0], faces[-1], faces[:, 0], faces[:, -1]]))) - {0}
    loops = []
    # The outer loop of each road network: everything inside the faces that don't touch the raster's border
    inside = ((faces > 0) & ~np.isin(faces, list(border))) | (wall > 0)
    inside = ndimage.binary_fill_holes(inside).astype(np.uint8)
    # A road out to a loop and back (a lollipop the pruning keeps) is a thin stem of the enclosed region: opened off,
    # so that the outer loop doesn't run out along it and back
    k_open = 2 * max(2, int(math.ceil(3.0 / res))) + 1
    inside = cv2.morphologyEx(inside, cv2.MORPH_OPEN, np.ones((k_open, k_open), np.uint8))
    for c in cv2.findContours(inside, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0]:
        loops.append((float(cv2.arcLength(c, True)) * res, 0, c[:, 0, :]))
    # The loops round each block, for a network whose outer loop is too long to drive
    for c in cv2.findContours((wall == 0).astype(np.uint8), cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)[0]:
        loops.append((float(cv2.arcLength(c, True)) * res, 1, c[:, 0, :]))
    # The outer loops first, the longest first; the first that never runs back along itself
    fits = sorted((lp for lp in loops if TRACED_MIN_M <= lp[0] <= TRACED_MAX_M), key=lambda lp: (lp[1], -lp[0]))
    cy, cx = np.nonzero(core)
    core_tree = cKDTree(np.stack([cx, cy], 1))
    for best in fits[:12]:
        # The loop runs a pixel off the middle lines: each of its points moved onto the nearest of them
        _, k = core_tree.query(best[2].astype(float))
        keep = np.concatenate([[True], k[1:] != k[:-1]])
        xz = np.stack([cx[k[keep]], cy[k[keep]]], 1).astype(float) * res + road_map.R.lo
        if len(xz) < 8:
            continue
        xz, _ = cl.resample_closed(xz, 2.0)
        xz = cl.smooth_closed(xz, 3.0)
        xz, L = cl.resample_closed(xz, 2.0)
        if L >= TRACED_MIN_M and doubled_back(xz) <= 0.03:
            break
    else:
        raise LaneError('it has no AI lane, and the road in its models doesn\'t close into a loop to drive')
    # Started at the pole when there is no timing line (`orient` starts it at the timing line, and turns it the grid's way)
    if 'AC_START_0' in markers:
        xz = np.roll(xz, -int(np.argmin(np.linalg.norm(xz - markers['AC_START_0'][[0, 2]], axis=1))), 0)
    # Heights: the road under each point, else its nearest triangles' (the raster's middle lines can stray off a narrow
    # road), followed from one point to the next (a bridge over the road isn't jumped to)
    soup = srf.TriSoup(T_road, np.zeros(len(T_road), np.int32), np.zeros((len(T_road), 3), np.float32))
    y = np.zeros(len(xz))
    rough = None
    prev = None
    for i, p in enumerate(xz):
        ys = [h[0] for h in soup.hits(p[0], p[1])]
        if not ys:
            rough = road_map.heights(xz) if rough is None else rough
            ys = [rough[i]]
        y[i] = float(min(ys, key=lambda v: abs(v - prev))) if prev is not None else float(np.median(ys))
        prev = y[i]
    idx = np.arange(len(y))
    y = ndimage.median_filter(y, 9, mode='wrap')
    pts = np.zeros(len(xz), LANE_POINT)
    pts['x'], pts['y'], pts['z'] = xz[:, 0], y, xz[:, 1]
    pts['s'] = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(xz, axis=0), axis=1))])
    pts['id'] = idx
    return orient(pts, None, markers, True)[0], L
