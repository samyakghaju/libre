/**
 * Builds a flat street circuit from a real-world route: a closed line of latitude/longitude points traced along real
 * roads. Writes `public/tracks/<id>/track_data.json` and lists the circuit in `public/tracks/index.json`. No 3D model
 * is emitted, so the game draws the circuit with its procedural stand-in (road, start line, barriers) until a model is
 * added.
 *
 * The route comes from one of:
 *   - the config's `route` file (GeoJSON, KML from Google My Maps / Google Earth, or GPX), or
 *   - `--fetch`: the config's `waypoints`, joined along real roads by the OpenStreetMap routing service
 *     (routing.openstreetmap.de, OSM data © OpenStreetMap contributors, ODbL), saved to the `route` file.
 *
 *   npx tsx scripts/tracks/build-street-circuit.ts scripts/tracks/nepal/kathmandu.json [--fetch] [--route my.kml]
 *
 * The line is cleaned (out-and-back spurs cut), smoothed to a drivable minimum corner radius, resampled every 5 m and
 * given a start line on its longest straight, 20 grid slots, sectors, numbered corners (named after the nearest
 * landmark in the config), kerbs, barriers kept clear of nearby stretches, DRS zones, TV cameras and a racing line.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SAMPLE_SPACING_M = 5;
const LAT_PROFILE_OFFSETS = [-12, -8, -5, -2.5, 0, 2.5, 5, 8, 12];
const GRID_SLOTS = 20;
const GRID_SPACING_M = 8;
const GRID_POLE_BACK_M = 6;
const GRID_LATERAL_M = 2.8;
/** Tightest corner radius left after smoothing (m): real street junctions are ~5 m, far too tight for a race car */
const MIN_RADIUS_M = 16;
const DEG = Math.PI / 180;

type Config = {
  id: string;
  name: string;
  layout: string;
  country: string;
  city: string;
  description: string;
  baseAltitudeM: number;
  roadWidthM: number;
  /** OSM routing profile for `--fetch`: "car" follows one-way streets, "foot" ignores them */
  profile?: "car" | "foot";
  waypoints?: [number, number][];
  route: string;
  /**
   * A one-way sprint stage instead of a lap: the route is the timed run from its first point (the start line) to its
   * last (the finish). The road is carried on straight for `preStartM` behind the start (room for the grid) and
   * `runOutM` past the finish, and a stretch with no road (`pointToPoint` in track-data.ts) closes it into the loop
   * the game works on, routed round the course at least `deadLegClearM` from it.
   */
  pointToPoint?: boolean;
  preStartM?: number;
  runOutM?: number;
  deadLegClearM?: number;
  landmarks?: { name: string; lat: number; lon: number }[];
};

type V2 = { x: number; z: number };

const round = (n: number, dp = 3): number => {
  const f = 10 ** dp;
  const v = Math.round(n * f) / f;
  return Object.is(v, -0) ? 0 : v;
};
const wrap = (i: number, n: number): number => ((i % n) + n) % n;
const dist = (a: V2, b: V2): number => Math.hypot(a.x - b.x, a.z - b.z);

// ---------------------------------------------------------------- route input

async function fetchRoute(cfg: Config): Promise<[number, number][]> {
  if (!cfg.waypoints || cfg.waypoints.length < 3) throw new Error("--fetch needs at least 3 `waypoints` ([lat, lon]) in the config");
  const wps = [...cfg.waypoints, cfg.waypoints[0]];
  const coords = wps.map(([lat, lon]) => `${lon},${lat}`).join(";");
  const base = `https://routing.openstreetmap.de/routed-${cfg.profile ?? "car"}`;
  const url = `${base}/route/v1/driving/${coords}?overview=full&geometries=geojson&continue_straight=true`;
  const res = await fetch(url, { headers: { "User-Agent": "nepal-racing-trackgen/0.1" } });
  if (!res.ok) throw new Error(`Routing failed: HTTP ${res.status}`);
  const body = (await res.json()) as { routes?: { geometry: { coordinates: [number, number][] } }[] };
  const line = body.routes?.[0]?.geometry.coordinates;
  if (!line) throw new Error("Routing returned no route");
  return line;
}

/** [lon, lat] points from a GeoJSON, KML or GPX file */
function readRoute(file: string): [number, number][] {
  const text = readFileSync(file, "utf8");
  const ext = path.extname(file).toLowerCase();
  if (ext === ".kml") {
    // Google My Maps / Google Earth: the longest <LineString><coordinates>lon,lat[,alt] ...</coordinates>
    const blocks = [...text.matchAll(/<LineString[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/g)].map((m) =>
      m[1].trim().split(/\s+/).map((t) => t.split(",").map(Number) as [number, number])
    );
    if (!blocks.length) throw new Error(`${file}: no <LineString> in the KML (draw the route as a line, not as points)`);
    return blocks.sort((a, b) => b.length - a.length)[0];
  }
  if (ext === ".gpx") {
    const pts = [...text.matchAll(/<(?:trkpt|rtept)\s+([^>]*)>/g)].map((m) => {
      const lat = Number(/lat="([^"]+)"/.exec(m[1])?.[1]);
      const lon = Number(/lon="([^"]+)"/.exec(m[1])?.[1]);
      return [lon, lat] as [number, number];
    });
    if (pts.length < 3) throw new Error(`${file}: no track or route points in the GPX`);
    return pts;
  }
  const json = JSON.parse(text);
  const geoms: { type: string; coordinates: unknown }[] =
    json.type === "FeatureCollection" ? json.features.map((f: { geometry: unknown }) => f.geometry) : json.type === "Feature" ? [json.geometry] : [json];
  const lines: [number, number][][] = [];
  for (const g of geoms) {
    if (g.type === "LineString") lines.push(g.coordinates as [number, number][]);
    if (g.type === "MultiLineString") lines.push(...(g.coordinates as [number, number][][]));
  }
  if (!lines.length) throw new Error(`${file}: no LineString in the GeoJSON`);
  return lines.sort((a, b) => b.length - a.length)[0];
}

