/**
 * Checks the baked SimHub dashes (src/lib/render/simhub-dash/, scripts/dash/bake-simhub-dash.ts):
 *   1. the formula parser and evaluator against a table of formulas of every shape the shipped dashes use (NCalc
 *      operators and functions, changed(), the JavaScript if / else-if / return chains), and the .NET text formats
 *   2. the property mapping: every property documented, readable from a frame, the 2026 ERS modes on their levels
 *   3. with the hosted files present (they are not in a clone: SKIP otherwise), each baked dash: every formula it
 *      binds evaluates on frames from the garage to a race in the pit lane, every property it reads is mapped (or a
 *      documented constant), its files carry no banned name in their names or text, it ships only the images it draws,
 *      and its fonts are only the free substitutes, byte for byte the pinned files, named so in their own name tables
 * Run: npx tsx scripts/verify/verify-simhub-dash.ts
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
import type { CarTelemetry } from "../../src/types/f1";
import { DashTime, defaultNumberText, formatNumber, formatTime, formatValue, type DashValue } from "../../src/lib/render/simhub-dash/dotnet-format";
import { DashEvaluator, cssColor, scaleColor } from "../../src/lib/render/simhub-dash/evaluate";
import { exprProps, foldConstants, parseFormula } from "../../src/lib/render/simhub-dash/formula-parse";
import {
  DASH_BAKE_CONSTANTS,
  DASH_PROPERTIES,
  ERS_MODE_LEVEL,
  ERS_OVERRIDE_LEVEL,
  FUEL_KG_PER_L,
  canonicalPropName,
  dashFrame,
  readDashProp,
} from "../../src/lib/render/simhub-dash/props";
import { DashScreenRenderer } from "../../src/lib/render/simhub-dash/renderer";
import type { BakedDash, DashBinding, DashExpr, DashItem } from "../../src/lib/render/simhub-dash/types";
import { F1_WHEEL_DASH_URLS } from "../../src/lib/render/simhub-dash/choices";
import { bannedNameHits, printableRuns } from "../dash/banned-names";
import { FREE_FAMILIES } from "../dash/bake-simhub-dash";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(72)} ${ok ? "" : detail}`);
}

const ROOT = path.resolve(__dirname, "../..");
const NEW = "DataCorePlugin.GameData.NewData.";
const RAW = "DataCorePlugin.GameRawData.";

// ---------------------------------------------------------------- 1. formulas

console.log("Formulas");

/** Parses `src` (NCalc, or JavaScript with `js`), folds the bake constants and evaluates it on `props` */
function run(src: string, props: Record<string, DashValue>, opts: { js?: boolean; ev?: DashEvaluator; nowMs?: number } = {}): DashValue {
  const ctx = { resolve: canonicalPropName, slots: { next: 0 } };
  const expr = foldConstants(parseFormula(src, opts.js ? 1 : 0, ctx), DASH_BAKE_CONSTANTS);
  const ev = opts.ev ?? new DashEvaluator(ctx.slots.next, (name) => (name in props ? props[name] : null));
  ev.nowMs = opts.nowMs ?? 0;
  return ev.eval(expr);
}
const same = (a: DashValue, b: DashValue) => (a instanceof DashTime && b instanceof DashTime ? a.seconds === b.seconds : a === b);

const P = {
  speed: `${NEW}SpeedKmh`,
  gear: `${NEW}Gear`,
  rpm: `${NEW}Rpms`,
  red: `${NEW}CarSettings_RPMRedLineSetting`,
  pit: `${NEW}IsInPitLane`,
  limiter: `${NEW}PitLimiterOn`,
  position: `${NEW}Position`,
  best: `${NEW}BestLapTime`,
  last: `${NEW}LastLapTime`,
  lapTime: `${NEW}CurrentLapTime`,
  delta: "PersistantTrackerPlugin.SessionBestLiveDeltaSeconds",
  ers: `${RAW}Physics.ErsPowerLevel`,
  kers: `${RAW}Physics.KersCharge`,
  fuel: `${NEW}Fuel`,
  tc: `${NEW}TCLevel`,
} as const;

