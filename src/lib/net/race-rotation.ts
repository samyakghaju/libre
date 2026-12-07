/**
 * Which circuit and car each scheduled race is on. The server decides (cloudflare/api/race.ts and the Worker's
 * /api/races/waiting) and tells the game: the game never works a race's pair out from its own clock, so an old build,
 * the App Store app or a clock a minute off still shows and loads the race the server will run. Only the Worker and
 * the checks import this file (scripts/verify/verify-race-schedule.ts holds every other file to that).
 *
 * Every hour's first race is the weekly challenge's race pair (weekly-challenge.ts `race`), unless its car has no passed
 * AI plan check on its circuit (WEEKLY_PAIRS_WITHOUT_PLAN): then that week every race is dealt from the list. The other
 * races take the pairs of RACE_PAIRS in a shuffled order, a new order every UTC day, with no circuit (venue) and no car
 * twice in a row, around the weekly races too. A day's order depends on that day alone (its first race is a weekly one,
 * or in a week without one a pair drawn for the day), so the server works out any race without looking back further.
 *
 * No three.js, no DOM: the Worker imports this file.
 */
import { DEFAULT_RACE_SLOT_S, raceSlot } from "./race-schedule";
import { challengeAt, challengeRaceLapS, WEEKLY_FIXED_SETUP_FROM_MS } from "./weekly-challenge";
import type { VehicleModelId } from "@/types/f1";

/** A circuit and car the races may be on, with the car's ideal lap there (s) */
export interface RacePair {
  trackId: string;
  vehicle: VehicleModelId;
  /** The car shown and driven, when its vehicle has more than one (an id of car-registry.ts) */
  car?: string;
  /** The car's ideal lap here: its AI plan's lap from the circuit's plan check (track_data.json `aiPlans`) */
  lapS: number;
}

/** One scheduled race: its slot, its pair and its distance */
export interface ScheduledRace {
  /** Slots since the epoch: the race's number */
  index: number;
  /** When its lights start (epoch ms) */
  startsMs: number;
  trackId: string;
  vehicle: VehicleModelId;
  car?: string;
  laps: number;
  /** The car's ideal lap there (s): what the laps were worked out from */
  lapS: number;
  /** The weekly challenge's race (the hour's first race, in a week whose pair has a passed plan check) */
  weekly: boolean;
  /** The id of the challenge week the race is in ("2026-W49"): its assists and realism are the race's */
  week: string;
  /**
   * Every car races the car's own setup (`fixedSetupSlot`): its chassis setup, tyre pressures and aero package, put on
   * before the grid, each driver's garage setup back after the race. Absent: each car on its driver's setup (and in a
   * pair stored before the rule)
   */
  fixedSetup?: true;
}

/**
 * A race lasts about this long at a good pace (s), so a slower driver still finishes well before the next race's
 * entries close. A good pace is the ideal lap times DRIVER_PACE
 */
export const RACE_TARGET_S = 8 * 60;
export const DRIVER_PACE = 1.06;
/** A slow driver's pace (times the ideal lap), whom the time a race takes is planned around */
export const SLOW_PACE = 1.3;
/** No race is shorter than this many laps */
export const MIN_RACE_LAPS = 2;

/** The laps a race on a car's ideal lap of `lapS` is run over */
export const raceLapsFor = (lapS: number): number => Math.max(MIN_RACE_LAPS, Math.round(RACE_TARGET_S / (lapS * DRIVER_PACE)));

/**
 * The pairs, chosen by hand. Only pairs where:
 * - the race fits: at least three laps at a good pace in RACE_TARGET_S (no Le Mans, no VIR Grand Course);
 * - the car has a passed AI plan check there (track_data.json `aiPlans`, or `aiPlansByLine.gt3` for the cars that track
 *   plans their own way, as `planCheckFor` reads them), so the race against the AI a lone entrant gets is a real one;
 * - the grid holds 24 cars: the road turns less than 20 degrees from the pole to the 12th row (16 m a row). Left out
 *   for that: Chang (the last row is in the final hairpin), the Sachsenring (both layouts), VIR Patriot (both ways),
 *   SPEEDVEGAS, Dunsfold, the Red Bull Ring's inner loop, Las Vegas and Le Mans.
 * Wheel-to-wheel cars first: the GT3s, the prototypes and the cup cars, then the touring and classic racers.
 * Lap times: the plan check's AI lap (hosted track files, 25 Nov 2026; Barbagallo's Liana on its new line, 1 Dec).
 */