// ---------------------------------------------------------------- geometry

/** Local metres: x east, z south (the game's heading 0 is +X, positive turns rotate toward +Z) */
function project(line: [number, number][]) {
  const lat0 = line.reduce((a, p) => a + p[1], 0) / line.length;
  const lon0 = line.reduce((a, p) => a + p[0], 0) / line.length;
  const mx = 111320 * Math.cos(lat0 * DEG);
  const my = 110540;
  const pts = line.map(([lon, lat]) => ({ x: (lon - lon0) * mx, z: -(lat - lat0) * my }));
  const toLatLon = (p: V2) => ({ lat: lat0 - p.z / my, lon: lon0 + p.x / mx });
  const fromLatLon = (lat: number, lon: number): V2 => ({ x: (lon - lon0) * mx, z: -(lat - lat0) * my });
  return { pts, toLatLon, fromLatLon };
}

/** Uniform resample of a closed polyline every ~`step` m */
function resampleClosed(pts: V2[], step: number): V2[] {
  const loop = [...pts, pts[0]];
  const cum = [0];
  for (let i = 1; i < loop.length; i++) cum.push(cum[i - 1] + dist(loop[i], loop[i - 1]));
  const L = cum[cum.length - 1];
  const n = Math.max(8, Math.round(L / step));
  const out: V2[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = (i * L) / n;
    while (cum[j + 1] < s) j++;
    const t = (s - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    out.push({ x: loop[j].x + (loop[j + 1].x - loop[j].x) * t, z: loop[j].z + (loop[j + 1].z - loop[j].z) * t });
  }
  return out;
}

const loopLength = (pts: V2[]): number => pts.reduce((a, p, i) => a + dist(p, pts[(i + 1) % pts.length]), 0);

/**
 * Cuts out-and-back spurs and little loops: wherever the line comes back within a few metres of where it was, having
 * gone somewhere and returned (a waypoint just off the main road, a lap of a roundabout), the detour is dropped.
 */
function removeSpurs(pts: V2[]): V2[] {
  let p = resampleClosed(pts, 2);
  for (let pass = 0; pass < 2; pass++) {
    let changed = true;
    while (changed) {
      changed = false;
      const n = p.length;
      outer: for (let i = 0; i < n; i++) {
        // Look up to 600 m ahead for a return to this point
        for (let k = 15; k < Math.min(300, n / 3); k++) {
          const j = (i + k) % n;
          if (dist(p[i], p[j]) < 7) {
            const keep: V2[] = [];
            for (let m = 0; m < n; m++) {
              const off = wrap(m - i, n);
              if (off === 0 || off >= k) keep.push(p[m]);
            }
            p = resampleClosed(keep, 2);
            changed = true;
            break outer;
          }
        }
      }
    }
    // Second pass from the other side of the loop, in case a spur straddled the seam
    p = [...p.slice(p.length >> 1), ...p.slice(0, p.length >> 1)];
  }
  return p;
}

/** The same for an open route (a sprint stage): detours that come back to where they left are cut */
function removeSpursOpen(pts: V2[]): V2[] {
  let p = resampleOpen(pts, 2);
  for (let changed = true; changed; ) {
    changed = false;
    outer: for (let i = 0; i < p.length; i++) {
      for (let k = 15; k < 300 && i + k < p.length; k++) {
        if (dist(p[i], p[i + k]) < 7) {
          p = resampleOpen([...p.slice(0, i + 1), ...p.slice(i + k)], 2);
          changed = true;
          break outer;
        }
      }
    }
  }
  return p;
}

/** Signed curvature (1/m, + right) of a closed polyline, by the turning angle over a centred chord */
function curvatures(p: V2[], span = 2): number[] {
  const n = p.length;
  return p.map((_, i) => {
    const a = p[wrap(i - span, n)];
    const b = p[i];
    const c = p[wrap(i + span, n)];
    const t1 = Math.atan2(b.z - a.z, b.x - a.x);
    const t2 = Math.atan2(c.z - b.z, c.x - b.x);
    let d = t2 - t1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d / (0.5 * (dist(a, b) + dist(b, c)));
  });
}

/** Smooths the line until no corner is tighter than MIN_RADIUS_M (Laplacian, then local passes on tight spots) */
function smoothLine(pts: V2[]): V2[] {
  let p = resampleClosed(pts, 1);
  const lap = (q: V2[], w: Float64Array | null, alpha: number): V2[] => {
    const n = q.length;
    return q.map((pt, i) => {
      const a = q[wrap(i - 1, n)];
      const b = q[wrap(i + 1, n)];
      const f = alpha * (w ? w[i] : 1);
      return { x: pt.x + f * ((a.x + b.x) / 2 - pt.x), z: pt.z + f * ((a.z + b.z) / 2 - pt.z) };
    });
  };
  for (let i = 0; i < 80; i++) p = lap(p, null, 0.5);
  for (let iter = 0; iter < 400; iter++) {
    if (iter % 40 === 0) p = resampleClosed(p, 1);
    const k = curvatures(p, 3);
    const n = p.length;
    const w = new Float64Array(n);
    let tight = 0;
    k.forEach((ki, i) => {
      if (Math.abs(ki) > 1 / MIN_RADIUS_M) {
        tight++;
        for (let d = -20; d <= 20; d++) w[wrap(i + d, n)] = 1;
      }
    });
    if (!tight) break;
    for (let s = 0; s < 10; s++) p = lap(p, w, 0.5);
  }
  return p;
}

// ---------------------------------------------------------------- point-to-point

const norm = (v: V2): V2 => {
  const l = Math.hypot(v.x, v.z) || 1;
  return { x: v.x / l, z: v.z / l };
};
const add = (a: V2, b: V2, k = 1): V2 => ({ x: a.x + b.x * k, z: a.z + b.z * k });

/** Points every `step` m along an open polyline */
function resampleOpen(pts: V2[], step: number): V2[] {
  const out: V2[] = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = dist(a, b);
    let u = step - carry;
    while (u <= d) {
      out.push(add(a, { x: b.x - a.x, z: b.z - a.z }, u / d));
      u += step;
    }
    carry = d - (u - step);
  }
  return out;
}

