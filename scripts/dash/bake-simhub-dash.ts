/**
 * Bakes a SimHub dashboard (a .simhubdash archive, its unpacked folder, or the .djson in it) into the game's dash
 * format (src/lib/render/simhub-dash/types.ts): hosted content under public/, which the owner uploads to R2.
 *
 *   npx tsx scripts/dash/bake-simhub-dash.ts --src "<dash folder | .djson | .simhubdash>" --id <id> --out <dir> [--screen n]
 *
 * The shipped dashes:
 *   --id formula-blue --out public/cars/shared/dashes/formula-blue --screen 3   (F1-25 Blue, the LC26's and LC25's
 *     wheel: its full page; the dash's main page 0 shows only speed, gear and delta)
 *   --id bmw-m6-gt3 --out public/cars/bmw-m6-gt3/dash                           (the BMW M6 GT3's dash, its main page)
 *
 * What goes in:
 *   - one in-game screen (the dash's main one, or `--screen n`; never the idle or pit screens: the game has no control
 *     to change pages), every item lowered to text / rect / gauge / image / layer,
 *     SimHub's built-in texts (gear, speed, lap times, temperatures ...) to plain texts bound to their property
 *   - every binding parsed into an expression tree (formula-parse.ts): NCalc and the dashes' small JavaScript subset;
 *     a formula outside them stops the bake. Nothing in the output is ever run as script
 *   - only the images the kept screens draw, written out as files (from the .djson's embedded data or the archive's
 *     .ressources zip); the rest of .ressources, the .carclasses files, the preview PNGs and JavascriptExtensions stay out
 *   - fonts: only free ones. The dashes' Microsoft fonts are drawn in metric-compatible free fonts (Arial in Arimo,
 *     Segoe UI in Selawik, both SIL OFL 1.1), fetched from their publishers at pinned hashes into scripts/dash/.cache and
 *     written to public/cars/shared/dash-fonts with their licences. A family with no free substitute stops the bake
 * Every output file name and text is checked against the names the project never ships (banned-names.ts).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { foldConstants, parseFormula, exprProps, type FormulaParseContext } from "../../src/lib/render/simhub-dash/formula-parse";
import { canonicalPropName, DASH_BAKE_CONSTANTS, DASH_PROPERTIES } from "../../src/lib/render/simhub-dash/props";
import type {
  BakedDash,
  DashBindable,
  DashBinding,
  DashBorder,
  DashExpr,
  DashFontFace,
  DashItem,
  DashScreen,
} from "../../src/lib/render/simhub-dash/types";
import { bannedNameHits, printableRuns } from "./banned-names";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CACHE = path.join(ROOT, "scripts/dash/.cache");
const FONT_OUT = path.join(ROOT, "public/cars/shared/dash-fonts");
const FONT_URL_BASE = "/cars/shared/dash-fonts/";

// ---------------------------------------------------------------- free fonts

interface FreeFontFile {
  weight: number;
  italic: boolean;
  /** Output file name */
  file: string;
  /** Where it comes from: a direct URL, or an entry of a zip at a URL */
  url: string;
  zipEntry?: string;
  sha256: string;
}

interface FreeFamily {
  family: string;
  license: { file: string; url: string };
  files: FreeFontFile[];
}

const SELAWIK_ZIP = "https://github.com/microsoft/Selawik/releases/download/1.01/Selawik_Release.zip";
const ARIMO = "https://cdn.jsdelivr.net/fontsource/fonts/arimo@5.3.0/";

