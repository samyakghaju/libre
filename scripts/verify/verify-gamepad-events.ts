/**
 * Controller input events (input/gamepad-events.ts): with the setting off the controllers are polled exactly as before;
 * on, each frame gets the newer of the poll and the last event's snapshot, never older values than polling gives, and
 * the same mapping makes the same frame of them. Checked on a synthetic 250 Hz pad trace against a browser poll that
 * lags the reports, with the events injected (no browser here has them yet):
 *   npx tsx scripts/verify/verify-gamepad-events.ts
 */
import assert from "node:assert/strict";
import { connectedPads, DEFAULT_WHEEL_SETTINGS, DeviceInputReader, type PadLike } from "../../src/lib/input/device-input";
import { GAMEPAD_EVENT_NAMES, GamepadEventSource, gamepadEvents, type PadSnapshot } from "../../src/lib/input/gamepad-events";
import { DEFAULT_PLAYER_SETTINGS } from "../../src/lib/settings/player-settings";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const ID = "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)";

/** The pad's true state at report k (a 250 Hz report stream): steering, both triggers and A toggling */
function report(k: number, index = 0, id = ID): PadSnapshot & { mapping: string; connected: boolean } {
  const t = k * 4;
  const steer = Math.round(Math.sin(t / 180) * 32767) / 32767;
  const throttle = Math.max(0, Math.round(Math.sin(t / 300) * 255) / 255);
  const brake = Math.max(0, Math.round(-Math.sin(t / 300) * 255) / 255);
  const a = Math.floor(t / 150) % 2 === 1;
  const buttons = Array.from({ length: 17 }, (_, i) => {
    if (i === 7) return { value: throttle, pressed: throttle > 0.1 };
    if (i === 6) return { value: brake, pressed: brake > 0.1 };
    if (i === 0) return { value: a ? 1 : 0, pressed: a };
    return { value: 0, pressed: false };
  });
  return { id, index, mapping: "standard", connected: true, timestamp: t, axes: [steer, 0, 0, 0], buttons };
}

/** A gamepad event as the browser dispatches it */
function padEvent(name: string, snap: PadSnapshot): Event {
  const e = new Event(name);
  Object.defineProperty(e, "gamepad", { value: snap });
  return e;
}

const settings = { wheel: DEFAULT_WHEEL_SETTINGS, padButtons: DEFAULT_PLAYER_SETTINGS.padButtons };

check("off (not attached): the polled pad itself, whatever events say", () => {
  const src = new GamepadEventSource();
  const polled = report(10);
  assert.equal(src.freshest(polled), polled);
});

check("on: a pad no event has spoken for, an older snapshot, another device in the slot: the poll", () => {
  const src = new GamepadEventSource();
  const target = new EventTarget();
  src.attach(target);
  const polled = report(10);
  assert.equal(src.freshest(polled), polled, "no event yet");
  target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[0], report(9)));
  assert.equal(src.freshest(polled), polled, "older snapshot");
  target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[0], report(12, 0, "Another pad")));
  assert.equal(src.freshest(polled), polled, "another device");
  target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[1], report(10)));
  assert.equal(src.freshest(polled), polled, "the same report: the poll");
  src.attach(null);
  target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[0], report(30)));
  assert.equal(src.events, 3, "detached: no more events counted");
});

check("on: a newer snapshot gives its axes and buttons, the polled pad its id, mapping and rumble", () => {
  const src = new GamepadEventSource();
  const target = new EventTarget();
  src.attach(target);
  const rumble = { playEffect() {} };
  const polled = { ...report(10), vibrationActuator: rumble };
  target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[0], report(13)));
  // An out-of-order older event after it is ignored
  target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[1], report(11)));
  const got = src.freshest(polled) as PadLike & { timestamp: number; vibrationActuator: unknown };
  assert.notEqual(got, polled);
  assert.equal(got.timestamp, report(13).timestamp);
  assert.deepEqual(got.axes, report(13).axes);
  assert.deepEqual(got.buttons, report(13).buttons);
  assert.equal(got.id, ID);
  assert.equal(got.mapping, "standard");
  assert.equal(got.vibrationActuator, rumble);
});

