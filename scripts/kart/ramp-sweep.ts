/** One line per variant: steer up/down at 30, 50 and 70 km/h. npx tsx scripts/kart/ramp-sweep.ts <spec> ... */
import { ramp2 } from './ramp2';
const speeds: [number, number, number][] = [[30, 26, 1.5], [50, 20, 1], [70, 14, 0.7]];
for (const spec of process.argv.slice(2)) {
  const parts: string[] = [];
  for (const [k, m, r] of speeds) {
    const s = ramp2(spec, k, m, r, true);
    const up = s.rows.filter((x) => x.up);
    const at = (d: number) => up.find((x) => x.d >= d);
    const pre = up.filter((x) => !(x.inR < 10) && x.d < (Number.isNaN(s.liftD) ? 99 : s.liftD));
    const plateau = pre.length ? Math.max(...pre.map((x) => x.ay)) : NaN;
    parts.push(`${k}: yaw@2° ${at(2)?.yawG.toFixed(1)} ay@4° ${at(4)?.ay.toFixed(2)} 4w ${plateau.toFixed(2)} lift ${s.liftUp.toFixed(2)}g@${s.liftD.toFixed(0)}° uF ${s.liftCfF.toFixed(2)} best ${s.best.toFixed(2)} jump ${s.step.toFixed(2)}${s.spun ? ' SPUN' : ''}`);
  }
  console.log(spec.padEnd(24), parts.join(' | '));
}
