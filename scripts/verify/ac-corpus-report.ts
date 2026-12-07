/**
 * The converter's coverage, from survey runs of a real Assetto Corsa library (scripts/verify/ac-corpus.ts): what
 * converts, why the rest doesn't, what the importers had to guess or leave out, which of a car's physics values the
 * game's model can't carry and how far a converted car's drive lands from what its mod claims. Markdown, for the
 * maintainers' roadmap and for the modding docs' "what converts" sections; with `--before`, also what changed between
 * two runs (a regression check after a converter change).
 *
 *   npx tsx scripts/verify/ac-corpus-report.ts <rows.jsonl | folder of them> … [--before <rows.jsonl | folder>,…] [--out report.md]
 *
 * Rows from later files (by modification time) replace earlier rows for the same car or circuit, so a re-run of a few
 * folders and a full import (`full`) override the survey's row. A full import's log (each row's `log`) is read for
 * what was guessed and left out. Nothing of the library is read: only the rows and their logs.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

interface Unmapped { from: string; why: string }
interface Row {
  kind: 'car' | 'track' | 'full-car' | 'full-track';
  id: string;
  layout?: string;
  outcome: 'pass' | 'refused' | 'fail';
  cls: string;
  signature?: string;
  error?: string;
  seconds: number;
  log?: string;
  mb?: number;
  warnings?: string[];
  kunos?: string;
  base?: string;
  traction?: string;
  unmapped?: Unmapped[];
  claimTopKmh?: number;
  topKmh?: number;
  claimT100?: number;
  t100?: number;
  gridSlots?: Record<string, number>;
}

/** Every row file named, a folder's `*.jsonl` included, oldest first */
function rowFiles(paths: string[]): string[] {
  const files = paths.flatMap((p) => {
    const at = resolve(p);
    if (!existsSync(at)) throw new Error(`${p}: not found`);
    return statSync(at).isDirectory() ? readdirSync(at).filter((f) => f.endsWith('.jsonl')).map((f) => join(at, f)) : [at];
  });
  return files.sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
}

/** One row a car or circuit (a layout's own row for the `tracks` survey), the latest file's */
function readRows(paths: string[]): Map<string, Row> {
  const rows = new Map<string, Row>();
  for (const file of rowFiles(paths)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const r = JSON.parse(line) as Row;
      // A full import that kept the car on its base's physics passes, but not as a car whose own physics drive
      const warned = (re: RegExp) => (r.warnings ?? []).some((w) => re.test(w));
      if (r.outcome === 'pass' && r.cls === 'ok' && warned(/own physics didn't drive sanely on any base tried/)) r.cls = 'base-physics';
      else if (r.outcome === 'pass' && r.cls === 'ok' && warned(/drives as the base model it is matched to, with none of its own physics/)) r.cls = 'locked-base';
      rows.set(`${r.kind.replace('full-', '')}:${r.id}${r.layout ? `/${r.layout}` : ''}`, r);
    }
  }
  return rows;
}

/** A message with its names, files and numbers taken out, so that one cause's rows group together */
export function messageClass(s: string): string {
  return s
    .replace(/^\s*(warning|failed):\s*/i, '')
    .replace(/["“”�][^"“”�]*["“”�]/g, '“…”')
    .replace(/(^|[\s(])'[^']*'/g, '$1“…”')
    .replace(/[\w.-]+\.(kn5|ini|json|ai|png|dds|acd)\b/gi, '<file>')
    .replace(/[A-Z]:\\[^\s:]+/g, '<path>')
    .replace(/\b\d+(\.\d+)?\b/g, 'N')
    .replace(/\s+/g, ' ')
    .trim();
}

const pct = (n: number, of: number) => (of ? `${((100 * n) / of).toFixed(n * 1000 < of ? 1 : 0)}%` : '–');
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};
const quantile = (a: number[], q: number) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN;
};

function tally<T>(items: Iterable<T>, key: (t: T) => string | undefined): [string, T[]][] {
  const by = new Map<string, T[]>();
  for (const t of items) {
    const k = key(t);
    if (k !== undefined) by.set(k, [...(by.get(k) ?? []), t]);
  }
  return [...by].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

const table = (head: string[], rows: (string | number)[][]) =>
  [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map((c) => String(c).replace(/[\\|]/g, '\\$&')).join(' | ')} |`)].join('\n');

const examples = (rows: Row[], n = 4) => rows.slice(0, n).map((r) => `\`${r.id}\``).join(', ') + (rows.length > n ? ` and ${rows.length - n} more` : '');

/** Where each value a circuit's import can guess comes from in a mod, for the table of guessed values */
const GUESSED_SOURCE: Record<string, string> = {
  'credit.author': 'ui_track.json `author`',
  description: 'ui_track.json `description` (more than the circuit\'s name)',
  layout: 'the layout\'s ui_track.json `name`',
  name: 'ui_track.json `name`',
  city: 'ui_track.json `city`',
  country: 'ui_track.json `country`',
  pitboxes: 'ui_track.json `pitboxes`',
  pointToPoint: 'ui_track.json `run` / tags, or start and finish gates in its models',
  baseAltitudeM: 'nothing: Assetto Corsa has no altitude setting (the converter\'s default)',
  hideTextures: 'nothing: the converter\'s list of Assetto Corsa\'s own crew and props',
};

/** What a full circuit import's log says it read, guessed and left out */
interface TrackLog { layouts: number; guessed: string[]; leftOut: string[]; warnings: string[]; surfaces: string[]; noLane: boolean }
function readTrackLog(path: string | undefined): TrackLog | null {
  if (!path || !existsSync(path)) return null;
  const out: TrackLog = { layouts: 0, guessed: [], leftOut: [], warnings: [], surfaces: [], noLane: false };
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^==> \[\d+\/(\d+)/))) out.layouts = Number(m[1]);
    else if ((m = line.match(/^\s+GUESSED\s+(\S+)/))) out.guessed.push(m[1]);
    else if ((m = line.match(/^\s+models: [^:]+: (.*)/))) out.leftOut.push(messageClass(m[1]));
    else if ((m = line.match(/^\s+\S.*? → (\w+(?:, not kerb)?)/))) out.surfaces.push(m[1]);
    else if (/warning:/.test(line)) out.warnings.push(messageClass(line.split('warning:')[1]));
    if (/has no AI lane/.test(line)) out.noLane = true;
  }
  if (!out.layouts && out.guessed.length) out.layouts = 1;
  return out;
}

