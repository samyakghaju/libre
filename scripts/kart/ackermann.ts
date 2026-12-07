import { makeCar, DT } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const D = 180 / Math.PI;
const max = cfg.chassis.maxRoadWheelDeg;
for (const d of [5, 10, 20, 29]) {
  const car = makeCar(cfg);
  car.reset(0, 0, 0, 0.5);
  for (let t = 0; t < 2; t += DT) car.step(DT, { throttle: 0, brake: 0, steer: Math.min(1, t) * d / max });
  const k = (car as any).frontKin;
  console.log(`cmd ${d}°: LF ${(car.wheels[0].steerRad * D).toFixed(1)} RF ${(car.wheels[1].steerRad * D).toFixed(1)} (steering right: RF inside)  drop L ${(k.left.steerHubDropM * 1000).toFixed(1)} R ${(k.right.steerHubDropM * 1000).toFixed(1)} mm`);
}
