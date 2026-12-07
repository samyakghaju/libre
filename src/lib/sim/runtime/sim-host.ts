/**
 * The page's end of the simulation: gives the game a stand-in for the player's car (`remote-car.ts`) and decides,
 * frame by frame, whether the simulation behind the transport drives it or the page does.
 *
 * The transport is the worker (`worker-sim-host.ts`), or for the headless checks a `SimRuntime` in the same thread
 * whose every message is cloned as `postMessage` would (`loopbackTransport`).
 */
import type * as THREE from "three";
import type { VehicleModelId } from "@/types/f1";
import { lc26OnRigidBody } from "@/lib/cars/lc26-engine";
import { getActiveTrackSource } from "@/lib/track-data";
import type { SimulatorCar } from "../simulator-car";
import type { CarSimProfile } from "../f12026-car/F12026CarSim";
import { linearRackTrailOn } from "../f12026-car/steering-torque";
import { trackColliderData } from "../track-colliders";
import { createRemoteCar, type RemoteCar } from "./remote-car";
import { commandTransfer, eventTransfer, type PageRaceControl, type RaceCommand, type SimCommand, type SimEvent } from "./sim-protocol";
import { SimRuntime } from "./sim-runtime";
import { createSharedWords, SHARED_FRAMES } from "./sim-shared";
import type { OpenFfbSocket } from "./worker-ffb";

export interface SimTransport {
  post(command: SimCommand): void;
  /** Calls `listener` with every event from the simulation; returns the unsubscribe */
  listen(listener: (event: SimEvent) => void): () => void;
  dispose(): void;
  /** The memory the page shares with the simulation (`sim-shared.ts`), when it does */
  readonly shared?: Int32Array | null;
  /**
   * Why the simulation behind the transport has stopped for good (a worker that could not start, or died), or null
   * while it runs. A car adopted after that is the page's from the start: nothing would ever answer it
   */
  readonly failed?: string | null;
}

/**
 * Lockstep frames so far: sent to the simulation, handled there (as the page knows it), and held back while it was
 * behind (`remote-car.ts`: their time went with the next frame sent)
 */
export interface LockstepFrames {
  sent: number;
  answered: number;
  held: number;
}

export interface SimHost {
  /**
   * The car to hand to the game in place of `twin` (the page's own car of that model). `trackRoot`: the circuit's
   * loaded mesh when the twin was built on it already (a root loaded later reaches the car's `attachTrackRoot`).
   * `bodyPlan`: the plan of another body the car wears, as the twin was given it. `profile`: the car's own physics,
   * when it has them (a mod car's), as the twin was built on
   */
  adopt(
    twin: SimulatorCar,
    vehicle: VehicleModelId,
    trackRoot?: THREE.Object3D | null,
    bodyPlan?: readonly (readonly [number, number])[],
    profile?: CarSimProfile
  ): SimulatorCar;
  /**
   * Once per frame, after the frame's step: the simulation behind the transport drives the adopted car when
   * `wantRemote` and it is able to, else the page does
   */
  endFrame(wantRemote: boolean): void;
  /** The simulation behind the transport is driving the adopted car */
  readonly remote: boolean;
  /**
   * The adopted car runs in lockstep with the frames (a steering wheel's car, and every car online): set before the
   * frame's step. The simulation steps it by each frame's own time as the frame's controls arrive, as the page would have
   */
  lockstep: boolean;
  /**
   * The race control the page answers for the adopted car (an online race's, for its overtaking aids), as of the frame:
   * set before the frame's step, it goes with a lockstep frame's controls. Null: the car's own
   */
  raceControl: PageRaceControl | null;
  /** The simulation behind the transport drove the adopted car in the frame just ended (`endFrame`) */
  readonly droveLastFrame: boolean;
  /**
   * The lockstep frames sent so far, handled so far (from the simulation's messages, or the moment it handles each from
   * the memory it shares with the page, `SimTransport.shared`), and held back while it was behind
   */
  readonly lockstepFrames: LockstepFrames;
  /**
   * The time of the simulation's state the adopted car is read from (ms, `RemoteCar.stateWallMs`: in lockstep, the
   * time of the frame that stepped it); null while the page's own car is read
   */
  readonly stateWallMs: number | null;
  /**
   * The way to an AI race in the simulation behind the transport, round the adopted car (one still being made there
   * included): null when the simulation failed
   */
  raceLink(): SimRaceLink | null;
  dispose(): void;
}

