/**
 * Headless checks of the HUD layout list (src/lib/settings/hud-layouts.ts): a saved layout survives a reload, an old or
 * unknown one (and the retired Classic, Broadcast, Telemetry, Minimal, "engineer" and "dash") falls back to Blade, and
 * every third-party layout carries a credit (author, source repository, licence) with player-facing
 * text free of other games' names. Moved and resized panels (hud-parts.ts) are kept per layout, clamped, and dropped
 * where malformed or unmoved.
 *
 *   npx tsx scripts/verify/verify-hud-layouts.ts
 */
import {
  BUILT_IN_HUD_LAYOUTS,
  DEFAULT_HUD_PRESET,
  HUD_LAYOUTS,
  HUD_PRESETS,
  THIRD_PARTY_HUD_LAYOUTS,
  HUD_LICENSE_URL,
  hudLayout,
  parseHudPreset,
  showsPhoneHud,
} from '../../src/lib/settings/hud-layouts';
import { DEFAULT_PLAYER_SETTINGS, parsePlayerSettings } from '../../src/lib/settings/player-settings';
import { HUD_PART_IDS, hudPartHidden, hudPartOfOrigin, hudPartsKey, layoutMoved, parseHudParts, withLayoutParts } from '../../src/lib/settings/hud-parts';
import { cornerBeside } from '../../src/components/hud/styles/corner-beside';
import { fpsOf } from '../../src/components/hud/FpsCounter';
import { seatKeyLabel } from '../../src/components/hud/SeatPrompt';
import { keyLabel } from '../../src/lib/input/bindings';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(64)} ${detail}`);
  if (!ok) failures.push(name);
};

// ---- Parsing a saved layout

for (const id of HUD_PRESETS) {
  check(`a saved "${id}" is kept`, parseHudPreset(id) === id);
  check(`a saved "${id}" survives the whole settings parse`, parsePlayerSettings({ hud: { preset: id } }).hud.preset === id);
}
for (const retired of ['telemetry', 'minimal', 'engineer', 'dash']) {
  check(`the retired "${retired}" layout opens as Blade`, parseHudPreset(retired) === 'blade');
}
check('the retired Classic and Broadcast fall back to Blade', ['classic', 'broadcast'].every((id) => parseHudPreset(id) === 'blade' && parsePlayerSettings({ hud: { preset: id } }).hud.preset === 'blade'));
check('the game\'s own layouts: the five new ones, Minimal, GT-like, F1-like and ACC-Like', BUILT_IN_HUD_LAYOUTS.map((l) => l.id).join() === 'blade,trackside,pit-wall,endurance,racing-line,bare,touring,formula,gt-sim', BUILT_IN_HUD_LAYOUTS.map((l) => l.id).join());
check('Minimal is the new "bare" layout: the retired Minimal\'s id still opens on Blade', hudLayout('bare').id === 'bare' && parseHudPreset('minimal') === 'blade');
for (const bad of ['full', 'rennsport', 'Broadcast', 'irdashies ', '', 42, null, undefined, {}, ['dash']]) {
  check(`unknown ${JSON.stringify(bad) ?? 'undefined'} falls back to Blade`, parseHudPreset(bad) === 'blade');
}
check('a save without a HUD gets Blade', parsePlayerSettings({}).hud.preset === 'blade');
check('a save with a newer build\'s layout gets Blade', parsePlayerSettings({ hud: { preset: 'some-future-layout', scale: 1.2 } }).hud.preset === 'blade');
check('...and keeps its other HUD settings', parsePlayerSettings({ hud: { preset: 'some-future-layout', scale: 1.2 } }).hud.scale === 1.2);
check('a new player starts on Blade', DEFAULT_PLAYER_SETTINGS.hud.preset === 'blade' && DEFAULT_HUD_PRESET === 'blade');
check('an unknown id looks up as the default layout', hudLayout('nope').id === 'blade');

// ---- The list itself

const ids = HUD_LAYOUTS.map((l) => l.id);
check('layout ids are unique', new Set(ids).size === ids.length, ids.join(', '));
check('ids are lower-case words a save can keep', ids.every((id) => /^[a-z][a-z0-9-]*$/.test(id)));
check('the built-in layouts come first, Blade leading', HUD_LAYOUTS[0].id === 'blade' && HUD_LAYOUTS.slice(0, BUILT_IN_HUD_LAYOUTS.length).every((l) => !l.credit));
check('the game\'s own layouts carry no credit', BUILT_IN_HUD_LAYOUTS.every((l) => !('credit' in l)));

// Other games' and their makers' names never appear in what the player reads, nor in the saved ids
const BANNED = /i\s*racing|assetto|rennsport|kunos|simhub|le\s*mans\s*ultimate/i;
for (const l of HUD_LAYOUTS) {
  check(`"${l.id}": name and line are free of other games' names`, !BANNED.test(`${l.id} ${l.label} ${l.detail} ${l.credit?.author ?? ''}`));
  check(`"${l.id}": no em dash in its text`, !/[—]/.test(`${l.label} ${l.detail}`));
  check(`"${l.id}": name and line are short`, l.label.length <= 22 && l.detail.length <= 52, `${l.label.length} / ${l.detail.length}`);
}
/** Third-party layouts contributed to this repository rather than ported from one of their own */
const CONTRIBUTED_HERE = new Set(['grand-prix']);
/** Third-party layouts hosted under a project GitHub organization rather than the founder's personal account */
const ORG_HOSTED = new Set(['tinypedal']);
check('TinyPedal comes first among third-party layouts', THIRD_PARTY_HUD_LAYOUTS[0]?.id === 'tinypedal', THIRD_PARTY_HUD_LAYOUTS[0]?.id);
for (const l of THIRD_PARTY_HUD_LAYOUTS as readonly (typeof HUD_LAYOUTS)[number][]) {
  const c = l.credit;
  check(`"${l.id}": credits its author`, Boolean(c?.author && c.author.trim() === c.author && c.author.length > 1));
  // A layout contributed straight to this repository (Grand Prix, #162) has no repository of its own: its author's profile
  const source = CONTRIBUTED_HERE.has(l.id) ? /^https:\/\/github\.com\/[^/]+$/ : /^https:\/\/github\.com\/[^/]+\/[^/]+$/;
  check(`"${l.id}": links its source repository`, Boolean(c && source.test(c.repoUrl)), c?.repoUrl);
  const owner = c?.repoUrl.split('/')[3]?.toLowerCase();
  const ownerOk = ORG_HOSTED.has(l.id) ? owner === l.id : owner === c?.author.toLowerCase();
  check(`"${l.id}": the author or project org owns the repository`, Boolean(c && ownerOk), `${c?.author} / ${owner}`);
  check(`"${l.id}": names a licence the game can take in`, c?.license === 'MIT' || c?.license === 'GPL-3.0');
  check(`"${l.id}": its licence has a page to link`, Boolean(c && /^https:\/\//.test(HUD_LICENSE_URL[c.license])));
  if (c?.site) {
    check(`"${l.id}": the author's site has a short name free of other games' names`, c.site.name.trim() === c.site.name && c.site.name.length > 1 && c.site.name.length <= 20 && !BANNED.test(c.site.name), c.site.name);
    check(`"${l.id}": the author's site links over https`, /^https:\/\/[^/\s]+/.test(c.site.url), c.site.url);
  }
}
check('Grand Prix credits adamikoo\'s site, AvgSpots', THIRD_PARTY_HUD_LAYOUTS.some((l) => l.id === 'grand-prix' && 'site' in l.credit && l.credit.site.url === 'https://avgspots.com'));

// ---- Which screens show the chosen layout

const desktop = { phone: false, touchControls: false };
const tablet = { phone: false, touchControls: true };
const phoneScreen = { phone: true, touchControls: true };
const phoneWithPad = { phone: true, touchControls: false };
for (const l of HUD_LAYOUTS) {
  check(`"${l.id}": drawn as chosen on a desktop`, !showsPhoneHud(l.id, desktop));
  check(`"${l.id}": a phone-sized screen gets the Phone HUD`, showsPhoneHud(l.id, phoneScreen) && showsPhoneHud(l.id, phoneWithPad));
  check(
    `"${l.id}": on a tablet with touch, ${l.credit ? 'keeps its look' : 'gives way to the Phone HUD'}`,
    showsPhoneHud(l.id, tablet) === !l.credit,
  );
}

console.log(`\n${HUD_LAYOUTS.length} layouts (${THIRD_PARTY_HUD_LAYOUTS.length} third-party)`);
// ---- Moved and resized panels, per layout

{
  const parts = parseHudParts({
    endurance: { 'top-left': { x: 12.5, y: -3, scale: 1.2 }, 'bottom-right': { x: 0, y: 0, scale: 1 }, nonsense: { x: 1, y: 1, scale: 1 } },
    blade: { 'top-right': { x: 500, y: -500, scale: 9 } },
    notALayout: { 'top-left': { x: 1, y: 1, scale: 1 } },
    trackside: { 'top-left': 'junk' },
  });
  check('a moved panel is kept for its layout', parts.endurance?.['top-left']?.x === 12.5 && parts.endurance?.['top-left']?.scale === 1.2);
  check('an unmoved panel and an unknown part are dropped', parts.endurance?.['bottom-right'] === undefined && Object.keys(parts.endurance ?? {}).length === 1);
  check('offsets and sizes are clamped', parts.blade?.['top-right']?.x === 100 && parts.blade?.['top-right']?.y === -100 && parts.blade?.['top-right']?.scale === 2);
  check('an unknown layout and a malformed part are dropped', !('notALayout' in parts) && !('trackside' in parts));
  check('a layout is moved only with a part off its spot', layoutMoved(parts, 'endurance') && !layoutMoved(parts, 'touring'));
  const reset = withLayoutParts(parts, 'endurance', {});
  check('resetting one layout leaves the others', !('endurance' in reset) && reset.blade !== undefined);
  check('every anchor origin names a part', ['top left', 'top center', 'top right', 'center right', 'center left', 'center', 'bottom left', 'bottom center', 'bottom right'].every((o) => hudPartOfOrigin(o) !== null) && HUD_PART_IDS.length === 9);
  // The Phone HUD's tyres (#288): hidden until shown, and kept shown once shown
  {
    // A part hidden by default hides whatever anchors to it: only the Phone HUD's tyres may
    const dir = resolve(__dirname, '..', '..', 'src', 'components', 'hud', 'styles');
    const users = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && /anchor\([^)]*["']center left["']\)/.test(readFileSync(join(dir, f), 'utf8')));
    check('only the Phone HUD anchors a panel to the tyres slot (hidden by default)', users.join() === 'PhoneHud.tsx', users.join());
  }
  check('the tyres start hidden, every other part shown', hudPartHidden(undefined, 'center-left') && HUD_PART_IDS.filter((id) => hudPartHidden(undefined, id)).join() === 'center-left');
  const shown = parseHudParts({ phone: { 'center-left': { x: 0, y: 0, scale: 1, hidden: false } } });
  check('shown, not moved: kept (it is not where the layout has it)', shown.phone?.['center-left']?.hidden === false && !hudPartHidden(shown.phone?.['center-left'], 'center-left'));
  const reloaded = parsePlayerSettings(JSON.parse(JSON.stringify({ hud: { parts: shown } }))).hud.parts;
  check('… and still shown after a save and reload', reloaded.phone?.['center-left']?.hidden === false);
  check('hidden as it comes: nothing saved', parseHudParts({ phone: { 'center-left': { x: 0, y: 0, scale: 1, hidden: true } } }).phone === undefined);
  check('Reset (back to no part) hides it again', hudPartHidden(withLayoutParts(shown, 'phone', {}).phone?.['center-left'], 'center-left'));
  check('another part hidden by the player is still saved as hidden', parseHudParts({ phone: { 'top-left': { x: 0, y: 0, scale: 1, hidden: true } } }).phone?.['top-left']?.hidden === true);
  check('a shown part with hidden: false saves nothing extra', parseHudParts({ phone: { 'top-left': { x: 0, y: 0, scale: 1, hidden: false } } }).phone === undefined);
  const saved = parsePlayerSettings(JSON.parse(JSON.stringify({ ...DEFAULT_PLAYER_SETTINGS, hud: { ...DEFAULT_PLAYER_SETTINGS.hud, parts: { endurance: { center: { x: -4, y: 2, scale: 0.8 } } } } })));
  check('moved panels survive a save and reload', saved.hud.parts.endurance?.center?.scale === 0.8);
  check('a save without them has none', Object.keys(parsePlayerSettings({}).hud.parts).length === 0);
  const phone = parseHudParts({ phone: { 'top-left': { x: 3, y: 0, scale: 1 } } });
  check('the Phone HUD keeps its own parts', phone.phone?.['top-left']?.x === 3 && hudPartsKey('blade', true) === 'phone' && hudPartsKey('blade', false) === 'blade');
  check('advanced suspension/aero telemetry widget is hidden by default', DEFAULT_PLAYER_SETTINGS.hud.engineeringTelemetry === false);
  check('a save without engineeringTelemetry defaults it to false', parsePlayerSettings({}).hud.engineeringTelemetry === false);
  check('enabling engineeringTelemetry survives a save and reload', parsePlayerSettings({ hud: { engineeringTelemetry: true } }).hud.engineeringTelemetry === true);
  // #21: the frame rate counter is off unless turned on, and a turned-on counter survives a reload
  check('the frame rate counter is off by default, also for a save without it', DEFAULT_PLAYER_SETTINGS.hud.showFps === false && parsePlayerSettings({}).hud.showFps === false);
  check('turning the frame rate counter on survives a save and reload', parsePlayerSettings({ hud: { showFps: true } }).hud.showFps === true && parsePlayerSettings({ hud: { showFps: 'yes' } }).hud.showFps === false);
  // TinyPedal modular widget settings survive save/reload and reject invalid values
  {
    const d = parsePlayerSettings({}).hud.tinyPedal;
    check('TinyPedal defaults: core widgets on, extras off, relative list, medium radar', d.show.gear && d.show.trailing && d.show.rpmLed && !d.show.frictionCircle && d.list === 'relative' && d.radarSize === 'medium');
    const custom = parsePlayerSettings({
      hud: {
        tinyPedal: {
          show: { frictionCircle: true, tyrePressure: true, trailing: false },
          list: 'both',
          radarSize: 'large',
        },
      },
    }).hud.tinyPedal;
    check('TinyPedal custom widget switches survive save/reload', custom.show.frictionCircle && custom.show.tyrePressure && !custom.show.trailing && custom.list === 'both' && custom.radarSize === 'large');
    const bad = parsePlayerSettings({ hud: { tinyPedal: { show: { gear: 'nope' }, list: 'bogus', radarSize: 99 } } }).hud.tinyPedal;
    check('TinyPedal invalid saved fields fall back to defaults', bad.show.gear === true && bad.list === 'relative' && bad.radarSize === 'medium');
  }
  check('the counter reads frames over the time they took', fpsOf(30, 500) === 60 && fpsOf(72, 501) === 144 && fpsOf(0, 0) === 0);
  const hudSource = readFileSync(join(process.cwd(), 'src/components/F1TelemetryHud.tsx'), 'utf8');
  check('the HUD draws the counter only when the setting is on', hudSource.includes('{hud?.showFps ? <FpsCounter /> : null}'));
}

// ---- Blade's bottom corners: beside the bar or above it, whatever width the panel had before the fonts loaded
{
  // At 1080p the MFD's status pill leaves 344 px less its width (en 334 px, de 348 px); before the fonts load it is
  // wider (369 px in English). Each step: [width, fonts loaded]; the last step's decision is what shows
  const settle = (steps: [number, boolean][]) => {
    let kept = true;
    let shown = true;
    for (const [w, loaded] of steps) {
      const r = cornerBeside(kept, 344 - w, loaded);
      kept = r.keep;
      shown = r.beside;
    }
    return shown;
  };
  check('the pill goes beside the bar once the fonts load (en)', settle([[369, false], [334, true]]));
  check('a pill 4 px into the bar\'s slanted end goes beside it, whatever the fallback font measured (de)', settle([[369, false], [348, true]]) && settle([[348, true]]));
  check('before the fonts load, a wide fallback width draws it above but is not kept', !settle([[369, false]]) && cornerBeside(true, -25, false).keep);
  check('a pill far wider than the room goes above the bar', !settle([[334, true], [420, true]]));
  check('the diff phase breathing (Centro / Ingresso) never brings it back down', !settle([[360, true], [340, true]]));
  check('a few pixels of breathing never lift it (beside stays beside)', settle([[345, true], [351, true]]));
}

// ---- The first-cockpit seat note (#21): names the camera binding on the player's device, waits for the launch hint
{
  const s = DEFAULT_PLAYER_SETTINGS;
  const wheelButton = { padId: 'w', button: 7 };
  check('the seat note names the keyboard camera key', seatKeyLabel({ ...s, device: 'keyboard' }) === keyLabel(s.keys.camera[0]));
  check('a wheel player sees their wheel button', seatKeyLabel({ ...s, device: 'wheel', wheel: { ...s.wheel, buttons: { ...s.wheel.buttons, camera: wheelButton } } }) === 'Button 7');
  check('a wheel with no camera button falls back to the key', seatKeyLabel({ ...s, device: 'wheel', wheel: { ...s.wheel, buttons: { ...s.wheel.buttons, camera: null } } }) === keyLabel(s.keys.camera[0]));
  const sim = readFileSync(resolve(__dirname, '../../src/components/LibreCorsaSimulator.tsx'), 'utf8');
  const mount = sim.slice(sim.indexOf('<SeatPrompt'), sim.indexOf('/>', sim.indexOf('<SeatPrompt')));
  check('the seat note shows only in a cockpit view while driving', /phase === "driving"/.test(mount) && /isNudgeView\(activeCameraMode\)/.test(mount) && /!paused/.test(mount));
  check('the seat note waits for a practice session: in a race it would cover the start lights', /raceKind === "practice"/.test(mount));
  check('the seat note waits for the launch hint\'s seat line and the seat panel', /!seatHintOn/.test(mount) && /!seatPanel/.test(mount));
  check('opening the seat panel marks the note seen', /markSeatPromptSeen\(\)/.test(sim));
}

// ---- The title's bottom prompts wait while a panel is open: its footer (Race AI's Start race) is where they sit on a
// wide screen (21:9 and the 32:9 frame)
{
  const src = (f: string) => readFileSync(resolve(__dirname, '../../src/components', f), 'utf8');
  for (const f of ['hud/FfbPairPrompt.tsx', 'hud/DualSensePairPrompt.tsx', 'hud/TripleScreenPrompt.tsx', 'hud/FfbBrowserNotice.tsx']) {
    check(`${f}: hidden while a title panel is open`, /in-data-\[title-panel\]:hidden/.test(src(f)));
  }
  check('the title menu marks <html data-title-panel> while a panel is open, and clears it', /setAttribute\("data-title-panel"/.test(src('menu/TitleMenu.tsx')) && /removeAttribute\("data-title-panel"\)/.test(src('menu/TitleMenu.tsx')));
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('All HUD layout checks passed.');
