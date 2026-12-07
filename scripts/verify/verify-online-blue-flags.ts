/**
 * Blue flags and lapped cars in a race between people, on the player's own client: the player's blue flag and the
 * "lapped car ahead" call (src/lib/sim/mp-blue-flags.ts), a lapped car and the car lapping it passing through each
 * other while close (src/lib/sim/lapped-ghost.ts), both through the race's status and contact rules
 * (race-session.ts), and when the flag is heard (src/lib/sim/flag-cues.ts).
 *
 *   npx tsx scripts/verify/verify-online-blue-flags.ts
 */
import * as THREE from 'three';
import { BLUE_FLAG_SHOW_M, BLUE_FLAG_WARN_S } from '../../src/lib/sim/blue-flags';
import { LAPPED_AHEAD_SHOW_M, OnlineBlueFlags, type BlueFlagRival } from '../../src/lib/sim/mp-blue-flags';
import { LAPPED_GHOST_AHEAD_M, LAPPED_GHOST_CLEAR_AHEAD_M, LAPPED_GHOST_CLEAR_BEHIND_M, LappedGhosts, lappingGapM } from '../../src/lib/sim/lapped-ghost';
import { MultiplayerRace } from '../../src/lib/sim/race-session';
import { BLUE_FLAG_CUE_GAP_S, FlagCues } from '../../src/lib/sim/flag-cues';
import { touchOtherPlayers } from '../../src/lib/sim/online-contacts';
import type { InterpolatedPeerState } from '../../src/lib/sim/multiplayer-sync';
import type { RaceStartInfo } from '../../src/lib/net/wire';
import type { SimulatorCar } from '../../src/lib/sim/simulator-car';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(80)} ${detail}`);
  if (!ok) failures.push(name);
};

const L = 4000;
const DT = 1 / 60;

// ---------------------------------------------------------------------------------------------------------------------
// The player's blue flag and the lapped car ahead (mp-blue-flags.ts)
// ---------------------------------------------------------------------------------------------------------------------
{
  const flags = new OnlineBlueFlags();
  const me = { distM: 1000, speedMs: 40 };
  const lapper = (behindM: number, o: Partial<BlueFlagRival> = {}): BlueFlagRival => ({ id: 'lap', distM: me.distM + L - behindM, speedMs: 45, exempt: false, ...o });
  flags.update(DT, me, [lapper(120)], L, true);
  check('blue: a car a lap up 120 m behind is no flag yet', flags.blueFlag === null);
  flags.update(DT, me, [lapper(50)], L, true);
  check('blue: 50 m and 1.1 s behind, the flag is up for the lapper', flags.blueFlag === 'lap' && !flags.warned);
  for (let t = 0; t < BLUE_FLAG_WARN_S + 0.2; t += DT) flags.update(DT, me, [lapper(30)], L, true);
  check('blue: held up as long as race control warns, the warning shows too', flags.blueFlag === 'lap' && flags.warned);
  flags.update(DT, me, [lapper(-3)], L, true);
  check('blue: the lapper past, the flag is down', flags.blueFlag === null && !flags.warned);
  flags.update(DT, me, [lapper(30, { exempt: true })], L, true);
  check('blue: a lapper in the pit lane, off or a hazard flags nobody', flags.blueFlag === null);
  flags.update(DT, me, [{ id: 'same', distM: me.distM - 30, speedMs: 45, exempt: false }], L, true);
  check('blue: a car on the same lap close behind is no blue flag', flags.blueFlag === null);
  flags.update(DT, me, [lapper(30)], L, false);
  check('blue: nothing while the player is not racing (the pit lane, the formation, the flag)', flags.blueFlag === null && flags.lappedAhead === null);

  const catching = new OnlineBlueFlags();
  const leader = { distM: 9000, speedMs: 50 };
  const lapped = (aheadM: number, o: Partial<BlueFlagRival> = {}): BlueFlagRival => ({ id: 'slow', distM: leader.distM - L + aheadM, speedMs: 40, exempt: false, ...o });
  catching.update(DT, leader, [lapped(LAPPED_AHEAD_SHOW_M + 30)], L, true);
  check('lapped ahead: not yet 180 m out', catching.lappedAhead === null);
  catching.update(DT, leader, [lapped(100)], L, true);
  check('lapped ahead: a car a lap down 100 m (2 s) ahead is called', catching.lappedAhead === 'slow');
  catching.update(DT, leader, [lapped(-1)], L, true);
  check('lapped ahead: kept while alongside', catching.lappedAhead === 'slow');
  catching.update(DT, leader, [lapped(-3)], L, true);
  check('lapped ahead: gone once passed', catching.lappedAhead === null);
  catching.update(DT, leader, [{ id: 'same', distM: leader.distM + 80, speedMs: 40, exempt: false }], L, true);
  check('lapped ahead: a car on the same lap ahead is not lapped', catching.lappedAhead === null);
  catching.update(DT, leader, [lapped(100, { exempt: true })], L, true);
  check('lapped ahead: nor one in the pit lane or off', catching.lappedAhead === null);
}

// ---------------------------------------------------------------------------------------------------------------------
// The lapped pair's ghost (lapped-ghost.ts)
// ---------------------------------------------------------------------------------------------------------------------
{
  check('ghost: the lapping gap is the lapper ahead on the road', lappingGapM(5000 - 30, 1000, L) === -30 && lappingGapM(1000, 5010, L) === 10);
  check('ghost: no lapping pair on the same lap', lappingGapM(1000, 1050, L) === null);
  const g = new LappedGhosts();
  const at = (gap: number) => g.ghosted('lapped', 1000, 'lapper', 1000 + L + gap, L);
  check('ghost: solid while the lapper is far behind', !at(-BLUE_FLAG_SHOW_M - 20));
  check('ghost: ghosted from the blue flag’s reach behind', at(-BLUE_FLAG_SHOW_M + 1));
  check('ghost: still ghosted dropping back a little (hysteresis)', at(-100));
  check('ghost: alongside and just ahead', at(0) && at(LAPPED_GHOST_AHEAD_M));
  check('ghost: until clear ahead', at(LAPPED_GHOST_CLEAR_AHEAD_M - 1) && !at(LAPPED_GHOST_CLEAR_AHEAD_M + 1));
  check('ghost: and not again ahead', !at(LAPPED_GHOST_AHEAD_M + 5));
  check('ghost: dropped back out of reach, solid', at(-50) && !at(-LAPPED_GHOST_CLEAR_BEHIND_M - 1));
  check('ghost: either car can be named first', new LappedGhosts().ghosted('lapper', 1000 + L - 20, 'lapped', 1000, L));
}

// ---------------------------------------------------------------------------------------------------------------------
// Through the race (race-session.ts): status, contact on both ends, a room host's AI car
// ---------------------------------------------------------------------------------------------------------------------
const start: RaceStartInfo = {
  id: 'race-b',
  lightsStartHostMs: 10_000,
  holdMs: 0,
  laps: 10,
  collisions: 'on',
  carClass: 'any',
  trackId: 'rwanda_official_short',
  grid: ['lapper', 'lapped', 'third'],
};
const roster = [
  { peerId: 'lapper', name: 'Leader', code: 'LEA', color: '#ff0000' },
  { peerId: 'lapped', name: 'Backmarker', code: 'BAC', color: '#00ff00' },
  { peerId: 'third', name: 'Third', code: 'THI', color: '#0000ff' },
];
const LIGHTS_OUT = 15_000;
const peer = (id: string, dist: number, o: Partial<InterpolatedPeerState> = {}): InterpolatedPeerState => ({
  peerId: id,
  driverCode: roster.find((r) => r.peerId === id)?.code ?? id.toUpperCase().slice(0, 3),
  teamColorHex: '#fff',
  position: new THREE.Vector3(),
  quaternion: new THREE.Quaternion(),
  linearVelocity: new THREE.Vector3(),
  steerAngle: 0,
  wheelRPMs: [0, 0, 0, 0],
  throttle: 0,
  brake: 0,
  trackS: ((dist % L) + L) % L,
  speedKmh: 160,
  isAiPeer: false,
  contactReady: true,
  race: { id: start.id, dist, fin: null, best: null },
  ...o,
});
/** One client's view: its own car at `myDist`, the others as given, for `seconds` of race from 60 s */
const view = (me: string, myDist: number, others: InterpolatedPeerState[], seconds = 0.1, inPit = false) => {
  const race = new MultiplayerRace(start, L, me, roster.find((r) => r.peerId === me)!, roster);
  race.playerInPit = inPit;
  let status = race.status(race.frame(LIGHTS_OUT + 60_000), 44);
  for (let t = 0; t <= seconds; t += DT) {
    const f = race.frame(LIGHTS_OUT + 60_000 + t * 1000);
    race.lapClock.distM = myDist;
    race.ingestPeers(others, f.raceTimeS);
    status = race.status(f, 44);
  }
  return { race, status, frame: race.frame(LIGHTS_OUT + 60_000 + seconds * 1000) };
};
{
  const backDist = 2000;
  // The lapped car's own screen: the leader 40 m behind it a lap up
  const back = view('lapped', backDist, [peer('lapper', backDist + L - 40), peer('third', backDist + 500)], 7);
  check('race: the lapped car sees the blue flag for the leader, by its code', back.status.blueFlag === 'LEA', String(back.status.blueFlag));
  check('race: and the warning once held up as long as race control warns', back.status.blueFlagWarn === true);
  check('race: the lapped car is no "lapped car ahead" to itself', back.status.lappedAhead === undefined);
  // The leader's own screen: the backmarker 40 m ahead, a lap down
  const lead = view('lapper', backDist + L - 40, [peer('lapped', backDist), peer('third', backDist + 500)]);
  check('race: the leader is told of the lapped car ahead', lead.status.lappedAhead === 'BAC' && lead.status.blueFlag === undefined, String(lead.status.lappedAhead));
  check('race: both ends ghost the pair while close', !back.race.collisionsActiveWith(back.frame, 'lapper') && !lead.race.collisionsActiveWith(lead.frame, 'lapped'));
  check('race: the third car, on the lead lap, stays solid to both', back.race.collisionsActiveWith(back.frame, 'third') && lead.race.collisionsActiveWith(lead.frame, 'third'));
  // The two apart: 400 m
  const farBack = view('lapped', backDist, [peer('lapper', backDist + L - 400)]);
  const farLead = view('lapper', backDist + L - 400, [peer('lapped', backDist)]);
  check('race: apart, solid on both ends, no flag, no call', farBack.race.collisionsActiveWith(farBack.frame, 'lapper') && farLead.race.collisionsActiveWith(farLead.frame, 'lapped') && farBack.status.blueFlag === undefined && farLead.status.lappedAhead === undefined);
  // Every gap from the lapper 100 m behind to 50 m ahead: both ends agree wherever the cars could touch (within 10 m)
  let agree = true;
  for (let gap = -10; gap <= 10; gap += 0.5) {
    const a = view('lapped', backDist, [peer('lapper', backDist + L + gap)]);
    const b = view('lapper', backDist + L + gap, [peer('lapped', backDist)]);
    if (a.race.collisionsActiveWith(a.frame, 'lapper') || b.race.collisionsActiveWith(b.frame, 'lapped')) agree = false;
  }
  check('race: within touching distance the pair is ghosted on both ends', agree);
  // Drawn see-through: the contact rules mark the lapper as passed through on the lapped car's screen
  const peers = [peer('lapper', backDist + L - 5)];
  const near = view('lapped', backDist, peers);
  touchOtherPlayers({} as SimulatorCar, peers, {
    dtS: DT,
    driving: false,
    collisionMode: 'on',
    localSafetyGhost: false,
    race: near.race,
    frame: near.frame,
    guard: null,
    guardSelf: { x: 0, z: 0, vx: 0, vz: 0 },
    inPitlane: () => false,
  }, { x: 0, z: 0 });
  check('race: the lapper is drawn see-through on the lapped car’s screen', peers[0].passThrough === true);
  // A room's host judging its AI car against a player the same way
  const host = view('third', 9000, [peer('lapped', backDist), peer('lapper', backDist + L - 20)]);
  check('race: a room host judges its AI car and a player as a pair too', !host.race.collisionsActiveBetween(host.frame, 'lapper', 'lapped'));
  // The flags' exemptions
  const pit = view('lapped', backDist, [peer('lapper', backDist + L - 40)], 0.5, true);
  check('race: no blue flag for a player in the pit lane', pit.status.blueFlag === undefined);
  const off = view('lapped', backDist, [peer('lapper', backDist + L - 40, { offTrack: true })], 0.5);
  check('race: a lapper off the track flags nobody', off.status.blueFlag === undefined);
  const lights = new MultiplayerRace(start, L, 'lapped', roster[1], roster);
  lights.lapClock.distM = backDist;
  lights.ingestPeers([peer('lapper', backDist + L - 40)], 0);
  check('race: nothing before lights out', lights.status(lights.frame(LIGHTS_OUT - 1000), 0).blueFlag === undefined);
}

// ---------------------------------------------------------------------------------------------------------------------
// When the blue flag is heard (flag-cues.ts)
// ---------------------------------------------------------------------------------------------------------------------
{
  const cues = new FlagCues();
  const at = (s: number, blue: string | null, warned = false) => ({ ...cues.update(s, blue, warned) });
  const none = (o: { chime: boolean; voice: boolean }) => !o.chime && !o.voice;
  check('cues: nothing while no flag is up', none(at(10, null)));
  const up = at(11, 'LEA');
  check('cues: the flag going up is a chime and the spotter’s call', up.chime && up.voice);
  check('cues: held, nothing more', none(at(12, 'LEA')) && none(at(15, 'LEA')));
  const warn = at(16, 'LEA', true);
  check('cues: race control’s warning is the chime again, no call', warn.chime && !warn.voice);
  check('cues: still warned, nothing more', none(at(17, 'LEA', true)));
  at(17.5, null);
  check('cues: a flag back within the gap is not called again', none(at(11 + BLUE_FLAG_CUE_GAP_S - 0.5, 'LEA')));
  at(30, null);
  const again = at(31, 'LEA');
  check('cues: the same car again after the gap is called again', again.chime && again.voice);
  const other = at(40, 'BAC');
  check('cues: a different car lapping is a new call', other.chime && other.voice);
}

if (failures.length) {
  console.log(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll online blue flag checks passed');
