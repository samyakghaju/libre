/**
 * CPU cost of the AI field's physics in a headless stand-in race (`lib/stand-in-race.ts`): the time each AI car's
 * `VehiclePhysics.step` calls take per race tick (1/120 s), the stand-in's (full player physics) and the whole field update,
 * with the AI-lite levers given (`AI_LITE_LEVERS` in VehiclePhysics.ts) over the defaults.
 *
 *   npx tsx scripts/ai/ai-physics-cost.ts [--track spielberg] [--car lc26] [--laps 2] [--ai 7] [--seed 101]
 *       [--stand-in line] [--levers '<json>']
 *
 * Races diverge as soon as the AI physics changes, so compare the per-car numbers, and run each arm a few times
 * (interleaved) on a quiet machine: the minimum is the cost, the spread the machine's noise.
 */
import { AiOpponentField } from '../../src/lib/sim/ai-opponents';
import { VehiclePhysics, type VehicleInputs } from '../../src/lib/sim/f12026-car/VehiclePhysics';
import { runStandInRace, type StandInProfile } from './lib/stand-in-race';

const argv = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
};

let aiMs = 0;
let aiCalls = 0;
let playerMs = 0;
let fieldMs = 0;
let ticks = 0;
const step = VehiclePhysics.prototype.step;
VehiclePhysics.prototype.step = function (this: VehiclePhysics, dt: number, inputs: VehicleInputs) {
  const t0 = performance.now();
  step.call(this, dt, inputs);
  const ms = performance.now() - t0;
  if (this.aiLitePhysics) {
    aiMs += ms;
    aiCalls++;
  } else {
    playerMs += ms;
  }
};
const update = AiOpponentField.prototype.update;
AiOpponentField.prototype.update = function (this: AiOpponentField, dt: number) {
  const t0 = performance.now();
  update.call(this, dt);
  fieldMs += performance.now() - t0;
  ticks++;
};

const levers = JSON.parse(opt('levers', '{}')) as Record<string, unknown>;
const r = runStandInRace({
  trackId: opt('track', 'spielberg'),
  car: opt('car', 'lc26'),
  seed: Number(opt('seed', '101')),
  laps: Number(opt('laps', '2')),
  aiCars: Number(opt('ai', '7')),
  standIn: opt('stand-in', 'line') as StandInProfile,
  levers,
});
const aiCars = Number(opt('ai', '7'));
const perTick = (ms: number, n: number) => Math.round((ms / Math.max(1, n)) * 10000) / 10;
console.log(
  JSON.stringify({
    levers,
    simS: Math.round(r.simS),
    /** One AI car's physics per race tick, µs */
    aiUsPerCarTick: perTick(aiMs, ticks * aiCars),
    /** The stand-in's (the player's full physics) per tick, µs */
    playerUsPerTick: perTick(playerMs, ticks),
    /** The whole field update per tick (AI drivers and physics), µs */
    fieldUsPerTick: perTick(fieldMs, ticks),
    aiPhysicsShareOfField: Math.round((aiMs / fieldMs) * 1000) / 1000,
    aiSteps: aiCalls,
    aiMeanLapS: r.aiMeanLapS,
    aiSpins: r.aiSpins,
    aiOffs: r.aiOffs,
  })
);
