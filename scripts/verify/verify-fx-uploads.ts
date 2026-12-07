/**
 * The tyre effects' partial GPU uploads (`src/lib/sim/visual-fx.ts`): the skid-mark ring and the smoke pool send only
 * what changed (`BufferAttribute.addUpdateRange`), so a copy kept the way three's WebGL renderer keeps the GPU's
 * (a full upload when the buffer is made, then only the update ranges, or everything when there are none) must match
 * what is drawn after every frame: the whole ring, through its wrap past the end, and every live smoke slot.
 *
 *   npx tsx scripts/verify/verify-fx-uploads.ts
 */
import * as THREE from 'three';
import { SimVisualFxManager } from '../../src/lib/sim/visual-fx';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(78)} ${detail}`);
  if (!ok) failures.push(name);
};

/** A buffer as the GPU holds it: filled whole when made, then what each upload sends */
class GpuCopy {
  readonly data: Float32Array;
  private version: number;
  /** Floats sent by the last upload, and how many separate ranges they were in */
  lastFloats = 0;
  lastRanges = 0;
  constructor(private readonly attr: THREE.BufferAttribute) {
    this.data = Float32Array.from(attr.array as Float32Array);
    this.version = attr.version;
  }
  /** What the renderer does with the attribute when it next draws (WebGLAttributes.update) */
  upload(): void {
    this.lastFloats = this.lastRanges = 0;
    if (this.attr.version === this.version) return;
    this.version = this.attr.version;
    const src = this.attr.array as Float32Array;
    const ranges = this.attr.updateRanges;
    if (ranges.length === 0) {
      this.data.set(src);
      this.lastFloats = src.length;
      this.lastRanges = 1;
      return;
    }
    // Merged as the renderer merges them: sorted, neighbours and overlaps joined
    const sorted = [...ranges].sort((a, b) => a.start - b.start);
    let end = -2;
    for (const r of sorted) {
      this.data.set(src.subarray(r.start, r.start + r.count), r.start);
      this.lastFloats += r.count;
      if (r.start > end + 1) this.lastRanges++;
      end = Math.max(end, r.start + r.count);
    }
    this.attr.clearUpdateRanges();
  }
  /** Whether the copy matches the attribute over its first `floats` (all of it by default) */
  matches(floats = this.data.length): boolean {
    const src = this.attr.array as Float32Array;
    for (let i = 0; i < floats; i++) if (this.data[i] !== src[i]) return false;
    return true;
  }
}

const fx = new SimVisualFxManager();
fx.setGraphicsQuality('high');
const inner = fx as unknown as { skidGeom: THREE.BufferGeometry; particleMesh: THREE.InstancedMesh; puffAttr: THREE.InstancedBufferAttribute };
const skidPos = new GpuCopy(inner.skidGeom.attributes.position as THREE.BufferAttribute);
const skidCol = new GpuCopy(inner.skidGeom.attributes.color as THREE.BufferAttribute);
const matrices = new GpuCopy(inner.particleMesh.instanceMatrix);
const puffs = new GpuCopy(inner.puffAttr);
const colors = new GpuCopy(inner.particleMesh.instanceColor!);

// Four locked wheels sliding down a dry straight at 30 m/s: a skid quad per wheel and smoke from each, every frame
const SPEED = 30;
const DT = 1 / 60;
const wheel = (x: number, z: number) => ({
  worldPos: new THREE.Vector3(x, 0.33, z),
  zRoad: 0,
  fzN: 4000,
  spinVel: 0,
  combinedSlipNorm: 1.6,
  slideSpeedMs: SPEED,
  lockShare: 1,
  surfaceType: 'asphalt',
});
const wheels = [wheel(-0.8, 1.5), wheel(0.8, 1.5), wheel(-0.8, -1.5), wheel(0.8, -1.5)];
const quat = new THREE.Quaternion();

let skidOk = true;
let smokeOk = true;
let maxSkidFloats = 0;
let wrapFrames = 0;
let smokeFrames = 0;
let liveOnly = true;
let minLive = Infinity;
const FRAMES = 600;
for (let f = 0; f < FRAMES; f++) {
  for (const w of wheels) w.worldPos.z += SPEED * DT;
  // One wheel off the road for a frame: the frames' quads stop lining up with the ring (900 = 4 x 225), so some frame
  // lays quads on both sides of its end
  wheels[3].fzN = f === 10 ? 0 : 4000;
  fx.update(DT, quat, SPEED, wheels as never, [], true);
  for (const c of [skidPos, skidCol, matrices, puffs, colors]) c.upload();
  if (!skidPos.matches() || !skidCol.matches()) skidOk = false;
  maxSkidFloats = Math.max(maxSkidFloats, skidPos.lastFloats);
  if (skidPos.lastRanges === 2) wrapFrames++;
  const live = inner.particleMesh.count;
  if (live > 0) {
    smokeFrames++;
    minLive = Math.min(minLive, live);
    if (matrices.lastFloats !== live * 16 || puffs.lastFloats !== live * 2) liveOnly = false;
    if (!matrices.matches(live * 16) || !puffs.matches(live * 2) || !colors.matches(live * 3)) smokeOk = false;
  }
}
const ringFloats = (inner.skidGeom.attributes.position.array as Float32Array).length;
const quads = (fx as unknown as { skidHead: number }).skidHead;
check('the skid marks wrap round their ring in the run', quads > 900 * 2, `${quads} quads laid`);
check("the GPU's skid ring matches what is drawn after every frame", skidOk);
check('a frame uploads only its new skid quads', maxSkidFloats > 0 && maxSkidFloats <= 4 * 12, `at most ${maxSkidFloats} of ${ringFloats} floats`);
check("a frame across the ring's end uploads its two ends", wrapFrames > 0, `${wrapFrames} frames`);
check("the GPU's smoke matches every live slot after every frame", smokeFrames > 0 && smokeOk, `${smokeFrames} frames with smoke`);
check(
  'a frame uploads the live smoke slots, not the pool',
  liveOnly && minLive < inner.particleMesh.instanceMatrix.count,
  `${minLive}..${inner.particleMesh.instanceMatrix.count} slots`
);

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll fx upload checks passed');
