/**
 * Made-up driver names another player holds (src/lib/net/made-up-name.ts, player-settings.ts):
 *   - the names the game makes up have three digits and fit the 16-character limit; `isMadeUpDriverName` knows them
 *     (and the two-digit ones made before), never a name the player typed
 *   - a made-up name the board says is taken is swapped for another made-up one, claimed on the board: tried again
 *     while the new ones are taken too, given up when the board says no otherwise; a typed name is never touched,
 *     and a code the player set stays
 *   - on the board (board.ts renameDriver on Node's SQLite): a driver claims a new name from no name, the other
 *     driver keeps the taken one and its laps
 *
 *   npx tsx scripts/verify/verify-made-up-name.ts
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renameDriver, sha256Hex, type BoardDeps } from "../../cloudflare/api/board";
import { nameProblem } from "../../src/lib/net/name-filter";
import { NEW_NAME_TRIES, takeNewMadeUpName } from "../../src/lib/net/made-up-name";
import { isMadeUpDriverName, madeUpNameCode, randomDriverProfile, sanitizeDriverName } from "../../src/lib/settings/player-settings";
import { fakeD1, fakeR2 } from "../lib/fake-cloudflare";

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(76)} ${detail}`);
  if (!ok) failures.push(name);
};

async function main(): Promise<void> {
  // 1. The names the game makes up ---------------------------------------------------------------------------------------
  {
    const low = randomDriverProfile(() => 0).name;
    const high = randomDriverProfile(() => 0.99999).name;
    check("Made-up names run from 100 to 999", low.endsWith(" 100") && high.endsWith(" 999"), `${low} / ${high}`);
    // Every pair of words with the longest number fits the limit, and passes the name filter
    let longest = 0;
    let unfit = 0;
    let refused = 0;
    for (let a = 0; a < 16; a++)
      for (let b = 0; b < 16; b++) {
        const picks = [b / 16 + 0.01, a / 16 + 0.01, 0.99999];
        const name = randomDriverProfile(() => picks.shift() ?? 0).name;
        longest = Math.max(longest, name.length);
        if (sanitizeDriverName(name) !== name) unfit++;
        if (nameProblem(name) !== null) refused++;
      }
    check("Every made-up name fits 16 characters and passes the name filter", longest <= 16 && unfit === 0 && refused === 0, `longest ${longest}`);
    const made = Array.from({ length: 3000 }, () => randomDriverProfile().name);
    check("isMadeUpDriverName knows every name the game makes up", made.every(isMadeUpDriverName), made.find((n) => !isMadeUpDriverName(n)) ?? "");
    const yes = ["Lucky Wasp 40", "Apex Falcon 10", "Swift Hornet 412", "Flat Wasp 999"];
    const no = ["lucky wasp 40", "Lucky Wasp 4", "Lucky Wasp 1000", "Lucky Wasp 040", "Lucky Dragon 40", "Lucky  Wasp 40", "Lucky Wasp 40 ", "KhazP", "Driver", "Lucky Wasp"];
    check("...and the two-digit ones made before", yes.every(isMadeUpDriverName), yes.filter((n) => !isMadeUpDriverName(n)).join());
    check("...but never a name typed some other way", no.every((n) => !isMadeUpDriverName(n)), no.filter(isMadeUpDriverName).join());
    check("madeUpNameCode: the animal's letters, null for a typed name", madeUpNameCode("Lucky Wasp 40") === "WAS" && madeUpNameCode("KhazP") === null);
  }

  // 2. takeNewMadeUpName --------------------------------------------------------------------------------------------------
  {
    const names = (list: string[]) => () => {
      const name = list.shift() ?? "Late Orca 555";
      return { name, code: madeUpNameCode(name) ?? "XXX" };
    };
    const calls: [string, string, string][] = [];
    const answers = (list: { ok: boolean; taken?: boolean }[]) => async (from: string, to: string, code: string) => {
      calls.push([from, to, code]);
      return list.shift() ?? { ok: true };
    };

    calls.length = 0;
    const typed = await takeNewMadeUpName({ name: "KhazP", code: "KHZ" }, { rename: answers([]), random: names(["Swift Hornet 412"]) });
    check("A typed name is never changed, nor sent", typed === null && calls.length === 0);

    calls.length = 0;
    const first = await takeNewMadeUpName({ name: "Lucky Wasp 40", code: "WAS" }, { rename: answers([{ ok: true }]), random: names(["Swift Hornet 412"]) });
    check("A taken made-up name gets a new one, claimed from no name", first?.name === "Swift Hornet 412" && calls.length === 1 && calls[0][0] === "" && calls[0][1] === "Swift Hornet 412", JSON.stringify(calls));
    check("...with the new name's code", first?.code === "HOR", first?.code ?? "");

    calls.length = 0;
    const ownCode = await takeNewMadeUpName({ name: "Lucky Wasp 40", code: "KHZ" }, { rename: answers([{ ok: true }]), random: names(["Swift Hornet 412"]) });
    check("A code the player set stays", ownCode?.code === "KHZ" && calls[0][2] === "KHZ", ownCode?.code ?? "");

    calls.length = 0;
    const third = await takeNewMadeUpName(
      { name: "Lucky Wasp 40", code: "WAS" },
      { rename: answers([{ ok: false, taken: true }, { ok: false, taken: true }, { ok: true }]), random: names(["Apex Comet 101", "Bold Lynx 202", "Neon Orca 303"]) },
    );
    check("New names taken too are passed over until one is free", third?.name === "Neon Orca 303" && calls.length === 3, `${calls.length} tries`);

    calls.length = 0;
    const allTaken = await takeNewMadeUpName({ name: "Lucky Wasp 40", code: "WAS" }, { rename: answers(Array(10).fill({ ok: false, taken: true })), random: () => randomDriverProfile() });
    check(`At most ${NEW_NAME_TRIES} names are tried, then the player picks one`, allTaken === null && calls.length === NEW_NAME_TRIES, `${calls.length} tries`);

    calls.length = 0;
    const refused = await takeNewMadeUpName({ name: "Lucky Wasp 40", code: "WAS" }, { rename: answers([{ ok: false }]), random: names(["Swift Hornet 412"]) });
    check("A board saying no for another reason (out of reach, too many) is not asked again", refused === null && calls.length === 1);

    const thrown = await takeNewMadeUpName(
      { name: "Lucky Wasp 40", code: "WAS" },
      { rename: async () => Promise.reject(new Error("offline")), random: names(["Swift Hornet 412"]) },
    );
    check("A rename that fails outright leaves the name as it is", thrown === null);

    calls.length = 0;
    const same = await takeNewMadeUpName({ name: "Lucky Wasp 40", code: "WAS" }, { rename: answers([{ ok: true }]), random: names(["Lucky Wasp 40", "Iron Puma 777"]) });
    check("The taken name itself is never tried again", same?.name === "Iron Puma 777" && calls.length === 1 && calls[0][1] === "Iron Puma 777");
  }

  // 3. On the board ---------------------------------------------------------------------------------------------------------
  {
    const dir = join(__dirname, "..", "..", "cloudflare", "migrations");
    const schema = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    const db = fakeD1(schema);
    const now = Date.UTC(2026, 10, 30, 18);
    const deps: BoardDeps = { db, ghosts: fakeR2(), eventRule: () => null, now: () => now };
    const keyA = "a".repeat(40);
    const keyB = "b".repeat(40);
    const hashA = await sha256Hex(keyA);
    const rename = (body: unknown) =>
      renameDriver(deps, new Request("https://librecorsa.org/api/drivers/rename", { method: "POST", headers: { "CF-Connecting-IP": "203.0.113.7" }, body: JSON.stringify(body) }));
    // Driver A was given "Lucky Wasp 40" first, and has a lap under it
    const claimedA = await rename({ from: "", to: "Lucky Wasp 40", code: "WAS", driverKey: keyA });
    check("Driver A holds the made-up name first", claimedA.status === 200, JSON.stringify(claimedA.body));
    await db
      .prepare("INSERT INTO laps (id, track_id, vehicle, physics, event, assists, realism, surface, compound, name_key, driver_name, driver_code, lap_time_ms, s1_ms, s2_ms, s3_ms, recorded_at, created_at) VALUES ('00000000-0000-4000-8000-000000000001', 'barbagallo', 'lc26', 538, '', 'pro', 'full', 'dry', 'soft', 'lucky wasp 40', 'Lucky Wasp 40', 'WAS', 47000, 15000, 16000, 16000, ?, ?)")
      .bind(now, now)
      .run();

    // Driver B was given "Lucky Wasp 40" too: the game claims a new made-up name for B from no name
    const took = await rename({ from: "", to: "Swift Hornet 412", code: "HOR", driverKey: keyB });
    const owners = (await db.prepare("SELECT name_key, key_hash FROM drivers ORDER BY name_key").all<{ name_key: string; key_hash: string }>()).results;
    const hashB = await sha256Hex(keyB);
    check("The board gives driver B the new name", took.status === 200 && owners.find((o) => o.name_key === "swift hornet 412")?.key_hash === hashB, JSON.stringify(took.body));
    const lapsA = (await db.prepare("SELECT name_key FROM laps").all<{ name_key: string }>()).results;
    check("Driver A keeps the taken name and its lap", owners.find((o) => o.name_key === "lucky wasp 40")?.key_hash === hashA && lapsA.length === 1 && lapsA[0].name_key === "lucky wasp 40");

    // A new made-up name someone already holds is refused as taken, so the game tries another
    const clash = await rename({ from: "", to: "Lucky Wasp 40", code: "WAS", driverKey: "c".repeat(40) });
    check("A new name another driver holds comes back taken", clash.status === 409 && (clash.body as { taken?: boolean }).taken === true, JSON.stringify(clash.body));
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log("\nAll made-up name checks passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
