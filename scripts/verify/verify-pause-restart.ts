/**
 * The pause menu's restart of an AI race, headless:
 *
 *   npx tsx scripts/verify/verify-pause-restart.ts
 *
 * 1. The start Restart race says (Standing start / Rolling start) is the one the restart gives: `startAiRace`'s own
 *    default for the setup's start choice
 * 2. The rows waiting for a restart: each setup row is either watched or left out on purpose (the field size restarts
 *    the race at once, qualifying only runs from the title menu), a change shows, a change undone does not
 * 3. The weekly challenge's race starts and restarts on the week's laps, start and no damage whatever the player's own
 *    race setup says, under the same sporting rules; every way out of it gives the player's own race back its setup,
 *    and a career round's setup still applies
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_RACE_SETUP,
  NEXT_START_RACE_KEYS,
  pendingRaceSetupKeys,
  raceStartKindOf,
  rulesForSetup,
  startAiRace,
  type RaceSetup,
} from '../../src/lib/sim/race-setup';
import type { AiRace } from '../../src/lib/sim/ai-race';
import { raceSetupFor, weeklyRaceTerms } from '../../src/lib/sim/session-race-setup';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(72)} ${detail}`);
  if (!ok) failures.push(name);
};

console.log('== The start Restart race says');
{
  /** The start a fake field is given by `startAiRace` with this setup, as the pause menu's restart calls it */
  const startGiven = (setup: RaceSetup): 'standing' | 'rolling' => {
    let standing: boolean | null = null;
    const field = { startRace: (s: boolean) => (standing = s) } as unknown as AiRace;
    startAiRace(field, setup, null);
    return standing ? 'standing' : 'rolling';
  };
  for (const startMode of ['auto', 'standing', 'rolling'] as const) {
    const setup = { ...DEFAULT_RACE_SETUP, startMode };
    check(`${startMode}: the line says what the restart gives`, raceStartKindOf(setup) === startGiven(setup), `${raceStartKindOf(setup)} / ${startGiven(setup)}`);
  }
}

console.log('== Rows waiting for a restart');
{
  const LEFT_OUT = new Set<keyof RaceSetup>(['opponents', 'qualifying']);
  const keys = Object.keys(DEFAULT_RACE_SETUP) as (keyof RaceSetup)[];
  const unaccounted = keys.filter((k) => !LEFT_OUT.has(k) && !(NEXT_START_RACE_KEYS as readonly string[]).includes(k));
  check('Every setup row is watched or left out on purpose', unaccounted.length === 0, unaccounted.join(', '));
  check('Pit stops are watched', (NEXT_START_RACE_KEYS as readonly string[]).includes('pitStops'));
  const base = { ...DEFAULT_RACE_SETUP };
  check('The same setup has nothing waiting', pendingRaceSetupKeys(base, { ...base }).length === 0);
  check('Nothing waits without a race setup on track', pendingRaceSetupKeys(null, base).length === 0 && pendingRaceSetupKeys(undefined, base).length === 0);
  check('A new field size does not wait (it restarts the race at once)', pendingRaceSetupKeys(base, { ...base, opponents: 9 }).length === 0);
  check('Qualifying does not wait (a restart runs none)', pendingRaceSetupKeys(base, { ...base, qualifying: 10 }).length === 0);
  const edited: RaceSetup = { ...base, laps: 10, damage: 'full', startMode: 'rolling', pitStops: 1 };
  const waiting = pendingRaceSetupKeys(base, edited);
  check('Laps, damage, the start and pit stops wait', ['laps', 'damage', 'startMode', 'pitStops'].every((k) => waiting.includes(k as never)) && waiting.length === 4, waiting.join(', '));
  check('A change undone waits no more', pendingRaceSetupKeys(base, { ...edited, laps: base.laps, damage: base.damage, startMode: base.startMode, pitStops: base.pitStops }).length === 0);
}