/**
 * The stretch with no road that closes a sprint stage into a loop: on from the road's end, out to a box round the
 * whole course `clearM` beyond it, along the box and back in to the road's start. Of the 32 ways round (an edge of
 * the box out, an edge in, either way along it) the one passing farthest from the road is kept.
 */
function deadLeg(road: V2[], lead: number, clearM: number): { leg: V2[]; clear: number } {
  const E = road[road.length - 1];
  const S = road[0];
  const tE = norm({ x: E.x - road[road.length - 9].x, z: E.z - road[road.length - 9].z });
  const tS = norm({ x: road[8].x - S.x, z: road[8].z - S.z });
  const a = add(E, tE, lead);
  const b = add(S, tS, -lead);
  const x0 = Math.min(...road.map((q) => q.x)) - clearM;
  const x1 = Math.max(...road.map((q) => q.x)) + clearM;
  const z0 = Math.min(...road.map((q) => q.z)) - clearM;
  const z1 = Math.max(...road.map((q) => q.z)) + clearM;
  // Box corners in order round it, and each edge as [corner i, corner i+1]
  const C: V2[] = [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }];
  const onEdge = (p: V2, e: number): V2 => {
    const A = C[e];
    const B = C[(e + 1) % 4];
    return { x: A.x === B.x ? A.x : Math.max(Math.min(p.x, Math.max(A.x, B.x)), Math.min(A.x, B.x)), z: A.z === B.z ? A.z : Math.max(Math.min(p.z, Math.max(A.z, B.z)), Math.min(A.z, B.z)) };
  };
  const roadPts = resampleOpen(road, 10);
  const clearance = (path: V2[]): number => {
    const pts = resampleOpen(path, 10);
    let worst = Infinity;
    pts.forEach((q, i) => {
      if (i * 10 < lead + 40 || (pts.length - 1 - i) * 10 < lead + 40) return;
      for (const r of roadPts) worst = Math.min(worst, dist(q, r));
    });
    return worst;
  };
  let best: { leg: V2[]; clear: number } | null = null;
  for (let eo = 0; eo < 4; eo++) {
    for (let ei = 0; ei < 4; ei++) {
      for (const dir of [1, -1]) {
        const corners: V2[] = [];
        let e = eo;
        for (let guard = 0; e !== ei && guard < 4; guard++) {
          corners.push(dir === 1 ? C[(e + 1) % 4] : C[e]);
          e = wrap(e + dir, 4);
        }
        const leg = [a, onEdge(a, eo), ...corners, onEdge(b, ei), b];
        const clear = clearance([E, ...leg, S]);
        if (!best || clear > best.clear) best = { leg, clear };
      }
    }
  }
  return best!;
}

/** A sprint stage's road (run plus straight lead-in and run-out) closed by a dead leg, and where its marks are */
function p2pLoop(run: V2[], cfg: Config) {
  const pre = cfg.preStartM ?? 200;
  const out = cfg.runOutM ?? 200;
  const r = resampleOpen(run, 2);
  const tS = norm({ x: r[15].x - r[0].x, z: r[15].z - r[0].z });
  const tE = norm({ x: r[r.length - 1].x - r[r.length - 16].x, z: r[r.length - 1].z - r[r.length - 16].z });
  const before = Array.from({ length: Math.round(pre / 2) }, (_, i) => add(r[0], tS, -(pre - i * 2)));
  const after = Array.from({ length: Math.round(out / 2) }, (_, i) => add(r[r.length - 1], tE, (i + 1) * 2));
  const road = [...before, ...r, ...after];
  const { leg, clear } = deadLeg(road, 80, cfg.deadLegClearM ?? 250);
  if (clear < 60) throw new Error(`The stretch closing the stage passes ${clear.toFixed(0)} m from its road: raise deadLegClearM`);
  return {
    loop: [...road, ...leg],
    marks: { begin: road[0], start: r[0], finish: r[r.length - 1], end: road[road.length - 1] },
    clear,
  };
}

