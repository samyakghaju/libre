/**
 * Where the touch controls go (TouchControls.tsx), worked out here so the overlay, the Settings preview and the
 * verify suite all place them the same way.
 *
 * The overlay has two clusters along the bottom: steering on the left and the pedals with the driving buttons over them
 * on the right. With tilt steering, the brake goes on the left and the throttle on the right. Three Settings move them
 * (Controls > Touch): a size (TOUCH_SIZE_MIN..TOUCH_SIZE_MAX) that scales both clusters from their bottom corners, a
 * distance from the edge and a height. The last two are shares of the room the clusters have, so their whole range
 * is usable on any screen and never runs a cluster into the other one or into the HUD.
 *
 * The room is worked out against the widest the clusters can get with the car being driven (every driving button it
 * can show, not only the ones up now), so a button appearing mid-lap never moves or shrinks the controls under the
 * thumbs. The default (100 %, at the edges, at the bottom) is today's layout, and is always allowed: anything it
 * already touches (a third-party HUD panel, a very narrow portrait phone) is left as it was.
 *
 * Every box is in CSS px inside the safe frame (the screen less the notch and home indicator, `.lc-safe-frame`):
 * x from its left, y down from its top.
 */
import { TOUCH_SIZE_MAX, TOUCH_SIZE_MIN, type TouchLayout } from "@/lib/settings/player-settings";
import {
  TOUCH_PART_IDS,
  TOUCH_PART_SCALE_MAX,
  TOUCH_PART_SCALE_MIN,
  cleanTouchPart,
  type TouchLayoutParts,
  type TouchPart,
  type TouchPartId,
} from "@/lib/settings/touch-parts";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Gap from the safe frame's sides and bottom to the clusters at their default place (px) */
export const TOUCH_EDGE = 16;
/** Nothing a finger presses is drawn smaller than this (px, docs/DESIGN.md): the round driving buttons stop here */
export const TOUCH_TARGET_MIN = 44;
/** Narrowest a tilt note may get (px): its icon and a few letters, the rest cut short */
export const TOUCH_NOTE_MIN = 160;
/** The tilt notes' height (px, `h-8`) */
const NOTE_H = 32;
/** Least gap between the two clusters (px) */
const CLUSTER_GAP = 12;
/** Least gap from a cluster to a HUD panel, the tilt readout or the top of the screen (px) */
const KEEP_GAP = 8;

/**
 * The controls' sizes at 100 %, as the overlay draws them on a screen this size (CSS px). The breakpoints are the
 * stylesheet's: `phone` is narrower than 40rem or shorter than 32rem, `short` shorter than 32rem, and a narrow portrait
 * phone narrower than 40rem standing up.
 */
