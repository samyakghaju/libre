/** Fixed steer at a held speed: mean, spread and frequency of the wheel loads and lateral g over 3 s after settling.
 *  npx tsx scripts/kart/hop-stats.ts <spec> <kmh> <deg> [<kmh> <deg> ...] */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
const D = 180 / Math.PI;
export function hopStats(spec: string, kmh: number, deg: number) {
  const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
  const car = makeCar(cfg, variant(spec));
  const vs = kmh / 3.6;
  car.reset(0, 0, 0, vs);
  warmTyres(car);
  const q = new THREE.Quaternion();
  const lv = new THREE.Vector3();
  const local = () => lv.copy(car.velocity).applyQuaternion(q.copy(car.quaternion).invert());
  // KART_THR: a fixed pedal after the 4 s settle, as a driver holds it, instead of the speed hold
  const fixedThr = process.env.KART_THR !== undefined ? Number(process.env.KART_THR) : NaN;
  let settled = false;
  const thr = () => (settled && Number.isFinite(fixedThr) ? fixedThr : Math.max(0, Math.min(1, (vs - local().z) * 1.5 + 0.35)));
  const max = cfg.chassis.maxRoadWheelDeg;
  let t = 0;
  for (; t < 4; t += DT) car.step(DT, { throttle: thr(), brake: 0, steer: (Math.min(1, t / 1) * deg) / max });
  settled = true;
  const fz: number[][] = [[], [], [], []];
  const ay: number[] = [];
  let spun = false;
  for (let i = 0; i < 3 / DT; i++) {
    car.step(DT, { throttle: thr(), brake: 0, steer: deg / max });
    const l = local();
    if (Math.abs(Math.atan2(l.x, l.z) * D) > 15) { spun = true; break; }
    car.wheels.forEach((w, k) => fz[k].push(w.fz));
    ay.push((Math.hypot(l.x, l.z) * Math.abs(car.angularVelocity.y)) / 9.81);
  }
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
  const freq = (a: number[]) => { const m = mean(a); let c = 0; for (let i = 1; i < a.length; i++) if ((a[i - 1] - m) * (a[i] - m) < 0) c++; return c / 2 / (a.length * DT); };
  const air = fz.map((a) => a.filter((x) => x < 10).length / Math.max(1, a.length));
  return { ay: mean(ay), aySd: sd(ay), fzMean: fz.map(mean), fzSd: fz.map(sd), air, f: freq(fz[2]), spun, v: Math.hypot(local().x, local().z) * 3.6 };
}
if (process.argv[1]?.endsWith('hop-stats.ts')) {
  const [spec, ...rest] = process.argv.slice(2);
  for (let i = 0; i < rest.length; i += 2) {
    const s = hopStats(spec, Number(rest[i]), Number(rest[i + 1]));
    const r = (a: number[], d = 0) => a.map((x) => x.toFixed(d).padStart(4)).join(' ');
    console.log(`${spec} ${rest[i]} km/h δ${rest[i + 1]}°: ay ${s.ay.toFixed(2)}±${s.aySd.toFixed(2)} g | Fz ${r(s.fzMean)} ± ${r(s.fzSd)} | airborne ${r(s.air.map((x) => x * 100))} % | LR ${s.f.toFixed(1)} Hz${s.spun ? ' SPUN' : ''}`);
  }
}
