/**
 * Race control's calls as a car in the race takes them (race-steward.ts makes them; wire.ts `steward` carries them):
 * which cars race as ghosts and until when, which are out of the race, what the player was told, and an order to go
 * back to the pits. The messages are made here, in the player's language, from the call's kind and reason.
 *
 * A ghost passes through every car and every car through it: both ends must agree, so every car applies the same
 * calls (and the race's ghosted cars from its start) to every pair it judges.
 *
 * No three.js and no DOM.
 */
import { text as tx } from '../../text';
import type { RaceControlFeedMessage } from '../../../types/f1';
import type { StewardCall } from '../wire';

/** A message stays on the feed this long (s); a warning with a countdown, until its time is up */
const MESSAGE_LIFE_S = 6;

interface Shown {
  call: StewardCall;
  /** Race time it arrived (s) */
  atS: number;
}

export class StewardClient {
  private readonly seen = new Set<number>();
  private readonly ghostUntilS = new Map<string, number>();
  private readonly out = new Set<string>();
  private readonly ghostAllRace: Set<string>;
  private readonly shown: Shown[] = [];
  private pitsOrdered = false;
  /** The player's own car was disqualified or taken out by race control */
  selfOut: 'dq' | 'removed' | null = null;

  constructor(
    private readonly localPeerId: string,
    ghostedPeers: readonly string[] = [],
  ) {
    this.ghostAllRace = new Set(ghostedPeers);
  }

  /** Takes a call (a repeat of one already taken changes nothing) at race time `raceTimeS` */
  apply(call: StewardCall, raceTimeS: number): void {
    if (this.seen.has(call.n)) return;
    this.seen.add(call.n);
    if (call.ghostS) {
      const until = call.ghostUntilS ?? raceTimeS + call.ghostS;
      this.ghostUntilS.set(call.peer, Math.max(this.ghostUntilS.get(call.peer) ?? -Infinity, until));
    }
    if (call.kind === 'dq' || call.kind === 'removed') this.out.add(call.peer);
    if (call.peer === this.localPeerId) {
      if (call.kind === 'dq') this.selfOut = 'dq';
      if (call.kind === 'removed') this.selfOut ??= 'removed';
      if (call.kind === 'pits') this.pitsOrdered = true;
    }
    if (this.mine(call) || call.kind === 'dq' || call.kind === 'removed') {
      this.shown.push({ call, atS: raceTimeS });
      if (this.shown.length > 20) this.shown.splice(0, this.shown.length - 20);
    }
  }

  private mine(call: StewardCall): boolean {
    return call.peer === this.localPeerId || call.other === this.localPeerId;
  }

  /** The car races as a ghost now: ghosted for the race, for a while after a call, or out of it */
  ghosted(peerId: string, raceTimeS: number): boolean {
    return this.ghostAllRace.has(peerId) || this.out.has(peerId) || (this.ghostUntilS.get(peerId) ?? -Infinity) > raceTimeS;
  }

  /** Disqualified or taken out by race control */
  isOut(peerId: string): boolean {
    return this.out.has(peerId);
  }

  /** An order to go back to the pits, once (the caller moves the car) */
  takePitsOrder(): boolean {
    const was = this.pitsOrdered;
    this.pitsOrdered = false;
    return was;
  }

  /** The messages for the race control feed now, newest first; `codeOf` names a car by its code */
  feed(raceTimeS: number, codeOf: (peerId: string) => string): RaceControlFeedMessage[] {
    const out: RaceControlFeedMessage[] = [];
    for (let i = this.shown.length - 1; i >= 0; i--) {
      const { call, atS } = this.shown[i];
      const life = call.inS ? Math.max(MESSAGE_LIFE_S, call.inS) : MESSAGE_LIFE_S;
      if (raceTimeS - atS > life || raceTimeS < atS - 1) continue;
      const m = this.message(call, codeOf, Math.max(0, Math.ceil((call.inS ?? 0) - (raceTimeS - atS))));
      if (m) out.push({ id: 100_000 + call.n, ...m });
    }
    return out;
  }

  private message(call: StewardCall, codeOf: (peerId: string) => string, inS: number): Omit<RaceControlFeedMessage, 'id'> | null {
    const me = call.peer === this.localPeerId;
    const other = call.other ? codeOf(call.other) : '';
    const car = codeOf(call.peer);
    const reason = (): string => {
      switch (call.reason) {
        case 'collision':
          return tx('game.raceControl.reasonCollision', { car: other });
        case 'punt':
          return tx('game.raceControl.reasonPunt', { car: other });
        case 'contact':
          return tx('game.raceControl.reasonContact');
        case 'incident_limit':
          return tx('game.raceControl.reasonIncidentLimit');
        case 'wrong_way':
          return tx('game.raceControl.reasonWrongWay');
        case 'blocking':
          return tx('game.raceControl.reasonBlocking');
        case 'weaving':
          return tx('game.raceControl.reasonWeaving');
        case 'blue_flag':
          return tx('game.raceControl.reasonBlueFlag');
        default:
          return '';
      }
    };
    switch (call.kind) {
      case 'investigation':
        return { kind: 'investigation', text: tx('game.raceControl.contactWith', { car: me ? other : car }), detail: tx('game.raceControl.underInvestigation') };
      case 'nfa':
        return { kind: 'nfa', text: tx('game.raceControl.racingIncident'), detail: tx('game.raceControl.noFurtherAction') };
      case 'warning': {
        if (call.reason === 'contact') return { kind: 'warning', text: tx('game.raceControl.warning'), detail: tx('game.raceControl.contactWith', { car: other }) };
        if (!me) return null;
        if (call.reason === 'blue_flag') return { kind: 'warning', text: tx('game.raceControl.blueFlagWarning'), detail: tx('game.raceControl.letThrough', { car: other }) };
        if (call.reason === 'weaving') return { kind: 'warning', text: tx('game.raceControl.warning'), detail: tx('game.raceControl.reasonWeaving') };
        const wrongWay = call.reason === 'wrong_way';
        const advice = tx(wrongWay ? 'game.raceControl.wrongWayDetail' : 'game.raceControl.blockingDetail');
        const detail = call.next && inS > 0 ? tx(call.next === 'pits' ? 'game.raceControl.pitsIn' : 'game.raceControl.removedIn', { detail: advice, seconds: inS }) : advice;
        return { kind: 'warning', text: tx(wrongWay ? 'game.raceControl.wrongWay' : 'game.raceControl.blocking'), detail };
      }
      case 'time_penalty':
        return {
          kind: 'penalty',
          text: me ? tx('game.raceControl.yourPenalty', { seconds: call.seconds ?? 0 }) : tx('game.raceControl.carPenalty', { car, seconds: call.seconds ?? 0 }),
          detail: reason(),
        };
      case 'ghost':
        return me ? { kind: 'info', text: tx('game.raceControl.ghosted', { seconds: call.ghostS ?? 0 }), detail: tx('game.raceControl.ghostedDetail') } : null;
      case 'dq':
        return { kind: 'penalty', text: me ? tx('game.raceControl.disqualified') : tx('game.raceControl.carDisqualified', { car }), detail: reason() };
      case 'pits':
        return me ? { kind: 'warning', text: tx('game.raceControl.sentToPits'), detail: reason() } : null;
      case 'removed':
        return { kind: 'retired', text: me ? tx('game.raceControl.removed') : tx('game.raceControl.carRemoved', { car }), detail: reason() };
      default:
        return null;
    }
  }
}
