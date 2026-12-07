/**
 * A private room's AI drivers (src/lib/sim/room-ai.ts, Discussion #275): what goes over the wire, the lobby's roster,
 * who may send an AI car, and how guests see them.
 *
 *   REALISM_REF=… NEXT_PUBLIC_HOSTED_CONTENT=1 npx tsx scripts/verify/verify-room-ai.ts
 *
 * The WebRTC channels are stood in for by plain objects joined back to back (a host and a guest in one process).
 */
import { MultiplayerSyncManager, type InterpolatedPeerState, type NetworkVehiclePacket } from '../../src/lib/sim/multiplayer-sync';
import {
  decodeState,
  statePacketsOf,
  encodeState,
  MAX_ROOM_AI,
  PROTOCOL_VERSION,
  sanitizeControl,
  sanitizeLobby,
  sanitizeLobbySettings,
  sanitizeStart,
  StateInfoMemory,
  stateInfoJson,
} from '../../src/lib/net/wire';
import { newResultBook, resultDue, resultRows, retireCar, addFinish, type FinishMessage } from '../../src/lib/net/official-result';
import type { StatePacketFields } from '../../src/lib/net/state-codec';
import { carPhysicsVersion } from '../../src/lib/sim/lap-types';
import { ROOM_AI_SKILL_DEFAULT, roomAiRoster } from '../../src/lib/sim/room-ai-roster';
import { AI_SKILL_LEVELS, seededRng } from '../../src/lib/sim/ai-tuning';
import { MultiplayerRace } from '../../src/lib/sim/race-session';
import { roomAiQualifyingTimes } from '../../src/lib/sim/room-ai-qualifying';
import { autopilotCar, loadCircuit, RoomRaceHarness } from '../lib/room-race-harness';

