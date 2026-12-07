/**
 * The 2 Dec 2026 playtest's site and visuals fixes:
 * - #20: the home page and the game keep the browser's translation offer off (the game is in the player's language
 *   already), and the English-only pages leave it on; `<html lang/dir>` follow the shown language (src/i18n/runtime.ts).
 * - #12: what a browser lacks of what the game uses (src/lib/browser-support.ts): WebGL 2 and WebAssembly stop it
 *   with their names said, the rest only cost a line; an Xbox's Edge is told about the controller cursor.
 * - #22: the Audio settings' note on the music holds only while every piece is CC0 or public domain; the
 *   "Included with the permission of" line names a modder only where the credit says they gave permission.
 * - #21: the Home tab links into the career.
 *   npx tsx scripts/verify/verify-playtest-site.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { askForControllerInput, assessBrowser, isXboxAgent, readBrowserEnv, type BrowserEnv } from '../../src/lib/browser-support';
import { MUSIC_TRACKS } from '../../src/lib/audio/music-catalog';
import { carById } from '../../src/lib/cars/car-registry';
import { carPermissionBy, trackPermissionBy } from '../../src/lib/model-source';
import { getTrackInfo, LISTED_TRACKS } from '../../src/lib/track-registry';
import { CARS } from '../../src/lib/cars/car-registry';
import { F12007_WIND_GAIN, f12007Sound } from '../../src/lib/sim/f1-2007/f12007-sounds';

const ROOT = join(__dirname, '..', '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

const failures: string[] = [];
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(
      () => console.log(`PASS  ${name}`),
      (e) => {
        console.log(`FAIL  ${name}: ${(e as Error).message}`);
        failures.push(name);
      },
    );
}

async function main() {
  await check('#20: the home page and the game carry the notranslate meta, the game also translate="no"', () => {
    assert.match(read('src/components/NoBrowserTranslate.tsx'), /<meta name="google" content="notranslate" \/>/);
    assert.match(read('src/app/page.tsx'), /<NoBrowserTranslate \/>/);
    const play = read('src/app/play/page.tsx');
    assert.match(play, /<NoBrowserTranslate \/>/);
    assert.match(play, /<main translate="no"/);
  });
  await check('#20: English-only pages and the root layout leave the browser translation offer on', () => {
    for (const page of ['src/app/layout.tsx', 'src/app/cars/page.tsx', 'src/app/circuits/page.tsx', 'src/app/press/page.tsx']) {
      assert.doesNotMatch(read(page), /NoBrowserTranslate|notranslate/, page);
    }
  });
  await check('#20: the shown language sets <html lang> and dir', () => {
    const runtime = read('src/i18n/runtime.ts');
    assert.match(runtime, /document\.documentElement\.lang = next\.locale/);
    assert.match(runtime, /document\.documentElement\.dir = next\.dir/);
  });

  // Edge on an Xbox Series X: the old Edge's documented form; Chromium Edge keeps the "Xbox" token (untested on a console)
  const XBOX_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox Series X) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
  const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const full: BrowserEnv = { webgl2: true, wasm: true, worker: true, audio: true, storage: true, gamepad: true, userAgent: CHROME_UA };

  await check('#12: a full browser: nothing missing, not an Xbox', () => {
    assert.deepEqual(assessBrowser(full), { blocking: [], degraded: [], xbox: false });
  });
  await check('#12: no WebGL 2 or no WebAssembly stops the game, named in that order', () => {
    assert.deepEqual(assessBrowser({ ...full, wasm: false }).blocking, ['wasm']);
    assert.deepEqual(assessBrowser({ ...full, wasm: false, webgl2: false }).blocking, ['webgl2', 'wasm']);
  });
  await check('#12: workers, audio, storage and the Gamepad API only degrade', () => {
    const s = assessBrowser({ ...full, worker: false, audio: false, storage: false, gamepad: false });
    assert.deepEqual(s.blocking, []);
    assert.deepEqual(s.degraded, ['worker', 'audio', 'storage', 'gamepad']);
  });
  await check('#12: the Xbox is told apart by its user agent only', () => {
    assert.equal(isXboxAgent(XBOX_UA), true);
    assert.equal(isXboxAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox One) AppleWebKit/537.36 Edge/18.19041'), true);
    assert.equal(isXboxAgent(CHROME_UA), false);
    assert.equal(assessBrowser({ ...full, userAgent: XBOX_UA }).xbox, true);
  });
  await check('#12: on Xbox the page asks Edge for the controller, not its cursor', () => {
    const nav: { gamepadInputEmulation?: string } = {};
    assert.equal(askForControllerInput({ navigator: nav } as unknown as typeof globalThis), true);
    assert.equal(nav.gamepadInputEmulation, 'gamepad');
    assert.equal(askForControllerInput({} as typeof globalThis), false, 'no navigator: nothing set');
    const locked = Object.freeze({});
    assert.equal(askForControllerInput({ navigator: locked } as unknown as typeof globalThis), false, 'a navigator that refuses it: no throw');
    const src = readFileSync(join(process.cwd(), 'src/components/TrackGate.tsx'), 'utf8');
    assert.match(src, /if \(support\.xbox\) askForControllerInput\(\);/, 'asked on the console only');
  });

  const fakeGlobal = (over: Record<string, unknown>) => {
    const store = new Map<string, string>();
    return {
      WebGL2RenderingContext: function WebGL2RenderingContext() {},
      WebAssembly,
      Worker: function Worker() {},
      AudioContext: function AudioContext() {},
      localStorage: { setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
      navigator: { userAgent: XBOX_UA, getGamepads: () => [] },
      ...over,
    } as unknown as typeof globalThis;
  };
  await check('#12: readBrowserEnv finds every feature in a full browser (Xbox agent)', () => {
    assert.deepEqual(readBrowserEnv(fakeGlobal({})), { webgl2: true, wasm: true, worker: true, audio: true, storage: true, gamepad: true, userAgent: XBOX_UA });
  });
  await check('#12: readBrowserEnv: WebAssembly absent, or present with compiling switched off, is missing', () => {
    assert.equal(readBrowserEnv(fakeGlobal({ WebAssembly: undefined })).wasm, false);
    const off = { ...WebAssembly, instantiate: WebAssembly.instantiate, Module: function Module() { throw new Error('jitless'); } };
    assert.equal(readBrowserEnv(fakeGlobal({ WebAssembly: off })).wasm, false);
  });
  await check('#12: readBrowserEnv: storage that throws, webkitAudioContext, no Gamepad API, no WebGL 2', () => {
    const env = readBrowserEnv(
      fakeGlobal({
        localStorage: { setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} },
        AudioContext: undefined,
        webkitAudioContext: function webkitAudioContext() {},
        navigator: { userAgent: CHROME_UA },
        WebGL2RenderingContext: undefined,
      }),
    );
    assert.deepEqual(env, { webgl2: false, wasm: true, worker: true, audio: true, storage: false, gamepad: false, userAgent: CHROME_UA });
  });
  await check('#12: every browser-support line is in the English catalogue', () => {
    const en = JSON.parse(read('src/i18n/messages/en/game.json')).browserSupport as Record<string, string>;
    const notes = JSON.parse(read('src/i18n/notes/game.json')) as Record<string, string>;
    for (const key of ['title', 'missing', 'webgl2', 'wasm', 'tryBrowser', 'edgeWasm', 'reload', 'worker', 'audio', 'storage', 'gamepad', 'xboxController', 'xboxGraphics']) {
      assert.ok(en[key], `game.browserSupport.${key}`);
      assert.ok(notes[`browserSupport.${key}`], `note for browserSupport.${key}`);
      assert.doesNotMatch(en[key], /\u2014/, `no em dash in ${key}`);
    }
  });

  await check('#22: every music piece is CC0 or public domain, as the Audio settings note says', () => {
    assert.ok(MUSIC_TRACKS.length > 10);
    const other = MUSIC_TRACKS.filter((t) => t.licence !== 'CC0' && t.licence !== 'Public domain').map((t) => t.id);
    assert.deepEqual(other, []);
    const note = JSON.parse(read('src/i18n/messages/en/settings.json')).audio.musicSource as string;
    assert.match(note, /public-domain/);
    assert.match(note, /CC0/);
    assert.doesNotMatch(note, /\u2014/);
    assert.match(read('src/components/settings/panes/AudioPane.tsx'), /description=\{tx\("musicSource"\)\}/);
  });

  await check('#22: "Included with the permission of" names the modder only where the credit says permission', () => {
    assert.equal(carPermissionBy(carById('f1-2007')), 'Cimmerian Iter');
    assert.equal(carPermissionBy(carById('bmw-m6-gt3')), 'vityaz');
    // The hosted circuits are listed only in a hosted-content build (NEXT_PUBLIC_HOSTED_CONTENT=1); else the test pad
    for (const id of ['spielberg', 'istanbul_park']) {
      const t = getTrackInfo(id);
      if (t.id === id && t.credit) assert.equal(trackPermissionBy(t), t.credit.author, id);
    }
  });
  await check('#22: no permission line on CC-licensed models, the Liana (physics credit only), Dunsfold or RISE', () => {
    for (const id of ['lc26', 'lc25', 'amg-gt3', 'bmw-m4-gt3', 'lc-lmdh', 'liana'] as const) assert.equal(carPermissionBy(carById(id)), null, id);
    for (const id of ['dunsfold', 'rwanda_official', 'rwanda_official_short']) assert.equal(trackPermissionBy(getTrackInfo(id)), null, id);
    // Every circuit that gets the line says permission in its own credit
    for (const t of LISTED_TRACKS) {
      const by = trackPermissionBy(t);
      if (by) assert.match(t.credit?.license ?? '', /permission/i, t.id);
    }
  });
  await check('#22: the permission line is in the car and circuit browsers and on the Home tab, with notes', () => {
    const menu = JSON.parse(read('src/i18n/messages/en/menu.json'));
    const home = JSON.parse(read('src/i18n/messages/en/home.json'));
    for (const text of [menu.carBrowser.includedWithPermission, menu.circuitBrowser.includedWithPermission, home.hub.includedWithPermission]) {
      assert.equal(text, 'Included with the permission of {author}');
    }
    const menuNotes = JSON.parse(read('src/i18n/notes/menu.json'));
    assert.ok(menuNotes['carBrowser.includedWithPermission'] && menuNotes['circuitBrowser.includedWithPermission']);
    assert.ok(JSON.parse(read('src/i18n/notes/home.json'))['hub.includedWithPermission']);
    assert.match(read('src/components/menu/CarBrowser.tsx'), /carPermissionBy\(c\)/);
    assert.match(read('src/components/menu/CircuitBrowser.tsx'), /trackPermissionBy\(t\)/);
    assert.match(read('src/components/home/HomeHub.tsx'), /venue\.permissionBy/);
    assert.match(read('src/components/home/HomeHub.tsx'), /car\.permissionBy/);
    // The About line no longer says every circuit and car came with permission (some are under an open licence)
    assert.match(home.hub.about.moddersText, /licence/);
  });

  await check('Dunsfold: no permission line, no licence or source link that names where the conversion came from', () => {
    // index.json is bundled, so the credit reads the same with or without hosted content
    const index = JSON.parse(read('public/tracks/index.json')) as { id: string; credit?: Record<string, unknown> }[];
    const fromScript = JSON.parse(read('scripts/tracks/tracks.json')) as Record<string, { credit?: Record<string, unknown> }> | { id: string; credit?: Record<string, unknown> }[];
    const scriptEntry = Array.isArray(fromScript) ? fromScript.find((t) => t.id === 'dunsfold') : fromScript.dunsfold;
    for (const [where, credit] of [['index.json', index.find((t) => t.id === 'dunsfold')?.credit], ['tracks.json', scriptEntry?.credit]] as const) {
      assert.ok(credit, where);
      assert.equal(credit.author, 'ACU', where);
      assert.equal(credit.license, '', where);
      assert.equal(credit.url, '', where);
      assert.equal(credit.licenseUrl, '', where);
      assert.doesNotMatch(JSON.stringify(credit), /\bAC\b|assetto/i, where);
    }
    const dunsfold = getTrackInfo('dunsfold');
    if (dunsfold.id === 'dunsfold') assert.equal(trackPermissionBy(dunsfold), null);
    assert.doesNotMatch(read('scripts/tracks/port_ac_track.py'), /'license': 'AC conversion/);
  });
  await check('Dunsfold: a credit with no licence says so, and one with no link is plain text, in every place a credit shows', () => {
    const menu = JSON.parse(read('src/i18n/messages/en/menu.json'));
    const game = JSON.parse(read('src/i18n/messages/en/game.json'));
    assert.equal(menu.credits.noLicence, 'no licence stated');
    assert.equal(game.source.noLicence, 'No licence stated');
    assert.match(read('src/components/SourceChip.tsx'), /source\.license \? <bdi>\{source\.license\}<\/bdi> : tx\("noLicence"\)/);
    assert.match(read('src/components/SourceChip.tsx'), /t: source\.url \? link\(source\.url\) : chalk/);
    assert.match(read('src/components/menu/TitleMenu.tsx'), /c\.license \|\| tx\("noLicence"\)/);
    assert.match(read('src/components/home/CatalogueCredit.tsx'), /source\.license \|\| NO_LICENCE/);
    assert.match(read('src/components/home/CatalogueCredit.tsx'), /source\.url \? <Out/);
    assert.match(read('src/components/home/HomeHub.tsx'), /\|\| !m\.url \?/);
    assert.match(read('src/components/support/support-parts.tsx'), /\|\| !url\) return <span/);
  });
  await check('About and Credits: the modders sentence names all three ways a model is included, claiming none for every one', () => {
    const about = JSON.parse(read('src/i18n/messages/en/home.json')).hub.about.moddersText as string;
    const credits = JSON.parse(read('src/i18n/messages/en/menu.json')).credits.supportModdersBody as string;
    assert.equal(about, credits);
    for (const text of [about, credits]) {
      assert.match(text, /permission/);
      assert.match(text, /licence it was released with/);
      assert.match(text, /no licence stated/);
      assert.doesNotMatch(text, /used with their permission|included with their permission or under/);
      assert.doesNotMatch(text, /\u2014/);
    }
  });

  await check('Credits and Source panels: the wording around names comes from the catalogue, in every language', () => {
    const LOCALES = ['ar', 'de', 'es', 'fr', 'id', 'it', 'ko', 'pt-BR', 'tr', 'vi', 'zh-Hans', 'zh-Hant'];
    const en = { menu: JSON.parse(read('src/i18n/messages/en/menu.json')).credits, game: JSON.parse(read('src/i18n/messages/en/game.json')).source };
    const menuKeys = ['noLicence', 'workBy', 'workFromBy', 'usedWithPermission', 'withPermissionThen', 'lc26Model', 'lc25Model', 'amgModel', 'f1CarsTyres', 'nuzziTyres', 'gtmPack', 'gtmUse', 'engineSound', 'allRightsReserved', 'mtrWork', 'nissansWork', 'nissansMore', 'pfalzWork', 'pfalzMore', 'chaparralWork', 'teamPaypal', 'chaparralMore', 'f12007Work', 'm6Work', 'madeWith', 'lianaWork', 'supportModdersBody'];
    const sourceKeys = ['noLicence', 'titleBy', 'modelBy', 'soundTitledBy', 'soundBy', 'usedWithPermission'];
    const notes = { menu: JSON.parse(read('src/i18n/notes/menu.json')), game: JSON.parse(read('src/i18n/notes/game.json')) };
    for (const k of menuKeys) assert.ok(en.menu[k] && notes.menu[`credits.${k}`], `menu.credits.${k}`);
    for (const k of sourceKeys) assert.ok(en.game[k] && notes.game[`source.${k}`], `game.source.${k}`);
    // The same placeholders and tags as the English, and something other than the English (the names stay as written)
    const shape = (text: string) => JSON.stringify([[...new Set(text.match(/\{\w+\}/g) ?? [])].sort(), (text.match(/<\/?\w+>/g) ?? []).sort()]);
    for (const lang of LOCALES) {
      const menu = JSON.parse(read(`src/i18n/messages/${lang}/menu.json`)).credits;
      const game = JSON.parse(read(`src/i18n/messages/${lang}/game.json`)).source;
      const about = JSON.parse(read(`src/i18n/messages/${lang}/home.json`)).hub.about.moddersText;
      for (const k of menuKeys) {
        assert.ok(menu[k] && menu[k] !== en.menu[k], `${lang} menu.credits.${k}`);
        assert.equal(shape(menu[k]), shape(en.menu[k]), `${lang} menu.credits.${k}`);
      }
      for (const k of sourceKeys) {
        assert.ok(game[k] && game[k] !== en.game[k], `${lang} game.source.${k}`);
        assert.equal(shape(game[k]), shape(en.game[k]), `${lang} game.source.${k}`);
      }
      assert.equal(about, menu.supportModdersBody, `${lang} About and Credits say the same`);
    }
    // No English wording left between the names in the panels' lines
    const credits = read('src/components/menu/TitleMenu.tsx');
    const block = credits.slice(credits.indexOf('const Credits: React.FC'), credits.indexOf('const PanelFrame'));
    assert.doesNotMatch(block, /used with permission|\) by |&ldquo;|steering wheel from|Models, liveries|Engine sound:|Physics from/);
    const chip = read('src/components/SourceChip.tsx');
    assert.doesNotMatch(chip, /&rdquo; by|Model: &ldquo;|Sound: \{|used with permission/);
    assert.doesNotMatch(read('docs/TRANSLATING.md'), /^- Credit and licence lines$/m);
  });

  await check('#21: the Home tab has a Career tile that opens /play?career, and the game opens its career screen for it', () => {
    assert.match(read('src/lib/home/drive-link.ts'), /CAREER_PARAM = "career"/);
    assert.match(read('src/components/home/play.ts'), /CAREER_HREF = careerHref\(PLAY_HREF\)/);
    assert.match(read('src/components/home/HomeHub.tsx'), /href=\{CAREER_HREF\}/);
    assert.match(read('src/components/LibreCorsaSimulator.tsx'), /if \(takeCareerLink\(\)\) career\.openScreen\(\)/);
    const tile = JSON.parse(read('src/i18n/messages/en/home.json')).hub.careerTile;
    const notes = JSON.parse(read('src/i18n/notes/home.json'));
    for (const key of ['title', 'hint', 'label']) {
      assert.ok(tile[key] && notes[`hub.careerTile.${key}`], key);
      assert.doesNotMatch(tile[key], /\u2014/);
    }
  });

  await check("#16: only F1 2007 (0.3) and Zonda C12R (0.2) scale their bank's own wind", () => {
    assert.equal(F12007_WIND_GAIN, 0.3);
    for (const team of ['ferrari', 'mclaren', 'honda', 'williams'] as const) assert.equal(f12007Sound(team).windGain, 0.3, team);
    const zonda = CARS.find((c) => c.id === 'zonda-c12r');
    if (zonda) assert.equal(zonda.sound?.windGain, 0.2, 'zonda-c12r');
    const others = CARS.filter((c) => c.id !== 'f1-2007' && c.id !== 'zonda-c12r' && c.sound?.windGain !== undefined).map((c) => c.id);
    assert.deepEqual(others, []);
    const bank = read('src/lib/sim/lc26-audio.ts');
    assert.match(bank, /ambient\(m\.wind, this\.windVoice, 0\.08, this\.windGain\)/);
    assert.match(read('src/lib/sim/CarAudio.ts'), /bank\.setWindGain\(this\.sound\.windGain\)/);
  });

  if (failures.length) {
    console.log(`\n${failures.length} failed`);
    process.exit(1);
  }
  console.log('\nAll passed');
}

void main();