function summarySection(rows: Row[], what: string): string[] {
  const done = rows.filter((r) => r.outcome === 'pass');
  const lines = [`**${done.length} of ${rows.length} ${what} convert (${pct(done.length, rows.length)}).**`, ''];
  const classes = tally(rows, (r) => r.cls);
  lines.push(table(['Outcome', 'Class', 'Count', 'Examples'], classes.map(([cls, rs]) => [rs[0].outcome, cls, rs.length, examples(rs)])));
  return lines;
}

function failureSection(rows: Row[]): string[] {
  const failed = rows.filter((r) => r.outcome !== 'pass');
  if (!failed.length) return ['Nothing failed.'];
  const by = tally(failed, (r) => messageClass(r.signature ?? r.error ?? r.cls).slice(0, 220));
  return [table(['Count', 'Message (names and numbers taken out)', 'Folders'], by.map(([msg, rs]) => [rs.length, msg, examples(rs, 3)]))];
}

function carSections(rows: Row[]): string[] {
  const out: string[] = ['## Cars', '', ...summarySection(rows, 'car folders'), '', '### What stops a car', '', ...failureSection(rows), ''];
  const passed = rows.filter((r) => r.outcome === 'pass' && r.kind === 'car');

  out.push('### Base models chosen', '', table(['Base', 'Cars', 'Share'], tally(passed, (r) => r.base ?? '(none)').map(([b, rs]) => [b, rs.length, pct(rs.length, passed.length)])), '');

  const fields = tally(passed.flatMap((r) => (r.unmapped ?? []).map((u) => ({ r, u, key: u.from.replace(/\s*\(.*$/, '').replace(/_\d+\b/g, '_N') }))), (x) => x.key);
  const perCar = fields.map(([k, xs]) => [k, new Set(xs.map((x) => x.r.id)).size, xs[0].u.why] as const).sort((a, b) => b[1] - a[1]);
  out.push(
    '### Physics values the game\'s model can\'t carry',
    '',
    `How many of the ${passed.length} surveyed cars set each value the conversion leaves out or simplifies: the most common first, so the top of the list is where a physics change helps the most cars.`,
    '',
    table(['Value', 'Cars', 'Why it isn\'t carried (one car\'s reason)'], perCar.slice(0, 30).map(([k, n, why]) => [k, `${n} (${pct(n, passed.length)})`, why])),
    '',
  );

  const ratio = (rs: Row[], a: keyof Row, b: keyof Row) => rs.filter((r) => Number(r[a]) > 0 && Number(r[b]) > 0).map((r) => Number(r[a]) / Number(r[b]));
  const cell = (xs: number[]) => (xs.length >= 3 ? `${median(xs).toFixed(2)} (${quantile(xs, 0.1).toFixed(2)}–${quantile(xs, 0.9).toFixed(2)}), ${xs.length}` : xs.length ? `${xs.length} car${xs.length > 1 ? 's' : ''}` : '–');
  const groups: [string, Row[]][] = [
    ['all', passed],
    ['Kunos\'s own (claims from the real car)', passed.filter((r) => r.kunos)],
    ['mods', passed.filter((r) => !r.kunos)],
    ...(['RWD', 'AWD', 'FWD'].map((t) => [`${t}`, passed.filter((r) => r.traction === t)]) as [string, Row[]][]),
    ...tally(passed, (r) => r.base).map(([b, rs]) => [`base ${b}`, rs] as [string, Row[]]),
  ];
  out.push(
    '### Driven against the mod\'s claims',
    '',
    'Each converted car driven flat out on the test pad, against ui_car.json\'s claimed top speed and 0–100 km/h time: the median of measured ÷ claimed, the middle 80% of cars in brackets, then how many cars had both numbers. 1.00 is the claim; a 0–100 above 1 is slower off the line than claimed. Mods\' claims are their makers\' and often rounded; Kunos\'s own cars\' claims are the real car\'s, so that row is the fairest measure of the conversion.',
    '',
    table(['Cars', 'Top speed ÷ claim', '0–100 time ÷ claim'], groups.filter(([, rs]) => rs.length).map(([g, rs]) => [g, cell(ratio(rs, 'topKmh', 'claimTopKmh')), cell(ratio(rs, 't100', 'claimT100'))])),
    '',
  );
  return out;
}

function trackSections(rows: Row[]): string[] {
  const out: string[] = ['## Circuits', '', ...summarySection(rows, 'circuit folders'), '', '### What stops a circuit', '', ...failureSection(rows), ''];
  // A circuit that converted with no starting grid starts its cars where the game guesses, which can be off the road
  const gridless = rows.filter((r) => r.outcome === 'pass').flatMap((r) => Object.entries(r.gridSlots ?? {}).filter(([, n]) => n < 1).map(([id, n]) => `\`${r.id}/${id}\`${n < 0 ? ' (unreadable)' : ''}`));
  if (rows.some((r) => r.gridSlots)) {
    out.push('### Starting grids', '', gridless.length ? `Circuits that converted with no starting grid (each one a bug to look at): ${gridless.join(', ')}.` : 'Every circuit that converted has a starting grid.', '');
  }
  const logs = rows.map((r) => ({ r, log: readTrackLog(r.log) })).filter((x): x is { r: Row; log: TrackLog } => !!x.log);
  if (!logs.length) return [...out, 'No import logs to read (a `full tracks` run keeps them).', ''];
  const layouts = logs.reduce((n, x) => n + x.log.layouts, 0);

  const guessed = tally(logs.flatMap((x) => x.log.guessed.map((g) => ({ ...x, g }))), (x) => x.g);
  out.push(
    '### Values the mods didn\'t say',
    '',
    `What the importer had to guess, by how many of the ${layouts} layouts it read: the first place a modder can help.`,
    '',
    table(['Value', 'Layouts', 'Where a mod sets it'], guessed.map(([g, xs]) => [g, `${xs.length} (${pct(xs.length, layouts)})`, GUESSED_SOURCE[g] ?? 'derived from its models when the AI lane can\'t give it'])),
    '',
  );

  const leftOut = tally(logs.flatMap((x) => x.log.leftOut.map((why) => ({ ...x, why }))), (x) => x.why);
  out.push(
    '### Models left out',
    '',
    table(['Why', 'Models', 'Circuits', 'Examples'], leftOut.map(([why, xs]) => {
      const mods = [...new Map(xs.map((x) => [x.r.id, x.r])).values()];
      return [why, xs.length, `${mods.length} (${pct(mods.length, logs.length)})`, examples(mods, 3)];
    })),
    '',
  );

  const warnings = tally(logs.flatMap((x) => [...new Set(x.log.warnings)].map((w) => ({ ...x, w }))), (x) => x.w.slice(0, 200));
  out.push('### Warnings', '', table(['Circuits', 'Warning (names and numbers taken out)', 'Examples'], warnings.slice(0, 25).map(([w, xs]) => [xs.length, w, examples(xs.map((x) => x.r), 3)])), '');

  const surfaces = tally(logs.flatMap((x) => x.log.surfaces), (s) => s);
  const secs = logs.map((x) => x.r.seconds);
  const mb = logs.map((x) => x.r.mb ?? NaN).filter(Number.isFinite);
  out.push(
    '### Surfaces, size and time',
    '',
    `Surfaces (surfaces.ini keys, by the kind they're driven as): ${surfaces.map(([s, n]) => `${s} ${n.length}`).join(', ')}.`,
    '',
    `Import time without the racing-line optimiser: median ${median(secs).toFixed(0)} s, 90% under ${quantile(secs, 0.9).toFixed(0)} s, longest ${Math.max(...secs).toFixed(0)} s. Package size: median ${median(mb).toFixed(0)} MB, 90% under ${quantile(mb, 0.9).toFixed(0)} MB.`,
    '',
    `Layouts a circuit: ${tally(logs, (x) => String(x.log.layouts)).sort((a, b) => Number(a[0]) - Number(b[0])).map(([n, xs]) => `${n}: ${xs.length}`).join(', ')}.`,
    '',
  );
  return out;
}

function changesSection(before: Map<string, Row>, after: Map<string, Row>): string[] {
  const flips: { key: string; b: Row; a: Row }[] = [];
  for (const [key, a] of after) {
    const b = before.get(key);
    if (b && b.outcome !== a.outcome) flips.push({ key, b, a });
  }
  const lost = flips.filter((f) => f.b.outcome === 'pass');
  const gained = flips.filter((f) => f.a.outcome === 'pass');
  const other = flips.filter((f) => !lost.includes(f) && !gained.includes(f));
  const missing = [...before.keys()].filter((k) => !after.has(k));
  const ids = (fs: typeof flips) => fs.map((f) => ({ ...f.a, id: f.key }));
  return [
    '## Since the run before',
    '',
    `${gained.length} now convert, ${lost.length} no longer do${other.length ? `, ${other.length} changed between refused and failed` : ''}${missing.length ? `, ${missing.length} not in this run` : ''}.`,
    '',
    ...(lost.length
      ? ['No longer convert (each one a regression to look at):', '', table(['Folder', 'Before', 'Now', 'Message'], lost.map((f) => [f.key, f.b.cls, `${f.a.outcome} (${f.a.cls})`, messageClass(f.a.signature ?? f.a.error ?? '').slice(0, 160)])), '']
      : []),
    ...(gained.length ? ['Now convert, by what stopped them before:', '', table(['Before', 'Count', 'Examples'], tally(gained, (f) => `${f.b.outcome} (${f.b.cls})`).map(([k, fs]) => [k, fs.length, examples(ids(fs), 5)])), ''] : []),
    ...(other.length ? [table(['Folder', 'Before', 'Now'], other.map((f) => [f.key, `${f.b.outcome} (${f.b.cls})`, `${f.a.outcome} (${f.a.cls})`])), ''] : []),
  ];
}

function main(argv: string[]): number {
  const inputs: string[] = [];
  let before: string[] = [];
  let outFile: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--before') before = (argv[++i] ?? '').split(',').filter(Boolean);
    else if (argv[i] === '--out') outFile = argv[++i];
    else if (argv[i] === '--help' || argv[i] === '-h') inputs.length = 0, i = argv.length;
    else inputs.push(argv[i]);
  }
  if (!inputs.length) {
    console.error('usage: npx tsx scripts/verify/ac-corpus-report.ts <rows.jsonl | folder> … [--before <rows.jsonl | folder>,…] [--out report.md]');
    return 1;
  }
  const rows = readRows(inputs);
  const all = [...rows.values()];
  const cars = all.filter((r) => r.kind.endsWith('car'));
  const tracks = all.filter((r) => r.kind.endsWith('track'));
  const md = [
    '# Converter coverage',
    '',
    `From ${rowFiles(inputs).length} survey files (\`scripts/verify/ac-corpus.ts\`), written by \`scripts/verify/ac-corpus-report.ts\`.`,
    '',
    ...(before.length ? changesSection(readRows(before), rows) : []),
    ...(cars.length ? carSections(cars) : []),
    ...(tracks.length ? trackSections(tracks) : []),
  ].join('\n');
  if (outFile) {
    writeFileSync(resolve(outFile), md + '\n');
    console.log(`done: wrote ${outFile} (${cars.length} cars, ${tracks.length} circuits)`);
  } else console.log(md);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
