/**
 * Headless checks of the touch controls' layout (src/lib/input/touch-layout.ts, issue #228): at 100 %, at the edges
 * and at the bottom every control lands where the overlay drew it before the size settings; from the smallest size to
 * the largest, at any distance from the edge and any height, on phones and tablets either way up (with a notch's safe
 * area too), nothing overlaps the other cluster, the Phone HUD's panels, the overlay's own buttons or tilt's readout;
 * a 13-inch and an 11-inch tablet get the full 150 % with every driving button an F1 car shows; the distance and
 * height run as far as they can and no further; and the three settings are saved, clamped and kept on the device.
 *
 *   node scripts/verify/run-verify.mjs touch-layout
 */
import {
  TOUCH_CHROME,
  TOUCH_NOTE_MIN,
  TOUCH_PART_MARGIN,
  clampTouchPart,
  fitTouchLayout,
  placeTouchParts,
  touchPartBoxes,
  touchPartFromFit,
  touchPartOf,
  type TouchClusters,
  type TouchPartsContext,
  phoneHudKeepOuts,
  touchButtonSlots,
  touchClusters,
  touchMetrics,
  type Box,
  type SafeInsets,
  type TouchCarButtons,
  type TouchFit,
  type TouchFitInput,
} from '../../src/lib/input/touch-layout';
import {
  TOUCH_WHEEL_LOCK_DEG,
  deltaAngleDeg,
  stepWheelAngleDeg,
  wheelAngleToSteer,
  wheelLockDeg,
} from '../../src/lib/input/touch-wheel';
import { touchPresetOf, withTouchPreset } from '../../src/lib/settings/touch-presets';
import {
  DEFAULT_PLAYER_SETTINGS,
  DEFAULT_TOUCH_SETTINGS,
  TOUCH_SIZE_MAX,
  TOUCH_SIZE_MIN,
  parsePlayerSettings,
  type TouchLayout,
} from '../../src/lib/settings/player-settings';
import { SETTINGS_SPLIT } from '../../src/lib/account/save-model';
import {
  TOUCH_PART_IDS,
  TOUCH_PART_SCALE_MAX,
  TOUCH_PART_SCALE_MIN,
  parseTouchParts,
  touchOrientation,
  touchPartsMoved,
  withTouchLayoutParts,
  type TouchLayoutParts,
  type TouchPartId,
} from '../../src/lib/settings/touch-parts';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(72)} ${detail}`);
  if (!ok) failures.push(name);
};

const NO_SAFE: SafeInsets = { top: 0, right: 0, bottom: 0, left: 0 };
/** A notched phone on its side: the notch's side and the far side both kept clear, the home indicator under */
const NOTCH_SAFE: SafeInsets = { top: 0, right: 47, bottom: 21, left: 47 };
const F1: TouchCarButtons = { autoGearbox: false, hasErs: true, hasAero: true, headlights: true };
const PLAIN: TouchCarButtons = { autoGearbox: true, hasErs: false, hasAero: false, headlights: false };

interface Case {
  width: number;
  height: number;
  safe?: SafeInsets;
  layout: TouchLayout;
  tilt?: boolean;
  tiltNote?: boolean;
  car?: TouchCarButtons;
  hudScale?: number | null;
  size?: number;
  inset?: number;
  lift?: number;
}

function inputOf(c: Case): TouchFitInput {
  const safe = c.safe ?? NO_SAFE;
  const tilt = Boolean(c.tilt);
  const m = touchMetrics(c.width, c.height);
  const clusters = touchClusters(m, { layout: c.layout, tilt, tiltNote: Boolean(c.tiltNote), slots: touchButtonSlots(c.car ?? F1, tilt) });
  const hudScale = c.hudScale === undefined ? 1 : c.hudScale;
  const keepOuts = [TOUCH_CHROME, ...(hudScale === null ? [] : phoneHudKeepOuts(c.width, c.height, safe, hudScale))];
  return { width: c.width, height: c.height, safe, clusters, keepOuts, size: c.size ?? 1, inset: c.inset ?? 0, lift: c.lift ?? 0 };
}
const fit = (c: Case) => fitTouchLayout(inputOf(c));

const round = (b: Box) => [b.x, b.y, b.w, b.h].map((v) => Math.round(v * 10) / 10).join(',');
const boxOf = (f: TouchFit, id: string, side?: string) => f.items.find((it) => it.id === id && (!side || it.side === side))?.box;
const overlaps = (a: Box, b: Box, gap = 0) =>
  a.x < b.x + b.w + gap - 1e-6 && b.x < a.x + a.w + gap - 1e-6 && a.y < b.y + b.h + gap - 1e-6 && b.y < a.y + a.h + gap - 1e-6;
const clearance = (a: Box, b: Box) => Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), b.y - (a.y + a.h), a.y - (b.y + b.h));

// ---- 100 %, at the edges and the bottom: the boxes the overlay drew before (measured in the HUD harness)

{
  const phone = fit({ width: 844, height: 390, layout: 'sliders' });
  check('phone, sliders: steering slider where it was', round(boxOf(phone, 'steer')!) === '16,310,253.2,64', round(boxOf(phone, 'steer')!));
  check('phone, sliders: brake and throttle where they were', round(boxOf(phone, 'pedals')!) === '644,258,184,116', round(boxOf(phone, 'pedals')!));
  check('phone, sliders: shift up, shift down and four aux buttons span the exact row', round(boxOf(phone, 'buttons')!) === '500,202,216,48' && round(boxOf(phone, 'shiftDown')!) === '724,202,48,48' && round(boxOf(phone, 'shiftUp')!) === '780,202,48,48', round(boxOf(phone, 'buttons')!));
  const tablet = fit({ width: 1366, height: 1024, layout: 'sliders' });
  check('13" tablet, sliders: steering slider where it was', round(boxOf(tablet, 'steer')!) === '16,928,400,80', round(boxOf(tablet, 'steer')!));
  check('13" tablet, sliders: pedals where they were', round(boxOf(tablet, 'pedals')!) === '1138,858,212,150', round(boxOf(tablet, 'pedals')!));
  check('13" tablet, sliders: shift and aux driving buttons span the exact row', round(boxOf(tablet, 'buttons')!) === '998,794,232,52' && round(boxOf(tablet, 'shiftDown')!) === '1238,794,52,52' && round(boxOf(tablet, 'shiftUp')!) === '1298,794,52,52', round(boxOf(tablet, 'buttons')!));
  const buttons = fit({ width: 1180, height: 820, layout: 'buttons' });
  check('11" tablet, buttons: steering buttons where they were', round(boxOf(buttons, 'steer')!) === '16,716,204,88', round(boxOf(buttons, 'steer')!));
  check('11" tablet, buttons: pedal buttons where they were', round(boxOf(buttons, 'pedals')!) === '960,676,204,128', round(boxOf(buttons, 'pedals')!));
  const tilt = fit({ width: 844, height: 390, layout: 'sliders', tilt: true });
  check('phone, tilt: brake bottom left, shift down over it', round(boxOf(tilt, 'brake')!) === '16,258,88,116' && round(boxOf(tilt, 'shiftDown', 'left')!) === '16,202,48,48');
  check('phone, tilt: throttle bottom right, shift up and four aux buttons over it', round(boxOf(tilt, 'throttle')!) === '740,258,88,116' && round(boxOf(tilt, 'shiftUp', 'right')!) === '780,202,48,48' && round(boxOf(tilt, 'buttons', 'right')!) === '556,202,216,48');
  check('phone, tilt: the note between the pedals as wide as before (100vw - 232 px)', tilt.noteMaxW.centre === 844 - 232, String(tilt.noteMaxW.centre));
  const portrait = fit({ width: 390, height: 844, layout: 'sliders' });
  check('portrait phone: slider ends short of the pedals (100vw - 216 px)', round(boxOf(portrait, 'steer')!) === '16,764,174,64', round(boxOf(portrait, 'steer')!));
  check('portrait phone: shift buttons on bottom row, aux buttons wrapped above', round(boxOf(portrait, 'shiftUp')!) === '326,656,48,48' && round(boxOf(portrait, 'shiftDown')!) === '270,656,48,48' && round(boxOf(portrait, 'buttons')!) === '214,544,160,104', round(boxOf(portrait, 'buttons')!));
  const small = fit({ width: 360, height: 740, layout: 'sliders', tiltNote: true });
  const smallTilt = fit({ width: 360, height: 740, layout: 'sliders', tilt: true });
  check('360 px portrait phone: the tilt notes stop a gap short of the pedals, as before', small.noteMaxW.left <= 360 - 216 + 4 && smallTilt.noteMaxW.centre <= 360 - 232 + 16, `${small.noteMaxW.left}, ${smallTilt.noteMaxW.centre}`);
  const notch = fit({ width: 844, height: 390, safe: NOTCH_SAFE, layout: 'sliders' });
  check('notched phone: 16 px in from the safe area, the vw sizes as before', round(boxOf(notch, 'steer')!) === '16,289,253.2,64' && round(boxOf(notch, 'pedals')!) === '550,237,184,116');
  const defaults = [phone, tablet, buttons, tilt, portrait, notch];
  check('defaults: drawn at 100 %, no distance from the edge, no height', defaults.every((f) => f.scale === 1 && f.inset === 0 && f.lift === 0 && !f.sizeCapped));
}

// ---- Every size, distance and height: nothing overlaps

const SCREENS: { name: string; width: number; height: number; safe?: SafeInsets }[] = [
  { name: 'phone 844x390', width: 844, height: 390 },
  { name: 'notched phone 932x430', width: 932, height: 430, safe: NOTCH_SAFE },
  { name: 'small phone 667x375', width: 667, height: 375 },
  { name: 'portrait phone 390x844', width: 390, height: 844, safe: { top: 47, right: 0, bottom: 34, left: 0 } },
  { name: 'small portrait phone 360x740', width: 360, height: 740 },
  { name: '13" tablet 1366x1024', width: 1366, height: 1024 },
  { name: '11" tablet 1180x820', width: 1180, height: 820, safe: { top: 24, right: 0, bottom: 20, left: 0 } },
  { name: 'portrait tablet 1024x1366', width: 1024, height: 1366 },
];
const SIZES = [TOUCH_SIZE_MIN, 0.85, 1, 1.2, 1.35, TOUCH_SIZE_MAX];
const SHARES = [0, 0.5, 1];

let placements = 0;
for (const screen of SCREENS) {
  const issues: string[] = [];
  for (const layout of ['sliders', 'wheel', 'buttons'] as const) {
    for (const mode of ['plain', 'tilt', 'note'] as const) {
      for (const car of [F1, PLAIN]) {
        for (const hudScale of [1, 1.25, null]) {
          const base: Case = { ...screen, layout, tilt: mode === 'tilt', tiltNote: mode === 'note', car, hudScale };
          const input = inputOf(base);
          const at100 = fitTouchLayout(input);
          for (const size of SIZES) {
            for (const inset of SHARES) {
              for (const lift of SHARES) {
                const f = fitTouchLayout({ ...input, size, inset, lift });
                placements++;
                const tag = `${layout}/${mode}/${car === F1 ? 'f1' : 'plain'}/hud ${hudScale}/size ${size} inset ${inset} lift ${lift}`;
                const frameW = screen.width - input.safe.left - input.safe.right;
                const frameH = screen.height - input.safe.top - input.safe.bottom;
                const controls = f.items.filter((it) => it.side !== 'centre');
                const centre = f.items.find((it) => it.side === 'centre');
                for (const it of controls) {
                  const b = it.box;
                  if (b.x < 16 - 1e-6 || b.x + b.w > frameW - 16 + 1e-6 || b.y < 8 - 1e-6 || b.y + b.h > frameH - 16 + 1e-6) issues.push(`${tag}: ${it.id} off the screen`);
                  // Only what the 100 % layout already touched may touch at another size
                  for (const k of input.keepOuts) {
                    const was = at100.items.find((a) => a.id === it.id && a.side === it.side)!.box;
                    if (overlaps(b, k, 8) && !overlaps(was, k, 8)) issues.push(`${tag}: ${it.id} over a HUD panel ${round(k)}`);
                  }
                  // Tilt's readout keeps its 8 px, or on a screen where 100 % has the pedals closer, never less than that
                  if (centre) {
                    const was = at100.items.find((a) => a.id === it.id && a.side === it.side)!.box;
                    if (clearance(b, centre.box) < Math.min(8, clearance(was, centre.box)) - 1e-6) issues.push(`${tag}: ${it.id} over tilt's readout`);
                  }
                }
                for (const l of controls.filter((it) => it.side === 'left')) {
                  for (const r of controls.filter((it) => it.side === 'right')) {
                    const wasL = at100.items.find((a) => a.id === l.id && a.side === 'left')!.box;
                    const wasR = at100.items.find((a) => a.id === r.id && a.side === 'right')!.box;
                    if (clearance(l.box, r.box) < Math.min(12, clearance(wasL, wasR)) - 1e-6) issues.push(`${tag}: ${l.id} into ${r.id}`);
                  }
                }
                if (f.scale > size + 1e-9 && size >= 1) issues.push(`${tag}: drawn bigger than asked`);
                if (size <= 1 && f.scale !== size && !f.sizeCapped) issues.push(`${tag}: smaller size not kept`);
                // The note keeps its least width, or what the 100 % layout gave it on a screen too narrow for that
                if (mode === 'note' && f.noteMaxW.left < Math.min(TOUCH_NOTE_MIN, at100.noteMaxW.left)) issues.push(`${tag}: no room for the tilt note`);
                if (mode === 'tilt' && f.noteMaxW.centre < Math.min(TOUCH_NOTE_MIN, at100.noteMaxW.centre)) issues.push(`${tag}: no room for the tilt note between the pedals`);
              }
            }
          }
        }
      }
    }
  }
  check(`${screen.name}: nothing overlaps at any size, distance or height`, issues.length === 0, issues.slice(0, 3).join(' | '));
}
console.log(`      (${placements} placements)`);

