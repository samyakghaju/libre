/**
 * The tyre's five-sample contact patch (`queryContactPatch`, src/lib/sim/f12026-car/ContactPatch.ts) on made-up
 * ground, no circuit or car: the normal it hands the tyre's force law is the ground the tyre rests on.
 *
 * 1. Smooth ground (flat, a 10 % grade, 12 % banking, both at once, a crest on a grade): every sample touches, so the
 *    height and normal are the ground's own at the patch centre, in any heading.
 * 2. A slotted kerb, slots shorter than the patch under the tyre's centre and its fore-aft samples: the tread bridges
 *    them on its edges, so the normal stays within a degree or so of level (a ramp's first 3 mm still counts as
 *    touching) instead of tipping 9.4° into each slot as a plane through all five samples does.
 * 3. A kerb top with the tyre's outer edge over its 40 mm drop: the edge carries nothing, so the normal stays level
 *    while the centre is on the top (a plane through all five samples tips 2.6° toward the drop).
 * 4. The gutter at the foot of a kerb's rise on a 7.5 % climb (Spielberg's Turn 1): the tread edges ride its flanks a
 *    few mm above the centre, and the normal keeps the climb's slope along the road. Read as level, the tyre's damping
 *    took the hub's climb as a lift off the ground and dropped the load by several kN in a flicker.
 *
 *   npx tsx scripts/verify/verify-contact-patch.ts
 */
import { queryContactPatch } from '../../src/lib/sim/f12026-car/ContactPatch';
import { createGroundHit, type GroundHit, type GroundQuery } from '../../src/lib/sim/f12026-car/TrackColliderQuery';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(64)} ${detail}`);
  if (!ok) failures.push(name);
};

/** Height and its gradient over the ground plane (x across, z along) */
type Field = (x: number, z: number) => { h: number; dhdx: number; dhdz: number };

/** A ground answering each point from the field alone, with the field's own normal (a triangle's, on a mesh) */
function fieldGround(f: Field): GroundQuery {
  return {
    query(x: number, z: number, _probeY: number, out: GroundHit): boolean {
      const s = f(x, z);
      const inv = 1 / Math.sqrt(1 + s.dhdx * s.dhdx + s.dhdz * s.dhdz);
      out.height = s.h;
      out.nx = -s.dhdx * inv;
      out.ny = inv;
      out.nz = -s.dhdz * inv;
      return true;
    },
  };
}

/** A small deterministic generator, so a failure replays */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// An LC25 front tyre as VehiclePhysics samples it: R 0.36 m, tread 0.305 m (edges at 42 % of it), ±0.09 m patch
const R0 = 0.36;
const HALF_WIDTH = 0.42 * 0.305;
const HALF_LENGTH = 0.09;
const MAX_SLOPE = Math.tan(0.6);
const hit = createGroundHit();
const probe = (f: Field, x: number, z: number, fwdX = 0, fwdZ = 1, halfLength = HALF_LENGTH) =>
  queryContactPatch(fieldGround(f), x, z, 50, fwdX, fwdZ, halfLength, HALF_WIDTH, R0, MAX_SLOPE, hit);
/** The patch normal's slope (rise over run) along +z and across +x */
const slopeAlong = () => -hit.nz / hit.ny;
const slopeAcross = () => -hit.nx / hit.ny;
const deg = (slope: number) => `${((Math.atan(slope) * 180) / Math.PI).toFixed(2)}°`;

// ---- 1. Smooth ground: the ground's own height and normal
console.log('== Smooth ground');
{
  const cases: [string, Field][] = [
    ['flat', () => ({ h: 0, dhdx: 0, dhdz: 0 })],
    ['10 % grade', (_x, z) => ({ h: 0.1 * z, dhdx: 0, dhdz: 0.1 })],
    ['12 % banking', (x) => ({ h: 0.12 * x, dhdx: 0.12, dhdz: 0 })],
    ['8 % grade on 6 % banking', (x, z) => ({ h: 0.08 * z + 0.06 * x, dhdx: 0.06, dhdz: 0.08 })],
    // a crest of 150 m radius on a 6 % climb: a quadratic, whose centred differences are exact
    ['crest R 150 m on a 6 % climb', (x, z) => ({ h: 0.06 * z - (z * z + 0.3 * x * x) / 300, dhdx: (-0.6 * x) / 300, dhdz: 0.06 - (2 * z) / 300 })],
  ];
  const rnd = rng(17);
  for (const [name, f] of cases) {
    let dh = 0;
    let dn = 0;
    for (let i = 0; i < 4000; i++) {
      const x = (rnd() - 0.5) * 20;
      const z = (rnd() - 0.5) * 20;
      const yaw = rnd() * 2 * Math.PI;
      probe(f, x, z, Math.sin(yaw), Math.cos(yaw), 0.075 + rnd() * 0.06);
      const s = f(x, z);
      const inv = 1 / Math.sqrt(1 + s.dhdx * s.dhdx + s.dhdz * s.dhdz);
      dh = Math.max(dh, Math.abs(hit.height - s.h));
      dn = Math.max(dn, Math.hypot(hit.nx + s.dhdx * inv, hit.ny - inv, hit.nz + s.dhdz * inv));
    }
    check(`${name}: the ground's height and normal`, dh < 1e-9 && dn < 1e-9, `|Δh| ${dh.toExponential(1)} m, |Δn| ${dn.toExponential(1)}`);
  }
}