export interface TouchMetrics {
  phone: boolean;
  short: boolean;
  narrowPortrait: boolean;
  /** Slider pedal */
  pedalW: number;
  pedalH: number;
  pedalGap: number;
  /** Steering slider */
  padW: number;
  padH: number;
  /** On-screen steering wheel diameter */
  wheelSize: number;
  /** Buttons style: the two pedal buttons and the two steering buttons */
  holdPedalW: number;
  holdPedalH: number;
  holdSteerW: number;
  holdSteerH: number;
  holdGap: number;
  /** A round driving button (shift, boost, aero, reverse, headlamp) and the gap between two */
  button: number;
  buttonGap: number;
  /** Most driving buttons in one row over the pedals: a narrow portrait phone wraps them three to a row */
  rowMax: number;
  /** Gap from the pedals (or a split pedal) up to the driving buttons */
  clusterGap: number;
  /** Gap from the steering slider up to the fallback tilt note */
  steerGap: number;
  /** Tilt steering's readout along the bottom edge */
  meterW: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function touchMetrics(width: number, height: number): TouchMetrics {
  const phone = width <= 640 || height <= 512;
  const short = height <= 512;
  const narrowPortrait = width < 640 && height >= width;
  // A narrow portrait phone first: on a screen that is both, its narrower widths keep the pedals clear of the slider
  const holdW = narrowPortrait ? 64 : short ? 84 : 96;
  return {
    phone,
    short,
    narrowPortrait,
    pedalW: narrowPortrait ? 80 : short ? 88 : 100,
    pedalH: phone ? 116 : 150,
    pedalGap: phone ? 8 : 12,
    // As wide as a thumb's sweep: a third of a landscape phone, never into the pedals on a portrait one
    padW: phone
      ? Math.min(clamp(width * 0.3, 180, 280), width - 216)
      : Math.min(clamp(width * 0.38, 200, 400), width - 216),
    padH: phone ? 64 : 80,
    wheelSize: narrowPortrait
      ? Math.max(96, Math.min(136, width - 216))
      : phone
        ? 128
        : 164,
    holdPedalW: holdW,
    holdPedalH: narrowPortrait || short ? 96 : 128,
    holdSteerW: holdW,
    holdSteerH: narrowPortrait || short ? 72 : 88,
    holdGap: narrowPortrait || short ? 8 : 12,
    button: phone ? 48 : 52,
    buttonGap: 8,
    rowMax: narrowPortrait ? 3 : Infinity,
    clusterGap: phone ? 8 : 12,
    steerGap: 8,
    meterW: Math.min(width * 0.36, 168),
  };
}

/** The car and gearbox: what decides which driving buttons can ever show */
export interface TouchCarButtons {
  autoGearbox: boolean;
  hasErs: boolean;
  hasAero: boolean;
  /** The headlamp button can come up (night, rain or a lamp switched on) */
  headlights: boolean;
}

export interface TouchButtonSlots {
  /** Auxiliary buttons on the left cluster (auto-gearbox reverse/drive in tilt mode) */
  left: number;
  /** Auxiliary buttons on the right cluster (aero, boost, overtake, headlights, plus auto-gearbox R/D when not tilt) */
  right: number;
  /** Manual shift-up button (independently movable in the layout editor) */
  shiftUp: boolean;
  /** Manual shift-down button (independently movable in the layout editor) */
  shiftDown: boolean;
}

/**
 * How many driving buttons each cluster may have to hold, at most. An automatic gearbox has one (reverse, or drive in
 * reverse); a manual one places Shift up and Shift down as their own movable parts so players can position them
 * independently of the car's auxiliary buttons (aero, boost, overtake, headlights).
 */
export function touchButtonSlots(car: TouchCarButtons, tilt: boolean): TouchButtonSlots {
  const extras = (car.hasAero ? 1 : 0) + (car.hasErs ? 2 : 0) + (car.headlights ? 1 : 0);
  if (car.autoGearbox) {
    return tilt
      ? { left: 1, right: extras, shiftUp: false, shiftDown: false }
      : { left: 0, right: extras + 1, shiftUp: false, shiftDown: false };
  }
  return { left: 0, right: extras, shiftUp: true, shiftDown: true };
}

/**
 * A control in its cluster at 100 %: x in from the cluster's side of the screen, y up from its bottom. It sits where
 * the cluster's scale puts it, drawn at that scale or `minScale` if more (the round buttons never under a finger's
 * 44 px, the tilt note's words never under their own size). Optional `xK` / `yK` offsets scale with `k = max(s, minScale)`
 * so sibling round buttons never collide when `s < minScale`.
 */
export interface ClusterItem {
  id: "steer" | "pedals" | "brake" | "throttle" | "buttons" | "shiftUp" | "shiftDown" | "note";
  x: number;
  y: number;
  xK?: number;
  yK?: number;
  w: number;
  h: number;
  minScale?: number;
}

export interface TouchClusters {
  left: ClusterItem[];
  right: ClusterItem[];
  /** Tilt steering's readout or note, centred along the bottom; it neither scales nor moves */
  centre: { w: number; bottom: number; h: number } | null;
}

export interface TouchLayoutOptions {
  layout: TouchLayout;
  /** The pedals split for tilt steering */
  tilt: boolean;
  /** Tilt was chosen but is refused or missing: a note over the steering slider says so */
  tiltNote: boolean;
  slots: TouchButtonSlots;
}

/** The driving buttons' row as wide and tall as `n` buttons make it */
function buttonRow(m: TouchMetrics, n: number, wraps: boolean): { w: number; h: number } | null {
  if (n <= 0) return null;
  const perRow = wraps ? Math.min(n, m.rowMax) : n;
  const rows = Math.ceil(n / perRow);
  return { w: perRow * m.button + (perRow - 1) * m.buttonGap, h: rows * m.button + (rows - 1) * m.buttonGap };
}

/** Every control's box in its cluster at 100 %, for the controls this layout and car show at their widest */
export function touchClusters(m: TouchMetrics, o: TouchLayoutOptions): TouchClusters {
  const buttons = o.layout === "buttons";
  const pedalW = buttons ? m.holdPedalW : m.pedalW;
  const pedalH = buttons ? m.holdPedalH : m.pedalH;
  const minScale = TOUCH_TARGET_MIN / m.button;
  const step = m.button + m.buttonGap;
  const stackRight = (base: ClusterItem, shifts: ("shiftUp" | "shiftDown")[], auxCount: number): ClusterItem[] => {
    const out: ClusterItem[] = [base];
    const y0 = base.h + m.clusterGap;
    shifts.forEach((id, i) => {
      out.push({ id, x: 0, y: y0, xK: i * step, w: m.button, h: m.button, minScale });
    });
    const row = buttonRow(m, auxCount, true);
    if (row) {
      if (shifts.length > 0 && m.narrowPortrait) {
        out.push({ id: "buttons", x: 0, y: y0, yK: step, ...row, minScale });
      } else {
        out.push({ id: "buttons", x: 0, y: y0, xK: shifts.length * step, ...row, minScale });
      }
    }
    return out;
  };

  if (o.tilt) {
    const brake: ClusterItem = { id: "brake", x: 0, y: 0, w: pedalW, h: pedalH };
    const left: ClusterItem[] = [brake];
    const y0 = brake.h + m.clusterGap;
    if (o.slots.shiftDown) {
      left.push({ id: "shiftDown", x: 0, y: y0, w: m.button, h: m.button, minScale });
    } else {
      const leftRow = buttonRow(m, o.slots.left, false);
      if (leftRow) left.push({ id: "buttons", x: 0, y: y0, ...leftRow, minScale });
    }
    const rightShifts: ("shiftUp" | "shiftDown")[] = o.slots.shiftUp ? ["shiftUp"] : [];
    return {
      left,
      right: stackRight({ id: "throttle", x: 0, y: 0, w: pedalW, h: pedalH }, rightShifts, o.slots.right),
      // The readout's tick reaches 4 px either side of its 4 px bar at 18 px up; the note (asking, tap for tilt) is
      // 32 px tall from the same line, and keeps a cluster's gap from the pedals at its narrowest
      centre: { w: Math.max(m.meterW, TOUCH_NOTE_MIN + 2 * (CLUSTER_GAP - KEEP_GAP)), bottom: 14, h: NOTE_H + 4 },
    };
  }
  const steer: ClusterItem = buttons
    ? { id: "steer", x: 0, y: 0, w: 2 * m.holdSteerW + m.holdGap, h: m.holdSteerH }
    : o.layout === "wheel"
      ? { id: "steer", x: 0, y: 0, w: m.wheelSize, h: m.wheelSize }
      : { id: "steer", x: 0, y: 0, w: m.padW, h: m.padH };
  const pairGap = buttons ? m.holdGap : m.pedalGap;
  const rightShifts: ("shiftUp" | "shiftDown")[] = [];
  if (o.slots.shiftUp) rightShifts.push("shiftUp");
  if (o.slots.shiftDown) rightShifts.push("shiftDown");
  return {
    left: o.tiltNote ? [steer, { id: "note", x: 0, y: steer.h + m.steerGap, w: TOUCH_NOTE_MIN, h: NOTE_H, minScale: 1 }] : [steer],
    right: stackRight({ id: "pedals", x: 0, y: 0, w: 2 * pedalW + pairGap, h: pedalH }, rightShifts, o.slots.right),
    centre: null,
  };
}

/**
 * The Phone HUD's panels (styles/PhoneHud.tsx) at their tallest, which the touch controls keep clear of, with the
 * touch overlay's own pause / camera / recentre buttons. `hudScale` is the HUD's size times the big-screen zoom
 * (F1TelemetryHud's `scale`); each panel grows from its anchored corner, as `anchor()` scales it.
 */
export function phoneHudKeepOuts(width: number, height: number, safe: SafeInsets, hudScale: number): Box[] {
  const m = touchMetrics(width, height);
  const portrait = height >= width;
  const W = width - safe.left - safe.right;
  // The HUD keeps to a centred 2.4:1 frame on a wider screen (F1TelemetryHud's root)
  const frameW = Math.min(W, height * 2.4);
  const frameX = (W - frameW) / 2;
  const k = hudScale;
  const centred = (w: number, top: number, h: number): Box => ({ x: frameX + (frameW - w * k) / 2, y: top, w: w * k, h: h * k });
  const boxes: Box[] = [];
  // Small map under the pause and camera buttons (landscape only)
  if (!portrait) {
    const map = m.phone ? 86 : 106;
    boxes.push({ x: frameX + 16, y: 64, w: map * k, h: map * k });
  }
  // Speed pod: top centre, under the top row in portrait
  boxes.push(m.phone ? centred(166, portrait ? 124 : 12, 58) : centred(200, portrait ? 124 : 12, 74));
  // Position, lap, running lap, delta and best lap: top right
  const timingW = m.phone ? 160 : portrait ? 176 : 196;
  const timingH = m.phone ? 89 : 101;
  boxes.push({ x: frameX + frameW - 12 - timingW * k, y: 12, w: timingW * k, h: timingH * k });
  // Race control's notices under the speed pod: one line's worth, as wide as a track-limits warning
  boxes.push(centred(320, portrait ? 208 : 96, 48));
  return boxes;
}

/** The touch overlay's own buttons along the top-left: pause, camera and (tilt steering) recentre */
export const TOUCH_CHROME: Box = { x: 16, y: 12, w: 3 * 44 + 2 * 8, h: 44 };

export interface TouchFitInput {
  /** The window (CSS px) */
  width: number;
  height: number;
  safe: SafeInsets;
  clusters: TouchClusters;
  /** HUD panels to keep clear of, in the safe frame (with TOUCH_CHROME) */
  keepOuts: Box[];
  /** The player's settings: size, and distance from edge and height as shares of the room */
  size: number;
  inset: number;
  lift: number;
}

export interface PlacedItem {
  id: ClusterItem["id"] | "centre";
  side: "left" | "right" | "centre";
  box: Box;
  /** What it is drawn at: the cluster's scale, or its own least */
  scale: number;
}

export interface TouchFit {
  /** Scale both clusters are drawn at */
  scale: number;
  /** The size asked for did not fit this screen: `scale` is the most that does */
  sizeCapped: boolean;
  /** Each cluster's distance from its side, past the 16 px edge, and the clusters' height off the bottom (px) */
  inset: number;
  lift: number;
  /** The most the clusters could move in and up at this size (px) */
  insetMax: number;
  liftMax: number;
  /** Every control's box, placed */
  items: PlacedItem[];
  /** The safe frame's size (px): a box's distance from its right and bottom edges is read against it */
  frame: { W: number; H: number };
  /** The longest the tilt notes may be (px, before the note's scale): over the steering, and between the pedals */
  noteMaxW: { left: number; centre: number };
}

const overlaps = (a: Box, b: Box, gap: number) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
/** How far apart two boxes are along the clearer axis (px); negative where they overlap */
const clearance = (a: Box, b: Box) => Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), b.y - (a.y + a.h), a.y - (b.y + b.h));

