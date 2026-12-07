/**
 * Generates the unfolded-body livery templates for the F1 cars (`lc26`, `lc25`): a 2048x2048 guide, a transparent
 * line overlay and a 640 px doc preview each, drawn from the car's own paint triangles with the same maths the game
 * uses (`projectF1UnfoldPoint` in src/lib/render/livery-projection.ts) and the car's baked envelope
 * (scripts/cars/build-livery-envelopes.ts). The six-view templates come from build-livery-templates.ts.
 *
 * Usage:
 *   npx tsx scripts/cars/build-livery-unfolded-templates.ts [lc26] [lc25]
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import {
  decodeF1UnfoldEnvelope,
  F1_PROJECTION,
  F1_UNFOLD,
  F1_UNFOLD_PANEL_IDS,
  f1UnfoldPanelRawUv,
  f1UnfoldProjectToPanel,
  f1UnfoldS,
  projectF1UnfoldPoint,
  type AtlasPanelRect,
  type F1UnfoldEnvelope,
  type F1UnfoldPanelId,
} from "../../src/lib/render/livery-projection";
import { F1_UNFOLD_ENVELOPE_FILES } from "../../src/lib/render/livery-envelope-files";
import {
  assertLabelsOffPaintedGeometry,
  BodyStampPlacer,
  createLabelEmitter,
  dot3,
  drawLine,
  edgeKey,
  escXml,
  LIVERY_TEMPLATE_TARGETS,
  loadPaintGeometry,
  markClampedTriangleEdges,
  PanelLabelPlacer,
  panelNormalDir,
  quantKey,
  rasterizeTriangle,
  svgHeader,
  type PaintTri,
  type StampSurfaceData,
} from "./build-livery-templates";

const ROOT = process.cwd();
const OUT_ROOT = join(ROOT, "docs/livery-templates");
const SIZE = F1_UNFOLD.atlasSize;
const P = F1_UNFOLD.panels;
const WEIGHT_MIN = 0.18;
const WEIGHT_STRONG = 0.45;
const CREASE_COS = Math.cos((24 * Math.PI) / 180);
/** Longest triangle edge (m) before the body area's curved mapping is drawn as smaller pieces */
const SUBDIVIDE_M = 0.012;
/** Two surfaces this far apart in height on one pixel of the body area take the same paint: no lettering there */
const TEAR_STACK_M = 0.04;
/** Neighbouring pixels of the body area this far apart on the car mark a tear (the sidepod inlet's step) */
const TEAR_STEP_M = 0.03;
/** Margin (px) kept between the in-body lettering and a tear */
const TEAR_PAD_PX = 3;
/** A body piece faces sideways enough for the side lettering when its normal's x part is at least this */
const SIDE_FACING_NX = 0.75;
/** Grid step (m) of the side-on depth map that tells which bodywork a side view sees */
const SIDE_DEPTH_STEP_M = 0.01;
/** Bodywork within this much (m) of the outermost surface at its spot counts as seen from the side */
const SIDE_SEEN_TOL_M = 0.015;
/** The side lettering ends this far ahead of the rear axle (m): a 2025-26 F1 rear tyre's radius plus room for a view from slightly ahead, so the tyre doesn't hide it */
const REAR_TYRE_CLEAR_M = 0.5;

type Vec3 = [number, number, number];
type CarId = "lc26" | "lc25";

/** Splits a triangle at its longest edge until every edge is at most `step` long */
function subdivide(a: Vec3, b: Vec3, c: Vec3, step: number): [Vec3, Vec3, Vec3][] {
  const out: [Vec3, Vec3, Vec3][] = [];
  const stack: [Vec3, Vec3, Vec3][] = [[a, b, c]];
  const mid = (p: Vec3, q: Vec3): Vec3 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
  while (stack.length) {
    const [p, q, r] = stack.pop()!;
    const lpq = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const lqr = Math.hypot(r[0] - q[0], r[1] - q[1], r[2] - q[2]);
    const lrp = Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]);
    const m = Math.max(lpq, lqr, lrp);
    if (m <= step) out.push([p, q, r]);
    else if (m === lpq) stack.push([p, mid(p, q), r], [mid(p, q), q, r]);
    else if (m === lqr) stack.push([p, q, mid(q, r)], [p, mid(q, r), r]);
    else stack.push([p, q, mid(r, p)], [mid(r, p), q, r]);
  }
  return out;
}

interface Masks {
  fillMask: Uint8Array;
  meshEdges: Uint8Array;
  featureEdges: Uint8Array;
  silhouette: Uint8Array;
  hatchBand: Uint8Array;
  labelBlockedMask: Uint8Array;
  stampSurface: StampSurfaceData;
  clampedEdgePixels: number;
}

/** Per pixel of the body area: how many pieces paint it, their height range, and the top piece's x */
interface BodyLayers {
  count: Uint16Array;
  yMax: Float32Array;
  yMin: Float32Array;
  xTop: Float32Array;
}

