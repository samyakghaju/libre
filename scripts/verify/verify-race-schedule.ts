/**
 * Checks of the scheduled races' timetable (src/lib/net/race-schedule.ts) and of which circuit and car each race is on
 * (src/lib/net/race-rotation.ts): 15-minute slots, the weekly challenge's pair at the top of every hour (a list pair in a
 * week whose pair has no AI plan), a shuffled list in between with no venue and no car twice in a row, races that fit
 * their slot, and the list's pairs, the weeks' pairs and the grid caps (grid-slots.ts) against the circuits' track
 * files where those are on this machine.
 *
 *   npx tsx scripts/verify/verify-race-schedule.ts
 *   LC_TRACK_FILES=<dir>[:<dir>…] npx tsx scripts/verify/verify-race-schedule.ts   (folders of <id>/track_data.json)
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_RACE_SLOT_S,
  nextRaceSlot,
  RACE_COUNTDOWN_MS,
  RACE_JOIN_CUTOFF_MS,
  raceSlot,
  START_GRID_MS,
} from '../../src/lib/net/race-schedule';
import {
  DRIVER_PACE,
  isWeeklySlot,
  pairsClash,
  planKeyOf,
  RACE_PAIRS,
  RACE_TARGET_S,
  raceLapsFor,
  racesFrom,
  scheduledRace,
  SLOW_PACE,
  venueOf,
  WEEKLY_PAIRS_WITHOUT_PLAN,
  weeklyRaceRuns,
  type RacePair,
  type ScheduledRace,
} from '../../src/lib/net/race-rotation';
import { gridSlotsOf, maxCarsOn, raceSeatsOn, STRAIGHT_GRID_CARS } from '../../src/lib/net/grid-slots';
import { tracksOwnPlanChecks } from '../../src/lib/sim/ai/plan-tracking';
import { challengeAt, challengeRaceLapS, CHALLENGE_ROTATION } from '../../src/lib/net/weekly-challenge';
import { isVehicleModelId } from '../../src/types/f1';
import { CARS } from '../../src/lib/cars/car-registry';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(70)} ${detail}`);
  if (!ok) failures.push(name);
};

const S = DEFAULT_RACE_SLOT_S;
const DAY_MS = 86_400_000;
const pairKey = (p: Pick<RacePair, 'trackId' | 'vehicle' | 'car'>) => `${p.trackId}|${p.car ?? p.vehicle}`;
const clock = (ms: number) => new Date(ms).toISOString().slice(11, 16);

// The slots
{
  check('slots: one race every 15 minutes', S === 900);
  const monday = Date.UTC(2026, 11, 7);
  const first = nextRaceSlot(monday - RACE_JOIN_CUTOFF_MS, S);
  check('slots: on :00, :15, :30 and :45', [0, 1, 2, 3, 4].map((i) => clock(raceSlot(first.index + i, S).startsMs)).join() === '00:00,00:15,00:30,00:45,01:00');
  const at = raceSlot(first.index + 5, S);
  check(
    'slots: entries close 35 s before the lights, the grid forms 30 s before (kept)',
    RACE_JOIN_CUTOFF_MS === 35_000 && START_GRID_MS === 30_000 && RACE_COUNTDOWN_MS === START_GRID_MS &&
      nextRaceSlot(at.startsMs - RACE_JOIN_CUTOFF_MS, S).index === at.index && nextRaceSlot(at.startsMs - RACE_JOIN_CUTOFF_MS + 1, S).index === at.index + 1,
  );
  // A 20-minute race's number and a 15-minute one's never meet: the old numbers stand for times years back
  const old = nextRaceSlot(Date.UTC(2026, 11, 1, 12), 1200);
  check('slots: a 20-minute race\'s number is a 15-minute race long past', raceSlot(old.index, S).startsMs < Date.UTC(2026, 11, 1) - 365 * DAY_MS);
  check('slots: the hour\'s first is the weekly one at any slot length', isWeeklySlot(first.index, S) && !isWeeklySlot(first.index + 1, S) && isWeeklySlot(first.index + 4, S));
}

// Five weeks of races, from a Monday, across a week's turn and the turn of the days
const FROM = Date.UTC(2026, 10, 30);
const WEEKS = 5;
const firstIndex = Math.ceil(FROM / (S * 1000));
const races: ScheduledRace[] = racesFrom(firstIndex, (WEEKS * 7 * DAY_MS) / (S * 1000), S);
{
  const clashes = races.slice(1).flatMap((r, i) => (pairsClash(r, races[i]) ? [`${clock(r.startsMs)} ${new Date(r.startsMs).toISOString().slice(0, 10)} ${pairKey(races[i])} -> ${pairKey(r)}`] : []));
  check('shuffle: no venue and no car twice in a row, over five weeks (day and week turns included)', clashes.length === 0, clashes.slice(0, 3).join('; '));

  const weekly = races.filter((r) => new Date(r.startsMs).getUTCMinutes() === 0);
  const notWeekly = races.filter((r) => new Date(r.startsMs).getUTCMinutes() !== 0);
  check(
    'shuffle: every :00 race is the weekly challenge\'s pair, and says so (in a week whose pair has an AI plan)',
    weekly.every((r) => {
      const w = challengeAt(r.startsMs).race;
      if (!weeklyRaceRuns(r.startsMs)) return true;
      return r.weekly && r.trackId === w.trackId && r.vehicle === w.vehicle && r.car === w.car && r.week === challengeAt(r.startsMs).id;
    }),
  );
  // 7 Dec 2026 (W50): the Liana at Monaco, which has no AI plan there. The :00 races are dealt from the list
  const w50 = weekly.filter((r) => r.week === '2026-W50');
  check(
    'swap: in W50 (the Liana at Monaco, no AI plan) every :00 race is a list pair, not called the weekly race',
    w50.length === 7 * 24 && !weeklyRaceRuns(Date.UTC(2026, 11, 7)) &&
      w50.every((r) => !r.weekly && r.trackId !== 'monaco' && RACE_PAIRS.some((p) => pairKey(p) === pairKey(r)) && r.week === '2026-W50'),
    `${new Set(w50.map(pairKey)).size} different pairs at :00`,
  );
  check(
    'swap: and the weeks either side of it race their own pair (W51 at RISE) or a list pair (W49, the MTR at Chang, no plan)',
    weekly.filter((r) => r.week === '2026-W51').every((r) => r.weekly && r.trackId === 'rwanda_official') &&
      weekly.filter((r) => r.week === '2026-W49').every((r) => !r.weekly && r.trackId !== 'chang'),
  );
  check(
    'shuffle: and no other race is on it (it runs once an hour)',
    notWeekly.every((r) => {
      const w = challengeAt(r.startsMs).race;
      return !r.weekly && !(r.trackId === w.trackId && r.vehicle === w.vehicle);
    }),
  );

  // Every pair, every day (but the week's own pair, if listed)
  const days = new Map<number, Set<string>>();
  for (const r of notWeekly) {
    const d = Math.floor(r.startsMs / DAY_MS);
    if (!days.has(d)) days.set(d, new Set());
    days.get(d)!.add(pairKey(r));
  }
  const missing = [...days].flatMap(([d, seen]) => {
    const w = challengeAt(d * DAY_MS).race;
    return RACE_PAIRS.filter((p) => !(p.trackId === w.trackId && p.vehicle === w.vehicle) && !seen.has(pairKey(p))).map((p) => `${new Date(d * DAY_MS).toISOString().slice(0, 10)} ${pairKey(p)}`);
  });
  check('shuffle: every pair of the list runs every day', missing.length === 0, missing.slice(0, 3).join('; '));

  // The same clock time on different days: different races (the old rotation's fault)
  const byTime = new Map<string, Set<string>>();
  const timesOfPair = new Map<string, Set<string>>();
  for (const r of notWeekly.slice(0, 28 * 72)) {
    const t = clock(r.startsMs);
    if (!byTime.has(t)) byTime.set(t, new Set());
    byTime.get(t)!.add(pairKey(r));
    if (!timesOfPair.has(pairKey(r))) timesOfPair.set(pairKey(r), new Set());
    timesOfPair.get(pairKey(r))!.add(t);
  }
  const fewest = Math.min(...[...byTime.values()].map((s) => s.size));
  check('shuffle: over four weeks each clock time sees at least 10 different pairs', byTime.size === 72 && fewest >= 10, `fewest ${fewest} at one of ${byTime.size} times`);
  const narrowest = Math.min(...[...timesOfPair.values()].map((s) => s.size));
  check('shuffle: and each pair runs at 40 or more different clock times', timesOfPair.size === RACE_PAIRS.length && narrowest >= 40, `narrowest ${narrowest} of 72`);
  const dayOrder = (d: number) => notWeekly.filter((r) => Math.floor(r.startsMs / DAY_MS) === d).map(pairKey).join();
  const d0 = Math.floor(FROM / DAY_MS);
  check('shuffle: two days never run in the same order', new Set(Array.from({ length: 28 }, (_, i) => dayOrder(d0 + i))).size === 28);
  // The same pair again within six races only when nothing else fits
  let soon = 0;
  for (let i = 0; i < notWeekly.length; i++) {
    for (let j = Math.max(0, i - 4); j < i; j++) if (pairKey(notWeekly[j]) === pairKey(notWeekly[i])) soon++;
  }
  check('shuffle: a pair seldom comes back within the next four shuffled races', soon <= notWeekly.length * 0.01, `${soon} of ${notWeekly.length}`);
}

// Every week of the rotation, round once: no clash anywhere (a swapped :00 race included, and around every week's and
// day's turn), the weekly race only in a week whose pair has a plan, and a sane deal on every day
{
  const n = CHALLENGE_ROTATION.length;
  const from = Math.ceil(Date.UTC(2026, 10, 9) / (S * 1000));
  const all = racesFrom(from, (n * 7 * DAY_MS) / (S * 1000), S);
  const clashes = all.slice(1).flatMap((r, i) => (pairsClash(r, all[i]) ? [`${new Date(r.startsMs).toISOString().slice(0, 16)} ${pairKey(all[i])} -> ${pairKey(r)}`] : []));
  check(`rotation: no venue and no car twice in a row over all ${n} weeks`, clashes.length === 0, clashes.slice(0, 3).join('; '));
  const swapped = new Set<string>();
  const wrong: string[] = [];
  for (const r of all) {
    const top = new Date(r.startsMs).getUTCMinutes() === 0;
    const w = challengeAt(r.startsMs).race;
    const runs = !WEEKLY_PAIRS_WITHOUT_PLAN.has(planKeyOf(w));
    if (runs !== weeklyRaceRuns(r.startsMs)) wrong.push(`${r.week}: weeklyRaceRuns`);
    if (top && runs && !(r.weekly && r.trackId === w.trackId && r.vehicle === w.vehicle)) wrong.push(`${r.week} ${clock(r.startsMs)}: not the week's pair`);
    if (top && !runs) {
      swapped.add(r.week);
      if (r.weekly || !RACE_PAIRS.some((p) => pairKey(p) === pairKey(r))) wrong.push(`${r.week} ${clock(r.startsMs)}: ${pairKey(r)} weekly=${r.weekly}`);
    }
    if (!top && r.weekly) wrong.push(`${r.week} ${clock(r.startsMs)}: weekly off the hour`);
  }
  const swapWeeks = CHALLENGE_ROTATION.filter((c) => WEEKLY_PAIRS_WITHOUT_PLAN.has(planKeyOf(c.race))).length;
  check(
    'rotation: the :00 race is the week\'s pair where it has a plan, else a list pair not called weekly',
    wrong.length === 0 && swapped.size === swapWeeks,
    `${swapped.size} of ${n} weeks swap; ${wrong.slice(0, 3).join('; ')}`,
  );
  // A day of a swapped week deals 96 races from the list: every pair runs, none much more often than the others
  const perDay = new Map<number, Map<string, number>>();
  for (const r of all) {
    if (r.weekly) continue;
    const d = Math.floor(r.startsMs / DAY_MS);
    if (!perDay.has(d)) perDay.set(d, new Map());
    const m = perDay.get(d)!;
    m.set(pairKey(r), (m.get(pairKey(r)) ?? 0) + 1);
  }
  const badDays = [...perDay].flatMap(([d, m]) => {
    const w = challengeAt(d * DAY_MS).race;
    const want = RACE_PAIRS.filter((p) => !(p.trackId === w.trackId && p.vehicle === w.vehicle)).length;
    const counts = [...m.values()];
    return m.size !== want || Math.max(...counts) - Math.min(...counts) > 3 ? [`${new Date(d * DAY_MS).toISOString().slice(0, 10)} ${m.size} pairs ${Math.min(...counts)}-${Math.max(...counts)}`] : [];
  });
  check('rotation: every day deals every list pair, each within 3 races of the others', badDays.length === 0, badDays.slice(0, 3).join('; '));
  const keys = new Set(CHALLENGE_ROTATION.map((c) => planKeyOf(c.race)));
  const stale = [...WEEKLY_PAIRS_WITHOUT_PLAN].filter((k) => !keys.has(k));
  const listed = RACE_PAIRS.filter((p) => WEEKLY_PAIRS_WITHOUT_PLAN.has(planKeyOf(p)));
  check('rotation: every pair without a plan is a week\'s pair, and none is on the list', stale.length === 0 && listed.length === 0, [...stale, ...listed.map(pairKey)].join());
  // A swapped :00 race and the races either side of it are worked out the same from any day (the day's opener)
  const at = all.findIndex((r) => r.week === '2026-W50' && new Date(r.startsMs).getUTCHours() === 0 && new Date(r.startsMs).getUTCMinutes() === 0);
  const cold = [at - 1, at, at + 1].map((i) => scheduledRace(from + i, S, [...RACE_PAIRS]));
  check('rotation: a swapped day\'s first race and the race before it are the same worked out cold', JSON.stringify(cold) === JSON.stringify(all.slice(at - 1, at + 2)));
}

// The grid caps
{
  check('grid: a scheduled race at Chang seats 12 (its 13th slot is in the final hairpin), Le Mans 13', raceSeatsOn('chang') === 12 && raceSeatsOn('le_mans_82') === 13);
  check('grid: a private room races the whole grid, corner or not (Chang 20, Dunsfold 20)', maxCarsOn('chang') === 20 && maxCarsOn('chang', 20) === 20 && maxCarsOn('dunsfold') === 20);
  check('grid: a circuit straight to its last slot seats its slots (RISE: 20, Goodwood: 7, a mod: 20 or its own)', raceSeatsOn('rwanda_official') === 20 && raceSeatsOn('goodwood') === 7 && maxCarsOn('rwanda_official') === 20 && maxCarsOn('goodwood') === 7 && maxCarsOn('some_mod') === 20 && maxCarsOn('some_mod', 16) === 16);
  check('grid: every cap is under its circuit\'s slots', Object.entries(STRAIGHT_GRID_CARS).every(([id, n]) => n >= 1 && n < gridSlotsOf(id)));
}

// The server works any race out alone: the same answer in any order, and a day leans on no other
{
  const copy = [...RACE_PAIRS];
  const at = firstIndex + 9 * 96 + 37;
  const later = [at + 96 * 3, at + 1, at, at - 96].map((i) => scheduledRace(i, S, copy));
  const sooner = [at - 96, at, at + 1, at + 96 * 3].map((i) => scheduledRace(i, S, RACE_PAIRS)).reverse();
  check('server: a race is the same worked out cold, in any order', JSON.stringify(later) === JSON.stringify(sooner));
}

// The races fit their slot
{
  const slack = (S * 1000 - RACE_JOIN_CUTOFF_MS) / 1000;
  /** A slow driver's race: start and formation, then the laps at SLOW_PACE */
  const slowS = (lapS: number, laps: number) => 60 + laps * lapS * SLOW_PACE;
  const goodMin = (lapS: number) => (raceLapsFor(lapS) * lapS * DRIVER_PACE) / 60;
  const listBad = RACE_PAIRS.filter((p) => raceLapsFor(p.lapS) < 3 || goodMin(p.lapS) < 6.5 || goodMin(p.lapS) > 9.5 || slowS(p.lapS, raceLapsFor(p.lapS)) > slack - 120);
  check(
    'length: every listed pair is 3 laps or more and 6.5-9.5 min at a good pace, a slow driver done 2 min before entries close',
    RACE_TARGET_S === 480 && listBad.length === 0,
    listBad.map(pairKey).join(),
  );
  const weekBad = CHALLENGE_ROTATION.flatMap(({ race }) => {
    const lapS = challengeRaceLapS(race.trackId, race.vehicle);
    if (lapS === null) return [`${race.trackId}|${race.vehicle}: no lap estimate`];
    return slowS(lapS, raceLapsFor(lapS)) > slack - 120 || goodMin(lapS) > 9.5 ? [`${race.trackId}|${race.vehicle}`] : [];
  });
  check('length: every week\'s hourly race fits too (Le Mans in two laps)', weekBad.length === 0, weekBad.join());
}

