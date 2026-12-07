/**
 * The safety rating of a driver in the open races: 0 to 100, from 50 for a driver race control has not seen yet.
 *
 * After each race it climbs with the distance driven and falls with the race's incident points (race-steward.ts):
 *  - the climb is GAIN_PER_KM per km of exposure, scaled by the room left above the rating (1 - SR/100), so it slows
 *    toward the top. Exposure is the distance driven plus the distance driven close to another car again: clean
 *    wheel-to-wheel racing earns twice what a lap alone does, and hiding at the back earns least;
 *  - the fall is LOSS_PER_POINT per incident point, whoever was at fault while race control only logs (both cars of a
 *    contact score its points); with its calls applied, the car at fault scores more and the car it hit half;
 *  - one race moves it MAX_RACE_CHANGE at most either way.
 *
 * A rating under SR_GHOST_LINE can race as a ghost in the open races (race.ts, behind a switch).
 *
 * No three.js and no DOM: the race server imports this file.
 */

export const SR_START = 50;
export const SR_MAX = 100;
export const GAIN_PER_KM = 0.2;
export const LOSS_PER_POINT = 1.5;
export const MAX_RACE_CHANGE = 15;
export const SR_GHOST_LINE = 20;

/** Incident points (race-steward.ts) */
export const POINTS = {
  /** A contact under this closing speed is a touch: no points (m/s) */
  touchBelowMs: 1.5,
  /** Contact: light (under `hardFromMs`), hard (under `heavyFromMs`), heavy */
  light: 1,
  hardFromMs: 3,
  hard: 2,
  heavyFromMs: 8,
  heavy: 4,
  /** On top, for the car at fault while race control's calls are applied */
  atFault: 2,
  /** A track-limits strike (the car's own count, from its finish) */
  trackLimitStrike: 0.5,
  /** Auto-moderation: sent to the pits, taken out of the race */
  pits: 2,
  removed: 4,
} as const;

/** A contact's points for each car, before any for fault */
export function contactPoints(impactMs: number): number {
  if (impactMs < POINTS.touchBelowMs) return 0;
  if (impactMs < POINTS.hardFromMs) return POINTS.light;
  if (impactMs < POINTS.heavyFromMs) return POINTS.hard;
  return POINTS.heavy;
}

/** One race of one driver, as race control counted it */
export interface RaceSafety {
  /** Distance raced (km), and the part of it close to another car (km) */
  km: number;
  closeKm: number;
  points: number;
}

/** The rating after a race */
export function nextSafetyRating(sr: number, race: RaceSafety): number {
  const from = Number.isFinite(sr) ? Math.max(0, Math.min(SR_MAX, sr)) : SR_START;
  const exposure = Math.max(0, race.km) + Math.max(0, race.closeKm);
  const gain = GAIN_PER_KM * exposure * (1 - from / SR_MAX);
  const loss = LOSS_PER_POINT * Math.max(0, race.points);
  const change = Math.max(-MAX_RACE_CHANGE, Math.min(MAX_RACE_CHANGE, gain - loss));
  return Math.round(Math.max(0, Math.min(SR_MAX, from + change)) * 100) / 100;
}

export type SafetyGrade = 'A' | 'B' | 'C' | 'D' | 'E';

/** The letter a rating shows as */
export function safetyGrade(sr: number): SafetyGrade {
  if (sr >= 80) return 'A';
  if (sr >= 65) return 'B';
  if (sr >= 45) return 'C';
  if (sr >= 30) return 'D';
  return 'E';
}