function stackBodyPiece(L: BodyLayers, rect: AtlasPanelRect, tri: readonly { px: number; py: number }[], sx: number, sy: number): void {
  const [p0, p1, p2] = tri;
  const minX = Math.max(rect.x, Math.floor(Math.min(p0.px, p1.px, p2.px)));
  const maxX = Math.min(rect.x + rect.w - 1, Math.ceil(Math.max(p0.px, p1.px, p2.px)));
  const minY = Math.max(rect.y, Math.floor(Math.min(p0.py, p1.py, p2.py)));
  const maxY = Math.min(rect.y + rect.h - 1, Math.ceil(Math.max(p0.py, p1.py, p2.py)));
  if (minX > maxX || minY > maxY) return;
  const area = (p1.px - p0.px) * (p2.py - p0.py) - (p1.py - p0.py) * (p2.px - p0.px);
  if (Math.abs(area) < 1e-4) return;
  const sign = area > 0 ? 1 : -1;
  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5;
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      if (((p1.px - p0.px) * (py - p0.py) - (p1.py - p0.py) * (px - p0.px)) * sign < -1e-4) continue;
      if (((p2.px - p1.px) * (py - p1.py) - (p2.py - p1.py) * (px - p1.px)) * sign < -1e-4) continue;
      if (((p0.px - p2.px) * (py - p2.py) - (p0.py - p2.py) * (px - p2.px)) * sign < -1e-4) continue;
      const i = y * SIZE + x;
      if (!L.count[i] || sy > L.yMax[i]) {
        L.yMax[i] = sy;
        L.xTop[i] = sx;
      }
      if (!L.count[i] || sy < L.yMin[i]) L.yMin[i] = sy;
      if (L.count[i] < 65535) L.count[i]++;
    }
  }
}

/** For each spot of the car seen side-on (z, y), the outermost bodywork on the left (max x) and the right (min x) */
function sideDepthMap(triangles: readonly PaintTri[]) {
  let zMin = Infinity;
  let zMax = -Infinity;
  let yMax = 0;
  for (const tri of triangles) {
    for (const v of [tri.v0, tri.v1, tri.v2]) {
      zMin = Math.min(zMin, v[2]);
      zMax = Math.max(zMax, v[2]);
      yMax = Math.max(yMax, v[1]);
    }
  }
  const nz = Math.ceil((zMax - zMin) / SIDE_DEPTH_STEP_M) + 1;
  const ny = Math.ceil(yMax / SIDE_DEPTH_STEP_M) + 1;
  const left = new Float32Array(nz * ny).fill(-Infinity);
  const right = new Float32Array(nz * ny).fill(Infinity);
  for (const tri of triangles) {
    const vs = [tri.v0, tri.v1, tri.v2];
    const u = vs.map((v) => (v[2] - zMin) / SIDE_DEPTH_STEP_M);
    const w = vs.map((v) => v[1] / SIDE_DEPTH_STEP_M);
    const area = (u[1] - u[0]) * (w[2] - w[0]) - (w[1] - w[0]) * (u[2] - u[0]);
    const i0 = Math.max(0, Math.floor(Math.min(...u)));
    const i1 = Math.min(nz - 1, Math.ceil(Math.max(...u)));
    const j0 = Math.max(0, Math.floor(Math.min(...w)));
    const j1 = Math.min(ny - 1, Math.ceil(Math.max(...w)));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        let x: number;
        if (Math.abs(area) < 1e-6) {
          // Edge-on to the side view: it still blocks the spots it passes through
          x = vs.reduce((m, v) => (Math.abs(v[0]) > Math.abs(m) ? v[0] : m), 0);
          const d = Math.min(...u.map((uu, k) => Math.hypot(uu - i, w[k] - j)));
          if (d > 1) continue;
        } else {
          const b1 = ((i - u[0]) * (w[2] - w[0]) - (j - w[0]) * (u[2] - u[0])) / area;
          const b2 = ((u[1] - u[0]) * (j - w[0]) - (w[1] - w[0]) * (i - u[0])) / area;
          const b0 = 1 - b1 - b2;
          if (b0 < -0.02 || b1 < -0.02 || b2 < -0.02) continue;
          x = b0 * vs[0][0] + b1 * vs[1][0] + b2 * vs[2][0];
        }
        const k = j * nz + i;
        if (x > left[k]) left[k] = x;
        if (x < right[k]) right[k] = x;
      }
    }
  }
  /** Whether a point on the car is the bodywork a side view sees there */
  return (x: number, y: number, z: number): boolean => {
    const i = Math.round((z - zMin) / SIDE_DEPTH_STEP_M);
    const j = Math.round(y / SIDE_DEPTH_STEP_M);
    if (i < 0 || i >= nz || j < 0 || j >= ny) return true;
    const k = j * nz + i;
    return x >= 0 ? x >= left[k] - SIDE_SEEN_TOL_M : x <= right[k] + SIDE_SEEN_TOL_M;
  };
}

/**
 * Where the body area lands on the car torn (neighbouring pixels far apart on the car, as at the
 * sidepod inlet) or twice (two surfaces far apart in height on one pixel). Lettering across either
 * reads broken on the car, so the stamps keep clear of it.
 */
