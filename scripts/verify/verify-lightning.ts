/**
 * Headless checks for Ultra's lightning schedule (src/lib/render/lightning-schedule.ts).
 *
 *   npx tsx scripts/verify/verify-lightning.ts
 *
 *  1. Deterministic: the same seed and clock give the same flashes, a different seed others
 *  2. Only in heavy rain: none under LIGHTNING.fromRain, some in a storm
 *  3. The flicker stays under three flashes a second, and the level stays within 0..1
 *  4. The strike's numbers are in range
 */
import { LIGHTNING, lightningAt, stormShare } from '../../src/lib/render/lightning-schedule';

let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
};

const STEP = 1 / 120;
const sample = (seed: number, rain: number, fromS: number, toS: number) => {
  const out: Array<ReturnType<typeof lightningAt>> = [];
  for (let t = fromS; t < toS; t += STEP) out.push(lightningAt(seed, t, rain));
  return out;
};

// 1. deterministic
const a = sample(7, 1, 0, 300);
const b = sample(7, 1, 0, 300);
check('same seed and clock: the same flashes', JSON.stringify(a) === JSON.stringify(b));
const c = sample(8, 1, 0, 300);
check('another seed: other flashes', JSON.stringify(a) !== JSON.stringify(c));

// 2. heavy rain only
check('no storm share under the threshold', stormShare(LIGHTNING.fromRain - 0.01) === 0 && stormShare(0.35) === 0);
check('no flash in light rain', sample(7, 0.58, 0, 600).every((f) => f === null));
const flashesIn = (list: Array<ReturnType<typeof lightningAt>>) => new Set(list.filter((f) => f !== null).map((f) => f!.id)).size;
const storm = flashesIn(sample(7, 1, 0, 600));
const heavy = flashesIn(sample(7, 0.85, 0, 600));
check('a storm flashes now and then', storm >= 30 && storm <= 120, `${storm} in 10 min`);
check('heavy rain flashes less than a storm', heavy > 0 && heavy < storm, `${heavy} in 10 min`);

// 3. flicker rate and level
let rises = 0;
let maxRate = 0;
let window: number[] = [];
let prev = 0;
let levelOk = true;
let t = 0;
for (const f of a) {
  const level = f?.level ?? 0;
  if (!(level >= 0 && level <= 1)) levelOk = false;
  if (level > 0.5 && prev <= 0.5) {
    rises++;
    window.push(t);
  }
  window = window.filter((w) => t - w < 1);
  maxRate = Math.max(maxRate, window.length);
  prev = level;
  t += STEP;
}
check('levels within 0..1', levelOk);
check('under three bright strokes a second', maxRate < 3, `max ${maxRate}/s, ${rises} strokes in 5 min`);

// 4. strike numbers
const lit = a.filter((f) => f !== null) as NonNullable<ReturnType<typeof lightningAt>>[];
check('bearing, reach in 0..1; a shape seed', lit.every((f) => f.bearing >= 0 && f.bearing < 1 && f.reach >= 0 && f.reach < 1 && Number.isInteger(f.shape)));
check('some flashes show a bolt, some not', lit.some((f) => f.bolt) && lit.some((f) => !f.bolt));

if (failed) {
  console.log(`\n${failed} lightning check(s) failed.`);
  process.exit(1);
}
console.log('\nAll lightning checks passed.');
