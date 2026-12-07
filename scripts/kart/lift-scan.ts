/** Fine steer scan through the lift: the g at 200 N, at 100 N and once lifted on the inside rear, and the steer between.
 *  npx tsx scripts/kart/lift-scan.ts <spec> ... */
import { ssPoint } from './ss-curve';
for (const spec of process.argv.slice(2)) {
  const parts: string[] = [];
  for (const [k, d0, d1] of [[30, 6, 24], [50, 4, 16], [70, 3, 13]] as const) {
    let at200: any, at100: any, lifted: any, prev: any, maxJump = 0, spin = false;
    for (let d = d0; d <= d1 + 1e-6; d += 0.5) {
      const p = ssPoint(spec, k, d);
      if (p.spun) { spin = true; break; }
      if (!at200 && p.inR < 200) at200 = p;
      if (!at100 && p.inR < 100) at100 = p;
      if (!lifted && p.lift > 0.8) lifted = p;
      if (prev) maxJump = Math.max(maxJump, p.ay - prev.ay);
      prev = p;
      if (lifted && d > lifted.deg + 1) break;
    }
    const f = (p: any) => (p ? `${p.ay.toFixed(2)}g@${p.deg}°` : '—');
    parts.push(`${k}: RR<200 ${f(at200)} <100 ${f(at100)} up ${f(lifted)} uF ${at200?.useF.toFixed(2) ?? '—'} jump/0.5° ${maxJump.toFixed(2)}${spin ? ' SPIN' : ''}`);
  }
  console.log(spec.padEnd(36), parts.join(' | '));
}