/** The safe frame's size (px) */
export interface Frame {
  W: number;
  H: number;
}

function place(clusters: TouchClusters, f: Frame, s: number, inset: number, lift: number): PlacedItem[] {
  const bottom = f.H - TOUCH_EDGE - lift;
  const side = TOUCH_EDGE + inset;
  const out: PlacedItem[] = [];
  for (const [items, which] of [
    [clusters.left, "left"],
    [clusters.right, "right"],
  ] as const) {
    for (const it of items) {
      const k = Math.max(s, it.minScale ?? 0);
      const w = k * it.w;
      const h = k * it.h;
      const ox = s * it.x + k * (it.xK ?? 0);
      const oy = s * it.y + k * (it.yK ?? 0);
      const x = which === "left" ? side + ox : f.W - side - ox - w;
      out.push({ id: it.id, side: which, box: { x, y: bottom - oy - h, w, h }, scale: k });
    }
  }
  return out;
}

function centreBox(clusters: TouchClusters, f: Frame): Box | null {
  const c = clusters.centre;
  return c ? { x: (f.W - c.w) / 2, y: f.H - c.bottom - c.h, w: c.w, h: c.h } : null;
}

/** One rule a placement keeps: a control clear of something (the other cluster, a HUD panel, the screen's top) */
type Rule = (items: PlacedItem[]) => boolean;

