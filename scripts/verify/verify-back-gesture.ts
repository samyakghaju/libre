/**
 * Headless checks of the system Back on touch screens (src/lib/back-gesture.ts): each open layer pushes one history
 * entry, a Back closes the top layer only, layers closed from inside the game take their entry back off without that
 * pop being taken for a Back, a layer a Back already closed takes nothing off, and a layer opened just as another closed
 * itself (React's development remount) takes over its entry rather than pushing one.
 *
 *   npx tsx scripts/verify/verify-back-gesture.ts
 */
export {};

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(64)} ${detail}`);
  if (!ok) failures.push(name);
};

// A stand-in window: a history with real state entries, optional async traversal delay, and Forward support
const listeners: (() => void)[] = [];
const stack: unknown[] = [null];
let cursor = 0;
let mutePopstate = false;
let deferGo = false;
const deferredGos: number[] = [];
const depthOf = () => cursor;
const runGo = (n: number) => {
  const next = Math.max(0, Math.min(stack.length - 1, cursor + n));
  if (next === cursor) return;
  cursor = next;
  if (!mutePopstate) for (const l of listeners) l();
};
const flushDeferredGos = () => {
  while (deferredGos.length) runGo(deferredGos.shift()!);
};
const history = {
  get state() {
    return stack[cursor];
  },
  pushState: (state: unknown) => {
    stack.splice(cursor + 1);
    stack.push(state);
    cursor = stack.length - 1;
  },
  back: () => runGo(-1),
  forward: () => runGo(1),
  go: (n: number) => {
    if (n === 0) return;
    if (deferGo) {
      deferredGos.push(n);
      return;
    }
    runGo(n);
  },
};
/** The moment after a layer closes itself, when its entry is taken off */
const settle = () => new Promise((r) => setTimeout(r, 5));
(globalThis as unknown as { window: unknown }).window = {
  history,
  addEventListener: (type: string, fn: () => void) => {
    if (type === 'popstate') listeners.push(fn);
  },
  matchMedia: () => ({ matches: true }),
};
/** The user's Back: the browser pops an entry and fires popstate */
const systemBack = () => history.back();

async function main() {
  const { openBackLayer, backGestureState } = await import('../../src/lib/back-gesture');
  const closed: string[] = [];
  let closePause: (() => void) | null = null;
  closePause = openBackLayer(() => closed.push('pause'));
  check('opening a layer pushes one entry', depthOf() === 1, String(depthOf()));
  const closeSettings = openBackLayer(() => closed.push('settings'));
  check('a second layer pushes another', depthOf() === 2);

  systemBack();
  check('Back closes the top layer only', closed.join() === 'settings', closed.join());
  closeSettings();
  check('a layer Back closed takes no entry off', depthOf() === 1 && backGestureState().ownPops === 0, `depth ${depthOf()}`);

  closePause();
  await settle();
  check('a layer closed in the game takes its entry off', depthOf() === 0, String(depthOf()));
  check('that pop is not taken for a Back', closed.join() === 'settings' && backGestureState().ownPops === 0, closed.join());
  check('no layers left', backGestureState().layers === 0);

  systemBack();
  check('Back with nothing open closes nothing', closed.join() === 'settings');

  const close = openBackLayer(() => closed.push('panel'));
  systemBack();
  check('a layer reopened is closed by the next Back', closed.join() === 'settings,panel', closed.join());
  close();
  await settle();
  check('and leaves the history as it found it', depthOf() === 0, String(depthOf()));

  // Closed and opened again at once: the entry is kept for the new layer, and a Back then closes it
  const first = openBackLayer(() => closed.push('first'));
  first();
  const again = openBackLayer(() => closed.push('again'));
  await settle();
  check('a layer reopened at once keeps the one entry', depthOf() === 1 && backGestureState().spare === 0, `depth ${depthOf()}`);
  systemBack();
  check('and the next Back closes it', closed.at(-1) === 'again' && depthOf() === 0, closed.join());
  again();
  await settle();
  check('two closes in a row take both entries off in one step', (() => {
    const a = openBackLayer(() => {});
    const b = openBackLayer(() => {});
    b();
    a();
    return depthOf() === 2;
  })() && (await settle(), depthOf() === 0), String(depthOf()));

  // Another history entry pushed above an open layer: closing the layer leaves that navigation alone
  const extLayer = openBackLayer(() => closed.push('ext'));
  history.pushState({ route: '/other' });
  extLayer();
  await settle();
  check(
    'external history entry above a layer is not popped when the layer closes',
    (history.state as { route?: string } | null)?.route === '/other' && backGestureState().ownPops === 0,
    JSON.stringify(history.state),
  );
  // Pop back to clean baseline
  stack.splice(1);
  cursor = 0;

  // If history.go() fails to fire popstate or fires it late after a main-thread stall, no layer is mistakenly closed
  // and ownPops stays 0 so the next real Back still works
  mutePopstate = true;
  const stayOpen = openBackLayer(() => closed.push('stayOpen'));
  const silent = openBackLayer(() => closed.push('silent'));
  silent();
  await settle();
  // Simulate a very late popstate arriving well after a stall (history already landed on stayOpen's entry)
  for (const l of listeners) l();
  mutePopstate = false;
  check(
    'delayed or missing popstate from own history.go() leaves remaining layers open and ownPops at 0',
    !closed.includes('stayOpen') && backGestureState().layers === 1 && backGestureState().ownPops === 0,
    `closed=${closed.join(',')} layers=${backGestureState().layers} ownPops=${backGestureState().ownPops}`,
  );
  systemBack();
  check('real Back after a delayed own pop still closes the remaining layer', closed.at(-1) === 'stayOpen' && backGestureState().layers === 0);
  stayOpen();
  await settle();

  // Stale lcBack entry from a previous page load (persisted across reload): real Back landing on it still closes the live layer
  history.pushState({ lcBack: true, lcBackPage: 'old-page', lcBackId: 1, lcBackRun: 1 });
  const afterReload = openBackLayer(() => closed.push('afterReload'));
  systemBack();
  check('Back landing on a stale pre-reload lcBack entry still closes the live layer', closed.at(-1) === 'afterReload' && backGestureState().layers === 0);
  afterReload();
  await settle();
  stack.splice(1);
  cursor = 0;

  // Stale lcBack entry left behind after flushSpare bailed under an external route: later Back landing on it still closes a new layer
  const orphaned = openBackLayer(() => closed.push('orphaned'));
  history.pushState({ route: '/other' });
  orphaned();
  await settle();
  // User backs off /other onto the orphaned lcBack entry from this page load, then opens a fresh layer and backs again
  systemBack();
  const freshAfterOrphan = openBackLayer(() => closed.push('freshAfterOrphan'));
  systemBack();
  check('Back landing on an orphaned lcBack entry from a bailed flush still closes the new layer', closed.at(-1) === 'freshAfterOrphan' && backGestureState().layers === 0);
  freshAfterOrphan();
  await settle();
  stack.splice(1);
  cursor = 0;

  // Overlapping async history.go() flushes across consecutive ticks: neither bails nor closes a still-open bottom layer
  deferGo = true;
  const overlapA = openBackLayer(() => closed.push('overlapA'));
  const overlapB = openBackLayer(() => closed.push('overlapB'));
  const overlapC = openBackLayer(() => closed.push('overlapC'));
  overlapC();
  await settle();
  overlapB();
  await settle();
  deferGo = false;
  flushDeferredGos();
  check(
    'overlapping async history.go() flushes pop both closed layers and keep bottom layer open',
    !closed.includes('overlapA') && depthOf() === 1 && backGestureState().layers === 1,
    `depth=${depthOf()} layers=${backGestureState().layers}`,
  );
  systemBack();
  check('real Back after overlapping flushes closes the bottom layer cleanly', closed.at(-1) === 'overlapA' && depthOf() === 0);
  overlapA();
  await settle();
  stack.splice(1);
  cursor = 0;

  // Forward navigation onto an old own-page lcBack entry does not close the remaining live layer
  const fwdA = openBackLayer(() => closed.push('fwdA'));
  const fwdB = openBackLayer(() => closed.push('fwdB'));
  systemBack(); // closes fwdB, cursor lands on fwdA
  fwdB();
  await settle();
  history.forward(); // moves forward onto fwdB's old entry while fwdA is still open
  check(
    'Forward navigation onto an old own-page entry does not close the live layer',
    !closed.includes('fwdA') && backGestureState().layers === 1,
    `closed=${closed.join(',')} layers=${backGestureState().layers}`,
  );
  // Backing off fwdB's old entry back to fwdA's entry also leaves fwdA open, then backing off fwdA closes it
  systemBack();
  check('Back from forwarded old entry back onto live entry keeps live layer open', !closed.includes('fwdA') && backGestureState().layers === 1);
  systemBack();
  check('next Back closes the live layer', closed.at(-1) === 'fwdA' && backGestureState().layers === 0);
  fwdA();
  await settle();

  if (failures.length) {
    console.error(`\n${failures.length} check(s) failed`);
    process.exit(1);
  }
  console.log('\nAll back gesture checks passed');
}
void main();
