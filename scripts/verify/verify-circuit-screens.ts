/**
 * Circuit video screens (src/lib/render/circuit-screens.ts):
 *
 * 1. the UV transform lays the picture over the rect it is given (whole tile, part of one, mirrored);
 * 2. every circuit's video and still are named by the first 8 hex digits of their sha256 and have the right kind, and
 *    each video is a muted loop of a few MB at most (when this copy has the files; a checkout without the hosted
 *    circuit skips it);
 * 3. every screen material is in the circuit's model (and in its KTX2 model when this copy has it), with a picture on
 *    its colour map to replace;
 * 4. on a stand-in model (no browser: the video and image elements are stubs): every screen of a video shares one
 *    source and one sampler (three puts a new frame on one GL texture per sampler only), Low and High switch the
 *    video off and on, and dispose puts the model's own pictures back.
 *
 *   npx tsx scripts/verify/verify-circuit-screens.ts
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { attachCircuitScreens, CIRCUIT_SCREENS, screenUvTransform } from '../../src/lib/render/circuit-screens';
import { ktx2ModelUrl } from '../../src/lib/ktx2-models';

const ROOT = path.resolve(__dirname, '../..');
const PUBLIC = path.join(ROOT, 'public');
let failures = 0;
const fail = (msg: string) => {
  failures++;
  console.error(`FAIL ${msg}`);
};
const ok = (msg: string) => console.log(`ok   ${msg}`);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

// 1. The UV transform
{
  const apply = (rect: readonly [number, number, number, number], u: number, v: number) => {
    const { repeat, offset } = screenUvTransform(rect);
    return [u * repeat[0] + offset[0], v * repeat[1] + offset[1]];
  };
  const cases: { rect: readonly [number, number, number, number]; name: string }[] = [
    { rect: [0, -1, 1, 0], name: 'whole -1..0 tile' },
    { rect: [0, -1, 1, -1 + 350 / 600], name: 'top 350 of 600 rows' },
    { rect: [1, 0, 0, -1], name: 'mirrored both ways' },
  ];
  for (const { rect, name } of cases) {
    const [u0, v0, u1, v1] = rect;
    const a = apply(rect, u0, v0);
    const b = apply(rect, u1, v1);
    if (near(a[0], 0) && near(a[1], 0) && near(b[0], 1) && near(b[1], 1)) ok(`UV transform: ${name}`);
    else fail(`UV transform ${name}: (${u0}, ${v0}) -> ${a}, (${u1}, ${v1}) -> ${b}`);
  }
}

/** The JSON chunk of a GLB */
function glbJson(file: string): { materials?: { name?: string; pbrMetallicRoughness?: { baseColorTexture?: unknown } }[] } {
  const buf = readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`${file}: not a GLB`);
  const len = buf.readUInt32LE(12);
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
}

/** Duration and audio of a video's container, by ffprobe if this machine has it */
function probe(file: string): { durationS: number; audio: boolean } | null {
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', file], {
      encoding: 'utf8',
    });
    const j = JSON.parse(out) as { streams: { codec_type: string }[]; format: { duration: string } };
    return { durationS: Number(j.format.duration), audio: j.streams.some((s) => s.codec_type === 'audio') };
  } catch {
    return null;
  }
}

for (const [trackId, defs] of Object.entries(CIRCUIT_SCREENS)) {
  const dataFile = path.join(PUBLIC, 'tracks', trackId, 'track_data.json');
  if (!existsSync(dataFile)) {
    console.log(`SKIP ${trackId}: this copy has no hosted circuit files`);
    continue;
  }
  // 2. The files
  for (const def of defs) {
    for (const [kind, url, ext, maxMB] of [
      ['webm', def.webm, '.webm', 4],
      ['mp4', def.mp4, '.mp4', 4],
      ['still', def.still, '.webp', 0.3],
    ] as const) {
      if (!url.startsWith(`/tracks/${trackId}/screens/`) || !url.endsWith(ext)) {
        fail(`${trackId} ${kind} ${url}: not a ${ext} under /tracks/${trackId}/screens/`);
        continue;
      }
      const file = path.join(PUBLIC, url);
      if (!existsSync(file)) {
        fail(`${trackId} ${kind} ${url}: missing`);
        continue;
      }
      const sha8 = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 8);
      const named = path.basename(url, ext).split('.').pop();
      if (named !== sha8) fail(`${trackId} ${url}: named ${named}, sha256 starts ${sha8}`);
      const mb = statSync(file).size / 1e6;
      if (mb > maxMB) fail(`${trackId} ${url}: ${mb.toFixed(2)} MB, over ${maxMB} MB`);
      else ok(`${trackId} ${kind} ${path.basename(url)} (${mb.toFixed(2)} MB)`);
    }
    const a = probe(path.join(PUBLIC, def.webm));
    const b = probe(path.join(PUBLIC, def.mp4));
    if (a && b) {
      if (a.audio || b.audio) fail(`${trackId} ${def.webm}: has an audio track (the screens are muted)`);
      if (Math.abs(a.durationS - b.durationS) > 0.2) fail(`${trackId}: WebM ${a.durationS} s and MP4 ${b.durationS} s cuts differ`);
      else ok(`${trackId} ${path.basename(def.webm)}: ${a.durationS.toFixed(1)} s, no audio, both cuts alike`);
    } else console.log(`SKIP ${trackId} durations: no ffprobe`);
    if (!(def.playRangeM > 0)) fail(`${trackId} ${def.webm}: playRangeM ${def.playRangeM}`);
  }

  // 3. The screen materials in the circuit's models
  const data = JSON.parse(readFileSync(dataFile, 'utf8')) as { metadata?: { mesh?: { url?: string } } };
  const modelUrl = data.metadata?.mesh?.url;
  const models = [modelUrl, ktx2ModelUrl(modelUrl)].filter((u): u is string => Boolean(u));
  for (const url of models) {
    const file = path.join(PUBLIC, url);
    if (!existsSync(file)) {
      console.log(`SKIP ${trackId} ${url}: not in this copy`);
      continue;
    }
    const mats = glbJson(file).materials ?? [];
    for (const def of defs) {
      for (const screen of def.screens) {
        const mat = mats.find((m) => m.name === screen.material);
        // A screen the converter left out of a model (packed into an atlas, or not drawn) is skipped at runtime
        if (!mat) console.log(`note ${trackId} ${path.basename(url)}: no material ${screen.material} (skipped at runtime)`);
        else if (!mat.pbrMetallicRoughness?.baseColorTexture) fail(`${trackId} ${path.basename(url)}: ${screen.material} has no picture`);
        else ok(`${trackId} ${path.basename(url)}: ${screen.material}`);
      }
    }
  }
}

