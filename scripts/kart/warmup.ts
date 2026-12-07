import { makeCar, DT } from './probe-kart-feel';
import { KA100_KART_CONFIG } from '../../src/lib/sim/kart/Ka100Config';
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';
import * as THREE from 'three';
// A driver lapping hard: alternate 3 s corners at ~1 g (yaw-rate loop) with 3 s braking/accel straights
const cfg = KA100_KART_CONFIG as unknown as CarPhysicsConfig;
const D = 180 / Math.PI;
const car = makeCar(cfg);
car.reset(0, 0, 0, 15);
const max = cfg.chassis.maxRoadWheelDeg / D;
let integ = 0;
const P = [0, 0, 0, 0], H = [0, 0, 0, 0]; let n = 0;
for (let t = 0; t <= 420; t += DT) {
  const phase = t % 8;
  const v = car.velocity.length();
  let steer = 0, thr = 1, brk = 0;
  if (phase < 4) {
    const want = (phase < 2 ? -1 : 1) * 0.95 * 9.81 / Math.max(5, v);
    const e = want - car.angularVelocity.y;
    integ = Math.max(-max, Math.min(max, integ - e * DT * 0.8));
    steer = Math.max(-max, Math.min(max, integ - 0.25 * e)) / max;
    thr = 0.5;
  } else if (phase < 5) { thr = 0; brk = 0.7; integ = 0; } else { integ = 0; }
  car.step(DT, { throttle: thr, brake: brk, steer });
  car.wheels.forEach((w: any, i) => { P[i] += Math.abs(w.fx * w.slipVelX) + Math.abs(w.fy * w.vy); H[i] += 0.0028 * w.fz * Math.abs(w.vx); }); n++;
  if (Math.abs(t % 30) < DT) console.log(`t ${t.toFixed(0)}s v ${(v * 3.6).toFixed(0)} km/h  surf ${car.wheels.map((w) => w.surfaceTempC.toFixed(0)).join('/')}  core ${car.wheels.map((w) => w.coreTempC.toFixed(0)).join('/')}  psi ${car.wheels.map((w) => (w as any).pressurePsi.toFixed(1)).join('/')}  slipW ${P.map((x) => (x / n).toFixed(0)).join('/')} hystW ${H.map((x) => (x / n).toFixed(0)).join('/')}`);
}
