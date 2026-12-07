// The simulation worker's entry (src/lib/sim/runtime/sim-worker.ts) in a Node worker thread, for the checks: the
// thread's global scope stands in for a web worker's (`self`, `postMessage`, `onmessage`). Start it with
// `new Worker(<this file>, { execArgv: ['--import', 'tsx'] })`.
import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';

globalThis.self = globalThis;
globalThis.postMessage = (message, transfer) => parentPort.postMessage(message, transfer);
Object.defineProperty(globalThis, 'onmessage', {
  configurable: true,
  set(handler) {
    parentPort.removeAllListeners('message');
    if (handler) parentPort.on('message', (data) => handler({ data }));
  },
});
createRequire(import.meta.url)('../../src/lib/sim/runtime/sim-worker.ts');