// The list itself
{
  check('list: 20 pairs, each a known circuit id and car', RACE_PAIRS.length === 20 && RACE_PAIRS.every((p) => isVehicleModelId(p.vehicle) && /^[a-z0-9_]+$/.test(p.trackId)));
  // (The car list is the hosted build's: NEXT_PUBLIC_HOSTED_CONTENT=1)
  const hosted = CARS.some((c) => c.physics === 'amg-gt3');
  check(
    `list: a named car is one of its vehicle's${hosted ? '' : ' (skipped: no hosted car list)'}`,
    !hosted || RACE_PAIRS.every((p) => p.car === undefined || CARS.some((c) => c.id === p.car && c.physics === p.vehicle)),
  );
  check('list: no pair twice', new Set(RACE_PAIRS.map((p) => `${p.trackId}|${p.vehicle}`)).size === RACE_PAIRS.length);
  const classes = new Map<string, number>();
  for (const p of RACE_PAIRS) classes.set(p.vehicle, (classes.get(p.vehicle) ?? 0) + 1);
  check('list: GT3 most, but under half (no car twice in a row)', (classes.get('amg-gt3') ?? 0) >= 5 && (classes.get('amg-gt3') ?? 0) < RACE_PAIRS.length / 2, JSON.stringify(Object.fromEntries(classes)));
  // Venues: layouts of one venue share the first word of their id, different venues never do
  const ids = [...new Set([...RACE_PAIRS.map((p) => p.trackId), ...CHALLENGE_ROTATION.map((c) => c.race.trackId)])];
  const VENUES: Record<string, string[]> = {
    rwanda: ['rwanda_official', 'rwanda_official_short'],
    okayama: ['okayama'],
    spielberg: ['spielberg', 'spielberg_south'],
    riverside: ['riverside', 'riverside_short'],
    watkins: ['watkins_glen', 'watkins_glen_short'],
    vir: ['vir', 'vir_north'],
  };
  check(
    'list: a venue\'s layouts count as one circuit',
    Object.entries(VENUES).every(([v, layouts]) => layouts.every((id) => venueOf(id) === v)) && ids.every((id) => ids.filter((o) => venueOf(o) === venueOf(id)).every((o) => o.startsWith(venueOf(id)))),
  );
}

