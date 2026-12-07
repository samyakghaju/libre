/**
 * Headless checks of the replay clip export's choices (src/lib/replay-clip/): the clip's size and rate, the H.264
 * level each size needs, the codec order (H.264 in MP4 first, then VP9 and AV1 in WebM), the sound each container
 * takes (AAC in MP4, Opus in WebM), the lengths offered and the longest clip the storage or memory allows, how the
 * sound's samples are cut from the mix's runs and laid between the frames, the frame and sample counts and the file
 * name. The encoding itself needs a browser's WebCodecs; it is checked by exporting a clip in Chromium.
 *
 *   npx tsx scripts/verify/verify-replay-clip.ts
 */
import {
  avcLevel,
  clipAudioCandidate,
  clipAudioEncoderConfig,
  clipBitrate,
  clipBytes,
  clipCodecCandidates,
  clipEncoderConfig,
  clipExportAvailable,
  clipLengthOptions,
  clipMaxSeconds,
  clipSize,
  CLIP_AUDIO_BITRATE,
  CLIP_FPS,
  CLIP_HEIGHT,
  CLIP_MAX_S,
} from '../../src/lib/replay-clip/clip-codec';
import { clipFrameCount, clipSampleCount } from '../../src/lib/replay-clip/clip-sink';
import { ClipSampleWindow } from '../../src/lib/replay-clip/clip-tap';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(70)} ${detail}`);
  if (!ok) failures.push(name);
};

check('1080p on a desktop, 720p on a phone or tablet; 60 and 30 fps', CLIP_HEIGHT.desktop === 1080 && CLIP_HEIGHT.touch === 720 && CLIP_FPS.desktop === 60 && CLIP_FPS.touch === 30);
check('16:9 at the target height from a taller canvas', JSON.stringify(clipSize(2160, 1080)) === '{"width":1920,"height":1080}' && JSON.stringify(clipSize(1800, 720)) === '{"width":1280,"height":720}');
const small = clipSize(901, 1080);
check('never taller than the canvas, even on both sides', small.height === 900 && small.width === 1600 && small.width % 2 === 0 && small.height % 2 === 0, JSON.stringify(small));
check('at least 360 high', clipSize(200, 1080).height === 360 && clipSize(200, 1080).width === 640);
check('H.264 level by size and rate', avcLevel(1920, 1080, 60) === '2A' && avcLevel(1920, 1080, 30) === '28' && avcLevel(1280, 720, 60) === '20' && avcLevel(1280, 720, 30) === '1F', [avcLevel(1920, 1080, 60), avcLevel(1920, 1080, 30), avcLevel(1280, 720, 60), avcLevel(1280, 720, 30)].join(' '));
const order = clipCodecCandidates(1920, 1080, 60);
check('H.264 High, Main, Baseline first, then VP9, then AV1', order.map((c) => c.mux).join() === 'avc,avc,avc,vp9,vp9,av1,av1' && order[0].codec === 'avc1.64002A' && order[1].codec === 'avc1.4D402A' && order[2].codec === 'avc1.42E02A', order.map((c) => c.codec).join(' '));
check('bitrate: about 10 Mbit/s for 1080p60, 2.2 for 720p30, capped at 16', clipBitrate(1920, 1080, 60) === 9_953_280 && clipBitrate(1280, 720, 30) === 2_211_840 && clipBitrate(3840, 2160, 60) === 16_000_000);
const avc = clipEncoderConfig({ codec: 'avc1.64002A', mux: 'avc', width: 1920, height: 1080, fps: 60, bitrate: 16e6 });
const vp9 = clipEncoderConfig({ codec: 'vp09.00.41.08', mux: 'vp9', width: 1920, height: 1080, fps: 60, bitrate: 16e6 });
check('H.264 asks for the avc (MP4) layout, VP9 asks for none', avc.avc?.format === 'avc' && vp9.avc === undefined && avc.framerate === 60 && avc.latencyMode === 'quality');
check('frames in a clip', clipFrameCount(100, 120, 60) === 1200 && clipFrameCount(0, 10, 30) === 300 && clipFrameCount(5, 5, 60) === 1);
check('no browser here: no export', clipExportAvailable() === false);
check('samples in a clip', clipSampleCount(100, 120, 48000) === 960_000 && clipSampleCount(0, 0.5, 44100) === 22050);

// The sound each container takes
const aac = clipAudioEncoderConfig(clipAudioCandidate('mp4', 48000));
const opus = clipAudioEncoderConfig(clipAudioCandidate('webm', 44100));
check('MP4 takes AAC-LC (raw, described), WebM takes Opus; stereo at the mix\'s rate', aac.codec === 'mp4a.40.2' && aac.aac?.format === 'aac' && aac.numberOfChannels === 2 && aac.sampleRate === 48000 && opus.codec === 'opus' && opus.aac === undefined && opus.sampleRate === 44100);
const mp4 = { bitrate: clipBitrate(1920, 1080, 60), audio: clipAudioCandidate('mp4', 48000) };
check('size estimate: picture and sound bit rates over the length', Math.abs(clipBytes(mp4, 60) - ((9_953_280 + CLIP_AUDIO_BITRATE) * 60) / 8) < 1 && clipBytes({ bitrate: 8e6, audio: null }, 10) === 10e6);

// The longest clip: the private storage's room, else memory; never past the replay buffer
const perS = clipBytes(mp4, 1);
check('on disk: 80 % of the free room, capped at 20 min', clipMaxSeconds(mp4, 1e12, false) === CLIP_MAX_S && clipMaxSeconds(mp4, perS * 100, false) === 80);
check('in memory: 256 MB on a desktop, 96 MB on a phone', clipMaxSeconds(mp4, null, false) === Math.floor((256 * 1024 * 1024) / perS) && clipMaxSeconds(mp4, null, true) === Math.floor((96 * 1024 * 1024) / perS), `${clipMaxSeconds(mp4, null, false)} s / ${clipMaxSeconds(mp4, null, true)} s`);

// The lengths offered
const fmt = (o: { s: number; whole: boolean }[]) => o.map((x) => (x.whole ? `all:${x.s}` : String(x.s))).join(',');
check('a long replay: every preset, then the whole of it', fmt(clipLengthOptions(1000, 1200)) === '15,30,60,120,300,600,all:1000', fmt(clipLengthOptions(1000, 1200)));
check('the whole replay only when it fits', fmt(clipLengthOptions(1000, 200)) === '15,30,60,120', fmt(clipLengthOptions(1000, 200)));
check('no "whole" twice: a replay of 30.3 s offers 15 and 30', fmt(clipLengthOptions(30.3, 1200)) === '15,30', fmt(clipLengthOptions(30.3, 1200)));
check('a replay of 45 s: 15, 30 and all 45', fmt(clipLengthOptions(45.7, 1200)) === '15,30,all:45', fmt(clipLengthOptions(45.7, 1200)));
check('too short for a preset: what there is', fmt(clipLengthOptions(8.4, 1200)) === 'all:8', fmt(clipLengthOptions(8.4, 1200)));

// The sound's samples cut from the tap's runs
const runOf = (first: number, n: number) => {
  const l = new Float32Array(n);
  for (let i = 0; i < n; i++) l[i] = first + i;
  return l;
};
const cut = (startFrame: number, needed: number, runs: [number, number][]) => {
  const w = new ClipSampleWindow(startFrame, needed);
  const got: number[] = [];
  for (const [first, n] of runs) {
    const l = runOf(first, n);
    w.take(first, l, l, (a) => got.push(...a));
  }
  return { got, complete: w.complete };
};
const a1 = cut(1000, 5000, [[0, 4096], [4096, 4096], [8192, 4096]]);
check('the clip starts at its frame and ends after its length, across runs', a1.complete && a1.got.length === 5000 && a1.got[0] === 1000 && a1.got[4999] === 5999);
const a2 = cut(4096, 4096, [[0, 4096], [4096, 4096], [8192, 4096]]);
check('a run before the clip is skipped, one after it unused', a2.complete && a2.got.length === 4096 && a2.got[0] === 4096 && a2.got[4095] === 8191);
const a3 = cut(100, 300, [[0, 128], [256, 256]]);
check('a gap between runs is silence, so the sound keeps its place', a3.complete && a3.got.length === 300 && a3.got[27] === 127 && a3.got[28] === 0 && a3.got[155] === 0 && a3.got[156] === 256 && a3.got[299] === 399, `${a3.got[27]} ${a3.got[28]} ${a3.got[156]} ${a3.got[299]}`);
const a4 = cut(0, 10, [[0, 4], [4, 4]]);
check('not complete until every sample has come', !a4.complete && a4.got.length === 8);

void (async () => {
  const { clipFileName, indexPast } = await import('../../src/lib/replay-clip/clip-export').catch(() => ({ clipFileName: null, indexPast: null }));
  // The sound's chunks go into the file between the frames, each before the first frame not earlier than it
  const soundUs = [0, 21_333, 42_667, 64_000, 85_333];
  check('sound chunks laid in by time between the frames', indexPast !== null && indexPast(soundUs, 0, 0, (t) => t) === 1 && indexPast(soundUs, 1, 16_667, (t) => t) === 1 && indexPast(soundUs, 1, 33_333, (t) => t) === 2 && indexPast(soundUs, 2, 1e9, (t) => t) === 5);
  // The encoder module needs the muxers only; outside a browser it still loads (nothing runs until a clip is made)
  check('the file name: circuit and local time, no odd characters', clipFileName !== null && clipFileName('rwanda/official short', 'mp4', new Date(2026, 10, 30, 9, 5)) === 'librecorsa-rwandaofficialshort-2026-11-30-0905.mp4', String(clipFileName?.('rwanda/official short', 'mp4', new Date(2026, 10, 30, 9, 5))));
  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log('\nAll replay clip checks passed.');
})();