// ---------------------------------------------------------------- racing line and speeds (as build-test-pad.ts)

function computeRacingLine(samples: { k: number }[], maxOffsetM: number[]): number[] {
  const n = samples.length;
  const ds = SAMPLE_SPACING_M;
  const ro = new Float64Array(n);
  const reg = 2e-6;
  const step = 0.08 * ds ** 4;
  const grad = new Float64Array(n);
  const kLine = new Float64Array(n);
  const invDs2 = 1 / (ds * ds);
  for (let iter = 0; iter < 2000; iter++) {
    for (let i = 0; i < n; i++) kLine[i] = samples[i].k - (ro[(i + 1) % n] - 2 * ro[i] + ro[wrap(i - 1, n)]) * invDs2;
    for (let i = 0; i < n; i++) grad[i] = 2 * (-kLine[wrap(i - 1, n)] + 2 * kLine[i] - kLine[(i + 1) % n]) * invDs2 + 2 * reg * ro[i];
    for (let i = 0; i < n; i++) ro[i] = Math.max(-maxOffsetM[i], Math.min(maxOffsetM[i], ro[i] - step * grad[i]));
  }
  const tmp = new Float64Array(n);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < n; i++) tmp[i] = 0.25 * ro[wrap(i - 1, n)] + 0.5 * ro[i] + 0.25 * ro[(i + 1) % n];
    for (let i = 0; i < n; i++) ro[i] = Math.max(-maxOffsetM[i], Math.min(maxOffsetM[i], tmp[i]));
  }
  return Array.from(ro);
}

function computeSpeedProfile(line: V2[]): { vKmh: number[]; gas: number[]; brk: number[] } {
  const n = line.length;
  const ds = SAMPLE_SPACING_M;
  const vMaxMs = 92;
  const k = curvatures(line, 2);
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const ki = Math.abs(k[i]);
    if (ki < 1e-4) v[i] = vMaxMs;
    else {
      let vi = Math.sqrt(18 / ki);
      for (let it = 0; it < 4; it++) vi = Math.min(vMaxMs, Math.sqrt((18.5 + 0.0042 * vi * vi) / ki));
      v[i] = vi;
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const aLong = Math.max(1.5, 13.5 * (1 - (v[i] / vMaxMs) ** 1.6));
      v[(i + 1) % n] = Math.min(v[(i + 1) % n], Math.sqrt(v[i] ** 2 + 2 * aLong * ds));
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const aBrk = 22 + 0.0045 * v[i] ** 2;
      v[wrap(i - 1, n)] = Math.min(v[wrap(i - 1, n)], Math.sqrt(v[i] ** 2 + 2 * aBrk * ds));
    }
  }
  const vKmh: number[] = [];
  const gas: number[] = [];
  const brk: number[] = [];
  for (let i = 0; i < n; i++) {
    const dv = v[(i + 1) % n] - v[i];
    vKmh.push(round(v[i] * 3.6, 1));
    if (dv < -0.35) (gas.push(0), brk.push(1));
    else if (dv < 0.05 && v[i] < vMaxMs - 2) (gas.push(0.5), brk.push(0));
    else (gas.push(1), brk.push(0));
  }
  return { vKmh, gas, brk };
}

const estimateGear = (kmh: number): number =>
  kmh < 85 ? 2 : kmh < 125 ? 3 : kmh < 165 ? 4 : kmh < 210 ? 5 : kmh < 255 ? 6 : kmh < 295 ? 7 : 8;

// ---------------------------------------------------------------- build