function bodyTearMask(L: BodyLayers, rect: AtlasPanelRect): Uint8Array {
  const raw = new Uint8Array(SIZE * SIZE);
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const i = y * SIZE + x;
      if (!L.count[i]) continue;
      if (L.yMax[i] - L.yMin[i] > TEAR_STACK_M) raw[i] = 1;
      const nbrs = [x + 1 < rect.x + rect.w ? i + 1 : -1, y + 1 < rect.y + rect.h ? i + SIZE : -1];
      for (const j of nbrs) {
        if (j < 0 || !L.count[j]) continue;
        if (Math.abs(L.yMax[i] - L.yMax[j]) > TEAR_STEP_M || Math.abs(L.xTop[i] - L.xTop[j]) > TEAR_STEP_M) raw[i] = raw[j] = 1;
      }
    }
  }
  const out = new Uint8Array(SIZE * SIZE);
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (!raw[y * SIZE + x]) continue;
      for (let yy = Math.max(rect.y, y - TEAR_PAD_PX); yy <= Math.min(rect.y + rect.h - 1, y + TEAR_PAD_PX); yy++) {
        out.fill(1, yy * SIZE + Math.max(rect.x, x - TEAR_PAD_PX), yy * SIZE + Math.min(rect.x + rect.w - 1, x + TEAR_PAD_PX) + 1);
      }
    }
  }
  return out;
}

/** Where each panel puts a point of a triangle: the body area follows the triangle's role (top or wall) */
function pointMapper(env: F1UnfoldEnvelope, pid: F1UnfoldPanelId, tri: PaintTri) {
  const f = tri.faceNrm;
  const wx = Math.abs(f[0]) ** 4;
  const wy = (Math.max(f[1], 0) + F1_PROJECTION.weights.yNegScale * Math.max(-f[1], 0)) ** 4;
  const topRole = wy >= wx;
  return (v: Vec3) => {
    const s = pid === "body" ? (topRole ? f1UnfoldS(env, v[0], v[1], v[2], f[1]).top : f1UnfoldS(env, v[0], v[1], v[2], f[1]).body) : 0;
    const sample = f1UnfoldProjectToPanel(pid, v[0], v[1], v[2], s);
    return { px: sample.px, py: sample.py, raw: f1UnfoldPanelRawUv(pid, v[0], v[1], v[2], s) };
  };
}