const base: Record<string, DashValue> = {
  [P.speed]: 248,
  [P.gear]: "6",
  [P.rpm]: 11200,
  [P.red]: 11800,
  [P.pit]: 0,
  [P.limiter]: 0,
  [P.position]: 3,
  [P.best]: new DashTime(92.054),
  [P.last]: new DashTime(0),
  [P.lapTime]: new DashTime(12.5),
  [P.delta]: null,
  [P.ers]: 6,
  [P.kers]: 0.7,
  [P.fuel]: 47.3,
  [P.tc]: 5,
};

const TABLE: { name: string; src: string; js?: boolean; props?: Record<string, DashValue>; want: DashValue }[] = [
  { name: "a short property name", src: "[SpeedKmh]", want: 248 },
  { name: "a full property name, any casing", src: "[dataCorePlugin.gameData.newData.speedkmh]", want: 248 },
  { name: "arithmetic and precedence", src: "[Rpms] / [CarSettings_RPMRedLineSetting] * 100 + 1 - 1", want: (11200 / 11800) * 100 },
  { name: "modulo", src: "[TCLevel] % 2", want: 1 },
  { name: "unary minus", src: "-[TCLevel] + 10", want: 5 },
  { name: "= and <> (loose: a number against a string)", src: "[Gear] = 6 and [Gear] <> 'N'", want: true },
  { name: "== and != and comparisons", src: "[Rpms] >= [CarSettings_RPMRedLineSetting] || [Position] != 3", want: false },
  { name: "&&, not, !", src: "not [IsInPitLane] && ![PitLimiterOn]", want: true },
  { name: "if()", src: "if([IsInPitLane] = 1, 'PIT', 'TRACK')", want: "TRACK" },
  { name: "if() in the pit lane", src: "if([IsInPitLane] = 1, 'PIT', 'TRACK')", props: { [P.pit]: 1 }, want: "PIT" },
  { name: "nested if() on the shift point", src: "if([Rpms] > [CarSettings_RPMRedLineSetting], 2, if([Rpms] > 11000, 1, 0))", want: 1 },
  { name: "a string joined to a number", src: "'P' + [Position]", want: "P3" },
  { name: "isnull() of a missing value", src: "isnull([PersistantTrackerPlugin.SessionBestLiveDeltaSeconds], 0)", want: 0 },
  { name: "isnull() of a value", src: "isnull([PersistantTrackerPlugin.SessionBestLiveDeltaSeconds], 0)", props: { [P.delta]: -0.31 }, want: -0.31 },
  { name: "timespantoseconds()", src: "timespantoseconds([CurrentLapTime]) > 10", want: true },
  { name: "format() of a lap time", src: "format([BestLapTime], 'ss\\.ff')", want: "32.05" },
  { name: "replace(format()) of no lap time", src: "replace(format([BestLapTime], 'ss\\.ff'), '00.00', '--.--')", props: { [P.best]: new DashTime(0) }, want: "--.--" },
  { name: "format() of a minute lap", src: "format([LastLapTime], 'm\\:ss\\.fff')", props: { [P.last]: new DashTime(72.5) }, want: "1:12.500" },
  { name: "abs(), round(), min(), max()", src: "abs(-2) + round(2.567, 1) + min(1, [TCLevel]) + max(1, [TCLevel])", want: 2 + 2.6 + 1 + 5 },
  { name: "the game's name folds away at bake time", src: "if([DataCorePlugin.CurrentGame] = 'Nepal Racing', 1, 2)", want: 1 },
  { name: "the ERS level's raw name", src: "[GameRawData.Physics.ErsPowerLevel] * 10 + [GameRawData.Physics.KersCharge] * 100", want: 130 },
  {
    name: "JavaScript: if / else-if / return chain",
    js: true,
    src: "if ($prop('DataCorePlugin.GameRawData.Physics.ErsPowerLevel') == 0) { return 'CHARGE'; } else if ($prop('DataCorePlugin.GameRawData.Physics.ErsPowerLevel') == 6) { return 'RACE'; } else { return 'MID'; }",
    want: "RACE",
  },
  {
    name: "JavaScript: the chain's fall-through",
    js: true,
    src: "if ($prop('DataCorePlugin.GameRawData.Physics.ErsPowerLevel') == 0) return 'CHARGE'; if ($prop('DataCorePlugin.GameRawData.Physics.ErsPowerLevel') == 1) return 'LOW';",
    want: null,
  },
  { name: "JavaScript: return of a property", js: true, src: "return $prop('DataCorePlugin.GameData.NewData.TCLevel');", want: 5 },
  { name: "JavaScript: === / !== / && / ||", js: true, src: "return $prop('IsInPitLane') === 0 && ($prop('Position') !== 1 || false);", want: true },
];
for (const c of TABLE) {
  let got: DashValue | string;
  try {
    got = run(c.src, { ...base, ...c.props }, { js: c.js });
  } catch (e) {
    got = `threw ${e instanceof Error ? e.message : e}`;
  }
  const ok = typeof c.want === "number" && typeof got === "number" ? Math.abs(got - c.want) < 1e-9 : same(got as DashValue, c.want);
  check(c.name, ok, `got ${JSON.stringify(got)}, want ${JSON.stringify(c.want)}`);
}

