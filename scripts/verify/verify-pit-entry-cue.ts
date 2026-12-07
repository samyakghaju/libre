/**
 * The pit-entry cue on the HUD (playtest 4 Dec 2026: the pit entry was hard to find). After Box is called, on the way
 * in, the pit pill says which side the lane leaves the road and how far ahead (`PitTelemetry.entryM` / `entrySide`);
 * without a Box call there is no cue at all (owner decision D7). On every circuit with a pit lane:
 *   - the entry side is where a car running wide at the entry joins the lane, and where the lane's first 60 m lie off
 *     the road (most of their points past its edge on that side);
 *   - with Box called, a car driven down the lap's centreline into the entry has the cue for the last 600 m, its
 *     distance counting down to the leave point (0 there and past it), the side the lane's;
 *   - without Box, the same drive never gets the cue.
 * Circuits are read from public/tracks/<id>/track_data.json; a clone has only the RISE layouts.
 *
 *   npx tsx scripts/verify/verify-pit-entry-cue.ts [id ...] [--dir <folder of <id>/track_data.json>]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from "../../src/lib/track-data";
import { PitLaneTracker } from "../../src/lib/sim/pit/pit-lane";
import { PitStopManager } from "../../src/lib/sim/pit/pit-stop";

const args = process.argv.slice(2);
const dirAt = args.indexOf("--dir");
const dir = dirAt >= 0 ? args[dirAt + 1] : "public/tracks";
const only = args.filter((a, i) => !a.startsWith("--") && !(dirAt >= 0 && i === dirAt + 1));
const dataOf = (id: string) => `${dir}/${id}/track_data.json`;
const ids = (only.length ? only : existsSync(dir) ? readdirSync(dir) : []).filter((id) => existsSync(dataOf(id))).sort();

let failures = 0;
let lanes = 0;
let failedHere = false;
const fail = (id: string, msg: string) => {
  failures++;
  failedHere = true;
  console.log(`FAIL  ${id}: ${msg}`);
};
const wrap = (s: number, L: number) => ((s % L) + L) % L;

for (const id of ids) {
  setActiveTrack(id, JSON.parse(readFileSync(dataOf(id), "utf8")) as RawTrackJson);
  const track = getActiveTrackData(1200);
  const L = track.totalLengthM;
  const lane = track.pitLane;
  if (!lane) continue;
  lanes++;
  failedHere = false;

  // 1. Running wide at the entry: 2 to 8 m past the road's edge, from 30 m before the leave point to 200 m after it
  const joinsOn = (side: 1 | -1): boolean => {
    for (let k = 2; k <= 8; k++) {
      const t = new PitLaneTracker(lane);
      for (let d = -30; d <= 200; d += 2) {
        const s = wrap(lane.leaveTrackS + d, L);
        const smp = track.getSampleAtDistance(s);
        const lat = side * (smp.width / 2 + k);
        if (t.update(smp.position.x + smp.binormal.x * lat, smp.position.z + smp.binormal.z * lat, k, s)) return true;
      }
    }
    return false;
  };
  if (!joinsOn(lane.entrySide)) fail(id, `a car running wide on the entry side (${lane.entrySide > 0 ? "right" : "left"}) never joins the lane`);
  // The lane's first 60 m past where it leaves the road, against the lap: which side of the road its points lie off
  let onSide = 0;
  let offRoad = 0;
  for (let i = 0; i < lane.cum.length; i++) {
    if (lane.cum[i] < lane.leaveM || lane.cum[i] > lane.leaveM + 60) continue;
    const p = track.projectWorldToTrack(lane.px[i], lane.pz[i], lane.leaveTrackS);
    if (Math.abs(p.lateralOffset) <= p.sample.width / 2) continue;
    offRoad++;
    if (Math.sign(p.lateralOffset) === lane.entrySide) onSide++;
  }
  if (!offRoad || onSide < 0.8 * offRoad) fail(id, `only ${onSide} of the lane's ${offRoad} off-road points in its first 60 m lie on the entry side`);

  // 2-3. Down the lap's centreline into the entry, with and without Box called
  const drive = (box: boolean) => {
    const pit = new PitStopManager(lane, "medium");
    pit.setStrategy({ boxRequested: box });
    const seen: { d: number; entryM: number | null | undefined; side: string | null | undefined; phase: string }[] = [];
    for (let d = -700; d <= 40; d += 5) {
      const s = wrap(lane.leaveTrackS + d, L);
      const { telemetry } = pit.update({ dtS: 0.1, lane: null, trackS: s, speedMs: 50, damage: 0, punctures: 0, canService: false });
      seen.push({ d, entryM: telemetry.entryM, side: telemetry.entrySide, phase: telemetry.phase });
    }
    return seen;
  };
  const boxed = drive(true);
  const want = lane.entrySide > 0 ? "right" : "left";
  const cue = boxed.filter((f) => f.phase === "approach");
  const missing = boxed.find((f) => f.d >= -600 && f.phase !== "approach");
  if (missing) fail(id, `with Box called there is no cue ${-missing.d} m from the entry (${missing.phase})`);
  const badSide = cue.find((f) => f.side !== want);
  if (badSide) fail(id, `the cue's side is ${badSide.side} at ${badSide.d} m (want ${want})`);
  const badDist = cue.find((f) => f.entryM !== Math.max(0, -f.d));
  if (badDist) fail(id, `the cue says ${badDist.entryM} m at ${-badDist.d} m from the entry`);
  const offCue = boxed.find((f) => f.phase !== "approach" && (f.entryM != null || f.side != null));
  if (offCue) fail(id, `a distance or side away from the approach (${offCue.phase} at ${offCue.d} m)`);
  const unboxed = drive(false);
  const leaked = unboxed.find((f) => f.phase === "approach" || f.entryM != null || f.side != null);
  if (leaked) fail(id, `without a Box call the cue shows at ${-leaked.d} m from the entry (D7)`);
  if (!failedHere) console.log(`ok    ${id}: entry on the ${want}${lane.entrySide !== lane.side ? ` (lane lies ${lane.side > 0 ? "right" : "left"})` : ""}, cue from 600 m after Box only`);
}

if (!lanes) console.log("SKIP  no circuit with a pit lane on disk");
if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log(`\nAll pit-entry cue checks passed (${lanes} lanes)`);
