// The checklist's scheduling rules, exercised directly from the one file the
// page and the MCP both load. Which item belongs on which day is the whole
// feature; the DOM around it is not what breaks.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const C = require('../public/checklist-core.js');
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const { norm: normChecklist, onDay: ckOnDay, isDone: ckIsDone, repeatLabel: ckRepeatLabel } = C;

const mk = (o) => normChecklist(Object.assign({ text: 'x', createdAt: Date.parse('2026-09-01T09:00:00') }, o));
// 2026-09-21 is a Monday; 2026-09-26 a Saturday, 2026-09-27 a Sunday.
const MON = '2026-09-21', FRI = '2026-09-25', SAT = '2026-09-26', SUN = '2026-09-27';

test('a daily item lands on every day', () => {
  const c = mk({ repeat: { mode: 'daily' } });
  for (const d of [MON, FRI, SAT, SUN]) assert.ok(ckOnDay(c, d), d);
});

test('working days skip the weekend', () => {
  const c = mk({ repeat: { mode: 'weekdays' } });
  assert.ok(ckOnDay(c, MON));
  assert.ok(ckOnDay(c, FRI));
  assert.ok(!ckOnDay(c, SAT));
  assert.ok(!ckOnDay(c, SUN));
});

test('days off are only the weekend', () => {
  const c = mk({ repeat: { mode: 'weekends' } });
  assert.ok(!ckOnDay(c, MON));
  assert.ok(ckOnDay(c, SAT));
  assert.ok(ckOnDay(c, SUN));
});

test('custom honours exactly the days picked', () => {
  const c = mk({ repeat: { mode: 'custom', days: [1, 5] } });   // Mon + Fri
  assert.ok(ckOnDay(c, MON));
  assert.ok(ckOnDay(c, FRI));
  assert.ok(!ckOnDay(c, SAT));
});

test('ticking a repeating item on one day leaves the next day untouched', () => {
  const c = mk({ repeat: { mode: 'daily' } });
  c.done[MON] = Date.now();
  assert.ok(ckIsDone(c, MON));
  assert.ok(!ckIsDone(c, FRI));
  assert.ok(ckOnDay(c, FRI), 'still due on a later day');
});

test('a one-off carries forward until it is cleared', () => {
  const c = mk({ repeat: null });
  assert.ok(ckOnDay(c, MON));
  assert.ok(ckOnDay(c, FRI), 'still waiting days later');
});

test('a cleared one-off shows on the day it was done, and not after', () => {
  const c = mk({ repeat: null });
  c.done[MON] = Date.now();
  assert.ok(ckOnDay(c, MON), 'struck through for the rest of that day');
  assert.ok(!ckOnDay(c, FRI), 'gone the next day');
});

test('nothing appears on a day before it was created', () => {
  const c = mk({ repeat: { mode: 'daily' }, createdAt: Date.parse('2026-09-25T09:00:00') });
  assert.ok(!ckOnDay(c, MON), 'no retroactive guilt');
  assert.ok(ckOnDay(c, FRI));
});

test('a day already ticked still shows even when the schedule says otherwise', () => {
  // You tick it, then narrow the schedule. The record of having done it stands.
  const c = mk({ repeat: { mode: 'weekdays' } });
  c.done[SAT] = Date.now();
  assert.ok(ckOnDay(c, SAT));
});

test('labels read the way the schedule was chosen', () => {
  assert.strictEqual(ckRepeatLabel(mk({ repeat: { mode: 'daily' } })), 'Every day');
  assert.strictEqual(ckRepeatLabel(mk({ repeat: { mode: 'weekdays' } })), 'Working days');
  assert.strictEqual(ckRepeatLabel(mk({ repeat: { mode: 'weekends' } })), 'Days off');
  assert.strictEqual(ckRepeatLabel(mk({ repeat: { mode: 'custom', days: [3, 1] } })), 'Mon · Wed');
});

test('a malformed stored item is normalised rather than trusted', () => {
  const c = normChecklist({ text: 'x', repeat: { mode: 'nonsense', days: [9, 2] }, done: 'bad' });
  assert.strictEqual(c.repeat.mode, 'daily');
  assert.deepStrictEqual(c.repeat.days, [2]);
  assert.deepStrictEqual(c.done, {});
  assert.ok(c.id);
});

// ---- skip days that keep their history, the look-back, the streak --------
const at = (day) => Date.parse(day + 'T09:00:00');
const tick = (c, ...days) => { days.forEach((d) => { c.done[d] = at(d); }); return c; };

test('a schedule change applies from that day on', () => {
  const c = mk({ repeat: { mode: 'weekdays' } });
  C.setRepeat(c, { mode: 'daily' }, '2026-09-28');
  assert.ok(!C.isDue(c, SAT), 'last Saturday keeps the working-days schedule');
  assert.ok(C.isDue(c, '2026-10-03'), 'next Saturday is due');
});

