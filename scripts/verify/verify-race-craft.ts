/**
 * Headless checks for the AI's racecraft and race control.
 *
 *   npx tsx scripts/verify/verify-race-craft.ts
 *
 *  1. The judgements: overlap with hysteresis, who owns the corner, a pass that can't get alongside in time, the
 *     side to pass a hazard on, the yellow flag zone
 *  2. Race control: who is at fault in a contact, and what it costs (a penalty when it spun / damaged the other car,
 *     a warning when it didn't)
 *  3. Grid: reversed, the player's slot; a contact judged on the cars at its first touch, before its push
 *  4. A quicker car gets past a slower one on Istanbul Park, cleanly
 *  5. A car stopped on the racing line: the car behind sees the yellow, goes round it, and doesn't hit it
 *  6. A rolling start: the whole field at one speed, and no AI car spins off it; a car held on the road's edge by a bias
 *     keeps a smooth aim where the edge steps (a kerb's allowance)
 *  7. A player who keeps no racecraft (holds the inside, or drives a slow line, and never gives room): an AI car coming
 *     up on it into three corners from three gaps, beside it or in line, doesn't run into it
 */
import { readFileSync } from 'node:fs';
import type { TrackSamplePoint } from '../../src/types/f1';
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import { aiLineOffsetM } from '../../src/lib/sim/speed-profile';
import { F12026CarSim } from '../../src/lib/sim/f12026-car/F12026CarSim';
import { createAmgGt3Sim } from '../../src/lib/sim/gt3/AmgGt3Sim';
import { AiOpponentField, launchReactionS, type FieldIncident } from '../../src/lib/sim/ai-opponents';
import { sampleGrid } from '../../src/lib/sim/ai/ai-track';
import type { AiDrivePlan } from '../../src/lib/sim/ai/drive-plan';
import { chooseAttackSide, chooseDefenseTarget, hazardLine, inYellowZone, overlapNow, ownsCorner, passFeasible } from '../../src/lib/sim/ai-racecraft';
import { COLLISION_PENALTY_S, judgeContact, RaceIncidents } from '../../src/lib/sim/race-incidents';
import { loadGlbGeometry } from '../lib/glb-geometry';
import { hasFile, skipSuiteWithout } from '../lib/hosted-files';

