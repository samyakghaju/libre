/**
 * A steering wheel's force feedback in the simulation worker: the force worked out on the car the worker steps
 * (`FfbShaper`, as the page's client works it out) and sent to the force-feedback bridge on the worker's own socket,
 * so a frame the page takes long to draw leaves no gap in it. The page decides the route (bridge or WebHID), reads the
 * rim from the wheel and owns the connection's life (`wheel-ffb.ts`): it opens the bridge first, from the page (a
 * browser asks the player there before a page may reach this computer's own ports), then hands it to the worker
 * (`connect`); the worker never tries again by itself, and reports a socket that closed or never opened. While the
 * page's socket is the open one, what the worker works out goes to the page to send (`out`).
 *
 * The bridges see one connection and the same messages as from the page (scripts/ffb-bridge, launcher/ffbrelay.go):
 * nothing changes for them.
 */
import type { CarTelemetry } from "@/types/f1";
import { bridgeForcePacket, FFB_BRIDGE_URL, FfbShaper, type FfbShapeSettings, ZERO_FORCE_PACKET } from "@/lib/input/ffb-shaper";
import type { FfbCommand, SimEvent, WorkerFfbMeter, WorkerFfbStatus } from "./sim-protocol";

/** The slice of a WebSocket this uses */
export interface FfbSocketLike {
  readonly readyState: number;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}
export type OpenFfbSocket = (url: string) => FfbSocketLike;

/** `WebSocket.OPEN` */
const OPEN = 1;

const OFF: WorkerFfbStatus = { connection: "off", device: null, error: null, code: null, host: null };
/** The page's frame times kept, newest last, for a frame that steps frames held back too (`foldFrames`) */
const RECENT_FRAMES = 64;
/** The longest frame time the page's client works the force out with (s, as `wheel-ffb.ts` caps one) */
const MAX_FRAME_DT_S = 0.1;

export class WorkerFfb {
  private settings: FfbShapeSettings | null = null;
  private vehicle: string | undefined = undefined;
  private carLockDeg = 0;
  /** The force goes to the bridge (force feedback on, not on the WebHID wheel) */
  private drive = false;
  /** The page's last frame: it drives with the wheel, the rim's angle, the force feedback's time since its last frame */
  private active = false;
  private rimDeg: number | null = null;
  private frameDtS = 0;
  /** The frame's time is used by its first step: steps after it (the worker running on while the page is late) are their own */
  private frameDtUsed = false;
  /** The page's frame times as its `frame` messages gave them: a ring, `recentCount` of them, the newest at `recentNext - 1` */
  private readonly recentDtS = new Float64Array(RECENT_FRAMES);
  private recentNext = 0;
  private recentCount = 0;
  /** A stop (pause, hidden tab) holds the force at zero until the page drives with the wheel again */
  private stopped = false;
  private readonly shaper = new FfbShaper();
  private shaping = false;
  private meter: WorkerFfbMeter | null = null;

  private socket: FfbSocketLike | null = null;
  private opened = false;
  private status: WorkerFfbStatus = OFF;

  constructor(
    private readonly emit: (event: SimEvent) => void,
    private readonly openSocket: OpenFfbSocket | null
  ) {}

  handle(command: FfbCommand): void {
    switch (command.op) {
      case "config":
        this.settings = command.settings;
        this.vehicle = command.vehicle;
        this.carLockDeg = command.carLockDeg;
        if (this.drive && !command.drive) this.output(ZERO_FORCE_PACKET);
        this.drive = command.drive;
        if (!this.drive) this.resetShaping();
        return;
      case "frame":
        this.active = command.active;
        this.rimDeg = command.rimDeg;
        this.frameDtS = command.dtS;
        this.frameDtUsed = false;
        if (command.active) this.stopped = false;
        this.recentDtS[this.recentNext] = command.dtS;
        this.recentNext = (this.recentNext + 1) % RECENT_FRAMES;
        this.recentCount = Math.min(RECENT_FRAMES, this.recentCount + 1);
        return;
      case "stop":
        this.stopped = true;
        this.resetShaping();
        if (this.drive) this.output(ZERO_FORCE_PACKET);
        return;
      case "connect":
        this.connect(command.on);
        return;
      case "send":
        this.send(command.msg);
        return;
    }
  }