/**
 * The rules, against the 100 % layout (`base`). The overlay's own pieces (the two clusters, tilt's readout) keep their
 * gap, or on a screen where the 100 % layout has them closer, never come closer than that. A HUD panel the 100 %
 * layout already covers (a third-party layout drawn round the old pads) is no rule at all, so it holds nothing back.
 */
function rules(clusters: TouchClusters, f: Frame, keepOuts: Box[], base: PlacedItem[]): Rule[] {
  const n = clusters.left.length + clusters.right.length;
  const out: Rule[] = [];
  const centre = centreBox(clusters, f);
  for (let i = 0; i < n; i++) {
    // Inside the frame, a gap short of its top (the sides and bottom only ever move away from the edges)
    out.push((items) => items[i].box.y >= KEEP_GAP);
    for (let j = i + 1; j < n; j++) {
      if (base[i].side === base[j].side) continue;
      const need = Math.min(CLUSTER_GAP, clearance(base[i].box, base[j].box)) - 1e-6;
      out.push((items) => clearance(items[i].box, items[j].box) >= need);
    }
    for (const k of keepOuts) out.push((items) => !overlaps(items[i].box, k, KEEP_GAP));
    if (centre) {
      const need = Math.min(KEEP_GAP, clearance(base[i].box, centre)) - 1e-6;
      out.push((items) => clearance(items[i].box, centre) >= need);
    }
  }
  return out;
}

