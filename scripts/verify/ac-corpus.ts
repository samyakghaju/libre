/**
 * A survey of an Assetto Corsa content folder through the mod importers: every car and circuit mod in it run through
 * the importers' checks, one JSON row each, then a summary of what passed, what was refused and why, and what failed
 * and where. Not a suite: it needs a player's own Assetto Corsa folder, and nothing of it goes in the repository.
 *
 *   npx tsx scripts/verify/ac-corpus.ts cars   <content/cars>   [--out rows.jsonl] [--only a,b] [--limit N] [--shard i/n] [--lap]
 *   npx tsx scripts/verify/ac-corpus.ts tracks <content/tracks> [--out rows.jsonl] [--only a,b] [--limit N] [--shard i/n]
 *   npx tsx scripts/verify/ac-corpus.ts full   <cars|tracks> <folder> [--out rows.jsonl] [--only a,b] [--limit N]
 *                                              [--shard i/n] [--timeout <minutes>] [--keep]
 *   npx tsx scripts/verify/ac-corpus.ts summary <rows.jsonl> [<rows.jsonl> …]
 *
 * - `cars`: in-process, quick (seconds a car): encrypted cars refused (Kunos's own noted: they convert for personal use), the car's data read, its base model
 *   chosen, its physics patch made and checked, and driven on the flat pad (with `--lap`, a lap of the RISE circuit
 *   too). Each row holds the values not carried, the drive's numbers and the car's own claims (ui_car.json's specs) to
 *   hold them against.
 * - `tracks`: the circuit's settings read from the mod (port_ac_track.py --entry-only), each layout of a mod with several.
 * - `full`: the whole import (`npm run mod -- import ac-car|ac-track`, circuits without the racing-line optimiser) into
 *   a temporary mods folder, deleted afterwards unless `--keep`; its log is kept beside the rows.
 *
 * The source folders are only read: every importer works in temporary folders and public/tracks/<working id>/.
 */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REPO = resolve(__dirname, '..', '..');

interface Row {
  kind: 'car' | 'track' | 'full-car' | 'full-track';
  id: string;
  layout?: string;
  /** pass: imported (or would be); refused: a refusal the importer is right to make (Kunos's, encrypted); fail: anything else */
  outcome: 'pass' | 'refused' | 'fail';
  /** A short class of the outcome: `ok`, `kunos`, `encrypted`, `no-data`, `no-kn5`, `exception`, … */
  cls: string;
  /** The first error line, its numbers and paths taken out, so that rows with one cause group together */
  signature?: string;
  error?: string;
  seconds: number;
  /** A full import's circuits: each one's starting-grid slots (-1: its track data couldn't be read) */
  gridSlots?: Record<string, number>;
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const VALUED = new Set(['--out', '--only', '--limit', '--shard', '--timeout']);
const positionals = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUED.has(argv[i - 1])));

function folders(root: string): string[] {
  let names = readdirSync(root)
    .filter((n) => !n.startsWith('.') && statSync(join(root, n)).isDirectory())
    .sort((a, b) => a.localeCompare(b));
  const only = opt('only');
  if (only) {
    const want = new Set(only.split(','));
    names = names.filter((n) => want.has(n));
  }
  const shard = opt('shard');
  if (shard) {
    const [i, n] = shard.split('/').map(Number);
    // Shards count from 0: a "2/1" would otherwise pick nothing and the run end with no rows to sum up
    if (!(Number.isInteger(i) && Number.isInteger(n) && i >= 0 && i < n)) {
      console.error(`--shard ${shard}: give i/n with i from 0 to n - 1`);
      process.exit(1);
    }
    names = names.filter((_, k) => k % n === i);
  }
  const limit = Number(opt('limit') ?? 0);
  return limit > 0 ? names.slice(0, limit) : names;
}

const outPath = resolve(opt('out') ?? join(tmpdir(), `ac-corpus-${positionals[0]}-${Date.now()}.jsonl`));
function emit(row: Row): void {
  appendFileSync(outPath, `${JSON.stringify(row)}\n`);
  const tail = row.outcome === 'pass' ? '' : ` ${row.cls}${row.signature ? `: ${row.signature}` : ''}`;
  console.log(`${row.outcome.toUpperCase().padEnd(7)} ${row.id}${row.layout ? ` [${row.layout}]` : ''} (${row.seconds.toFixed(1)} s)${tail}`);
}