/** An AI race's line to the simulation behind the transport, for one adopted car (`worker-ai-field.ts`) */
export interface SimRaceLink {
  post(command: RaceCommand): void;
  /** Calls `listener` with the simulation's events about this car (states and the race's own); returns the unsubscribe */
  listen(listener: (event: SimEvent) => void): () => void;
  /** `RemoteCar.placeTwin` of the adopted car, which the simulation then drives (`setRemote`) */
  placeTwin(place: (twin: SimulatorCar) => void): number;
  /** The simulation failed, or the car has been replaced: the race cannot go on there */
  readonly failed: boolean;
  /** The time the frame is drawn for, on the clock the simulation stamps its states with */
  wallNowMs(): number;
}

const pageWallNowMs = () => performance.timeOrigin + performance.now();
/** AI pose arrays go back to the simulation this many at a time: one small message every few field steps */
const RECYCLE_BATCH = 4;

/**
 * `wallNowMs`: the time the frame is drawn for, on the clock the transport's simulation stamps its states with (the
 * worker's and the page's agree). The game passes its frames' timestamps; the default reads the clock
 */
export function createSimHost(transport: SimTransport, wallNowMs: () => number = pageWallNowMs): SimHost {
  let carNumber = 0;
  let current: RemoteCar | null = null;
  let trackSent = false;
  const sentRoots = new WeakSet<THREE.Object3D>();
  const raceListeners = new Set<(event: SimEvent) => void>();
  /** AI pose arrays read since the last went back to the simulation: they go back a few at a time (`recycle`) */
  let readPoses: Float64Array[] = [];
  let lockstep = false;
  let raceControl: PageRaceControl | null = null;
  const shared = transport.shared ?? null;
  /** Lockstep frames sent, and the count handled as the simulation's messages last said */
  let framesSent = 0;
  let framesAnswered = 0;
  /** Frames held back by the cars replaced so far */
  let heldBefore = 0;
  const answered = () => (shared ? Math.max(framesAnswered, Atomics.load(shared, SHARED_FRAMES)) : framesAnswered);
  const unlisten = transport.listen((event) => {
    // (frames for a car since replaced count too: the count is the simulation's, not the car's)
    if (event.type === "state" || event.type === "frames") framesAnswered = Math.max(framesAnswered, event.frames);
    if (event.type === "frames") return;
    // An event about a car that has since been replaced is dropped
    if ((event.type === "ready" || event.type === "state" || event.type === "race") && event.car !== carNumber) return;
    if (event.type !== "race") current?.receive(event);
    if (event.type === "state" || event.type === "race" || event.type === "error") for (const listener of raceListeners) listener(event);
    // Every listener has copied what it keeps of the poses (`FieldPeers.apply`): the array goes back to be packed again
    if (event.type === "state" && event.field) {
      readPoses.push(event.field.poses);
      if (readPoses.length >= RECYCLE_BATCH) {
        const poses = readPoses;
        readPoses = [];
        transport.post({ type: "recycle", poses });
      }
    }
  });
  return {
    adopt(twin, vehicle, trackRoot, bodyPlan, profile) {
      const mine = ++carNumber;
      heldBefore += current?.framesHeld ?? 0;
      const sendColliders = (root: THREE.Object3D) => {
        if (sentRoots.has(root)) return;
        sentRoots.add(root);
        transport.post({ type: "colliders", data: trackColliderData(root) });
      };
      current = createRemoteCar(
        twin,
        {
          post: (command) => {
            if (mine !== carNumber) return;
            transport.post(command);
            if (command.type === "inputs" && command.frame) framesSent++;
          },
          sendColliders,
          lockstep: () => lockstep,
          raceControl: () => raceControl,
          unanswered: () => framesSent - answered(),
        },
        wallNowMs
      );
      // The simulation stopped before this car (#357: a worker that failed as it loaded): the page drives it, and a
      // race round it runs on the page, rather than waiting on the grid for a car that will never be ready
      const stopped = transport.failed ?? null;
      if (stopped !== null) {
        current.receive({ type: "error", message: stopped });
        return current.car;
      }
      if (trackRoot) sendColliders(trackRoot);
      // Before anything the game sets on the car: its commands follow, so the simulation's car is set up alike
      transport.post({
        type: "init",
        car: mine,
        track: trackSent ? undefined : getActiveTrackSource(),
        vehicle,
        ...(bodyPlan ? { bodyPlan: bodyPlan.map(([x, z]) => [x, z] as [number, number]) } : {}),
        ...(profile ? { profile } : {}),
        lc26Rigid: lc26OnRigidBody(),
        ...(linearRackTrailOn() ? { linearRackTrail: true } : {}),
      });
      trackSent = true;
      return current.car;
    },
    endFrame(wantRemote) {
      if (!current) return;
      // (a car not ready yet stays as it is: the page's, or held for the worker by a race it placed)
      if (!wantRemote) current.setRemote(false);
      else if (current.ready) current.setRemote(true);
      current.endFrame();
    },
    get remote() {
      return current?.remote ?? false;
    },
    get lockstep() {
      return lockstep;
    },
    set lockstep(on: boolean) {
      lockstep = on;
    },
    get raceControl() {
      return raceControl;
    },
    set raceControl(rc: PageRaceControl | null) {
      raceControl = rc;
    },
    get droveLastFrame() {
      return current?.droveLastFrame ?? false;
    },
    get lockstepFrames() {
      return { sent: framesSent, answered: answered(), held: heldBefore + (current?.framesHeld ?? 0) };
    },
    get stateWallMs() {
      return current?.stateWallMs ?? null;
    },
    raceLink() {
      const car = current;
      const mine = carNumber;
      // A car the worker is still making will do: the race's start waits behind it, and its car with it
      if (!car || car.failed) return null;
      return {
        post: (command) => {
          if (mine === carNumber) transport.post(command);
        },
        listen: (listener) => {
          raceListeners.add(listener);
          return () => raceListeners.delete(listener);
        },
        // The worker drives the car from the start of the race: the twin is fresh on the grid, so it can take it at once
        placeTwin: (place) => {
          const epoch = car.placeTwin(place);
          car.setRemote(true);
          return epoch;
        },
        get failed() {
          return car.failed || mine !== carNumber;
        },
        wallNowMs,
      };
    },
    dispose() {
      raceListeners.clear();
      unlisten();
      transport.dispose();
      current = null;
    },
  };
}

