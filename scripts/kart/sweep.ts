import { steerRamp, stepSteer } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
const base = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
type Mod = (c: CarPhysicsConfig) => void;
const variants: [string, Mod][] = [
  ['base', () => {}],
  ['open diff', (c) => { (c.differential as any) = { type: 'Open', settings: { power: 0, coast: 0, preload: 0, friction_faces: 1, power_ramp_deg: 45, coast_ramp_deg: 45 } }; }],
  ['front 43% total', (c) => { c.chassis.frontWeightFraction = 0.53; }],
  ['torsion 1000', (c) => { c.chassis.chassisTorsion!.torsionalStiffnessNmPerDeg = 1000; }],
  ['torsion 140', (c) => { c.chassis.chassisTorsion!.torsionalStiffnessNmPerDeg = 140; }],
  ['cg +5cm', (c) => { c.chassis.cgHeight += 0.05; }],
  ['no jacking', (c) => { c.suspensions.front.steerJacking = false; }],
];
const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : ' n/a');
for (const [name, mod] of variants) {
  const out: string[] = [];
  for (const kmh of [30, 50, 70]) {
    const s = steerRamp(base, kmh, 0.02, mod);
    out.push(`${kmh}: max ${f(s.ay)}g@${f(s.deltaDeg, 0)}° lift ${f(s.liftAt)} ay2° ${f(s.ayAt2deg)}${s.spun ? ' S' : ''}`);
  }
  const st = stepSteer(base, 50, 4, mod);
  console.log(name.padEnd(16), out.join(' | '), `| step50 4°: ${f(st.ay)}g t63 ${f(st.t63, 3)}`);
}