/** The free fonts a dash may be drawn in (both SIL Open Font License 1.1) */
export const FREE_FAMILIES: Record<string, FreeFamily> = {
  Arimo: {
    family: "Arimo",
    license: { file: "Arimo-OFL.txt", url: "https://cdn.jsdelivr.net/npm/@fontsource/arimo@5.3.0/LICENSE" },
    files: [
      { weight: 400, italic: false, file: "arimo-400-normal.woff2", url: `${ARIMO}latin-400-normal.woff2`, sha256: "c1f056f51c99a65aca53a0a80e71e67916dd7a8ed2423cd11f52193241440b20" },
      { weight: 400, italic: true, file: "arimo-400-italic.woff2", url: `${ARIMO}latin-400-italic.woff2`, sha256: "56da61898ceaf4ffec05922232ef957515d6debdae5bcb952667a46b6af5cd08" },
      { weight: 700, italic: false, file: "arimo-700-normal.woff2", url: `${ARIMO}latin-700-normal.woff2`, sha256: "181215e08de9ce411e8c9e628eea6ea8bfa45de2a955ee57fc970dd8a080a3f6" },
      { weight: 700, italic: true, file: "arimo-700-italic.woff2", url: `${ARIMO}latin-700-italic.woff2`, sha256: "585caa2d533eff8554785869fc41a802a6865c243a83e1b5d210eb18125c032a" },
    ],
  },
  Selawik: {
    family: "Selawik",
    license: { file: "Selawik-OFL.txt", url: "https://raw.githubusercontent.com/microsoft/Selawik/master/LICENSE.txt" },
    files: [
      { weight: 300, italic: false, file: "selawik-300.woff2", url: SELAWIK_ZIP, zipEntry: "selawkl.woff2", sha256: "0ed6f426d9e1bcd65c40c13f1f9a900279d36db104c3927a4cde03f1dd4bf687" },
      { weight: 350, italic: false, file: "selawik-350.woff2", url: SELAWIK_ZIP, zipEntry: "selawksl.woff2", sha256: "3ddb97e4892003dfd87daf5ec9cb49f1a182289b706c813b3c50dfc18c51c07e" },
      { weight: 400, italic: false, file: "selawik-400.woff2", url: SELAWIK_ZIP, zipEntry: "selawk.woff2", sha256: "0f11afe1e85c8fd5d35d33e0142bd140e460a48cf3b42317d0c34e40c2b7118b" },
      { weight: 600, italic: false, file: "selawik-600.woff2", url: SELAWIK_ZIP, zipEntry: "selawksb.woff2", sha256: "83767c05ef6b99e054a20e85ed538223c3d3147fd3bea8c372ca9c46764d8c5b" },
      { weight: 700, italic: false, file: "selawik-700.woff2", url: SELAWIK_ZIP, zipEntry: "selawkb.woff2", sha256: "e8e9896309b2b003e2eefca4c51f82d2d3fb693a440cb969dd0650f0d5070012" },
    ],
  },
};

/**
 * The dashes' font families (lower-case) and the free family drawn instead: metric-compatible where one exists, so a
 * text fits its box as the dash's author laid it out
 */
export const FONT_SUBSTITUTES: Readonly<Record<string, string>> = {
  arial: "Arimo",
  "arial black": "Arimo",
  "segoe ui": "Selawik",
  "segoe ui variable display": "Selawik",
  "segoe ui variable text": "Selawik",
  "segoe ui semibold": "Selawik",
  "segoe ui light": "Selawik",
};

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function cached(url: string): Promise<Buffer> {
  mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, createHash("sha1").update(url).digest("hex").slice(0, 16) + path.extname(new URL(url).pathname));
  if (existsSync(file)) return readFileSync(file);
  const buf = await download(url);
  writeFileSync(file, buf);
  return buf;
}

async function fontBytes(f: FreeFontFile): Promise<Buffer> {
  const src = await cached(f.url);
  const bytes = f.zipEntry ? readZip(src).get(f.zipEntry) : src;
  if (!bytes) throw new Error(`${f.url}: no ${f.zipEntry}`);
  if (sha256(bytes) !== f.sha256) throw new Error(`${f.file}: hash ${sha256(bytes)} is not the pinned ${f.sha256}`);
  return bytes;
}

// ---------------------------------------------------------------- zip (the .simhubdash archive, .ressources)