export const RACE_PAIRS: readonly RacePair[] = [
  // GT3, the AMG and the BMW in turn
  { trackId: "spielberg", vehicle: "amg-gt3", lapS: 89.4 },
  { trackId: "watkins_glen", vehicle: "amg-gt3", car: "bmw-m4-gt3", lapS: 109.0 },
  { trackId: "oschersleben", vehicle: "amg-gt3", lapS: 86.9 },
  { trackId: "bridgehampton", vehicle: "amg-gt3", car: "bmw-m4-gt3", lapS: 82.6 },
  { trackId: "vir", vehicle: "amg-gt3", lapS: 104.6 },
  { trackId: "okayama", vehicle: "amg-gt3", car: "bmw-m4-gt3", lapS: 89.4 },
  // The prototypes: the LMDh (its one plan so far) and the 2026 single-seater
  { trackId: "istanbul_park", vehicle: "lc-lmdh", lapS: 105.2 },
  { trackId: "grobnik", vehicle: "lc26", lapS: 64.9 },
  { trackId: "riverside", vehicle: "lc26", lapS: 77.7 },
  { trackId: "rwanda_official_short", vehicle: "lc26", lapS: 93.3 },
  { trackId: "willow_springs", vehicle: "lc26", lapS: 57.5 },
  // The cup cars: the Coupé Cup's Scirocco and the Liana
  { trackId: "norisring", vehicle: "vw-scirocco-gtx", lapS: 70.6 },
  { trackId: "spielberg_south", vehicle: "vw-scirocco-gtx", lapS: 66.7 },
  { trackId: "riverside_short", vehicle: "vw-scirocco-gtx", lapS: 103.9 },
  { trackId: "barbagallo", vehicle: "liana", lapS: 82.3 },
  // Touring and GT racers of the 90s
  { trackId: "okayama", vehicle: "nissan-r33-jgtc", lapS: 95.7 },
  { trackId: "riverside", vehicle: "nissan-r33-jgtc", lapS: 101.7 },
  { trackId: "vir_north", vehicle: "nissan-r32-jtcc", lapS: 95.5 },
  { trackId: "watkins_glen_short", vehicle: "nissan-r32-jtcc", lapS: 83.7 },
  // A classic
  { trackId: "spielberg", vehicle: "porsche-934-rsr", lapS: 107.8 },
];

/**
 * The venue a circuit is at: layouts of one venue (Okayama and its Piper course, the Glen's two) count as one circuit
 * for "not twice in a row". Every id's first word is its venue's, and no two venues share one (checked)
 */
export const venueOf = (trackId: string): string => trackId.split("_")[0];

/** True when two pairs may not follow each other: the same venue or the same car (vehicle) */
export const pairsClash = (a: Pick<RacePair, "trackId" | "vehicle">, b: Pick<RacePair, "trackId" | "vehicle">): boolean =>
  venueOf(a.trackId) === venueOf(b.trackId) || a.vehicle === b.vehicle;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * The weeks' race pairs (`trackId|vehicle`, weekly-challenge.ts `race`) whose car has no passed AI plan check on the
 * circuit, as `planCheckFor` reads the hosted track files (1 Dec 2026): a lone entrant's race against the AI would be
 * against the cars' own drivers, and the list's pairs are held to a passed check. In those weeks the hour's first race
 * is dealt from RACE_PAIRS like the others, and is not the weekly race. verify-race-schedule.ts checks this list against
 * the track files (LC_TRACK_FILES); a pair whose check passes later comes off it.
 */
export const WEEKLY_PAIRS_WITHOUT_PLAN: ReadonlySet<string> = new Set([
  "barbagallo|nissan-r32-jtcc",
  "chang|mtr-496r",
  "chang|nissan-r33-jgtc",
  "grobnik|mtr-496r",
  "le_mans_82|lc-lmdh",
  "le_mans_82|mtr-496r",
  "monaco|liana",
  "norisring|nissan-r33-jgtc",
  "oschersleben|mtr-496r",
  "oschersleben|nissan-r33-jgtc",
  "rwanda_official|lc-lmdh",
  "rwanda_official|mtr-496r",
  "sachsenring|mtr-496r",
  "sachsenring|nissan-r32-jtcc",
  "spielberg|lc-lmdh",
  "spielberg_south|liana",
  "spielberg_south|nissan-r32-jtcc",
  "vir|lc-lmdh",
  "vir|mtr-496r",
  "watkins_glen|lc-lmdh",
  "watkins_glen_short|nissan-r33-jgtc",
]);