// ---- Small sizes keep what a finger and an eye need (docs/DESIGN.md)

{
  const issues: string[] = [];
  for (const screen of SCREENS) {
    for (const layout of ['sliders', 'wheel', 'buttons'] as const) {
      for (const mode of ['plain', 'tilt', 'note'] as const) {
        const f = fit({ ...screen, layout, tilt: mode === 'tilt', tiltNote: mode === 'note', size: TOUCH_SIZE_MIN });
        const m = touchMetrics(screen.width, screen.height);
        for (const it of f.items) {
          if ((it.id === 'buttons' || it.id === 'shiftUp' || it.id === 'shiftDown') && m.button * it.scale < 44 - 1e-6) issues.push(`${screen.name} ${layout}/${mode}: ${it.id} ${m.button * it.scale} px`);
          if (it.id === 'note' && it.scale < 1) issues.push(`${screen.name} ${layout}/${mode}: tilt note at ${it.scale}`);
          if (['steer', 'pedals', 'brake', 'throttle'].includes(it.id) && Math.min(it.box.w, it.box.h) < 44 - 1e-6) issues.push(`${screen.name} ${layout}/${mode}: ${it.id} ${round(it.box)}`);
        }
      }
    }
  }
  check('at 70 %: no control under 44 px, round buttons included; the tilt note at full size', issues.length === 0, issues.slice(0, 3).join(' | '));
}

