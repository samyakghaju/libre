/**
 * The loading's stages in the `?perf=1` report (src/lib/render/load-timeline.ts, session-perf.ts): a long frame while
 * loading names the stage(s) it fell in, and the report lists the stages with their length and the programs each
 * linked, timed from the session's first frame (negative before it).
 *
 *   npx tsx scripts/verify/verify-load-timeline.ts
 */
import { formatLoadTimeline, stageAt, stagesDuring, type LoadMark } from '../../src/lib/render/load-timeline';
import { formatPerfReport } from '../../src/lib/render/session-perf';

let passed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (!cond) {
    console.error(`FAIL ${name} ${detail}`);
    process.exit(1);
  }
  passed++;
  console.log(`  ok  ${name}${detail ? `  (${detail})` : ''}`);
}

const marks: LoadMark[] = [
  { t: 1000, stage: 'session: renderer and scene', programs: null },
  { t: 1050, stage: 'session: environment and its bake', programs: 0 },
  { t: 13350, stage: 'session: lights, cars and effects', programs: 6 },
  { t: 13400, stage: 'loading frames: assets coming in', programs: 6 },
  { t: 15000, stage: 'shaders: assets in, opponents rebuilt', programs: 8 },
  { t: 15100, stage: 'warm-up: textures', programs: 130 },
  { t: 16000, stage: 'ready', programs: 150 },
];

check('before the first mark: no stage', stageAt(900, marks) === null);
check('a time inside a stage names it', stageAt(2000, marks)?.stage === 'session: environment and its bake');
check('a long frame across two stages names both', stagesDuring(1040, 13360, marks) === 'session: renderer and scene → session: environment and its bake → session: lights, cars and effects');
check('a long frame inside one stage names it', stagesDuring(14000, 14800, marks) === 'loading frames: assets coming in');
check('a frame after the loading names nothing', stagesDuring(17000, 18000, marks) === '');
check('a frame over many stages is shortened', stagesDuring(900, 17000, marks).includes('…'));

const lines = formatLoadTimeline(13400, marks);
check('one line per stage', lines.length === marks.length);
check('the bake: its length and programs, before the first frame', /-12\.35 s\s+12300 ms\s+6 programs\s+session: environment and its bake/.test(lines[1]), lines[1]);
check('the last stage has no length', /^\s*2\.60 s\s+-\s+ready$/.test(lines[6]), lines[6]);

const report = formatPerfReport({
  started: '2026-12-01 10:00',
  build: 'test',
  device: 'test',
  settings: 'High on WebGL',
  rows: [],
  notes: [
    { t: -12.3, text: 'long frame 12315 ms [loading: session: environment and its bake]' },
    { t: 0.2, text: 'long frame 300 ms' },
    { t: 65, text: 'graphics set to low' },
  ],
  durationS: 70,
  startup: null,
  loadStages: lines,
});
check('a time before the first frame reads as negative minutes:seconds', report.includes('\n-0:12  long frame 12315 ms'), report.split('\n').find((l) => l.includes('12315')) ?? '');
check('a time just after it reads 0:00', report.includes('\n0:00  long frame 300 ms'));
check('a minute on reads 1:05', report.includes('\n1:05  graphics set to low'));
check('the report lists the loading stages', report.includes('loading stages (s from the first frame, length, programs linked):') && report.includes('session: environment and its bake'));

console.log(`\nverify-load-timeline: ${passed} checks passed`);
