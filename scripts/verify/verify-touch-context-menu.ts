/**
 * Headless checks of the long-press guard on the touch controls (src/lib/input/touch-context-menu.ts, #324): a finger
 * or pen's long press opens no browser menu, from Chrome's PointerEvent or, without a pointer kind, from the kind of
 * pointer that last went down; a mouse's right click keeps its menu (the mouse-button pedals and the free camera read
 * it); a text field keeps its paste menu; and the guard comes off the window again.
 *
 *   npx tsx scripts/verify/verify-touch-context-menu.ts
 */
import { blockLongPressMenu, isLongPressMenu } from '../../src/lib/input/touch-context-menu';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(64)} ${detail}`);
  if (!ok) failures.push(name);
};

/** An element as `closest` sees it: inside a text field or not */
const el = (inField: boolean) => ({ closest: (selector: string) => (inField && selector.includes('input') ? {} : null) });
const pedal = el(false);

check('a finger long press is stopped', isLongPressMenu({ pointerType: 'touch', target: pedal }, ''));
check('a pen long press is stopped', isLongPressMenu({ pointerType: 'pen', target: pedal }, ''));
check('a mouse right click keeps its menu', !isLongPressMenu({ pointerType: 'mouse', target: pedal }, 'touch'));
check('no pointer kind: the last finger down decides', isLongPressMenu({ target: pedal }, 'touch'));
check('no pointer kind: the last mouse down decides', !isLongPressMenu({ target: pedal }, 'mouse'));
check('an empty pointer kind falls back to the last pointer', isLongPressMenu({ pointerType: '', target: pedal }, 'touch'));
check('nothing went down yet: the menu stays', !isLongPressMenu({ target: pedal }, ''));
check('a text field keeps its paste menu', !isLongPressMenu({ pointerType: 'touch', target: el(true) }, ''));
check('a target without closest (the window) is still stopped', isLongPressMenu({ pointerType: 'touch', target: null }, ''));

// The guard on a stand-in window: listeners go on in the capture phase and come off again
type Listener = (e: unknown) => void;
const listeners = new Map<string, Listener>();
const win = {
  addEventListener: (type: string, fn: Listener, opts?: { capture?: boolean }) => {
    if (opts?.capture) listeners.set(type, fn);
  },
  removeEventListener: (type: string, fn: Listener, opts?: { capture?: boolean }) => {
    if (opts?.capture && listeners.get(type) === fn) listeners.delete(type);
  },
} as unknown as Window;
const remove = blockLongPressMenu(win);
check('the guard listens for pointerdown and contextmenu while capturing', listeners.has('pointerdown') && listeners.has('contextmenu'));

const menu = (pointerType?: string) => {
  let prevented = false;
  listeners.get('contextmenu')?.({ pointerType, target: pedal, preventDefault: () => (prevented = true) });
  return prevented;
};
listeners.get('pointerdown')?.({ pointerType: 'touch' });
check('after a finger goes down, a plain menu event is stopped', menu(undefined));
check('a mouse menu event is not stopped', !menu('mouse'));
listeners.get('pointerdown')?.({ pointerType: 'mouse' });
check('after a mouse goes down, a plain menu event is not stopped', !menu(undefined));
remove();
check('the guard comes off the window', listeners.size === 0);

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('\nAll touch context menu checks passed.');