// ---- What the sizes give

const screenNamed = (name: string) => SCREENS.find((sc) => sc.name.startsWith(name))!;
for (const screen of [screenNamed('13"'), screenNamed('11"')]) {
  const sizes = (['sliders', 'buttons'] as const).flatMap((layout) =>
    [false, true].map((tilt) => fit({ ...screen, layout, tilt, size: TOUCH_SIZE_MAX, inset: 1, lift: 1 })),
  );
  check(`${screen.name}: the full 150 % with every F1 button, moved fully in and up`, sizes.every((f) => f.scale === TOUCH_SIZE_MAX), sizes.map((f) => f.scale).join(','));
  const lifted = fit({ ...screen, layout: 'sliders', size: TOUCH_SIZE_MAX, lift: 1 });
  check(`${screen.name}: at 150 % the pedals still rise a third of the screen or more`, lifted.lift >= screen.height / 3, `${lifted.lift} px`);
}
{
  const phone = fit({ width: 844, height: 390, layout: 'sliders', size: TOUCH_SIZE_MAX, car: PLAIN });
  check('phone, a car with one driving button: the full 150 %', phone.scale === TOUCH_SIZE_MAX, String(phone.scale));
  const f1 = fit({ width: 844, height: 390, layout: 'sliders', size: TOUCH_SIZE_MAX });
  check('phone, an F1 car: as big as fits under race control\'s notices, said so', f1.sizeCapped && f1.scale > 1.2 && f1.scale < TOUCH_SIZE_MAX, String(f1.scale));
  const small = fit({ width: 844, height: 390, layout: 'sliders', size: TOUCH_SIZE_MIN });
  check('phone: 70 % is always 70 %', small.scale === TOUCH_SIZE_MIN && !small.sizeCapped);
  const portrait = fit({ width: 390, height: 844, layout: 'sliders', size: TOUCH_SIZE_MAX });
  check('portrait phone: no bigger than the width allows', portrait.sizeCapped && portrait.scale < 1.05, String(portrait.scale));
}

