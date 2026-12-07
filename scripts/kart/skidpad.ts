import { skidpad } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
for (const R of [10, 25, 50]) {
  const rows = skidpad(cfg, Number(R));
  console.log(`\nR ${R} m: ay  δroad°  δkin°  inRear N  lift%  β°  αF°  αR°`);
  for (const r of rows.filter((_, i, a) => i % 2 === 0 || i === a.length - 1))
    console.log(`  ${r.ay.toFixed(2)}  ${r.deltaDeg.toFixed(1).padStart(5)}  ${((1.05 / R) * 57.3).toFixed(1).padStart(5)}  ${r.inRearN.toFixed(0).padStart(6)}  ${(r.liftShare * 100).toFixed(0).padStart(4)}  ${r.beta.toFixed(1).padStart(4)}  ${r.aF.toFixed(1).padStart(4)}  ${r.aR.toFixed(1).padStart(4)}`);
}