/** The free stretch of a row of the frame (y..y+h): from `x` rightwards, or either side of the middle (px) */
function freeSpan(items: PlacedItem[], keepOuts: Box[], f: Frame, y: number, h: number, from: { x: number } | "centre"): number {
  const band = (b: Box) => b.y < y + h && y < b.y + b.h;
  if (from !== "centre") {
    let right = f.W - TOUCH_EDGE;
    for (const it of items) if (it.side === "right" && band(it.box)) right = Math.min(right, it.box.x - CLUSTER_GAP);
    for (const k of keepOuts) if (band(k) && k.x > from.x) right = Math.min(right, k.x - KEEP_GAP);
    return right - from.x;
  }
  const mid = f.W / 2;
  let half = mid - TOUCH_EDGE;
  for (const it of items) {
    if (!band(it.box) || it.side === "centre") continue;
    half = Math.min(half, (it.side === "left" ? mid - (it.box.x + it.box.w) : it.box.x - mid) - CLUSTER_GAP);
  }
  return 2 * half;
}

/**
 * Size, distance from edge and height, made to fit: the size first, as near the one asked for as fits at the edges
 * and the bottom; then the height, as a share of the room up to the HUD; then the distance from the edges at that
 * height, as a share of the room towards the middle. Each room runs only as far as the clusters can move without
 * touching anything on the way, so a cluster never jumps past a panel.
 */
