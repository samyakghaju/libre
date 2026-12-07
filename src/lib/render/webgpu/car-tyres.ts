import * as THREE from "three/webgpu";
import {
  abs,
  acos,
  atan,
  attribute,
  clamp,
  dFdx,
  dFdy,
  diffuseColor,
  dot,
  exp,
  float,
  fwidth,
  length,
  materialRoughness,
  max,
  mix,
  normalGeometry,
  normalLocal,
  positionGeometry,
  pow,
  select,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { registerNodePatch } from "../node-patches";
import { TYRE_LOOK } from "../tyre-look";
import { hookStep } from "./material-hooks";
import { placeholderTexture } from "./placeholder";
import type { F, V2, V3, V4 } from "./world-noise";

/*
 * The car tyres on WebGPU: the contact-patch deformation (tyre-deformation.ts DEFORM_GLSL) and the tyre's printed
 * surfaces, the 2025 wrap (tyre-wrap.ts), the Pirelli sidewall (pirelli-sidewall.ts) and the GT sidewall
 * (gt-tyre-sidewall.ts), the same maths as their GLSL.
 *
 * Every tyre of a kind shares one build: each wheel's own values (its spin, its road, its compound's textures) live in
 * the `{ value }` uniforms the GLSL side writes, and are read per draw through the drawn mesh's material (`object.material`,
 * so the shadow pass, which draws with its own material, reads the same ones). The deformation is the material's
 * `positionNode`, which three's shadow pass takes over too: the cast shadow deforms with the tyre (the GLSL side's
 * customDepthMaterial / customDistanceMaterial).
 */

type Uniforms = Record<string, { value: unknown }>;
type Lookup = WeakMap<THREE.Material, Uniforms>;

/** The stand-ins for the textures read per draw, by uniform name: the real ones' colour space and wrapping */
const STAND_INS: Record<string, [THREE.ColorSpace, THREE.Wrapping]> = {
  uTyreWrapRubber: [THREE.SRGBColorSpace, THREE.RepeatWrapping],
  uTyreWrapArt: [THREE.NoColorSpace, THREE.RepeatWrapping],
  uSidewallMap: [THREE.NoColorSpace, THREE.ClampToEdgeWrapping],
  uGtSwMap: [THREE.SRGBColorSpace, THREE.ClampToEdgeWrapping],
};

/** The drawn object's own value of `name`, from the uniforms its material was patched with */
function perObject<T>(lookup: Lookup, name: string, init: T, type: string): THREE.UniformNode<string, T> {
  return (uniform as unknown as (v: unknown, t: string) => THREE.UniformNode<string, unknown>)(init, type).onObjectUpdate(({ object }) => {
    const u = lookup.get((object as THREE.Mesh).material as THREE.Material);
    return (u ? u[name].value : init) as never;
  }) as unknown as THREE.UniformNode<string, T>;
}

/**
 * The drawn object's own texture `name` (a 1x1 black one until it is in), sampled at `at` (with explicit gradients when
 * given: set before the update, since `grad()` returns a copy of the node without it)
 */
function perObjectTexture(lookup: Lookup, name: string, at: V2, grad?: [V2, V2]): THREE.TextureNode {
  const [colorSpace, wrap] = STAND_INS[name];
  const standIn = placeholderTexture([0, 0, 0, 255], colorSpace, wrap);
  const node = grad ? texture(standIn, at).grad(grad[0], grad[1]) : texture(standIn, at);
  return node.onObjectUpdate(({ object }) => {
    const u = lookup.get((object as THREE.Mesh).material as THREE.Material);
    return (u?.[name].value as THREE.Texture | null) ?? standIn;
  }) as unknown as THREE.TextureNode;
}

/** diffuseColor.rgb = rgb, after the class's setupDiffuseColor (GLSL: after color_fragment) */
const setDiffuseRgb = (rgb: V3) => diffuseColor.assign(vec4(rgb, diffuseColor.a));

// --- tyre-deformation.ts --------------------------------------------------------------------------------------

const deformUniforms: Lookup = new WeakMap();

/** tyreRoadSide: one side of a road profile at u >= 0, (height, slope) */
function roadSide(u: F, ab: V4, end: V2): V2 {
  const k1 = ab.y.div(max(ab.x, 1e-4));
  const k2 = ab.w.sub(ab.y).div(max(ab.z.sub(ab.x), 1e-4));
  const k3 = end.y.sub(ab.w).div(max(end.x.sub(ab.z), 1e-4));
  const r1 = vec2(k1.mul(u), k1);
  const r2 = vec2(ab.y.add(k2.mul(u.sub(ab.x))), k2);
  const r3 = vec2(ab.w.add(k3.mul(u.sub(ab.z))), k3);
  return select(u.lessThanEqual(ab.x), r1, select(u.lessThanEqual(ab.z), r2, select(u.lessThanEqual(end.x), r3, vec2(end.y, 0.0)))) as unknown as V2;
}

/** tyreRoadProfile: the road profile above the plane at carrier coordinate t, (height, slope) */
function roadProfile(t: F, neg: V4, pos: V4, ends: V4): V2 {
  const n = roadSide(t.negate(), neg, ends.xy);
  const p = roadSide(t, pos, ends.zw);
  return select(t.lessThan(0.0), vec2(n.x, n.y.negate()), p) as unknown as V2;
}

/** tyreSafeNormalize */
function safeNormalize(v: V3, fallback: V3): V3 {
  const l2 = dot(v, v);
  return select(l2.greaterThan(1e-12), v.mul(l2.inverseSqrt()), fallback) as unknown as V3;
}

registerNodePatch("tyre-deform", (material, ...args) => {
  const u = args[0] as Uniforms;
  deformUniforms.set(material, u);
  const f = (name: string) => perObject(deformUniforms, name, 0, "float") as unknown as F;
  const v4 = (name: string) => perObject(deformUniforms, name, new THREE.Vector4(), "vec4") as unknown as V4;
  const v3 = (name: string) => perObject(deformUniforms, name, new THREE.Vector3(), "vec3") as unknown as V3;
  const spin = f("uSpinAngle");
  const d = f("uDeflection");
  const R = f("uUnloadedRadius");
  const halfWidth = f("uHalfWidth");
  const plane = v4("uRoadPlane");
  const shear = v3("uShear");
  const patch = v3("uPatch");

  const pos = positionGeometry as unknown as V3;
  const nrm = normalGeometry as unknown as V3;
  const c = spin.cos().toVar();
  const s = spin.sin().toVar();
  // Carrier (non-spinning wheel) frame: Rx(theta) * local
  const p0 = vec3(pos.x, c.mul(pos.y).sub(s.mul(pos.z)), s.mul(pos.y).add(c.mul(pos.z)));
  const n0 = vec3(nrm.x, c.mul(nrm.y).sub(s.mul(nrm.z)), s.mul(nrm.y).add(c.mul(nrm.z)));
  const roadN = plane.xyz.toVar();
  const r = max(length(p0.yz), 1e-6);
  const down = roadN.yz.negate().div(max(length(roadN.yz), 1e-6));
  const ang = acos(clamp(dot(p0.yz, down).div(r), -1.0, 1.0));
  const past = max(ang.sub(patch.x), 0.0).div(patch.y);
  const w = exp(past.mul(past).negate()).toVar();
  const shoulder = smoothstep(0.55, 0.95, abs(p0.x).div(halfWidth));
  const bead = smoothstep(R.mul(0.66), R.mul(0.8), r);
  const tread = smoothstep(R.mul(0.6), R.mul(0.85), r);
  // Carcass shear
  const p1 = p0.add(shear.mul(w.mul(tread))).toVar();
  // Contact-patch flattening along the road normal
  const across = roadProfile(p1.x, v4("uAcrossNeg"), v4("uAcrossPos"), v4("uAcrossEnds")).toVar();
  const along = roadProfile(p1.z, v4("uAlongNeg"), v4("uAlongPos"), v4("uAlongEnds")).toVar();
  const height = dot(roadN, p1).sub(plane.w).sub(across.x).sub(along.x);
  const below = max(height.negate(), 0.0).mul(patch.z).toVar();
  const p2 = p1.add(roadN.mul(below));
  // Sidewall bulge
  const axle = safeNormalize(vec3(1.0, 0.0, 0.0).sub(roadN.mul(roadN.x)), vec3(1.0, 0.0, 0.0));
  const bulge = d.mul(0.8).mul(w).mul(shoulder).mul(bead);
  const p3 = p2.add(axle.mul(select(p2.x.greaterThanEqual(0.0), bulge, bulge.negate()))).toVar();
  // Normals toward the road's across the flattened patch
  const flatAmt = clamp(below.div(max(d, 0.003)), 0.0, 1.0);
  const surfN = safeNormalize(vec3(across.y, 0.0, along.y).sub(roadN), roadN.negate());
  const n1 = safeNormalize(mix(n0, surfN, flatAmt), surfN);
  // Back to mesh-local space: Rx(-theta)
  const outPos = vec3(p3.x, c.mul(p3.y).add(s.mul(p3.z)), s.negate().mul(p3.y).add(c.mul(p3.z)));
  const outNrm = safeNormalize(vec3(n1.x, c.mul(n1.y).add(s.mul(n1.z)), s.negate().mul(n1.y).add(c.mul(n1.z))), nrm);

  const m = material as unknown as { positionNode: THREE.Node | null };
  m.positionNode = outPos;
  // The deformed normal for the lit pass (the shadow pass needs the position only)
  hookStep(material, "setupPosition", { after: () => void normalLocal.assign(outNrm) });
});

// --- tyre-wrap.ts ---------------------------------------------------------------------------------------------

/** The strip's layout (tyre-wrap.ts): its tread edges and the art band, as v */
export interface TyreWrapLayout {
  treadOuter: number;
  treadInner: number;
  artV0: number;
  artV1: number;
  innerToOuter: number;
}

const wrapUniforms: Lookup = new WeakMap();

registerNodePatch("tyre-wrap", (material, ...args) => {
  const [u, layout] = args as [Uniforms, TyreWrapLayout];
  wrapUniforms.set(material, u);
  hookStep(material, "setupDiffuseColor", {
    after: () => {
      const f = (name: string) => perObject(wrapUniforms, name, 0, "float") as unknown as F;
      const outer = f("uTyreWrapOuter");
      const acrossAttr = attribute("tyreAcross", "float") as unknown as F;
      const t = select(outer.greaterThan(0.0), float(1.0).sub(acrossAttr), acrossAttr) as unknown as F;
      const { treadOuter: vo, treadInner: vi } = layout;
      const v = select(
        t.lessThan(1.0 / 3.0),
        t.mul(3.0 * vo),
        select(t.lessThan(2.0 / 3.0), mix(vo, vi, t.mul(3.0).sub(1.0)), mix(vi, 1.0, t.mul(3.0).sub(2.0)))
      ).toVar() as unknown as F;
      const rest = (positionGeometry as unknown as V3).yz.toVar();
      const turn = outer.mul(0.15915494);
      const uu = turn.mul(atan(rest.y, rest.x)).toVar();
      const dx = dFdx(rest);
      const dy = dFdy(rest);
      const r2 = max(dot(rest, rest), 1e-8);
      const gradX = vec2(turn.mul(rest.x.mul(dx.y).sub(rest.y.mul(dx.x))).div(r2), dFdx(v)).toVar();
      const gradY = vec2(turn.mul(rest.x.mul(dy.y).sub(rest.y.mul(dy.x))).div(r2), dFdy(v)).toVar();
      const rubber = perObjectTexture(wrapUniforms, "uTyreWrapRubber", vec2(uu, v) as unknown as V2, [gradX as unknown as V2, gradY as unknown as V2]).rgb;
      // The print on both sidewalls: the inner one mirrored across the tread and round the tyre
      const inner = step(vi, v);
      const sideV = mix(v, float(1.0).sub(v).mul(layout.innerToOuter), inner);
      const sideU = mix(uu, uu.negate(), inner);
      const band = layout.artV1 - layout.artV0;
      const artScale = mix(1.0, layout.innerToOuter, inner).mul(1.0 / band);
      const artV = sideV.sub(layout.artV0).div(band).toVar();
      const art = perObjectTexture(wrapUniforms, "uTyreWrapArt", vec2(sideU, artV) as unknown as V2, [
        vec2(gradX.x, gradX.y.mul(artScale)) as unknown as V2,
        vec2(gradY.x, gradY.y.mul(artScale)) as unknown as V2,
      ]).rg;
      const print = mix(art.r, art.g, f("uTyreWrapCinturato")).mul(step(0.0, artV)).mul(step(artV, 1.0));
      const tint = perObject(wrapUniforms, "uTyreWrapTint", new THREE.Color(), "color") as unknown as V3;
      setDiffuseRgb(mix(diffuseColor.rgb, mix(rubber, tint, print), f("uTyreWrapReady")) as unknown as V3);
    },
  });
});

// --- pirelli-sidewall.ts and gt-tyre-sidewall.ts ------------------------------------------------------------------

const sidewallUniforms: Lookup = new WeakMap();
const gtSidewallUniforms: Lookup = new WeakMap();

/** The sidewall disc's lookup at the rest position: (uv, face weight); `clampT` caps the radius (the GT discs) */
function sidewallUv(fit: V3, clampT: number | null): { uv: V2; face: F } {
  const rest = positionGeometry as unknown as V3;
  const radius = length(rest.yz);
  const t0 = fit.y.add(radius.sub(fit.x).mul(fit.z));
  const t = clampT === null ? t0 : clamp(t0, 0.0, clampT);
  const dir = rest.yz.div(max(radius, 1e-5));
  const side = select(rest.x.greaterThanEqual(0.0), float(1.0), float(-1.0));
  const uv = vec2(side.negate().mul(dir.y), dir.x).mul(t.mul(0.5)).add(0.5) as unknown as V2;
  const face = smoothstep(0.55, 0.8, abs((normalGeometry as unknown as V3).x)) as unknown as F;
  return { uv, face };
}

registerNodePatch("pirelli-sidewall", (material, ...args) => {
  const u = args[0] as Uniforms;
  sidewallUniforms.set(material, u);
  hookStep(material, "setupDiffuseColor", {
    after: () => {
      const f = (name: string) => perObject(sidewallUniforms, name, 0, "float") as unknown as F;
      const fit = perObject(sidewallUniforms, "uSidewallFit", new THREE.Vector3(), "vec3") as unknown as V3;
      const { uv, face } = sidewallUv(fit, null);
      const sw = perObjectTexture(sidewallUniforms, "uSidewallMap", uv).rgb;
      const rubber = pow(sw.r, 2.2);
      const logo = mix(sw.g, sw.b, f("uSidewallWet"));
      const tint = perObject(sidewallUniforms, "uSidewallTint", new THREE.Color(), "color") as unknown as V3;
      const color = mix(vec3(rubber), tint, logo);
      setDiffuseRgb(mix(diffuseColor.rgb, color, face.mul(f("uSidewallReady"))) as unknown as V3);
    },
  });
});

registerNodePatch("gt-tyre-sidewall", (material, ...args) => {
  const u = args[0] as Uniforms;
  gtSidewallUniforms.set(material, u);
  hookStep(material, "setupDiffuseColor", {
    after: () => {
      const fit = perObject(gtSidewallUniforms, "uGtSwFit", new THREE.Vector3(), "vec3") as unknown as V3;
      const { uv, face } = sidewallUv(fit, 0.98);
      const color = perObjectTexture(gtSidewallUniforms, "uGtSwMap", uv).rgb;
      const ready = perObject(gtSidewallUniforms, "uGtSwReady", 0, "float") as unknown as F;
      setDiffuseRgb(mix(diffuseColor.rgb, color, face.mul(ready)) as unknown as V3);
    },
  });
});

// --- tyre-look.ts ---------------------------------------------------------------------------------------------

const lookUniforms: Lookup = new WeakMap();

/** tyreLookHash / tyreLookNoise (tyre-look.ts) */
function lookHash(q: V2): F {
  const p = q.mul(vec2(123.34, 456.21)).fract().toVar();
  p.addAssign(dot(p, p.add(45.32)));
  return p.x.mul(p.y).fract() as unknown as F;
}
function lookNoise(q: V2): F {
  const i = q.floor().toVar();
  const f0 = q.fract();
  const u = f0.mul(f0).mul(f0.mul(-2.0).add(3.0)).toVar();
  const a = mix(lookHash(i), lookHash(i.add(vec2(1.0, 0.0))), u.x);
  const b = mix(lookHash(i.add(vec2(0.0, 1.0))), lookHash(i.add(vec2(1.0, 1.0))), u.x);
  return mix(a, b, u.y) as unknown as F;
}

registerNodePatch("tyre-look", (material, ...args) => {
  const u = args[0] as Uniforms;
  lookUniforms.set(material, u);
  const L = TYRE_LOOK;
  const frame = () => {
    const look = perObject(lookUniforms, "uTyreLook", new THREE.Vector4(), "vec4") as unknown as V4;
    const pickup = perObject(lookUniforms, "uTyrePickup", 0, "float") as unknown as F;
    const fit = perObject(lookUniforms, "uTyreLookFit", new THREE.Vector2(), "vec2") as unknown as V2;
    const p = positionGeometry as unknown as V3;
    const R = fit.x;
    const r = length(p.yz);
    const tread = smoothstep(R.mul(0.86), R.mul(0.92), r)
      .mul(float(1.0).sub(smoothstep(fit.y.mul(0.86), fit.y.mul(0.98), abs(p.x))))
      .toVar();
    const tc = vec2(atan(p.z, p.y).mul(R), p.x).toVar();
    const fw = fwidth(p);
    const near = float(1.0).sub(smoothstep(L.fade[0], L.fade[1], max(fw.x, max(fw.y, fw.z))));
    return { look, pickup, tread, tc, near };
  };
  // The matte: on the roughness the class reads (after any other patch's roughness node)
  hookStep(material, "setupVariants", {
    before: (self) => {
      const { look, tread } = frame();
      const prev = (self.roughnessNode as F | null) ?? (materialRoughness as unknown as F);
      const matte = clamp(look.x.mul(0.8).add(look.y.mul(0.5)), 0.0, 1.0).mul(tread);
      self.roughnessNode = mix(prev, max(prev, L.matteRoughness), matte);
    },
  });
  hookStep(material, "setupDiffuseColor", {
    after: () => {
      const { look, pickup, tread, tc, near } = frame();
      const k = tread.mul(near).toVar();
      const g = lookNoise(tc.mul(vec2(L.grainFreq[0], L.grainFreq[1])));
      const grain = smoothstep(float(1.0).sub(look.z.mul(L.grainCover)), float(1.05).sub(look.z.mul(L.grainCover)), g).mul(step(0.02, look.z));
      const cell = tc.mul(L.blisterCells).toVar();
      const id = cell.floor().toVar();
      const has = step(lookHash(id.add(7.1)), look.w.mul(L.blisterShare));
      const at = vec2(lookHash(id.add(1.3)), lookHash(id.add(4.7))).mul(0.4).add(0.3);
      const dist = length(cell.fract().sub(at)).div(L.blisterRadius).toVar();
      const pit = has.mul(float(1.0).sub(smoothstep(0.55, 1.0, dist)));
      const lip = has.mul(smoothstep(0.7, 1.0, dist)).mul(float(1.0).sub(smoothstep(1.0, 1.25, dist)));
      const sc = tc.mul(L.pickupCells).toVar();
      const sp = sc.floor().toVar();
      const sAt = vec2(lookHash(sp.add(2.9)), lookHash(sp.add(8.3))).mul(0.4).add(0.3);
      const speck = step(lookHash(sp), pickup.mul(L.pickupShare)).mul(
        float(1.0).sub(smoothstep(L.pickupRadius * 0.6, L.pickupRadius, length(sc.fract().sub(sAt))))
      );
      const matte = clamp(look.x.mul(0.8).add(look.y.mul(0.5)), 0.0, 1.0).mul(tread);
      const dark = float(1.0).sub(k.mul(grain.mul(L.grainDark).add(pit.mul(L.blisterDark)).sub(lip.mul(0.25)))).mul(matte.mul(L.dusty).add(1.0));
      setDiffuseRgb(mix(diffuseColor.rgb.mul(dark), vec3(...L.pickupColor), k.mul(speck)) as unknown as V3);
    },
  });
});