skipSuiteWithout('public/tracks/istanbul_park/track_data.json', 'public/tracks/istanbul_park/istanbul_park.glb');

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(66)} ${detail}`);
  if (!ok) failures.push(name);
};
const f = (v: number, d = 1) => v.toFixed(d);

// ---- 1. Judgements
{
  check('Overlap: alongside within 0.85 car lengths', overlapNow(false, 4.0, 2.5, 5, 1.95) && !overlapNow(false, 4.6, 2.5, 5, 1.95));
  check('Overlap: stays alongside to 1.1 lengths (hysteresis)', overlapNow(true, 5.3, 2.5, 5, 1.95) && !overlapNow(true, 5.8, 2.5, 5, 1.95));
  // Right-hander (inside +), me on the right of the other car
  check('Corner: inside with the nose at its middle owns it', ownsCorner(2.0, 3, 0, 1, 5));
  check('Corner: inside but a car length back does not', !ownsCorner(4.0, 3, 0, 1, 5));
  check('Corner: alongside on the outside does not', !ownsCorner(0, -3, 0, 1, 5));
  check('Pass: on a long straight it can always be tried', passFeasible({ gapM: 30, closingMs: 2, speedMs: 80, distToCornerM: Infinity, brakingZoneM: 0 }));
  check(
    'Pass: 30 m back at 2 m/s closing, corner 150 m away: a lunge',
    !passFeasible({ gapM: 30, closingMs: 2, speedMs: 80, distToCornerM: 150, brakingZoneM: 120 })
  );
  check(
    'Pass: 8 m back at 6 m/s closing, corner 250 m away: on',
    passFeasible({ gapM: 8, closingMs: 6, speedMs: 80, distToCornerM: 250, brakingZoneM: 120 })
  );
  check(
    'Pass: 4 m back at 1 m/s closing, corner 150 m away: on when it brakes 8 m later',
    passFeasible({ gapM: 4, closingMs: 1, speedMs: 80, distToCornerM: 150, brakingZoneM: 120, brakeGainM: 8 }) &&
      !passFeasible({ gapM: 4, closingMs: 1, speedMs: 80, distToCornerM: 150, brakingZoneM: 120 })
  );
  check(
    'Pass: ... but not from 10 m back',
    !passFeasible({ gapM: 10, closingMs: 1, speedMs: 80, distToCornerM: 150, brakingZoneM: 120, brakeGainM: 8 })
  );
  check(
    'Pass: 3 m back at 5 m/s closing at the braking point: a lunge (the closing stops where it brakes)',
    !passFeasible({ gapM: 3, closingMs: 5, speedMs: 80, distToCornerM: 125, brakingZoneM: 120 })
  );
  const hl = hazardLine(-2, 2.5, 6, 1.95);
  check('Hazard: passed on the side with room', hl !== null && hl.latM > 0.5, hl ? `line ${f(hl.latM)} m, room ${f(hl.roomM)} m` : 'blocked');
  check('Hazard: a road blocked across is blocked', hazardLine(0, 5.5, 6, 1.95) === null);
  const offRoad = hazardLine(-18, 3, 6, 1.95, -1);
  check('Hazard: a car stopped off the road draws no one toward it', offRoad !== null && offRoad.latM === -1, offRoad ? `line ${f(offRoad.latM)} m` : 'blocked');
  check('Yellow: 300 m before an incident, not 100 m past it', inYellowZone(1000, 1300, 5000) && !inYellowZone(1400, 1300, 5000));
  check('Yellow: across the line', inYellowZone(4900, 100, 5000));
  // Attacking side: prefers the open inside approaching a corner even when outside has slightly more total room
  check(
    'Attack: prefers the inside approaching a right-hander when the door is open',
    chooseAttackSide({ roomLeftM: 6.5, roomRightM: 5.0, passSpacingM: 2.5, insideSign: 1, distToCornerM: 220, brakingZoneM: 120, myLatM: 0, aheadLatM: 0.5 }) === 1
  );
  check(
    'Attack: switches to outside when the defender closes the inside door',
    chooseAttackSide({ roomLeftM: 7.5, roomRightM: 2.2, passSpacingM: 2.5, insideSign: 1, distToCornerM: 220, brakingZoneM: 120, myLatM: 0, aheadLatM: 3.3 }) === -1
  );
  // Defending: covers the inside into a corner even if attacker fakes outside
  check(
    'Defence: covers the inside into a right-hander (ignores outside dummy)',
    chooseDefenseTarget({ lineLatM: 0, myLatM: 0, attackerLatM: -2.0, halfRoadM: 6, insideSign: 1, defendReachM: 2.9, defendStrength: 0.8, onStartLane: false }) > 2.0
  );
}

// ---- 2. Race control
{
  const contact = (o: Partial<Extract<FieldIncident, { kind: 'contact' }>>): Extract<FieldIncident, { kind: 'contact' }> => ({
    kind: 'contact',
    a: 'YOU',
    b: 'MUS',
    aIsPlayer: true,
    bIsPlayer: false,
    impactMs: 5,
    dsM: 4.6,
    aLatM: 0,
    bLatM: 0.3,
    aLatSpeedMs: 0,
    bLatSpeedMs: 0,
    aBraking: true,
    bBraking: true,
    s: 500,
    ...o,
  });
  check('Fault: hit from behind, in line → the car behind', judgeContact(contact({})).atFault === 'a');
  check('Fault: alongside, one car moves across → that car', judgeContact(contact({ dsM: 1, aLatM: 0, bLatM: 2.2, bLatSpeedMs: -1.8 })).atFault === 'b');
  check('Fault: alongside, both drift together → racing incident', judgeContact(contact({ dsM: 1, aLatM: 0, bLatM: 2.2, aLatSpeedMs: 0.9, bLatSpeedMs: -0.9 })).atFault === null);
  // Who moved into whom is the closing speed between the two cars, from before the contact's push (the field's first
  // touch), and the car that did the closing
  {
    const verdict = (o: Partial<Extract<FieldIncident, { kind: 'contact' }>>) => {
      const j = judgeContact(contact(o));
      return `${j.atFault ?? '-'} ${j.reason}`;
    };
    // The video (24 Nov): the player holds a straight line along the left edge, the AI car alongside drifts left into it
    const video = verdict({ a: 'YOU', b: 'KIG', dsM: 1.5, aLatM: -3.5, bLatM: -1.6, aLatSpeedMs: 0, bLatSpeedMs: -1.2 });
    check('Fault: an AI car drifts into a car holding its line alongside → the AI car', video === 'b Moved into a car alongside', video);
    // The probe: two short cars turning in together at 2 m/s, the car behind into the one ahead 0.5 m off its centre,
    // 3.0-4.2 m apart (nose to tail for a Liana, a Scirocco or an M1): the car behind, either side
    const probe: string[] = [];
    for (const dsM of [3.0, 3.6, 4.2]) for (const side of [-1, 1]) for (const v of [-2, 2]) probe.push(verdict({ dsM, aLatM: 0, bLatM: 0.5 * side, aLatSpeedMs: v, bLatSpeedMs: v }));
    check('Fault: turning in together, nose to tail 0.5 m off → the car behind', probe.every((p) => p === 'a Hit the car ahead'), [...new Set(probe)].join(', '));
    // ... and turning in together alongside: no one moved into anyone however fast both cross the road
    const together = verdict({ dsM: 1.2, aLatM: 0, bLatM: 1.9, aLatSpeedMs: 2.5, bLatSpeedMs: 2.5 });
    check('Fault: alongside, turning in together at 2.5 m/s → racing incident', together === '- Racing incident', together);
    // The player drifts into an AI car holding its line
    const player = verdict({ a: 'KIG', b: 'YOU', aIsPlayer: false, bIsPlayer: true, dsM: 1.0, aLatM: 2.0, bLatM: 0, aLatSpeedMs: 0.1, bLatSpeedMs: 1.3 });
    check('Fault: the player drifts into an AI car alongside → the player', player === 'b Moved into a car alongside', player);
    // Side-by-side wobble: a few tenths each way is nobody's move, nor is a gap closing at 0.5 m/s with both drifting
    const wobble = [
      verdict({ dsM: 1, aLatM: 0, bLatM: 1.9, aLatSpeedMs: 0.6, bLatSpeedMs: 0 }),
      verdict({ dsM: 1, aLatM: 0, bLatM: 1.9, aLatSpeedMs: 0.4, bLatSpeedMs: -0.3 }),
      verdict({ dsM: 1, aLatM: 0, bLatM: 1.9, aLatSpeedMs: 1.5, bLatSpeedMs: 1.0 }),
    ];
    check('Fault: side-by-side wobble, or a slow close while both drift → racing incident', wobble.every((w) => w === '- Racing incident'), wobble.join(', '));
  }

  const rc = new RaceIncidents('YOU');
  rc.update(10, [contact({})], false);
  rc.update(10.5, [{ kind: 'spin', code: 'MUS', isPlayer: false, s: 510 }], false);
  rc.update(13.5, [], false);
  check('Penalty: a rear-end that spins the other car costs 5 s', rc.penaltyOf('YOU') === COLLISION_PENALTY_S, `${rc.penaltyOf('YOU')} s`);
  check('Penalty: ... and race control says so', rc.messages.some((m) => m.kind === 'penalty' && m.player));
  const rc2 = new RaceIncidents('YOU');
  rc2.update(10, [contact({ impactMs: 4 })], false);
  rc2.update(13.5, [], false);
  check('Warning: the same contact with no consequence is a warning', rc2.penaltyOf('YOU') === 0 && rc2.playerContactWarnings === 1);
  const rc3 = new RaceIncidents('YOU');
  rc3.update(10, [contact({ a: 'RUB', b: 'MUS', aIsPlayer: false })], false);
  rc3.update(10.2, [{ kind: 'damage', code: 'MUS', isPlayer: false, source: 'car', report: { severity: 0.4, zone: 'rear', puncture: false, terminal: false } }], false);
  rc3.update(13.5, [], false);
  check('AI at fault: penalised and races with more caution', rc3.penaltyOf('RUB') === COLLISION_PENALTY_S && rc3.cautionOf('RUB', 20) > 0);
  // An AI car at fault against the player, with no consequence: a named warning on the player's feed, not "no
  // further action"; the same between two AI cars posts nothing for the player
  const rc5 = new RaceIncidents('YOU');
  rc5.update(10, [contact({ a: 'KIG', b: 'YOU', aIsPlayer: false, bIsPlayer: true, impactMs: 4 })], false);
  rc5.update(13.5, [], false);
  const aiWarn = rc5.messages.find((m) => m.kind === 'warning');
  check(
    'Warning: an AI car at fault against the player is named on the feed',
    aiWarn?.text === 'KIG · Warning' && aiWarn.detail === 'Contact with YOU · hit the car ahead' && aiWarn.player && !rc5.messages.some((m) => m.kind === 'nfa'),
    aiWarn ? `${aiWarn.text} / ${aiWarn.detail}` : rc5.messages.map((m) => m.text).join(', ')
  );
  check('Warning: ... no penalty, no warning counted for the player', rc5.penaltyOf('KIG') === 0 && rc5.playerContactWarnings === 0);
  const rc6 = new RaceIncidents('YOU');
  rc6.update(10, [contact({ a: 'KIG', b: 'MUS', aIsPlayer: false, impactMs: 4 })], false);
  rc6.update(13.5, [], false);
  check('Warning: an AI car at fault against another AI car: nothing on the player\'s feed', !rc6.messages.some((m) => m.player), rc6.messages.map((m) => m.text).join(', '));
  const rc4 = new RaceIncidents('YOU');
  rc4.update(10, [], true);
  check('Yellow: shown when the player comes up on an incident', rc4.messages.some((m) => m.kind === 'yellow'));
}

// ---- Track for the driving checks
setActiveTrack('istanbul_park', JSON.parse(readFileSync('public/tracks/istanbul_park/track_data.json', 'utf8')) as RawTrackJson);
const track = getActiveTrackData(1200);
const root = loadGlbGeometry(`public${track.meshUrl}`);
/** Where the back straight starts, near Turn 11 (it runs to Turn 12 at 4751 m) */
const BACK_STRAIGHT_M = 4166;
const DT = 1 / 120;

// ---- 3. Grid
{
  const player = new F12026CarSim(track, root);
  const drivers = [
    { code: 'AAA', teamColorHex: '#fff', pace: 0.97 },
    { code: 'BBB', teamColorHex: '#fff', pace: 0.96 },
    { code: 'CCC', teamColorHex: '#fff', pace: 0.95 },
  ];
  const field = new AiOpponentField(track, player, drivers, undefined, { gridOrder: 'reversed', playerGrid: 'front', learning: false, seed: 1 });
  field.startRace(true);
  const grid = field.report().cars.map((c) => [c.code, c.gridPos] as const);
  const slot = (code: string) => grid.find(([c]) => c === code)?.[1];
  check('Grid: the player on pole when asked', slot('YOU') === 1, grid.map(([c, g]) => `${c} P${g}`).join(' '));
  check('Grid: reversed puts the slowest AI first', (slot('CCC') ?? 0) < (slot('BBB') ?? 0) && (slot('BBB') ?? 0) < (slot('AAA') ?? 0));
}

// ---- 3b. A contact is judged on the cars as they were at its first touch, before the contact's push. The video (24 Nov):
// the player holds a line along the left edge, an AI car alongside drifts left into it. Scripted across the road (each
// car's speed across it set every frame) so only the field's contact handling is under test
{
  const DT_C = 1 / 120;
  const lateralOf = (c: F12026CarSim) => {
    const b = track.getSampleAtDistance(c.sMeters).binormal;
    const bl = Math.hypot(b.x, b.z) || 1;
    return { x: b.x / bl, z: b.z / bl, v: (c.worldVelocity.x * b.x + c.worldVelocity.z * b.z) / bl };
  };
  /** Sets a car's speed across the road (m/s, + right), along it unchanged */
  const setLateral = (c: F12026CarSim, v: number) => {
    const b = lateralOf(c);
    c.applyRigidBodyCollision(0, 0, b.x * (v - b.v), b.z * (v - b.v), 0);
  };
  /**
   * The player at -3.5 m, KIG `dsM` ahead at -1.2 m, both at 50 m/s on the back straight; until the first touch each
   * crosses the road at its `before` speed, after it at its `after` speed. Race control's verdict on the contact (the
   * first report it judges, at 1.5 m/s or more): the car at fault and why
   */
  const scripted = (dsM: number, before: { you: number; kig: number }, after: { you: number; kig: number }) => {
    const player = new F12026CarSim(track, root);
    const field = new AiOpponentField(track, player, [{ code: 'KIG', teamColorHex: '#fff', pace: 0.97 }], undefined, { seed: 3, learning: false });
    field.startRace(false);
    const kig = field.carInfo('KIG')!.sim as F12026CarSim;
    const inner = field as unknown as { resolveContacts(): void; raceTimeS: number };
    player.teleportToDistance(BACK_STRAIGHT_M + 100, 50, -3.5);
    kig.teleportToDistance(BACK_STRAIGHT_M + 100 + dsM, 50, -1.2);
    let touched = false;
    let judged = 'no contact judged';
    for (let i = 0; i < 120; i++) {
      const v = touched ? after : before;
      setLateral(player, v.you);
      setLateral(kig, v.kig);
      player.lateralOffsetM += v.you * DT_C;
      kig.lateralOffsetM += v.kig * DT_C;
      inner.raceTimeS += DT_C;
      field.incidents.length = 0;
      inner.resolveContacts();
      for (const c of field.incidents) {
        if (c.kind !== 'contact') continue;
        touched = true;
        if (c.impactMs < 1.5 || judged !== 'no contact judged') continue;
        const j = judgeContact(c);
        judged = `${j.atFault === 'a' ? c.a : j.atFault === 'b' ? c.b : '-'} ${j.reason}`;
      }
    }
    return judged;
  };
  // KIG drifts in at 2 m/s and hits hard enough to be judged at the first touch; the contact pushes both left
  const single = scripted(1.5, { you: 0, kig: -2 }, { you: 0, kig: -2 });
  check('First touch: an AI car drifts into the player holding its line → the AI car', single === 'KIG Moved into a car alongside', single);
  // KIG drifts in at 1 m/s (a touch too light to judge), the player is knocked aside and steers back onto its line at
  // 2.4 m/s while KIG holds: the harder touch that is judged comes 30 ms later, the player moving across, KIG not. Judged
  // on the speeds after the first touch's push this was the player's fault
  const bounce = scripted(1.5, { you: 0, kig: -1 }, { you: 2.4, kig: 0 });
  check('First touch: ... and when the player comes back across into it → still the AI car', bounce === 'KIG Moved into a car alongside', bounce);
  // The player drifts into KIG holding its line
  const mine = scripted(1.5, { you: 2, kig: 0 }, { you: 2, kig: 0 });
  check('First touch: the player drifts into an AI car holding its line → the player', mine === 'YOU Moved into a car alongside', mine);
}

// ---- 4. A quicker car gets by
// Four races from different seeds: where and when the quicker car closes up differs from one to the next, and so does
// whether its tow ends at a braking zone. It gets by in most, and a race with a hard contact is the exception: in one
// seed in eight the car behind sits a car length off the gearbox down a straight and nudges the leader when he brakes.
// The quicker car gets by on the tow and the brakes: it runs past its plan's top speed in the slower car's wake, pulls
// out with that speed, and brakes later. Held at its top speed (and 2 % under it in dirty air) it sat behind for laps
{
  const results: string[] = [];
  let passes = 0;
  let racesWithContact = 0;
  let spins = 0;
  for (const seed of [4, 5, 6, 7]) {
    const field = new AiOpponentField(
      track,
      new F12026CarSim(track, root),
      [
        { code: 'SLO', teamColorHex: '#fff', pace: 0.945 },
        { code: 'FST', teamColorHex: '#fff', pace: 0.975, aggression: 0.2 },
      ],
      undefined,
      { seed, spectate: true, learning: false, gridOrder: 'reversed' }
    );
    field.raceLaps = 3;
    field.startRace(false);
    let passedAtS: number | null = null;
    let hardContacts = 0;
    for (let t = 0; t < 260 && passedAtS === null; t += DT) {
      field.update(DT);
      for (const i of field.incidents) if (i.kind === 'contact' && i.impactMs > 2) hardContacts++;
      if (field.status().standings[0]?.driverCode === 'FST' && t > 1) passedAtS = t;
    }
    if (passedAtS !== null) passes++;
    if (hardContacts > 0) racesWithContact++;
    spins += (field.carInfo('SLO')?.stats.spins ?? 0) + (field.carInfo('FST')?.stats.spins ?? 0);
    results.push(passedAtS !== null ? `${f(passedAtS)} s` : `no pass (${hardContacts} hard contacts)`);
  }
  check('Duel: a car 3 % quicker gets past within two laps, in 3 races of 4', passes >= 3, results.join(', '));
  check('Duel: ... a hard contact in one race at most, no spins', racesWithContact <= 1 && spins === 0, `${racesWithContact} race(s) with a hard contact, ${spins} spins`);
}

// ---- 5. A car stopped on the racing line
{
  const field = new AiOpponentField(
    track,
    new F12026CarSim(track, root),
    [
      { code: 'STP', teamColorHex: '#fff', pace: 0.95 },
      { code: 'RUN', teamColorHex: '#fff', pace: 0.95 },
    ],
    undefined,
    { seed: 2, spectate: true, learning: false, damage: 'full' }
  );
  field.raceLaps = 3;
  field.startRace(false);
  for (let t = 0; t < 12; t += DT) field.update(DT);
  const stp = field.carInfo('STP')!;
  const run = field.carInfo('RUN')!;
  // The running car on the back straight at speed, the stopped one on its line 400 m up the road, out of the race
  run.sim.teleportToDistance(BACK_STRAIGHT_M + 80, 70, 0.5);
  stp.sim.teleportToDistance(BACK_STRAIGHT_M + 480, 0, 0.5);
  stp.damage.registerImpact({ localX: 0, localZ: 2.5, speedMs: 60, source: 'wall' });
  let yellowSeen = false;
  let hit = false;
  let minClear = Infinity;
  let passed = false;
  const L = track.totalLengthM;
  // (carInfo is a snapshot: read the state again each time)
  const stpNow = () => field.carInfo('STP')!;
  let doubleSeen = false;
  let paceUnderDouble = Infinity;
  let aidsLocked = false;
  for (let t = 0; t < 30 && !passed; t += DT) {
    field.update(DT);
    for (const i of field.incidents) if (i.kind === 'contact') hit = true;
    if (field.underYellow(run.sim.sMeters)) yellowSeen = true;
    if (field.yellowLevelAt(run.sim.sMeters) === 2) {
      doubleSeen = true;
      paceUnderDouble = Math.min(paceUnderDouble, run.sim.aiPaceScale ?? Infinity);
      aidsLocked ||= field.aidsLockedFor(run.sim);
    }
    const ds = ((stp.sim.sMeters - run.sim.sMeters + L * 1.5) % L) - L / 2;
    if (Math.abs(ds) < 5) minClear = Math.min(minClear, Math.abs(stp.sim.lateralOffsetM - run.sim.lateralOffsetM));
    if (ds < -30) passed = true;
  }
  check('Stopped car: the car behind is shown the yellow', yellowSeen);
  check('Stopped car on the road: a double yellow', doubleSeen);
  check('Double yellow: the car behind lifts to 72 % pace or less', paceUnderDouble <= 0.72 * 1.03 + 1e-9, `${f(paceUnderDouble, 3)}`);
  check('Yellow zone: the overtaking aids are closed (open-wheel rules)', aidsLocked);
  field.lockAidsInYellow = false;
  check('… and open under rules that leave them be', !field.aidsLockedFor(run.sim));
  check('Stopped car: it goes round, not into it', passed && !hit, `${passed ? 'passed' : 'not past'}, lateral clearance ${f(minClear)} m${hit ? ', HIT' : ''}`);
  check('Stopped car: retired and classified DNF', stpNow().retired && !!field.status().standings.find((e) => e.driverCode === 'STP')?.retired);
}

// ---- Launch: reaction times like a real grid's, and off the line as quick as a flat-out launch
{
  check('Launch: an alien reacts in 0.12-0.22 s', launchReactionS(100, 0, 0.99) >= 0.119 && launchReactionS(100, 1, 0.99) <= 0.221, `${f(launchReactionS(100, 0, 0.99), 2)}-${f(launchReactionS(100, 1, 0.99), 2)} s`);
  check('Launch: a rookie reacts in 0.25-0.35 s', launchReactionS(0, 0, 0.99) >= 0.249 && launchReactionS(0, 1, 0.99) <= 0.351, `${f(launchReactionS(0, 0, 0.99), 2)}-${f(launchReactionS(0, 1, 0.99), 2)} s`);
  const bogRate = (skill: number) => {
    let n = 0;
    for (let i = 0; i < 1000; i++) if (launchReactionS(skill, 0.5, (i + 0.5) / 1000) > launchReactionS(skill, 0.5, 0.999) + 0.1) n++;
    return n / 1000;
  };
  check('Launch: bogged starts are rare for an alien, commoner for a rookie', bogRate(100) < 0.06 && bogRate(0) > 0.12, `${f(100 * bogRate(100), 0)} % / ${f(100 * bogRate(0), 0)} %`);

  // A flat-out launch from pole (the player holding the throttle down), as the yardstick
  const manual = new F12026CarSim(track, root);
  manual.resetToStartGrid(false, 0);
  const flatOut: number[] = [];
  const MAN = { throttle: 1, brake: 0, steerLeft: 0, steerRight: 0, manualOverride: false, toggleXMode: false, shiftUp: false, shiftDown: false };
  for (let t = 0; t < 3.5; t += DT) {
    manual.step(DT, MAN);
    flatOut.push(manual.telemetry.speedKmh);
  }
  const drivers = [
    { code: 'AAA', teamColorHex: '#fff', pace: 0.97 },
    { code: 'BBB', teamColorHex: '#fff', pace: 0.96 },
    { code: 'CCC', teamColorHex: '#fff', pace: 0.95 },
  ];
  const field = new AiOpponentField(track, new F12026CarSim(track, root), drivers, undefined, { spectate: true, learning: false, seed: 3, skill: 100 });
  field.attachTrackRoot(root as never);
  field.startRace(true);
  while (field.phase === 'lights') field.update(DT);
  for (let t = 0; t < 3; t += DT) field.update(DT);
  const cars = (field as unknown as { cars: { code: string; ai: F12026CarSim | null; launchReactS: number }[] }).cars.filter((c) => c.ai);
  const shares = cars.map((c) => c.ai!.telemetry.speedKmh / flatOut[Math.max(0, Math.round((3 - c.launchReactS) / DT) - 1)]);
  check(
    'Launch: 3 s after the lights, each AI car is as quick as a flat-out launch after its reaction',
    shares.every((x) => x > 0.93),
    cars.map((c, i) => `${c.code} ${f(c.ai!.telemetry.speedKmh, 0)} km/h (${f(100 * shares[i], 0)} %, react ${f(c.launchReactS, 2)} s)`).join(', ')
  );
}

// ---- 6. Rolling start
// Istanbul Park's final straight is short: the queue runs back into the last corner. Each car once took its own slot's
// speed, the leader 188 km/h out of the corner and the cars behind it 270 km/h, and they braked into each other and spun
{
  const drivers = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map((code, i) => ({ code, teamColorHex: '#fff', pace: 0.97 - 0.005 * i }));
  const field = new AiOpponentField(track, createAmgGt3Sim(track, root), drivers, undefined, { spectate: true, learning: false, seed: 1 });
  field.raceLaps = 1;
  field.startRace(false);
  const speeds = field.sims().map((sim) => sim.vxMs);
  const spread = Math.max(...speeds) - Math.min(...speeds);
  check('Rolling start: the whole field at one speed', spread < 0.5 && Math.min(...speeds) > 10, speeds.map((v) => `${f(v * 3.6, 0)}`).join(' ') + ' km/h');
  // Out of the last corner each car's lane holds it 3-6 m right of a line swinging right for Turn 1, on the road's edge,
  // where a kerb starts at s 266: two or three cars once spun there at 10-13 s, every seed (see below). Held to 20 s, and
  // with room: no slide near what race control calls a spin (0.42 rad, 1.6 rad/s). The line is held up to Turn 1's
  // braking (s 350): through the corner itself a car's line cuts across the centreline's 40 m radius and turns against
  // it past the apex, which a yaw rate measured against the centreline's curvature reads as an error (at the circuit's
  // 80 km/h formation pace the field reaches it inside the 20 s)
  const cars = (field as unknown as { cars: { ai: F12026CarSim | null; control: { mode: string } | null }[] }).cars.filter((c) => c.ai);
  const spins: string[] = [];
  let worstSlip = 0;
  let worstYawErr = 0;
  for (let t = 0; t < 20; t += DT) {
    field.update(DT);
    for (const i of field.incidents) if (i.kind === 'spin') spins.push(`${i.code} at ${f(t)} s`);
    for (const c of cars) {
      const sim = c.ai as F12026CarSim;
      if (c.control?.mode !== 'racing' || sim.vxMs < 12) continue;
      worstSlip = Math.max(worstSlip, Math.abs(Math.atan2(sim.vyMs, sim.vxMs)));
      if (sim.sMeters > 350 && sim.sMeters < track.totalLengthM / 2) continue;
      worstYawErr = Math.max(worstYawErr, Math.abs(sim.yawRateRadS - sim.vxMs * track.getSampleAtDistance(sim.sMeters).curvature));
    }
  }
  check('Rolling start: no AI car spins off it (GT3, five cars)', spins.length === 0, spins.join(', ') || 'no spins in 20 s');
  check(
    'Rolling start: ... and each car holds its line',
    worstSlip < 0.15 && worstYawErr < 1,
    `worst slip ${f(worstSlip, 2)} rad (< 0.15), yaw error ${f(worstYawErr, 2)} rad/s (< 1)`
  );
}
// A car held off its line by a bias (its grid lane, room for a car alongside) is aimed no further out than the road's
// edge. That edge steps: a kerb's allowance comes in over a metre, and where the kerb runs on past the width its tyres
// may follow it out, at s 266-273 on the way to Turn 1 1.1 m within 7 m. The aim once stepped with it, and the tracker's
// 14 m look-ahead at 220 km/h asked 2.5-4 g of steering for it: the GT3s above spun. Checked on the aim itself, which
// no grip can hide. Away from where the range cuts the plan's own line (a few slivers of a metre and less)
{
  const field = new AiOpponentField(track, createAmgGt3Sim(track, root), [{ code: 'AAA', teamColorHex: '#fff', pace: 1 }], undefined, {
    spectate: true,
    learning: false,
    seed: 1,
  });
  field.startRace(false);
  const sim = field.aiSims()[0] as unknown as {
    aiLineBiasM: number;
    aiPlan: AiDrivePlan;
    planTargetAt(plan: AiDrivePlan, s: number, sample: TrackSamplePoint, latNow: number): number;
  };
  const plan = sim.aiPlan;
  const L = track.totalLengthM;
  const aim = (s: number, bias: number) => {
    sim.aiLineBiasM = bias;
    // (a car on its line, pushed out by the bias)
    return sim.planTargetAt(plan, s, track.getSampleAtDistance(((s % L) + L) % L), lineAt(s));
  };
  const lineAt = (s: number) => sampleGrid(plan.n, s, plan.track.ds);
  let kerbJump = 0;
  for (const bias of [3, 4, 5]) for (let s = 240; s < 300; s += 0.5) kerbJump = Math.max(kerbJump, Math.abs(aim(s + 0.5, bias) - aim(s, bias)));
  check('Edge aim: on the edge where a kerb starts, < 0.1 m per 0.5 m', kerbJump < 0.1, `${f(kerbJump, 2)} m (once 0.6 m)`);
  let lapJump = 0;
  let lapJumpAt = '';
  const ds = 0.25;
  for (const bias of [-6, -4, -2, 2, 4, 6]) {
    let prev = NaN;
    let prevCut = true;
    for (let s = 0; s <= L; s += ds) {
      const own = aim(s, bias) - lineAt(s);
      const cut = Math.abs(aim(s, 0) - lineAt(s)) > 0.01;
      if (!cut && !prevCut && Math.abs(own - prev) > lapJump) {
        lapJump = Math.abs(own - prev);
        lapJumpAt = `bias ${bias} m at s ${f(s, 0)}`;
      }
      prev = own;
      prevCut = cut;
    }
  }
  check('Edge aim: ... round the lap, the bias moves it < 0.25 m per 0.25 m', lapJump < 0.25, `${f(lapJump, 2)} m, ${lapJumpAt} (once 1.4 m)`);
}

// ---- 7. A player who keeps no racecraft
// The AI cars' rules assume the other car keeps them too: room given beside it, the corner yielded when it isn't its own.
// A player holding the inside, or on a slow line of their own, was turned in on and run into (issue 135). The player
// here is the autopilot on its own line or holding the inside of the road, blind to the AI car. The AI car comes up on it
// 22, 12 or 6 m back (in line: 22 or 12), 5 m/s quicker, a car's width outside it or in line behind it, into three
// corners. On the rules before the room and path checks it ran into the player in 11 of 21 runs, at up to 31 m/s
{
  const L = track.totalLengthM;
  const lineOf = (sim: F12026CarSim, s: number) => aiLineOffsetM(track.getSampleAtDistance(s), sim.racingLineId);
  let runs = 0;
  let aiFault = 0;
  let worstAiFaultMs = 0;
  const faults: string[] = [];
  for (const cornerS of [1180, 2482, 4086]) {
    const inside = Math.sign(track.getSampleAtDistance(cornerS).curvature);
    for (const lead of [-22, -12, -6]) {
      for (const holdsInside of [true, false]) {
        for (const inLine of [false, true]) {
          const player = new F12026CarSim(track, root);
          const field = new AiOpponentField(track, player, [{ code: 'AIX', teamColorHex: '#fff', pace: 0.97 }], undefined, { seed: 3, learning: false });
          field.raceLaps = 3;
          field.startRace(false);
          const s0 = (cornerS - 420 + L) % L;
          const half = track.getSampleAtDistance(s0).width / 2 - 1.3;
          const v0 = Math.min(70, track.getSampleAtDistance(s0).optimalSpeedKmh / 3.6) * 0.92;
          const pN = holdsInside ? inside * Math.min(half, 3.2) : lineOf(player, s0);
          const aN = inLine ? pN : Math.max(-half, Math.min(half, pN - inside * 3.4));
          if (!inLine && Math.abs(aN - pN) < 3) continue;
          // (in line 6 m back is a metre off its gearbox at 5 m/s quicker: no car stops in that)
          if (inLine && lead > -10) continue;
          player.teleportToDistance(s0, v0, pN);
          const ai = field.carInfo('AIX')!.sim as F12026CarSim;
          ai.teleportToDistance((s0 + lead + L) % L, v0 + 5, aN);
          // The field's own state for the car where it was put: its offset from its line, off the grid lane
          for (const c of (field as unknown as { cars: { ai: F12026CarSim | null; biasM: number; startLaneM: number | null }[] }).cars) {
            if (!c.ai) continue;
            c.biasM = aN - lineOf(c.ai, c.ai.sMeters);
            c.ai.aiLineBiasM = c.biasM;
            c.startLaneM = null;
          }
          let fault = 0;
          let worst = 0;
          for (let t = 0; t < 12; t += DT) {
            player.aiAutopilot = true;
            player.aiPaceScale = holdsInside ? 0.9 : 0.86;
            if (holdsInside) player.aiLineBiasM = pN - lineOf(player, player.sMeters);
            player.step(DT, {});
            field.update(DT);
            for (const i of field.incidents) {
              if (i.kind !== 'contact') continue;
              const j = judgeContact(i);
              if (j.atFault && (j.atFault === 'a') !== i.aIsPlayer) {
                fault++;
                worst = Math.max(worst, i.impactMs);
              }
            }
          }
          runs++;
          if (fault) {
            aiFault++;
            faults.push(`T@${cornerS} ${lead} m ${holdsInside ? 'inside' : 'line'} ${inLine ? 'in line' : 'beside'} ${f(worst)} m/s`);
          }
          worstAiFaultMs = Math.max(worstAiFaultMs, worst);
        }
      }
    }
  }
  check('No racecraft: the AI car runs into the player in 1 run in 12 at most', aiFault <= runs / 12, `${aiFault} of ${runs}${faults.length ? `: ${faults.join(', ')}` : ''}`);
  check('No racecraft: ... and never at more than 6 m/s', worstAiFaultMs <= 6, `worst ${f(worstAiFaultMs)} m/s`);
}

// ---- 8. A bias keeps a car off the barriers: Watkins Glen's Esses, where the line swings 6 m right in a second at
// 220 km/h toward Armco 0.2-0.4 m past the edge. A car held 3 m right of its line in traffic was aimed at the road's
// edge still 3 m off it, overshot it and touched: GT3 fields hit the Armco there about ten times a race. The aim now keeps
// the tyres 0.6 m off the barrier (0.5 between the plan's 2 m grid points; or no further out than the line itself), takes
// the bias in before the swing no quicker than the edges are drawn, and never past the car's own line. Last: it moves
// the active track off Istanbul
if (hasFile('public/tracks/watkins_glen/track_data.json') && hasFile('public/tracks/watkins_glen/watkins_glen.glb')) {
  setActiveTrack('watkins_glen', JSON.parse(readFileSync('public/tracks/watkins_glen/track_data.json', 'utf8')) as RawTrackJson);
  const wg = getActiveTrackData(1200);
  const wgRoot = loadGlbGeometry(`public${wg.meshUrl}`);
  const field = new AiOpponentField(wg, createAmgGt3Sim(wg, wgRoot), [{ code: 'AAA', teamColorHex: '#fff', pace: 1 }], undefined, {
    spectate: true,
    learning: false,
    seed: 1,
  });
  field.startRace(false);
  const sim = field.aiSims()[0] as unknown as {
    aiLineBiasM: number;
    aiPlan: AiDrivePlan;
    planTargetAt(plan: AiDrivePlan, s: number, sample: TrackSamplePoint, latNow: number): number;
    startFootprint(): { halfWidthM: number };
  };
  const plan = sim.aiPlan;
  const L = wg.totalLengthM;
  const lineAt = (s: number) => sampleGrid(plan.n, s, plan.track.ds);
  const aim = (s: number, bias: number) => {
    sim.aiLineBiasM = bias;
    return sim.planTargetAt(plan, s, wg.getSampleAtDistance(((s % L) + L) % L), lineAt(s));
  };
  const halfW = sim.startFootprint().halfWidthM;
  // Closest the tyres come to a barrier with a bias of 3 m toward it, where the line itself leaves more than the room
  let closest = Infinity;
  let closestAt = '';
  for (let s = 980; s <= 1160; s += 0.5) {
    const smp = wg.getSampleAtDistance(s);
    const room = (smp.wallRightM ?? Infinity) - (aim(s, 3) + halfW);
    if ((smp.wallRightM ?? Infinity) - (lineAt(s) + halfW) > 0.6 && room < closest) {
      closest = room;
      closestAt = `s ${f(s, 0)}`;
    }
  }
  check('Barriers: through the Esses a 3 m bias keeps the tyres 0.5 m off the Armco', closest >= 0.5, `${f(closest, 2)} m at ${closestAt} (once 0.38)`);
  let past = 0;
  let jump = 0;
  let jumpAt = '';
  for (const bias of [-4, -2, 2, 4]) {
    let prev = NaN;
    let prevCut = true;
    for (let s = 0; s <= L; s += 0.25) {
      const a = aim(s, bias);
      const own = a - lineAt(s);
      const cut = Math.abs(aim(s, 0) - lineAt(s)) > 0.01;
      // (the bias toward its side or none, never past the line to the other: where the road's range leaves the line be)
      if (!cut) past = Math.max(past, bias > 0 ? -own : own);
      if (!cut && !prevCut && Math.abs(own - prev) > jump) {
        jump = Math.abs(own - prev);
        jumpAt = `bias ${bias} m at s ${f(s, 0)}`;
      }
      prev = own;
      prevCut = cut;
    }
  }
  check('Barriers: ... never past the car\'s own line', past < 0.02, `${f(past, 3)} m`);
  check('Barriers: ... and round the lap the aim moves < 0.25 m per 0.25 m', jump < 0.25, `${f(jump, 2)} m, ${jumpAt}`);
} else {
  console.log('SKIP  Barriers: Watkins Glen is not here (hosted file)');
}

console.log(failures.length ? `\n${failures.length} check(s) failed: ${failures.join(', ')}` : '\nAll racecraft checks passed.');
if (failures.length) process.exit(1);
