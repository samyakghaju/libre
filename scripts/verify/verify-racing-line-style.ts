/**
 * The racing line's display options (src/lib/render/racing-line-style.ts, racing-line-visual.ts):
 *   npx tsx scripts/verify/verify-racing-line-style.ts
 *
 * Verifies:
 *  - A saved style is checked field by field; the defaults are the line as it was.
 *  - With the defaults the line is drawn exactly as before the options: the same dashes at the same places, the same
 *    colours to the bit frame after frame (the old drawing, restated here from a0d52d8b5's scene-builder), the whole lap.
 *  - Warning timing moves the colours only: early ambers sooner and late later on the same approach, the braking guide
 *    untouched.
 *  - One colour keeps its hue and shows the braking by brightness.
 *  - Braking zones only: lit in the zones, a short fading lead-in before each, nothing elsewhere.
 *  - A shorter length draws and recolours fewer samples, and fades out at its far end.
 *  - Chevrons and the ribbon are built once and reused; a frame reuses every buffer; hidden, the line does no work.
 */
import '../lib/needs-rise';
import fs from 'node:fs';
import * as THREE from 'three';
import { setActiveTrack, getActiveTrackData, type BuiltTrackData } from '../../src/lib/track-data';
import { AMG_GT3_PROFILE_CAR } from '../../src/lib/sim/gt3/AmgGt3Sim';
import { aiLineOffsetM, brakingGuideFor, sampleProfile, type BrakingGuide } from '../../src/lib/sim/speed-profile';
import { evaluateDynamicBrakingUrgency } from '../../src/lib/sim/track-occupancy';
import { createRacingLineVisual } from '../../src/lib/render/racing-line-visual';
import {
  DEFAULT_RACING_LINE_STYLE,
  LENGTH_AHEAD_M,
  RACING_LINE_LENGTHS,
  SINGLE_RGB,
  WARNING_THRESHOLDS,
  ZONES_LEAD_IN_M,
  lengthFade,
  lineWindow,
  parseRacingLineStyle,
  urgencyColour,
  zoneColour,
  zonesOnlyAlpha,
  type Rgba,
} from '../../src/lib/render/racing-line-style';
import type { RacingLineId } from '../../src/types/f1';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(78)} ${detail}`);
  if (!ok) failures.push(name);
};

// 1. Saved styles
{
  const d = DEFAULT_RACING_LINE_STYLE;
  check(
    'The defaults are the line as it was (whole lap, dashes, three colours, 0.88, normal)',
    d.shows === 'full' && d.length === 'lap' && d.shape === 'dashes' && d.colour === 'braking' && d.opacity === 0.88 &&
      d.warning === 'normal' && d.followsGrip
  );
  const none = parseRacingLineStyle(undefined);
  check('Nothing saved: the defaults', JSON.stringify(none) === JSON.stringify(d));
  const odd = parseRacingLineStyle({ shows: 'sometimes', length: 'short', opacity: 7, colour: 3, shape: 'chevrons', warning: 'late', followsGrip: false });
  check(
    'Each field is checked on its own: bad ones take their default, good ones stay',
    odd.shows === 'full' && odd.length === 'short' && odd.opacity === 1 && odd.colour === 'braking' && odd.shape === 'chevrons' &&
      odd.warning === 'late' && odd.followsGrip === false,
    JSON.stringify(odd)
  );
  check('Opacity is clamped to 0.25..1', parseRacingLineStyle({ opacity: 0 }).opacity === 0.25 && parseRacingLineStyle({ opacity: Number.NaN }).opacity === 0.88);
}

// The circuit and a car's braking guide on its own line
setActiveTrack('rwanda_official', JSON.parse(fs.readFileSync('public/tracks/rwanda_official/track_data.json', 'utf8')));
const track: BuiltTrackData = getActiveTrackData(1200);
const samples = track.samples;
const n = samples.length;
const L = track.totalLengthM;
const guide: BrakingGuide = brakingGuideFor(samples, 'amg-gt3', AMG_GT3_PROFILE_CAR, 'gt3');

/** The racing line as it was drawn before its options (a0d52d8b5's scene-builder, without the ground), restated */
function oldLine() {
  const dashCorners = (i: number, line: RacingLineId): number[] => {
    const s0 = samples[i];
    const s1 = samples[(i + 1) % n];
    const p0Base = s0.position.clone().addScaledVector(s0.binormal, aiLineOffsetM(s0, line));
    const p1Base = s1.position.clone().addScaledVector(s1.binormal, aiLineOffsetM(s1, line));
    const pDashEnd = p0Base.clone().lerp(p1Base, 0.72);
    const nDashEnd = s0.normal.clone().lerp(s1.normal, 0.72).normalize();
    const bDashEnd = s0.binormal.clone().lerp(s1.binormal, 0.72).normalize();
    const c0 = p0Base.clone().addScaledVector(s0.normal, 0.048);
    const c1 = pDashEnd.clone().addScaledVector(nDashEnd, 0.048);
    const l0 = c0.clone().addScaledVector(s0.binormal, -0.44);
    const r0 = c0.clone().addScaledVector(s0.binormal, 0.44);
    const l1 = c1.clone().addScaledVector(bDashEnd, -0.44);
    const r1 = c1.clone().addScaledVector(bDashEnd, 0.44);
    return [l0.x, l0.y, l0.z, r0.x, r0.y, r0.z, l1.x, l1.y, l1.z, r1.x, r1.y, r1.z];
  };
  const zone = (level: number) =>
    level < 0.28 ? new THREE.Color(0.05, 0.92, 0.38) : level < 0.62 ? new THREE.Color(0.98, 0.76, 0.08) : new THREE.Color(0.98, 0.12, 0.18);
  const positions = (line: RacingLineId) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(...dashCorners(i, line));
    return new Float32Array(out);
  };
  const colors = new THREE.Float32BufferAttribute(new Float32Array(n * 12), 3);
  for (let i = 0; i < n; i++) {
    const c = zone(samples[i].brakingZone);
    for (let k = 0; k < 4; k++) colors.setXYZ(i * 4 + k, c.r, c.g, c.b);
  }
  let lineGuide: BrakingGuide | null = null;
  const update = (carS: number, carSpeedMs: number, g: BrakingGuide | null) => {
    if (g !== lineGuide) {
      lineGuide = g;
      for (let i = 0; i < n; i++) {
        const c = zone(g ? g.brakingZone[i] : samples[i].brakingZone);
        for (let k = 0; k < 4; k++) colors.setXYZ(i * 4 + k, c.r, c.g, c.b);
      }
    }
    const stepM = L / n;
    const carIdx = Math.floor((((carS % L) + L) % L) / stepM) % n;
    const behind = Math.max(6, Math.ceil(65 / Math.max(0.5, stepM)));
    const ahead = Math.max(40, Math.min(n >> 1, Math.ceil(350 / Math.max(0.5, stepM))));
    for (let offset = -behind; offset <= ahead; offset++) {
      const idx = (carIdx + offset + n) % n;
      const sp = samples[idx];
      const u = offset >= -2 ? evaluateDynamicBrakingUrgency(track, carS, carSpeedMs, sp.s, g) : g ? g.brakingZone[idx] : sp.brakingZone;
      let r = 0.05;
      let gg = 0.92;
      let b = 0.38;
      if (u >= 0.62) {
        const t = Math.min(1, (u - 0.62) / 0.38);
        r = 0.98;
        gg = THREE.MathUtils.lerp(0.45, 0.08, t);
        b = THREE.MathUtils.lerp(0.08, 0.16, t);
      } else if (u >= 0.25) {
        const t = (u - 0.25) / 0.37;
        r = THREE.MathUtils.lerp(0.05, 0.98, t);
        gg = THREE.MathUtils.lerp(0.92, 0.72, t);
        b = THREE.MathUtils.lerp(0.38, 0.06, t);
      }
      for (let k = 0; k < 4; k++) colors.setXYZ(idx * 4 + k, r, gg, b);
    }
  };
  return { positions, colors: colors.array as Float32Array, update };
}

/** The frames both lines are driven through: round the lap at the guide's speed, then 12 % over it (into the reds) */
function frames(): { carS: number; v: number; g: BrakingGuide | null }[] {
  const out: { carS: number; v: number; g: BrakingGuide | null }[] = [];
  for (let k = 0; k < 6; k++) out.push({ carS: (k * L) / 6, v: 40, g: null });
  for (let k = 0; k < 60; k++) {
    const carS = (k * L) / 60 + 3.7;
    out.push({ carS, v: sampleProfile(guide.speedMs, carS, L) * (k % 2 ? 1.12 : 1), g: guide });
  }
  return out;
}

const colorOf = (mesh: THREE.Mesh) => (mesh.geometry.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
const positionOf = (mesh: THREE.Mesh) => (mesh.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;

// 2. The defaults draw the line exactly as it was
{
  const old = oldLine();
  const visual = createRacingLineVisual(track);
  const mat = visual.mesh.material as THREE.MeshBasicMaterial;
  check('Same material: 0.88 opaque, vertex colours, no depth write', mat.opacity === 0.88 && mat.vertexColors && !mat.depthWrite && mat.transparent);

  const comparePositions = (line: RacingLineId) => {
    const want = old.positions(line);
    const got = positionOf(visual.mesh);
    let worst = 0;
    for (let i = 0; i < want.length; i++) worst = Math.max(worst, Math.abs(want[i] - got[i]));
    return worst;
  };
  const f1Err = comparePositions('f1');
  let worstColour = 0;
  let worstAlpha = 0;
  let firstMismatch = '';
  const compareColours = (label: string) => {
    const want = old.colors;
    const got = colorOf(visual.mesh);
    for (let v = 0; v < n * 4; v++) {
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(want[v * 3 + c] - got[v * 4 + c]);
        if (d > worstColour) {
          worstColour = d;
          if (!firstMismatch) firstMismatch = `${label} vertex ${v}`;
        }
      }
      worstAlpha = Math.max(worstAlpha, Math.abs(1 - got[v * 4 + 3]));
    }
  };
  compareColours('before the first frame');
  let gt3Err = Infinity;
  for (const f of frames()) {
    old.update(f.carS, f.v, f.g);
    visual.update({ carS: f.carS, carSpeedMs: f.v, guide: f.g });
    if (f.g && gt3Err === Infinity) gt3Err = comparePositions('gt3');
    compareColours(`car at ${f.carS.toFixed(0)} m`);
  }
  check('Dashes at the same places on the F1 line (float32)', f1Err < 2e-3, `worst ${(f1Err * 1000).toFixed(3)} mm`);
  check("Dashes at the same places on the car's own line once its guide is in", gt3Err < 2e-3, `worst ${(gt3Err * 1000).toFixed(3)} mm`);
  check('The same colours to the bit, before and through 66 frames round the lap', worstColour === 0, worstColour ? `worst ${worstColour} at ${firstMismatch}` : '');
  check('Every dash fully drawn (the material opacity only)', worstAlpha === 0);
  const range = visual.mesh.geometry.drawRange;
  check('The whole lap is drawn', range.start === 0 && range.count === n * 6 && visual.stats.drawn === n, `${range.start} + ${range.count}`);
  visual.dispose();
}

// 3. Warning timing moves the colours only
{
  const guideCopy = Array.from(guide.speedMs);
  const zonesCopy = Array.from(guide.brakingZone);
  // The braking point at the end of the longest run of accelerating samples (the longest straight): the car on the
  // guide's speed towards it, the first position where the dash 20 m ahead turns amber (inside 30 m only the live
  // urgency shows, never the static zones), for each timing
  let peak = 0;
  let bestRun = 0;
  for (let i = 0, run = 0; i < 2 * n; i++) {
    const a = i % n;
    run = guide.speedMs[a] > guide.speedMs[(a - 1 + n) % n] ? run + 1 : 0;
    if (run > bestRun && guide.speedMs[(a + 1) % n] < guide.speedMs[a]) {
      bestRun = run;
      peak = a;
    }
  }
  const peakS = samples[peak].s;
  const firstAmberM: Record<string, number> = {};
  for (const w of ['early', 'normal', 'late'] as const) {
    const th = WARNING_THRESHOLDS[w];
    let found = NaN;
    for (let d = 250; d >= -20; d -= 0.5) {
      const carS = (peakS - d + L) % L;
      const v = sampleProfile(guide.speedMs, carS, L);
      const u = evaluateDynamicBrakingUrgency(track, carS, v, (carS + 20) % L, guide, th.leadS);
      if (u >= th.amberAt) {
        found = d;
        break;
      }
    }
    firstAmberM[w] = found;
  }
  check(
    'Early ambers further out than normal, late closer in, on the same approach',
    firstAmberM.early > firstAmberM.normal && firstAmberM.normal > firstAmberM.late,
    `first amber ${firstAmberM.early} / ${firstAmberM.normal} / ${firstAmberM.late} m before the braking point (${(peakS).toFixed(0)} m, ${bestRun} samples of straight)`
  );
  const rgba: Rgba = { r: 0, g: 0, b: 0, a: 1 };
  const red = (w: 'early' | 'normal' | 'late', u: number) => urgencyColour(u, 'braking', WARNING_THRESHOLDS[w], rgba).g;
  check('At the same urgency, early is redder than normal and late greener', red('early', 0.55) < red('normal', 0.55) && red('normal', 0.7) < red('late', 0.7));
  check('Normal is the line as it was: 0.65 s lead, amber from 0.25, red from 0.62',
    WARNING_THRESHOLDS.normal.leadS === 0.65 && WARNING_THRESHOLDS.normal.amberAt === 0.25 && WARNING_THRESHOLDS.normal.redAt === 0.62);
  // Drawing with each timing leaves the guide alone
  const visual = createRacingLineVisual(track);
  for (const w of ['early', 'late', 'normal'] as const) {
    visual.setStyle({ warning: w });
    for (const f of frames()) visual.update({ carS: f.carS, carSpeedMs: f.v, guide: f.g });
  }
  check('The braking guide is untouched by any timing', guideCopy.every((v, i) => v === guide.speedMs[i]) && zonesCopy.every((v, i) => v === guide.brakingZone[i]));
  visual.dispose();
}

// 4. One colour
{
  const th = WARNING_THRESHOLDS.normal;
  const rgba: Rgba = { r: 0, g: 0, b: 0, a: 1 };
  let hueKept = true;
  let last = -1;
  let monotonic = true;
  for (let u = 0; u <= 1.0001; u += 0.01) {
    urgencyColour(u, 'single', th, rgba);
    const k = rgba.r / SINGLE_RGB[0];
    if (Math.abs(rgba.g / SINGLE_RGB[1] - k) > 1e-9 || Math.abs(rgba.b / SINGLE_RGB[2] - k) > 1e-9) hueKept = false;
    if (k < last - 1e-12) monotonic = false;
    last = k;
  }
  const bright = (u: number) => urgencyColour(u, 'single', th, rgba).r;
  check('One colour keeps its hue at every urgency', hueKept);
  check('Brightness only grows with the urgency: dim on the throttle, full on the brakes', monotonic && bright(0) < bright(0.4) && bright(0.4) < bright(1) && bright(1) === SINGLE_RGB[0]);
  const z = (level: number) => zoneColour(level, 'single', rgba).r;
  check('Beyond the live window, the zones step up in brightness the same way', z(0) < z(0.5) && z(0.5) < z(1) && Math.abs(z(0) - bright(0)) < 1e-12);
}

// 5. Braking zones only
{
  const step = 5;
  const u = new Float32Array(40);
  u.fill(0);
  for (let k = 20; k < 26; k++) u[k] = 0.8;
  const a = new Float32Array(40);
  zonesOnlyAlpha(u, 40, step, 0.25, Infinity, a);
  const inZone = [20, 21, 25].every((k) => a[k] === 1);
  const leadIn = a[19] > a[18] && a[18] > a[17] && a[19] < 1 && a[14] > 0;
  const before = a[13] === 0 && a[0] === 0;
  const after = a[26] === 0 && a[39] === 0;
  check('Zones only: lit in the zone', inZone);
  check(`Zones only: a ${ZONES_LEAD_IN_M} m lead-in fading in before it, nothing before that`, leadIn && before, Array.from(a.slice(12, 21), (x) => x.toFixed(2)).join(' '));
  check('Zones only: nothing after the zone', after);
  zonesOnlyAlpha(new Float32Array(40), 40, step, 0.25, 10, a);
  check('A zone just past the window lights the lead-in at its end', a[39] > 0.5 && a[33] === 0, `${a[39].toFixed(2)} … ${a[33]}`);

  const visual = createRacingLineVisual(track);
  visual.setStyle({ shows: 'zones' });
  const f = frames()[20];
  visual.update({ carS: f.carS, carSpeedMs: f.v, guide });
  const col = colorOf(visual.mesh);
  let lit = 0;
  let dark = 0;
  let litInRedZone = true;
  for (let i = 0; i < n; i++) {
    const al = col[i * 16 + 3];
    if (al > 0) lit++;
    else dark++;
    if (guide.brakingZone[i] >= 0.62 && al < 1 && !isLive(i)) litInRedZone = false;
  }
  function isLive(i: number) {
    const win = lineWindow('lap', n, L);
    const carIdx = Math.floor(f.carS / (L / n)) % n;
    const off = (i - carIdx + n) % n;
    return off <= win.ahead || n - off <= win.behind;
  }
  check('Zones only on a lap: most of the line is dark, every static braking zone is lit', dark > lit && lit > 0 && litInRedZone, `${lit} lit, ${dark} dark`);
  visual.dispose();
}

// 6. Length
{
  const stepM = L / n;
  const counts: Record<string, { drawn: number; coloured: number; evals: number }> = {};
  const visual = createRacingLineVisual(track);
  for (const length of RACING_LINE_LENGTHS) {
    visual.setStyle({ length });
    const f = frames()[30];
    visual.update({ carS: f.carS, carSpeedMs: f.v, guide }); // the repaint after a new style
    visual.update({ carS: f.carS + 1, carSpeedMs: f.v, guide });
    counts[length] = { drawn: visual.stats.drawn, coloured: visual.stats.coloured, evals: visual.stats.urgencyEvals };
    const win = lineWindow(length, n, L);
    if (length !== 'lap') {
      const aheadM = win.ahead * stepM;
      check(`${length}: draws ${LENGTH_AHEAD_M[length]} m ahead (a sample's step at most over)`, aheadM >= LENGTH_AHEAD_M[length] && aheadM < LENGTH_AHEAD_M[length] + stepM + 1e-9, `${aheadM.toFixed(1)} m`);
      const range = visual.mesh.geometry.drawRange;
      check(`${length}: the draw range is only what it draws`, range.count === counts[length].drawn * 6, `${range.count / 6} samples`);
    }
  }
  const c = counts;
  check(
    'Shorter lengths draw fewer samples: short < medium < long < lap',
    c.short.drawn < c.medium.drawn && c.medium.drawn < c.long.drawn && c.long.drawn < c.lap.drawn && c.lap.drawn === n,
    `${c.short.drawn} / ${c.medium.drawn} / ${c.long.drawn} / ${c.lap.drawn}`
  );
  check(
    'And recolour fewer samples a frame; none works out more urgencies than the lap',
    c.short.coloured < c.medium.coloured && c.medium.coloured <= c.lap.coloured && c.short.evals < c.lap.evals && c.long.evals <= c.lap.evals,
    `coloured ${c.short.coloured} / ${c.medium.coloured} / ${c.long.coloured} / ${c.lap.coloured}, urgencies ${c.short.evals} / ${c.medium.evals} / ${c.long.evals} / ${c.lap.evals}`
  );
  const lap = lineWindow('lap', n, L);
  check(
    'The lap recolours the window it always did (65 m behind, 350 m ahead)',
    lap.behind === Math.max(6, Math.ceil(65 / Math.max(0.5, stepM))) && lap.ahead === Math.max(40, Math.min(n >> 1, Math.ceil(350 / Math.max(0.5, stepM)))) && lap.wholeLap
  );
  check('A length fades out over its last quarter', lengthFade(0, 40) === 1 && lengthFade(30, 40) === 1 && lengthFade(35, 40) > 0 && lengthFade(35, 40) < 1 && lengthFade(40, 40) === 0);
  visual.dispose();
}