// No client file works a race's pair out: only the Worker and the checks import race-rotation.ts
{
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(name) && !path.endsWith('race-rotation.ts') && /from ["'][^"']*race-rotation["']/.test(readFileSync(path, 'utf8'))) offenders.push(path);
    }
  };
  walk(join(__dirname, '../../src'));
  check('the game never imports the pair list: the server says each race\'s pair', offenders.length === 0, offenders.join());
}

// Against the circuits' files, where they are here: the car's plan check passed, the grid holds 24, the lap is the plan's;
// the weeks without a plan are the ones listed; the grid caps are what the files measure
{
  const dirs = (process.env.LC_TRACK_FILES ?? join(__dirname, '../../public/tracks')).split(':').filter((d) => d.length > 0);
  const fileOf = (id: string) => dirs.map((d) => join(d, id, 'track_data.json')).find((f) => existsSync(f));
  type Check = { ok: boolean; planLapS: number };
  type TrackFile = {
    metadata: { aiPlans?: Record<string, Check>; aiPlansByLine?: Record<string, Record<string, Check>>; sampleSpacingM: number; lengthMeters: number };
    samples: { t: [number, number, number] }[];
    spawnGrid: { s: number }[];
  };
  const files = new Map<string, TrackFile | null>();
  const load = (id: string): TrackFile | null => {
    if (!files.has(id)) {
      const file = fileOf(id);
      files.set(id, file ? (JSON.parse(readFileSync(file, 'utf8')) as TrackFile) : null);
    }
    return files.get(id)!;
  };
  /** The line each car's profile drives (its sim's `racingLine`): a road car drives the road line only where it passed */
  const PROFILE_LINE: Record<string, string> = {
    lc26: 'f1',
    'amg-gt3': 'gt3',
    'lc-lmdh': 'gt3',
    'mtr-496r': 'gt3',
    'zonda-c12r': 'gt3',
    'nissan-r33-jgtc': 'gt3',
    'nissan-r32-jtcc': 'road',
    liana: 'road',
    'vw-scirocco-gtx': 'road',
    'porsche-934-rsr': 'road',
    'bmw-m6-gt3': 'gt3',
  };
  /** The car's plan check here, as `racingLineFor` and `planCheckFor` (track-data.ts) read it */
  const planOf = (data: TrackFile, vehicle: string): Check | undefined => {
    const m = data.metadata;
    let line = PROFILE_LINE[vehicle] ?? 'gt3';
    if (line === 'road') line = m.aiPlansByLine?.road?.[vehicle]?.ok === true ? 'road' : 'gt3';
    const own = m.aiPlansByLine?.[line]?.[vehicle];
    return own || line === 'road' || tracksOwnPlanChecks(vehicle) ? own : m.aiPlans?.[vehicle];
  };
  const headingAt = (data: TrackFile, s: number) => {
    const m = data.metadata;
    const n = data.samples.length;
    const t = data.samples[((Math.floor((((s % m.lengthMeters) + m.lengthMeters) % m.lengthMeters) / m.sampleSpacingM) % n) + n) % n].t;
    return Math.atan2(t[0], t[2]);
  };
  const turnDeg = (data: TrackFile, from: number, to: number) => (Math.abs(((headingAt(data, to) - headingAt(data, from) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * 180) / Math.PI;

  let looked = 0;
  const bad: string[] = [];
  for (const p of RACE_PAIRS) {
    const data = load(p.trackId);
    if (!data) continue;
    looked++;
    const plan = planOf(data, p.vehicle);
    if (!plan?.ok) bad.push(`${pairKey(p)}: no passed plan check`);
    else if (Math.abs(plan.planLapS - p.lapS) > 1) bad.push(`${pairKey(p)}: lap ${p.lapS} vs plan ${plan.planLapS.toFixed(1)}`);
    // The road's heading over 24 grid slots (12 rows of 16 m) behind the pole
    const pole = data.spawnGrid[0].s;
    let turn = 0;
    for (let k = 0; k < 24; k++) turn = Math.max(turn, turnDeg(data, pole, pole - k * 8));
    if (turn > 20) bad.push(`${p.trackId}: the grid turns ${turn.toFixed(0)} degrees`);
  }
  check(`track files: plan check passed, lap within 1 s of the plan's, 24-car grid straight (${looked} of ${RACE_PAIRS.length} pairs here)`, bad.length === 0, bad.join('; '));

  // The weeks' pairs: listed as without a plan exactly where the car has no passed check on the circuit
  const weekKeys = [...new Set(CHALLENGE_ROTATION.map((c) => planKeyOf(c.race)))];
  const weekBad: string[] = [];
  let weeksLooked = 0;
  for (const key of weekKeys) {
    const [trackId, vehicle] = key.split('|');
    const data = load(trackId);
    if (!data) continue;
    weeksLooked++;
    const passed = planOf(data, vehicle)?.ok === true;
    if (passed === WEEKLY_PAIRS_WITHOUT_PLAN.has(key)) weekBad.push(`${key}: ${passed ? 'has a passed plan, listed as without' : 'no passed plan, not listed'}`);
  }
  check(`track files: the weeks' pairs without a passed plan check are the ones listed (${weeksLooked} of ${weekKeys.length} pairs here)`, weekBad.length === 0, weekBad.join('; '));

  // Every circuit here: the cars its grid holds before the road turns 20 degrees from the pole, at its own slots (and
  // every sample between), are what grid-slots.ts says
  const ids = [...new Set(dirs.flatMap((d) => (existsSync(d) ? readdirSync(d) : [])))].filter((id) => !id.startsWith('_') && fileOf(id) !== undefined).sort();
  const gridBad: string[] = [];
  const measured: string[] = [];
  for (const id of ids) {
    const data = load(id);
    if (!data || !Array.isArray(data.spawnGrid) || data.spawnGrid.length === 0) continue;
    const m = data.metadata;
    const pole = data.spawnGrid[0].s;
    const behind = (s: number) => (((pole - s) % m.lengthMeters) + m.lengthMeters) % m.lengthMeters;
    let turn = 0;
    let holds = 0;
    for (let i = 0; i < data.spawnGrid.length; i++) {
      const back = behind(data.spawnGrid[i].s);
      for (let x = 0; x <= back; x += m.sampleSpacingM / 2) turn = Math.max(turn, turnDeg(data, pole, pole - x));
      turn = Math.max(turn, turnDeg(data, pole, data.spawnGrid[i].s));
      if (turn < 20) holds = i + 1;
      else break;
    }
    const want = Math.min(holds, data.spawnGrid.length);
    const capped = holds < data.spawnGrid.length;
    if (capped) measured.push(`${id} ${holds}`);
    const listed = Object.hasOwn(STRAIGHT_GRID_CARS, id) ? STRAIGHT_GRID_CARS[id] : undefined;
    if (capped ? listed !== want : listed !== undefined) gridBad.push(`${id}: holds ${want} of ${data.spawnGrid.length}, listed ${listed ?? 'none'}`);
  }
  check(`track files: every grid's cap where it runs into a corner is the one listed (${ids.length} circuits here)`, gridBad.length === 0, gridBad.join('; ') || measured.join(', '));
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll race schedule checks passed');
