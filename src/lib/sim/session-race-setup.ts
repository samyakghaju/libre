/**
 * The race setup an AI race on track runs on, at its start and every restart: the player's own (`settings.race`), a
 * career round's (`RaceOverride`), and over either the rows a race fixes for itself (the weekly challenge's laps, start
 * and damage). Those rows live on the race itself (`SessionRace`), so they go with it: practice, another race, a car or
 * circuit change, the title menu or an online race are each a new race, and the player's own setup is back.
 *
 * No three.js and no DOM: the verify scripts import this file.
 */
import type { VehicleModelId } from '@/types/f1';
import { startTypeForClass, vehicleClassOf } from '@/lib/net/wire';
import type { RaceSetup } from './race-setup';

/** The rows the weekly challenge's race fixes, whatever the player's own race setup says */
export type WeeklyRaceTerms = Pick<RaceSetup, 'laps' | 'startMode' | 'damage'>;

/**
 * The weekly challenge's race: the week's distance, the start its car's class has online (rolling for a GT3 or a
 * prototype, standing for the rest), and no damage, as in an open race with other drivers (their cars take none)
 */
export function weeklyRaceTerms(race: { laps: number; vehicle: VehicleModelId }): WeeklyRaceTerms {
  return { laps: race.laps, startMode: startTypeForClass(vehicleClassOf(race.vehicle)), damage: 'off' };
}

/**
 * The setup a race starts and restarts on: `base` (a career round's, else the player's own), with the rows the race on
 * track fixes for itself over it. Any other race (practice, an online one, an AI race without its own rows) gets `base`
 */
export function raceSetupFor(base: RaceSetup, race: { kind: string; setup?: Partial<RaceSetup> }): RaceSetup {
  return race.kind === 'ai' && race.setup ? { ...base, ...race.setup } : base;
}