// ---- Distance from edge and height: as far as they go, and no further

for (const screen of [screenNamed('phone 844'), screenNamed('13"'), screenNamed('11"')]) {
  const c: Case = { ...screen, layout: 'sliders', size: 1.2 };
  const full = fit({ ...c, inset: 1, lift: 1 });
  const input = inputOf(c);
  // One px further up, or in, runs a control into something
  const blocked = (dx: number, dy: number) => {
    const moved = full.items
      .filter((it) => it.side !== 'centre')
      .map((it) => ({ ...it, box: { ...it.box, x: it.box.x + (it.side === 'left' ? dx : -dx), y: it.box.y + dy } }));
    return moved.some(
      (it) =>
        it.box.y < 8 ||
        input.keepOuts.some((k) => overlaps(it.box, k, 8)) ||
        moved.some((o) => o.side !== it.side && overlaps(it.box, o.box, 12)),
    );
  };
  check(`${screen.name}: full height is the most the controls can rise`, full.lift === full.liftMax && full.liftMax > 0, `${full.lift}/${full.liftMax}`);
  check(`${screen.name}: full distance is the most they can move in at that height`, full.inset === full.insetMax && full.insetMax > 0, `${full.inset}/${full.insetMax}`);
  check(`${screen.name}: one px further in runs into something`, blocked(1, 0));
  check(`${screen.name}: one px higher (at the edges) runs into something`, (() => {
    const edge = fit({ ...c, lift: 1 });
    const moved = edge.items.filter((it) => it.side !== 'centre').map((it) => ({ ...it, box: { ...it.box, y: it.box.y - 1 } }));
    return moved.some((it) => it.box.y < 8 || input.keepOuts.some((k) => overlaps(it.box, k, 8)) || moved.some((o) => o.side !== it.side && overlaps(it.box, o.box, 12)));
  })());
  const halves = fit({ ...c, inset: 0.5, lift: 0.5 });
  check(`${screen.name}: half way is half the room`, Math.abs(halves.lift - full.liftMax / 2) <= 1, `${halves.lift} of ${full.liftMax}`);
  let monotonic = true;
  let prev = -1;
  for (let share = 0; share <= 1.0001; share += 0.05) {
    const l = fit({ ...c, lift: share }).lift;
    if (l < prev) monotonic = false;
    prev = l;
  }
  check(`${screen.name}: more height never lowers the controls`, monotonic);
}
{
  // A panel in the way: the controls stop under it rather than jump past it
  const c: Case = { width: 1366, height: 1024, layout: 'sliders', hudScale: null };
  const input = inputOf(c);
  const shelf: Box = { x: 900, y: 500, w: 466, h: 40 };
  const f = fitTouchLayout({ ...input, keepOuts: [...input.keepOuts, shelf], lift: 1 });
  const top = Math.min(...f.items.filter((it) => it.side === 'right').map((it) => it.box.y));
  check('a HUD panel above the pedals: they rise to just under it, not past it', top >= shelf.y + shelf.h + 8 && top <= shelf.y + shelf.h + 10, `top ${top}`);
  const under: Box = { x: 1100, y: 900, w: 200, h: 60 };
  const g = fitTouchLayout({ ...input, keepOuts: [...input.keepOuts, under], size: 1.5, lift: 1, inset: 1 });
  check('a panel the 100 % pedals already cover (a third-party layout) holds nothing back', g.scale === 1.5 && g.lift > 400);
}
{
  const f = fit({ width: 844, height: 390, layout: 'sliders', size: Number.NaN, inset: Number.NaN, lift: 7 });
  check('a bad size or share falls back or clamps', f.scale === 1 && f.inset === 0 && f.lift === f.liftMax);
}