/** The key of a pair in WEEKLY_PAIRS_WITHOUT_PLAN */
export const planKeyOf = (p: Pick<RacePair, "trackId" | "vehicle">): string => `${p.trackId}|${p.vehicle}`;

/** The hour's first race: the previous slot started in an earlier hour (at :00 with 15-minute slots) */
export const isWeeklySlot = (index: number, slotS: number): boolean =>
  Math.floor((index * slotS * 1000) / HOUR_MS) !== Math.floor(((index - 1) * slotS * 1000) / HOUR_MS);

/**
 * The races run on the car's own setup: the hour's first race (at :00, one race in four with 15-minute slots), from the
 * week the weekly challenge itself went to the fixed setup (2026-W50, `WEEKLY_FIXED_SETUP_FROM_MS`). In a week whose
 * pair races, that is the weekly race: the same car and circuit as the week's time trial, on the same setup. In a week
 * without one it is the list's pair dealt for the slot, so the rule stays "the top of every hour" either way. The rule
 * goes by the slot alone, so every split of a race and the server's look ahead agree
 */
export const fixedSetupSlot = (index: number, slotS: number): boolean =>
  index * slotS * 1000 >= WEEKLY_FIXED_SETUP_FROM_MS && isWeeklySlot(index, slotS);

/** The weekly challenge's race pair at `startsMs`, with its lap estimate */
export function weeklyPair(startsMs: number): RacePair {
  const week = challengeAt(startsMs);
  const { trackId, vehicle, car } = week.race;
  // Every circuit and car a week races has a lap estimate (checked); the old ten-minute laps' share stands in otherwise
  const lapS = challengeRaceLapS(trackId, vehicle) ?? 600 / week.race.laps / DRIVER_PACE;
  return { trackId, vehicle, ...(car !== undefined ? { car } : {}), lapS };
}

/** The week's pair races at the top of every hour in the week of `startsMs`: its car has a passed plan check there */
export function weeklyRaceRuns(startsMs: number): boolean {
  const { trackId, vehicle } = challengeAt(startsMs).race;
  return !WEEKLY_PAIRS_WITHOUT_PLAN.has(planKeyOf({ trackId, vehicle }));
}

