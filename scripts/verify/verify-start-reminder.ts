/**
 * How a multiplayer race's start reaches the player (`start-reminder.ts`, issue #222):
 *   npx tsx scripts/verify/verify-start-reminder.ts
 *
 * Scheduled races and rooms put everyone on the grid 30 s before the lights (a rolling start keeps its short
 * countdown), and entries close before the grid forms. The HUD shows one start message at a time: the clock while the
 * player waits for the grid, on the grid the tip for the launch the start asks for (the throttle cue for an assisted
 * one), under the lights the manual start's checklist, also for a grid joined late or an older host's short countdown.
 * The pip plays once per race as its grid forms. The launch tip follows the session's own call on a manual start.
 */
import { startLaunch, startView, GridCallWatch, type StartNotice } from '../../src/lib/sim/start-reminder';
import { RACE_COUNTDOWN_MS, RACE_JOIN_CUTOFF_MS, START_GRID_MS } from '../../src/lib/net/race-schedule';
import { ROOM_GRID_MS, roomStartCountdownMs } from '../../src/lib/sim/multiplayer-sync';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(72)} ${detail}`);
  if (!ok) failures.push(name);
};

console.log('\n== The launch tip');
const own = { ownLaunch: 'manual' as const, autoGearbox: false };
check('scheduled race, own Launch manual: manual', startLaunch(own) === 'manual');
check('scheduled race, own Launch assisted: assisted', startLaunch({ ...own, ownLaunch: 'assisted' }) === 'assisted');
check('scheduled race, automatic gearbox: assisted', startLaunch({ ...own, autoGearbox: true }) === 'assisted');
check('room Launch manual beats own assisted', startLaunch({ ownLaunch: 'assisted', autoGearbox: false, manualStart: true, startType: 'standing' }) === 'manual');
check('room Launch assisted beats own manual', startLaunch({ ...own, manualStart: false, startType: 'standing' }) === 'assisted');
check('room Launch manual, automatic gearbox: assisted', startLaunch({ ...own, autoGearbox: true, manualStart: true }) === 'assisted');
check('rolling start: rolling, whatever the gearbox', startLaunch({ ...own, autoGearbox: true, startType: 'rolling' }) === 'rolling');

console.log('\n== The grid phase');
check('scheduled races and rooms put everyone on the grid 30 s before the lights', START_GRID_MS === 30_000 && RACE_COUNTDOWN_MS === START_GRID_MS && ROOM_GRID_MS === START_GRID_MS && roomStartCountdownMs('standing') === START_GRID_MS && roomStartCountdownMs(undefined) === START_GRID_MS);
check('a rolling start keeps its short countdown', roomStartCountdownMs('rolling') === 6_000);
check('entries to a scheduled race close before its grid forms', RACE_JOIN_CUTOFF_MS > RACE_COUNTDOWN_MS);

console.log('\n== What the HUD shows, one message at a time');
const notice = (n: Partial<StartNotice>): StartNotice => ({ leftS: 25, clock: false, grid: true, launch: 'manual', penalties: true, ...n });
const waiting = notice({ leftS: 95, clock: true, grid: false });
const before = { lightsPhase: true, launchCue: false };
const driving = { lightsPhase: false, launchCue: false };
const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
check('waiting for a scheduled race\'s grid: the clock only', same(startView(waiting, driving), { clock: true, tip: null, throttle: false }));
check('the clock never reads 0:00 with no grid formed', !startView({ ...waiting, leftS: 0 }, driving).clock);
check('on the grid, manual start: its tip, not the throttle cue, and no clock', same(startView(notice({}), before), { clock: false, tip: 'manual', throttle: false }));
check('on the grid, rolling start: the speed tip', startView(notice({ launch: 'rolling' }), before).tip === 'rolling');
check('on the grid, assisted start: the throttle cue it always had', same(startView(notice({ launch: 'assisted' }), before), { clock: false, tip: null, throttle: true }));
check('the lights on a manual start: the checklist only', same(startView(notice({ leftS: 0 }), { lightsPhase: true, launchCue: true }), { clock: false, tip: null, throttle: false }));
check('an AI race with no grid before its lights: the throttle cue, as before', same(startView(undefined, before), { clock: false, tip: null, throttle: true }));
check('an AI race\'s grid after qualifying, manual start: its tip', startView(notice({ leftS: 7 }), before).tip === 'manual');
check('a guest of an older host (a 6 s countdown) still gets the tip', startView(notice({ leftS: 6 }), before).tip === 'manual');
check('driving with no start coming: nothing', same(startView(undefined, driving), { clock: false, tip: null, throttle: false }));
let one = true;
for (const n of [undefined, waiting, notice({}), notice({ launch: 'rolling' }), notice({ launch: 'assisted' }), notice({ penalties: false })]) {
  for (const lightsPhase of [false, true]) {
    for (const launchCue of [false, true]) {
      const v = startView(n, { lightsPhase, launchCue });
      if ([v.clock, v.tip !== null, v.throttle].filter(Boolean).length > 1) one = false;
    }
  }
}
check('never two start messages at once', one);

console.log('\n== The pip as the grid forms');
{
  const w = new GridCallWatch();
  const calls = ['race7', 'race7', 'race7'].map((id) => w.update(id));
  check('once as the player is put on the grid', calls.join() === 'true,false,false');
  check('not again for the same race after the lights', !w.update(null) && !w.update('race7'));
  check('a restart (another race) has its own', w.update('race8'));
  check('none without a grid', !new GridCallWatch().update(null));
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('\nAll start reminder checks passed.');
