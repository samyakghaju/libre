/**
 * Headless checks of a scheduled race entered while the player does something else (src/lib/sim/race-queue.ts,
 * playtest 4 Dec 2026 #1 and #13): what leaves the race is asked first, Drive on the race's circuit and car stays
 * entered, an AI race, its qualifying or a career drive is never pulled out of, and the "Grid in 30 s" notice comes half
 * a minute before the grid forms.
 *
 * What this cannot see: the dialog and the handlers in LibreCorsaSimulator (useRaceQueue), which the headless browser
 * run checks.
 *
 *   npx tsx scripts/verify/verify-race-queue.ts
 */
import { RACE_COUNTDOWN_MS } from '../../src/lib/net/race-schedule';
import { awayFromQueue, GRID_SOON_MS, gridSoonAt, leavesRaceQueue, type QueueAction } from '../../src/lib/sim/race-queue';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(76)} ${detail}`);
  if (!ok) failures.push(name);
};

// What leaves the race entered
{
  const always: QueueAction[] = ['career', 'raceAi', 'timeTrial'];
  check('a career drive, an AI race and a time trial leave the race entered', always.every((a) => leavesRaceQueue(a, true)));
  check('…and ask nothing when not entered', [...always, 'car', 'circuit'].every((a) => !leavesRaceQueue(a as QueueAction, false)));
  check('a car the race refuses leaves it; the race\'s own car does not', leavesRaceQueue('car', true, { carAllowed: false }) && !leavesRaceQueue('car', true, { carAllowed: true }));
  check(
    'another circuit leaves it; the race\'s own circuit does not (Drive there stays entered)',
    leavesRaceQueue('circuit', true, { trackId: 'okayama', raceTrackId: 'chang' }) && !leavesRaceQueue('circuit', true, { trackId: 'chang', raceTrackId: 'chang' })
  );
  check('a circuit picked before the race\'s circuit is known leaves it', leavesRaceQueue('circuit', true, { trackId: 'chang', raceTrackId: null }));
}

// What the race never pulls the player out of
{
  const idle = { aiRace: false, aiQualifying: false, career: false };
  check('practice (Drive) is not away: the race takes the player to its grid', !awayFromQueue(idle));
  check(
    'an AI race, its qualifying, a career drive or its loading are away',
    awayFromQueue({ ...idle, aiRace: true }) && awayFromQueue({ ...idle, aiQualifying: true }) && awayFromQueue({ ...idle, career: true })
  );
}

// "Grid in 30 s"
{
  const startsMs = 10_000_000;
  const at = gridSoonAt(startsMs, startsMs - 5 * 60_000);
  check('the grid notice is due 30 s before the grid forms (a minute before the lights)', at === startsMs - RACE_COUNTDOWN_MS - GRID_SOON_MS && GRID_SOON_MS === 30_000, `${at === null ? 'none' : (startsMs - at) / 1000} s before the lights`);
  check('practice started a moment late still gets it', gridSoonAt(startsMs, startsMs - 59_000) !== null);
  check('started after it (under the grid\'s half minute away): none, it would say the wrong time', gridSoonAt(startsMs, startsMs - 40_000) === null);
  check('no start known: none', gridSoonAt(null, startsMs) === null);
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll race queue checks passed');
