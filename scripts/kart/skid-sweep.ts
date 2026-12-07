import { skidpad, stepSteer } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
const base = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
type Mod = (c: CarPhysicsConfig) => void;
const fw = (c: CarPhysicsConfig) => { c.chassis.frontWeightFraction = 0.534; };
const tor = (k: number) => (c: CarPhysicsConfig) => { c.chassis.chassisTorsion!.torsionalStiffnessNmPerDeg = k; };
const cg = (dh: number) => (c: CarPhysicsConfig) => { c.chassis.cgHeight += dh; };
const all = (...m: Mod[]) => (c: CarPhysicsConfig) => m.forEach((x) => x(c));
const variants: [string, Mod][] = [
  ['base', () => {}],
  ['fw43', fw],
  ['fw43 tor700', all(fw, tor(700))],
  ['fw43 tor700 cg+4', all(fw, tor(700), cg(0.04))],
  ['tor700 cg+4', all(tor(700), cg(0.04))],
];
for (const [name, mod] of variants) {
  const out: string[] = [];
  for (const R of [10, 25, 50]) {
    const rows = skidpad(base, R, mod);
    const last = rows[rows.length - 1];
    const firstLift = rows.find((r) => r.liftShare > 0.5);
    const at06 = rows.find((r) => r.ay >= 0.6);
    out.push(`R${R}: max ${last?.ay.toFixed(2)}g δ${last?.deltaDeg.toFixed(0)}° β${last?.beta.toFixed(1)} lift@${firstLift ? firstLift.ay.toFixed(2) : '—'} δ@0.6g ${at06 ? at06.deltaDeg.toFixed(1) : '—'}`);
  }
  const st = stepSteer(base, 50, 4, mod);
  console.log(name.padEnd(18), out.join(' | '), `| step50/4°: ${st.ay.toFixed(2)}g`);
}