// ---- The driving buttons each cluster makes room for

check('manual F1 car: shift up + shift down + four aux over the pedals', (() => {
  const s = touchButtonSlots(F1, false);
  return s.shiftUp && s.shiftDown && s.right === 4 && s.left === 0;
})());
check('manual F1 car with tilt: shift down by the brake, shift up + four aux by the throttle', (() => {
  const s = touchButtonSlots(F1, true);
  return s.shiftUp && s.shiftDown && s.left === 0 && s.right === 4;
})());
check('automatic, no ERS, aero or lamps: reverse alone', (() => {
  const s = touchButtonSlots(PLAIN, false);
  return !s.shiftUp && !s.shiftDown && s.right === 1 && s.left === 0;
})());

// ---- Placed in the layout editor (touch-parts.ts, #292)

/** The context a placement is worked out in: the car's clusters, the widest the car could get, the safe frame */
function partsCtx(c: Case): { input: TouchFitInput; ctx: TouchPartsContext; f: TouchFit } {
  const input = inputOf(c);
  const tilt = Boolean(c.tilt);
  const m = touchMetrics(c.width, c.height);
  const widest: TouchClusters = touchClusters(m, {
    layout: c.layout,
    tilt,
    tiltNote: Boolean(c.tiltNote),
    slots: touchButtonSlots({ autoGearbox: (c.car ?? F1).autoGearbox, hasErs: true, hasAero: true, headlights: true }, tilt),
  });
  const f = fitTouchLayout(input);
  return { input, ctx: { clusters: input.clusters, widest, frame: f.frame }, f };
}
const partsUsed = (ctx: TouchPartsContext) =>
  TOUCH_PART_IDS.filter((id) => [...ctx.clusters.left.map((it) => touchPartOf(it.id, 'left')), ...ctx.clusters.right.map((it) => touchPartOf(it.id, 'right'))].includes(id));
/** Within a quarter of a pixel: a part is saved to a hundredth of a percent */
const near = (a: Box, b: Box) => Math.abs(a.x - b.x) < 0.25 && Math.abs(a.y - b.y) < 0.25 && Math.abs(a.w - b.w) < 0.25 && Math.abs(a.h - b.h) < 0.25;
const sameItems = (a: TouchFit, b: TouchFit) => a.items.length === b.items.length && a.items.every((it, i) => it.id === b.items[i].id && near(it.box, b.items[i].box) && Math.abs(it.scale - b.items[i].scale) < 1e-3);

