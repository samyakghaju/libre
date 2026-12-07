/**
 * The menus before the circuit, and the circuit's warm-up waiting for the drive (main's menus-while-loading, with the
 * performance program's loading screen that goes on by itself):
 *  - LoadingScreen.tsx: ready, it goes on by itself (no key to press). Ready on the menus' early offer, it hands over to
 *    the title as soon as the car is in and the garage compiled, often before the circuit's files are (Firefox on Low:
 *    the garage compiles fastest there, so the menus win that race most often).
 *  - drive-session.ts checkAssets: the circuit's shader warm-up runs only behind the loading screen (phase "loading"),
 *    never under the menus. With the menus up first it waits: no "[gpu] assets in ... compiling", no "session ready",
 *    for as long as the player stays on the menus. That is the contract, not a stall: a check (or a harness) that waits
 *    for "session ready" before pressing Drive waits for ever when the menus came first.
 *  - The drive brings it back: every way out on track goes through whenCircuitReady (or an online start's own
 *    assetsReady check), which raises the loading screen and sets the phase to "loading"; the session's setPhase looks
 *    at the assets again there and starts the warm-up; the drive goes out once the circuit is ready.
 *  - A warm-up cut short (the phase left "loading") still settles: it stops drawing and lets the loading screen go.
 *
 *   node scripts/verify/run-verify.mjs menus-first-warmup
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(100)} ${detail}`);
  if (!ok) failures.push(name);
};
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
/** The text from `start` for `len` characters (empty when `start` is missing) */
const sliceFrom = (src: string, start: string, len: number) => {
  const at = src.indexOf(start);
  return at < 0 ? "" : src.slice(at, at + len);
};

// ---- drive-session.ts: the circuit's warm-up waits for the loading screen ----------------------------------------

{
  const ds = read("src/lib/drive-session.ts");
  const checkAssets = sliceFrom(ds, "const checkAssets = () => {", 1600);
  check("checkAssets exists", checkAssets.length > 0);
  check(
    "the menus' warm-up starts once the car alone is in, before the circuit's gate",
    /if \(!menuWarmupStarted && tasks\.filter\(\(t\) => t\.id === "car"\)\.every\(settledTask\)\) startMenuWarmup\(\);\s*if \(warmupStarted\) return;/.test(checkAssets)
  );
  check(
    "the circuit's warm-up starts only behind the loading screen (phase \"loading\"), once its files are in",
    /if \(!settled\) return;[\s\S]*?if \(appPhaseNow !== "loading"\) return;\s*warmupStarted = true;\s*setCircuitWarming\(true\);/.test(checkAssets)
  );
  check("...and logs \"assets in\" only once it has started", checkAssets.indexOf("warmupStarted = true;") >= 0 && checkAssets.indexOf("warmupStarted = true;") < checkAssets.indexOf("[gpu] assets in after"));
  check("back to the loading screen, the session looks at the assets again", /this\.setPhase = \(phase\) => \{\s*appPhaseNow = phase;[\s\S]{0,200}?if \(phase === "loading"\) recheckAssets\(\);/.test(ds));
  check("...with checkAssets itself, once the loading code exists", /recheckAssets = checkAssets;/.test(ds));
  check("a warm-up stops drawing once the phase leaves \"loading\"", /const stop = \(\) => disposed \|\| gpuLost \|\| warmupSettled \|\| appPhaseNow !== "loading";/.test(ds));
  check("...and settles whatever happened (the loading screen is let go)", /\.finally\(settleWarmup\);/.test(ds));
  const settle = sliceFrom(ds, "const settleWarmup = () => {", 400);
  check("settling clears the circuit's warming flag (the menus may be offered again)", /setMenuReady\(true\);\s*setCircuitWarming\(false\);/.test(settle));
}

// ---- LibreCorsaSimulator.tsx: a drive asked for first brings the loading screen back ------------------------------

{
  const sim = read("src/components/LibreCorsaSimulator.tsx");
  const when = sliceFrom(sim, "const whenCircuitReady = useCallback(", 500);
  check(
    "whenCircuitReady: not ready, the drive waits and the loading screen comes back with the phase \"loading\"",
    /if \(!session \|\| session\.getSnapshot\(\)\.assetsReady\) \{\s*run\(\);\s*return;\s*\}\s*pendingDriveRef\.current = run;\s*setDrivePending\(true\);\s*setLoadingVisible\(true\);\s*setPhase\("loading"\);/.test(when)
  );
  check("...and the drive goes out once the circuit is ready", /if \(!assetsReady \|\| !pendingDriveRef\.current\) return;[\s\S]{0,200}?run\(\);/.test(sim));
  check("the menus are offered early only while the circuit is not warming (once offered they stay)", /const offerMenu = menuReady && nothingWaiting && \(menuOffered \|\| !circuitWarming\);/.test(sim));
  check("the loading screen is ready on the circuit, or on the menus' early offer", /swapCover === null \? assetsReady \|\| offerMenu :/.test(sim));

  // Every way out on track waits for the circuit: whenCircuitReady, or an effect that runs only once it is ready
  const unguarded = (callee: string) => {
    const out: number[] = [];
    for (let at = sim.indexOf(`${callee}(`); at >= 0; at = sim.indexOf(`${callee}(`, at + 1)) {
      const before = sim.slice(Math.max(0, at - 700), at);
      if (/const \w*$/.test(sim.slice(Math.max(0, at - 12), at)) || /\b(const|function) $/.test(sim.slice(Math.max(0, at - 9), at))) continue;
      if (/\w$/.test(sim.slice(at - 1, at))) continue;
      if (/whenCircuitReady\(\(\) => $/.test(before)) continue;
      // An effect that returns until the circuit is ready (a renderer swap's resumed drive, an asked challenge)
      if (/if \([^\n]*!assetsReady\b[^\n]*\) return;/.test(before)) continue;
      out.push(sim.slice(0, at).split("\n").length);
    }
    return out;
  };
  const drives = unguarded("startDriving");
  check("every startDriving call waits for the circuit", drives.length === 0, drives.length ? `unguarded at lines ${drives.join(", ")}` : "");
  const challenges = unguarded("driveChallenge");
  check("every driveChallenge call waits for the circuit", challenges.length === 0, challenges.length ? `unguarded at lines ${challenges.join(", ")}` : "");
  const race = sliceFrom(sim, "const takeRaceStart = useCallback(", 600);
  check("an online start before the circuit is in brings the loading screen back too", /if \(!session\?\.getSnapshot\(\)\.assetsReady\) \{[\s\S]*?setLoadingVisible\(true\);\s*setPhase\("loading"\);/.test(race));

  const career = read("src/components/career/useCareerDrive.ts");
  const careerDrives = career.match(/\bdrive\(runId, "(race|test)"\)/g) ?? [];
  const careerGuarded = career.match(/d\.whenCircuitReady\(\(\) => drive\(runId, "(race|test)"\)\)/g) ?? [];
  check("career rounds and tests go out through whenCircuitReady", careerDrives.length > 0 && careerDrives.length === careerGuarded.length, `${careerGuarded.length}/${careerDrives.length}`);
}

// ---- LoadingScreen.tsx: ready, it goes on by itself ---------------------------------------------------------------

{
  const ls = read("src/components/menu/LoadingScreen.tsx");
  check("ready, the loading screen goes on by itself (a task after the commit that made it ready)", /if \(!ready\) return;\s*const id = window\.setTimeout\(start, 0\);/.test(ls));
}

if (failures.length) {
  console.log(`\n${failures.length} failed`);
  process.exit(1);
}
console.log("\nall passed");
