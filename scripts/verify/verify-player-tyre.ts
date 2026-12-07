/**
 * Headless checks of the player's tyre for the road (src/lib/sim/player-tyre-call.ts, playtest 4 Dec 2026 #5): heavy
 * rain picked in practice left the car on slicks. The tyre the road calls for (the AI's call: intermediates over
 * 0.2 mm on the racing line, full wets over 1.15 mm), what a car without full wets takes, and the HUD's call: shown once
 * the road has asked for a few seconds, gone at once when the tyre goes on.
 *
 * The session's side (a pick of the player's own kept through restarts until other conditions are picked) and the
 * React side (the fit moved out of the "conditions differ" guard) are checked in the browser run.
 *
 *   npx tsx scripts/verify/verify-player-tyre.ts
 */
import { drySlickFor, NO_TYRE_CALL, playerTyreFit, stepTyreCall, TYRE_CALL_HOLD_MS, tyreCallDueInMs, type TyreCallState } from '../../src/lib/sim/player-tyre-call';
import { TrackEnvironment } from '../../src/lib/sim/track-environment';
import { DEFAULT_SESSION_CONDITIONS } from '../../src/lib/sim/weather';
import { FULL_WETS_MM, LOW_GRIP_DECLARED_MM } from '../../src/lib/sim/wet-tyres';
import type { BuiltTrackData } from '../../src/lib/track-data';
import type { TireCompound } from '../../src/types/f1';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(80)} ${detail}`);
  if (!ok) failures.push(name);
};

const ALL: TireCompound[] = ['soft', 'medium', 'hard', 'intermediate', 'wet'];
const NO_WETS: TireCompound[] = ['soft', 'medium', 'hard', 'intermediate'];
const ROAD: TireCompound[] = ['medium'];

function main(): void {
  // ---- The fit: as the AI's call
  check('dry road, on mediums: nothing to change', playerTyreFit(0, 'medium', ALL) === null);
  check('light rain line (0.5 mm), on mediums: intermediates', playerTyreFit(0.5, 'medium', ALL) === 'intermediate');
  check('heavy rain line (2.4 mm), on softs: full wets', playerTyreFit(2.4, 'soft', ALL) === 'wet');
  check('heavy rain, on intermediates: full wets', playerTyreFit(2.4, 'intermediate', ALL) === 'wet');
  check('just over the intermediates line', playerTyreFit(LOW_GRIP_DECLARED_MM + 0.01, 'soft', ALL) === 'intermediate');
  check('just under it: slicks stay', playerTyreFit(LOW_GRIP_DECLARED_MM - 0.01, 'soft', ALL) === null);
  check('just over the full wets line', playerTyreFit(FULL_WETS_MM + 0.01, 'intermediate', ALL) === 'wet');
  check('a dry road on full wets: back onto the soft slick', playerTyreFit(0, 'wet', ALL) === 'soft');
  check('a dry road on intermediates, a car with no soft: its own first slick', playerTyreFit(0, 'intermediate', ['medium', 'hard', 'intermediate', 'wet']) === 'medium');
  check('a car without full wets in heavy rain: intermediates', playerTyreFit(2.4, 'soft', NO_WETS) === 'intermediate');
  check('a car without full wets already on intermediates: nothing', playerTyreFit(2.4, 'intermediate', NO_WETS) === null);
  check('a car with no rain tyres at all: nothing to fit', playerTyreFit(2.4, 'medium', ROAD) === null);
  check('compounds not known: all of them', playerTyreFit(2.4, 'soft', undefined) === 'wet');
  check('dry slick of a car with no list: the soft', drySlickFor(undefined) === 'soft');

  // ---- The road the weather presets start on, as a weather choice puts it down at once
  {
    const track = { totalLengthM: 4600 } as BuiltTrackData;
    const heavy = new TrackEnvironment(track, { ...DEFAULT_SESSION_CONDITIONS, weather: 'heavy_rain' });
    check('heavy rain picked: full wets called at once (no waiting for water)', playerTyreFit(heavy.weather.lineWaterMm, 'soft', ALL) === 'wet', `${heavy.weather.lineWaterMm.toFixed(2)} mm`);
    heavy.setConditions({ ...DEFAULT_SESSION_CONDITIONS, weather: 'light_rain' });
    const light = playerTyreFit(heavy.weather.lineWaterMm, 'wet', ALL);
    check('light rain picked after it: intermediates (or the slick on a road too dry)', light === 'intermediate' || light === 'soft', `${heavy.weather.lineWaterMm.toFixed(2)} mm → ${light}`);
    heavy.setConditions({ ...DEFAULT_SESSION_CONDITIONS, weather: 'clear' });
    check('clear picked: back onto slicks', playerTyreFit(heavy.weather.lineWaterMm, 'wet', ALL) === 'soft');
  }

  // ---- The HUD's call
  {
    let s: TyreCallState = NO_TYRE_CALL;
    let t = 1000;
    s = stepTyreCall(s, 0, 'soft', ALL, t);
    check('call: dry on slicks: none', s.shown === null && tyreCallDueInMs(s, t) === null);
    // The rain comes: the line passes the intermediates mark
    t += 500;
    s = stepTyreCall(s, 0.4, 'soft', ALL, t);
    check('call: asked, not yet shown', s.asked === 'intermediate' && s.shown === null);
    check('call: due when the hold is over', tyreCallDueInMs(s, t) === TYRE_CALL_HOLD_MS);
    t += TYRE_CALL_HOLD_MS - 1;
    s = stepTyreCall(s, 0.45, 'soft', ALL, t);
    check('call: still not shown just before the hold', s.shown === null);
    t += 1;
    s = stepTyreCall(s, 0.45, 'soft', ALL, t);
    check('call: intermediates called after the hold', s.shown === 'intermediate');
    // The water dips under the mark for a moment: the call stays
    t += 1000;
    s = stepTyreCall(s, 0.19, 'soft', ALL, t);
    check('call: a dip under the mark doesn\'t drop it at once', s.shown === 'intermediate');
    t += 1000;
    s = stepTyreCall(s, 0.3, 'soft', ALL, t);
    check('call: back over it, still called', s.shown === 'intermediate');
    // Heavier: full wets asked; the call moves on only after its own hold
    t += 500;
    s = stepTyreCall(s, 1.6, 'soft', ALL, t);
    check('call: wets asked, intermediates still shown meanwhile', s.asked === 'wet' && s.shown === 'intermediate');
    t += TYRE_CALL_HOLD_MS;
    s = stepTyreCall(s, 1.6, 'soft', ALL, t);
    check('call: full wets called', s.shown === 'wet');
    // The player fits them: answered at once
    t += 100;
    s = stepTyreCall(s, 1.6, 'wet', ALL, t);
    check('call: wets on, the call gone at once', s.shown === null && s.asked === null);
    // Drying out: slicks again, after the hold
    t += 1000;
    s = stepTyreCall(s, 0.05, 'wet', ALL, t);
    t += TYRE_CALL_HOLD_MS;
    s = stepTyreCall(s, 0.05, 'wet', ALL, t);
    check('call: a dry line on wets calls slicks', s.shown === 'slick');
    const same = stepTyreCall(s, 0.05, 'wet', ALL, t + 10);
    check('call: nothing changed, the same state back', same === s);
  }

  console.log(failures.length === 0 ? '\nAll player tyre checks passed' : `\n${failures.length} failed:\n  ${failures.join('\n  ')}`);
  process.exit(failures.length === 0 ? 0 : 1);
}

main();