{
  // No part, or parts the controls up now do not use: today's layout, the very same object
  const issues: string[] = [];
  let n = 0;
  for (const screen of SCREENS) {
    for (const layout of ['sliders', 'buttons'] as const) {
      for (const mode of ['plain', 'tilt', 'note'] as const) {
        for (const size of [TOUCH_SIZE_MIN, 1, TOUCH_SIZE_MAX]) {
          for (const share of SHARES) {
            const c: Case = { ...screen, layout, tilt: mode === 'tilt', tiltNote: mode === 'note', size, inset: share, lift: share };
            const { input, ctx } = partsCtx(c);
            const f = fitTouchLayout(input);
            n++;
            if (placeTouchParts(f, ctx, undefined) !== f || placeTouchParts(f, ctx, {}) !== f) issues.push(`${screen.name} ${layout}/${mode}: no parts moved something`);
            const other: TouchLayoutParts = mode === 'tilt' ? { steer: { x: 10, y: -10, scale: 1.4 }, pedals: { x: -10, y: -10, scale: 1.4 } } : { brake: { x: 10, y: -10, scale: 1.4 }, gearButtons: { x: 5, y: -5, scale: 1 } };
            if (placeTouchParts(f, ctx, other) !== f) issues.push(`${screen.name} ${layout}/${mode}: another arrangement's parts moved something`);
            // A part taken from the fit (the editor's first touch of a cluster) puts it back where it was
            const fromFit: TouchLayoutParts = {};
            for (const id of partsUsed(ctx)) fromFit[id] = touchPartFromFit(f, ctx, id) ?? undefined;
            const g = placeTouchParts(f, ctx, fromFit);
            if (!sameItems(f, g)) issues.push(`${screen.name} ${layout}/${mode} size ${size} share ${share}: a cluster jumped when first touched`);
          }
        }
      }
    }
  }
  check(`no parts: the layout exactly as before (${n} layouts); a first touch moves nothing`, issues.length === 0, issues.slice(0, 3).join(' | '));
}
{
  // Anywhere, at any size: every cluster stays inside the safe frame (so out of the home indicator), at its widest row
  const issues: string[] = [];
  let n = 0;
  for (const screen of SCREENS) {
    for (const layout of ['sliders', 'buttons'] as const) {
      for (const mode of ['plain', 'tilt', 'note'] as const) {
        for (const car of [F1, PLAIN]) {
          const c: Case = { ...screen, layout, tilt: mode === 'tilt', tiltNote: mode === 'note', car };
          const { ctx, f } = partsCtx(c);
          const wide = partsCtx({ ...c, car: { ...car, hasErs: true, hasAero: true, headlights: true } });
          for (const id of partsUsed(ctx)) {
            for (const x of [-100, -37, 0, 41, 100]) {
              for (const y of [-100, -20, 0, 100]) {
                for (const scale of [TOUCH_PART_SCALE_MIN, 1, 1.5, TOUCH_PART_SCALE_MAX]) {
                  n++;
                  const parts: TouchLayoutParts = { [id]: { x, y, scale } };
                  const placed = placeTouchParts(f, ctx, parts);
                  // The same part with every button the car can show must fit too
                  const widePlaced = placeTouchParts(wide.f, { ...wide.ctx, clusters: ctx.widest }, parts);
                  for (const fitted of [placed, widePlaced]) {
                    for (const it of fitted.items) {
                      if (touchPartOf(it.id, it.side) !== id) continue;
                      const b = it.box;
                      const M = TOUCH_PART_MARGIN - 1e-6;
                      if (b.x < M || b.y < M || b.x + b.w > f.frame.W - M || b.y + b.h > f.frame.H - M) issues.push(`${screen.name} ${layout}/${mode} ${id} at ${x},${y} ×${scale}: ${it.id} ${round(b)} off the frame ${f.frame.W}x${f.frame.H}`);
                      if ((it.id === 'buttons' || it.id === 'shiftUp' || it.id === 'shiftDown') && touchMetrics(screen.width, screen.height).button * it.scale < 44 - 1e-6) issues.push(`${screen.name} ${id} ×${scale}: ${it.id} under 44 px`);
                      if (overlaps(b, TOUCH_CHROME)) issues.push(`${screen.name} ${layout}/${mode} ${id} at ${x},${y} ×${scale}: ${it.id} ${round(b)} over Pause / Camera`);
                      if (it.id === 'note' && it.scale < 1) issues.push(`${screen.name} ${id} ×${scale}: tilt note shrunk`);
                    }
                  }
                  const once = clampTouchPart(ctx, id, parts[id]!);
                  const twice = clampTouchPart(ctx, id, once);
                  if (JSON.stringify(once) !== JSON.stringify(twice)) issues.push(`${screen.name} ${id}: clamping twice moved it again`);
                }
              }
            }
          }
        }
      }
    }
  }
  check(`placed anywhere at any size (${n} placements): inside the safe frame, off Pause and Camera, buttons 44 px or more`, issues.length === 0, issues.slice(0, 3).join(' | '));
}
{
  const c: Case = { width: 844, height: 390, safe: NOTCH_SAFE, layout: 'sliders' };
  const { input, ctx, f } = partsCtx(c);
  const parts: TouchLayoutParts = { pedals: { x: -20, y: -25, scale: 1.3 } };
  const a = placeTouchParts(fitTouchLayout({ ...input, size: TOUCH_SIZE_MIN }), ctx, parts);
  const b = placeTouchParts(fitTouchLayout({ ...input, size: TOUCH_SIZE_MAX, inset: 1, lift: 1 }), ctx, parts);
  check('a placed cluster stays put whatever Size, Distance and Height say', round(boxOf(a, 'pedals')!) === round(boxOf(b, 'pedals')!), `${round(boxOf(a, 'pedals')!)} vs ${round(boxOf(b, 'pedals')!)}`);
  check('… while the clusters left where they were still follow them', round(boxOf(a, 'steer')!) !== round(boxOf(b, 'steer')!));
  const home = boxOf(placeTouchParts(f, ctx, { pedals: { x: 0, y: 0, scale: 1 } }), 'pedals')!;
  const moved = boxOf(placeTouchParts(f, ctx, parts), 'pedals')!;
  check('a part moves its bottom-right corner by a share of the safe frame', Math.abs(moved.x + moved.w - (home.x + home.w - 0.2 * f.frame.W)) < 0.01 && Math.abs(moved.y + moved.h - (home.y + home.h - 0.25 * f.frame.H)) < 0.01);
  check('… and grows from that corner', Math.abs(moved.w - 1.3 * home.w) < 0.01 && Math.abs(moved.h - 1.3 * home.h) < 0.01);
  const steer = placeTouchParts(fit({ ...c, tiltNote: true }), partsCtx({ ...c, tiltNote: true }).ctx, { steer: { x: 30, y: -40, scale: 0.8 } });
  const pad = boxOf(steer, 'steer')!;
  const note = boxOf(steer, 'note')!;
  check('the tilt note goes with the steering, over it', Math.abs(note.x - pad.x) < 0.01 && note.y + note.h < pad.y && pad.y - (note.y + note.h) < 12 && steer.noteMaxW.left > 0);
  const tilt = partsCtx({ ...c, tilt: true });
  const left = placeTouchParts(tilt.f, tilt.ctx, { gearButtons: { x: 10, y: 0, scale: 1 } });
  check('tilt: legacy gearButtons placement still moves shiftDown alone, brake stays', round(boxOf(left, 'brake', 'left')!) === round(boxOf(tilt.f, 'brake', 'left')!) && boxOf(left, 'shiftDown', 'left')!.x > boxOf(tilt.f, 'shiftDown', 'left')!.x + 50);
  const legacyRight = placeTouchParts(f, ctx, { buttons: { x: -20, y: -15, scale: 1 } });
  check('sliders: legacy buttons placement still moves right-side shiftUp and shiftDown together', boxOf(legacyRight, 'shiftUp')!.x < boxOf(f, 'shiftUp')!.x - 100 && boxOf(legacyRight, 'shiftDown')!.x < boxOf(f, 'shiftDown')!.x - 100 && boxOf(legacyRight, 'buttons')!.x < boxOf(f, 'buttons')!.x - 100);
  const postSplitRight = placeTouchParts(f, ctx, { buttons: { x: -20, y: -15, scale: 1 } }, { legacyShifts: false });
  check('sliders: post-split buttons placement leaves shiftUp and shiftDown in place', round(boxOf(postSplitRight, 'shiftUp')!) === round(boxOf(f, 'shiftUp')!) && round(boxOf(postSplitRight, 'shiftDown')!) === round(boxOf(f, 'shiftDown')!) && boxOf(postSplitRight, 'buttons')!.x < boxOf(f, 'buttons')!.x - 100);
  const movedDown = placeTouchParts(f, ctx, { shiftDown: { x: -40, y: -10, scale: 1 } });
  check('sliders: shiftDown moves independently of shiftUp and driving buttons (#364)', boxOf(movedDown, 'shiftDown')!.x < boxOf(f, 'shiftDown')!.x - 200 && round(boxOf(movedDown, 'shiftUp')!) === round(boxOf(f, 'shiftUp')!) && round(boxOf(movedDown, 'buttons')!) === round(boxOf(f, 'buttons')!));
  const boxes = touchPartBoxes(placeTouchParts(f, ctx, parts));
  check('the editor frames each cluster: steering, pedals, shift up, shift down, driving buttons', Object.keys(boxes).sort().join(',') === 'buttons,pedals,shiftDown,shiftUp,steer' && round(boxes.pedals!) === round(moved));
  // A layout made with a one-button car keeps a six-button car's row on screen
  const plain = partsCtx({ ...c, car: PLAIN });
  const far = placeTouchParts(plain.f, plain.ctx, { buttons: { x: -100, y: 0, scale: 1 } });
  const row = boxOf(far, 'buttons')!;
  // An automatic gearbox's widest: reverse, Boost, Overtake, active aero and the headlamp
  const widestRow = touchMetrics(844, 390).button * 5 + 8 * 4;
  check('the driving buttons are kept on screen at the widest row the car could show', row.x + row.w - widestRow >= TOUCH_PART_MARGIN - 1e-6, `${row.x + row.w - widestRow}`);
}
{
  // Kept per orientation, saved on the device, clamped, malformed dropped
  check('a phone on its side and stood up keep their own placements', touchOrientation(844, 390) === 'landscape' && touchOrientation(390, 844) === 'portrait' && touchOrientation(1024, 1024) === 'landscape');
  const landscape: TouchLayoutParts = { pedals: { x: -12.346, y: -20, scale: 1.25 }, steer: { x: 0, y: 0, scale: 1 } };
  const parts = withTouchLayoutParts({}, 'landscape', landscape);
  check('placing in landscape leaves portrait as it comes', touchPartsMoved(parts, 'landscape') && !touchPartsMoved(parts, 'portrait') && touchPartsMoved(parts));
  const saved = parsePlayerSettings(JSON.parse(JSON.stringify({ touch: { mode: 'on', size: 1.2, parts } }))).touch;
  check('placements survive a save and reload, to a hundredth', saved.parts.landscape?.pedals?.x === -12.35 && saved.parts.landscape?.pedals?.scale === 1.25 && saved.size === 1.2);
  check('a part at its 100 % spot is kept (it holds the cluster there at any Size)', saved.parts.landscape?.steer?.scale === 1);
  const bad = parseTouchParts({ landscape: { pedals: { x: 500, y: -500, scale: 9 }, wheel: { x: 1, y: 1, scale: 1 }, steer: { x: 'a', y: 0, scale: 1 } }, sideways: { pedals: { x: 1, y: 1, scale: 1 } }, portrait: {} });
  check('out of range clamped; unknown, malformed and empty dropped', bad.landscape?.pedals?.x === 100 && bad.landscape?.pedals?.y === -100 && bad.landscape?.pedals?.scale === TOUCH_PART_SCALE_MAX && Object.keys(bad.landscape ?? {}).join() === 'pedals' && Object.keys(bad).join() === 'landscape');
  check('a save from before the editor has no placements', Object.keys(parsePlayerSettings({ touch: { mode: 'on', size: 1.3 } }).touch.parts).length === 0 && Object.keys(parsePlayerSettings({}).touch.parts).length === 0);
  check('reset: an orientation emptied is dropped', !('landscape' in withTouchLayoutParts(parts, 'landscape', {})) && !('split' in withTouchLayoutParts(parts, 'landscape', {})));
  const dual = withTouchLayoutParts({ landscape: { buttons: { x: -10, y: 0, scale: 1 } }, portrait: { buttons: { x: -10, y: 0, scale: 1 } } }, 'landscape', { buttons: { x: -12, y: 0, scale: 1 } });
  const dualSaved = parseTouchParts(JSON.parse(JSON.stringify(dual)));
  check('split marker is tracked per orientation so untouched legacy orientations keep their fallback', dualSaved.split?.landscape === true && !dualSaved.split?.portrait);
  check('every cluster has a part id', (['steer', 'note', 'pedals', 'brake', 'throttle', 'shiftUp', 'shiftDown'] as const).every((id) => touchPartOf(id, 'left') !== null) && touchPartOf('buttons', 'left') === ('gearButtons' satisfies TouchPartId) && touchPartOf('buttons', 'right') === 'buttons' && touchPartOf('centre', 'centre') === null);
}

