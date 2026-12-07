import * as THREE from "three";
import { scalePointsWithRender } from "./point-scale";
import type { CarTelemetry } from "@/types/f1";
import { newSpawn, type GpuParticleSink } from "./gpu-particles-gpu";
import { fxTest } from "./fx-test";

const SPARK_COUNT = 48;
const SPARKS_PER_S = 120;
/** Where the plank scrapes: this far behind the car's centre (m) */
const EMIT_BEHIND_M = 1.9;

/** The car the sparks come from: its pose, forward speed and what it is touching */
export interface SparkingCar {
  worldPosition: THREE.Vector3;
  worldQuaternion: THREE.Quaternion;
  vxMs: number;
  telemetry: Pick<CarTelemetry, "speedKmh" | "verticalG" | "onKerbLeft" | "onKerbRight">;
  /** Its wheels (FR, FL, RR, RL): the road's height under the rear ones (Ultra's sparks bounce off it) */
  wheels?: readonly { readonly zRoad: number }[];
}

/**
 * Titanium skid-block sparks from under a car's floor: thrown off while it bottoms out at speed (over 280 km/h
 * under more than 1.15 g of vertical load) or rides a kerb.
 */
export class FloorSparks {
  readonly points: THREE.Points;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positions = new Float32Array(SPARK_COUNT * 3);
  private readonly velocities = Array.from({ length: SPARK_COUNT }, () => new THREE.Vector3());
  private readonly lives = new Float32Array(SPARK_COUNT);
  private next = 0;
  /** Sparks owed to the emitter, so the rate is per second rather than per rendered frame */
  private owed = 0;
  private readonly fwd = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  /**
   * Ultra's GPU particles (gpu-particles-gpu.ts), or null: the sparks go there instead (more of them, bouncing off the
   * road, glowing), and this pool runs dry
   */
  gpuSink: GpuParticleSink | null = null;
  private readonly gpuSpawn = newSpawn();
  /** Whether the car scraped this frame, and where (the plank's contact on the road): Ultra lights the road there */
  scraping = false;
  readonly contact = new THREE.Vector3();

  constructor() {
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.points = new THREE.Points(
      this.geometry,
      scalePointsWithRender(new THREE.PointsMaterial({ color: 0xfbbf24, size: 0.22, transparent: true, opacity: 0.9 }))
    );
  }

  /** Emits from `car` when it is scraping (null: nothing emits) and moves the sparks already in the air */
  update(dt: number, car: SparkingCar | null): void {
    const t = car?.telemetry;
    // `?fxtest=sparks`: the plank scrapes whatever the car does (fx-test.ts)
    const scraping = !!t && ((t.speedKmh > 280 && (t.verticalG ?? 1.0) > 1.15) || t.onKerbLeft || t.onKerbRight || fxTest("sparks"));
    this.scraping = !!car && scraping;
    if (car && scraping) {
      const forward = this.fwd.set(0, 0, 1).applyQuaternion(car.worldQuaternion);
      const right = this.right.set(-1, 0, 0).applyQuaternion(car.worldQuaternion);
      this.contact.copy(car.worldPosition).addScaledVector(forward, -EMIT_BEHIND_M);
      // Ultra's GPU takes them all; this pool runs dry
      this.owed = this.gpuSink ? 0 : Math.min(SPARK_COUNT, this.owed + dt * SPARKS_PER_S);
      for (; this.owed >= 1; this.owed--) {
        const idx = this.next % SPARK_COUNT;
        this.next++;
        const side = (Math.random() - 0.5) * 0.7;
        const p = car.worldPosition;
        this.positions[idx * 3] = p.x - forward.x * EMIT_BEHIND_M + right.x * side;
        this.positions[idx * 3 + 1] = p.y - forward.y * EMIT_BEHIND_M + right.y * side + 0.08;
        this.positions[idx * 3 + 2] = p.z - forward.z * EMIT_BEHIND_M + right.z * side;
        const v = this.velocities[idx].copy(forward).multiplyScalar(-car.vxMs * 0.35);
        v.x += (Math.random() - 0.5) * 6;
        v.y += 1.8 + Math.random() * 3.5;
        v.z += (Math.random() - 0.5) * 6;
        this.lives[idx] = 0.25 + Math.random() * 0.2;
      }
      const sink = this.gpuSink;
      if (sink) this.emitGpu(sink, car, forward, right, dt);
    } else {
      this.owed = 0;
    }

    for (let i = 0; i < SPARK_COUNT; i++) {
      if (this.lives[i] > 0) {
        this.lives[i] -= dt;
        this.positions[i * 3] += this.velocities[i].x * dt;
        this.positions[i * 3 + 1] += this.velocities[i].y * dt;
        this.positions[i * 3 + 2] += this.velocities[i].z * dt;
        this.velocities[i].y -= 9.81 * dt;
      } else {
        this.positions[i * 3 + 1] = -999;
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
  }

  private gpuOwed = 0;

  /** Ultra: titanium sparks on the GPU, white-hot and cooling to red, skipping off the road behind the car */
  private emitGpu(sink: GpuParticleSink, car: SparkingCar, forward: THREE.Vector3, right: THREE.Vector3, dt: number): void {
    this.gpuOwed = Math.min(SPARK_COUNT, this.gpuOwed + dt * SPARKS_PER_S);
    const g = this.gpuSpawn;
    const p = car.worldPosition;
    // The plank rides just above the road (the car's origin sits higher, inside its body)
    const w = car.wheels;
    const road = w && w.length >= 4 ? 0.5 * (w[2].zRoad + w[3].zRoad) : p.y;
    for (; this.gpuOwed >= 1; this.gpuOwed--) {
      const side = (Math.random() - 0.5) * 0.7;
      g.x = p.x - forward.x * EMIT_BEHIND_M + right.x * side;
      g.y = road + 0.04;
      g.z = p.z - forward.z * EMIT_BEHIND_M + right.z * side;
      // Dragged along the road: a fifth of the car's speed, so they stream out behind it
      g.vx = forward.x * car.vxMs * 0.2;
      g.vy = 1.2 + Math.random() * 3.2;
      g.vz = forward.z * car.vxMs * 0.2;
      g.ground = road + 0.01;
      g.life = 0.3 + Math.random() * 0.35;
      g.size0 = 0.022;
      g.size1 = 0.016;
      g.alpha = 1;
      g.spin = 0;
      g.spinRate = 0;
      g.glow = 0;
      g.glowFade = 0;
      // White-hot titanium (linear, past 1: the bloom catches it)
      g.r = 9;
      g.g = 6.2;
      g.b = 3.2;
      g.solidLight = 0;
      g.drag = 0.6;
      g.gravity = 9.81;
      g.rise = 0;
      g.bounce = 0.45;
      g.count = sink.thicken.sparks;
      g.posJitter = 0.05;
      g.velJitter = 2.6;
      g.sizeJitter = 0.3;
      sink.spawn("glow", g);
    }
  }

  dispose(): void {
    this.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
