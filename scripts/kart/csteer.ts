import { constantSteer } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const verbose = process.argv.includes('-v');
for (const d of [3, 6, 10, 15, 22]) {
  const { rows, best, spun } = constantSteer(cfg, d);
  const lift = rows.find((r) => r.liftShare > 0.5);
  const at = (g: number) => rows.find((r) => r.ay >= g);
  console.log(`δ ${String(d).padStart(2)}°: best ${best.toFixed(2)} g${spun ? ' then SPUN' : ''}  lift@ ${lift ? lift.ay.toFixed(2) + ' g' : '—'}  R@0.5g ${at(0.5)?.R.toFixed(1) ?? '—'} m  R@1g ${at(1)?.R.toFixed(1) ?? '—'} m  (kinematic ${(1.05 / Math.tan((d * Math.PI) / 180)).toFixed(1)} m)`);
  if (verbose) for (const r of rows.filter((_, i) => i % 4 === 0)) console.log(`   v ${(r.v * 3.6).toFixed(0)} km/h ay ${r.ay.toFixed(2)} R ${r.R.toFixed(1)} inRear ${r.inRearN.toFixed(0)} lift ${(r.liftShare * 100).toFixed(0)}% β ${r.beta.toFixed(1)} αF ${r.aF.toFixed(1)} αR ${r.aR.toFixed(1)}`);
}