check("a synthetic trace: every frame as fresh as the poll or fresher, the true state of its time, the same mapping", () => {
  // The browser copies the newest report into the poll every 8 ms, 1-3 ms late; the game reads at 60 Hz. Events come
  // with every report
  const target = new EventTarget();
  const src = new GamepadEventSource();
  src.attach(target);
  const viaPoll = new DeviceInputReader();
  const viaEvents = new DeviceInputReader();
  const sameRef = new DeviceInputReader();
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let pollCopy = report(0);
  let nextCopyMs = 8;
  let k = 0;
  let fresher = 0;
  let gainMs = 0;
  let frames = 0;
  for (let frameMs = 16.667; frameMs < 3000; frameMs += 16.667) {
    while ((k + 1) * 4 <= frameMs) {
      k++;
      target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[0], report(k)));
    }
    while (nextCopyMs <= frameMs) {
      const lagMs = 1 + rand() * 2;
      pollCopy = report(Math.floor((nextCopyMs - lagMs) / 4));
      nextCopyMs += 8;
    }
    const merged = src.freshest(pollCopy) as PadSnapshot & PadLike;
    frames++;
    assert.ok(merged.timestamp >= pollCopy.timestamp, `frame ${frames}: older than the poll`);
    const truth = report(merged.timestamp / 4);
    assert.deepEqual(merged.axes, truth.axes, `frame ${frames}: axes are the report of their time`);
    assert.deepEqual(merged.buttons, truth.buttons, `frame ${frames}: buttons are the report of their time`);
    if (merged !== pollCopy) {
      fresher++;
      gainMs += merged.timestamp - pollCopy.timestamp;
    }
    const a = viaPoll.read([pollCopy], settings, 1 / 60);
    const b = viaEvents.read([merged], settings, 1 / 60);
    // The mapping is a function of the values: the same values make the same frame (a reader fed the snapshot's
    // values as a plain poll agrees with the reader fed the merged pad, edges included)
    const c = sameRef.read([{ ...truth }], settings, 1 / 60);
    assert.deepEqual({ ...b, pressed: [...b.pressed], held: [...(b.held ?? [])] }, { ...c, pressed: [...c.pressed], held: [...(c.held ?? [])] });
    if (merged === pollCopy) assert.ok(Number.isFinite(a.throttle));
  }
  assert.ok(fresher > frames * 0.5, `${fresher} of ${frames} frames fresher`);
  console.log(`      ${fresher} of ${frames} frames fresher than the poll, by ${(gainMs / Math.max(1, fresher)).toFixed(1)} ms on average`);
});

check("events that stop while the poll goes on: the poll at the next read, whatever the timestamps say", () => {
  const src = new GamepadEventSource();
  const target = new EventTarget();
  src.attach(target);
  // Events from a clock far ahead of the poll's (nothing promises one clock), then silence while the pad still reports
  const ahead = (k: number) => ({ ...report(k), timestamp: report(k).timestamp + 1e6 });
  target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[0], ahead(20)));
  assert.deepEqual((src.freshest(report(18)) as PadLike).axes, report(20).axes, "while events flow: the snapshot");
  target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[0], ahead(22)));
  assert.deepEqual((src.freshest(report(21)) as PadLike).axes, report(22).axes);
  // No event since, the poll moved on: the poll, from now on
  const polled = report(40);
  assert.equal(src.freshest(polled), polled, "stalled events: the poll");
  const p41 = report(41);
  assert.equal(src.freshest(p41), p41, "and it stays the poll");
  const later = report(42);
  assert.equal(src.freshest(later), later);
  // An idle pad (no new report, no event) keeps the last snapshot meanwhile
  const idle = new GamepadEventSource();
  idle.attach(target);
  target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[0], report(51)));
  const still = report(50);
  assert.deepEqual((idle.freshest(still) as PadLike).axes, report(51).axes);
  assert.deepEqual((idle.freshest(still) as PadLike).axes, report(51).axes, "nothing moved: still the snapshot");
  // Unplugged: the slot forgets its snapshot
  const unplug = new Event("gamepaddisconnected");
  Object.defineProperty(unplug, "gamepad", { value: { index: 0 } });
  target.dispatchEvent(unplug);
  assert.equal(idle.freshest(still), still);
  src.attach(null);
  idle.attach(null);
});

check("connectedPads: off, the browser's own pads; on, the merged ones", () => {
  const polled = { ...report(10), vibrationActuator: null };
  const had = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { getGamepads: () => [polled, null] } });
  const hadWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    gamepadEvents.attach(null);
    const off = connectedPads();
    assert.equal(off.length, 1);
    assert.equal(off[0], polled, "off: the browser's pad object itself");
    const target = new EventTarget();
    gamepadEvents.attach(target);
    assert.equal(connectedPads()[0], polled, "on, no event yet: the same");
    target.dispatchEvent(padEvent(GAMEPAD_EVENT_NAMES[0], report(15)));
    const on = connectedPads()[0] as PadLike & { timestamp: number };
    assert.equal(on.timestamp, report(15).timestamp);
    assert.deepEqual(on.axes, report(15).axes);
  } finally {
    gamepadEvents.attach(null);
    if (had) Object.defineProperty(globalThis, "navigator", had);
    if (hadWindow) Object.defineProperty(globalThis, "window", hadWindow);
  }
});

console.log(`${passed} gamepad event checks passed`);
