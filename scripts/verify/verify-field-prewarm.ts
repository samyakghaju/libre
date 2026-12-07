/**
 * The field's rigs built ahead of the lights (`SimVisualFxManager.prewarmField`, playtest 4 Dec 2026 #11): an online
 * race's launch turns every car see-through for its first seconds, which built a ghost rig per car on the spot at
 * lights out (frames of 0.3 to 2.5 s). On the grid the effects now build what the field will need, one rig every few
 * frames, parked out of sight in the pool the cars take their rigs from:
 *   - a solid rig and a ghost for every car of each model, the ghosts first; nothing the pool, the cars on the road or
 *     the queue already has, so asking again changes nothing;
 *   - one step a frame: a build every FIELD_BUILD_EVERY_FRAMES, a ghost's look a few frames after its build, and once
 *     the session's sweep has patched it, one unseen draw where the player's car is (fully see-through), parked again
 *     the next frame;
 *   - no draw without the player's position; a ghost a car took meanwhile is left to the car, the one being drawn
 *     gets its see-through look back.
 * Node only: the models never attach here, so a rig is its chassis, shadows and wheels.
 *
 *   npx tsx scripts/verify/verify-field-prewarm.ts
 */
import * as THREE from 'three';
import { SimVisualFxManager } from '../../src/lib/sim/visual-fx';
import type { VehicleModelId } from '../../src/types/f1';

