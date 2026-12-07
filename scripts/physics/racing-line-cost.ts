/**
 * What the racing line costs the main thread each frame, before and after its display options: the line as it was
 * (a0d52d8b5's scene-builder, restated) against racing-line-visual.ts in each style, the track-edge lines and the live
 * braking guide, on the Circuit de la Sarthe 1982 (long: 2730 samples, 5 m apart) and Monaco (busy: 1200 samples 2.8 m
 * apart, so the most live samples a frame), a car lapping at its guide's speed at 60 frames a second.
 *
 * CPU time only, in this process (the GPU draws one mesh either way; a shorter length draws fewer triangles). The
 * upload is the colour bytes a frame marks for the GPU.
 *
 *   npx tsx scripts/physics/racing-line-cost.ts [--frames 3000]
 */
import fs from 'node:fs';
import * as THREE from 'three';
import { setActiveTrack, getActiveTrackData, type BuiltTrackData } from '../../src/lib/track-data';
import { AMG_GT3_PROFILE_CAR } from '../../src/lib/sim/gt3/AmgGt3Sim';
import { brakingGuideFor, sampleProfile, type BrakingGuide } from '../../src/lib/sim/speed-profile';
import { evaluateDynamicBrakingUrgency } from '../../src/lib/sim/track-occupancy';
import { LiveBrakingGuide } from '../../src/lib/sim/live-braking-guide';
import { createRacingLineVisual } from '../../src/lib/render/racing-line-visual';
import { createTrackEdgeVisual } from '../../src/lib/render/track-edge-visual';
import type { RacingLineStyle } from '../../src/lib/render/racing-line-style';

const argv = process.argv.slice(2);
const FRAMES = Number(argv[argv.indexOf('--frames') + 1]) || 3000;
const DT = 1 / 60;

/** The old line's per-frame recolour (its window, its colours, its upload ranges), restated */
function oldLine(track: BuiltTrackData) {
  const samples = track.samples;
  const n = samples.length;
  const colors = new THREE.Float32BufferAttribute(new Float32Array(n * 12), 3).setUsage(THREE.DynamicDrawUsage);
  let lineGuide: BrakingGuide | null = null;
  let bytes = 0;
  return {
    bytes: () => bytes,
    update(carS: number, carSpeedMs: number, guide: BrakingGuide | null) {
      const full = guide !== lineGuide;
      if (full) {
        lineGuide = guide;
        for (let i = 0; i < n; i++) {
          const level = guide ? guide.brakingZone[i] : samples[i].brakingZone;
          const c = level < 0.28 ? new THREE.Color(0.05, 0.92, 0.38) : level < 0.62 ? new THREE.Color(0.98, 0.76, 0.08) : new THREE.Color(0.98, 0.12, 0.18);
          for (let k = 0; k < 4; k++) colors.setXYZ(i * 4 + k, c.r, c.g, c.b);
        }
      }
      const L = track.totalLengthM;
      const stepM = L / n;
      const carIdx = Math.floor((((carS % L) + L) % L) / stepM) % n;
      const behind = Math.max(6, Math.ceil(65 / Math.max(0.5, stepM)));
      const ahead = Math.max(40, Math.min(n >> 1, Math.ceil(350 / Math.max(0.5, stepM))));
      for (let offset = -behind; offset <= ahead; offset++) {
        const idx = (carIdx + offset + n) % n;
        const sp = samples[idx];
        const u = offset >= -2 ? evaluateDynamicBrakingUrgency(track, carS, carSpeedMs, sp.s, guide) : guide ? guide.brakingZone[idx] : sp.brakingZone;
        let r = 0.05;
        let g = 0.92;
        let b = 0.38;
        if (u >= 0.62) {
          const t = Math.min(1, (u - 0.62) / 0.38);
          r = 0.98;
          g = THREE.MathUtils.lerp(0.45, 0.08, t);
          b = THREE.MathUtils.lerp(0.08, 0.16, t);
        } else if (u >= 0.25) {
          const t = (u - 0.25) / 0.37;
          r = THREE.MathUtils.lerp(0.05, 0.98, t);
          g = THREE.MathUtils.lerp(0.92, 0.72, t);
          b = THREE.MathUtils.lerp(0.38, 0.06, t);
        }
        for (let k = 0; k < 4; k++) colors.setXYZ(idx * 4 + k, r, g, b);
      }
      bytes = full ? n * 48 : (behind + ahead + 1) * 48;
    },
  };
}

interface Case {
  label: string;
  frame: (carS: number, v: number) => void;
  bytes?: () => number;
  stats?: () => string;
}