// ---- The saved settings

check('defaults: 100 %, at the edges, at the bottom', DEFAULT_TOUCH_SETTINGS.size === 1 && DEFAULT_TOUCH_SETTINGS.inset === 0 && DEFAULT_TOUCH_SETTINGS.lift === 0);
check('a save from before keeps the default layout', JSON.stringify(parsePlayerSettings({ touch: { mode: 'on', layout: 'buttons' } }).touch) === JSON.stringify({ ...DEFAULT_TOUCH_SETTINGS, mode: 'on', layout: 'buttons' }));
{
  const p = parsePlayerSettings({ touch: { size: 1.3, inset: 0.4, lift: 0.75 } }).touch;
  check('size, distance and height survive a reload', p.size === 1.3 && p.inset === 0.4 && p.lift === 0.75);
  const q = parsePlayerSettings({ touch: { size: 9, inset: -1, lift: 'high' } }).touch;
  check('out of range or malformed: clamped or default', q.size === TOUCH_SIZE_MAX && q.inset === 0 && q.lift === 0);
}
check('the touch layout stays on the device (a phone and a tablet want different sizes)', SETTINGS_SPLIT.touch === 'device');
check('the defaults are the settings a new player starts on', DEFAULT_PLAYER_SETTINGS.touch.size === 1);