{
  const props = { ...base };
  const ctx = { resolve: canonicalPropName, slots: { next: 0 } };
  const expr = parseFormula("changed(500, [Gear])", 0, ctx);
  const ev = new DashEvaluator(ctx.slots.next, (n) => props[n] ?? null);
  const at = (ms: number) => {
    ev.nowMs = ms;
    return ev.eval(expr);
  };
  const first = at(0);
  props[P.gear] = "7";
  const justChanged = at(100);
  const stillWithin = at(550);
  const after = at(700);
  ev.reset();
  const afterReset = at(800);
  check("changed(): false on its first sample", first === false);
  check("changed(): true once the value changes, for its window", justChanged === true && stillWithin === true, `${justChanged} ${stillWithin}`);
  check("changed(): false after the window, and after a reset", after === false && afterReset === false, `${after} ${afterReset}`);
  check("changed(): each call site keeps its own slot", ctx.slots.next === 1);
}

const refuses = (src: string, js = false) => {
  try {
    parseFormula(src, js ? 1 : 0, { slots: { next: 0 } });
    return false;
  } catch {
    return true;
  }
};
check("a function outside the supported set stops the parse", refuses("fetchsomething([SpeedKmh])"));
check("JavaScript beyond $prop() stops the parse", refuses("return eval('1');", true) && refuses("var x = 1; return x;", true));
check("a JavaScript extension function stops the parse", refuses("return myExtension($prop('SpeedKmh'));", true));
check("the bake folds constants out: no property left", exprProps(foldConstants(parseFormula("if([DataCorePlugin.CurrentGame] = 'X', [SpeedKmh], 1)", 0, { resolve: canonicalPropName, slots: { next: 0 } }), DASH_BAKE_CONSTANTS)).size === 0);

