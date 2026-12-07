/**
 * The note after a drive (`src/lib/support-prompt.ts`): only after a real drive, only for makers who take donations,
 * once per circuit and once per car, at most once a week, never again for a maker the player donated to, and a drive
 * with nothing to say spends nothing. My own line: regulars only, under the modders', at most once a month, alone
 * when nothing else is left, never after its button. Storage is a Map, the clock a number.
 *
 *   npx tsx scripts/verify/verify-support-prompt.ts
 */
import {
  isRegular,
  markShown,
  markThanked,
  MIN_DRIVE_MS,
  OWN_KEY,
  OWN_MAKER,
  OWN_PROMPT_GAP_MS,
  promptFor,
  PROMPT_GAP_MS,
  readPromptState,
  recordDriveDay,
  REGULAR_DRIVE_DAYS,
  SUPPORT_PROMPT_KEY,
  writePromptState,
  type PromptItem,
  type PromptState,
} from "../../src/lib/support-prompt";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(70)} ${detail}`);
  if (!ok) failed++;
}

const map = new Map<string, string>();
const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
const paypal = { url: "https://paypal.me/x", via: "PayPal" };
const monaco: PromptItem = { key: "circuit:Circuit de Monaco", kind: "circuit", title: "Circuit de Monaco", maker: "Mitja Bonca", role: "Circuit", support: paypal };
const spielberg: PromptItem = { ...monaco, key: "circuit:Red Bull Ring", title: "Red Bull Ring" };
const r33: PromptItem = { key: "car:nissan-r33-jgtc", kind: "car", title: "Nissan Skyline GT-R R33 JGTC", maker: "gregsediting", role: "Model", support: { url: "https://patreon.com/x", via: "Patreon" } };
const DAY = 24 * 3600 * 1000;
const long = MIN_DRIVE_MS + 1000;

let state: PromptState = readPromptState(store);
check("Nothing stored: an empty state", state.lastShownAt === null && state.seen.length === 0 && state.thanked.length === 0);
check("A short drive gets no note", promptFor([monaco, r33], MIN_DRIVE_MS - 1, state, 0) === null);
check("No maker with a link: no note", promptFor([], long, state, 0) === null);
const first = promptFor([monaco, r33], long, state, 1000);
check("A real drive names the circuit and the car", first?.map((i) => i.key).join(",") === "circuit:Circuit de Monaco,car:nissan-r33-jgtc");
state = markShown(state, first!, 1000);
writePromptState(store, state);
state = readPromptState(store);
check("Shown is stored, with what it named", state.lastShownAt === 1000 && state.seen.length === 2, map.get(SUPPORT_PROMPT_KEY) ?? "");
check("Inside the week: no note, whatever is driven", promptFor([spielberg], long, state, 1000 + PROMPT_GAP_MS - 1) === null);
check("After the week: a new circuit is named", promptFor([spielberg], long, state, 1000 + PROMPT_GAP_MS)?.[0]?.key === "circuit:Red Bull Ring");
check("After the week: a seen circuit and car are not named again", promptFor([monaco, r33], long, state, 1000 + 30 * DAY) === null);
state = markThanked(state, "Mitja Bonca");
check("A maker donated to is never named again, any of their circuits", promptFor([spielberg], long, state, 1000 + 30 * DAY) === null);
check("Donating twice keeps one entry", markThanked(state, "Mitja Bonca").thanked.length === 1);
const before = state.lastShownAt;
check("A drive with nothing to say spends nothing", promptFor([monaco], long, state, 1000 + 30 * DAY) === null && state.lastShownAt === before);
map.set(SUPPORT_PROMPT_KEY, "{not json");
check("Broken storage reads as empty", readPromptState(store).seen.length === 0);
map.set(SUPPORT_PROMPT_KEY, JSON.stringify({ lastShownAt: "x", seen: [1, "car:a"], thanked: null }));
const odd = readPromptState(store);
check("Odd values are dropped, good ones kept", odd.lastShownAt === null && odd.seen.join() === "car:a" && odd.thanked.length === 0);

// My own line
const own: PromptItem = { key: OWN_KEY, kind: "game", title: OWN_MAKER, maker: OWN_MAKER, role: "Game", support: { url: "/support", via: OWN_MAKER } };
const T0 = Date.UTC(2026, 11, 1, 18);
let mine: PromptState = readPromptState({ getItem: () => null, setItem: () => undefined });
check("A new player is no regular", !isRegular(mine, false) && isRegular(mine, true));
mine = recordDriveDay(mine, MIN_DRIVE_MS - 1, T0);
check("A short drive counts no day", mine.driveDays.length === 0);
mine = recordDriveDay(recordDriveDay(mine, long, T0), long, T0 + 3600_000);
check("Two drives on one day count one day", mine.driveDays.length === 1);
for (let d = 1; d < REGULAR_DRIVE_DAYS; d++) mine = recordDriveDay(mine, long, T0 + d * DAY);
check(`Real drives on ${REGULAR_DRIVE_DAYS} days make a regular`, isRegular(mine, false), mine.driveDays.join(","));
for (let d = 0; d < 20; d++) mine = recordDriveDay(mine, long, T0 + (10 + d) * DAY);
check("Only the last ten drive days are kept", mine.driveDays.length === 10);
const withOwn = promptFor([monaco], long, mine, T0, own);
check("My line goes under the modders'", withOwn?.map((i) => i.key).join(",") === `circuit:Circuit de Monaco,${OWN_KEY}`);
mine = markShown(mine, withOwn!, T0);
check("Shown: my line's month starts, and it is not kept as seen", mine.ownShownAt === T0 && !mine.seen.includes(OWN_KEY) && mine.seen.includes("circuit:Circuit de Monaco"));
check("A week later, a new circuit comes without my line", promptFor([spielberg], long, mine, T0 + PROMPT_GAP_MS, own)?.map((i) => i.key).join(",") === "circuit:Red Bull Ring");
check("Nothing new inside the month: no note", promptFor([monaco], long, mine, T0 + PROMPT_GAP_MS, own) === null);
const alone = promptFor([monaco], long, mine, T0 + OWN_PROMPT_GAP_MS, own);
check("After a month, my line may come alone", alone?.length === 1 && alone[0].kind === "game");
check("My line keeps the weekly cap too", promptFor([], long, { ...mine, lastShownAt: T0 + OWN_PROMPT_GAP_MS - 1 }, T0 + OWN_PROMPT_GAP_MS, own) === null);
check("A short drive gets no line", promptFor([], MIN_DRIVE_MS - 1, mine, T0 + OWN_PROMPT_GAP_MS, own) === null);
check("Not a regular (no line passed): nothing", promptFor([monaco], long, mine, T0 + OWN_PROMPT_GAP_MS, null) === null);
mine = markThanked(mine, OWN_MAKER);
check("Its button pressed: my line never comes again", promptFor([], long, mine, T0 + 400 * DAY, own) === null);
const ownMap = new Map<string, string>();
const ownStore = { getItem: (k: string) => ownMap.get(k) ?? null, setItem: (k: string, v: string) => void ownMap.set(k, v) };
writePromptState(ownStore, mine);
const back = readPromptState(ownStore);
check("My line's month and the drive days are stored", back.ownShownAt === T0 && back.driveDays.join() === mine.driveDays.join());
ownMap.set(SUPPORT_PROMPT_KEY, JSON.stringify({ ownShownAt: "x", driveDays: ["2026-12-01", "bad", 3] }));
const oddOwn = readPromptState(ownStore);
check("Odd own-line values are dropped", oddOwn.ownShownAt === null && oddOwn.driveDays.join() === "2026-12-01");

console.log(failed ? `\n${failed} support note check(s) failed.` : "\nAll support note checks passed.");
process.exit(failed ? 1 : 0);
