import { constantSteer } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
const base = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
type Mod = (c: CarPhysicsConfig) => void;
export const tyre = (fDeg: number, rDeg: number, refN = 400, gain = -0.15): Mod => (c) => {
  const t: any = (c.tyreCompounds as any).PhysicsTyreCompound_Kart_Slick;
  t.modelData.friction_limit_angle = fDeg;
  t.modelData.peakSlipLoadGain = gain;
  t.modelData.peakSlipLoadRefN = refN;
  t.rearOverride.modelData.friction_limit_angle = rDeg;
  t.rearOverride.modelData.peakSlipLoadGain = gain;
  t.rearOverride.modelData.peakSlipLoadRefN = refN * 1.6;
};
export const fw = (frac: number): Mod => (c) => { c.chassis.frontWeightFraction = (frac * 161 - 10) / 111; };
export const tor = (k: number): Mod => (c) => { c.chassis.chassisTorsion!.torsionalStiffnessNmPerDeg = k; };
export const cg = (h: number): Mod => (c) => { c.chassis.cgHeight = h; };
export const all = (...m: Mod[]): Mod => (c) => m.forEach((x) => x(c));
export function summary(name: string, mod: Mod) {
  const parts: string[] = [];
  for (const d of [3, 6, 10, 15]) {
    const { rows, best, spun } = constantSteer(base, d, mod);
    const rk = 1.05 / Math.tan((d * Math.PI) / 180);
    const lift = rows.find((r) => r.liftShare > 0.5);
    const at = (g: number) => rows.find((r) => r.ay >= g);
    const ratio = (g: number) => (at(g) ? (at(g)!.R / rk).toFixed(1) : ' — ');
    parts.push(`δ${d}: ${best.toFixed(2)}g${spun ? 'S' : ' '} lift ${lift ? lift.ay.toFixed(2) : ' —  '} R/Rk ${ratio(0.2)}/${ratio(0.6)}/${ratio(1.0)}`);
  }
  console.log(name.padEnd(22), parts.join(' | '));
}
if (process.argv[1]?.endsWith('cs-sweep.ts')) {
  const variants: [string, Mod][] = [
    ['base', () => {}],
    ['tyre 7/6', tyre(7, 6)],
    ['tyre 7/6 fw42', all(tyre(7, 6), fw(0.42))],
    ['tyre 6/6 fw42', all(tyre(6, 6), fw(0.42))],
    ['tyre 7/6 fw42 cg.33', all(tyre(7, 6), fw(0.42), cg(0.33))],
    ['tyre 7/6 fw42 tor500', all(tyre(7, 6), fw(0.42), tor(500))],
  ];
  for (const [n, m] of variants) summary(n, m);
}
