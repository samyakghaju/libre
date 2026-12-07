import { makeCar, DT } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const max = cfg.chassis.maxRoadWheelDeg;
console.log('road δ°  dropL mm  dropR mm   Fz LF RF LR RR   (rolling 1 m/s)');
for (const d of [0, 2, 5, 10, 15, 20, 25, 29]) {
  const car = makeCar(cfg);
  car.reset(0, 0, 0, 1);
  for (let t = 0; t < 3; t += DT) car.step(DT, { throttle: 0.05, brake: 0, steer: Math.min(1, t / 1) * d / max });
  const k = (car as any).frontKin;
  console.log(String(d).padStart(6), (k.left.steerHubDropM * 1000).toFixed(1).padStart(9), (k.right.steerHubDropM * 1000).toFixed(1).padStart(9), '  ', car.wheels.map((w) => w.fz.toFixed(0).padStart(4)).join(' '));
}