function measure(c: Case, path: { s: number; v: number }[]): number {
  for (let k = 0; k < 200; k++) c.frame(path[k % path.length].s, path[k % path.length].v);
  const times: number[] = [];
  for (let rep = 0; rep < 3; rep++) {
    const t0 = process.hrtime.bigint();
    for (let k = 0; k < FRAMES; k++) c.frame(path[k].s, path[k].v);
    times.push(Number(process.hrtime.bigint() - t0) / 1e3 / FRAMES);
  }
  times.sort((a, b) => a - b);
  return times[1];
}

function circuit(id: string, label: string): void {
  setActiveTrack(id, JSON.parse(fs.readFileSync(`public/tracks/${id}/track_data.json`, 'utf8')));
  const track = getActiveTrackData(1200);
  const L = track.totalLengthM;
  const n = track.samples.length;
  const guide = brakingGuideFor(track.samples, 'amg-gt3', AMG_GT3_PROFILE_CAR, 'gt3');
  // A car lapping at its guide's speed (10 % over it every other second, into the reds)
  const path: { s: number; v: number }[] = [];
  let s = 100;
  for (let k = 0; k < FRAMES; k++) {
    const v = sampleProfile(guide.speedMs, s, L) * (Math.floor(k / 60) % 2 ? 1.1 : 1);
    path.push({ s, v });
    s = (s + v * DT) % L;
  }
  console.log(`\n${label}: ${n} samples, ${(L / n).toFixed(2)} m apart, ${(L / 1000).toFixed(1)} km`);
  const old = oldLine(track);
  const cases: Case[] = [{ label: 'before: the line as it was', frame: (cs, v) => old.update(cs, v, guide), bytes: old.bytes }];
  const styles: [string, Partial<RacingLineStyle>][] = [
    ['after: defaults (whole lap, dashes)', {}],
    ['after: braking zones only', { shows: 'zones' }],
    ['after: chevrons, one colour', { shape: 'chevrons', colour: 'single' }],
    ['after: long (700 m)', { length: 'long' }],
    ['after: medium (350 m)', { length: 'medium' }],
    ['after: short (150 m)', { length: 'short' }],
  ];
  for (const [name, style] of styles) {
    const vis = createRacingLineVisual(track);
    vis.setStyle(style);
    const color = () => vis.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    cases.push({
      label: name,
      frame: (cs, v) => vis.update({ carS: cs, carSpeedMs: v, guide }),
      bytes: () => {
        const ranges = color().updateRanges;
        return ranges.length ? ranges.reduce((a, r) => a + r.count * 4, 0) : color().array.byteLength;
      },
      stats: () => `draws ${vis.stats.drawn}, recolours ${vis.stats.coloured}, ${vis.stats.urgencyEvals} urgencies`,
    });
  }
  {
    const vis = createRacingLineVisual(track);
    vis.mesh.visible = false;
    cases.push({ label: 'after: line off', frame: (cs, v) => vis.update({ carS: cs, carSpeedMs: v, guide }), bytes: () => 0 });
  }
  for (const colour of ['white', 'braking'] as const) {
    const edges = createTrackEdgeVisual(track);
    edges.setStyle({ colour });
    cases.push({
      label: `edge lines alone, ${colour}`,
      frame: (cs, v) => edges.update({ carS: cs, carSpeedMs: v, guide }, true),
      bytes: () => edges.stats.coloured * 16 * 16,
      stats: () => `draws ${edges.stats.drawn}, ${edges.stats.urgencyEvals} urgencies`,
    });
  }
  {
    // The live guide: its filter every frame, a re-solve whenever the grip has moved half a percent
    const live = new LiveBrakingGuide();
    let k = 0;
    cases.push({
      label: 'live braking guide (grip drifting 0.9..1.0)',
      frame: () => {
        k++;
        live.update(guide, { grip: 0.95 + 0.05 * Math.sin(k / 600), massKg: AMG_GT3_PROFILE_CAR.massKg }, DT, true);
      },
    });
  }
  for (const c of cases) {
    const us = measure(c, path);
    console.log(`  ${c.label.padEnd(46)} ${us.toFixed(1).padStart(7)} µs/frame${c.bytes ? `  ${(c.bytes() / 1024).toFixed(1).padStart(6)} KB up` : ''}${c.stats ? `  (${c.stats()})` : ''}`);
  }
}

if (fs.existsSync('public/tracks/le_mans_82/track_data.json')) circuit('le_mans_82', 'Circuit de la Sarthe 1982');
if (fs.existsSync('public/tracks/monaco/track_data.json')) circuit('monaco', 'Monaco');
if (fs.existsSync('public/tracks/rwanda_official/track_data.json')) circuit('rwanda_official', 'RISE Motordrome');
