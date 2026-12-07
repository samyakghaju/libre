/**
 * Where a converted circuit's track data reaches past the road it draws (src/lib/sim/drawn-road-edges.ts): the drawn
 * edge across the lap, measured on the circuit's model at every `STEP_M` of a stretch, for the AI to keep inside.
 *
 * At each step the scan starts on the far side of the lap's track-data width, at the first point where the circuit's
 * road (`metadata.mesh.roadMaterials`) is drawn, and walks across toward the stretch's side until the drawn road ends
 * (a gap of more than `GAP_M`) or one of the stretch's `stopAt` materials is drawn there: the last road point before it
 * is the edge. A point is drawn as a material when a face of it lies within `LAYER_M` of the lap's surface there (the
 * paint, kerbs and grooves on the road and the road under them, not a bridge over it).
 *
 *   npx tsx scripts/tracks/generate-drawn-road-edges.ts [--public public]
 *
 * `--public DIR`: where the circuits' `tracks/<id>/track_data.json` and models are (the hosted ones are not in the
 * repository: a folder holding the hosted files).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { getActiveTrackData, getActiveTrackMetadata, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import { loadGlbGeometry } from '../lib/glb-geometry';

interface Stretch {
  /** Lap stretch measured (m) */
  from: number;
  to: number;
  /** The side whose edge is measured: -1 left, +1 right of travel */
  side: -1 | 1;
  /** Drawn materials that end the road on the way out (a divider standing on the asphalt) */
  stopAt?: readonly string[];
  /** The AI's edge eases in from the track data's over this much lap before the stretch and out after it (m) */
  taperM?: number;
  note: string;
}

const CIRCUITS: Record<string, readonly Stretch[]> = {
  dunsfold: [
    {
      from: 2020,
      to: 2150,
      side: -1,
      note: "the taxiway from the top junction down to Bentley: the track data's width up to 5 m past the taxiway's edge onto the grass",
    },
    {
      from: 2290,
      to: 2660,
      side: 1,
      note:
        'the runway from Bentley to Bacharach: the track data runs up to 4 m off the runway onto the grass beside it, its width 12 m past the runway edge',
    },
    {
      from: 2690,
      to: 2730,
      side: 1,
      note: "Bacharach's exit, north off the runway: the track data's width reaches onto the grass in the corner past the link's edge",
    },
  ],
  barbagallo: [
    {
      from: 2216,
      to: 2278,
      side: -1,
      stopAt: ['NewKerb'],
      taperM: 20,
      note:
        "Novus Corner's exit: the track data's width takes in the side lane past the raised red and white divider, 4 m of it",
    },
  ],
};

/** Lap spacing of the written edges (m) */
const STEP_M = 2;
/** Probe spacing across the lap (m) */
const PROBE_M = 0.1;
/** A stretch of the road with no road drawn shorter than this (a painted line) does not end it (m) */
const GAP_M = 0.6;
/** A face this close to the lap's surface (m, up or down) is drawn on it */
const LAYER_M = 1.5;
/** The furthest across the lap the scan looks past the track data's width (m) */
const REACH_M = 30;
const CELL_M = 4;
const OUT = 'src/lib/sim/drawn-road-edges.ts';

const argv = process.argv.slice(2);
const pubIdx = argv.indexOf('--public');
const PUBLIC = pubIdx >= 0 ? argv[pubIdx + 1] : 'public';