// ---- 2. Slotted kerb: slots 0.15 m long every 0.30 m with 45° ends, 25 mm deep under the centre, none at the edges
console.log('== Slotted kerb');
{
  const slotted: Field = (x, z) => {
    const D = 0.025 * Math.max(0, 1 - Math.abs(x) / 0.12);
    const dDdx = Math.abs(x) < 0.12 ? (-0.025 * Math.sign(x)) / 0.12 : 0;
    const p = ((z % 0.3) + 0.3) % 0.3;
    if (p < 0.15 || D === 0) return { h: 0, dhdx: 0, dhdz: 0 };
    if (p < 0.15 + D) {
      const t = (p - 0.15) / D;
      return { h: -D * t, dhdx: -dDdx * t, dhdz: -1 };
    }
    if (p > 0.3 - D) {
      const t = (0.3 - p) / D;
      return { h: -D * t, dhdx: -dDdx * t, dhdz: 1 };
    }
    return { h: -D, dhdx: -dDdx, dhdz: 0 };
  };
  let tilt = 0;
  for (let z = 0; z < 0.3; z += 0.0005) {
    probe(slotted, 0, z, 0, 1, 0.0755);
    tilt = Math.max(tilt, Math.hypot(slopeAlong(), slopeAcross()));
  }
  check('the tread bridges the slots: the normal stays near level', tilt < Math.tan((1.5 * Math.PI) / 180), `steepest ${deg(tilt)} over one slot period`);
}

// ---- 3. Kerb top, the outer tread edge over its 40 mm drop
console.log('== Edge over a drop');
{
  const kerbTop: Field = (x) => (x < 0 ? { h: 0.04, dhdx: 0, dhdz: 0 } : { h: 0, dhdx: 0, dhdz: 0 });
  let tilt = 0;
  // the centre on the top, the outer edge (HALF_WIDTH out) past the drop at x = 0
  for (let xc = -0.12; xc <= -0.005; xc += 0.005) {
    probe(kerbTop, xc, 0);
    tilt = Math.max(tilt, Math.abs(slopeAcross()));
  }
  check('the edge past the drop carries nothing: the normal stays level', tilt < 1e-9, `steepest ${deg(tilt)} with the centre on the top`);
}

// ---- 4. A kerb's gutter on a climb: road −4 % toward the kerb, the kerb +10 % for 0.3 m, then flat; 7.5 % along
console.log('== Gutter on a climb');
{
  const GRADE = 0.075;
  const gutter: Field = (x, z) => {
    const c = x < 0 ? { h: -0.04 * x, d: -0.04 } : x < 0.3 ? { h: 0.1 * x, d: 0.1 } : { h: 0.03, d: 0 };
    return { h: c.h + GRADE * z, dhdx: c.d, dhdz: GRADE };
  };
  let worst = 0;
  let bridged = 0;
  for (let xc = -0.3; xc <= 0.5001; xc += 0.005) {
    probe(gutter, xc, 1);
    worst = Math.max(worst, Math.abs(slopeAlong() - GRADE));
    // the tread edges ride the flanks, lifting the tyre off its centre by more than a contact's tolerance
    if (hit.height - gutter(xc, 1).h > 0.003) bridged++;
  }
  check('the tyre spans the gutter on its edges somewhere', bridged > 0, `${bridged} centre positions lifted over 3 mm`);
  check('the normal keeps the climb along the road across it', worst < 1e-9, `largest error ${deg(worst)} against ${deg(GRADE)}`);
}

if (failures.length) {
  console.error(`\n${failures.length} contact patch check(s) failed`);
  process.exit(1);
}
console.log('\nAll contact patch checks passed.');