/**
 * A simulation in this thread behind the same messages as the worker's: every command and event is cloned as
 * `postMessage` clones it, transfer list included (what is transferred is unusable on the sending side after, as it
 * is across a worker), so anything that would not cross to a worker fails here too. `advance` is its clock.
 * `shared`: the page shares memory with it, as an isolated page does with the worker (`sim-shared.ts`)
 */
export function loopbackTransport(
  openFfbSocket: OpenFfbSocket | null = null,
  opts: { shared?: boolean } = {}
): { transport: SimTransport; runtime: SimRuntime; advance(dtS: number): void; wallNowMs(): number } {
  const listeners = new Set<(event: SimEvent) => void>();
  let wallMs = 0;
  const runtime = new SimRuntime((event) => {
    if (event.type === "state" && event.wallMs === 0) event.wallMs = wallMs;
    const transfer = eventTransfer(event);
    const sent = transfer ? structuredClone(event, { transfer }) : structuredClone(event);
    for (const listener of listeners) listener(sent);
  }, openFfbSocket);
  const shared = opts.shared ? createSharedWords(true) : null;
  if (opts.shared && !shared) throw new Error("no SharedArrayBuffer here");
  if (shared) runtime.handle(structuredClone({ type: "shared", words: shared } satisfies SimCommand));
  return {
    transport: {
      post: (command) => {
        const transfer = commandTransfer(command);
        runtime.handle(transfer ? structuredClone(command, { transfer }) : structuredClone(command));
      },
      listen: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      dispose: () => listeners.clear(),
      shared,
    },
    runtime,
    advance: (dtS) => {
      wallMs += dtS * 1000;
      runtime.advance(dtS);
    },
    wallNowMs: () => wallMs,
  };
}
