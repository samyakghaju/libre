/**
 * The simulation worker's timers (src/lib/sim/runtime/worker-pacer.ts), in this process on the real clock: this
 * thread is the worker, a worker thread plays the page that posts it messages.
 *
 *   npx tsx scripts/verify/verify-worker-pacer.ts
 *
 * Without shared memory the timers are `setTimeout` exactly as before. With it, a loop of 4 ms wakes (sim-worker.ts)
 * and a loop of 2 ms deadlines (force feedback) keep their time and never wake early; the page's messages reach a
 * waiting worker at once when the page wakes it, also when the wake comes before the message; counts that go astray
 * cost a few milliseconds of yielding, not the waits; waits that keep overshooting hand over to `setTimeout`; a timer
 * that throws stops no other. (Chrome's own numbers, where `setTimeout` waits at least 4 ms: the pacer's header.)
 */
import { Worker } from 'node:worker_threads';
import { createSharedWords, SHARED_WAKE, wakeWorker } from '../../src/lib/sim/runtime/sim-shared';
import { createPacer } from '../../src/lib/sim/runtime/worker-pacer';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(86)} ${detail}`);
  if (!ok) failures.push(name);
};
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const stats = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, mean: s.reduce((t, x) => t + x, 0) / s.length, min: s[0], p50: q(0.5), p99: q(0.99), max: s[s.length - 1] };
};
const ms = (x: number) => x.toFixed(3);

async function main(): Promise<void> {
  // ------------------------------------------------------------------------------------------------------------------
  console.log('== Without shared memory: setTimeout, as before');
  {
    const real = globalThis.setTimeout;
    const asked: number[] = [];
    (globalThis as unknown as { setTimeout: unknown }).setTimeout = (fn: () => void, delay?: number) => {
      asked.push(delay ?? 0);
      return real(fn, 0);
    };
    const pacer = createPacer(null);
    const timer = pacer.timer();
    let ran = 0;
    timer.after(4, () => ran++);
    (globalThis as unknown as { setTimeout: unknown }).setTimeout = real;
    await sleep(5);
    (globalThis as unknown as { setTimeout: unknown }).setTimeout = (fn: () => void, delay?: number) => {
      asked.push(delay ?? 0);
      return real(fn, 0);
    };
    timer.after(7.25, () => ran++);
    (globalThis as unknown as { setTimeout: unknown }).setTimeout = real;
    await sleep(5);
    check('a timer is setTimeout with the very delay asked, and runs', !pacer.precise && asked.join() === '4,7.25' && ran === 2, `asked ${asked.join(', ')} ms`);
  }

  // ------------------------------------------------------------------------------------------------------------------
  console.log('\n== Sharing memory: Atomics.wait toward each timer');
  // (a pacer's own memory each: the page's count of messages starts at nought with it, as in sim-worker.ts)
  const fresh = () => createSharedWords(true)!;
  {
    // A wake every 4 ms toward deadlines a tick apart (sim-worker.ts in lockstep)
    const pacer = createPacer(fresh());
    const timer = pacer.timer();
    const late: number[] = [];
    const gaps: number[] = [];
    let due = 0;
    let last = 0;
    await new Promise<void>((done) => {
      const wake = () => {
        const t = performance.now();
        late.push(t - due);
        if (last > 0) gaps.push(t - last);
        last = t;
        if (gaps.length >= 300) return done();
        due += 4;
        timer.at(due, wake);
      };
      due = performance.now() + 4;
      timer.at(due, wake);
    });
    const g = stats(gaps);
    const l = stats(late);
    check(
      'a 4 ms wake loop: a wake every 4 ms, never before its time',
      pacer.precise && l.min >= 0 && g.mean > 3.95 && g.mean < 4.3,
      `every ${ms(g.mean)} ms (p50 ${ms(g.p50)}, max ${ms(g.max)}); late p50 ${ms(l.p50)}, p99 ${ms(l.p99)} ms`
    );
    pacer.dispose();
  }
  {
    // Force feedback every 2 ms, toward fixed deadlines
    const pacer = createPacer(fresh());
    const timer = pacer.timer();
    const late: number[] = [];
    const gaps: number[] = [];
    const start = performance.now();
    let due = start + 2;
    let last = 0;
    await new Promise<void>((done) => {
      const tick = () => {
        const t = performance.now();
        late.push(t - due);
        if (last > 0) gaps.push(t - last);
        last = t;
        if (gaps.length >= 500) return done();
        due += 2;
        timer.at(due, tick);
      };
      timer.at(due, tick);
    });
    const g = stats(gaps);
    const l = stats(late);
    check(
      'a 2 ms loop toward deadlines: every 2 ms on average, never before its time',
      pacer.precise && l.min >= 0 && Math.abs(g.mean - 2) < 0.02,
      `every ${ms(g.mean)} ms; late p50 ${ms(l.p50)}, p99 ${ms(l.p99)}, max ${ms(l.max)} ms`
    );
    pacer.dispose();
  }

  // ------------------------------------------------------------------------------------------------------------------
  console.log("\n== The page's messages reach a waiting worker");
  /**
   * A page posting a message every ~3 ms for `forMs`: `wake`, counting it and waking the worker after each, as
   * worker-sim-host.ts does (or not at all); `early`, the wake first and the message this long after (ms), as Chrome
   * can deliver them
   */
  async function messagesWhileWaiting(wake: boolean, forMs: number, early = 0): Promise<number[]> {
    const words = fresh();
    const page = new Worker(
      `const { parentPort, workerData } = require('node:worker_threads');
       const words = workerData.words;
       const until = performance.now() + workerData.forMs;
       const count = () => { Atomics.add(words, ${SHARED_WAKE}, 1); Atomics.notify(words, ${SHARED_WAKE}); };
       const send = () => {
         if (performance.now() > until) return parentPort.postMessage({ done: true });
         if (workerData.wake && workerData.early > 0) {
           count();
           const t = performance.now();
           while (performance.now() - t < workerData.early) {}
           parentPort.postMessage({ at: performance.timeOrigin + performance.now() });
         } else {
           parentPort.postMessage({ at: performance.timeOrigin + performance.now() });
           if (workerData.wake) count();
         }
         setTimeout(send, 2 + Math.random() * 2);
       };
       setTimeout(send, 20);`,
      { eval: true, workerData: { words, wake, forMs, early } }
    );
    const pacer = createPacer(words);
    const timer = pacer.timer();
    const latency: number[] = [];
    const wakeLoop = () => timer.after(4, wakeLoop);
    wakeLoop();
    await new Promise<void>((done) => {
      page.on('message', (m: { at?: number; done?: boolean }) => {
        if (m.done) return done();
        // (as sim-worker.ts: every message the page counted, counted as handled)
        if (wake) pacer.received();
        if (m.at !== undefined) latency.push(performance.timeOrigin + performance.now() - m.at);
      });
    });
    pacer.dispose();
    await page.terminate();
    return latency;
  }
  {
    const woken = stats(await messagesWhileWaiting(true, 1500));
    const unwoken = stats(await messagesWhileWaiting(false, 1500));
    check(
      'woken by the page, its messages are handled at once, not after the wait',
      woken.n > 200 && woken.p50 < 0.5 && woken.p50 < unwoken.p50 / 2,
      `woken p50 ${ms(woken.p50)}, p99 ${ms(woken.p99)} ms; not woken p50 ${ms(unwoken.p50)}, p99 ${ms(unwoken.p99)} ms`
    );
    // The wake 0.4 ms before its message: the worker yields for the message instead of waiting again past it
    const early = stats(await messagesWhileWaiting(true, 1500, 0.4));
    check(
      'woken before the message arrives, the worker still handles it at once',
      early.n > 200 && early.p99 < 0.5 && early.max < 1,
      `p50 ${ms(early.p50)}, p99 ${ms(early.p99)}, max ${ms(early.max)} ms after it was posted`
    );
    // The page's side as worker-sim-host.ts does it
    const words = fresh();
    wakeWorker(words);
    check('wakeWorker counts the message', Atomics.load(words, SHARED_WAKE) === 1);
  }
  {
    // Counts that go astray: three messages counted that never arrive, then one handled that was never counted. Each
    // costs a few milliseconds of yielding, then the pacer takes the page's count and waits again; the loop keeps time
    const words = fresh();
    Atomics.add(words, SHARED_WAKE, 3);
    let waits = 0;
    const pacer = createPacer(words, {
      wait: (w, i, v, t) => {
        waits++;
        return Atomics.wait(w, i, v, t);
      },
    });
    const timer = pacer.timer();
    const gaps: number[] = [];
    let last = 0;
    let due = performance.now() + 4;
    /** Waits before each wake */
    const waitsBy: number[] = [];
    await new Promise<void>((done) => {
      const wake = () => {
        const t = performance.now();
        if (last > 0) gaps.push(t - last);
        last = t;
        waitsBy.push(waits);
        if (waitsBy.length === 10) pacer.received();
        if (waitsBy.length >= 25) return done();
        due += 4;
        timer.at(due, wake);
      };
      timer.at(due, wake);
    });
    const g = stats(gaps);
    // (no wait before the first wake, 4 ms in, nor between the 10th and the 11th; waits between the others after each)
    const between = waitsBy.slice(1).map((n, k) => n - waitsBy[k]);
    check(
      'counts that go astray: a few ms of yielding each, then the waits again, on time',
      pacer.precise && waitsBy[0] === 0 && between[9] === 0 && between.slice(2, 8).every((n) => n > 0) && between.slice(11).every((n) => n > 0) && g.max < 4.5,
      `waits before each wake ${between.slice(0, 13).join(' ')}…; every ${ms(g.mean)} ms, max ${ms(g.max)}`
    );
    pacer.dispose();
  }

  // ------------------------------------------------------------------------------------------------------------------
  console.log('\n== Waits that overshoot, and a timer that throws');
  {
    // A coarse system timer: every wait 5 ms past its time. The pacer hands over to setTimeout, the timer still runs
    let fake = 0;
    let waits = 0;
    const pacer = createPacer(fresh(), {
      now: () => fake,
      wait: (_w, _i, _v, timeoutMs) => {
        waits++;
        fake += timeoutMs + 5;
        return 'timed-out';
      },
    });
    const timer = pacer.timer();
    let runs = 0;
    const loop = () => {
      if (++runs < 20) timer.at(fake + 4, loop);
    };
    timer.at(fake + 4, loop);
    await sleep(150);
    check('waits 5 ms over their time: setTimeout takes over after 8, the timer goes on', !pacer.precise && runs === 20 && waits === 8, `${waits} waits, ${runs} runs`);
    pacer.dispose();
  }
  {
    // Waits 1 ms over (a busy Mac): still the shared-memory pacer
    let fake = 0;
    let waits = 0;
    const pacer = createPacer(fresh(), {
      now: () => fake,
      wait: (_w, _i, _v, timeoutMs) => {
        waits++;
        fake += timeoutMs + 1;
        return 'timed-out';
      },
    });
    const timer = pacer.timer();
    let runs = 0;
    const loop = () => {
      if (++runs < 40) timer.at(fake + 4, loop);
    };
    timer.at(fake + 4, loop);
    await sleep(100);
    check('waits 1 ms over: Atomics.wait stays', pacer.precise && runs === 40, `${waits} waits, ${runs} runs`);
    pacer.dispose();
  }
  {
    const thrown: unknown[] = [];
    const onError = (error: unknown) => thrown.push(error);
    process.on('uncaughtException', onError);
    const pacer = createPacer(fresh());
    const a = pacer.timer();
    const b = pacer.timer();
    let runs = 0;
    const loop = () => {
      if (++runs < 20) b.after(2, loop);
    };
    b.after(2, loop);
    a.after(3, () => {
      throw new Error('a timer that throws');
    });
    await sleep(80);
    process.off('uncaughtException', onError);
    check('a timer that throws is reported, and the others go on', runs === 20 && thrown.length === 1, `${runs} runs, ${thrown.length} error(s)`);
    pacer.dispose();
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} pacer check(s) failed:\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  console.log('\nAll pacer checks passed.');
}
void main();