  /**
   * After the car was stepped (or held still) for `dtS`: the force for the step, to the bridge. `telemetry` is the
   * car's own (its 500 Hz samples those of this step); `stepped`: the car moved (one held on the grid did not);
   * `pageDt`: the step is the page's frame, on time (its force is worked out with the page's own frame time, as the
   * page's client would)
   */
  afterStep(telemetry: CarTelemetry, dtS: number, stepped: boolean, pageDt: boolean): void {
    if (!this.drive || !this.settings) return;
    if (!this.active || !stepped || this.stopped) {
      this.resetShaping();
      this.output(ZERO_FORCE_PACKET);
      return;
    }
    // The page's own time since its last frame for the frame's step (its client counts it so), the step's own after it
    const ffbDtS = pageDt && !this.frameDtUsed ? this.frameDtS : dtS;
    // The rim is read once a frame: the worker running on while the page is late sees it still
    const rimDeg = this.rimDeg;
    const out = this.shaper.shape({
      telemetry,
      wheel: this.settings,
      dtS: ffbDtS,
      rimDeg,
      carLockDeg: this.carLockDeg,
      hwDamper: false,
      vehicle: this.vehicle,
    });
    this.frameDtUsed = true;
    this.shaping = true;
    this.meter = { force: out.force, shaped: out.shaped, downforceMult: out.downforceMult, collisionGuard: out.collisionGuard };
    this.output(bridgeForcePacket(out.force, out.kerb, out.abs, out.subframes));
  }

  /**
   * The next frame steps the time of `frames` frames the page held back before it as well (`remote-car.ts`), each with
   * a `frame` message of its own before this one's: its force is worked out over all of their time, as the page's
   * client would at a frame rate that low
   */
  foldFrames(frames: number): void {
    const n = Math.min(frames + 1, this.recentCount);
    if (n <= 0) return;
    let dtS = 0;
    for (let i = 1; i <= n; i++) dtS += this.recentDtS[(this.recentNext - i + RECENT_FRAMES) % RECENT_FRAMES];
    this.frameDtS = Math.min(MAX_FRAME_DT_S, dtS);
  }

  /** The force worked out since the last call, for the page's meter (null: none) */
  takeMeter(): WorkerFfbMeter | null {
    const m = this.meter;
    this.meter = null;
    return m;
  }

  /** The worker's car stopped (a hold): the next step starts the driving state over */
  hold(): void {
    this.resetShaping();
  }

  private resetShaping(): void {
    if (!this.shaping) return;
    this.shaping = false;
    this.shaper.reset();
  }

  /** Sends on the worker's socket while it is open, else hands the message to the page's */
  private output(msg: object): void {
    if (!this.send(msg)) this.emit({ type: "ffb", out: msg });
  }

  private send(msg: object): boolean {
    const ws = this.socket;
    if (!ws || ws.readyState !== OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }

  private setStatus(next: WorkerFfbStatus): void {
    const s = this.status;
    if (s.connection === next.connection && s.device === next.device && s.error === next.error && s.code === next.code && s.host === next.host) return;
    this.status = next;
    this.emit({ type: "ffb", status: next, opened: this.opened });
  }

  /**
   * One attempt per `connect`, as the page's client makes them: a socket that closes (or never opens) is reported
   * `unreachable` and left so; a takeover by another tab is `replaced`. The page decides what follows
   */
  private connect(on: boolean): void {
    const old = this.socket;
    if (old) {
      this.socket = null;
      old.close();
    }
    this.opened = false;
    if (!on) {
      this.status = OFF;
      this.emit({ type: "ffb", status: OFF, opened: false });
      return;
    }
    let ws: FfbSocketLike;
    try {
      // (a worker with no WebSocket can never take the bridge: the page keeps it)
      if (!this.openSocket) throw new Error("no WebSocket in this worker");
      ws = this.openSocket(FFB_BRIDGE_URL);
    } catch {
      this.emit({ type: "ffb", status: (this.status = { ...OFF, connection: "unreachable" }), opened: false });
      return;
    }
    this.socket = ws;
    this.setStatus({ ...OFF, connection: "connecting" });
    ws.onopen = () => {
      if (this.socket !== ws) return;
      this.opened = true;
      this.setStatus({ ...OFF, connection: "connected" });
    };
    ws.onmessage = (e) => {
      if (this.socket !== ws || typeof e.data !== "string") return;
      let m: { type?: string; ok?: boolean; device?: string | null; error?: string | null; code?: unknown; host?: unknown };
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m.type === "replaced") {
        this.socket = null;
        ws.close();
        this.setStatus({ ...OFF, connection: "replaced" });
      } else if (m.type === "status") {
        const code = typeof m.code === "string" ? m.code : null;
        this.setStatus({
          connection: "connected",
          device: m.device ?? null,
          error: m.ok ? null : (m.error ?? (code === "waiting" ? null : "Wheel not ready")),
          code,
          host: typeof m.host === "string" ? m.host : null,
        });
      }
    };
    ws.onclose = () => {
      if (this.socket !== ws) return;
      this.socket = null;
      this.setStatus({ ...OFF, connection: "unreachable" });
    };
  }

  dispose(): void {
    const ws = this.socket;
    this.socket = null;
    ws?.close();
  }
}