let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(92)} ${detail}`);
  if (!ok) failed++;
};

type Rig = { root: THREE.Object3D };
/** What the suite reads and drives inside the manager */
interface Inside {
  frameNo: number;
  playerPosValid: boolean;
  playerPos: THREE.Vector3;
  pool: Map<string, Rig[]>;
  fieldQueue: { vehicle?: VehicleModelId; ghost: boolean }[];
  warmingGhost: { rig: Rig; mats: THREE.Material[] } | null;
  opponentCars: Map<string, { vehicle?: VehicleModelId; ghost: boolean; spare?: unknown }>;
  stepFieldPrewarm(): void;
  createOpponentRig(peer: object): Rig;
}
const make = () => {
  const fx = new SimVisualFxManager();
  return { fx, inside: fx as unknown as Inside };
};
const field = (vehicle: VehicleModelId, n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ vehicle, code: ['KIG', 'MUS', 'NYA', 'RUB', 'HUY', 'ABC', 'DEF'][(from + i) % 7] }));
const order = (inside: Inside) => inside.fieldQueue.map((b) => (b.ghost ? 'G' : 'S')).join('');
/** The see-through materials a rig's meshes wear */
const ghostMats = (rig: Rig) => {
  const out: THREE.Material[] = [];
  rig.root.traverse((o) => {
    const m = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).material : null;
    if (m) for (const x of Array.isArray(m) ? m : [m]) if (x.userData.ghost) out.push(x);
  });
  return out;
};
const parked = (rig: Rig) => !rig.root.visible && rig.root.position.y === -500 && rig.root.userData.lcParked === true;

// 1. What gets asked for
{
  const { fx, inside } = make();
  fx.prewarmField(field('amg-gt3', 3), true);
  check('three AMGs: three ghosts and three solid rigs to build', fx.fieldBuildsPending() === 6, `${fx.fieldBuildsPending()}`);
  check('the ghosts first', order(inside) === 'GGGSSS', order(inside));
  fx.prewarmField(field('amg-gt3', 3), true);
  check('asked again: nothing more', fx.fieldBuildsPending() === 6, `${fx.fieldBuildsPending()}`);
  fx.prewarmField(field('amg-gt3', 4), true);
  check('a fourth car joins: one more of each, its ghost still ahead of the solid rigs', order(inside) === 'GGGGSSSS', order(inside));
  fx.prewarmField([...field('amg-gt3', 4), ...field('bmw-m6-gt3', 2, 4)], true);
  const kinds = inside.fieldQueue.map((b) => `${b.vehicle === 'bmw-m6-gt3' ? 'B' : 'A'}${b.ghost ? 'G' : 'S'}`).join(' ');
  check('a second model: its ghosts join the ghosts, its solid rigs the end', kinds === 'AG AG AG AG BG BG AS AS AS AS BS BS', kinds);
}
{
  const { fx, inside } = make();
  fx.prewarmField(field('amg-gt3', 3), false);
  check('without ghosts (an AI race): only the solid rigs', order(inside) === 'SSS', order(inside));
}
{
  // Cars already on the road: a solid car has its solid rig, a ghost its ghost, a car holding both (spare) has both
  const { fx, inside } = make();
  inside.opponentCars.set('a', { vehicle: 'amg-gt3', ghost: false });
  inside.opponentCars.set('b', { vehicle: 'amg-gt3', ghost: true });
  inside.opponentCars.set('c', { vehicle: 'amg-gt3', ghost: false, spare: {} });
  inside.opponentCars.set('d', { vehicle: 'bmw-m6-gt3', ghost: false });
  fx.prewarmField(field('amg-gt3', 3), true);
  check('cars on the road: their rigs are not built again', order(inside) === 'GS', order(inside));
}

// 2. The steps, one a frame
const run = (fx: SimVisualFxManager, inside: Inside, frames: number, onFrame?: (f: number) => void) => {
  for (let f = 0; f < frames; f++) {
    inside.frameNo++;
    inside.stepFieldPrewarm();
    onFrame?.(inside.frameNo);
    if (!fx.fieldBuildsPending()) return f + 1;
  }
  return -1;
};
{
  const { fx, inside } = make();
  inside.playerPosValid = true;
  inside.playerPos.set(120, 4, -35);
  const added0 = fx.group.children.length;
  fx.prewarmField(field('amg-gt3', 3), true);
  const builds: number[] = [];
  const draws: { frame: number; rig: Rig; atPlayer: boolean; unseen: boolean }[] = [];
  let poolSize = 0;
  let lookBeforeBuildDone = false;
  let twoAtOnce = false;
  let parkedAfterDraw = true;
  let last: Rig | null = null;
  const frames = run(fx, inside, 400, (f) => {
    const size = [...inside.pool.values()].reduce((n, l) => n + l.length, 0);
    if (size > poolSize) builds.push(f);
    poolSize = size;
    if (last) {
      if (!parked(last) || ghostMats(last).some((m) => m.opacity === 0)) parkedAfterDraw = false;
      last = null;
    }
    const w = inside.warmingGhost;
    if (w) {
      if (draws.length && draws[draws.length - 1].frame === f - 1) twoAtOnce = true;
      draws.push({
        frame: f,
        rig: w.rig,
        atPlayer: w.rig.root.position.equals(inside.playerPos) && w.rig.root.visible,
        unseen: w.mats.length > 0 && w.mats.every((m) => m.opacity === 0),
      });
      last = w.rig;
    }
    if (builds.length < 6 && ghostMats((inside.pool.get('amg-gt3:ghost') ?? [])[0] ?? { root: new THREE.Group() }).length) lookBeforeBuildDone = true;
  });
  check('all built, looked and drawn within a few seconds of frames', frames > 0 && frames < 200, `${frames} frames`);
  const gaps = builds.slice(1).map((b, i) => b - builds[i]);
  check('a rig built every few frames, never two in one', builds.length === 6 && gaps.every((g) => g >= 4), `builds at ${builds.join(', ')}`);
  check('a ghost takes its look before the last builds are done', lookBeforeBuildDone);
  check('each ghost drawn once, one a frame', draws.length === 3 && new Set(draws.map((d) => d.rig)).size === 3 && !twoAtOnce, draws.map((d) => d.frame).join(', '));
  check('drawn where the player is, fully see-through', draws.every((d) => d.atPlayer && d.unseen));
  check('the first draw waits for the sweep to patch the look (40 frames)', draws.length > 0 && draws[0].frame - builds[0] >= 3 + 40, `built ${builds[0]}, drawn ${draws[0]?.frame}`);
  check('parked again the next frame, its see-through look back', parkedAfterDraw);
  const ghosts = inside.pool.get('amg-gt3:ghost') ?? [];
  const solids = inside.pool.get('amg-gt3') ?? [];
  check('the pool holds three ghosts and three solid rigs, all parked', ghosts.length === 3 && solids.length === 3 && [...ghosts, ...solids].every(parked));
  check('the ghosts wear their see-through look', ghosts.every((r) => ghostMats(r).length > 0 && ghostMats(r).every((m) => m.opacity > 0 && m.transparent)));
  check('the rigs are in the effects group', fx.group.children.length - added0 >= 6, `${fx.group.children.length - added0} added`);
  fx.prewarmField(field('amg-gt3', 3), true);
  check('asked again once ready: nothing to build', fx.fieldBuildsPending() === 0);
}
{
  // No player position yet (the car not placed): built and looked, never drawn until there is one
  const { fx, inside } = make();
  fx.prewarmField(field('amg-gt3', 2), true);
  run(fx, inside, 200);
  check('no player position: the ghosts wait for their draw', fx.fieldBuildsPending() === 2 && !inside.warmingGhost, `${fx.fieldBuildsPending()} pending`);
  inside.playerPosValid = true;
  const frames = run(fx, inside, 50);
  check('then drawn as soon as there is one', frames > 0 && fx.fieldBuildsPending() === 0, `${frames} frames`);
}
{
  // A car turns ghost while its rig waits for its draw, and another while one is being drawn
  const { fx, inside } = make();
  inside.playerPosValid = true;
  fx.prewarmField(field('amg-gt3', 2), true);
  let drawn = 0;
  run(fx, inside, 200, () => {
    if (inside.warmingGhost) drawn++;
  });
  check('two ghosts drawn in turn', fx.fieldBuildsPending() === 0 && drawn === 2, `${drawn} draws`);
  const { fx: fx2, inside: in2 } = make();
  in2.playerPosValid = true;
  fx2.prewarmField(field('amg-gt3', 2), true);
  const peer = { peerId: 'ai_KIG', driverCode: 'KIG', isAiPeer: true, vehicle: 'amg-gt3', passThrough: true };
  let tookWarm: Rig | null = null;
  let warmMats: THREE.Material[] = [];
  run(fx2, in2, 400, () => {
    if (!tookWarm && in2.warmingGhost) {
      warmMats = in2.warmingGhost.mats;
      // The pool hands out its last rig: make it the one being drawn
      const list = in2.pool.get('amg-gt3:ghost')!;
      const i = list.indexOf(in2.warmingGhost.rig);
      list.push(...list.splice(i, 1));
      tookWarm = in2.createOpponentRig(peer);
    }
  });
  check('a car takes the ghost being drawn: it gets that rig', tookWarm !== null && warmMats.length > 0);
  check('... with its see-through look back, not left invisible', warmMats.every((m) => m.opacity > 0), `${warmMats.map((m) => m.opacity).slice(0, 3).join(', ')}`);
  check('... and the prewarm moves on without it', fx2.fieldBuildsPending() === 0 && !in2.warmingGhost && (tookWarm as Rig | null)?.root.visible === true);
  const { fx: fx3, inside: in3 } = make();
  in3.playerPosValid = true;
  fx3.prewarmField(field('amg-gt3', 2), true);
  // Built and looked, then both handed out before their draw
  run(fx3, in3, 30);
  const took = [in3.createOpponentRig(peer), in3.createOpponentRig(peer)];
  const left = fx3.fieldBuildsPending();
  run(fx3, in3, 100);
  check('ghosts taken before their draw: dropped from the prewarm, never drawn', fx3.fieldBuildsPending() === 0 && took.every((r) => r.root.visible), `${left} pending after taking them`);
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nAll field prewarm checks passed');