console.log(".NET text formats");
const FORMATS: [string, string, string][] = [
  [formatNumber(56, "0.0"), "56.0", "0.0"],
  [formatNumber(47.26, "0.0"), "47.3", "0.0 rounds"],
  [formatNumber(-0.124, "+0.00;-0.00"), "-0.12", "sections, negative"],
  [formatNumber(0.5, "+0.00;-0.00"), "+0.50", "sections, positive"],
  [formatNumber(3, "0 LAP"), "3 LAP", "a literal after the digits"],
  [formatNumber(3, "P 0"), "P 3", "a literal before the digits"],
  [formatNumber(248.6, "0"), "249", "0 rounds half away from zero"],
  [formatNumber(1234.5, "N1"), "1,234.5", "N1"],
  [formatNumber(7, "00"), "07", "00 pads"],
  [formatTime(new DashTime(6155.3), "hh\\.mm\\.ss"), "01.42.35", "TimeSpan hh.mm.ss"],
  [formatTime(new DashTime(92.054), "mm\\.ss\\.fff"), "01.32.054", "TimeSpan mm.ss.fff"],
  [formatTime(new DashTime(0), "m\\:ss\\.fff"), "0:00.000", "TimeSpan of zero"],
  [defaultNumberText(0.1 + 0.2), "0.3", "a plain number: 15 significant digits"],
  [formatValue(true, undefined), "True", "a boolean"],
  [formatValue(null, "0.0"), "", "null"],
  [formatValue("N", "0.0"), "N", "a string ignores the format"],
];
for (const [got, want, name] of FORMATS) check(`format: ${name}`, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

check("colour: #AARRGGBB to CSS", cssColor("#80FF0000") === "rgba(255,0,0,0.502)" || cssColor("#80FF0000").replace(/\s/g, "") === "rgba(255,0,0,0.502)", cssColor("#80FF0000"));
{
  const scale = { start: [0, "#FF0000FF"] as [number, string], middle: [50, "#FF00FF00"] as [number, string], end: [100, "#FFFF0000"] as [number, string] };
  const lo = scaleColor(scale, -10);
  const mid = scaleColor(scale, 50);
  const hi = scaleColor(scale, 1000);
  const quarter = scaleColor(scale, 25).toUpperCase();
  check(
    "colour scale: clamped at the ends, the middle stop on its value, blended between",
    lo.toUpperCase() === "#FF0000FF" && mid.toUpperCase() === "#FF00FF00" && hi.toUpperCase() === "#FFFF0000" && quarter === "#FF008080",
    `${lo} ${mid} ${hi} ${quarter}`
  );
}

// ---------------------------------------------------------------- 2. the property mapping

console.log("Property mapping");

function makeTelemetry(overrides: Partial<CarTelemetry> = {}): CarTelemetry {
  return {
    speedKmh: 248,
    rpm: 11200,
    gear: 6,
    throttle: 0.9,
    brake: 0,
    steering: 0,
    clutch: 1,
    gLat: 0,
    gLong: 0,
    drsActive: false,
    drsAvailable: false,
    aeroMode: "Z",
    activeAeroAvailable: false,
    ersMode: "RAC",
    ersBatteryPercent: 68,
    ersDeployRemainingMj: 2.0,
    ersHarvestRemainingMj: 2.0,
    mgukPowerKw: 40,
    overtakeAvailable: false,
    overtakeActive: false,
    tireTempsC: [88, 91, 86, 89],
    tireBandTempsC: [
      [86, 88, 90],
      [92, 90, 88],
      [84, 86, 88],
      [90, 88, 86],
    ],
    tireWearPct: [22, 24, 19, 21],
    tireOptimalTempC: [70, 90],
    tireCompound: "soft",
    fuelKg: 35,
    lapCount: 3,
    currentLapTimeMs: 84_321,
    lastLapTimeMs: 112_450,
    bestLapTimeMs: 111_800,
    lapValid: true,
    onTrack: true,
    surface: "asphalt",
    currentSector: 2,
    sectorTimesMs: [31_000, null, null],
    liveTuner: { tcLevel: 5, tc2Level: 7, tcSlipAngleLevel: 10, absLevel: 6, brakeBiasPct: 56.0, engineMap: 1, ersMode: "RAC" },
    f12026: {
      profileId: "lc26",
      hasErs: true,
      hasDrs: false,
      tcActive: false,
      absActive: false,
      wheelSpeedsKmh: [248, 248, 248, 248],
      wheelSlipRatios: [0, 0, 0, 0],
      wheelSlipAnglesDeg: [0, 0, 0, 0],
      wheelLoadsN: [3500, 3500, 4200, 4200],
      rideHeightsMm: [32, 32, 40, 40],
      brakeTempsC: [420, 420, 390, 390],
      downforceN: 12000,
      dragN: 3100,
      aeroBalancePct: 47,
    },
    ...overrides,
  } as unknown as CarTelemetry;
}
const frameOf = (t: CarTelemetry, deltaMs: number | null = -310) =>
  dashFrame(t, { deltaMs, revRange: [10500, 11800], maxRpm: 12000, fuelPerLapL: 2.3, nowMs: 1000 });

const FRAMES: { name: string; t: CarTelemetry }[] = [
  { name: "a running lap", t: makeTelemetry() },
  {
    name: "the garage, nothing timed",
    t: makeTelemetry({ speedKmh: 0, rpm: 0, gear: 0, lapCount: 0, currentLapTimeMs: 0, lastLapTimeMs: null, bestLapTimeMs: null, sectorTimesMs: undefined, liveTuner: undefined } as Partial<CarTelemetry>),
  },
  {
    name: "a race, yellow and blue flags, the pit lane",
    t: makeTelemetry({ pitLane: true, race: { lap: 7, position: 4, yellow: true, blueFlag: true } } as unknown as Partial<CarTelemetry>),
  },
  { name: "reverse, Boost held", t: makeTelemetry({ gear: -1, manualOverrideActive: true } as Partial<CarTelemetry>) },
];

{
  const undocumented = Object.entries(DASH_PROPERTIES).filter(([, d]) => !d.doc.trim()).map(([n]) => n);
  check("every mapped property says what it reads", undocumented.length === 0, undocumented.join(", "));
  const bad: string[] = [];
  for (const fr of FRAMES) {
    const f = frameOf(fr.t);
    for (const name of Object.keys(DASH_PROPERTIES)) {
      const v = readDashProp(f, name);
      if (v === undefined || (typeof v === "number" && !Number.isFinite(v)) || (v instanceof DashTime && !Number.isFinite(v.seconds))) bad.push(`${fr.name}: ${name} = ${String(v)}`);
    }
  }
  check("every mapped property reads a value (or null) on every frame", bad.length === 0, bad.slice(0, 4).join("; "));
  const constants = Object.entries(DASH_PROPERTIES).filter(([, d]) => d.constant).map(([n]) => n.replace(/^DataCorePlugin\./, ""));
  console.log(`      documented constants: ${constants.join(", ")}`);

  const f = frameOf(makeTelemetry());
  check("gear: 6 reads \"6\"; reverse \"R\"; neutral \"N\"", readDashProp(f, `${NEW}Gear`) === "6" && readDashProp(frameOf(FRAMES[3].t), `${NEW}Gear`) === "R" && readDashProp(frameOf(FRAMES[1].t), `${NEW}Gear`) === "N");
  check("fuel in litres", Math.abs((readDashProp(f, `${NEW}Fuel`) as number) - 35 / FUEL_KG_PER_L) < 1e-9);
  check("lap times as TimeSpans", (readDashProp(f, `${NEW}LastLapTime`) as DashTime).seconds === 112.45);
  check("the inner tread band of each tyre", readDashProp(f, `${NEW}TyreTemperatureFrontLeftInner`) === 90 && readDashProp(f, `${NEW}TyreTemperatureFrontRightInner`) === 92);
  check("the race's lap and position in a race", readDashProp(frameOf(FRAMES[2].t), `${NEW}CurrentLap`) === 7 && readDashProp(frameOf(FRAMES[2].t), `${NEW}Position`) === 4);
  check("live delta in seconds; null without a best lap", readDashProp(f, P.delta) === -0.31 && readDashProp(frameOf(makeTelemetry(), null), P.delta) === null);
  const levels = Object.entries(ERS_MODE_LEVEL).map(([mode, level]) => readDashProp(frameOf(makeTelemetry({ liveTuner: { ...makeTelemetry().liveTuner!, ersMode: mode as never } })), P.ers) === level);
  check("2026 ERS modes on the dash's levels (CHR 0 .. RAC 6)", levels.every(Boolean), JSON.stringify(levels));
  check("Boost or Overtake in use reads as the top level", readDashProp(frameOf(FRAMES[3].t), P.ers) === ERS_OVERRIDE_LEVEL && readDashProp(frameOf(makeTelemetry({ overtakeInUse: true } as Partial<CarTelemetry>)), P.ers) === ERS_OVERRIDE_LEVEL);
  const standing = frameOf(makeTelemetry({ speedKmh: 0, gear: 1, clutch: 0 } as Partial<CarTelemetry>));
  check(
    "clutch: the automatic clutch open at a standstill reads 0, a stalled engine 100 (the anti-stall warning)",
    readDashProp(standing, `${NEW}Clutch`) === 0 && readDashProp(frameOf(makeTelemetry({ speedKmh: 0, engineStalled: true } as Partial<CarTelemetry>)), `${NEW}Clutch`) === 100
  );
  check("the ERS store as 0..1", Math.abs((readDashProp(f, P.kers) as number) - 0.68) < 0.01, String(readDashProp(f, P.kers)));
}

// ---------------------------------------------------------------- 3. the baked dashes (hosted content)

const DASHES: { id: string; dir: string }[] = [
  { id: "formula-blue", dir: path.join(ROOT, "public", path.dirname(F1_WHEEL_DASH_URLS.blue)) },
  { id: "bmw-m6-gt3", dir: path.join(ROOT, "public/cars/bmw-m6-gt3/dash") },
];
const FONT_DIR = path.join(ROOT, "public/cars/shared/dash-fonts");

function walkItems(items: readonly DashItem[], out: DashItem[] = []): DashItem[] {
  for (const it of items) {
    out.push(it);
    if (it.kind === "layer") walkItems(it.children, out);
  }
  return out;
}

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

/** A file's names and text a person could read: JSON and text whole, binaries as their printable runs */
function scanFile(file: string): string[] {
  const buf = readFileSync(file);
  const text = /\.(json|txt)$/i.test(file) ? buf.toString("utf8") : printableRuns(buf);
  return [...bannedNameHits(path.relative(ROOT, file)), ...bannedNameHits(text)];
}

/** The family names (name IDs 1 and 16) and the licence description and URL (13, 14) of a WOFF2 font */
function woff2Names(buf: Buffer): { families: string[]; license: string } {
  if (buf.toString("latin1", 0, 4) !== "wOF2") throw new Error("not WOFF2");
  const numTables = buf.readUInt16BE(12);
  const compressedSize = buf.readUInt32BE(20);
  let p = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = buf[p++];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error("bad UIntBase128");
  };
  const tables: { tag: number; offset: number; length: number }[] = [];
  let offset = 0;
  for (let i = 0; i < numTables; i++) {
    const flags = buf[p++];
    const tag = flags & 0x3f;
    if (tag === 63) p += 4;
    const origLength = base128();
    const version = (flags >> 6) & 3;
    const transformed = tag === 10 || tag === 11 ? version === 0 : version !== 0;
    const length = transformed ? base128() : origLength;
    tables.push({ tag, offset, length });
    offset += length;
  }
  const data = brotliDecompressSync(buf.subarray(p, p + compressedSize));
  const name = tables.find((t) => t.tag === 5);
  if (!name) throw new Error("no name table");
  const n = data.subarray(name.offset, name.offset + name.length);
  const count = n.readUInt16BE(2);
  const strings = n.readUInt16BE(4);
  const families: string[] = [];
  let license = "";
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12;
    const platform = n.readUInt16BE(r);
    const nameId = n.readUInt16BE(r + 6);
    const len = n.readUInt16BE(r + 8);
    const off = strings + n.readUInt16BE(r + 10);
    const raw = n.subarray(off, off + len);
    const s = platform === 3 || platform === 0 ? Buffer.from(raw).swap16().toString("utf16le") : raw.toString("latin1");
    if (nameId === 1 || nameId === 16) families.push(s);
    if (nameId === 13 || nameId === 14) license += ` ${s}`;
  }
  return { families, license };
}