/** The circuit's drawn faces (`Track_Model`), with their material names, on an XZ grid */
function drawnLayers(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const model = root.getObjectByName('Track_Model');
  if (!model) throw new Error('no Track_Model');
  const tris: number[] = [];
  const mats: string[] = [];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const name = (m.userData?.materialName as string | undefined) ?? '';
    const g = m.geometry as THREE.BufferGeometry;
    const pos = g.getAttribute('position');
    const idx = g.getIndex();
    const count = idx ? idx.count : pos.count;
    for (let k = 0; k + 2 < count; k += 3) {
      for (let j = 0; j < 3; j++) v[j].fromBufferAttribute(pos, idx ? idx.getX(k + j) : k + j).applyMatrix4(m.matrixWorld);
      tris.push(v[0].x, v[0].y, v[0].z, v[1].x, v[1].y, v[1].z, v[2].x, v[2].y, v[2].z);
      mats.push(name);
    }
  });
  const grid = new Map<string, number[]>();
  for (let t = 0; t < mats.length; t++) {
    const o = t * 9;
    const x0 = Math.min(tris[o], tris[o + 3], tris[o + 6]);
    const x1 = Math.max(tris[o], tris[o + 3], tris[o + 6]);
    const z0 = Math.min(tris[o + 2], tris[o + 5], tris[o + 8]);
    const z1 = Math.max(tris[o + 2], tris[o + 5], tris[o + 8]);
    // A face over a whole venue (a backdrop, the far terrain) is no layer of the road
    if ((x1 - x0) * (z1 - z0) > 4e6) continue;
    for (let i = Math.floor(x0 / CELL_M); i <= Math.floor(x1 / CELL_M); i++) {
      for (let j = Math.floor(z0 / CELL_M); j <= Math.floor(z1 / CELL_M); j++) {
        const key = `${i},${j}`;
        let a = grid.get(key);
        if (!a) grid.set(key, (a = []));
        a.push(t);
      }
    }
  }
  /** The materials drawn at (x, z) within `LAYER_M` of height y */
  return (x: number, z: number, y: number): string[] => {
    const a = grid.get(`${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`);
    if (!a) return [];
    const out: string[] = [];
    for (const t of a) {
      const o = t * 9;
      const ax = tris[o], az = tris[o + 2], bx = tris[o + 3], bz = tris[o + 5], cx = tris[o + 6], cz = tris[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-9) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      if (Math.abs(l1 * tris[o + 1] + l2 * tris[o + 4] + l3 * tris[o + 7] - y) < LAYER_M) out.push(mats[t]);
    }
    return out;
  };
}

const blocks: string[] = [];
for (const [id, stretches] of Object.entries(CIRCUITS)) {
  const raw = JSON.parse(readFileSync(`${PUBLIC}/tracks/${id}/track_data.json`, 'utf8')) as RawTrackJson;
  setActiveTrack(id, raw);
  const track = getActiveTrackData(1200);
  const road = new Set(getActiveTrackMetadata().mesh?.roadMaterials ?? []);
  if (!road.size) throw new Error(`${id}: no roadMaterials`);
  const drawn = drawnLayers(loadGlbGeometry(`${PUBLIC}${track.meshUrl}`));
  const written: string[] = [];
  for (const st of stretches) {
    const stop = new Set(st.stopAt ?? []);
    const edge: number[] = [];
    let inside = 0;
    let most = 0;
    const steps = Math.round((st.to - st.from) / STEP_M);
    for (let k = 0; k <= steps; k++) {
      const smp = track.getSampleAtDistance(st.from + k * STEP_M);
      const half = smp.width / 2;
      const at = (lat: number) =>
        drawn(smp.position.x + smp.binormal.x * lat, smp.position.z + smp.binormal.z * lat, smp.position.y - Math.tan(smp.bankingRad) * lat);
      const isRoad = (mats: string[]) => mats.some((m) => road.has(m));
      const stops = (mats: string[]) => mats.some((m) => stop.has(m));
      // From the far side's edge, in to the first drawn road
      let lat = -st.side * half;
      while (st.side * lat < half && !isRoad(at(lat))) lat += st.side * PROBE_M;
      // … then out toward the side until the road ends
      let last = lat;
      let gap = 0;
      for (; st.side * lat <= half + REACH_M; lat += st.side * PROBE_M) {
        const mats = at(lat);
        if (stops(mats)) break;
        if (isRoad(mats)) {
          last = lat;
          gap = 0;
        } else if ((gap += PROBE_M) > GAP_M) break;
      }
      // Past the track data's width the drawn road is no limit
      const e = st.side > 0 ? Math.min(last, half) : Math.max(last, -half);
      if (Math.abs(e) < half - 0.05) inside++;
      most = Math.max(most, half - st.side * e);
      edge.push(+e.toFixed(2));
    }
    console.log(`${id} ${st.from}-${st.to} ${st.side < 0 ? 'left' : 'right'}: inside the track data at ${inside} of ${edge.length} points, by up to ${most.toFixed(1)} m`);
    written.push(
      `    // ${st.note}`,
      `    { from: ${st.from}, to: ${st.to}, side: ${st.side}, taperM: ${st.taperM ?? 0}, edge: [${edge.join(', ')}] },`,
    );
  }
  blocks.push(`  ${id}: [`, ...written, '  ],');
}