export function fitTouchLayout(input: TouchFitInput): TouchFit {
  const f: Frame = { W: input.width - input.safe.left - input.safe.right, H: input.height - input.safe.top - input.safe.bottom };
  const { clusters, keepOuts } = input;
  // What today's layout already breaks (a panel under it) is no rule here
  const base = place(clusters, f, 1, 0, 0);
  const kept = rules(clusters, f, keepOuts, base).filter((r) => r(base));
  const fits = (s: number, inset: number, lift: number) => {
    const items = place(clusters, f, s, inset, lift);
    return kept.every((r) => r(items));
  };

  const asked = clamp(Number.isFinite(input.size) ? input.size : 1, TOUCH_SIZE_MIN, TOUCH_SIZE_MAX);
  // From the size asked for back towards 100 % (which always fits), half a percent at a time
  let scale = 1;
  const steps = Math.round(Math.abs(asked - 1) / 0.005);
  for (let i = steps; i > 0; i--) {
    const s = Math.round((1 + Math.sign(asked - 1) * i * 0.005) * 1000) / 1000;
    if (fits(s, 0, 0)) {
      scale = s;
      break;
    }
  }

  const share = (v: number) => clamp(Number.isFinite(v) ? v : 0, 0, 1);
  const reach = (ok: (px: number) => boolean, limit: number) => {
    let px = 0;
    while (px + 1 <= limit && ok(px + 1)) px++;
    return px;
  };
  const liftMax = reach((px) => fits(scale, 0, px), f.H);
  const lift = Math.round(share(input.lift) * liftMax);
  const insetMax = reach((px) => fits(scale, px, lift), f.W / 2);
  const inset = Math.round(share(input.inset) * insetMax);

  const items = place(clusters, f, scale, inset, lift);
  const centre = centreBox(clusters, f);
  if (centre) items.push({ id: "centre", side: "centre", box: centre, scale: 1 });

  const note = items.find((it) => it.id === "note");
  // The room the note has, a cluster gap short of the pedals; TOUCH_NOTE_MIN or more wherever the 100 % layout gave it
  // that (a 360 px portrait phone gives it less, and the note cuts its words shorter)
  const noteMaxW = {
    left: note ? Math.max(0, Math.floor(freeSpan(items, keepOuts, f, note.box.y, note.box.h, { x: note.box.x }) / note.scale)) : 0,
    centre: centre ? Math.max(0, Math.floor(freeSpan(items, keepOuts, f, centre.y, centre.h, "centre"))) : 0,
  };
  return { scale, sizeCapped: Math.abs(scale - asked) > 1e-6, inset, lift, insetMax, liftMax, items, frame: f, noteMaxW };
}

/* ---- The player's own placements (the layout editor, touch-parts.ts) ------------------------------------------ */

/** Least gap from a placed cluster to the safe frame's edges (px) */
export const TOUCH_PART_MARGIN = 4;

/** The editor's part a control belongs to: the tilt note goes with the steering, each side's buttons are their own */
export function touchPartOf(id: PlacedItem["id"], side: PlacedItem["side"]): TouchPartId | null {
  switch (id) {
    case "steer":
    case "note":
      return "steer";
    case "pedals":
    case "brake":
    case "throttle":
    case "shiftUp":
    case "shiftDown":
      return id;
    case "buttons":
      return side === "left" ? "gearButtons" : side === "right" ? "buttons" : null;
    default:
      return null;
  }
}

/**
 * What a placement is worked out against: the controls up now, the same with the widest driving button rows the car
 * can show (a cluster is kept on screen at that width, so a button appearing mid-lap never pushes one off), and the
 * safe frame.
 */
export interface TouchPartsContext {
  clusters: TouchClusters;
  widest: TouchClusters;
  frame: Frame;
}

interface Group {
  side: "left" | "right";
  /** In the cluster's order: the first is the one the part is placed by */
  items: ClusterItem[];
}

function groupOf(clusters: TouchClusters, id: TouchPartId): Group | null {
  for (const side of ["left", "right"] as const) {
    const items = clusters[side].filter((it) => touchPartOf(it.id, side) === id);
    if (items.length) return { side, items };
  }
  return null;
}

/** Where a group's corner (bottom, on its side) sits at 100 %, at the edges and at the bottom */
function homeCorner(g: Group, f: Frame): { x: number; y: number } {
  const first = g.items[0];
  const ox = first.x + (first.xK ?? 0);
  const oy = first.y + (first.yK ?? 0);
  return { x: g.side === "left" ? TOUCH_EDGE + ox : f.W - TOUCH_EDGE - ox, y: f.H - TOUCH_EDGE - oy };
}

