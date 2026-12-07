/** Kart config variants for the probes, each one change on the last */
import type { CarPhysicsConfig } from '../../src/lib/sim/f12026-car/F12026CarConfig';

type Mod = (c: CarPhysicsConfig) => void;
const tyreF = (c: any) => c.tyreCompounds.PhysicsTyreCompound_Kart_Slick.modelData;
const tyreR = (c: any) => c.tyreCompounds.PhysicsTyreCompound_Kart_Slick.rearOverride.modelData;
const comp = (c: any) => c.tyreCompounds.PhysicsTyreCompound_Kart_Slick;
const G = 9.81;
/** Static wheel loads (N), hub weight included */
export function staticLoads(c: any) {
  const ch = c.chassis;
  const sprung = ch.totalMassKg - 2 * ch.unsprungMassFront - 2 * ch.unsprungMassRear;
  return {
    front: (sprung * G * ch.frontWeightFraction) / 2 + ch.unsprungMassFront * G,
    rear: (sprung * G * (1 - ch.frontWeightFraction)) / 2 + ch.unsprungMassRear * G,
  };
}
/** The hubs' own m·r² about the CG in yaw (the body box leaves them out) */
export function hubYaw(c: any) {
  // About the body's CG (where the equations are taken): frontWeightFraction places it
  const ch = c.chassis;
  const L = ch.wheelbase;
  const a = (1 - ch.frontWeightFraction) * L;
  const b = ch.frontWeightFraction * L;
  return 2 * ch.unsprungMassFront * ((ch.trackWidthFront / 2) ** 2 + a * a) + 2 * ch.unsprungMassRear * ((ch.trackWidthRear / 2) ** 2 + b * b);
}
export const refN: Mod = (c) => {
  const s = staticLoads(c);
  tyreF(c).peakSlipLoadRefN = s.front;
  tyreR(c).peakSlipLoadRefN = s.rear;
};
/** The stated peak at the static load, keeping the data's slope per newton (its gain was against Fz0) */
export const refSlope: Mod = (c) => {
  const s = staticLoads(c);
  for (const [m, fz] of [[tyreF(c), s.front], [tyreR(c), s.rear]] as const) {
    const fz0 = tyreF(c).Fz0 ?? 3000;
    const a = (m.friction_limit_angle * Math.PI) / 180;
    const slope = (Math.tan((1 + (m.peakSlipLoadGain ?? 0)) * a) - Math.tan(a)) / fz0;
    const target = Math.tan(a) + slope * fz;
    m.peakSlipLoadGain = Math.atan(target) / a - 1;
    m.peakSlipLoadRefN = fz;
  }
};
export const refZero: Mod = (c) => {
  const s = staticLoads(c);
  tyreF(c).peakSlipLoadRefN = s.front;
  tyreR(c).peakSlipLoadRefN = s.rear;
  tyreF(c).peakSlipLoadGain = 0;
  tyreR(c).peakSlipLoadGain = 0;
};
export const yawHubs: Mod = (c) => {
  (c.chassis.inertia as any).yaw += hubYaw(c);
};
export const chain = (...m: Mod[]): Mod => (c) => m.forEach((x) => x(c));
/** A '+'-joined spec: yaw, ref (applied last), fwNN (total front %), torNNN (Nm/deg), lsmF/lsmR<x> (long stiffness
 * multiplier), tdNNN (torsion damping ×1000), pkF<deg>, pkR<deg> */
