/**
 * Mouse steering's travel (#376): how far from the middle of the window full lock is (src/lib/input/mouse-steer.ts).
 *
 * 1. The default is the mapping mouse steering always had (the centre 65 % of the window lock to lock, curve 1.18), to
 *    the last bit, so nobody's steering changes until they move the slider.
 * 2. A lower travel reaches full lock nearer the middle (more sensitive), a higher one further out; past the travel the
 *    steering holds full lock; the middle is straight ahead; left and right mirror; out-of-range travel is clamped.
 * 3. The saved setting: the default, a corrupt or old save clamped or defaulted, and it stays on this device.
 *
 * Usage: npx tsx scripts/verify/verify-mouse-steer.ts
 */
import { MOUSE_STEER_TRAVEL_DEFAULT, MOUSE_STEER_TRAVEL_MAX, MOUSE_STEER_TRAVEL_MIN, mouseSteerFromPointer } from '../../src/lib/input/mouse-steer';
import { parsePlayerSettings } from '../../src/lib/settings/player-settings';
import { SETTINGS_SPLIT } from '../../src/lib/account/save-model';

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`);
  if (!ok) failed++;
};

// ---- 1. The default is the old mapping ------------------------------------------------------------------------------

{
  const old = (clientX: number, w: number) => {
    const raw = ((clientX / Math.max(1, w)) * 2 - 1) / 0.65;
    const c = Math.min(1, Math.max(-1, raw));
    return Math.sign(c) * Math.pow(Math.abs(c), 1.18);
  };
  let same = true;
  for (const w of [640, 1280, 1920, 2560]) {
    for (let x = -50; x <= w + 50; x += 7) if (mouseSteerFromPointer(x, w, MOUSE_STEER_TRAVEL_DEFAULT) !== old(x, w)) same = false;
  }
  check('the default travel is the mapping mouse steering always had, bit for bit', MOUSE_STEER_TRAVEL_DEFAULT === 0.65 && same);
}

// ---- 2. The travel --------------------------------------------------------------------------------------------------

{
  const W = 1920;
  const at = (share: number, travel: number) => mouseSteerFromPointer(W / 2 + (share * W) / 2, W, travel);
  check('the middle of the window is straight ahead', at(0, 0.4) === 0 && at(0, 1) === 0);
  check('a lower travel reaches full lock nearer the middle', at(0.4, 0.4) > 0.999999 && at(0.4, 0.65) < 0.9, { at40: [at(0.4, 0.4), at(0.4, 0.65)] });
  check('a lower travel turns more for the same mouse move', at(0.2, 0.4) > at(0.2, 0.65) && at(0.2, 0.65) > at(0.2, 1));
  check('past the travel the steering holds full lock', at(0.9, 0.5) === 1 && at(-0.9, 0.5) === -1);
  check('left and right mirror', Math.abs(at(0.3, 0.65) + at(-0.3, 0.65)) < 1e-12);
  check(
    'out-of-range travel is clamped to the slider, and no number is the default',
    at(0.1, 0) === at(0.1, MOUSE_STEER_TRAVEL_MIN) && at(0.5, 5) === at(0.5, MOUSE_STEER_TRAVEL_MAX) && at(0.1, Number.NaN) === at(0.1, MOUSE_STEER_TRAVEL_DEFAULT),
    { min: [at(0.1, 0), at(0.1, MOUSE_STEER_TRAVEL_MIN)], max: [at(0.5, 5), at(0.5, MOUSE_STEER_TRAVEL_MAX)], nan: at(0.1, Number.NaN) },
  );
}

// ---- 3. The saved setting -------------------------------------------------------------------------------------------

{
  check('a new player gets the default travel', parsePlayerSettings({}).mouseSteerTravel === MOUSE_STEER_TRAVEL_DEFAULT);
  check('a saved travel is kept', parsePlayerSettings({ mouseSteerTravel: 0.45 }).mouseSteerTravel === 0.45);
  check(
    'a corrupt saved travel is clamped or defaulted',
    parsePlayerSettings({ mouseSteerTravel: 0.01 }).mouseSteerTravel === MOUSE_STEER_TRAVEL_MIN &&
      parsePlayerSettings({ mouseSteerTravel: 9 }).mouseSteerTravel === MOUSE_STEER_TRAVEL_MAX &&
      parsePlayerSettings({ mouseSteerTravel: 'fast' }).mouseSteerTravel === MOUSE_STEER_TRAVEL_DEFAULT,
  );
  check('the travel stays on this device, as mouse steering does', SETTINGS_SPLIT.mouseSteerTravel === 'device');
}

console.log(failed ? `${failed} case(s) failed.` : 'Mouse steering reaches full lock at the player\'s travel.');
process.exit(failed ? 1 : 0);