writeFileSync(
  OUT,
  [
    '/**',
    " * Where a converted circuit's track data reaches past the road it draws: the drawn road's edge on one side of the lap",
    ' * (lateral offset from the centreline, m, + right of travel), every `step` m of a stretch. The AI keeps inside it',
    ' * (`drawnRoadRangeAt`): its drive plans, its own driver and the racing lines the line optimiser writes. Where a',
    " * circuit's rules in drawn-surfaces.ts say so (`pastDrawnEdge`), the physics calls the ground past it off the track.",
    ' * Made by scripts/tracks/generate-drawn-road-edges.ts; not edited by hand.',
    ' */',
    '',
    'export interface DrawnRoadEdge {',
    '  /** Lap stretch (m) */',
    '  from: number;',
    '  to: number;',
    '  /** -1 left, +1 right of travel */',
    '  side: -1 | 1;',
    "  /** The edge eases in from the track data's over this much lap before the stretch and out after it (m) */",
    '  taperM: number;',
    '  /** The edge at `from`, then every `DRAWN_EDGE_STEP_M` (m, + right) */',
    '  edge: readonly number[];',
    '}',
    '',
    `export const DRAWN_EDGE_STEP_M = ${STEP_M};`,
    '',
    'export const DRAWN_ROAD_EDGES: Readonly<Record<string, readonly DrawnRoadEdge[]>> = {',
    ...blocks,
    '};',
    '',
    '/**',
    " * The road [left, right] (m, + right) the AI may use at lap distance s on a circuit whose track data's width",
    " * (`halfWidthM` each side) reaches past its drawn road, or null where it doesn't",
    ' */',
    'export function drawnRoadRangeAt(trackId: string | undefined, s: number, lengthM: number, halfWidthM: number): [number, number] | null {',
    '  const stretches = trackId ? DRAWN_ROAD_EDGES[trackId] : undefined;',
    '  if (!stretches) return null;',
    '  let lo = -halfWidthM;',
    '  let hi = halfWidthM;',
    '  let hit = false;',
    '  for (const st of stretches) {',
    '    const band = st.side * halfWidthM;',
    '    // Lap distance from the stretch start (from -taperM on), wrapped round the lap',
    '    const d = ((((s - st.from + st.taperM) % lengthM) + lengthM) % lengthM) - st.taperM;',
    '    const len = st.to - st.from;',
    '    let e: number;',
    '    if (d >= 0 && d <= len) {',
    '      const u = Math.min(st.edge.length - 1, d / DRAWN_EDGE_STEP_M);',
    '      const i = Math.floor(u);',
    '      const j = Math.min(st.edge.length - 1, i + 1);',
    '      e = st.edge[i] + (st.edge[j] - st.edge[i]) * (u - i);',
    '    } else if (st.taperM > 0 && d < 0 && d > -st.taperM) {',
    '      e = band + (st.edge[0] - band) * (1 + d / st.taperM);',
    '    } else if (st.taperM > 0 && d > len && d < len + st.taperM) {',
    '      e = st.edge[st.edge.length - 1] + (band - st.edge[st.edge.length - 1]) * ((d - len) / st.taperM);',
    '    } else continue;',
    '    hit = true;',
    '    if (st.side > 0) hi = Math.min(hi, e);',
    '    else lo = Math.max(lo, e);',
    '  }',
    '  return hit ? [lo, hi] : null;',
    '}',
    '',
  ].join('\n'),
);
console.log(`-> ${OUT}`);
process.exit(0);