/** The files of a zip, by entry name (stored or deflated entries) */
export function readZip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad zip directory");
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lNameLen + lExtraLen, local + 30 + lNameLen + lExtraLen + csize);
    if (!name.endsWith("/")) out.set(name, method === 0 ? Buffer.from(data) : inflateRawSync(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ---------------------------------------------------------------- the source dash

/** A raw JSON node of the .djson */
type Raw = Record<string, unknown>;

/** Newtonsoft's reference-preserving form (`$id`, `$values`, `$ref`) back to plain JSON; editor-only `$ref`s go */
function plainJson(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(plainJson);
  if (x && typeof x === "object") {
    const o = x as Raw;
    if (Array.isArray(o.$values)) return (o.$values as unknown[]).map(plainJson);
    if ("$ref" in o) return null;
    const out: Raw = {};
    for (const [k, v] of Object.entries(o)) if (k !== "$id") out[k] = plainJson(v);
    return out;
  }
  return x;
}

interface SourceDash {
  djson: Raw;
  metadata: Raw;
  /** The .ressources zip's files, by name */
  resources: Map<string, Buffer>;
  /** Every file of the source, for the report */
  files: string[];
}

function loadSource(src: string): SourceDash {
  const files = new Map<string, Buffer>();
  const abs = path.resolve(src);
  if (statSync(abs).isDirectory()) {
    const walk = (d: string) => {
      for (const e of readdirSync(d)) {
        const p = path.join(d, e);
        if (statSync(p).isDirectory()) walk(p);
        else files.set(path.relative(abs, p), readFileSync(p));
      }
    };
    walk(abs);
  } else if (abs.endsWith(".simhubdash")) {
    for (const [k, v] of readZip(readFileSync(abs))) files.set(k, v);
  } else {
    const dir = path.dirname(abs);
    for (const e of readdirSync(dir)) if (statSync(path.join(dir, e)).isFile()) files.set(e, readFileSync(path.join(dir, e)));
  }
  const djsonName = [...files.keys()].find((k) => k.endsWith(".djson"));
  if (!djsonName) throw new Error(`${src}: no .djson`);
  const text = files.get(djsonName)!.toString("utf8").replace(/^﻿/, "");
  const djson = plainJson(JSON.parse(text)) as Raw;
  const metaFile = files.get(`${djsonName}.metadata`);
  const metadata = (metaFile ? JSON.parse(metaFile.toString("utf8").replace(/^﻿/, "")) : djson.Metadata ?? {}) as Raw;
  const resFile = files.get(`${djsonName}.ressources`);
  return { djson, metadata, resources: resFile ? readZip(resFile) : new Map(), files: [...files.keys()] };
}

// ---------------------------------------------------------------- lowering

const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const typeName = (it: Raw): string => str(it.$type).split(",")[0].split(".").pop() ?? "";

const WEIGHTS: Record<string, number> = {
  thin: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  semilight: 350,
  normal: 400,
  regular: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900,
};

const BIND_TARGETS: Record<string, DashBindable> = {
  Text: "text",
  Visible: "visible",
  TextColor: "textColor",
  BackgroundColor: "background",
  Value: "value",
  BlinkEnabled: "blink",
};

/** Built-in texts: the property each shows, and how */
const BUILT_IN_TEXTS: Record<string, { prop: string; time?: boolean }> = {
  GearText: { prop: "Gear" },
  SpeedText: { prop: "SpeedLocal" },
  RpmText: { prop: "Rpms" },
  FuelText: { prop: "Fuel" },
  WaterTemperatureText: { prop: "WaterTemperature" },
  OilTemperatureText: { prop: "OilTemperature" },
  RacePositionText: { prop: "Position" },
  CurrentLapTime: { prop: "CurrentLapTime", time: true },
  LastLapTime: { prop: "LastLapTime", time: true },
  BestLapTime: { prop: "BestLapTime", time: true },
  PersonalBestLapTime: { prop: "BestLapTime", time: true },
  LastSectorTime: { prop: "LastSectorTime", time: true },
  LiveDeltaToBestText: { prop: "PersistantTrackerPlugin.SessionBestLiveDeltaSeconds" },
};

/** Item properties the renderer draws or that change nothing on screen */
const HANDLED_KEYS = new Set([
  "$type", "Name", "Id", "Sid", "IsFreezed", "IsSelected", "ShowSelection", "CanResize", "Group", "Category", "Bindings",
  "Childrens", "Left", "Top", "Width", "Height", "Visible", "Opacity", "BlinkEnabled", "BlinkDelay", "RenderingSkip",
  "MinimumRefreshIntervalMS", "IsTextItem", "IsRectangleItem", "IsLinearGauge", "Text", "Font", "FontSize", "FontWeight",
  "FontStyle", "TextColor", "BackgroundColor", "HorizontalAlignment", "VerticalAlignment", "BorderStyle", "Image",
  "Minimum", "Maximum", "Value", "GaugeOrientation", "GaugeColor", "GaugeImage", "PAW", "Format", "TimeFormat",
  "NoDataText", "EmptyTimeText", "DesignerText", "GearTextColor", "GearBackgoundColor", "AutoSizeScale",
  "BorderColor", "BorderTop", "BorderBottom", "BorderLeft", "BorderRight", "TextWrapping", "GaugeAlignment",
  "AlternateGaugeColor", "UseAlternateStyle", "Steps", "AutoSize", "RepeatLeftOffset", "RepeatTopOffset",
  "GearBlinkText", "GearBlinkDelay", "GearBlinkBackground", "GearBlinkBackgroundColor", "GearBlinkTextColor", "IgnoreNeutralGear",
  "ShadowDirection", "ShadowColor",
]);

/** A property the renderer leaves out when it has this value (anything else is reported unsupported) */
const DEFAULT_VALUES: Record<string, (v: unknown) => boolean> = {
  Rotation: (v) => num(v) === 0,
  UseRotation: (v) => v === false,
  BlurRadius: (v) => num(v) === 0,
  EnableBlur: (v) => v === false,
  ShadowDepth: (v) => num(v) === 0,
  ShadowBlur: (v) => num(v) === 0,
  TextMask: (v) => v === null || v === "" || v === undefined,
  Repetitions: (v) => num(v) === 0,
};

interface BakeState {
  ctx: FormulaParseContext;
  unsupported: Map<string, number>;
  imagesUsed: Set<string>;
  fontsUsed: Map<string, { source: string; weight: number; italic: boolean }>;
  formulas: { item: string; prop: string; interpreter: number; source: string; expr: DashExpr }[];
}

function note(state: BakeState, what: string): void {
  state.unsupported.set(what, (state.unsupported.get(what) ?? 0) + 1);
}

function colorScale(b: Raw): DashBinding["colors"] {
  const start: [number, string] = [num(b.StartColorValue), str(b.StartColor, "#00000000")];
  const end: [number, string] = [num(b.EndColorValue), str(b.EndColor, "#00000000")];
  const middle: [number, string] | undefined = b.EnableMiddleColor === true ? [num(b.MiddleColorValue), str(b.MiddleColor, "#00000000")] : undefined;
  return middle ? { start, middle, end } : { start, end };
}

function bindings(it: Raw, name: string, state: BakeState): Partial<Record<DashBindable, DashBinding>> | undefined {
  const raw = (it.Bindings ?? {}) as Record<string, Raw>;
  const out: Partial<Record<DashBindable, DashBinding>> = {};
  for (const [prop, b] of Object.entries(raw)) {
    if (!b || typeof b !== "object") continue;
    const target = BIND_TARGETS[prop];
    if (!target) {
      note(state, `binding ${prop}`);
      continue;
    }
    const formula = b.Formula as Raw | undefined;
    let expr: DashExpr;
    let source: string;
    const interpreter = num(formula?.Interpreter);
    if (formula && typeof formula.Expression === "string") {
      source = formula.Expression;
      // The extension-library flag only loads JavascriptExtensions/*.js into SimHub's engine: a formula calling one of
      // their functions fails to parse below (only `$prop` is taken), so the flag alone changes nothing
      if (num(formula.JSExt) !== 0) note(state, `JSExt flag (no extension function called)`);
      try {
        expr = parseFormula(source, interpreter, state.ctx);
      } catch (e) {
        throw new Error(`${name}.${prop}: ${(e as Error).message}\n${source}`);
      }
    } else if (typeof b.PropertyName === "string" && b.PropertyName) {
      source = `[${b.PropertyName}]`;
      expr = ["p", canonicalPropName(b.PropertyName)];
    } else continue;
    expr = foldConstants(expr, DASH_BAKE_CONSTANTS);
    state.formulas.push({ item: name, prop, interpreter, source, expr });
    const binding: DashBinding = { expr };
    if (typeof b.FormatString === "string" && b.FormatString) binding.format = b.FormatString;
    if (num(b.Mode) === 4) binding.colors = colorScale(b);
    out[target] = binding;
  }
  return Object.keys(out).length ? out : undefined;
}

function radius(it: Raw): number | undefined {
  const bs = it.BorderStyle as Raw | undefined;
  const r = Math.max(num(bs?.AllCornerRadius), num(bs?.RadiusTopLeft));
  return r > 0 ? r : undefined;
}

function border(it: Raw): DashBorder | undefined {
  const bs = it.BorderStyle as Raw | undefined;
  if (!bs) return undefined;
  const all = num(bs.AllBorders);
  const t = num(bs.BorderTop, all);
  const r = num(bs.BorderRight, all);
  const b = num(bs.BorderBottom, all);
  const l = num(bs.BorderLeft, all);
  return t || r || b || l ? { color: str(bs.BorderColor, "#FFFFFFFF"), t, r, b, l } : undefined;
}

function checkUnsupported(it: Raw, type: string, state: BakeState): void {
  for (const [k, v] of Object.entries(it)) {
    if (HANDLED_KEYS.has(k)) continue;
    const isDefault = DEFAULT_VALUES[k];
    if (isDefault && isDefault(v)) continue;
    note(state, `${type}.${k}=${JSON.stringify(v)}`);
  }
  if (it.TextWrapping !== undefined && num(it.TextWrapping) === 2) note(state, `${type}.TextWrapping=Wrap`);
}

function useFont(state: BakeState, source: string, weight: number, italic: boolean): string {
  const family = FONT_SUBSTITUTES[source.trim().toLowerCase()];
  if (!family) throw new Error(`font "${source}" has no free substitute: add one to FONT_SUBSTITUTES`);
  const key = `${family}|${weight}|${italic}`;
  if (!state.fontsUsed.has(key)) state.fontsUsed.set(key, { source, weight, italic });
  return family;
}

function lowerItem(it: Raw, state: BakeState): DashItem | null {
  const type = typeName(it);
  const name = `${type}:${str(it.Name)}`;
  checkUnsupported(it, type, state);
  const base = {
    x: num(it.Left),
    y: num(it.Top),
    w: num(it.Width),
    h: num(it.Height),
    visible: it.Visible !== false,
    ...(num(it.Opacity, 100) < 100 ? { opacity: num(it.Opacity, 100) / 100 } : {}),
    ...(it.BlinkEnabled === true ? { blink: true } : {}),
    ...(num(it.BlinkDelay, 250) !== 250 ? { blinkMs: num(it.BlinkDelay) } : {}),
  };
  const bind = bindings(it, name, state);

  if (type === "Layer") {
    const children = ((it.Childrens ?? []) as Raw[]).map((c) => lowerItem(c, state)).filter((c): c is DashItem => c !== null);
    return { kind: "layer", ...base, ...(bind ? { bind } : {}), children };
  }
  if (type === "RectangleItem") {
    const r = radius(it);
    const bd = border(it);
    return { kind: "rect", ...base, ...(bind ? { bind } : {}), background: str(it.BackgroundColor, "#00000000"), ...(r ? { radius: r } : {}), ...(bd ? { border: bd } : {}) };
  }
  if (type === "LinearGaugeItem") {
    const image = str(it.GaugeImage) || undefined;
    if (image) state.imagesUsed.add(image);
    return {
      kind: "gauge",
      ...base,
      ...(bind ? { bind } : {}),
      min: num(it.Minimum),
      max: num(it.Maximum, 100),
      value: num(it.Value),
      vertical: num(it.GaugeOrientation) === 1,
      color: str(it.GaugeColor, "#FFFFFFFF"),
      background: str(it.BackgroundColor, "#00000000"),
      ...(image ? { image } : {}),
    };
  }
  if (type === "ImageItem") {
    const image = str(it.Image);
    if (!image) return null;
    state.imagesUsed.add(image);
    return { kind: "image", ...base, ...(bind ? { bind } : {}), image };
  }
  const builtIn = BUILT_IN_TEXTS[type];
  if (type === "TextItem" || builtIn) {
    const weight = WEIGHTS[str(it.FontWeight, "Normal").toLowerCase()] ?? 400;
    const italic = /italic|oblique/i.test(str(it.FontStyle));
    const font = useFont(state, str(it.Font, "Segoe UI"), weight, italic);
    const r = radius(it);
    const bd = border(it);
    let textBind = bind;
    let text = str(it.Text);
    let noData: string | undefined;
    if (builtIn) {
      const prop: DashExpr = ["p", canonicalPropName(builtIn.prop)];
      const fmt = str(builtIn.time ? it.TimeFormat : it.Format);
      text = str(it.DesignerText) || str(it.NoDataText);
      noData = builtIn.time ? str(it.EmptyTimeText) : str(it.NoDataText);
      const expr: DashExpr = builtIn.time
        ? ["?", ["op", "==", ["f", "timespantoseconds", prop], ["n", 0]], ["s", noData], ["f", "format", prop, ["s", fmt]]]
        : prop;
      state.formulas.push({ item: name, prop: "Text", interpreter: 0, source: `(built-in ${type})`, expr });
      textBind = { ...(bind ?? {}), text: builtIn.time ? { expr } : { expr, ...(fmt ? { format: fmt } : {}) } };
    }
    const color = str(type === "GearText" ? (it.GearTextColor ?? it.TextColor) : it.TextColor, "#FFFFFFFF");
    const background = str(type === "GearText" ? (it.GearBackgoundColor ?? it.BackgroundColor) : it.BackgroundColor, "#00000000");
    return {
      kind: "text",
      ...base,
      ...(textBind ? { bind: textBind } : {}),
      text,
      font,
      size: num(it.FontSize, 12),
      weight,
      italic,
      color,
      background,
      hAlign: Math.min(2, Math.max(0, num(it.HorizontalAlignment))) as 0 | 1 | 2,
      vAlign: Math.min(2, Math.max(0, num(it.VerticalAlignment))) as 0 | 1 | 2,
      ...(r ? { radius: r } : {}),
      ...(bd ? { border: bd } : {}),
      ...(noData ? { noData } : {}),
    };
  }
  note(state, `item type ${type}`);
  return null;
}

// ---------------------------------------------------------------- images

function imageSize(b: Buffer): { w: number; h: number } {
  if (b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let p = 2;
    while (p < b.length) {
      if (b[p] !== 0xff) break;
      const marker = b[p + 1];
      const len = b.readUInt16BE(p + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { w: b.readUInt16BE(p + 7), h: b.readUInt16BE(p + 5) };
      p += 2 + len;
    }
  }
  throw new Error("unknown image format");
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/\.(svg|png|jpe?g)$/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "image";

// ---------------------------------------------------------------- main

export interface BakeResult {
  dash: BakedDash;
  report: string[];
  formulas: BakeState["formulas"];
}

export async function bake(src: string, id: string, outDir: string, screenOverride?: number): Promise<BakeResult> {
  const source = loadSource(src);
  const report: string[] = [];
  const { djson, metadata } = source;
  const allScreens = (djson.Screens ?? []) as Raw[];
  const inGameIdx = (metadata.InGameScreensIndexs as number[] | undefined) ?? allScreens.map((s, i) => (s.InGameScreen !== false ? i : -1)).filter((i) => i >= 0);
  const inGame = allScreens.map((_, i) => i).filter((i) => inGameIdx.includes(i) && allScreens[i].InGameScreen !== false);
  if (!inGame.length) throw new Error("no in-game screen");
  // One page only: the game has no control to change pages, so the others (and the images only they draw) stay out
  const preview = screenOverride ?? num(metadata.MainPreviewIndex, inGame[0]);
  if (!inGame.includes(preview)) throw new Error(`screen ${preview} is not an in-game screen (${inGame.join(", ")})`);
  const keep = [preview];
  const state: BakeState = { ctx: { resolve: canonicalPropName, slots: { next: 0 } }, unsupported: new Map(), imagesUsed: new Set(), fontsUsed: new Map(), formulas: [] };

  const screens: DashScreen[] = keep.map((i) => {
    const s = allScreens[i];
    for (const k of ["ScreenEnabledExpression", "OverlayTriggerExpression"]) {
      const e = s[k] as Raw | undefined;
      if (e && typeof e.Expression === "string" && e.Expression.trim()) note(state, `screen ${k}`);
    }
    return {
      name: str(s.Name, `Screen ${i}`),
      background: str(s.BackgroundColor, str(djson.BackgroundColor, "#FF000000")),
      items: ((s.Items ?? []) as Raw[]).map((it) => lowerItem(it, state)).filter((x): x is DashItem => x !== null),
    };
  });
  report.push(`screens kept: ${keep.map((i) => `${i} "${str(allScreens[i].Name)}"`).join(", ")}; dropped: ${allScreens.map((_, i) => i).filter((i) => !keep.includes(i)).map((i) => `${i} "${str(allScreens[i].Name)}"`).join(", ") || "none"}`);

  // Properties every binding reads must be mapped (props.ts), or the bake stops
  const unmapped = new Set<string>();
  for (const f of state.formulas) for (const p of exprProps(f.expr)) if (!DASH_PROPERTIES[p]) unmapped.add(p);
  if (unmapped.size) throw new Error(`properties with no mapping in props.ts: ${[...unmapped].join(", ")}`);

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(path.join(outDir, "images"), { recursive: true });

  // Images: only the ones drawn, from the .djson's embedded data or the .ressources zip
  const images: BakedDash["images"] = {};
  const imageList = (Array.isArray(djson.Images) ? djson.Images : []) as Raw[];
  for (const key of [...state.imagesUsed].sort()) {
    const entry = imageList.find((im) => str(im.Name) === key);
    const ext = str(entry?.Extension, ".png").toLowerCase();
    let bytes: Buffer | undefined;
    if (entry && typeof entry.Data === "string" && entry.Data) bytes = Buffer.from(entry.Data, "base64");
    else bytes = source.resources.get(`${key}${ext}`);
    if (!bytes) throw new Error(`image "${key}" is drawn but not in the dash`);
    const file = `images/${slug(key)}${ext === ".jpeg" ? ".jpg" : ext}`;
    writeFileSync(path.join(outDir, file), bytes);
    images[key] = { file, ...imageSize(bytes) };
  }
  const allImageNames = new Set([...imageList.map((im) => `${str(im.Name)}${str(im.Extension)}`), ...source.resources.keys()]);
  const dropped = [...allImageNames].filter((n) => ![...state.imagesUsed].some((k) => n.startsWith(k + ".")));
  report.push(`images kept: ${Object.values(images).map((i) => i.file).join(", ") || "none"}; dropped (not drawn): ${dropped.length}${dropped.some((d) => bannedNameHits(d).length) ? " (one carries a banned name)" : ""}`);
  const skipped = source.files.filter((f) => /\.carclasses$|\.png$|JavascriptExtensions|_SHFonts|\.ressources$|\.metadata$/i.test(f));
  report.push(`source files not shipped: ${skipped.length} (.carclasses, previews, .ressources, _SHFonts, JavascriptExtensions, metadata)`);
  const jsExt = source.files.filter((f) => /JavascriptExtensions\/.+\.js$/i.test(f));
  for (const f of jsExt) {
    const fnNames = [...readFileSync(path.join(path.resolve(src), f)).toString("utf8").matchAll(/function\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
    const used = state.formulas.some((x) => fnNames.some((n) => x.source.includes(`${n}(`)));
    report.push(`${f}: defines ${fnNames.join(", ") || "nothing"}; ${used ? "USED (unsupported)" : "unused by any binding, not shipped"}`);
  }

  // Fonts: the free substitutes, nearest weight each family has
  mkdirSync(FONT_OUT, { recursive: true });
  const fonts: DashFontFace[] = [];
  const fontFiles = new Set<string>();
  for (const { source: fontSource, weight, italic } of state.fontsUsed.values()) {
    const fam = FREE_FAMILIES[FONT_SUBSTITUTES[fontSource.trim().toLowerCase()]];
    const pick = fam.files
      .filter((f) => f.italic === italic || !fam.files.some((g) => g.italic === italic))
      .sort((a, b) => Math.abs(a.weight - weight) - Math.abs(b.weight - weight) || b.weight - a.weight)[0];
    if (!fontFiles.has(pick.file)) {
      fontFiles.add(pick.file);
      writeFileSync(path.join(FONT_OUT, pick.file), await fontBytes(pick));
      fonts.push({ source: fontSource, weight: pick.weight, italic: pick.italic, family: fam.family, file: FONT_URL_BASE + pick.file });
      const lic = path.join(FONT_OUT, fam.license.file);
      if (!existsSync(lic)) writeFileSync(lic, await cached(fam.license.url));
    }
    report.push(`font ${fontSource} ${weight}${italic ? " italic" : ""} -> ${fam.family} ${pick.weight}${pick.italic ? " italic" : ""}`);
  }

  const dash: BakedDash = {
    format: 1,
    id,
    title: str(metadata.Title, id),
    author: typeof metadata.Author === "string" && metadata.Author.trim() ? metadata.Author.trim() : null,
    width: num(metadata.Width, num(djson.BaseWidth, 800)),
    height: num(metadata.Height, num(djson.BaseHeight, 480)),
    background: str(djson.BackgroundColor, "#FF000000"),
    screens,
    defaultScreen: 0,
    fonts,
    images,
    slots: state.ctx.slots.next,
  };
  const json = JSON.stringify(dash);
  writeFileSync(path.join(outDir, "dash.json"), json);

  // Nothing written may carry a banned name, in its name or its text
  const written = [path.join(outDir, "dash.json"), ...Object.values(images).map((i) => path.join(outDir, i.file)), ...[...fontFiles].map((f) => path.join(FONT_OUT, f))];
  for (const f of written) {
    const buf = readFileSync(f);
    const hits = [...bannedNameHits(path.basename(f)), ...bannedNameHits(f.endsWith(".json") ? buf.toString("utf8") : printableRuns(buf))];
    if (hits.length) throw new Error(`${path.relative(ROOT, f)}: ${hits.join(", ")}`);
  }

  if (state.unsupported.size) {
    report.push("unsupported (drawn without):");
    for (const [k, n] of [...state.unsupported].sort()) report.push(`  ${k} x${n}`);
  }
  report.push(`${state.formulas.length} bindings, ${new Set(state.formulas.map((f) => f.source)).size} distinct formulas, ${dash.slots} changed() slots, dash.json ${json.length} bytes`);
  return { dash, report, formulas: state.formulas };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const opt = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const src = opt("src");
  const id = opt("id");
  const out = opt("out");
  if (!src || !id || !out) {
    console.error('Usage: npx tsx scripts/dash/bake-simhub-dash.ts --src "<dash folder | .djson | .simhubdash>" --id <id> --out <dir under public/> [--screen n]');
    process.exit(1);
  }
  const outDir = path.resolve(out);
  if (!outDir.startsWith(path.join(ROOT, "public") + path.sep)) throw new Error("--out must be under public/");
  const screen = opt("screen");
  const { report, dash } = await bake(src, id, outDir, screen === undefined ? undefined : parseInt(screen, 10));
  console.log(`${dash.title} (${dash.width}x${dash.height}) by ${dash.author ?? "an unnamed author"} -> ${path.relative(ROOT, outDir)}`);
  for (const line of report) console.log(`  ${line}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