// 7. Shapes, buffers, hidden
{
  const visual = createRacingLineVisual(track);
  const dashes = visual.mesh.geometry;
  visual.setStyle({ shape: 'chevrons' });
  const chevrons = visual.mesh.geometry;
  check('Chevrons: two arms (8 vertices, 4 triangles) a sample', chevrons.getAttribute('position').count === n * 8 && chevrons.index!.count === 2 * n * 12);
  visual.setStyle({ shape: 'ribbon' });
  const ribbon = visual.mesh.geometry;
  check('Ribbon: one quad a sample', ribbon.getAttribute('position').count === n * 4 && ribbon !== dashes);
  visual.setStyle({ shape: 'chevrons' });
  check('A shape is built once and reused', visual.mesh.geometry === chevrons);
  visual.setStyle({ shape: 'dashes' });
  check('Back to dashes: the same geometry', visual.mesh.geometry === dashes);
  const colour = colorOf(visual.mesh);
  for (const f of frames()) visual.update({ carS: f.carS, carSpeedMs: f.v, guide: f.g });
  check('Frames rewrite the same colour buffer', colorOf(visual.mesh) === colour);
  visual.setStyle({ opacity: 0.4 });
  check('Opacity is the material’s', (visual.mesh.material as THREE.MeshBasicMaterial).opacity === 0.4);
  visual.mesh.visible = false;
  visual.update({ carS: 100, carSpeedMs: 50, guide });
  check('Hidden: no urgencies worked out, nothing recoloured', visual.stats.urgencyEvals === 0 && visual.stats.coloured === 0);
  visual.mesh.visible = true;
  visual.update({ carS: 100, carSpeedMs: 50, guide });
  check('Shown again: every mark repainted', visual.stats.coloured === n);
  visual.dispose();
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('\nAll racing-line style checks passed.');