// The scan's self-test: a name hidden in a file name, in text and in a binary's printable runs is caught (the samples
// are built from fragments so this file never spells one)
{
  const samples = [`images/${"cr" + "ew"}${"chi" + "ef"}.jpg`, `made for ${"cu" + "stom"} ${"sha" + "ders"} ${"pa" + "tch"}`, `by ${"V" + "RC"}`];
  const binary = Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(`xx ${"R" + "SS"} yy`), Buffer.from([0, 255])]);
  check("the banned-name scan catches a name in a file name, in text, in a binary", samples.every((x) => bannedNameHits(x).length > 0) && bannedNameHits(printableRuns(binary)).length > 0 && bannedNameHits("Dressed in Arimo, used at a VIR race").length === 0);
}

const present = DASHES.filter((d) => existsSync(path.join(d.dir, "dash.json")));
if (!present.length) {
  console.log("SKIP: the baked dashes are hosted on librecorsa.org and not in this copy (scripts/dash/bake-simhub-dash.ts bakes them)");
} else {
  const allowed = new Map(Object.values(FREE_FAMILIES).flatMap((fam) => fam.files.map((f) => [f.file, { fam, f }] as const)));
  for (const d of present) {
    console.log(`Baked dash ${d.id}`);
    const dash = JSON.parse(readFileSync(path.join(d.dir, "dash.json"), "utf8")) as BakedDash;
    check(`${d.id}: format 1, one page (the game has no page control)`, dash.format === 1 && dash.screens.length === 1 && dash.defaultScreen === 0);

    const items = walkItems(dash.screens[0].items);
    const bindings: { item: DashItem; key: string; b: DashBinding }[] = items.flatMap((item) => Object.entries(item.bind ?? {}).map(([key, b]) => ({ item, key, b: b as DashBinding })));
    const unmapped = new Set<string>();
    for (const { b } of bindings) for (const p of exprProps(b.expr)) if (!DASH_PROPERTIES[p]) unmapped.add(p);
    check(`${d.id}: every property its ${bindings.length} bindings read is mapped`, unmapped.size === 0, [...unmapped].join(", "));
    const constants = new Set<string>();
    for (const { b } of bindings) for (const p of exprProps(b.expr)) if (DASH_PROPERTIES[p]?.constant) constants.add(p.replace(/^DataCorePlugin\./, ""));
    console.log(`      reads documented constants: ${[...constants].join(", ") || "none"}`);

    const errors: string[] = [];
    const distinct = new Set(bindings.map(({ b }) => JSON.stringify(b.expr)));
    for (const fr of FRAMES) {
      const f = frameOf(fr.t);
      const ev = new DashEvaluator(dash.slots, (n) => readDashProp(f, n));
      for (const nowMs of [0, 250, 5000]) {
        ev.nowMs = nowMs;
        for (const { item, key, b } of bindings) {
          try {
            const v = ev.eval(b.expr as DashExpr);
            if (key === "text") {
              const s = v === null ? "" : formatValue(v, b.format);
              if (/NaN|undefined|Infinity|\[object/.test(s)) errors.push(`${fr.name}: text "${s}"`);
            } else if (b.colors) {
              if (!/^#[0-9a-f]{8}$/i.test(scaleColor(b.colors, v))) errors.push(`${fr.name}: colour of ${JSON.stringify(v)}`);
            } else if (key === "value" && v !== null && typeof v !== "number" && !(typeof v === "string" && Number.isFinite(Number(v)))) {
              errors.push(`${fr.name}: ${item.kind} value ${JSON.stringify(v)}`);
            }
          } catch (e) {
            errors.push(`${fr.name}: threw ${e instanceof Error ? e.message : e}`);
          }
        }
      }
    }
    check(`${d.id}: its ${distinct.size} distinct formulas evaluate on ${FRAMES.length} frames, texts and colours sane`, errors.length === 0, errors.slice(0, 4).join("; "));

    const r = new DashScreenRenderer(dash, 0);
    const f = frameOf(makeTelemetry());
    const ev = new DashEvaluator(dash.slots, (n) => readDashProp(f, n));
    const h1 = r.evaluate(ev, 1000);
    const h2 = r.evaluate(ev, 1000);
    const f2 = frameOf(makeTelemetry({ speedKmh: 131, gear: 3 }));
    const ev2 = new DashEvaluator(dash.slots, (n) => readDashProp(f2, n));
    const h3 = r.evaluate(ev2, 1000);
    check(`${d.id}: the redraw hash holds still on the same frame and moves with it`, h1 === h2 && h1 !== h3);

    const files = filesUnder(d.dir);
    const drawn = new Set(Object.values(dash.images).map((im) => path.join(d.dir, im.file)));
    const used = new Set(items.flatMap((it) => (it.kind === "image" ? [it.image] : it.kind === "gauge" && it.image ? [it.image] : [])));
    check(`${d.id}: only dash.json and the ${drawn.size} images its page draws`, files.every((f) => f === path.join(d.dir, "dash.json") || drawn.has(f)) && [...drawn].every((f) => existsSync(f)) && Object.keys(dash.images).every((k) => used.has(k)), files.map((f) => path.relative(d.dir, f)).join(", "));
    check(`${d.id}: no script, car-class or source dash file`, files.every((f) => !/\.(js|carclasses|djson|simhubdash|ressources|metadata)$/i.test(f)));
    const hits = files.flatMap((f) => scanFile(f).map((h) => `${path.relative(ROOT, f)}: ${h}`));
    check(`${d.id}: no banned name in a file's name or text`, hits.length === 0, hits.join("; "));

    const badFonts = dash.fonts.filter((fo) => {
      const a = allowed.get(path.basename(fo.file));
      return !a || a.fam.family !== fo.family || fo.file !== `/cars/shared/dash-fonts/${a.f.file}` || !existsSync(path.join(FONT_DIR, a.f.file));
    });
    check(`${d.id}: every font is a shipped free substitute (${[...new Set(dash.fonts.map((fo) => fo.family))].join(", ")})`, badFonts.length === 0, JSON.stringify(badFonts));
  }

  console.log("Shared dash fonts");
  const fontFiles = filesUnder(FONT_DIR);
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const strays: string[] = [];
  const namesBad: string[] = [];
  for (const file of fontFiles) {
    const base = path.basename(file);
    const a = allowed.get(base);
    if (a) {
      const buf = readFileSync(file);
      if (sha(buf) !== a.f.sha256) strays.push(`${base}: not the pinned file`);
      try {
        const { families, license } = woff2Names(buf);
        if (!families.some((fam) => fam.startsWith(a.fam.family)) || families.some((fam) => /arial|segoe|handel/i.test(fam))) namesBad.push(`${base}: ${families.join(" / ")}`);
        if (!/open font license|openfontlicense\.org|scripts\.sil\.org\/OFL/i.test(license)) namesBad.push(`${base}: licence "${license.slice(0, 60)}"`);
      } catch (e) {
        namesBad.push(`${base}: ${e instanceof Error ? e.message : e}`);
      }
    } else if (Object.values(FREE_FAMILIES).some((fam) => fam.license.file === base)) {
      if (!/SIL OPEN FONT LICENSE/i.test(readFileSync(file, "utf8"))) strays.push(`${base}: not the OFL`);
    } else strays.push(`${base}: not an allowlisted font or licence`);
  }
  check(`only allowlisted fonts, byte for byte the pinned files, and their licences (${fontFiles.length} files)`, strays.length === 0, strays.join("; "));
  check("each font's own name table: its free family, under the Open Font License", namesBad.length === 0, namesBad.join("; "));
  const families = new Set(fontFiles.flatMap((f) => (allowed.get(path.basename(f)) ? [allowed.get(path.basename(f))!.fam.family] : [])));
  check("each shipped family has its licence beside it", [...families].every((fam) => existsSync(path.join(FONT_DIR, FREE_FAMILIES[fam].license.file))));
  const fontHits = fontFiles.flatMap((f) => scanFile(f).map((h) => `${path.basename(f)}: ${h}`));
  check("no banned name in the fonts' names or text", fontHits.length === 0, fontHits.join("; "));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
console.log("All SimHub dash checks passed.");
