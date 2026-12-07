/**
 * Imported first by a suite or tool that drives on RISE Motordrome: the default circuit, whose short lap
 * src/lib/track-data.ts reads from public/ when a script starts, and whose Grand Prix lap and model some suites read
 * too. The circuit is hosted on librecorsa.org, so a clone doesn't have it until `npm run fetch-dev-content`: without it
 * the script ends here, as passed, with a note, before anything reads the circuit (imports run in order, so this one
 * has to be the first).
 */
import { existsSync } from "node:fs";
import { DEFAULT_TRACK_FILE } from "../../src/lib/track-data";

const RISE_FILES = [DEFAULT_TRACK_FILE, "public/tracks/rwanda_official/track_data.json", "public/tracks/rwanda_official/rwanda_official.glb"];

const missing = RISE_FILES.filter((f) => !existsSync(f));
if (missing.length) {
  console.log(
    `SKIP: this suite drives on RISE Motordrome, hosted on librecorsa.org and not in this copy (${missing.join(", ")}): ` +
      "npm run fetch-dev-content fetches it"
  );
  process.exit(0);
}