test('changing a schedule twice in one day keeps the older schedule once', () => {
  const c = mk({ repeat: { mode: 'weekdays' } });
  C.setRepeat(c, { mode: 'daily' }, '2026-09-28');
  C.setRepeat(c, { mode: 'weekends' }, '2026-09-28');
  assert.strictEqual(c.pastRepeats.length, 1);
  assert.strictEqual(c.pastRepeats[0].mode, 'weekdays');
  assert.strictEqual(c.repeat.mode, 'weekends');
});

test('an item created that day has no past to keep', () => {
  const c = mk({ repeat: { mode: 'weekdays' }, createdAt: at('2026-09-28') });
  C.setRepeat(c, { mode: 'daily' }, '2026-09-28');
  assert.deepStrictEqual(c.pastRepeats, []);
});

test('history marks done, missed, open and off', () => {
  const c = tick(mk({ repeat: { mode: 'weekdays' } }), MON);
  assert.deepStrictEqual(C.history(c, '2026-09-23', 4), [
    { day: '2026-09-20', state: 'off' },
    { day: MON, state: 'done' },
    { day: '2026-09-22', state: 'missed' },
    { day: '2026-09-23', state: 'open' },
  ]);
});

test('nothing in the look-back before the item existed', () => {
  const c = mk({ repeat: { mode: 'daily' }, createdAt: at('2026-09-22') });
  assert.deepStrictEqual(C.history(c, '2026-09-23', 4).map((h) => h.state), ['off', 'off', 'missed', 'open']);
});

test('streak counts due days in a row and passes over skip days', () => {
  const c = tick(mk({ repeat: { mode: 'weekdays' } }), '2026-09-24', FRI, '2026-09-28');
  assert.strictEqual(C.streak(c, '2026-09-28'), 3);
  delete c.done['2026-09-28'];
  assert.strictEqual(C.streak(c, '2026-09-28'), 2, 'today not ticked yet does not break it');
});

test('a miss ends the streak', () => {
  const c = tick(mk({ repeat: { mode: 'daily' } }), SAT, '2026-09-28');
  assert.strictEqual(C.streak(c, '2026-09-28'), 1);
});

test('streak stops where the item began', () => {
  const c = tick(mk({ repeat: { mode: 'daily' }, createdAt: at(SAT) }), SAT, SUN, '2026-09-28');
  assert.strictEqual(C.streak(c, '2026-09-28'), 3);
});

test('a custom schedule with no days is never due and never streaks', () => {
  const c = mk({ repeat: { mode: 'custom', days: [] } });
  for (const d of [MON, FRI, SAT, SUN]) assert.ok(!C.isDue(c, d), d);
  assert.strictEqual(C.streak(c, '2026-09-28'), 0);
});

test('day arithmetic crosses month, year and leap day', () => {
  assert.strictEqual(C.shiftDay('2026-12-31', 1), '2027-01-01');
  assert.strictEqual(C.shiftDay('2028-02-28', 1), '2028-02-29');
  assert.strictEqual(C.shiftDay('2026-03-01', -1), '2026-02-28');
});

test('junk in pastRepeats is dropped', () => {
  const c = normChecklist({ text: 'x', pastRepeats: [{ mode: 'daily', until: 'nope' }, 5] });
  assert.deepStrictEqual(c.pastRepeats, []);
});

test('turning a one-off into a routine does not invent misses before the change', () => {
  const c = mk({ repeat: null });
  C.setRepeat(c, { mode: 'daily' }, '2026-09-28');
  assert.ok(!C.isDue(c, SAT), 'as a one-off it was never due');
  assert.ok(C.isDue(c, '2026-09-28'));
  assert.deepStrictEqual(C.history(c, '2026-09-27', 2).map((h) => h.state), ['off', 'off']);
  assert.strictEqual(C.streak(c, '2026-09-28'), 0);
});

test('a day picked twice counts once', () => {
  assert.deepStrictEqual(normChecklist({ text: 'x', repeat: { mode: 'custom', days: [1, 1, 3] } }).repeat.days, [1, 3]);
});

test('the page loads the shared rules instead of keeping its own copy', () => {
  assert.match(html, /<script src="\/checklist-core\.js"><\/script>/);
  assert.ok(!/mode === 'weekdays'/.test(html), 'a second copy of the rules would drift');
});

// The rules above were all correct while the panel still showed yesterday's
// ticks, because nothing re-rendered it on a day change. Unit tests cannot see
// that, so this checks the wiring itself: the day loader must repaint the list.
test('changing the viewed day re-renders the checklist', () => {
  const load = html.slice(html.indexOf('async function load() {'));
  const body = load.slice(0, load.indexOf('\n}\n'));
  assert.ok(/renderChecklist\(\)/.test(body),
    'load() must call renderChecklist(), or the panel keeps the previous day\'s ticks');
});

test('the checklist is a registered store, not an ad-hoc file', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /checklist: 'checklist\.json'/);
});
