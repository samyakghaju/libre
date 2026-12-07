/** Straight line on flat ground: wheel-load spread and its frequency, with the throttle held fixed (no controller). */
import { makeCar, warmTyres, DT } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import { SUZUKI_LIANA_CONFIG } from '../../src/lib/sim/road/SuzukiLianaConfig';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
const cars: Record<string, CarPhysicsConfig> = { ka100: KA100_KART_CONFIG as any, liana: SUZUKI_LIANA_CONFIG as any };
const [id = 'ka100', kmh = '20', thr = '0.2'] = process.argv.slice(2);
const car = makeCar(cars[id]);
car.reset(0, 0, 0, Number(kmh) / 3.6);
warmTyres(car);
const fz: number[][] = [[], [], [], []];
const om: number[] = [];
for (let t = 0; t < 4; t += DT) {
  car.step(DT, { throttle: Number(thr), brake: 0, steer: 0 });
  if (t > 1) { car.wheels.forEach((w, k) => fz[k].push(w.fz)); om.push(car.wheels[2].omega); }
}
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const freq = (a: number[]) => { const m = mean(a); let c = 0; for (let i = 1; i < a.length; i++) if ((a[i - 1] - m) * (a[i] - m) < 0) c++; return c / 2 / (a.length * DT); };
console.log(id, kmh, 'thr', thr, 'Fz', fz.map((a) => `${mean(a).toFixed(0)}±${sd(a).toFixed(0)}`).join(' '), 'LR f', freq(fz[2]).toFixed(1), 'Hz; wheel rev', (mean(om) / (2 * Math.PI)).toFixed(1), 'Hz; ω sd', sd(om).toFixed(2), 'v', (car.velocity.length() * 3.6).toFixed(0));
