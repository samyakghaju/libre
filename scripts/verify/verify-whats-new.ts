/**
 * What's new patch notes (`src/lib/home/whats-new.json`, `HomeHub.tsx`, the title menu's What's new panel):
 * validates ordering, entry schema, historical git alignment (when full history is checked out),
 * UI tab order, unread pulse wiring, and the read state the home page and the title menu share.
 *
 *   npx tsx scripts/verify/verify-whats-new.ts
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { whatsNewCommitsUrl, type WhatsNewDay } from "../../src/components/home/home-data";
import { WHATS_NEW_SEEN_KEY, whatsNewFingerprint } from "../../src/lib/whats-new-seen";

const ROOT = process.cwd();
const DATA_PATH = join(ROOT, "src/lib/home/whats-new.json");
const HOME_HUB_PATH = join(ROOT, "src/components/home/HomeHub.tsx");
const TITLE_MENU_PATH = join(ROOT, "src/components/menu/TitleMenu.tsx");

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(64)} ${detail}`);
  if (!ok) failed++;
}

function isValidCalendarDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const EMOJI_RE = /\p{Extended_Pictographic}/u;

const raw = readFileSync(DATA_PATH, "utf8");
const parsed: unknown = JSON.parse(raw);
// Covers every active day from project start (17 Oct 2026) through 14 Nov 2026
check("whats-new.json is an array with at least 20 days", Array.isArray(parsed) && parsed.length >= 20, `${Array.isArray(parsed) ? parsed.length : 0} days`);

const entries = (Array.isArray(parsed) ? parsed : []) as WhatsNewDay[];
const seenDates = new Set<string>();
let prevDate: string | null = null;

for (const entry of entries) {
  const label = entry?.date || "(missing date)";
  const dateOk = typeof entry?.date === "string" && isValidCalendarDate(entry.date) && !seenDates.has(entry.date);
  if (typeof entry?.date === "string") seenDates.add(entry.date);
  const orderOk = prevDate === null || (typeof entry?.date === "string" && entry.date < prevDate);
  if (typeof entry?.date === "string") prevDate = entry.date;

  const titleOk =
    typeof entry?.title === "string" &&
    entry.title.length > 0 &&
    entry.title.trim() === entry.title &&
    !entry.title.endsWith(".") &&
    !EMOJI_RE.test(entry.title);
  const itemsOk =
    Array.isArray(entry?.items) &&
    entry.items.length >= 1 &&
    entry.items.length <= 24 && // a release's notes, one entry per release since 4 Dec 2026
    entry.items.every((it) => typeof it === "string" && it.length > 0 && it.trim() === it && it.endsWith(".") && !EMOJI_RE.test(it));
  const commitsOk = Number.isInteger(entry?.commits) && entry.commits >= 1;
  const shaOk = typeof entry?.lastSha === "string" && /^[0-9a-f]{40}$/.test(entry.lastSha);

  check(`${label}: valid schema, descending date, clean prose`, dateOk && orderOk && titleOk && itemsOk && commitsOk && shaOk, `${entry?.commits ?? "?"} commits`);
}

// Shallow clones (e.g. CI default checkout) skip full git history verification safely
const hasFullHistory = spawnSync("git", ["cat-file", "-e", "b57d085^{commit}"], { cwd: ROOT, stdio: "ignore" }).status === 0;
if (hasFullHistory) {
  for (const entry of entries) {
    const exists = spawnSync("git", ["cat-file", "-e", `${entry.lastSha}^{commit}`], { cwd: ROOT, stdio: "ignore" }).status === 0;
    check(`${entry.date}: lastSha resolves in git`, exists, entry.lastSha.slice(0, 7));
  }

  const gitLog = spawnSync(
    "git",
    [
      "-c",
      "core.quotepath=false",
      "log",
      "--no-merges",
      "--date=format-local:%Y-%m-%d",
      "--format=%cd\x1f%H",
      "HEAD",
      "--",
      ".",
      ":(exclude)src/lib/home/whats-new.json",
    ],
    { cwd: ROOT, encoding: "utf8", env: { ...process.env, TZ: "Europe/Istanbul" }, maxBuffer: 8 * 1024 * 1024 }
  );
  check("git log in Europe/Istanbul succeeded", gitLog.status === 0);

  if (gitLog.status === 0) {
    const gitDays = new Map<string, { commits: number; lastSha: string }>();
    for (const line of gitLog.stdout.trim().split("\n")) {
      if (!line) continue;
      const [d, sha] = line.split("\x1f");
      const cur = gitDays.get(d);
      if (cur) cur.commits++;
      else gitDays.set(d, { commits: 1, lastSha: sha });
    }
    // From 15 Nov an entry covers the commits after the previous (older) entry's lastSha up to its own: one release
    for (const [i, entry] of entries.entries()) {
      const g = gitDays.get(entry.date);
      if (entry.date <= "2026-11-14") {
        check(
          `${entry.date}: historical count & lastSha match git`,
          !!g && g.commits === entry.commits && g.lastSha === entry.lastSha,
          g ? `${g.commits} commits, ${g.lastSha.slice(0, 7)}` : "missing"
        );
      } else {
        const older = entries[i + 1];
        const range = older ? `${older.lastSha}..${entry.lastSha}` : entry.lastSha;
        const inLine = !older || spawnSync("git", ["merge-base", "--is-ancestor", older.lastSha, entry.lastSha], { cwd: ROOT }).status === 0;
        const count = spawnSync("git", ["rev-list", "--count", "--no-merges", range, "--", ".", ":(exclude)src/lib/home/whats-new.json"], {
          cwd: ROOT,
          encoding: "utf8",
        });
        const since = Number(count.stdout.trim());
        check(
          `${entry.date}: commit count fits the commits since ${older?.date ?? "the start"}`,
          inLine && count.status === 0 && entry.commits <= since,
          inLine ? `${entry.commits}/${since} commits` : `${older?.lastSha.slice(0, 7)} is not behind ${entry.lastSha.slice(0, 7)}`
        );
      }
    }
  }
} else {
  console.log("SKIP  full git history checks (shallow checkout)");
}

const hub = readFileSync(HOME_HUB_PATH, "utf8");
const tabOrderMatch = /id:\s*"cars"[\s\S]*?id:\s*"whats-new"[\s\S]*?id:\s*"about"/.test(hub);
check("HomeHub places What's new between Cars and About", tabOrderMatch);
check("HomeHub uses cyan (lc-cyan, #00E5FF) for unread dot", (hub.includes("bg-lc-cyan") || hub.includes("#00E5FF")) && hub.includes("UNREAD_DOT"));
check("seen state is stored under librecorsa.whatsNewSeen", WHATS_NEW_SEEN_KEY === "librecorsa.whatsNewSeen");
check("HomeHub reads and writes the shared seen state", hub.includes('from "@/lib/whats-new-seen"') && !hub.includes("localStorage.setItem(WHATS_NEW"));

// The fingerprint: empty for no notes, the same for the same notes, new when a day is added or updated
const sample: WhatsNewDay[] = [{ date: "2026-11-26", title: "T", items: ["a"], commits: 2, lastSha: "a".repeat(40) }];
const print = whatsNewFingerprint(sample);
check("fingerprint is empty for no notes", whatsNewFingerprint([]) === "");
check("fingerprint is stable for the same notes", print === whatsNewFingerprint(structuredClone(sample)) && /^[0-9a-f]{8}$/.test(print));
check("fingerprint changes when a day is updated", print !== whatsNewFingerprint([{ ...sample[0], lastSha: "b".repeat(40) }]));
check("fingerprint changes when a day is added", print !== whatsNewFingerprint([{ ...sample[0], date: "2026-11-27" }, ...sample]));

// A day's commit link lists the same commits as its count: from the previous entry's last commit to its own
const linkDays: WhatsNewDay[] = [
  { date: "2026-12-04", title: "T", items: ["a"], commits: 1487, lastSha: "c".repeat(40) },
  { date: "2026-11-30", title: "T", items: ["a"], commits: 1, lastSha: "d".repeat(40) },
  { date: "2026-11-28", title: "T", items: ["a"], commits: 9, lastSha: "e".repeat(40) },
  { date: "2026-11-10", title: "T", items: ["a"], commits: 3, lastSha: "f".repeat(40) },
];
check("commit link compares the previous entry's last commit with its own", whatsNewCommitsUrl("R", linkDays, 0) === `R/compare/${"d".repeat(12)}...${"c".repeat(12)}`);
check("commit link for a single commit opens that commit", whatsNewCommitsUrl("R", linkDays, 1) === "R/commit/ddddddd");
check("commit link after a one-day entry still compares", whatsNewCommitsUrl("R", linkDays, 2) === `R/compare/${"f".repeat(12)}...${"e".repeat(12)}`);
check("commit link for the oldest entry is its own day", whatsNewCommitsUrl("R", linkDays, 3) === "R/commits/main/?since=2026-11-10&until=2026-11-10");

// The title menu's What's new panel: in both rails' link groups, the notes loaded after mount (not in /play's bundle)
const menu = readFileSync(TITLE_MENU_PATH, "utf8");
const railLists = menu.match(/byId\(\[[^\]]*"credits"[^\]]*\]\)/g) ?? [];
check("title menu lists What's new in both rails", railLists.length === 2 && railLists.every((l) => l.includes('"whatsNew"')));
check("title menu uses the shared notes and seen state", menu.includes("useWhatsNewNotes()") && menu.includes('panel === "whatsNew"'));
check("title menu does not bundle whats-new.json", !/^import[^;]*whats-new\.json/m.test(menu));

console.log(failed ? `\n${failed} What's new check(s) failed.` : "\nAll What's new checks passed.");
if (failed) process.exit(1);