/** A seeded random number generator (mulberry32): the same seed, the same numbers, on the server and in the checks */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The pairs in the order of deck `deck` of day `day` (a Fisher-Yates shuffle) */
function deckOf(pairs: readonly RacePair[], day: number, deck: number): RacePair[] {
  const next = rng(Math.imul(day, 0x9e3779b1) ^ Math.imul(deck + 1, 0x85ebca6b));
  const out = [...pairs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The pairs a day's shuffle deals: the list but the week's own pair, which runs every hour (a day is in one week) */
function dealtPairs(day: number, pairs: readonly RacePair[]): RacePair[] {
  const week = weeklyPair(day * DAY_MS);
  return pairs.filter((p) => !(p.trackId === week.trackId && p.vehicle === week.vehicle));
}

/** The first race of a day in a week without a weekly race: a pair drawn for that day alone */
function dayOpener(day: number, pairs: readonly RacePair[]): RacePair {
  return deckOf(dealtPairs(day, pairs), day, -1)[0];
}

/** The pair of a day's first race, worked out without dealing the day: its weekly race or the day's opener */
function firstPairOf(day: number, slotS: number, pairs: readonly RacePair[]): RacePair {
  const index = Math.ceil((day * DAY_MS) / (slotS * 1000));
  const weekly = weeklyRaceRuns(day * DAY_MS) && isWeeklySlot(index, slotS);
  return dealtPairs(day, pairs).length === 0 || weekly ? weeklyPair(index * slotS * 1000) : dayOpener(day, pairs);
}

/** The pairs of a day's races, by slot index; the last few days are kept, per list of pairs */
const dayCaches = new WeakMap<readonly RacePair[], Map<string, Map<number, RacePair>>>();
const DAY_CACHE_SIZE = 6;
/** A dealt pair is not dealt again within this many races, where another fits */
const RECENT_RACES = 6;

/**
 * The pairs of every race starting on UTC day `day`, in order. The first is a weekly race (the previous slot started in
 * the day before), or in a week without one the day's opener (`dayOpener`), so nothing here depends on another day but
 * for the first race of the next one, which is one of those too. The other races deal from shuffled decks of the pairs:
 * each takes the first pair left in the deck that clashes with neither the race before nor, before a weekly race or the
 * next day's first, the race after; a deck that runs out of such pairs is topped up with the next.
 */
function dayPairs(day: number, slotS: number, pairs: readonly RacePair[]): Map<number, RacePair> {
  let dayCache = dayCaches.get(pairs);
  if (!dayCache) dayCaches.set(pairs, (dayCache = new Map()));
  const key = `${slotS}:${day}`;
  const cached = dayCache.get(key);
  if (cached) return cached;
  const slotMs = slotS * 1000;
  const first = Math.ceil((day * DAY_MS) / slotMs);
  const end = Math.ceil(((day + 1) * DAY_MS) / slotMs);
  const out = new Map<number, RacePair>();
  // The week's own pair runs every hour: the shuffle leaves it out (a day is in one challenge week)
  const dealt = dealtPairs(day, pairs);
  const weekly = weeklyRaceRuns(day * DAY_MS);
  let deck = 0;
  let hand: RacePair[] = [];
  let prev: RacePair | null = null;
  const recent: RacePair[] = [];
  for (let index = first; index < end; index++) {
    if (dealt.length === 0 || (weekly && isWeeklySlot(index, slotS))) {
      prev = weeklyPair(index * slotMs);
      out.set(index, prev);
      continue;
    }
    if (index === first) {
      // A week without a weekly race: the day opens on a pair drawn for it
      prev = firstPairOf(day, slotS, pairs);
      recent.push(prev);
      out.set(index, prev);
      continue;
    }
    // The race after, where it is fixed: a weekly race, or the next day's first
    const after = index + 1 === end ? firstPairOf(day + 1, slotS, pairs) : weekly && isWeeklySlot(index + 1, slotS) ? weeklyPair((index + 1) * slotMs) : null;
    // A pair dealt in the last few races is taken again only when nothing else fits (a fresh deck's first pairs may
    // be the last deck's last)
    const fits = (p: RacePair, ahead: boolean, fresh: boolean) =>
      (prev === null || !pairsClash(p, prev)) && (!ahead || after === null || !pairsClash(p, after)) && (!fresh || !recent.includes(p));
    let pick = -1;
    for (const [ahead, fresh] of [[true, true], [true, false], [false, false]] as const) {
      pick = hand.findIndex((p) => fits(p, ahead, fresh));
      // Topped up with the next deck when no pair left in this one fits; the race after is left out only when no pair
      // fits both (never, with these pairs: checked)
      if (pick < 0 && hand.length < dealt.length * 2) {
        hand = [...hand, ...deckOf(dealt, day, deck++)];
        pick = hand.findIndex((p) => fits(p, ahead, fresh));
      }
      if (pick >= 0) break;
    }
    if (pick < 0) pick = 0;
    prev = hand[pick];
    hand.splice(pick, 1);
    recent.push(prev);
    if (recent.length > RECENT_RACES) recent.shift();
    out.set(index, prev);
  }
  dayCache.set(key, out);
  if (dayCache.size > DAY_CACHE_SIZE) dayCache.delete(dayCache.keys().next().value as string);
  return out;
}

/** The race of slot `index` (slots of `slotS` seconds): its circuit, car, laps and week */
export function scheduledRace(index: number, slotS: number = DEFAULT_RACE_SLOT_S, pairs: readonly RacePair[] = RACE_PAIRS): ScheduledRace {
  const slot = raceSlot(index, slotS);
  const day = Math.floor(slot.startsMs / DAY_MS);
  const pair = dayPairs(day, slotS, pairs).get(index) ?? weeklyPair(slot.startsMs);
  const week = challengeAt(slot.startsMs).id;
  return {
    index,
    startsMs: slot.startsMs,
    trackId: pair.trackId,
    vehicle: pair.vehicle,
    ...(pair.car !== undefined ? { car: pair.car } : {}),
    laps: raceLapsFor(pair.lapS),
    lapS: pair.lapS,
    weekly: isWeeklySlot(index, slotS) && weeklyRaceRuns(slot.startsMs),
    week,
    ...(fixedSetupSlot(index, slotS) ? { fixedSetup: true as const } : {}),
  };
}

/** The races of `count` slots from slot `index` on */
export function racesFrom(index: number, count: number, slotS: number = DEFAULT_RACE_SLOT_S): ScheduledRace[] {
  return Array.from({ length: count }, (_, i) => scheduledRace(index + i, slotS));
}