function rasterizeUnfolded(env: F1UnfoldEnvelope, triangles: readonly PaintTri[]): Masks {
  const fillMask = new Uint8Array(SIZE * SIZE);
  const meshEdges = new Uint8Array(SIZE * SIZE);
  const featureEdges = new Uint8Array(SIZE * SIZE);
  const clampedEdgeHatch = new Uint8Array(SIZE * SIZE);
  const flatMask = new Uint8Array(SIZE * SIZE);
  const sideFacingMask = new Uint8Array(SIZE * SIZE);
  const rearWingRearMask = new Uint8Array(SIZE * SIZE);
  const empty = new Uint8Array(SIZE * SIZE);
  const seenFromSide = sideDepthMap(triangles);
  const layers: BodyLayers = {
    count: new Uint16Array(SIZE * SIZE),
    yMax: new Float32Array(SIZE * SIZE),
    yMin: new Float32Array(SIZE * SIZE),
    xTop: new Float32Array(SIZE * SIZE),
  };

  interface EdgeRef {
    tri: PaintTri;
    poly: [number, number][];
  }
  const panelEdges = new Map<F1UnfoldPanelId, Map<string, EdgeRef[]>>();
  for (const pid of F1_UNFOLD_PANEL_IDS) panelEdges.set(pid, new Map());
  const w = F1_PROJECTION.weights;

  for (const tri of triangles) {
    const verts: Vec3[] = [tri.v0, tri.v1, tri.v2];
    const norms: Vec3[] = [tri.n0, tri.n1, tri.n2];
    const cen: Vec3 = [
      (tri.v0[0] + tri.v1[0] + tri.v2[0]) / 3,
      (tri.v0[1] + tri.v1[1] + tri.v2[1]) / 3,
      (tri.v0[2] + tri.v1[2] + tri.v2[2]) / 3,
    ];
    const cnrm: Vec3 = [
      tri.n0[0] + tri.n1[0] + tri.n2[0],
      tri.n0[1] + tri.n1[1] + tri.n2[1],
      tri.n0[2] + tri.n1[2] + tri.n2[2],
    ];
    const pv = verts.map((v, i) => projectF1UnfoldPoint(env, v, norms[i]));
    const pc = projectF1UnfoldPoint(env, cen, cnrm);
    const keys = verts.map(quantKey);
    const isRearWingTri = cen[2] < w.rearWingZMax && cen[1] > w.rearWingYMin && Math.abs(cen[0]) < w.rearWingAbsXMax;

    for (const pid of F1_UNFOLD_PANEL_IDS) {
      const ws = [...pv, pc].map((p) => p.panelWeights[pid] ?? 0);
      const wMax = Math.max(...ws);
      const wMin = Math.min(...ws);
      if (wMax < WEIGHT_MIN && pc.dominantPanel !== pid) continue;
      const rect = P[pid];
      const map = pointMapper(env, pid, tri);
      const fillVal = wMax >= WEIGHT_STRONG ? 2 : 1;
      const faceCos = dot3(tri.faceNrm, panelNormalDir(pid));
      const isFlat = wMin >= 0.65 && (pid === "body" || faceCos >= 0.8);

      const pieces = pid === "body" ? subdivide(tri.v0, tri.v1, tri.v2, SUBDIVIDE_M) : [[tri.v0, tri.v1, tri.v2] as [Vec3, Vec3, Vec3]];
      for (const piece of pieces) {
        const [a, b, c] = piece.map(map);
        rasterizeTriangle(fillMask, rect, a.px, a.py, b.px, b.py, c.px, c.py, fillVal);
        markClampedTriangleEdges(clampedEdgeHatch, rect, a.raw, b.raw, c.raw);
        if (isFlat) rasterizeTriangle(flatMask, rect, a.px, a.py, b.px, b.py, c.px, c.py, 1);
        if (pid === "body" && isFlat && Math.abs(tri.faceNrm[0]) >= SIDE_FACING_NX) {
          const pc3: Vec3 = [0, 1, 2].map((k) => (piece[0][k] + piece[1][k] + piece[2][k]) / 3) as Vec3;
          if (seenFromSide(pc3[0], pc3[1], pc3[2])) rasterizeTriangle(sideFacingMask, rect, a.px, a.py, b.px, b.py, c.px, c.py, 1);
        }
        if (pid === "body") {
          stackBodyPiece(layers, rect, [a, b, c], (piece[0][0] + piece[1][0] + piece[2][0]) / 3, (piece[0][1] + piece[1][1] + piece[2][1]) / 3);
        }
        if (pid === "rear" && isRearWingTri && ws[3] >= 0.75 && faceCos >= 0.45) {
          rasterizeTriangle(rearWingRearMask, rect, a.px, a.py, b.px, b.py, c.px, c.py, 1);
        }
      }

      const edges = panelEdges.get(pid)!;
      for (let e = 0; e < 3; e++) {
        const va = verts[e];
        const vb = verts[(e + 1) % 3];
        const n = pid === "body" ? Math.max(1, Math.ceil(Math.hypot(vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]) / SUBDIVIDE_M)) : 1;
        const poly: [number, number][] = [];
        for (let i = 0; i <= n; i++) {
          const t = i / n;
          const m = map([va[0] + (vb[0] - va[0]) * t, va[1] + (vb[1] - va[1]) * t, va[2] + (vb[2] - va[2]) * t]);
          poly.push([m.px, m.py]);
        }
        const key = edgeKey(keys[e], keys[(e + 1) % 3]);
        let list = edges.get(key);
        if (!list) edges.set(key, (list = []));
        list.push({ tri, poly });
      }
    }
  }

  const drawPoly = (buf: Uint8Array, rect: AtlasPanelRect, poly: readonly [number, number][], value: number) => {
    for (let i = 1; i < poly.length; i++) drawLine(buf, rect, poly[i - 1][0], poly[i - 1][1], poly[i][0], poly[i][1], value, false);
  };
  for (const pid of F1_UNFOLD_PANEL_IDS) {
    const rect = P[pid];
    for (const refs of panelEdges.get(pid)!.values()) {
      const r0 = refs[0];
      if (refs.length === 1) {
        drawPoly(featureEdges, rect, r0.poly, 2);
        continue;
      }
      const r1 = refs[1];
      const sharp = dot3(r0.tri.faceNrm, r1.tri.faceNrm) < CREASE_COS;
      const zoneSplit = r0.tri.material !== r1.tri.material;
      if (sharp || zoneSplit) drawPoly(featureEdges, rect, r0.poly, zoneSplit ? 2 : 1);
      else drawPoly(meshEdges, rect, r0.poly, 1);
    }
  }

  let clampedEdgePixels = 0;
  const hatchBand = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < hatchBand.length; i++) {
    if (clampedEdgeHatch[i]) {
      hatchBand[i] = 1;
      clampedEdgePixels++;
    }
  }

  const silhouette = new Uint8Array(SIZE * SIZE);
  for (const pid of F1_UNFOLD_PANEL_IDS) {
    const r = P[pid];
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        if (!fillMask[y * SIZE + x]) continue;
        let edge = false;
        for (let dy = -1; dy <= 1 && !edge; dy++) {
          for (let dx = -1; dx <= 1 && !edge; dx++) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx < r.x || xx >= r.x + r.w || yy < r.y || yy >= r.y + r.h || !fillMask[yy * SIZE + xx]) edge = true;
          }
        }
        if (edge) silhouette[y * SIZE + x] = 1;
      }
    }
  }

  const labelBlockedMask = new Uint8Array(SIZE * SIZE);
  const seamMask = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (fillMask[i] || clampedEdgeHatch[i]) labelBlockedMask[i] = 1;
    if (featureEdges[i] || silhouette[i] || hatchBand[i]) seamMask[i] = 1;
    if (hatchBand[i]) {
      flatMask[i] = 0;
      sideFacingMask[i] = 0;
      rearWingRearMask[i] = 0;
    }
  }

  return {
    fillMask,
    meshEdges,
    featureEdges,
    silhouette,
    hatchBand,
    labelBlockedMask,
    stampSurface: { flatMask, seamMask, rearWingRearMask, rearWingTopOnlyMask: empty, rearWingTopMask: empty, tearMask: bodyTearMask(layers, P.body), sideFacingMask },
    clampedEdgePixels,
  };
}

/** Where a car-space point lands in a panel (the body area takes the wall mapping) */
function at(env: F1UnfoldEnvelope, pid: F1UnfoldPanelId, x: number, y: number, z: number): [number, number] {
  const s = pid === "body" ? f1UnfoldS(env, x, y, z, 0).body : 0;
  const sample = f1UnfoldProjectToPanel(pid, x, y, z, s);
  return [sample.px, sample.py];
}

