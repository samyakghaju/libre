/** Straight-line stop from 80 km/h at fixed pedal levels: the best mean deceleration to 20 km/h. npx tsx scripts/kart/brake-test.ts <spec> ... */
import * as THREE from 'three';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import { DT, makeCar, warmTyres } from './probe-kart-feel';
import { variant } from './variants';
for (const spec of process.argv.slice(2)) {
  const res: string[] = [];
  let best = { g: 0, p: 0, d: 0, peak: 0 };
  for (const p of [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
    const car = makeCar(KA100_KART_CONFIG as unknown as CarPhysicsConfig, variant(spec));
    car.reset(0, 0, 0, 80 / 3.6);
    warmTyres(car);
    for (let t = 0; t < 0.5; t += DT) car.step(DT, { throttle: 1, brake: 0, steer: 0 });
    const v0 = car.velocity.length();
    let t = 0, dist = 0, peak = 0, prev = v0, yaw = 0;
    while (car.velocity.length() > 20 / 3.6 && t < 10) {
      car.step(DT, { throttle: 0, brake: p, steer: 0 });
      const v = car.velocity.length();
      peak = Math.max(peak, (prev - v) / DT / 9.81);
      prev = v;
      dist += v * DT;
      t += DT;
      yaw = Math.max(yaw, Math.abs(car.angularVelocity.y));
    }
    const g = (v0 - 20 / 3.6) / t / 9.81;
    res.push(`${p}: ${g.toFixed(2)}g`);
    if (g > best.g) best = { g, p, d: dist, peak };
  }
  console.log(spec.padEnd(40), res.join(' '), `| best ${best.g.toFixed(2)} g at ${best.p}, ${best.d.toFixed(1)} m`);
}