/** A group drawn at scale `k` from its corner, each control at that scale or its own least, as `place` draws them */
function placeGroup(g: Group, k: number, corner: { x: number; y: number }): PlacedItem[] {
  const first = g.items[0];
  const fOx = first.x + (first.xK ?? 0);
  const fOy = first.y + (first.yK ?? 0);
  return g.items.map((it) => {
    const s = Math.max(k, it.minScale ?? 0);
    const w = s * it.w;
    const h = s * it.h;
    const dx = k * (it.x + (it.xK ?? 0) - fOx);
    const dy = k * (it.y + (it.yK ?? 0) - fOy);
    const x = g.side === "left" ? corner.x + dx : corner.x - dx - w;
    return { id: it.id, side: g.side, box: { x, y: corner.y - dy - h, w, h }, scale: s };
  });
}

function union(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

const cornerOf = (g: Group, f: Frame, p: TouchPart) => {
  const home = homeCorner(g, f);
  return { x: home.x + (p.x / 100) * f.W, y: home.y + (p.y / 100) * f.H };
};

/** A part's corner and scale on this screen, kept inside the safe frame at the cluster's widest (unrounded) */
function fitPart(g: Group, wide: Group, f: Frame, part: TouchPart): { corner: { x: number; y: number }; k: number } {
  const roomW = f.W - 2 * TOUCH_PART_MARGIN;
  const roomH = f.H - 2 * TOUCH_PART_MARGIN;
  let k = part.scale;
  const extent = (s: number) => union(placeGroup(wide, s, { x: 0, y: 0 }).map((it) => it.box));
  for (let e = extent(k); k > TOUCH_PART_SCALE_MIN && (e.w > roomW || e.h > roomH); e = extent(k)) {
    k = Math.max(TOUCH_PART_SCALE_MIN, Math.round((k - 0.01) * 100) / 100);
  }
  const corner = cornerOf(g, f, { ...part, scale: k });
  const b = union(placeGroup(wide, k, corner).map((it) => it.box));
  const shift = (v: number, size: number, room: number) =>
    size > room ? TOUCH_PART_MARGIN - v : Math.max(0, TOUCH_PART_MARGIN - v) - Math.max(0, v + size - (TOUCH_PART_MARGIN + room));
  let dx = shift(b.x, b.w, roomW);
  let dy = shift(b.y, b.h, roomH);
  // Never over Pause, Camera and Recentre (a phone's only way to pause): out under them or beside them, whichever is
  // the shorter move that stays on screen. Half a pixel of slack, so a saved part (to a hundredth of a %) holds still.
  const inside = { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h };
  if (overlaps(inside, TOUCH_CHROME, KEEP_GAP - 0.5)) {
    const down = TOUCH_CHROME.y + TOUCH_CHROME.h + KEEP_GAP - inside.y;
    const right = TOUCH_CHROME.x + TOUCH_CHROME.w + KEEP_GAP - inside.x;
    const downFits = inside.y + down + inside.h <= TOUCH_PART_MARGIN + roomH;
    const rightFits = inside.x + right + inside.w <= TOUCH_PART_MARGIN + roomW;
    if (rightFits && (!downFits || right < down)) dx += right;
    else dy += down;
  }
  return { corner: { x: corner.x + dx, y: corner.y + dy }, k };
}

/**
 * A part as far as the screen lets it go: no bigger than fits inside the safe frame (less TOUCH_PART_MARGIN), then
 * moved back inside it and off the overlay's own Pause, Camera and Recentre buttons, at the widest the cluster can get.
 * What the editor saves. A part the controls do not use
 * here comes back clamped only to its limits.
 */
export function clampTouchPart(ctx: TouchPartsContext, id: TouchPartId, part: TouchPart): TouchPart {
  const p = cleanTouchPart(part) ?? { x: 0, y: 0, scale: 1 };
  const g = groupOf(ctx.clusters, id) ?? groupOf(ctx.widest, id);
  if (!g) return p;
  const { corner, k } = fitPart(g, groupOf(ctx.widest, id) ?? g, ctx.frame, p);
  const home = homeCorner(g, ctx.frame);
  return cleanTouchPart({ x: ((corner.x - home.x) / ctx.frame.W) * 100, y: ((corner.y - home.y) / ctx.frame.H) * 100, scale: k }) ?? p;
}

/**
 * The fit with every cluster the player placed where they put it (clamped to this screen); the others stay where the
 * fit put them. Without a part it is the fit itself, so a save from before the editor lays out exactly as it did.
 */
export function placeTouchParts(
  fit: TouchFit,
  ctx: TouchPartsContext,
  parts: TouchLayoutParts | undefined,
  options?: { legacyShifts?: boolean },
): TouchFit {
  if (!parts) return fit;
  const legacyShifts = options?.legacyShifts ?? true;
  // Pre-split saves (v absent) moved shift buttons under "gearButtons" (left) or "buttons" (right)
  const savedPart = (id: TouchPartId, g: Group): TouchPart | undefined =>
    parts[id] ??
    (legacyShifts
      ? id === "shiftDown" && g.side === "left"
        ? parts.gearButtons
        : (id === "shiftUp" || id === "shiftDown") && g.side === "right"
          ? parts.buttons
          : undefined
      : undefined);
  const ids = TOUCH_PART_IDS.filter((id) => {
    const g = groupOf(ctx.clusters, id);
    return g && savedPart(id, g);
  });
  if (!ids.length) return fit;
  const items = fit.items.slice();
  for (const id of ids) {
    const g = groupOf(ctx.clusters, id)!;
    const p = cleanTouchPart(savedPart(id, g)) ?? { x: 0, y: 0, scale: 1 };
    const { corner, k } = fitPart(g, groupOf(ctx.widest, id) ?? g, ctx.frame, p);
    for (const placed of placeGroup(g, k, corner)) {
      const i = items.findIndex((it) => it.id === placed.id && it.side === placed.side);
      if (i >= 0) items[i] = placed;
    }
  }
  let noteMaxW = fit.noteMaxW;
  const note = items.find((it) => it.id === "note");
  if (note && parts.steer) {
    noteMaxW = { ...noteMaxW, left: Math.max(0, Math.floor((ctx.frame.W - TOUCH_EDGE - note.box.x) / note.scale)) };
  }
  return { ...fit, items, noteMaxW };
}

/**
 * A cluster's part as the fit has it now (Size, Distance from edge and Height), for the editor's first drag of a
 * cluster the player has not placed yet: the cluster starts from where it is and does not jump. Null for a cluster
 * the controls do not show here.
 */
export function touchPartFromFit(fit: TouchFit, ctx: TouchPartsContext, id: TouchPartId): TouchPart | null {
  const g = groupOf(ctx.clusters, id);
  if (!g) return null;
  const first = g.items[0];
  const it = fit.items.find((p) => p.id === first.id && p.side === g.side);
  if (!it) return null;
  const home = homeCorner(g, ctx.frame);
  const corner = { x: g.side === "left" ? it.box.x : it.box.x + it.box.w, y: it.box.y + it.box.h };
  return clampTouchPart(ctx, id, {
    x: ((corner.x - home.x) / ctx.frame.W) * 100,
    y: ((corner.y - home.y) / ctx.frame.H) * 100,
    scale: Math.min(TOUCH_PART_SCALE_MAX, Math.max(TOUCH_PART_SCALE_MIN, fit.scale)),
  });
}

/** Each part's box on screen (the union of its controls), in the safe frame */
export function touchPartBoxes(fit: TouchFit): Partial<Record<TouchPartId, Box>> {
  const out: Partial<Record<TouchPartId, Box>> = {};
  for (const it of fit.items) {
    const id = touchPartOf(it.id, it.side);
    if (!id) continue;
    const prev = out[id];
    out[id] = prev ? union([prev, it.box]) : { ...it.box };
  }
  return out;
}

/** Which side of the screen a part grows from: its corner is the bottom one on that side */
export function touchPartSide(clusters: TouchClusters, id: TouchPartId): "left" | "right" | null {
  return groupOf(clusters, id)?.side ?? null;
}