/** An error message with its paths, numbers and quoted names taken out: rows with one cause share it */
export function signature(message: string): string {
  const first = message.split('\n').find((l) => l.trim()) ?? message;
  return first
    .replace(/[A-Za-z]:\\[^\s:'"]+|\/[^\s:'"]*\/[^\s:'"]+/g, '<path>')
    .replace(/"[^"]{1,80}"|(?<![A-Za-z])'[^']{1,80}'(?![A-Za-z])/g, '<name>')
    .replace(/-?\d+(\.\d+)?(e-?\d+)?/gi, '#')
    .slice(0, 200);
}

const num = (s: string | undefined): number | undefined => {
  const m = s ? /-?\d+(?:[.,]\d+)?/.exec(s.replace(/\s/g, '')) : null;
  return m ? Number(m[0].replace(',', '.')) : undefined;
};

/** ui_car.json's specs as numbers: what the car claims, to hold the drive against */
function claims(specs: Record<string, string | undefined>): Record<string, number> {
  const out: Record<string, number> = {};
  const power = specs.bhp;
  if (power) {
    const v = num(power);
    if (v !== undefined) out.claimKw = /kw/i.test(power) ? v : /ps|cv/i.test(power) ? v * 0.7355 : v * 0.7457;
  }
  const w = num(specs.weight);
  if (w !== undefined) out.claimKg = /lb/i.test(specs.weight ?? '') ? w * 0.4536 : w;
  const top = num(specs.topspeed);
  if (top !== undefined) out.claimTopKmh = /mph/i.test(specs.topspeed ?? '') ? top * 1.609 : top;
  const acc = specs.acceleration;
  if (acc) {
    // "3.4s 0-100", "0-100 3.4s", "0-60 mph in 3.1 s"
    const s = /(\d+(?:[.,]\d+)?)\s*s(?:ec)?\b/i.exec(acc) ?? /(\d+(?:[.,]\d+)?)/.exec(acc.replace(/0\s*-\s*(100|60|62)/, ''));
    if (s) out.claimT100 = Number(s[1].replace(',', '.')) * (/0\s*-\s*60\b/.test(acc) ? 1.07 : 1);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Cars: the importer's checks, its physics patch and its drive, in process
// ---------------------------------------------------------------------------------------------------------------------

async function surveyCars(root: string): Promise<void> {
  const { findKn5, kn5IsPlain, kunosContent, readUiCar } = await import('../cars/ac-car-info');
  const { acCarFacts, chooseBaseModel, drivablePhysics } = await import('../cars/ac-physics-patch');
  const { ModData } = await import('../lib/mod-data');
  const lap = flag('lap');
  for (const id of folders(root)) {
    const dir = join(root, id);
    const t0 = performance.now();
    const secs = () => (performance.now() - t0) / 1000;
    const row: Row = { kind: 'car', id, outcome: 'fail', cls: 'exception', seconds: 0 };
    try {
      const ui = readUiCar(dir);
      Object.assign(row, { name: ui.name, uiClass: ui.class, tags: ui.tags, year: ui.year, author: ui.author, ...claims(ui.specs) });
      const mod = new ModData(dir);
      const lodFiles = mod.sections('lods.ini').map((s) => mod.text('lods.ini', s, 'FILE') ?? '').filter(Boolean);
      // Kunos's own cars convert too (for personal use): noted, not refused
      const kunos = kunosContent(dir, ui, lodFiles);
      if (kunos) row.kunos = kunos;
      if (!mod.present && mod.locked) {
        // Locked by its author: imported all the same, driving as the base its ui_car.json matches it to
        const { uiCarFacts } = await import('../cars/ac-physics-patch');
        emit({ ...row, outcome: 'pass', cls: 'locked-base', base: chooseBaseModel(uiCarFacts(ui)).base, error: mod.missing ?? undefined, seconds: secs() });
        continue;
      }
      if (!mod.present) {
        emit({ ...row, cls: 'no-data', error: mod.missing ?? 'no car data (data/ or data.acd with car.ini)', seconds: secs() });
        continue;
      }
      const kn5 = findKn5(dir, mod.text('lods.ini', 'LOD_0', 'FILE'));
      row.kn5 = kn5;
      if (!kn5) {
        emit({ ...row, cls: 'no-kn5', error: 'no .kn5 model in the folder', seconds: secs() });
        continue;
      }
      row.kn5Mb = Math.round(statSync(join(dir, kn5)).size / 1e5) / 10;
      if (!kn5IsPlain(join(dir, kn5))) {
        emit({ ...row, outcome: 'refused', cls: 'encrypted', error: `${kn5} is encrypted`, seconds: secs() });
        continue;
      }
      const facts = acCarFacts(mod, ui);
      Object.assign(row, { traction: facts.traction, massKg: facts.massKg, peakKw: facts.peakKw, turbo: facts.turbo, clA: facts.clA, chosen: chooseBaseModel(facts) });
      // As the importer does: the chosen base, else another that drives the same wheels
      const { patch: physics, drive, tried } = await drivablePhysics(dir, { ui, lap });
      Object.assign(row, {
        base: physics.base,
        why: physics.why,
        mappedCount: physics.mapped.length,
        unmapped: physics.unmapped.map((u) => ({ from: u.from, why: u.why })),
        fallbackTried: tried.length ? tried : undefined,
      });
      Object.assign(row, {
        t100: drive.t100,
        t100Cold: drive.t100Cold,
        t100Warm: drive.t100Warm,
        topKmh: drive.topKmh,
        brakeG: drive.brakeG,
        brakeFromKmh: drive.brakeFromKmh,
        straightSlipDeg: drive.straightSlipDeg,
        lap: drive.lap,
        driveProblems: drive.problems,
      });
      if (!drive.ok) {
        emit({ ...row, cls: 'drive', signature: signature(drive.problems[0] ?? 'drive check failed'), error: drive.problems.join('; '), seconds: secs() });
        continue;
      }
      emit({ ...row, outcome: 'pass', cls: 'ok', seconds: secs() });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      emit({ ...row, cls: 'exception', signature: signature(message), error: message.slice(0, 2000), stack: err instanceof Error ? err.stack?.split('\n').slice(0, 6).join('\n') : undefined, seconds: secs() });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Tracks: the settings read from the mod, each layout
// ---------------------------------------------------------------------------------------------------------------------

function runEntry(dir: string, layout?: string): { status: number | null; out: string; entry?: Record<string, unknown> } {
  const tmp = mkdtempSync(join(tmpdir(), 'ac-corpus-entry-'));
  try {
    const file = join(tmp, 'entry.json');
    const r = spawnSync(
      'uv',
      ['run', '--python', '3.14', '--no-project', '--with-requirements', 'scripts/tracks/requirements.txt', 'python', '-P', 'scripts/tracks/port_ac_track.py', 'modimport_entry', '--src', dir, ...(layout ? ['--layout', layout] : []), '--entry-only', file],
      { cwd: REPO, encoding: 'utf8', env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' }, timeout: 5 * 60_000 },
    );
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    return { status: r.status, out, entry: existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : undefined };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The lines a failed Python run ends on: its exception, else its last line */
function pythonError(out: string): string {
  const lines = out.split(/\r?\n/).filter((l) => l.trim());
  const exc = [...lines].reverse().find((l) => /^\w*(Error|Exception|Exit)\b|^\w+Error:/.test(l.trim()));
  return (exc ?? lines.at(-1) ?? 'no output').trim();
}

async function surveyTracks(root: string): Promise<void> {
  for (const id of folders(root)) {
    const dir = join(root, id);
    const t0 = performance.now();
    const secs = () => (performance.now() - t0) / 1000;
    const first = runEntry(dir);
    const layouts = [...first.out.matchAll(/^\s{2}(\S+)\s{2,}(.+)$/gm)].map((m) => m[1]);
    const several = /has \d+ layouts: pick one/.test(first.out);
    const runs = several && layouts.length ? layouts.map((l) => ({ layout: l, r: runEntry(dir, l) })) : [{ layout: undefined, r: first }];
    for (const { layout, r } of runs) {
      const base: Row = { kind: 'track', id, layout, outcome: 'fail', cls: 'exception', seconds: secs() / runs.length, layouts: several ? layouts : undefined };
      if (r.status === 0 && r.entry) {
        const e = r.entry;
        const auto = (e._auto ?? {}) as Record<string, unknown>;
        emit({ ...base, outcome: 'pass', cls: 'ok', name: e.name, kn5Files: e.kn5_files, guessed: auto.guessed ?? undefined, credit: e.credit, entryKeys: Object.keys(e), kunos: (auto.kunos as string | null) ?? undefined });
        continue;
      }
      const err = pythonError(r.out);
      // Kunos's own circuits convert now (for personal use): a Kunos refusal is a failure
      const encrypted = /encrypt/i.test(err);
      emit({ ...base, outcome: encrypted ? 'refused' : 'fail', cls: encrypted ? 'encrypted' : /Kunos/i.test(err) ? 'kunos-refused' : 'entry', signature: signature(err), error: r.out.slice(-3000) });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Full imports, through the mod tool as the launcher runs it
// ---------------------------------------------------------------------------------------------------------------------

function runImport(args: string[], logFile: string, minutes: number): Promise<{ code: number | null; timedOut: boolean; log: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, ['--disable-warning=THREE_CJS_DEPRECATED', '--import', 'tsx', 'scripts/mods/mod-tool.ts', 'import', ...args], {
      cwd: REPO,
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
    });
    let log = '';
    child.stdout.on('data', (d: Buffer) => (log += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (log += d.toString('utf8')));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, minutes * 60_000);
    child.on('close', (code) => {
      clearTimeout(timer);
      writeFileSync(logFile, log);
      done({ code, timedOut, log });
    });
  });
}

/** What a failed import's log says went wrong: the mod tool's last line, else Python's exception */
function importError(log: string): { cls: string; refused: boolean; message: string } {
  const lines = log.split(/\r?\n/).filter((l) => l.trim());
  const last = lines.at(-1) ?? '';
  const exc = pythonError(log);
  const message = /failed \(exit/.test(last) && exc !== last ? `${exc} ← ${last.replace(/:.*$/, '')}` : last;
  // Kunos's own cars and circuits convert now (for personal use): a Kunos refusal is a failure
  if (/^refused: .*Kunos|Kunos's own/i.test(message)) return { cls: 'kunos-refused', refused: false, message };
  if (/encrypted/i.test(message)) return { cls: 'encrypted', refused: true, message };
  if (/layouts: pick one/.test(log)) return { cls: 'needs-layout', refused: false, message: 'several layouts and no --layout' };
  if (/don't drive sanely/.test(message)) return { cls: 'drive', refused: false, message };
  if (/port_ac_car\.py failed/.test(log)) return { cls: 'body', refused: false, message };
  if (/port_ac_track\.py failed/.test(log)) return { cls: 'circuit', refused: false, message };
  if (/fails the game's checks/.test(message)) return { cls: 'package-check', refused: false, message };
  return { cls: 'exception', refused: false, message };
}

async function surveyFull(kind: 'cars' | 'tracks', root: string): Promise<void> {
  const minutes = Number(opt('timeout') ?? (kind === 'cars' ? 20 : 45));
  const logs = `${outPath.replace(/\.jsonl$/, '')}-logs`;
  mkdirSync(logs, { recursive: true });
  const builtDir = join(REPO, 'public', 'tracks');
  for (const id of folders(root)) {
    const dir = join(root, id);
    const mods = mkdtempSync(join(tmpdir(), 'ac-corpus-mods-'));
    const t0 = performance.now();
    const logFile = join(logs, `${id}.log`);
    const args = kind === 'cars' ? ['ac-car', dir, '--out', mods] : ['ac-track', dir, '--out', mods, '--no-line-opt'];
    const r = await runImport(args, logFile, minutes);
    const seconds = (performance.now() - t0) / 1000;
    const row: Row = { kind: kind === 'cars' ? 'full-car' : 'full-track', id, outcome: 'fail', cls: 'exception', seconds, log: logFile };
    // What the package came to: its size and its parts
    const pkg = existsSync(mods) ? readdirSync(mods).find((n) => existsSync(join(mods, n, 'mod.json'))) : undefined;
    if (pkg) {
      const manifest = JSON.parse(readFileSync(join(mods, pkg, 'mod.json'), 'utf8')) as Record<string, unknown[]>;
      Object.assign(row, { package: pkg, cars: manifest.cars?.length ?? 0, tracks: manifest.tracks?.length ?? 0, liveries: ((manifest.cars ?? []) as { skins?: unknown[] }[]).reduce((n, c) => n + (c.skins?.length ?? 0), 0) + (manifest.skins?.length ?? 0), mb: Math.round(dirBytes(join(mods, pkg)) / 1e5) / 10 });
      // Each circuit's starting grid: none means the cars start where the converter guesses, which can be off the road
      // (a hill climb whose lane began at its start line was put under it), and nothing else in a survey shows that
      const grids: Record<string, number> = {};
      for (const t of (manifest.tracks ?? []) as { id: string; data: string }[]) {
        try {
          grids[t.id] = ((JSON.parse(readFileSync(join(mods, pkg, t.data), 'utf8')) as { spawnGrid?: unknown[] }).spawnGrid ?? []).length;
        } catch {
          grids[t.id] = -1;
        }
      }
      if (Object.keys(grids).length) row.gridSlots = grids;
    }
    if (r.timedOut) emit({ ...row, cls: 'timeout', signature: `no result in ${minutes} min` });
    else if (r.code === 0 && pkg) emit({ ...row, outcome: 'pass', cls: 'ok', sound: /its own sound/.test(r.log) ? 'own' : 'base', warnings: r.log.split(/\r?\n/).filter((l) => /warn|couldn't|left out|not found|missing/i.test(l)).slice(0, 20) });
    else {
      const e = importError(r.log);
      emit({ ...row, outcome: e.refused ? 'refused' : 'fail', cls: e.cls, signature: signature(e.message), error: e.message.slice(0, 2000) });
    }
    if (!flag('keep')) rmSync(mods, { recursive: true, force: true });
    // The circuits this import built in public/tracks/ (a failed build's left there): taken out. Only those its own log
    // names, where it wrote them or in the converter's command line: a car import builds none, and imports running
    // beside this one keep theirs (taking out every one that appeared meanwhile deleted other shards' builds halfway)
    if (!flag('keep') && kind === 'tracks') {
      const named = [...r.log.matchAll(/public[\\/]tracks[\\/](modimport_\w+)|port_ac_track\.py ((?:modimport_\w+,?)+)/g)];
      for (const n of new Set(named.flatMap((m) => (m[1] ?? m[2]).split(',')).filter(Boolean))) rmSync(join(builtDir, n), { recursive: true, force: true });
    }
  }
}

function dirBytes(dir: string): number {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? dirBytes(join(dir, e.name)) : statSync(join(dir, e.name)).size;
  return n;
}

// ---------------------------------------------------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------------------------------------------------

/** A value-not-carried line made general: its numbers, section indices and the value in brackets taken out */
const unmappedKey = (from: string, why: string) =>
  `${from.replace(/\(.*?\)/g, '').replace(/_\d+\b/g, '_n').replace(/\s+/g, ' ').trim()} — ${why.replace(/\d+(\.\d+)?(e-?\d+)?/g, '#').replace(/PhysicsTyreCompound_\w+/g, '<compound>').slice(0, 140)}`;

function summary(files: string[]): void {
  const rows = files.flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Row),
  );
  const count = <T>(xs: T[], key: (x: T) => string | undefined) => {
    const m = new Map<string, number>();
    for (const x of xs) {
      const k = key(x);
      if (k !== undefined) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  for (const kind of ['car', 'track', 'full-car', 'full-track'] as const) {
    const rs = rows.filter((r) => r.kind === kind);
    if (!rs.length) continue;
    const by = count(rs, (r) => r.outcome);
    console.log(`\n=== ${kind}: ${rs.length} rows · ${by.map(([k, n]) => `${k} ${n}`).join(' · ')}`);
    const mods = rs.filter((r) => r.outcome !== 'refused');
    if (mods.length) console.log(`  pass rate over the mods (encrypted content left out; Kunos's own included): ${((100 * mods.filter((r) => r.outcome === 'pass').length) / mods.length).toFixed(1)} % of ${mods.length}`);
    console.log('  classes:', count(rs, (r) => `${r.outcome}/${r.cls}`).map(([k, n]) => `${k} ${n}`).join(' · '));
    const fails = rs.filter((r) => r.outcome === 'fail');
    if (fails.length) {
      console.log('  failures by cause:');
      for (const [sig, n] of count(fails, (r) => `${r.cls}: ${r.signature ?? ''}`).slice(0, 25)) {
        const eg = fails.filter((r) => `${r.cls}: ${r.signature ?? ''}` === sig).slice(0, 3).map((r) => r.id + (r.layout ? `[${r.layout}]` : ''));
        console.log(`    ${String(n).padStart(4)}  ${sig}   e.g. ${eg.join(', ')}`);
      }
    }
    if (kind === 'car') {
      const ok = rs.filter((r) => r.base);
      console.log('  base models:', count(ok, (r) => r.base as string).map(([k, n]) => `${k} ${n}`).join(' · '));
      const um = ok.flatMap((r) => ((r.unmapped as { from: string; why: string }[]) ?? []).map((u) => ({ id: r.id, k: unmappedKey(u.from, u.why) })));
      const perCar = count(
        [...new Map(um.map((u) => [`${u.id}|${u.k}`, u])).values()],
        (u) => u.k,
      );
      console.log(`  values not carried, by how many cars (${ok.length} cars with physics):`);
      for (const [k, n] of perCar.slice(0, 40)) console.log(`    ${String(n).padStart(4)}  ${k}`);
      // The drive against the car's own claims
      const pairs = (a: string, b: string) => ok.filter((r) => typeof r[a] === 'number' && typeof r[b] === 'number' && Number.isFinite(r[a] as number) && (r[b] as number) > 0);
      const ratio = (a: string, b: string) => {
        const p = pairs(a, b).map((r) => (r[a] as number) / (r[b] as number)).sort((x, y) => x - y);
        if (!p.length) return 'none';
        const q = (f: number) => p[Math.min(p.length - 1, Math.floor(f * p.length))].toFixed(2);
        return `n ${p.length}, ratio p10 ${q(0.1)} · median ${q(0.5)} · p90 ${q(0.9)}`;
      };
      console.log(`  drive ÷ claim: top speed ${ratio('topKmh', 'claimTopKmh')}`);
      console.log(`                 0–100      ${ratio('t100', 'claimT100')}`);
      console.log(`                 mass       ${ratio('massKg', 'claimKg')}`);
      console.log(`                 power      ${ratio('peakKw', 'claimKw')}`);
      const t100s = count(ok.filter((r) => Number.isFinite(r.t100 as number)), (r) => (r.t100 as number).toFixed(2)).slice(0, 5);
      console.log(`  most common 0–100 times: ${t100s.map(([k, n]) => `${k} s ×${n}`).join(', ')}`);
    }
    const secs = rs.map((r) => r.seconds).sort((a, b) => a - b);
    console.log(`  seconds: median ${secs[Math.floor(secs.length / 2)].toFixed(1)}, max ${secs.at(-1)!.toFixed(1)}, total ${(secs.reduce((a, b) => a + b, 0) / 60).toFixed(1)} min`);
  }
}

// ---------------------------------------------------------------------------------------------------------------------

async function main(): Promise<void> {
  const [mode, a, b] = positionals;
  if (mode === 'summary') return summary(positionals.slice(1).map((f) => resolve(f)));
  if (mode === 'cars' && a) await surveyCars(resolve(a));
  else if (mode === 'tracks' && a) await surveyTracks(resolve(a));
  else if (mode === 'full' && (a === 'cars' || a === 'tracks') && b) await surveyFull(a, resolve(b));
  else {
    console.log(readFileSync(__filename, 'utf8').split('*/')[0]);
    process.exit(1);
  }
  console.log(`\nrows: ${outPath}`);
  if (existsSync(outPath)) summary([outPath]);
  else console.log('no folder matched: no rows');
}

void main().catch((err) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : err);
  process.exit(1);
});
