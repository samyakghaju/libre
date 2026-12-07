/**
 * The MFD's tabs (src/lib/input/mfd-tabs.ts): which dials each car shows, what each press does, the pit plans, and how
 * many presses the common jobs take from rest. Without a browser:
 *   npx tsx scripts/verify/verify-mfd-tabs.ts
 */
import assert from 'node:assert/strict';
import type { LiveTunerState } from '../../src/types/f1';
import {
  carDials,
  defaultPitPlans,
  dialStep,
  fitNav,
  fitPitPlans,
  matchingPlan,
  mfdPress,
  mfdTabs,
  pitStep,
  restingNav,
  standingsWindow,
  type MfdContext,
  type MfdNav,
  type MfdPress,
} from '../../src/lib/input/mfd-tabs';

let passed = 0;
const failures: string[] = [];
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  FAIL ${name}\n       ${(err as Error).message}`);
  }
};

const tuner = (over: Partial<LiveTunerState> = {}): LiveTunerState => ({
  tcLevel: 4,
  tc2Level: 6,
  tcSlipAngleLevel: 0,
  hasTcSlipAngle: false,
  hasCockpitDiff: true,
  motorDeployKw: null,
  regenKw: null,
  motorDeployStepsKw: [],
  regenStepsKw: [],
  absAllowed: true,
  absLevel: 3,
  brakeBiasPct: 57.5,
  brakeMigrationPct: 2.5,
  diffEntry: 3,
  diffMid: 5,
  diffExit: 6,
  diffActivePhase: 'MID',
  diffLockingTorqueNm: 0,
  engineMap: 2,
  ersMode: 'RAC',
  hasErs: false,
  tcCutFraction: 0,
  absCutPerWheel: [0, 0, 0, 0],
  mgukGearClipFraction: 1,
  ...over,
});

const GT3 = tuner();
const F1 = tuner({ hasErs: true, absAllowed: false, absLevel: 0, brakeBiasPct: 56 });
const LMDH = tuner({ hasTcSlipAngle: true, motorDeployKw: 50, motorDeployStepsKw: [0, 10, 20, 30, 40, 50], regenKw: 150, regenStepsKw: [100, 150, 200] });
const ids = (t: LiveTunerState, presets = 0) => carDials(t, presets).map((d) => (d.rare ? `(${d.id})` : d.id)).join(' ');

console.log('Car tab');
check('every car lists only its own dials, the everyday ones first', () => {
  assert.equal(ids(GT3), 'bias tc abs map (tcCut) (diffEntry) (diffMid) (diffExit)');
  assert.equal(ids(F1), 'bias tc ers map (tcCut) (diffEntry) (diffMid) (diffExit)', 'no ABS on a class that bans it');
  assert.equal(ids(LMDH), 'bias tc abs deploy map (tcCut) (tcSlip) (regen) (diffEntry) (diffMid) (diffExit)');
  assert.equal(ids(tuner({ driveModes: ['Eco', 'Normal', 'Sport'] })), 'bias tc abs drive map (tcCut) (diffEntry) (diffMid) (diffExit)');
  assert.ok(ids(F1, 4).endsWith('(mps)'), 'MPS presets: a row at the end');
  assert.ok(ids(tuner({ absAllowed: false, absLevel: 3 })).includes(' abs '), 'ABS kept on by the Assisted preset still shows');
});
check('right raises a dial, left lowers it, and every dial stops at its ends', () => {
  assert.deepEqual(dialStep(GT3, 'bias', 1), { brakeBiasPct: 58 });
  assert.deepEqual(dialStep(GT3, 'bias', -1), { brakeBiasPct: 57 });
  assert.equal(dialStep(tuner({ brakeBiasPct: 75 }), 'bias', 1), null);
  assert.deepEqual(dialStep(GT3, 'tc', 1), { tcLevel: 5 });
  assert.equal(dialStep(tuner({ tcLevel: 0 }), 'tc', -1), null, 'TC off is the bottom');
  assert.equal(dialStep(tuner({ tc2Level: 1 }), 'tcCut', -1), null, 'TC cut never goes to 0');
  assert.deepEqual(dialStep(F1, 'ers', 1), { ersMode: 'PSH' });
  assert.equal(dialStep(tuner({ ersMode: 'PSH' }), 'ers', 1), null, 'attack is the top, it does not wrap to charge');
  assert.equal(dialStep(GT3, 'map', 1)?.engineMap, 3);
  assert.equal(dialStep(tuner({ engineMap: 5 }), 'map', 1), null);
  assert.deepEqual(dialStep(LMDH, 'deploy', -1), { motorDeployKw: 40 });
  assert.equal(dialStep(LMDH, 'deploy', 1), null, '50 kW is the top step');
  assert.deepEqual(dialStep(LMDH, 'regen', 1), { regenKw: 200 });
  assert.deepEqual(dialStep(tuner({ driveModes: ['Eco', 'Normal'], driveMode: 0 }), 'drive', 1), { driveMode: 1 });
});

console.log('Pit tab');
check('three plans from the crew\'s compounds: hardest dry, the one before it, the intermediate', () => {
  assert.deepEqual(
    defaultPitPlans(['soft', 'medium', 'hard', 'intermediate', 'wet']).map((p) => p.compound),
    ['hard', 'medium', 'intermediate']
  );
  assert.deepEqual(defaultPitPlans(['soft', 'medium', 'hard']).map((p) => p.compound), ['hard', 'medium', 'soft'], 'no wet tyres: the softest');
  const fitted = fitPitPlans([{ compound: 'supersoft', repair: false }], ['soft', 'medium', 'hard', 'intermediate', 'wet']);
  assert.deepEqual(fitted[0], { compound: 'hard', repair: false }, 'a compound this car lacks falls back, the repair choice stays');
});
check('a plan sets the tyres and the repair at once; a custom stop steps onto plan A or C', () => {
  const plans = defaultPitPlans(['soft', 'medium', 'hard', 'intermediate', 'wet']);
  const s = { nextCompound: 'soft' as const, repairDamage: false, boxRequested: false };
  assert.equal(matchingPlan(plans, s), -1);
  assert.deepEqual(pitStep('plan', 1, s, plans, ['soft', 'medium', 'hard']).patch, { nextCompound: 'hard', repairDamage: true });
  assert.deepEqual(pitStep('plan', -1, s, plans, ['soft', 'medium', 'hard']).patch, { nextCompound: 'intermediate', repairDamage: true });
  assert.equal(pitStep('tyres', 1, s, plans, ['soft', 'medium', 'hard']).plans, null, 'a custom stop changes no plan');
});

console.log('Navigation');
const ctx: MfdContext = { pit: true, sheets: ['rel', 'stnd', 'tyre', 'energy'], carRows: 8, scrollMin: -4, scrollMax: 8 };
const run = (presses: MfdPress[], start: MfdNav = restingNav(), c = ctx) => {
  let nav = start;
  const effects = [];
  for (const p of presses) {
    const r = mfdPress(nav, p, c);
    nav = r.nav;
    if (r.effect) effects.push(r.effect);
  }
  return { nav, effects };
};
check('at rest: open on Info, the Relative sheet', () => {
  const r = restingNav();
  assert.equal(r.tab, 'info');
  assert.equal(r.sheet, 'rel');
});
check('a press on a closed MFD only opens it, and changes nothing', () => {
  for (const p of ['up', 'down', 'left', 'right', 'page'] as const) {
    const { nav, effects } = run([p], { ...restingNav(), tab: 'car', folded: true });
    assert.equal(nav.folded, false, p);
    assert.equal(nav.tab, 'car', `${p}: no tab change`);
    assert.equal(nav.carRow, 0, `${p}: no cursor move`);
    assert.equal(effects.length, 0, `${p}: no setting changed`);
  }
  assert.equal(run(['toggle']).nav.folded, true, 'open / close closes it');
});
check('the MFD button walks the tabs Car, Pit, Info and round; without pit stops there is no Pit tab', () => {
  assert.deepEqual(mfdTabs(true), ['car', 'pit', 'info']);
  assert.equal(run(['page']).nav.tab, 'car');
  assert.equal(run(['page', 'page']).nav.tab, 'pit');
  assert.equal(run(['page', 'page', 'page']).nav.tab, 'info');
  assert.equal(run(['page', 'page'], restingNav(), { ...ctx, pit: false }).nav.tab, 'info');
  assert.equal(fitNav({ ...restingNav(), tab: 'pit' }, { ...ctx, pit: false }).tab, 'info', 'a Pit tab gone shows Info');
});
check('one meaning per direction: up / down pick a row, left / right change it', () => {
  const { nav, effects } = run(['page', 'down', 'down', 'right', 'left']);
  assert.equal(nav.carRow, 2);
  assert.deepEqual(effects, [
    { kind: 'dial', row: 2, dir: 1 },
    { kind: 'dial', row: 2, dir: -1 },
  ]);
  assert.equal(run(['page', 'up']).nav.carRow, 0, 'the top row stops the cursor');
  assert.equal(run(['page', ...Array(20).fill('down')]).nav.carRow, 7, 'so does the bottom');
  const pit = run(['page', 'page', 'down', 'right']);
  assert.deepEqual(pit.effects, [{ kind: 'pit', row: 'box', dir: 1 }]);
});
check('on Info, left / right switch sheets (round), up / down scroll only the standings', () => {
  assert.equal(run(['right']).nav.sheet, 'stnd');
  assert.equal(run(['left']).nav.sheet, 'energy');
  assert.equal(run(['down']).nav.scroll, 0, 'nothing to scroll on the relative');
  assert.equal(run(['right', 'down', 'down']).nav.scroll, 2);
  assert.equal(run(['right', 'down', 'right', 'left']).nav.scroll, 0, 'a new sheet starts unscrolled');
  assert.equal(fitNav({ ...restingNav(), sheet: 'energy' }, { ...ctx, sheets: ['rel', 'stnd', 'tyre'] }).sheet, 'rel', 'no Energy sheet without a battery');
});
check('a layout that asks for the Radar sheet gets it last; one that does not falls back from a remembered one', () => {
  const withRadar: MfdContext = { ...ctx, sheets: ['rel', 'stnd', 'tyre', 'energy', 'radar'] };
  assert.equal(fitNav({ ...restingNav(), sheet: 'radar' }, withRadar).sheet, 'radar');
  assert.equal(fitNav({ ...restingNav(), sheet: 'radar' }, ctx).sheet, 'rel', 'no Radar sheet unless the layout asks');
  let nav = fitNav(restingNav(), withRadar);
  nav = mfdPress(nav, 'left', withRadar).nav;
  assert.equal(nav.sheet, 'radar', 'left from Relative wraps round to Radar');
});
check('each tab keeps its own cursor', () => {
  const { nav } = run(['page', 'down', 'down', 'page', 'down', 'page', 'page']);
  assert.equal(nav.tab, 'car');
  assert.equal(nav.carRow, 2);
  assert.equal(nav.pitRow, 1);
});
check('the standings window centres the player and scrolls to both ends', () => {
  assert.deepEqual(standingsWindow(20, 6, 0), { start: 3, min: -2, max: 10 });
  assert.equal(standingsWindow(20, 6, -99).start, 1);
  assert.equal(standingsWindow(20, 6, 99).start, 13);
  assert.deepEqual(standingsWindow(6, 3, 5), { start: 1, min: 0, max: 0 }, 'a small field fits');
});

console.log('Presses from rest (Info · Relative, open)');
check('brake bias one click forward: 2 presses (today: 5)', () => {
  const { effects } = run(['page', 'right']);
  assert.deepEqual(effects, [{ kind: 'dial', row: 0, dir: 1 }]);
});
check('traction control up one: 3 presses (today: 2)', () => {
  const { effects } = run(['page', 'down', 'right']);
  assert.deepEqual(effects, [{ kind: 'dial', row: 1, dir: 1 }], 'TC is the second row on every car');
  assert.equal(carDials(GT3)[1].id, 'tc');
  assert.equal(carDials(F1)[1].id, 'tc');
});
check('box this lap for hards with repair: 5 presses (today: 11)', () => {
  const { nav, effects } = run(['page', 'page', 'left', 'down', 'right']);
  assert.equal(nav.tab, 'pit');
  assert.deepEqual(effects, [
    { kind: 'pit', row: 'plan', dir: -1 },
    { kind: 'pit', row: 'box', dir: 1 },
  ]);
  const plans = defaultPitPlans(['soft', 'medium', 'hard', 'intermediate', 'wet']);
  const start = { nextCompound: 'medium' as const, repairDamage: true, boxRequested: false };
  assert.deepEqual(pitStep('plan', -1, start, plans, ['soft', 'medium', 'hard', 'intermediate', 'wet']).patch, { nextCompound: 'hard', repairDamage: true }, 'plan A is hards with repair');
});

console.log(`\n${passed} checks passed${failures.length ? `, ${failures.length} failed` : ''}`);
if (failures.length) process.exit(1);