console.log('== The weekly race on the week\'s terms');
{
  /** What `startAiRace` hands a fake field: its distance, damage and start */
  const started = (setup: RaceSetup) => {
    const field = { startRace: (s: boolean) => (field.standing = s) } as unknown as AiRace & { standing: boolean };
    startAiRace(field, setup, null);
    return { laps: field.raceLaps, damage: field.damageLevel, start: field.standing ? 'standing' : 'rolling' };
  };
  const field = {} as AiRace;
  // The player's own setup, unlike the week's on every row the week fixes
  const own: RaceSetup = { ...DEFAULT_RACE_SETUP, laps: 20, startMode: 'standing', damage: 'full', opponents: 9, aggression: 'hard' };
  const career: RaceSetup = { ...DEFAULT_RACE_SETUP, laps: 7, damage: 'reduced', startMode: 'standing', opponents: 11 };
  const WEEKLY_RULES = { rulePreset: 'auto', trackLimits: 'auto' } as const;
  for (const [vehicle, start] of [['amg-gt3', 'rolling'], ['lc-lmdh', 'rolling'], ['lc26', 'standing'], ['liana', 'standing']] as const) {
    const terms = weeklyRaceTerms({ laps: 4, vehicle });
    check(`${vehicle}: the week's terms (4 laps, ${start}, no damage)`, terms.laps === 4 && terms.startMode === start && terms.damage === 'off', JSON.stringify(terms));
    // The race as driveChallenge puts it on track: its sporting rules and its own rows
    const weekly = { kind: 'ai', field, rules: WEEKLY_RULES, setup: terms } as const;
    const setup = raceSetupFor(own, weekly);
    // The first start and every restart (pause menu, the restart key, a field-size change) read the same setup
    for (const label of ['first start', 'restart']) {
      const got = started(setup);
      check(`${vehicle} ${label}: the week's laps, start and damage`, got.laps === 4 && got.start === start && got.damage === 'off', JSON.stringify(got));
    }
    check(`${vehicle}: Restart race says the week's start`, raceStartKindOf(setup) === start);
    check(`${vehicle}: the rest is the player's own (field, aggression)`, setup.opponents === own.opponents && setup.aggression === own.aggression);
    // Race control's ladder reads the setup with the race's rules over it: the week's start changes none of it
    for (const preset of ['auto', 'open_wheel', 'endurance_sprint'] as const) {
      for (const trackLimits of ['auto', 'off'] as const) {
        const player = { ...own, rulePreset: preset, trackLimits } as RaceSetup;
        const before = rulesForSetup('gt3', { ...player, ...WEEKLY_RULES });
        const after = rulesForSetup('gt3', { ...raceSetupFor(player, weekly), ...WEEKLY_RULES });
        const same = before.trackLimits === after.trackLimits && before.pointsAllowed === after.pointsAllowed && before.lockAidsInYellow === after.lockAidsInYellow;
        check(`${vehicle} (${preset}/${trackLimits}): the same sporting rules as before`, same);
      }
    }
    // Every way out is another race on track: practice (back to practice, corner practice, the title menu, a circuit
    // change), an online race, or the player's own AI race (AI on, a car change, the menus' race)
    const outs = { practice: { kind: 'practice' }, online: { kind: 'mp' }, 'own AI race': { kind: 'ai', field } } as const;
    for (const [name, next] of Object.entries(outs)) {
      check(`${vehicle}: after leaving for ${name}, the player's own setup`, raceSetupFor(own, next) === own);
    }
    check(`${vehicle}: the player's own race restarts on its own setup`, started(raceSetupFor(own, outs['own AI race'])).laps === 20);
    // A career round: its setup, not the player's, and never the week's once the weekly race is gone
    check(`${vehicle}: a career round's setup still applies`, raceSetupFor(career, outs['own AI race']) === career);
  }
  // The session's wiring: the setup goes with the race object, so only a restart of the same race keeps it
  const session = readFileSync(resolve(__dirname, '../../src/lib/drive-session.ts'), 'utf8');
  const sim = readFileSync(resolve(__dirname, '../../src/components/LibreCorsaSimulator.tsx'), 'utf8');
  check('Every race start in the session reads raceSetupNow (the race\'s own rows over the setup)', /const raceSetupNow = \(\): RaceSetup => raceSetupFor\(/.test(session));
  check('A car change leaves the weekly race (a new race, the player\'s own setup)', /\/\/ A running race restarts from the lights with the new car[\s\S]{0,200}this\.setRace\(\{ kind: "ai", field \}\)/.test(session));
  check('A field-size change keeps the weekly race on its terms', /this\.setRace\(\{ \.\.\.race, field \}\);\s*startAiRace\(field, raceSetupFor\(next\.race, race\)/.test(session));
  check('The weekly race is put on track with its terms', /setRace\(\{\s*kind: "ai",\s*field,\s*rules: \{[^}]*\},\s*setup: weeklyRaceTerms\(weeklyRace\),?\s*(?:\.\.\.\(weeklyRace\.fixedSetup \? \{ fixedSetup: true as const \} : \{\}\),?\s*)?\}\);\s*startAiRace\(field, session\.raceSetup\(\)/.test(sim));
  check('Pause-menu restart reads the session\'s setup', /startAiRace\(race\.field, session\.raceSetup\(\)/.test(sim));
  check('Apply & restart race stays hidden in the weekly race (detected from its rules)', sim.includes('appliedRaceSetup: career.driving || (session?.race.kind === "ai" && session.race.rules) ? null : appliedRaceSetup'));
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('\nAll pause restart checks passed.');
