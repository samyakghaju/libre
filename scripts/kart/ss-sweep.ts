/** One line per variant from the steady-state curves. npx tsx scripts/kart/ss-sweep.ts <spec> ... */
import { ssCurve } from './ss-curve';
for (const spec of process.argv.slice(2)) {
  const parts: string[] = [];
  for (const k of [30, 50, 70]) {
    const c = ssCurve(spec, k);
    const i = c.findIndex((p) => p.lift > 0.5 || p.spun);
    const before = i > 0 ? c[i - 1] : undefined;
    const after = i >= 0 ? c[i] : undefined;
    const four = c.slice(0, i < 0 ? c.length : i);
    const best4 = Math.max(...four.map((p) => p.ay));
    const three = c.filter((p) => p.lift > 0.5 && !p.spun);
    const best3 = three.length ? Math.max(...three.map((p) => p.ay)) : NaN;
    const sd = Math.max(...c.filter((p) => !p.spun).map((p) => p.sd));
    parts.push(`${k}: yG2 ${c[1].yawG.toFixed(1)} 4w ${best4.toFixed(2)} lift ${before ? `${before.deg}→${after!.deg}°` : '—'}${after?.spun ? ' SPIN' : ''} uF ${before?.useF.toFixed(2) ?? '—'} RR ${before?.inR.toFixed(0) ?? '—'} 3w ${best3.toFixed(2)} sd ${sd.toFixed(2)}`);
  }
  console.log(spec.padEnd(34), parts.join(' | '));
}