/** Runs of consecutive samples (on a loop) where `pred` holds: [start, length] */
function runs(n: number, pred: (i: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  if ([...Array(n).keys()].every(pred)) return [[0, n]];
  let first = 0;
  while (pred(first)) first++;
  for (let off = 0; off < n; ) {
    const i = (first + off) % n;
    if (pred(i)) {
      let len = 0;
      while (len < n && pred((i + len) % n)) len++;
      out.push([i, len]);
      off += len;
    } else off++;
  }
  return out;
}

function build(cfg: Config, line: [number, number][]) {
  const HALF_W = cfg.roadWidthM / 2;
  const { pts: projected, fromLatLon } = project(line);
  const P2P = !!cfg.pointToPoint;
  let raw = projected;
  let marks: { begin: V2; start: V2; finish: V2; end: V2 } | null = null;
  let legClear = Infinity;
  if (P2P) {
    // Spurs come out of the run first (the dead leg is laid round what is left)
    const run = removeSpursOpen(projected);
    const built = p2pLoop(run, cfg);
    raw = built.loop;
    marks = built.marks;
    legClear = built.clear;
  }
  const cleaned = P2P ? raw : removeSpurs(raw);
  const smooth = smoothLine(cleaned);

  // Exactly 5 m spacing: resample, then scale about the centroid so the lap is a whole number of samples
  const L0 = loopLength(smooth);
  const N = Math.round(L0 / SAMPLE_SPACING_M);
  let p = resampleClosed(smooth, L0 / N);
  const cx = p.reduce((a, q) => a + q.x, 0) / N;
  const cz = p.reduce((a, q) => a + q.z, 0) / N;
  const scale = (N * SAMPLE_SPACING_M) / loopLength(p);
  const xf = (q: V2): V2 => ({ x: cx + (q.x - cx) * scale, z: cz + (q.z - cz) * scale });
  p = p.map(xf);
  const L = N * SAMPLE_SPACING_M;
  const nearestIdx = (q: V2): number => {
    let bi = 0;
    p.forEach((r, i) => {
      if (dist(r, q) < dist(p[bi], q)) bi = i;
    });
    return bi;
  };

  // Curvature, lightly smoothed
  let k = curvatures(p, 2);
  for (let pass = 0; pass < 3; pass++) k = k.map((_, i) => 0.25 * k[wrap(i - 1, N)] + 0.5 * k[i] + 0.25 * k[(i + 1) % N]);

  // Start line: a sprint stage's own; a circuit's on its longest straight, with room for the grid behind it
  let startIdx: number;
  if (marks) startIdx = nearestIdx(xf(marks.start));
  else {
    const straight = (thr: number) => runs(N, (i) => Math.abs(k[i]) < thr).sort((a, b) => b[1] - a[1]);
    let main = straight(1 / 400)[0];
    if (!main || main[1] * SAMPLE_SPACING_M < 220) main = straight(1 / 200)[0];
    if (!main) throw new Error("No straight on the route to put the start line and grid on");
    const backSamples = Math.min(main[1] - 4, Math.ceil(200 / SAMPLE_SPACING_M));
    startIdx = (main[0] + backSamples) % N;
    if (backSamples * SAMPLE_SPACING_M < 160) console.warn(`  ! longest straight is ${main[1] * 5} m: the back of the grid sits in a corner`);
  }
  // A sprint stage's marks, m from the start line (finish, end of its road, beginning of its road)
  const p2p = marks
    ? {
        finishS: wrap(nearestIdx(xf(marks.finish)) - startIdx, N) * SAMPLE_SPACING_M,
        endS: wrap(nearestIdx(xf(marks.end)) - startIdx, N) * SAMPLE_SPACING_M,
        startS: wrap(nearestIdx(xf(marks.begin)) - startIdx, N) * SAMPLE_SPACING_M,
      }
    : null;
  const dead = (i: number): boolean => !!p2p && i * SAMPLE_SPACING_M > p2p.endS && i * SAMPLE_SPACING_M < p2p.startS;
  const onRun = (i: number): boolean => !p2p || i * SAMPLE_SPACING_M <= p2p.finishS + 20;
  const runLen = p2p ? p2p.finishS : N * SAMPLE_SPACING_M;
  p = [...p.slice(startIdx), ...p.slice(0, startIdx)];
  k = [...k.slice(startIdx), ...k.slice(0, startIdx)];

  // Frame: tangent and horizontal right vector
  const frame = p.map((q, i) => {
    const a = p[wrap(i - 1, N)];
    const b = p[(i + 1) % N];
    const tl = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const tx = (b.x - a.x) / tl;
    const tz = (b.z - a.z) / tl;
    return { s: i * SAMPLE_SPACING_M, x: q.x - p[0].x, z: q.z - p[0].z, tx, tz, rx: -tz, rz: tx, k: k[i] };
  });

  // Direction: signed area in north-up coordinates (z points south)
  const area = frame.reduce((a, q, i) => {
    const r = frame[(i + 1) % N];
    return a + (q.x * -r.z - r.x * -q.z);
  }, 0);
  const direction = area < 0 ? "clockwise" : "anticlockwise";

  // Clearance to other stretches of the lap, each side: barriers stop halfway to the neighbouring road
  const clearL = new Float64Array(N).fill(Infinity);
  const clearR = new Float64Array(N).fill(Infinity);
  let minGap = Infinity;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const lapGap = Math.min(wrap(j - i, N), wrap(i - j, N)) * SAMPLE_SPACING_M;
      if (lapGap < 80) continue;
      const dx = frame[j].x - frame[i].x;
      const dz = frame[j].z - frame[i].z;
      const d = Math.hypot(dx, dz);
      if (d < minGap && !dead(i) && !dead(j)) minGap = d;
      const side = dx * frame[i].rx + dz * frame[i].rz;
      if (side >= 0) clearR[i] = Math.min(clearR[i], d);
      else clearL[i] = Math.min(clearL[i], d);
    }
  }
  if (minGap < cfg.roadWidthM + 2) {
    throw new Error(`Two parts of the lap pass ${minGap.toFixed(1)} m apart (road ${cfg.roadWidthM} m): the route crosses or runs alongside itself`);
  }

  // Street circuit barriers: 3 m of run-off, tucked in on tight insides and halfway to any neighbouring stretch
  const STREET_WALL = HALF_W + 3;
  const wallFor = (clear: number, inside: boolean, ki: number) => {
    let w = STREET_WALL;
    if (inside && Math.abs(ki) > 1e-4) w = Math.min(w, Math.max(HALF_W + 1, 0.65 / Math.abs(ki)));
    return Math.max(HALF_W + 0.6, Math.min(w, clear / 2 - 0.5));
  };
  const smoothArr = (arr: Float64Array) => {
    let out = Array.from(arr);
    for (let pass = 0; pass < 4; pass++) out = out.map((_, i) => Math.min(arr[i], 0.25 * out[wrap(i - 1, N)] + 0.5 * out[i] + 0.25 * out[(i + 1) % N]));
    return out;
  };
  const wallL = smoothArr(Float64Array.from(frame, (q, i) => (dead(i) ? STREET_WALL : wallFor(clearL[i], q.k < 0, q.k))));
  const wallR = smoothArr(Float64Array.from(frame, (q, i) => (dead(i) ? STREET_WALL : wallFor(clearR[i], q.k > 0, q.k))));

  // Racing line and speeds
  const maxOff = frame.map(() => HALF_W - 2.0);
  const ro = computeRacingLine(frame, maxOff);
  const linePts = frame.map((q, i) => ({ x: q.x + q.rx * ro[i], z: q.z + q.rz * ro[i] }));
  const { vKmh, gas, brk } = computeSpeedProfile(linePts);

  // Corners: stretches tighter than R 150 m turning at least 25 degrees
  const landmarks = (cfg.landmarks ?? []).map((m) => {
    const q = fromLatLon(m.lat, m.lon);
    return { name: m.name, x: q.x - p[0].x, z: q.z - p[0].z };
  });
  const cornerRuns = runs(N, (i) => Math.abs(frame[i].k) > 1 / 150 && Math.abs(frame[i].k) > 0);
  // Merge runs of the same sign separated by a short gap
  type Corner = { start: number; len: number };
  const corners: Corner[] = [];
  for (const [s0, len] of cornerRuns.sort((a, b) => a[0] - b[0])) {
    const last = corners[corners.length - 1];
    const sign = Math.sign(frame[s0].k);
    if (last && s0 - (last.start + last.len) <= 2 && Math.sign(frame[last.start].k) === sign) last.len = s0 + len - last.start;
    else corners.push({ start: s0, len });
  }
  const turnList = corners
    .map((c) => {
      let angle = 0;
      let apex = c.start;
      for (let d = 0; d < c.len; d++) {
        const i = (c.start + d) % N;
        angle += frame[i].k * SAMPLE_SPACING_M;
        if (Math.abs(frame[i].k) > Math.abs(frame[apex].k)) apex = i;
      }
      return { ...c, angle: angle / DEG, apex };
    })
    .filter((c) => Math.abs(c.angle) >= 25 && onRun(c.apex) && !dead(c.apex))
    .sort((a, b) => a.apex - b.apex);
  const turnAt = new Int32Array(N);
  turnList.forEach((t, ti) => {
    for (let d = 0; d < t.len; d++) turnAt[(t.start + d) % N] = ti + 1;
  });

  // Sectors split near a third and two thirds of the lap, moved onto a straight
  const onStraight = (i: number) => turnAt[wrap(i, N)] === 0;
  const near = (target: number) => {
    for (let d = 0; d < N / 6; d++) {
      if (onStraight(target + d)) return wrap(target + d, N);
      if (onStraight(target - d)) return wrap(target - d, N);
    }
    return wrap(target, N);
  };
  const runN = Math.round(runLen / SAMPLE_SPACING_M);
  const sec2 = near(Math.round(runN / 3));
  const sec3 = near(Math.round((2 * runN) / 3));
  const sectorOf = (i: number): 1 | 2 | 3 => (i < sec2 ? 1 : i < sec3 ? 2 : 3);

  const gateAt = (i: number) => {
    const q = frame[wrap(i, N)];
    return {
      s: round(q.s, 1),
      left: [round(q.x - q.rx * HALF_W), 0, round(q.z - q.rz * HALF_W)],
      right: [round(q.x + q.rx * HALF_W), 0, round(q.z + q.rz * HALF_W)],
      normal: [round(q.tx, 5), 0, round(q.tz, 5)],
    };
  };
  const sectors = [
    { id: 1, startS: 0, endS: sec2 * SAMPLE_SPACING_M, gate: gateAt(0) },
    { id: 2, startS: sec2 * SAMPLE_SPACING_M, endS: sec3 * SAMPLE_SPACING_M, gate: gateAt(sec2) },
    { id: 3, startS: sec3 * SAMPLE_SPACING_M, endS: p2p ? p2p.finishS : L, gate: gateAt(sec3) },
  ];
  const checkpoints = Array.from({ length: 10 }, (_, id) => {
    const g = gateAt(Math.round((id * runN) / 10));
    return { id, ...g };
  });

  // Grid: interpolated along the line behind the start
  const at = (s: number) => {
    const u = wrap(s, L) / SAMPLE_SPACING_M;
    const i = Math.floor(u);
    const t = u - i;
    const a = frame[i % N];
    const b = frame[(i + 1) % N];
    const tx = a.tx + (b.tx - a.tx) * t;
    const tz = a.tz + (b.tz - a.tz) * t;
    const tl = Math.hypot(tx, tz) || 1;
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, tx: tx / tl, tz: tz / tl, rx: -tz / tl, rz: tx / tl };
  };
  const spawnGrid = Array.from({ length: GRID_SLOTS }, (_, i) => {
    const slot = i + 1;
    const s = L - GRID_POLE_BACK_M - i * GRID_SPACING_M;
    const lateral = slot % 2 === 1 ? GRID_LATERAL_M : -GRID_LATERAL_M;
    const q = at(s);
    return {
      slot,
      s: round(s, 2),
      lateral,
      position: [round(q.x + q.rx * lateral), 0, round(q.z + q.rz * lateral)],
      yawRad: round(Math.atan2(q.tx, q.tz), 5),
      forward: [round(q.tx, 5), 0, round(q.tz, 5)],
    };
  });

  const turns = turnList.map((t, ti) => {
    let minV = Infinity;
    for (let d = -4; d < t.len + 4; d++) minV = Math.min(minV, vKmh[wrap(t.start + d, N)]);
    const q = frame[t.apex];
    let best: { name: string; d: number } | null = null;
    for (const m of landmarks) {
      const d = Math.hypot(m.x - q.x, m.z - q.z);
      if (d < 350 && (!best || d < best.d)) best = { name: m.name, d };
    }
    const dir = t.angle > 0 ? "right" : "left";
    const r = Math.round(1 / Math.max(1e-6, Math.abs(q.k)));
    const deg = Math.round(Math.abs(t.angle));
    const apexKmh = Math.round(minV);
    const gear = estimateGear(apexKmh);
    const complexName = best ? best.name : `Turn ${ti + 1}`;
    return {
      number: ti + 1,
      name: best ? `Turn ${ti + 1} - ${best.name}` : `Turn ${ti + 1}`,
      complexName,
      sector: sectorOf(t.apex),
      elevationM: 0,
      bankingDeg: 0,
      apexSpeedKmh: apexKmh,
      gear,
      direction: dir,
      radiusM: r,
      angleDeg: deg,
      description: `${dir === "right" ? "Right" : "Left"}-hander, ${deg} deg at R=${r} m, apex ${apexKmh} km/h in gear ${gear}.`,
      sApprox: Math.round(q.s),
    };
  });

  // DRS on the two longest straights of at least 300 m
  const drsZones = runs(N, (i) => !p2p && turnAt[i] === 0 && Math.abs(frame[i].k) < 1 / 300)
    .filter(([, len]) => len * SAMPLE_SPACING_M >= 300)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .sort((a, b) => a[0] - b[0])
    .map(([s0, len], zi) => ({
      id: `DRS_${zi + 1}`,
      detection: round(wrap(s0 * SAMPLE_SPACING_M - 150, L) / L, 4),
      start: round(wrap(s0 * SAMPLE_SPACING_M + 30, L) / L, 4),
      end: round(wrap((s0 + len) * SAMPLE_SPACING_M - 80, L) / L, 4),
    }));

  const numCams = 8;
  const cameras = Array.from({ length: numCams }, (_, c) => {
    const mid = Math.round(((c + 0.5) / numCams) * runN);
    const q = frame[wrap(mid, N)];
    const look = frame[wrap(mid - 7, N)];
    const side = q.k >= 0 ? -1 : 1;
    const off = Math.min(side < 0 ? wallL[wrap(mid, N)] : wallR[wrap(mid, N)], 12) + 2;
    const camX = q.x + q.rx * side * off;
    const camZ = q.z + q.rz * side * off;
    const camY = 7;
    const dx = look.x - camX;
    const dy = 1 - camY;
    const dz = look.z - camZ;
    const dl = Math.hypot(dx, dy, dz) || 1;
    return {
      name: `CAM_${c + 1}`,
      position: [round(camX), camY, round(camZ)],
      forward: [round(dx / dl, 5), round(dy / dl, 5), round(dz / dl, 5)],
      up: [0, 1, 0],
      minFov: 16,
      maxFov: 46,
      inPoint: round(((c / numCams) * runLen) / L, 4),
      outPoint: round((((c + 1) / numCams) * runLen) / L, 4),
    };
  });

  // Kerbs: inside of every corner tighter than R 120 m, outside on the exit
  const kL = new Uint8Array(N);
  const kR = new Uint8Array(N);
  for (const t of turnList) {
    if (Math.abs(frame[t.apex].k) < 1 / 120) continue;
    const inside = t.angle > 0 ? kR : kL;
    const outside = t.angle > 0 ? kL : kR;
    for (let d = 1; d < t.len - 1; d++) inside[(t.start + d) % N] = 1;
    for (let d = t.len - 3; d < t.len + 4; d++) outside[wrap(t.start + d, N)] = 1;
  }

  for (let i = 0; i < N; i++) if (dead(i)) kL[i] = kR[i] = 0;
  const left: number[][] = [];
  const right: number[][] = [];
  const wallLeft: number[][] = [];
  const wallRight: number[][] = [];
  const samples = frame.map((q, i) => {
    const wl = round(wallL[i], 2);
    const wr = round(wallR[i], 2);
    left.push([round(q.x - q.rx * HALF_W), 0, round(q.z - q.rz * HALF_W)]);
    right.push([round(q.x + q.rx * HALF_W), 0, round(q.z + q.rz * HALF_W)]);
    wallLeft.push([round(q.x - q.rx * wl), 0, round(q.z - q.rz * wl)]);
    wallRight.push([round(q.x + q.rx * wr), 0, round(q.z + q.rz * wr)]);
    return {
      s: q.s,
      p: [round(q.x), 0, round(q.z)],
      r: [round(linePts[i].x), 0, round(linePts[i].z)],
      t: [round(q.tx, 5), 0, round(q.tz, 5)],
      yProf: LAT_PROFILE_OFFSETS.map(() => 0),
      ro: round(ro[i], 3),
      w: cfg.roadWidthM,
      b: 0,
      g: 1,
      v: vKmh[i],
      gas: gas[i],
      brk: brk[i],
      sec: sectorOf(i),
      turn: turnAt[i],
      zone: turnAt[i] === 0 ? "main_straight" : "runoff",
      kL: kL[i],
      kR: kR[i],
      rL: round(wl - HALF_W, 2),
      rR: round(wr - HALF_W, 2),
      gL: 0,
      gR: 0,
      wL: wl,
      wR: wr,
      roGt3: round(ro[i], 3),
    };
  });

  const data = {
    metadata: {
      name: cfg.name,
      shortName: cfg.city,
      description: cfg.description,
      country: cfg.country,
      city: cfg.city,
      lengthMeters: L,
      widthMeters: `${cfg.roadWidthM}m`,
      pitboxes: 0,
      direction: p2p ? "uphill" : direction,
      geotags: [cfg.city, cfg.country],
      author: "Nepal Racing (scripts/tracks/build-street-circuit.ts), road layout © OpenStreetMap contributors",
      originOffset: [0, 0, 0],
      latProfileOffsets: LAT_PROFILE_OFFSETS,
      sampleSpacingM: SAMPLE_SPACING_M,
      elevationRangeM: [0, 0],
      baseAltitudeM: cfg.baseAltitudeM,
      surfaces: { roadGrip: 1, tarmacGrip: 0.78, kerbGrip: 0.96 },
      surfaceTable: { kerb: { bumpHeightM: 0.016, bumpLengthM: 0.8, bumpRise: 0.8125 } },
      otherLayoutRoads: [],
      ...(p2p ? { pointToPoint: p2p } : {}),
    },
    drsZones,
    cameras,
    turns,
    sectors,
    checkpoints,
    spawnGrid,
    pitLane: { none: true },
    boundaries: { spacingM: SAMPLE_SPACING_M, left, right, wallLeft, wallRight },
    samples,
  };
  return { data, minGap, legClear, rawLen: P2P ? 0 : loopLength(raw), cleanedLen: P2P ? 0 : loopLength(cleaned) };
}

