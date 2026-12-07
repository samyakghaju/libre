/** One AI kart alone on a circuit: a line every 0.25 s (distance, speed, its offset from the centreline against the
 *  line's, the half width, steer and pedals) and every wall touch or stuck spell, to see where it loses time.
 *  npx tsx scripts/kart/ai-lap-trace.ts <track> [laps] [skill] */
import { readFileSync } from 'node:fs';
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import { vehicleModelSpec } from '../../src/lib/cars/vehicle-models';
import { AI_DRIVERS, AiOpponentField } from '../../src/lib/sim/ai-opponents';
import { TrackEnvironment } from '../../src/lib/sim/track-environment';
import { DEFAULT_SESSION_CONDITIONS } from '../../src/lib/sim/weather';
import { aiLineOffsetM } from '../../src/lib/sim/speed-profile';
import { loadGlbGeometry } from '../lib/glb-geometry';

const [trackId = 'speedvegas_kart', lapsA = '2', skillA = '70'] = process.argv.slice(2);
const raw = JSON.parse(readFileSync(`public/tracks/${trackId}/track_data.json`, 'utf8')) as RawTrackJson;
setActiveTrack(trackId, raw);
const track = getActiveTrackData();
const root = loadGlbGeometry(`public/tracks/${trackId}/${trackId}.glb`);
const DT = 1 / 120;
const env = new TrackEnvironment(track, { ...DEFAULT_SESSION_CONDITIONS, weather: 'clear' });
const template = vehicleModelSpec('ka100').createSim(track, root);
const field = new AiOpponentField(track, template, AI_DRIVERS.slice(0, 1), env, { skill: Number(skillA), seed: 1, learning: false, spectate: true, trackId, gridOrder: 'pace', damage: 'off' });
field.raceLaps = Number(lapsA);
field.startRace(true);
let t = 0;
let next = 0;
while (field.phase !== 'finished' && t < 400) {
  env.update(DT, field.sims());
  field.update(DT);
  t += DT;
  const c = field.sims()[0] as any;
  if (t >= next) {
    next = t + 0.25;
    const sp = track.getSampleAtDistance(c.sMeters);
    const inp = c.vehicle?.lastInputs ?? {};
    console.log(`t ${t.toFixed(2).padStart(6)} s ${c.sMeters.toFixed(1).padStart(6)} v ${(c.vxMs * 3.6).toFixed(0).padStart(3)} lat ${c.lateralOffsetM.toFixed(2).padStart(6)} line ${aiLineOffsetM(sp, 'gt3').toFixed(2).padStart(6)} hw ${(sp.width / 2).toFixed(2)} opt ${sp.optimalSpeedKmh.toFixed(0).padStart(3)} steer ${(inp.steer ?? NaN).toFixed?.(2)} thr ${(inp.throttle ?? NaN).toFixed?.(2)} brk ${(inp.brake ?? NaN).toFixed?.(2)}`);
  }
}
const r = field.report();
console.log(JSON.stringify(r.cars[0], (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v)).slice(0, 1500));