// ---- On-screen steering wheel math and presets (discussion #330)

{
  check('wheelLockDeg scales inversely with sensitivity and clamps', wheelLockDeg(1) === TOUCH_WHEEL_LOCK_DEG && wheelLockDeg(2) === TOUCH_WHEEL_LOCK_DEG / 2 && wheelLockDeg(0.5) === TOUCH_WHEEL_LOCK_DEG * 2 && wheelLockDeg(99) === TOUCH_WHEEL_LOCK_DEG / 2);
  // Crossing the ±π branch cut (175° → −175° is +10° clockwise, not −350°)
  const dWrap = deltaAngleDeg((175 * Math.PI) / 180, (-175 * Math.PI) / 180);
  check('deltaAngleDeg wraps smoothly across ±π', Math.abs(dWrap - 10) < 1e-6, `${dWrap.toFixed(4)}°`);
  const stepped = stepWheelAngleDeg(120, 0, (45 * Math.PI) / 180, 135);
  check('stepWheelAngleDeg clamps at ±maxLockDeg', stepped === 135 && wheelAngleToSteer(stepped, 135) === 1);
  const back = stepWheelAngleDeg(-100, 0, (-60 * Math.PI) / 180, 135);
  check('stepWheelAngleDeg clamps symmetrically left', back === -135 && wheelAngleToSteer(back, 135) === -1);
  const wheelPreset = withTouchPreset(DEFAULT_TOUCH_SETTINGS, 'wheel');
  check('wheel preset selects wheel layout with tilt off and round-trips through parsePlayerSettings', touchPresetOf(wheelPreset) === 'wheel' && !wheelPreset.tiltSteer && parsePlayerSettings({ touch: wheelPreset }).touch.layout === 'wheel');
  const phoneWheel = fit({ width: 844, height: 390, layout: 'wheel' });
  const wb = boxOf(phoneWheel, 'steer')!;
  check('wheel layout renders a square wheel bottom-left without overlap', wb.w === wb.h && wb.w === 128 && wb.x === 16, round(wb));
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll touch layout checks passed.');