function register(cfg: Config, data: { metadata: { lengthMeters: number; direction: string; pointToPoint?: { finishS: number } }; turns: unknown[] }) {
  const indexPath = path.join(ROOT, "public/tracks/index.json");
  const index = JSON.parse(readFileSync(indexPath, "utf8")) as { id: string }[];
  const entry = {
    id: cfg.id,
    name: cfg.name,
    layout: cfg.layout,
    country: cfg.country,
    city: cfg.city,
    lengthM: data.metadata.pointToPoint?.finishS ?? data.metadata.lengthMeters,
    turns: data.turns.length,
    direction: data.metadata.direction,
    dataUrl: `/tracks/${cfg.id}/track_data.json`,
    type: data.metadata.pointToPoint ? "hillclimb" : "street",
    credit: {
      title: `${cfg.name} road layout`,
      author: "OpenStreetMap contributors",
      url: "https://www.openstreetmap.org/copyright",
      license: "ODbL 1.0",
      licenseUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
    },
    quality: "original",
  };
  const at = index.findIndex((t) => t.id === cfg.id);
  if (at >= 0) index[at] = entry;
  else index.push(entry);
  writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cfgPath = args.find((a) => a.endsWith(".json") && !a.startsWith("--"));
  if (!cfgPath) throw new Error("Usage: build-street-circuit.ts <config.json> [--fetch] [--route file.kml|gpx|geojson] [--no-register]");
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8")) as Config;
  const cfgDir = path.dirname(path.resolve(cfgPath));
  const routeArg = args[args.indexOf("--route") + 1];
  const routePath = args.includes("--route") && routeArg ? path.resolve(routeArg) : path.resolve(cfgDir, cfg.route);

  let line: [number, number][];
  if (args.includes("--fetch")) {
    line = await fetchRoute(cfg);
    mkdirSync(path.dirname(routePath), { recursive: true });
    writeFileSync(
      routePath,
      JSON.stringify({ type: "Feature", properties: { name: cfg.name, source: "© OpenStreetMap contributors (ODbL), routed by routing.openstreetmap.de" }, geometry: { type: "LineString", coordinates: line } })
    );
    console.log(`Fetched ${line.length} route points to ${path.relative(ROOT, routePath)}`);
  } else {
    if (!existsSync(routePath)) throw new Error(`No route file at ${routePath}: run with --fetch, or pass --route <file>`);
    line = readRoute(routePath);
  }

  const { data, minGap, legClear, rawLen, cleanedLen } = build(cfg, line);
  const outDir = path.join(ROOT, "public/tracks", cfg.id);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "track_data.json"), `${JSON.stringify(data)}\n`);
  if (!args.includes("--no-register")) register(cfg, data);

  const pp = (data.metadata as { pointToPoint?: { finishS: number; endS: number; startS: number } }).pointToPoint;
  if (pp) console.log(`${cfg.name}: sprint stage, run ${pp.finishS} m (road ends ${pp.endS} m, begins ${pp.startS} m of a ${data.metadata.lengthMeters} m loop), dead stretch at least ${legClear.toFixed(0)} m from the road`);
  else console.log(`${cfg.name}: ${data.metadata.lengthMeters} m ${data.metadata.direction} (route ${Math.round(rawLen)} m, ${Math.round(rawLen - cleanedLen)} m of spurs cut), ${data.turns.length} turns, closest other stretch ${minGap.toFixed(0)} m`);
  for (const t of data.turns) {
    console.log(`  T${String(t.number).padEnd(2)} ${t.complexName.padEnd(18)} ${t.direction.padEnd(5)} ${String(t.angleDeg).padStart(3)} deg R=${String(t.radiusM).padStart(4)} m  s=${String(t.sApprox).padStart(5)}  ~${t.apexSpeedKmh} km/h`);
  }
  console.log(`  DRS zones: ${data.drsZones.length}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