const VERSIONS = { proto: PROTOCOL_VERSION, sim: carPhysicsVersion('lc26') };

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(76)} ${detail}`);
  if (!ok) failures.push(name);
};
const section = (title: string) => console.log(`\n-- ${title}`);

// ---- Fake channels -------------------------------------------------------------------------------------------------
interface FakeChannel {
  label: string;
  readyState: 'open';
  sent: (string | ArrayBuffer)[];
  send(s: string | ArrayBuffer): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  /** The other end: what is sent here arrives there */
  peer?: FakeChannel;
}
const channel = (label: string): FakeChannel => ({
  label,
  readyState: 'open',
  sent: [],
  send(s) {
    this.sent.push(s);
    this.peer?.onmessage?.({ data: s });
  },
  close() {},
  onopen: null,
  onclose: null,
  onmessage: null,
});
interface Entry {
  remoteId: string;
  pc: { close(): void; onconnectionstatechange: null };
  dc: FakeChannel;
  ctl: FakeChannel;
  gamePeerId?: string;
}
interface Internals {
  rtcPeers: Map<string, Entry>;
  peers: Map<string, { renderedState: InterpolatedPeerState }>;
  members: Map<string, { name: string }>;
  qualifyingLaps: Map<string, number>;
  bindControlChannel(entry: Entry, ctl: FakeChannel): void;
  bindDataChannel(remoteId: string, dc: FakeChannel): void;
  becomeGuest(): void;
  fastestRttMs(peerId: string, now: number): number | null;
}
const internals = (m: MultiplayerSyncManager) => m as unknown as Internals;

/** A guest's end of a connection on `m` (its host's view of it, or a guest's one connection), not yet joined to anything */
function attach(m: MultiplayerSyncManager, remoteId: string): Entry {
  const entry: Entry = { remoteId, pc: { close() {}, onconnectionstatechange: null }, dc: channel('f1-telemetry'), ctl: channel('f1-control') };
  const i = internals(m);
  i.rtcPeers.set(remoteId, entry);
  i.bindDataChannel(remoteId, entry.dc);
  i.bindControlChannel(entry, entry.ctl);
  return entry;
}
/** A host and a guest joined back to back: each side's sends arrive at the other's handlers */
function join(host: MultiplayerSyncManager, guest: MultiplayerSyncManager, guestRemoteId = 'room_guest_a'): { atHost: Entry; atGuest: Entry } {
  internals(guest).becomeGuest();
  const atHost = attach(host, guestRemoteId);
  const atGuest = attach(guest, 'room_host');
  atHost.dc.peer = atGuest.dc;
  atGuest.dc.peer = atHost.dc;
  atHost.ctl.peer = atGuest.ctl;
  atGuest.ctl.peer = atHost.ctl;
  // The guest's control channel opens: its hello goes to the host, which answers with the lobby
  atGuest.ctl.onopen?.();
  return { atHost, atGuest };
}
const sendCtl = (entry: Entry, from: string, ctl: unknown, to?: string) =>
  entry.ctl.onmessage?.({ data: JSON.stringify(to ? { ctl, from, to } : { ctl, from }) });
const sendState = (entry: Entry, pkt: Record<string, unknown>) =>
  entry.dc.onmessage?.({ data: encodeState(pkt as unknown as StatePacketFields, stateInfoJson(pkt as unknown as StatePacketFields)) });
/** The car states sent on a channel, decoded in order as a receiver would (the slow fields remembered) */
const sentStates = (ch: FakeChannel) => {
  const memory = new StateInfoMemory();
  return ch.sent.flatMap((d) => {
    if (!(d instanceof ArrayBuffer)) return [];
    // A host's relay sends bundles: each packet in turn
    return statePacketsOf(d).flatMap((bytes) => {
      const r = decodeState(bytes, memory);
      if (!r.ok) return [];
      if (r.info) memory.set(r.packet.peerId as string, r.info);
      return [r.packet];
    });
  });
};
const sentControls = (ch: FakeChannel) =>
  ch.sent.flatMap((d) => (typeof d === 'string' ? [sanitizeControl(JSON.parse(d).ctl)].filter((c) => c !== null) : []));

let stamp = 1000;
const carState = (peerId: string, over: Partial<Record<keyof NetworkVehiclePacket, unknown>> = {}) => ({
  peerId,
  driverCode: 'ABC',
  teamColorHex: '#112233',
  timestampMs: (stamp += 16),
  pos: [10, 0.5, -20],
  quat: [0, 0, 0, 1],
  linVel: [0, 0, 50],
  angVel: [0, 0.1, 0],
  steerAngle: 0.05,
  wheelRPMs: [1000, 1000, 1000, 1000],
  throttle: 1,
  brake: 0,
  trackS: 120,
  speedKmh: 180,
  ...over,
});
/** An AI car's packet as room-ai.ts gives publishBots */
const botPacket = (id: string, z: number): Omit<NetworkVehiclePacket, 'timestampMs' | 'seq' | 'sendDelayMs'> => ({
  peerId: id,
  driverCode: 'KIG',
  teamColorHex: '#ff8000',
  name: 'KIG',
  vehicle: 'lc26',
  trackId: 'rwanda_official_short',
  pos: [0, 0.4, z],
  quat: [0, 0, 0, 1],
  linVel: [0, 0, 60],
  angVel: [0, 0, 0],
  steerAngle: 0,
  wheelRPMs: [900, 900, 900, 900],
  throttle: 1,
  brake: 0,
  trackS: z,
  speedKmh: 216,
});

// =====================================================================================================================
section('wire: settings, lobby, start, hello');
{
  const s = (v: Record<string, unknown>, kind?: 'private' | 'public') => sanitizeLobbySettings({ trackId: 'x', laps: 3, ...v }, kind);
  check('aiDrivers clamps to MAX_ROOM_AI', s({ aiDrivers: 5 }).aiDrivers === MAX_ROOM_AI && MAX_ROOM_AI === 2, String(s({ aiDrivers: 5 }).aiDrivers));
  check('aiDrivers rounds down and never goes negative', s({ aiDrivers: 1.7 }).aiDrivers === 1 && s({ aiDrivers: -3 }).aiDrivers === 0);
  check('aiDrivers absent stays absent (older hosts: none)', s({}).aiDrivers === undefined);
  check('aiSkill clamps to 0..100', s({ aiSkill: 150 }).aiSkill === 100 && s({ aiSkill: -4 }).aiSkill === 0 && s({ aiSkill: 70.4 }).aiSkill === 70);
  check('a public room has no AI drivers', s({ aiDrivers: 2, aiSkill: 50 }, 'public').aiDrivers === undefined && s({ aiSkill: 50 }, 'public').aiSkill === undefined);
  check('the room default skill is the top of the AI races\' scale', ROOM_AI_SKILL_DEFAULT === Math.max(...AI_SKILL_LEVELS.map((l) => l.value)) && ROOM_AI_SKILL_DEFAULT === 100);

  const lobby = (ai: unknown, roomKind = 'private') =>
    sanitizeLobby({
      hostId: 'peer_host',
      settings: { trackId: 'x', laps: 3, collisions: 'on', carClass: 'any' },
      players: [{ peerId: 'peer_host', name: 'Kigali', code: 'KIG', color: '#ffffff', ready: true, isHost: true }],
      race: null,
      roomKind,
      ai,
    });
  const three = [
    { id: 'bot_1', name: 'KIG', code: 'KIG', color: '#ff8000' },
    { id: 'bot_2', name: 'MUS', code: 'MUS', color: '#ee1a10' },
    { id: 'bot_3', name: 'NYA', code: 'NYA', color: '#27f4d2' },
  ];
  const l3 = lobby(three);
  check('a lobby lists at most two AI drivers', l3?.ai?.length === 2, JSON.stringify(l3?.ai?.map((a) => a.id)));
  check('an AI code clashing with a player\'s is changed', l3?.ai?.[0].code !== 'KIG' && l3?.players[0].code === 'KIG', l3?.ai?.[0].code);
  const bad = lobby([
    { id: 'peer_abc', name: 'X', code: 'XXX', color: '#000000' },
    { id: 'bot_<1>', name: 'X', code: 'XXX', color: '#000000' },
    { id: 'bot_1', name: 'A', code: 'AAA', color: '#000000' },
    { id: 'bot_1', name: 'B', code: 'BBB', color: '#000000' },
  ]);
  check('only reserved ids, each once', bad?.ai?.length === 1 && bad.ai[0].id === 'bot_1' && bad.ai[0].code === 'AAA', JSON.stringify(bad?.ai));
  check('a public lobby lists none', lobby(three, 'public')?.ai === undefined);
  check('a lobby without AI from an older host has none', lobby(undefined)?.ai === undefined);

  const start = sanitizeStart({
    id: 'r1',
    lightsStartHostMs: 0,
    holdMs: 0,
    laps: 3,
    grid: ['peer_a', 'bot_1', 'bot_2', 'bot_3', 'bot_<x>', 'peer_b'],
  });
  check('a start\'s grid keeps at most two AI ids', JSON.stringify(start?.grid) === JSON.stringify(['peer_a', 'bot_1', 'bot_2', 'peer_b']), JSON.stringify(start?.grid));

  const hello = (over: Record<string, unknown>) => sanitizeControl({ type: 'hello', name: 'A', code: 'AAA', color: '#123456', ...VERSIONS, ...over });
  const h1 = hello({ ai: true });
  const h0 = hello({});
  check('a hello says whether its build knows AI drivers', h1?.type === 'hello' && h1.ai === true && h0?.type === 'hello' && h0.ai === undefined);
}

section('result book: a retired AI car');
{
  const book = newResultBook({ id: 'r1', grid: ['peer_a', 'bot_1', 'bot_2'], laps: 2 });
  const fin = (t: number): FinishMessage => ({ type: 'finish', id: 'r1', timeS: t, penaltyS: 0, laps: 2, bestLapMs: 40000 });
  addFinish(book, 'peer_a', fin(90), 90_000);
  addFinish(book, 'bot_2', fin(91), 91_000);
  check('a car still out holds the close', !resultDue(book, 92_000));
  check('retireCar takes an AI car out once', retireCar(book, 'bot_1') && !retireCar(book, 'bot_1'));
  check('a retired car counts as in: the result closes', resultDue(book, 92_000));
  const rows = resultRows(book, false, (p) => (p === 'bot_1' ? { distM: 700, laps: 1 } : undefined));
  const r1 = rows.find((r) => r.peer === 'bot_1');
  check('it is classified DNF, behind the finishers, with its laps', r1?.dnf === true && r1.position === 3 && r1.laps === 1, JSON.stringify(r1));
  check('a car that finished can\'t be retired', !retireCar(book, 'peer_a'));
}

section('roster');
{
  const players = [{ peerId: 'peer_h', code: 'KIG', name: 'Kigali' }];
  const r = roomAiRoster(2, players, 'lc26', { hostLiveryId: 'grid26_rosso' });
  check('two drivers under bot_1 and bot_2', r.map((a) => a.id).join() === 'bot_1,bot_2');
  check('in the host\'s car', r.every((a) => a.vehicle === 'lc26'));
  check('codes unlike the players\'', r.every((a) => a.code !== 'KIG'), r.map((a) => a.code).join());
  check('liveries of their own, not the host\'s', r[0].liveryId !== r[1].liveryId && r.every((a) => a.liveryId !== 'grid26_rosso'), r.map((a) => a.liveryId).join());
  check('the cap holds', roomAiRoster(2, players, 'lc26', { cap: 1 }).length === 1 && roomAiRoster(0, players, 'lc26').length === 0);
  const roster = roomAiRoster(2, players, 'lc26');
  const fast = roomAiQualifyingTimes(roster, 90_000, 1, (p) => p, 'session1');
  const again = roomAiQualifyingTimes(roster, 90_000, 1, (p) => p, 'session1');
  const slow = roomAiQualifyingTimes(roster, 90_000, 1, (p) => p * 0.97, 'session1');
  check('AI qualifying: the same session draws the same laps', JSON.stringify([...fast]) === JSON.stringify([...again]), JSON.stringify([...fast]));
  check('AI qualifying: a lower pace is a slower lap', [...fast.keys()].every((id) => (slow.get(id) ?? 0) > (fast.get(id) ?? Infinity)));
  const rivalsOnly = (grid: string[]) =>
    new MultiplayerRace(
      { id: 'r1', lightsStartHostMs: 0, holdMs: 0, laps: 1, collisions: 'on', carClass: 'any', trackId: 'x', grid },
      1000,
      'peer_h',
      { name: 'H', code: 'HHH', color: '#ffffff' },
      [],
    ).status({ phase: 'countdown', lightsOn: 0, countdownS: 5, raceTimeS: 0 }, 0).aiRivalsOnly === true;
  check(
    'the history: AI rivals only is no room race; one human rival is (the race status says)',
    rivalsOnly(['peer_h', 'bot_1', 'bot_2']) && !rivalsOnly(['peer_h', 'peer_g', 'bot_1']) && !rivalsOnly(['peer_h', 'peer_g']),
  );
}

section('host lobby: the setting, the cap, older builds');
{
  const host = new MultiplayerSyncManager();
  host.hostLocal();
  host.setIdentity({ name: 'Host', code: 'HST', color: '#ffffff' }, 'lc26', 'rwanda_official_short');
  host.setLobbySettings({ aiDrivers: 2 });
  check('the host lists two AI drivers', host.lobby?.ai?.length === 2, JSON.stringify(host.lobby?.ai?.map((a) => a.id)));
  host.setLobbySettings({ aiDrivers: 0 });
  check('none when set to 0', host.lobby?.ai === undefined);

  const phone = new MultiplayerSyncManager();
  phone.roomAiCap = 1;
  phone.hostLocal();
  phone.setIdentity({ name: 'Phone', code: 'PHO', color: '#ffffff' }, 'lc26', 'rwanda_official_short');
  phone.setLobbySettings({ aiDrivers: 2 });
  check('a phone host is held to one AI car', phone.lobby?.settings.aiDrivers === 1 && phone.lobby?.ai?.length === 1, String(phone.lobby?.settings.aiDrivers));

  // An older build (no `ai` in its hello) can't join a room with AI drivers: told it is another version
  host.setLobbySettings({ aiDrivers: 1 });
  const old = attach(host, 'room_guest_old');
  sendCtl(old, 'peer_old', { type: 'hello', name: 'Old', code: 'OLD', color: '#123456', vehicle: 'lc26', trackId: 'rwanda_official_short', ...VERSIONS });
  const refused = sentControls(old.ctl).some((c) => c.type === 'refuse' && c.reason === 'version');
  check('an older build is refused while the room has AI drivers', refused && !internals(host).members.has('peer_old'));
  host.setLobbySettings({ aiDrivers: 0 });
  const old2 = attach(host, 'room_guest_old2');
  sendCtl(old2, 'peer_old2', { type: 'hello', name: 'Old', code: 'OLD', color: '#123456', vehicle: 'lc26', trackId: 'rwanda_official_short', ...VERSIONS });
  check('an older build joins a room without them', internals(host).members.has('peer_old2'));
  const fresh = attach(host, 'room_guest_new');
  sendCtl(fresh, 'peer_new', { type: 'hello', name: 'New', code: 'NEW', color: '#123456', vehicle: 'lc26', trackId: 'rwanda_official_short', ...VERSIONS, ai: true });
  host.setLobbySettings({ aiDrivers: 1 });
  const old2Refused = sentControls(old2.ctl).some((c) => c.type === 'refuse' && c.reason === 'version');
  check('turning AI on refuses the older build already in, keeps the new one', old2Refused && !internals(host).members.has('peer_old2') && internals(host).members.has('peer_new'));
}

section('spoofing: no guest sends or speaks as an AI driver');
{
  const host = new MultiplayerSyncManager();
  host.hostLocal();
  host.setIdentity({ name: 'Host', code: 'HST', color: '#ffffff' }, 'lc26', 'rwanda_official_short');
  host.setLobbySettings({ aiDrivers: 2 });
  const a = attach(host, 'room_guest_a');
  const b = attach(host, 'room_guest_b');
  sendCtl(b, 'peer_b', { type: 'hello', name: 'B', code: 'BBB', color: '#123456', vehicle: 'lc26', trackId: 'rwanda_official_short', ...VERSIONS, ai: true });
  sendCtl(a, 'bot_1', { type: 'hello', name: 'Fake', code: 'KIG', color: '#123456', vehicle: 'lc26', trackId: 'rwanda_official_short', ...VERSIONS, ai: true });
  check('a hello under an AI id is dropped', !internals(host).members.has('bot_1'));
  b.dc.sent.length = 0;
  sendState(a, carState('bot_1'));
  check('a state under an AI id is dropped, and not relayed', !internals(host).peers.has('bot_1') && b.dc.sent.length === 0);
  // The connection that tried is not bound to the AI id: it may still speak as itself
  sendCtl(a, 'peer_a', { type: 'hello', name: 'A', code: 'AAA', color: '#123456', vehicle: 'lc26', trackId: 'rwanda_official_short', ...VERSIONS, ai: true });
  check('the same connection may still join as itself', internals(host).members.has('peer_a'));
  let finished = false;
  host.onRaceFinish = (peer) => (finished ||= peer === 'bot_1');
  host.startRace();
  sendCtl(b, 'bot_1', { type: 'finish', id: host.lobby?.race?.id ?? '', timeS: 60, penaltyS: 0, laps: 3, bestLapMs: 20000 });
  check('a finish under an AI id is never filed', !finished);
}

section('host and guest: AI cars reach the guest as cars');
{
  let hostNow = 10_000;
  let guestNow = 10_000;
  const host = new MultiplayerSyncManager({ clock: () => hostNow });
  const guest = new MultiplayerSyncManager({ clock: () => guestNow });
  host.hostLocal();
  host.setIdentity({ name: 'Host', code: 'HST', color: '#ffffff' }, 'lc26', 'rwanda_official_short');
  guest.setIdentity({ name: 'Guest', code: 'GST', color: '#00ff00' }, 'lc26', 'rwanda_official_short');
  host.setLobbySettings({ aiDrivers: 2 });
  const { atHost, atGuest } = join(host, guest);
  check('the guest joined', internals(host).members.size === 1, String(internals(host).members.size));
  check('the guest has the host\'s AI roster', guest.lobby?.ai?.length === 2 && [...guest.roomAiIds()].join() === 'bot_1,bot_2');
  // Pings both ways: the guest measures the host's clock and round trip (20 ms)
  guest.setPeerRttMs(host.localPeerId, 20);
  const start = host.startRace();
  check('the grid: players then AI', JSON.stringify(start?.grid) === JSON.stringify([host.localPeerId, guest.localPeerId, 'bot_1', 'bot_2']), JSON.stringify(start?.grid));
  check('the lobby keeps the race\'s AI', host.lobby?.ai?.length === 2 && host.lobby?.race?.id === start?.id);

  // The host publishes its AI cars for a second at 60 Hz; the guest draws them
  let states: InterpolatedPeerState[] = [];
  for (let f = 0; f < 60; f++) {
    hostNow += 1000 / 60;
    host.publishBots(hostNow, [botPacket('bot_1', 100 + f), botPacket('bot_2', 80 + f)]);
    guestNow += 1000 / 60;
    states = guest.update(guestNow, null);
  }
  const b1 = states.find((s) => s.peerId === 'bot_1');
  check('the guest draws both AI cars', states.filter((s) => s.bot).length === 2, states.map((s) => s.peerId).join());
  check('flagged bot, not an AI peer (predicted, solid, timed out like a player)', b1?.bot === true && b1.isAiPeer === false);
  check('predicted to the present (contact-ready)', b1?.contactReady === true, String(b1?.contactReady));
  const b1Sent = sentStates(atHost.dc).filter((p) => p.peerId === 'bot_1');
  check('sent at 60 Hz with a counter of its own', b1Sent.length >= 58 && b1Sent.every((p, i) => p.seq === i), `${b1Sent.length} sent, ${atHost.dc.sent.length} on the channel`);
  const rtt = internals(guest).fastestRttMs('bot_1', guestNow);
  const hostRtt = internals(guest).fastestRttMs(host.localPeerId, guestNow);
  check('timed with the round trip to the host', rtt !== null && rtt === hostRtt, `${rtt} vs host ${hostRtt}`);
  check('not a player in the connection stats', !guest.getPeerStats().some((p) => p.peerId.startsWith('bot_')));
  // A packet under an id the lobby doesn't list is dropped
  host.publishBots((hostNow += 17), [botPacket('bot_7', 10)]);
  check('the host never sends an id its lobby doesn\'t list', !sentStates(atHost.dc).some((p) => p.peerId === 'bot_7'));
  sendState(atGuest, carState('bot_3'));
  guestNow += 17;
  states = guest.update(guestNow, null);
  check('the guest drops an AI id its host doesn\'t list', !states.some((s) => s.peerId === 'bot_3'));
  // The host stops (its tab hidden, or gone): the AI cars go as a player's car would
  guestNow += 6000;
  states = guest.update(guestNow, null);
  check('they time out when the host goes quiet', !states.some((s) => s.bot), states.map((s) => s.peerId).join());
}

section('qualifying: AI times from the host');
{
  const host = new MultiplayerSyncManager();
  host.hostLocal();
  host.setIdentity({ name: 'Host', code: 'HST', color: '#ffffff' }, 'lc26', 'rwanda_official_short');
  host.setLobbySettings({ aiDrivers: 2, qualifyingMinutes: 3 });
  const q = host.startSession();
  const session = q && 'phase' in q ? q : null;
  check('qualifying lists the AI drivers', session?.times?.some((t) => t.peer === 'bot_1') === true, JSON.stringify(session?.times));
  host.reportQualifyingLap(61_000);
  host.setRoomAiQualifying(session?.id ?? '', new Map([['bot_1', 60_000], ['bot_2', 62_000], ['peer_fake', 1000]]));
  const times = host.lobby?.session?.times ?? [];
  check('their times go in, sorted with the players\'', times.map((t) => t.peer).join() === ['bot_1', host.localPeerId, 'bot_2'].join(), JSON.stringify(times));
  check('nothing else is set through it', !internals(host).qualifyingLaps.has('peer_fake'));
  const start = host.startRace();
  check('the grid comes from those times', JSON.stringify(start?.grid) === JSON.stringify(['bot_1', host.localPeerId, 'bot_2']), JSON.stringify(start?.grid));
}


// =====================================================================================================================
// Room races, host and guest stepped as the page steps them (scripts/lib/room-race-harness.ts)
// =====================================================================================================================
const TRACK = 'rwanda_official_short';
const circuit = loadCircuit(TRACK);
if (!circuit) {
  console.log(`\nSKIP  room races: ${TRACK} isn't here (a hosted circuit not downloaded)`);
} else {
  const { track, root } = circuit;
  /** Internals of an AI car the tests reach into (to retire one) */
  const fieldCar = (h: RoomRaceHarness, code: string) =>
    (h.roomAi.current?.field as unknown as { cars: { code: string; retired: boolean; retiredAtS: number | null; control: { retire(): void } | null }[] }).cars.find((c) => c.code === code);
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;
  const pct = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * q)] ?? NaN;

  section('a room race: host, guest and two AI cars (RISE short, a lap, standing start, race control on)');
  {
    // Every run the same race: the start's hold before the lights go out is random (multiplayer-sync.ts startRace), as
    // are the peer and race ids and the player's damage; the AI cars have the harness's seed already
    const realRandom = Math.random;
    Math.random = seededRng(1);
    const h = new RoomRaceHarness(track, root, { trackId: TRACK, vehicle: 'lc26', aiDrivers: 2, laps: 1, stewards: true, damage: 'full', guest: true });
    const g = h.guest!;
    const lapM = track.totalLengthM;
    /** Frames each side resolved its own half of a contact between the guest's car and an AI car */
    const guestAiContact = () => ({
      aiSide: [...(h.roomAi.current?.playerContacts ?? new Map<string, number>()).entries()].filter(([k]) => k.endsWith(`>${g.mp.localPeerId}`)).reduce((n, [, v]) => n + v, 0),
      guestSide: [...g.hits.entries()].filter(([k]) => k.startsWith('bot_')).reduce((n, [, v]) => n + v, 0),
    });
    // (typed by its cast: the closure below sets it, which a `: number | null` annotation would narrow away here)
    let touchedAtS = null as number | null;
    /**
     * The guest's autopilot drives blind to traffic and the AI cars give it room, so a touch between them was left to
     * chance (and stopped coming as the cars changed): the guest leans on the first AI car it draws alongside, aiming its
     * line (`aiLineBiasM`) at that car until each side has resolved its own half of the contact, then drives its line
     */
    const leanOnAlongsideAiCar = (raceTimeS: number) => {
      if (touchedAtS !== null) return;
      const { aiSide, guestSide } = guestAiContact();
      if (aiSide > 0 && guestSide > 0) {
        touchedAtS = raceTimeS;
        g.car.aiLineBiasM = 0;
        return;
      }
      const lat = g.car.lateralOffsetM;
      let aimLat: number | null = null;
      for (const p of g.peers) {
        if (!p.bot) continue;
        const at = track.projectWorldToTrack(p.position.x, p.position.z, g.car.sMeters);
        const aheadM = ((at.s - g.car.sMeters + 1.5 * lapM) % lapM) - lapM / 2;
        if (Math.abs(aheadM) < 4 && (aimLat === null || Math.abs(at.lateralOffset - lat) < Math.abs(aimLat - lat))) aimLat = at.lateralOffset;
      }
      const bias = g.car.aiLineBiasM ?? 0;
      g.car.aiLineBiasM = aimLat === null ? bias * 0.95 : Math.max(-7, Math.min(7, bias + 0.1 * (aimLat - lat)));
    };
    // The room's lobby, the cars driving round in practice: no AI car anywhere
    let botsInPractice = 0;
    for (let i = 0; i < 120; i++) {
      h.step();
      botsInPractice += h.host.peers.filter((p) => p.bot).length + g.peers.filter((p) => p.bot).length + (h.roomAi.current ? 1 : 0);
    }
    check('no AI car in the room\'s practice (host, guest, no AI field)', botsInPractice === 0, String(botsInPractice));
    const start = h.startRace(1000);
    check('with a player rival it is a room race (race history kind)', h.host.race?.status(h.host.frame!, 0).aiRivalsOnly !== true);
    check('the race starts on the guest too', g.race?.start.id === start?.id && start?.grid.filter((id) => id.startsWith('bot_')).length === 2, JSON.stringify(start?.grid));
    let onGridMaxKmh = 0;
    const launchAt = new Map<string, number>();
    let racingFrames = 0;
    let guestSawBoth = 0;
    const errs: number[] = [];
    let retiredAt: number | null = null;
    let lastFinishS: number | null = null;
    let finalAtS: number | null = null;
    const hadDisconnected: string[] = [];
    for (let i = 0; i < 60 * 200; i++) {
      h.step();
      const f = h.host.frame!;
      const hostBots = h.host.peers.filter((p) => p.bot);
      if (f.phase !== 'racing') {
        for (const b of hostBots) onGridMaxKmh = Math.max(onGridMaxKmh, b.speedKmh);
        continue;
      }
      racingFrames++;
      leanOnAlongsideAiCar(f.raceTimeS);
      for (const b of hostBots) if (b.speedKmh > 20 && !launchAt.has(b.peerId)) launchAt.set(b.peerId, f.raceTimeS);
      const seen = g.peers.filter((p) => p.bot);
      if (seen.length === hostBots.length && hostBots.length > 0) guestSawBoth++;
      for (const b of seen) {
        const hb = hostBots.find((x) => x.peerId === b.peerId);
        if (hb && hb.speedKmh > 30) errs.push(b.position.distanceTo(hb.position));
      }
      // Forty seconds in, the second AI car is wrecked
      if (retiredAt === null && f.raceTimeS > 40) {
        const car = fieldCar(h, 'MUS');
        if (car) {
          car.retired = true;
          car.retiredAtS = f.raceTimeS;
          car.control?.retire();
          retiredAt = f.raceTimeS;
        }
      }
      const gs = g.race!.status(g.frame!, g.car.vxMs);
      for (const s of gs.standings) if (s.dnfReason === 'disconnected' && !hadDisconnected.includes(s.driverCode)) hadDisconnected.push(s.driverCode);
      const rows = h.host.result?.rows ?? [];
      const fins = rows.filter((r) => r.timeS !== null).map((r) => r.timeS! - r.penaltyS);
      if (fins.length > 0) lastFinishS = Math.max(...fins);
      if (h.host.result?.final && finalAtS === null) finalAtS = f.raceTimeS;
      if (h.host.result?.final && g.result?.final) break;
    }
    check('the AI cars stand on the grid until the lights go out', onGridMaxKmh < 1, `${onGridMaxKmh.toFixed(2)} km/h`);
    const launches = [...launchAt.values()];
    check('they launch at lights out, each after its reaction', launches.length === 2 && launches.every((t) => t > 0.1 && t < 3), launches.map((t) => t.toFixed(2)).join(', '));
    check('the guest draws both AI cars all race', racingFrames > 0 && guestSawBoth / racingFrames > 0.97, `${guestSawBoth}/${racingFrames} frames`);
    check('where the host has them (30 ms each way)', median(errs) < 0.5 && pct(errs, 0.95) < 1.5, `median ${median(errs).toFixed(2)} m, p95 ${pct(errs, 0.95).toFixed(2)} m`);
    const { aiSide, guestSide } = guestAiContact();
    check(
      'the guest and an AI car touched, each side resolving its own half',
      aiSide > 0 && guestSide > 0,
      `AI side ${aiSide} frames, guest side ${guestSide} frames, by ${touchedAtS?.toFixed(1)} s`,
    );
    const rows = h.host.result?.rows ?? [];
    const b1 = rows.find((r) => r.peer === 'bot_1');
    const b2 = rows.find((r) => r.peer === 'bot_2');
    check('the result goes final with the AI cars in it', h.host.result?.final === true && g.result?.final === true && b1?.timeS != null && !b1.dnf, JSON.stringify(rows));
    check('the wrecked AI car is classified DNF', retiredAt !== null && b2?.dnf === true && b2.timeS === null, JSON.stringify(b2));
    check(
      'and it doesn\'t hold the close (final when the last car running is in, not 90 s on)',
      finalAtS !== null && lastFinishS !== null && finalAtS - lastFinishS < 2,
      `last finish ${lastFinishS?.toFixed(1)} s, final at ${finalAtS?.toFixed(1)} s`,
    );
    const gst = g.race!.status(g.frame!, 0);
    const mus = gst.standings.find((s) => s.driverCode === 'MUS');
    check('the guest shows it retired, not disconnected', mus?.retired === true && mus.dnfReason === 'damage' && hadDisconnected.length === 0, `${mus?.dnfReason}; disconnected: ${hadDisconnected.join(',') || 'none'}`);
    check(
      'the tower and the results tag the AI cars, and only them',
      gst.standings.filter((x) => x.ai).map((x) => x.driverCode).sort().join() === 'KIG,MUS' && (gst.results ?? []).filter((r) => r.ai).length === 2 && !(gst.results ?? []).some((r) => r.ai && r.isPlayer),
      gst.standings.map((x) => `${x.driverCode}${x.ai ? '(AI)' : ''}`).join(' '),
    );
    check('the lobby says it is out', h.host.mp.lobby?.ai?.find((a) => a.id === 'bot_2')?.out === true && g.mp.lobby?.ai?.find((a) => a.id === 'bot_2')?.out === true);
    const onBots = [...h.host.calls, ...g.calls].filter((c) => c.peer.startsWith('bot_'));
    check('race control never calls an AI car', onBots.length === 0, JSON.stringify(onBots));
    const aiContacts = h.host.calls.filter((c) => c.other?.startsWith('bot_'));
    console.log(`      race control on contacts with AI cars: ${aiContacts.map((c) => `${c.kind} ${c.peer}`).join(', ') || 'none'}`);
    // Back to the lobby: the AI cars are gone on both sides at once
    h.host.mp.abortRace();
    let botsAfter = 0;
    for (let i = 0; i < 30; i++) {
      h.step();
      if (i > 5) botsAfter += g.peers.filter((p) => p.bot).length + h.host.peers.filter((p) => p.bot).length;
    }
    check('back in the lobby the AI cars are gone (host and guest)', botsAfter === 0 && h.roomAi.current === null, String(botsAfter));
    Math.random = realRandom;
  }

  section('a rolling start, the host alone with one AI car');
  {
    const h = new RoomRaceHarness(track, root, { trackId: TRACK, vehicle: 'lc26', aiDrivers: 1, laps: 1, startType: 'rolling', guest: false });
    const start = h.startRace(500);
    check('every rival is AI: no room race won or lost (race history kind)', start !== null && h.host.race?.status(h.host.frame!, 0).aiRivalsOnly === true);
    let pace: number | undefined;
    let formationMax = 0;
    let greenAt: number | null = null;
    let afterGreenMax = 0;
    for (let i = 0; i < 60 * 40; i++) {
      h.step();
      const f = h.host.frame!;
      const race = h.host.race!;
      const bot = h.host.peers.find((p) => p.bot);
      if (f.phase !== 'racing' || !bot) continue;
      const p = race.rollingTargetPaceMs;
      if (p !== undefined) {
        pace ??= p;
        formationMax = Math.max(formationMax, bot.speedKmh / 3.6);
      } else {
        greenAt ??= f.raceTimeS;
        afterGreenMax = Math.max(afterGreenMax, bot.speedKmh / 3.6);
      }
    }
    check('the AI car holds the formation pace', pace !== undefined && formationMax <= pace + 2, `pace ${pace?.toFixed(1)} m/s, max ${formationMax.toFixed(1)} m/s`);
    check('and races once it goes green', greenAt !== null && afterGreenMax > (pace ?? 0) + 15, `green at ${greenAt?.toFixed(1)} s, then ${afterGreenMax.toFixed(1)} m/s`);
  }

  section('qualifying: AI times, no AI car on track');
  {
    const h = new RoomRaceHarness(track, root, { trackId: TRACK, vehicle: 'lc26', aiDrivers: 2, laps: 1, qualifyingMinutes: 3, guest: true });
    for (let i = 0; i < 90; i++) h.step();
    const q = h.host.mp.startSession();
    let bots = 0;
    for (let i = 0; i < 300; i++) {
      h.step();
      bots += h.host.peers.filter((p) => p.bot).length + h.guest!.peers.filter((p) => p.bot).length + (h.roomAi.current ? 1 : 0);
    }
    check('qualifying is on, with the AI drivers in its table', h.guest!.mp.activeQualifying?.id === (q as { id?: string } | null)?.id && (h.guest!.mp.lobby?.session?.times ?? []).filter((t) => t.peer.startsWith('bot_')).length === 2);
    check('no AI car on track in qualifying (host, guest, no AI field)', bots === 0, String(bots));
    const times = (h.guest!.mp.lobby?.session?.times ?? []).filter((t) => t.peer.startsWith('bot_'));
    check('the AI drivers have times, made from the circuit\'s line check', times.length === 2 && times.every((t) => t.ms !== null && t.ms > 60_000 && t.ms < 200_000), JSON.stringify(times));
    const start = h.host.mp.startRace(500);
    const order = (start?.grid ?? []).map((id) => id.startsWith('bot_') ? id : 'player');
    console.log(`      grid from qualifying: ${order.join(', ')} (${times.map((t) => `${t.peer} ${((t.ms ?? 0) / 1000).toFixed(3)}`).join(', ')})`);
    check('the grid is drawn from those times', start !== null && start.grid.indexOf('bot_1') >= 0 && start.qualifying?.some((t) => t.peer === 'bot_1' && t.ms === times.find((x) => x.peer === 'bot_1')?.ms) === true);
  }

  section('a full room: 16 players and 2 AI cars on the grid');
  {
    const car = autopilotCar('lc26', track, root);
    const spots = (rolling: boolean) =>
      Array.from({ length: 18 }, (_, slot) => {
        car.resetToStartGrid(rolling, slot, rolling ? 18 : undefined, true);
        return { s: car.sMeters, lat: car.lateralOffsetM, ok: Number.isFinite(car.worldPosition.x) && Number.isFinite(car.worldPosition.z) };
      });
    for (const rolling of [false, true]) {
      const g = spots(rolling);
      const L = track.totalLengthM;
      const back = (i: number) => ((g[0].s - g[i].s) % L + L) % L;
      const inOrder = g.every((p, i) => p.ok && (i === 0 || back(i) > back(i - 1) - 0.5));
      const onRoad = g.every((p) => Math.abs(p.lat) < track.getSampleAtDistance(p.s).width / 2);
      check(`${rolling ? 'rolling' : 'standing'}: all 18 slots on the road, each behind the last`, inOrder && onRoad, `slot 18 is ${back(17).toFixed(0)} m behind pole`);
    }
  }

  section('a guest leaves the race; the host races on with its AI cars');
  {
    const h = new RoomRaceHarness(track, root, { trackId: TRACK, vehicle: 'lc26', aiDrivers: 2, laps: 2, guest: true });
    h.startRace(500);
    for (let i = 0; i < 60 * 8; i++) h.step();
    const g = h.guest!;
    const before = g.peers.filter((p) => p.bot).length;
    // As the game does when a guest leaves a race: out of it, back to practice (laps there go to the boards)
    g.mp.leaveRace();
    g.race = null;
    let botsAfter = 0;
    for (let i = 0; i < 60 * 4; i++) {
      h.step();
      if (i > 0) botsAfter += g.peers.filter((p) => p.bot).length;
    }
    const hostStill = h.roomAi.current !== null && h.host.peers.filter((p) => p.bot).length === 2;
    check('the guest in practice never sees the AI cars the host still races', before === 2 && botsAfter === 0 && hostStill, `${before} before, ${botsAfter} after; host racing them: ${hostStill}`);
  }

  section('the host in its pause menu, and back from a hidden tab');
  {
    const h = new RoomRaceHarness(track, root, { trackId: TRACK, vehicle: 'lc26', aiDrivers: 2, laps: 3, guest: true });
    h.startRace(500);
    for (let i = 0; i < 60 * 10; i++) h.step();
    const dist = () => h.host.peers.filter((p) => p.bot).map((p) => p.race?.dist ?? 0);
    const d0 = dist();
    const hostPos = h.host.car.worldPosition.clone();
    h.hostPaused = true;
    let guestSaw = 0;
    for (let i = 0; i < 60 * 6; i++) {
      h.step();
      if (h.guest!.peers.filter((p) => p.bot).length === 2) guestSaw++;
    }
    const d1 = dist();
    const moved = h.host.car.worldPosition.distanceTo(hostPos);
    check('the AI cars race on while the host is paused', d1.length === 2 && d1.every((d, i) => d - d0[i] > 150), `${d0.map((d) => d.toFixed(0)).join(',')} -> ${d1.map((d) => d.toFixed(0)).join(',')} m`);
    check('the guest keeps seeing them', guestSaw > 60 * 6 - 5, `${guestSaw}/${60 * 6} frames`);
    check('nothing moves the paused host\'s car', moved < 0.01, `${moved.toFixed(3)} m`);
    h.hostPaused = false;
    for (let i = 0; i < 30; i++) h.step();
    // A hidden tab: no frame for 5 s, then one. The AI cars step at most 0.1 s: they lose the distance, they don't leap
    const before = dist();
    h.stepAfterGap(5000);
    const after = dist();
    const jump = Math.max(...after.map((d, i) => d - before[i]));
    check('back from a 5 s gap the AI cars step 0.1 s at most (no leap)', jump < 12, `${jump.toFixed(1)} m in the frame`);
  }

  section('the host leaves mid-race');
  {
    const h = new RoomRaceHarness(track, root, { trackId: TRACK, vehicle: 'lc26', aiDrivers: 2, laps: 2, guest: true });
    h.startRace(500);
    for (let i = 0; i < 60 * 8; i++) h.step();
    const before = h.guest!.peers.filter((p) => p.bot).length;
    h.hostLeaves();
    h.step();
    const status = h.guest!.mp.status;
    check('the guest is told the host is gone', status.state === 'error', status.statusText);
    for (let i = 0; i < 60 * 6; i++) h.step();
    const after = h.guest!.peers.filter((p) => p.bot).length;
    check('the AI cars go with the host (as its own car does)', before === 2 && after === 0 && h.guest!.peers.length === 0, `${before} before, ${after} after`);
  }
}

console.log(failures.length === 0 ? '\nAll room AI checks passed.' : `\n${failures.length} FAILED:\n  ${failures.join('\n  ')}`);
process.exit(failures.length === 0 ? 0 : 1);
