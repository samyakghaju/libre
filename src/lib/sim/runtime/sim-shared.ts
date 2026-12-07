/**
 * Memory the page and the simulation worker share, where the page is cross-origin isolated (the desktop app serves it
 * so: launcher/server.go `isolate`). A few 32-bit words, read and written with `Atomics`:
 *
 * - `FRAMES`: the lockstep frames the worker has handled, written as each is (`SimRuntime`): there for the page the
 *   moment the worker has stepped a frame, where the state message waits behind whatever the page is busy with.
 * - `WAKE`: counts up with every message the page posts (`wakeWorker`), so a worker waiting with `Atomics.wait` for
 *   its next timer (`worker-pacer.ts`) wakes to handle it at once.
 *
 * Everything else still goes by message: each lockstep frame's controls and time, which must reach the worker in order
 * and step the car once each, and the states back, which carry what the page draws. Where the page is not isolated
 * (the website, Safari and iOS, a page from an older cache) there is no shared memory: the count comes with the
 * worker's messages (`SimEvent` `state.frames`, and `frames` for a frame that sent no state). Either way the same
 * frames step the car the same way (scripts/verify/verify-wheel-sim-worker.ts and verify-online-sim-worker.ts run both).
 */

/** The lockstep frames the worker has handled */
export const SHARED_FRAMES = 0;
/** The page's messages posted to the worker, counted to wake it */
export const SHARED_WAKE = 1;
/** Words in the shared buffer */
const SHARED_WORDS = 4;

/** Whether this context can share memory with a worker (`crossOriginIsolated`, and SharedArrayBuffer there) */
export function canShareMemory(): boolean {
  const g = globalThis as { crossOriginIsolated?: boolean; SharedArrayBuffer?: unknown };
  return g.crossOriginIsolated === true && typeof g.SharedArrayBuffer === "function";
}

/**
 * A new shared buffer's words, or null where memory cannot be shared. `anyway`: wherever SharedArrayBuffer exists
 * (the headless checks: Node has it without isolation)
 */
export function createSharedWords(anyway = false): Int32Array | null {
  if (anyway ? typeof SharedArrayBuffer !== "function" : !canShareMemory()) return null;
  return new Int32Array(new SharedArrayBuffer(SHARED_WORDS * Int32Array.BYTES_PER_ELEMENT));
}

/** After the page posts the worker a message: a worker waiting for its timer wakes to handle it */
export function wakeWorker(words: Int32Array): void {
  Atomics.add(words, SHARED_WAKE, 1);
  Atomics.notify(words, SHARED_WAKE);
}