export function variant(spec: string): Mod {
  const toks = spec.split('+').filter((t) => t && t !== 'base');
  const mods: Mod[] = [];
  let ref: Mod | null = null;
  for (const t of toks) {
    let m: RegExpMatchArray | null;
    if (t === 'yaw') mods.push(yawHubs);
    else if (t === 'nodroop') mods.push((c: any) => { c.suspensions.front.droopTravel -= 0.004; c.suspensions.rear.droopTravel -= 0.004; });
    else if (t === 'nodroopR') mods.push((c: any) => { c.suspensions.rear.droopTravel -= 0.004; });
    else if (t === 'cgtot') mods.push((c: any) => {
      const ch = c.chassis;
      const t = c.tyreCompounds.PhysicsTyreCompound_Kart_Slick;
      const rf = t.front.radius, rr = t.rearOverride?.rear?.radius ?? t.rear.radius;
      const sprung = ch.totalMassKg - 2 * ch.unsprungMassFront - 2 * ch.unsprungMassRear;
      ch.cgHeight = (sprung * ch.cgHeight + 2 * ch.unsprungMassFront * rf + 2 * ch.unsprungMassRear * rr) / ch.totalMassKg;
    });
    else if (t === 'hubh') mods.push((c: any) => { c.chassis.unsprungInertiaAtHubs = true; });
    else if ((m = t.match(/^lscap(\d+)(F|R)?$/))) {
      const at = Number(m[1]);
      const which = m[2];
      const cap = (lut: [number, number][]) => {
        // μ at `at` N, interpolated; every lighter point held to it
        let mu = lut[lut.length - 1][1];
        for (let i = 1; i < lut.length; i++) if (lut[i][0] >= at) { const [x0, y0] = lut[i - 1], [x1, y1] = lut[i]; mu = y0 + ((y1 - y0) * (at - x0)) / (x1 - x0); break; }
        return lut.map(([x, y]) => [x, x < at ? Math.min(y, mu) : y] as [number, number]);
      };
      mods.push((c: any) => {
        if (which !== 'R') { tyreF(c).dyCurve = cap(tyreF(c).dyCurve); tyreF(c).dxCurve = cap(tyreF(c).dxCurve); }
        if (which !== 'F') { tyreR(c).dyCurve = cap(tyreR(c).dyCurve); tyreR(c).dxCurve = cap(tyreR(c).dxCurve); }
      });
    }
    // Tyre heat: coolNN scales every cooling path, rcoolNN / rcapNN the rear's cooling / heat capacity against the
    // front's, shsNN the sliding heat's share in the tyre, blkNN the warm start (°C)
    else if ((m = t.match(/^cool(\d+)$/))) { const k = Number(m[1]) / 100; mods.push((c: any) => { const th = comp(c).thermalData; th.surfaceCooling = th.surfaceCooling.map((x: number) => x * k); th.coreCooling = th.coreCooling.map((x: number) => x * k); th.roadConductance = (th.roadConductance ?? 0) * k; }); }
    else if ((m = t.match(/^rcool(\d+)$/))) { const k = Number(m[1]) / 100; mods.push((c: any) => { const th = comp(c).thermalData; const r = (comp(c).rearOverride.thermalData ??= {}); r.surfaceCooling = (r.surfaceCooling ?? th.surfaceCooling).map((x: number) => x * k); r.coreCooling = (r.coreCooling ?? th.coreCooling).map((x: number) => x * k); r.roadConductance = (r.roadConductance ?? th.roadConductance ?? 0) * k; }); }
    else if ((m = t.match(/^rcap(\d+)$/))) { const k = Number(m[1]) / 100; mods.push((c: any) => { const th = comp(c).thermalData; const r = (comp(c).rearOverride.thermalData ??= {}); r.surfaceHeatCapacity = th.surfaceHeatCapacity * k; r.coreHeatCapacity = th.coreHeatCapacity * k; }); }
    else if ((m = t.match(/^cap(\d+)$/))) { const k = Number(m[1]) / 100; mods.push((c: any) => { const th = comp(c).thermalData; th.surfaceHeatCapacity *= k; th.coreHeatCapacity *= k; }); }
    else if ((m = t.match(/^shs(\d+)$/))) { const k = Number(m[1]) / 100; mods.push((c: any) => { comp(c).thermalData.slipHeatShare = k; }); }
    else if ((m = t.match(/^blk(\d+)$/))) { const k = Number(m[1]); mods.push((c: any) => { comp(c).pressureData.blanketC = k; }); }
    else if ((m = t.match(/^bk(\d+)$/))) { const k = Number(m[1]); mods.push((c: any) => { c.brakes.maxTorqueNm = k; }); }
    else if (t === 'boxs') mods.push((c: any) => {
      const ch = c.chassis;
      const k = (ch.totalMassKg - 2 * ch.unsprungMassFront - 2 * ch.unsprungMassRear) / ch.totalMassKg;
      ch.inertia = { pitch: ch.inertia.pitch * k, roll: ch.inertia.roll * k, yaw: ch.inertia.yaw * k };
    });
    else if (t === 'ref') ref = refN;
    else if (t === 'refs') ref = refSlope;
    else if (t === 'ref0') ref = refZero;
    else if (t === 'yawref') { mods.push(yawHubs); ref = refN; }
    else if ((m = t.match(/^fw(\d+)$/))) {
      const frac = Number(m[1]) / 100;
      mods.push((c: any) => {
        const ch = c.chassis;
        const sprung = ch.totalMassKg - 2 * ch.unsprungMassFront - 2 * ch.unsprungMassRear;
        ch.frontWeightFraction = (frac * ch.totalMassKg - 2 * ch.unsprungMassFront) / sprung;
      });
    } else if ((m = t.match(/^tor(\d+)$/))) { const k = Number(m[1]); mods.push((c: any) => { c.chassis.chassisTorsion.torsionalStiffnessNmPerDeg = k; }); }
    else if ((m = t.match(/^td(\d+)$/))) { const k = Number(m[1]) / 1000; mods.push((c: any) => { c.chassis.chassisTorsion.torsionalDampingNmsPerDeg = k; }); }
    else if ((m = t.match(/^lsmR([\d.]+)$/))) { const k = Number(m[1]); mods.push((c: any) => { tyreR(c).longStiffnessMult = k; }); }
    else if ((m = t.match(/^lsmF([\d.]+)$/))) { const k = Number(m[1]); mods.push((c: any) => { tyreF(c).longStiffnessMult = k; }); }
    else if ((m = t.match(/^pkF([\d.]+)$/))) { const k = Number(m[1]); mods.push((c: any) => { tyreF(c).friction_limit_angle = k; }); }
    else if ((m = t.match(/^pkR([\d.]+)$/))) { const k = Number(m[1]); mods.push((c: any) => { tyreR(c).friction_limit_angle = k; }); }
    // vdNNN: the tyres' vertical damping (N·s/m); dmpFNNN / dmpRNNN: the corner dampers' four rates (N·s/m);
    // rlxXNNN / rlxYNNN: the relaxation lengths (mm), front and rear alike
    else if ((m = t.match(/^vd(\d+)$/))) { const k = Number(m[1]); mods.push((c: any) => { tyreF(c).verticalDamping = k; if (tyreR(c).verticalDamping !== undefined) tyreR(c).verticalDamping = k; }); }
    else if ((m = t.match(/^dmp(F|R)(\d+)$/))) { const ax = m[1] === 'F' ? 'front' : 'rear'; const k = Number(m[2]); mods.push((c: any) => { const b = c.suspensions.dampers_controller[ax].base; for (const key of Object.keys(b)) if (typeof b[key] === 'number' && /bump|rebound/i.test(key)) b[key] = k; }); }
    else if ((m = t.match(/^rlx(X|Y)(\d+)$/))) { const key = m[1] === 'X' ? 'relaxationLengthX' : 'relaxationLengthY'; const k = Number(m[2]) / 1000; mods.push((c: any) => { tyreF(c)[key] = k; if (tyreR(c)[key] !== undefined) tyreR(c)[key] = k; }); }
    else if ((m = t.match(/^cg(\d+)$/))) { const k = Number(m[1]) / 1000; mods.push((c: any) => { c.chassis.cgHeight = k; }); }
    else throw new Error(`unknown variant token ${t}`);
  }
  if (ref) mods.push(ref);
  return chain(...mods);
}
export const VARIANTS = new Proxy({} as Record<string, Mod>, { get: (_, k: string) => variant(k) });