/** The free corner beside the side views, where the guide explains how to read the body area */
const LEGEND = { x: P.sideLeft.x + P.sideLeft.w, y: P.sideLeft.y, w: SIZE - (P.sideLeft.x + P.sideLeft.w), h: P.sideLeft.h + P.sideRight.h };

const LEGEND_LINES = [
  "THE BODY, UNFOLDED",
  "The dashed centre line runs along",
  "the top of the car. Going up from it:",
  "over the top, down the left side and",
  "out along the floor. Going down: the",
  "same on the right side.",
  "Text on the upper half goes upside",
  "down; on the lower half, upright.",
  "Halo, mirrors and wing sides take",
  "the two side views on the left.",
];

function buildVectorLayers(
  carId: CarId,
  env: F1UnfoldEnvelope,
  frontAxleZ: number,
  rearAxleZ: number,
  fillMask: Uint8Array,
  overlayOnly: boolean,
  hasClampedEdges: boolean,
  stampSurface?: StampSurfaceData
) {
  const chrome = svgHeader();
  const stamps = overlayOnly ? null : svgHeader();
  const labels = svgHeader();
  const panelRects = F1_UNFOLD_PANEL_IDS.map((pid) => [pid, P[pid]] as const);
  const placer = new PanelLabelPlacer(fillMask, panelRects);
  const stampPlacer = !overlayOnly && stampSurface ? new BodyStampPlacer(stampSurface, panelRects) : null;
  const { placePill, placeArrow, placeRefText, placeAxleLabel } = createLabelEmitter(labels, placer, (pid) => P[pid as F1UnfoldPanelId]);
  const dash = overlayOnly ? "#0f172a" : "#334155";
  const dashOpacity = overlayOnly ? "0.75" : "0.7";
  const line = (x1: number, y1: number, x2: number, y2: number, pattern: string) =>
    chrome.push(
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${dash}" stroke-opacity="${dashOpacity}" stroke-width="2" stroke-dasharray="${pattern}" />`
    );

  // Centre line along the body area, the end views' centre lines, and both axles in the body area and side views
  const b = P.body;
  const centreY = at(env, "body", 0, 2, 0)[1];
  line(b.x + 2, centreY, b.x + b.w - 2, centreY, "14 10");
  const rearCentreX = at(env, "rear", 0, 0.7, -2.3)[0];
  const frontCentreX = at(env, "front", 0, 0.3, 2.3)[0];
  line(rearCentreX, P.rear.y + 2, rearCentreX, P.rear.y + P.rear.h - 2, "10 8");
  line(frontCentreX, P.front.y + 2, frontCentreX, P.front.y + P.front.h - 2, "10 8");
  const axles = new Map<"body" | "sideLeft" | "sideRight", { fx: number; rx: number }>();
  for (const pid of ["body", "sideLeft", "sideRight"] as const) {
    const r = P[pid];
    const fx = at(env, pid, 0, 0.5, frontAxleZ)[0];
    const rx = at(env, pid, 0, 0.5, rearAxleZ)[0];
    axles.set(pid, { fx, rx });
    line(fx, r.y + 2, fx, r.y + r.h - 2, "8 8");
    line(rx, r.y + 2, rx, r.y + r.h - 2, "8 8");
  }
  for (const pid of F1_UNFOLD_PANEL_IDS) {
    const r = P[pid];
    chrome.push(`<rect x="${r.x + 1}" y="${r.y + 1}" width="${r.w - 2}" height="${r.h - 2}" fill="none" stroke="#0f172a" stroke-width="3" />`);
  }

  // The legend corner (no panel: nothing is painted there)
  const L = LEGEND;
  chrome.push(`<rect x="${L.x + 1}" y="${L.y + 1}" width="${L.w - 2}" height="${L.h - 2}" fill="${overlayOnly ? "none" : "#e2e8f0"}" stroke="#0f172a" stroke-width="3" />`);
  LEGEND_LINES.forEach((text, i) => {
    const title = i === 0;
    const fs = title ? 26 : 21;
    const y = L.y + 44 + (title ? 0 : 22 + i * 30);
    chrome.push(
      `<text x="${L.x + 24}" y="${y}" font-size="${fs}" fill="#0f172a" stroke="#ffffff" stroke-width="${overlayOnly ? 4 : 0}" paint-order="stroke" class="${title ? "hdr" : "ref"}">${escXml(text)}</text>`
    );
  });

  const name = carId.toUpperCase();
  if (overlayOnly) {
    placeRefText("body", `${name} BODY, UNFOLDED (FRONT →)`, [[b.x + 12, b.y + 10]], { startFontSize: 24, cls: "hdr" });
    placeRefText("sideLeft", "LEFT SIDE, ABOVE THE BODY (← FRONT)", [[P.sideLeft.x + 12, P.sideLeft.y + 8]], { startFontSize: 20, minFontSize: 14, cls: "hdr" });
    placeRefText("sideRight", "RIGHT SIDE, ABOVE THE BODY (FRONT →)", [[P.sideRight.x + 12, P.sideRight.y + 8]], { startFontSize: 20, minFontSize: 14, cls: "hdr" });
    placeRefText("rear", "REAR", [[P.rear.x + 12, P.rear.y + 10]], { startFontSize: 22, cls: "hdr" });
    placeRefText("front", "FRONT", [[P.front.x + 12, P.front.y + 10]], { startFontSize: 22, cls: "hdr" });
    placeRefText("fwEndplateLeft", "FW ENDPLATE L (←)", [[P.fwEndplateLeft.x + 10, P.fwEndplateLeft.y + 10]], { startFontSize: 18, minFontSize: 14, cls: "hdr" });
    placeRefText("fwEndplateRight", "FW ENDPLATE R (→)", [[P.fwEndplateRight.x + P.fwEndplateRight.w - 210, P.fwEndplateRight.y + 10]], { startFontSize: 18, minFontSize: 14, cls: "hdr" });
    const marks: [string, boolean][] = [
      ["body:L", placeRefText("body", "L", [[b.x + 18, b.y + 62], [b.x + 18, b.y + 110]], { startFontSize: 22, minFontSize: 16, yRange: [b.y + 8, centreY - 12], cls: "hdr" })],
      ["body:R", placeRefText("body", "R", [[b.x + 18, b.y + b.h - 46], [b.x + 18, b.y + b.h - 110]], { startFontSize: 22, minFontSize: 16, yRange: [centreY + 12, b.y + b.h - 8], cls: "hdr" })],
      ["rear:L", placeRefText("rear", "L", [[P.rear.x + 18, P.rear.y + P.rear.h - 52], [P.rear.x + 18, P.rear.y + 52]], { startFontSize: 22, minFontSize: 16, xRange: [P.rear.x + 8, rearCentreX - 12], cls: "hdr" })],
      ["rear:R", placeRefText("rear", "R", [[P.rear.x + P.rear.w - 48, P.rear.y + P.rear.h - 52], [P.rear.x + P.rear.w - 48, P.rear.y + 52]], { startFontSize: 22, minFontSize: 16, xRange: [rearCentreX + 12, P.rear.x + P.rear.w - 8], cls: "hdr" })],
      ["front:R", placeRefText("front", "R", [[P.front.x + 18, P.front.y + 58], [P.front.x + 18, P.front.y + P.front.h - 52]], { startFontSize: 20, minFontSize: 14, xRange: [P.front.x + 8, frontCentreX - 12], cls: "hdr" })],
      ["front:L", placeRefText("front", "L", [[P.front.x + P.front.w - 48, P.front.y + 58], [P.front.x + P.front.w - 48, P.front.y + P.front.h - 52]], { startFontSize: 20, minFontSize: 14, xRange: [frontCentreX + 12, P.front.x + P.front.w - 8], cls: "hdr" })],
    ];
    const missing = marks.filter(([, ok]) => !ok).map(([k]) => k);
    if (missing.length) throw new Error(`${carId} (unfolded overlay): failed to place L/R marker(s): ${missing.join(", ")}`);
  } else {
    // In-body lettering, written the way it reads on the car: the left side's turned half a turn
    if (stampPlacer) {
      // The body stamps are required, and keep off the sidepod inlet's tear so each reads whole on the car;
      // the side ones sit on bodywork that faces sideways, so they don't squash onto the sidepod's tail ramp,
      // seen from the side (not hidden behind a sidepod flare), and ahead of the rear tyre
      const sideXRange = [at(env, "body", 0, 0.5, rearAxleZ + REAR_TYRE_CLEAR_M)[0], at(env, "body", 0, 0.5, frontAxleZ)[0]] as const;
      const bodyStamps: [string, readonly [number, number], Parameters<BodyStampPlacer["findStamp"]>[3]][] = [
        ["TOP · FRONT →", at(env, "body", 0, 2, 1.35), { startFontSize: 32, minFontSize: 20, searchRadiusX: 220, searchRadiusY: 24 }],
        [
          "← FRONT · LEFT SIDE",
          at(env, "body", 0.6, 0.35, -0.9),
          { startFontSize: 40, minFontSize: 24, searchRadiusX: 0, searchRadiusY: 0, xRange: sideXRange, yRange: [b.y + 8, centreY - 40], mask: "sideFacing", minCoverage: 0.9, rotate180: true },
        ],
        [
          "RIGHT SIDE · FRONT →",
          at(env, "body", -0.6, 0.35, -0.9),
          { startFontSize: 40, minFontSize: 24, searchRadiusX: 0, searchRadiusY: 0, xRange: sideXRange, yRange: [centreY + 40, b.y + b.h - 8], mask: "sideFacing", minCoverage: 0.9 },
        ],
      ];
      for (const [text, target, opts] of bodyStamps) {
        if (!stampPlacer.emitStamp(stamps!, placer, "body", text, target, opts)) throw new Error(`${carId}: no clear place for the "${text}" stamp`);
      }
      stampPlacer.emitStamp(stamps!, placer, "rear", "REAR WING", at(env, "rear", 0, 0.88, -2.35), {
        startFontSize: 36,
        minFontSize: 22,
        searchRadiusX: 80,
        searchRadiusY: 90,
        mask: "rearWingRear",
        minCoverage: 0.95,
        maxSeamRatio: 0.3,
      });
      stampPlacer.emitStamp(stamps!, placer, "front", "FRONT", at(env, "front", 0, 0.3, 2.5), {
        startFontSize: 30,
        minFontSize: 18,
        searchRadiusX: 40,
        searchRadiusY: 50,
        minCoverage: 0.88,
      });
    }

    placePill("body", [`${name} · BODY, UNFOLDED`], ["tl", "bl", "tr", "br"], 30, 18);
    placeArrow("body", 1, "FRONT", [[b.x + 1500, b.y + 12], [b.x + 1500, b.y + b.h - 68], [b.x + 300, b.y + 12]]);
    placePill("body", [["↑ LEFT SIDE", "TEXT UPSIDE DOWN"], "↑ LEFT SIDE: TEXT UPSIDE DOWN"], ["tr", "tc", "tl"], 24, 15);
    placePill("body", [["↓ RIGHT SIDE", "TEXT UPRIGHT"], "↓ RIGHT SIDE: TEXT UPRIGHT"], ["br", "bc", "bl"], 24, 15);
    if (hasClampedEdges) {
      placePill(
        "body",
        ["HATCHED EDGE: THE COLOUR HERE STRETCHES ONTO PARTS BEYOND IT", ["HATCHED EDGE: THE COLOUR HERE", "STRETCHES ONTO PARTS BEYOND IT"]],
        ["bl", "tl", "bc"],
        22,
        15
      );
    }

    placePill("sideLeft", [["LEFT SIDE", "ABOVE THE BODY"], "LEFT SIDE, ABOVE THE BODY"], ["tl", "bl", "tr"], 22, 14);
    placeArrow("sideLeft", -1, "FRONT", [[P.sideLeft.x + 260, P.sideLeft.y + 8], [P.sideLeft.x + 100, P.sideLeft.y + 8]]);
    placePill("sideRight", [["RIGHT SIDE", "ABOVE THE BODY"], "RIGHT SIDE, ABOVE THE BODY"], ["tr", "br", "tl"], 22, 14);
    placeArrow("sideRight", 1, "FRONT", [[P.sideRight.x + P.sideRight.w - 480, P.sideRight.y + 8], [P.sideRight.x + P.sideRight.w - 260, P.sideRight.y + 8]]);

    placePill("rear", ["REAR (SEEN FROM BEHIND)", "REAR"], ["bl", "tl", "br", "tr"], 24, 16);
    placePill("rear", ["L ←  |  → R", "L ← | → R"], ["br", "tr", "bl", "tl"], 24, 16);
    const placedFront = placePill(
      "front",
      ["FRONT (SEEN FROM THE FRONT)", ["FRONT", "(SEEN FROM THE FRONT)"], ["FRONT", "(SEEN FROM", "THE FRONT)"]],
      ["tl", "tr", "bl", "br"],
      22,
      10
    );
    if (!placedFront) throw new Error(`${carId}: failed to place FRONT (SEEN FROM THE FRONT) pill`);
    placePill("front", ["R ← | → L"], ["tr", "tl", "br", "bl"], 20, 14);
    placePill("fwEndplateLeft", [["FW ENDPLATE L", "← FRONT"], "FW ENDPLATE L ←"], ["tl", "bl"], 20, 14);
    placePill("fwEndplateRight", [["FW ENDPLATE R", "FRONT →"], "FW ENDPLATE R →"], ["tr", "br"], 20, 14);

    for (const pid of ["body", "sideLeft", "sideRight"] as const) {
      const { fx, rx } = axles.get(pid)!;
      placeAxleLabel(pid, "FRONT AXLE", fx, pid === "sideLeft" ? "right" : "left");
      placeAxleLabel(pid, "REAR AXLE", rx, pid === "sideLeft" ? "left" : "right");
    }
    const centreTargets: [number, number][] = [
      [b.x + 980, centreY - 14],
      [b.x + 190, centreY - 34],
      [b.x + 1900, centreY - 34],
      [b.x + 190, centreY + 12],
    ];
    if (!placeRefText("body", "CENTRE LINE", centreTargets, { startFontSize: 20, minFontSize: 14, yRange: [centreY - 80, centreY + 80] })) {
      placeRefText("body", "CENTRE LINE", [[b.x + 190, centreY - 100], [b.x + 190, centreY + 80]], { startFontSize: 18, minFontSize: 14 });
    }
  }

  chrome.push("</svg>");
  stamps?.push("</svg>");
  labels.push("</svg>");
  return {
    chromeSvg: chrome.join("\n"),
    stampsSvg: stamps ? stamps.join("\n") : null,
    labelsSvg: labels.join("\n"),
    placedStamps: stampPlacer?.placedRecords ?? [],
  };
}

