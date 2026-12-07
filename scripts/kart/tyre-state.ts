import { makeCar, DT } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const D = 180 / Math.PI;
const vs = 50 / 3.6;
const car = makeCar(cfg);
car.reset(0, 0, 0, vs);
const max = cfg.chassis.maxRoadWheelDeg / D;
const show = (label: string) => {
  console.log(label);
  for (const w of car.wheels) console.log(`  ${w.name} T ${w.surfaceTempC.toFixed(0)}/${w.coreTempC.toFixed(0)}°C p ${(w as any).pressurePsi?.toFixed(1)} psi  peakα ${(w.peakSlipAngleRad * D).toFixed(2)}°  Cα ${w.corneringStiffness.toFixed(0)} N/rad (${(w.corneringStiffness / Math.max(1, w.fz)).toFixed(1)}/rad)  fz ${w.fz.toFixed(0)}  α ${(w.slipAngleRad * D).toFixed(2)} fy ${w.fy.toFixed(0)}  μ≈${(Math.abs(w.fy) / Math.max(1, w.fz)).toFixed(2)}`);
};
for (let t = 0; t < 2; t += DT) car.step(DT, { throttle: 0.3, brake: 0, steer: (2 / D) / max });
show('start (2 s, 2° steer)');
// warm the tyres: weave hard for 60 s
for (let t = 0; t < 60; t += DT) car.step(DT, { throttle: 0.45, brake: 0, steer: Math.sin(t * 2) * (12 / D) / max });
for (let t = 0; t < 2; t += DT) car.step(DT, { throttle: 0.3, brake: 0, steer: (2 / D) / max });
show('after 60 s weaving');
