/**
 * Fingerprint of driving on a circuit: the player's car on the autopilot from a flying start, in the dry and in the rain,
 * and an AI race from the grid, each hashed from every car's state and lap clock after every step. Identical before and
 * after a change that leaves the physics, the AI and the lap timing alone; the driving aids drawn for the player (the
 * racing line, its live braking guide) must never change it.
 *
 *   npx tsx scripts/physics/drive-fingerprint.ts [--track rwanda_official] [--json out.json] [--compare before.json]
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { getActiveTrackData, setActiveTrack, type BuiltTrackData, type RawTrackJson } from '../../src/lib/track-data';
import { vehicleModelSpec } from '../../src/lib/cars/vehicle-models';
import { AI_DRIVERS, AiOpponentField } from '../../src/lib/sim/ai-opponents';
import type { SimulatorCar } from '../../src/lib/sim/simulator-car';
import { TrackEnvironment } from '../../src/lib/sim/track-environment';
import { DEFAULT_SESSION_CONDITIONS, type WeatherPresetId } from '../../src/lib/sim/weather';
import type { VehicleModelId } from '../../src/types/f1';
import { loadGlbGeometry } from '../lib/glb-geometry';

const DT = 1 / 120;

/** Called after every step of the car the player would drive (the race's first car), as the page would each frame */
export type FrameHook = (car: SimulatorCar, dtS: number, track: BuiltTrackData) => void;

export interface FingerprintOptions {
  trackId?: string;
  /** Seconds of each solo run and of the race */
  soloS?: number;
  raceS?: number;
  soloCars?: readonly VehicleModelId[];
  raceCar?: VehicleModelId;
  frameHook?: FrameHook;
}

const scratch = new Float64Array(32);

/** A car's state and lap clock into the hash (never the advisory telemetry: braking urgency, target speed, guide grip) */
function hashCar(h: ReturnType<typeof createHash>, car: SimulatorCar): void {
  const p = car.worldPosition;
  const q = car.worldQuaternion;
  const t = car.telemetry;
  let k = 0;
  scratch[k++] = p.x;
  scratch[k++] = p.y;
  scratch[k++] = p.z;
  scratch[k++] = q.x;
  scratch[k++] = q.y;
  scratch[k++] = q.z;
  scratch[k++] = q.w;
  scratch[k++] = car.vxMs;
  scratch[k++] = car.vyMs;
  scratch[k++] = car.yawRateRadS;
  scratch[k++] = car.sMeters;
  scratch[k++] = car.lateralOffsetM;
  scratch[k++] = t.rpm;
  scratch[k++] = t.gear;
  scratch[k++] = t.throttle;
  scratch[k++] = t.brake;
  scratch[k++] = t.lapCount;
  scratch[k++] = t.currentLapTimeMs;
  scratch[k++] = t.lastLapTimeMs ?? -1;
  scratch[k++] = t.bestLapTimeMs ?? -1;
  scratch[k++] = t.lapInvalid ? 1 : 0;
  scratch[k++] = t.fuelKg;
  for (let i = 0; i < 4; i++) scratch[k++] = t.tireTempsC[i];
  for (let i = 0; i < 4; i++) scratch[k++] = t.tireWearPct[i];
  scratch[k++] = t.offTrack ? 1 : 0;
  h.update(new Uint8Array(scratch.buffer, 0, k * 8));
}

export function driveFingerprints(opts: FingerprintOptions = {}): Record<string, string> {
  const trackId = opts.trackId ?? 'rwanda_official';
  setActiveTrack(trackId, JSON.parse(readFileSync(`public/tracks/${trackId}/track_data.json`, 'utf8')) as RawTrackJson);
  const track = getActiveTrackData(1200);
  const root = loadGlbGeometry(`public${track.meshUrl}`);
  const out: Record<string, string> = {};
  const soloS = opts.soloS ?? 45;
  const raceS = opts.raceS ?? 40;

  for (const kind of opts.soloCars ?? (['lc26', 'amg-gt3', 'lc-lmdh'] as VehicleModelId[])) {
    for (const weather of ['clear', 'light_rain'] as WeatherPresetId[]) {
      const car = vehicleModelSpec(kind).createSim(track, root);
      car.resetToStartGrid(true);
      car.aiAutopilot = true;
      const env = new TrackEnvironment(track, { ...DEFAULT_SESSION_CONDITIONS, weather });
      const h = createHash('sha256');
      for (let t = 0; t < soloS; t += DT) {
        env.update(DT, [car]);
        car.step(DT, {});
        opts.frameHook?.(car, DT, track);
        hashCar(h, car);
      }
      out[`solo ${kind} ${weather}`] = h.digest('hex').slice(0, 16);
    }
  }

  {
    const kind = opts.raceCar ?? 'amg-gt3';
    const template = vehicleModelSpec(kind).createSim(track, root);
    const env = new TrackEnvironment(track, { ...DEFAULT_SESSION_CONDITIONS, weather: 'clear' });
    const field = new AiOpponentField(track, template, AI_DRIVERS.slice(0, 5), env, { skill: 70, seed: 7, learning: true, spectate: true, trackId });
    field.raceLaps = 3;
    field.startRace(true);
    const h = createHash('sha256');
    for (let t = 0; t < raceS; t += DT) {
      env.update(DT, field.sims());
      field.update(DT);
      const sims = field.sims();
      if (sims[0]) opts.frameHook?.(sims[0], DT, track);
      for (const s of sims) hashCar(h, s);
    }
    out[`race ${kind} x${field.sims().length}`] = h.digest('hex').slice(0, 16);
  }
  return out;
}

if (process.argv[1]?.endsWith('drive-fingerprint.ts')) {
  const argv = process.argv.slice(2);
  const opt = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const started = Date.now();
  const prints = driveFingerprints({ trackId: opt('track') });
  for (const [k, v] of Object.entries(prints)) console.log(`${k.padEnd(32)} ${v}`);
  console.log(`(${((Date.now() - started) / 1000).toFixed(1)} s)`);
  const json = opt('json');
  if (json) writeFileSync(json, JSON.stringify(prints, null, 2));
  const before = opt('compare');
  if (before) {
    const was = JSON.parse(readFileSync(before, 'utf8')) as Record<string, string>;
    let same = true;
    for (const [k, v] of Object.entries(prints)) {
      const ok = was[k] === v;
      if (!ok) same = false;
      console.log(`${ok ? 'same' : 'DIFF'}  ${k}`);
    }
    process.exit(same ? 0 : 1);
  }
}