async function generate(carId: CarId): Promise<void> {
  const target = LIVERY_TEMPLATE_TARGETS.find((t) => t.id === carId);
  if (!target) throw new Error(`${carId}: no template target`);
  const { triangles, frontAxleZ, rearAxleZ } = await loadPaintGeometry(target, join(ROOT, "public/cars", target.glbRelPath));
  const env = decodeF1UnfoldEnvelope(readFileSync(join(ROOT, "public", F1_UNFOLD_ENVELOPE_FILES[carId])));
  const masks = rasterizeUnfolded(env, triangles);
  const { fillMask, meshEdges, featureEdges, silhouette, hatchBand, labelBlockedMask, stampSurface, clampedEdgePixels } = masks;

  const templateRgba = Buffer.alloc(SIZE * SIZE * 4);
  const overlayRgba = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const idx = y * SIZE + x;
      const o = idx * 4;
      const fill = fillMask[idx];
      const hatched = hatchBand[idx];
      const feat = featureEdges[idx];
      let r = 203, g = 213, bl = 225;
      if (fill === 1) {
        r = 226; g = 232; bl = 240;
      } else if (fill === 2) {
        r = 244; g = 247; bl = 251;
      }
      if (hatched) {
        if ((x + y) % 14 < 6) {
          r = 30; g = 41; bl = 59;
        } else {
          r = 245; g = 208; bl = 88;
        }
      }
      if (meshEdges[idx] && !hatched) {
        r = Math.round(r * 0.84 + 100 * 0.16);
        g = Math.round(g * 0.84 + 116 * 0.16);
        bl = Math.round(bl * 0.84 + 139 * 0.16);
      }
      if (feat === 1) {
        r = 51; g = 65; bl = 85;
      } else if (feat === 2 || silhouette[idx]) {
        r = 15; g = 23; bl = 42;
      }
      templateRgba[o] = r;
      templateRgba[o + 1] = g;
      templateRgba[o + 2] = bl;
      templateRgba[o + 3] = 255;

      if (silhouette[idx] || feat === 2) {
        overlayRgba[o] = 15; overlayRgba[o + 1] = 23; overlayRgba[o + 2] = 42; overlayRgba[o + 3] = 230;
      } else if (feat === 1) {
        overlayRgba[o] = 30; overlayRgba[o + 1] = 41; overlayRgba[o + 2] = 59; overlayRgba[o + 3] = 150;
      } else if (hatched && (x + y) % 14 < 5) {
        overlayRgba[o] = 15; overlayRgba[o + 1] = 23; overlayRgba[o + 2] = 42; overlayRgba[o + 3] = 180;
      } else if (meshEdges[idx]) {
        overlayRgba[o] = 71; overlayRgba[o + 1] = 85; overlayRgba[o + 2] = 105; overlayRgba[o + 3] = 55;
      }
    }
  }

  const hasClamped = clampedEdgePixels > 0;
  const templateLayers = buildVectorLayers(carId, env, frontAxleZ, rearAxleZ, labelBlockedMask, false, hasClamped, stampSurface);
  const overlayLayers = buildVectorLayers(carId, env, frontAxleZ, rearAxleZ, labelBlockedMask, true, hasClamped);
  const panelRects = F1_UNFOLD_PANEL_IDS.map((pid) => [pid, P[pid]] as const);
  const templateLabels = Buffer.from(templateLayers.labelsSvg);
  const overlayLabels = Buffer.from(overlayLayers.labelsSvg);
  await assertLabelsOffPaintedGeometry(`${carId} unfolded`, "template", templateLabels, labelBlockedMask, panelRects);
  await assertLabelsOffPaintedGeometry(`${carId} unfolded`, "overlay", overlayLabels, labelBlockedMask, panelRects);

  const outDir = join(OUT_ROOT, carId);
  mkdirSync(outDir, { recursive: true });
  const templatePath = join(outDir, `${carId}-unfolded-template.png`);
  const overlayPath = join(outDir, `${carId}-unfolded-overlay.png`);
  const previewPath = join(outDir, `${carId}-unfolded-preview.webp`);

  const composites: OverlayOptions[] = [{ input: Buffer.from(templateLayers.chromeSvg), top: 0, left: 0 }];
  if (templateLayers.stampsSvg) composites.push({ input: Buffer.from(templateLayers.stampsSvg), top: 0, left: 0 });
  composites.push({ input: templateLabels, top: 0, left: 0 });
  const templatePng = await sharp(templateRgba, { raw: { width: SIZE, height: SIZE, channels: 4 } })
    .composite(composites)
    .flatten({ background: { r: 203, g: 213, b: 225 } })
    .png({ palette: true, compressionLevel: 9, effort: 10, colors: 64 })
    .toBuffer();
  writeFileSync(templatePath, templatePng);
  writeFileSync(previewPath, await sharp(templatePng).resize(640, 640, { kernel: "lanczos3" }).webp({ quality: 84 }).toBuffer());
  const overlayPng = await sharp(overlayRgba, { raw: { width: SIZE, height: SIZE, channels: 4 } })
    .composite([
      { input: Buffer.from(overlayLayers.chromeSvg), top: 0, left: 0 },
      { input: overlayLabels, top: 0, left: 0 },
    ])
    .png({ palette: true, compressionLevel: 9, effort: 10, colors: 32 })
    .toBuffer();
  writeFileSync(overlayPath, overlayPng);

  const kb = (p: string) => `${(statSync(p).size / 1024).toFixed(1)} KB`;
  console.log(`\n=== ${carId} unfolded ===`);
  console.log(`  paint tris: ${triangles.length}; clamped-edge hatch px: ${clampedEdgePixels}`);
  console.log(`  stamps: ${templateLayers.placedStamps.map((s) => `${s.pid}:${s.text}@(${s.x},${s.y},fs${s.fontSize})`).join(", ")}`);
  console.log(`  wrote ${templatePath} (${kb(templatePath)}), ${overlayPath} (${kb(overlayPath)}), ${previewPath} (${kb(previewPath)})`);
}

async function main(): Promise<void> {
  const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  for (const carId of ["lc26", "lc25"] as const) {
    if (only.length && !only.includes(carId)) continue;
    await generate(carId);
  }
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : err);
  process.exit(1);
});