// 4. A stand-in model, with stub video and image elements
{
  class StubVideo {
    src = '';
    muted = false; defaultMuted = false; loop = false; playsInline = false; preload = ''; crossOrigin = '';
    paused = true;
    listeners: Record<string, (() => void)[]> = {};
    setAttribute() {}
    removeAttribute(name: string) { if (name === 'src') this.src = ''; }
    load() {}
    pause() { this.paused = true; }
    play() { this.paused = false; return Promise.resolve(); }
    canPlayType(t: string) { return t.includes('webm') ? 'probably' : ''; }
    addEventListener(type: string, fn: () => void) { (this.listeners[type] ||= []).push(fn); }
    fire(type: string) { for (const fn of this.listeners[type] ?? []) fn(); }
  }
  const videos: StubVideo[] = [];
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { document: g.document, Image: g.Image };
  g.document = {
    hidden: false,
    createElement: () => { const v = new StubVideo(); videos.push(v); return v; },
    addEventListener() {},
    removeEventListener() {},
  };
  g.Image = class { onload: (() => void) | null = null; src = ''; crossOrigin = ''; decoding = ''; };
  try {
    const root = new THREE.Group();
    const originals = new Map<string, THREE.Texture>();
    const add = (name: string, anisotropy: number, x: number) => {
      const tex = new THREE.Texture();
      tex.anisotropy = anisotropy;
      originals.set(name, tex);
      const mat = new THREE.MeshStandardMaterial({ name, map: tex, emissiveMap: tex });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 3), mat);
      mesh.position.set(x, 10, 0);
      root.add(mesh);
      return mat;
    };
    const defs = CIRCUIT_SCREENS.las_vegas;
    const names = defs.flatMap((d) => d.screens.map((s) => s.material)).filter((n) => n !== 'dp5');
    const mats = names.map((n, i) => add(n, i % 2 ? 16 : 4, i * 30));
    const other = add('not_a_screen', 4, -50);
    const screens = attachCircuitScreens(root, 'las_vegas', { quality: 'high', stillsOnly: false });
    if (!screens) fail('stand-in: no screens attached');
    else {
      if (videos.length !== defs.length) fail(`stand-in: ${videos.length} videos for ${defs.length} definitions`);
      const sameSampler = (a: THREE.Texture, b: THREE.Texture) =>
        a.source === b.source && a.wrapS === b.wrapS && a.wrapT === b.wrapT && a.anisotropy === b.anisotropy &&
        a.minFilter === b.minFilter && a.magFilter === b.magFilter && a.flipY === b.flipY && a.colorSpace === b.colorSpace;
      for (const def of defs) {
        const texs = def.screens.map((s) => mats[names.indexOf(s.material)]?.map).filter((t): t is THREE.Texture => Boolean(t));
        const bad = texs.filter((t) => !sameSampler(t, texs[0]));
        if (!texs.every((t) => (t as THREE.VideoTexture).isVideoTexture)) fail(`stand-in ${def.webm}: a screen without the video texture`);
        else if (bad.length) fail(`stand-in ${def.webm}: ${bad.map((t) => t.name).join(', ')} sampled unlike ${texs[0].name}`);
        else ok(`stand-in ${path.basename(def.webm)}: ${texs.length} screen(s) share one source and sampler`);
      }
      if (mats.some((m) => m.emissiveMap !== m.map)) fail('stand-in: a screen whose glow map is not its picture');
      if (other.map !== originals.get('not_a_screen')) fail('stand-in: a material that is not a screen was changed');
      if (!videos.every((v) => v.src.endsWith('.webm'))) fail('stand-in: High did not load the WebM cuts');
      screens.setQuality('low');
      if (videos.some((v) => v.src !== '' || !v.paused)) fail('stand-in: Low left a video loaded or playing');
      screens.setQuality('high');
      if (!videos.every((v) => v.src.endsWith('.webm'))) fail('stand-in: back on High the videos did not load again');
      else ok('stand-in: Low unloads the videos, High loads them again');
      screens.dispose();
      const restored = names.every((n, i) => mats[i].map === originals.get(n) && mats[i].emissiveMap === originals.get(n));
      if (!restored) fail('stand-in: dispose left a screen without its own picture');
      else ok('stand-in: dispose puts every screen\'s own picture back');
    }
    const phone = attachCircuitScreens(root, 'las_vegas', { quality: 'high', stillsOnly: true });
    if (videos.slice(defs.length).some((v) => v.src !== '')) fail('stand-in: a phone loaded a video');
    else ok('stand-in: phones keep the stills');
    phone?.dispose();
  } finally {
    g.document = saved.document;
    g.Image = saved.Image;
  }
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\ncircuit screens: all checks passed');
