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

// ---- the Checklist page -----------------------------------------------------
test('a schedule reads as the weekdays it is on, and back', () => {
  assert.deepStrictEqual(C.daysOf({ mode: 'daily' }), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepStrictEqual(C.daysOf({ mode: 'weekdays' }), [1, 2, 3, 4, 5]);
  assert.deepStrictEqual(C.daysOf({ mode: 'weekends' }), [0, 6]);
  assert.deepStrictEqual(C.daysOf({ mode: 'custom', days: [5, 1, 3] }), [1, 3, 5]);
  assert.deepStrictEqual(C.daysOf(null), []);
  assert.deepStrictEqual(C.repeatFor([6, 5, 4, 3, 2, 1, 0]), { mode: 'daily', days: [0, 1, 2, 3, 4, 5, 6] });
  assert.strictEqual(C.repeatFor([5, 4, 3, 2, 1]).mode, 'weekdays');
  assert.strictEqual(C.repeatFor([6, 0]).mode, 'weekends');
  assert.deepStrictEqual(C.repeatFor([3, 1]), { mode: 'custom', days: [1, 3] });
});

test('a routine on most days reads as the days it skips', () => {
  const label = (days) => ckRepeatLabel(mk({ repeat: { mode: 'custom', days } }));
  assert.strictEqual(label([1, 2, 3, 4, 5, 6]), 'Skips Sun');
  assert.strictEqual(label([1, 2, 4, 5]), 'Skips Sun · Wed · Sat');
  assert.strictEqual(label([5, 1, 3]), 'Mon · Wed · Fri');
  assert.strictEqual(label([0, 1, 2, 3, 4, 5, 6]), 'Every day');
});

test('the Checklist page is a page like the others', () => {
  assert.match(html, /data-page="checklist"/);
  assert.match(html, /id="page-checklist"/);
  assert.match(html, /const PAGES = \[[^\]]*'checklist'/);
  assert.match(html, /\['checklist', 'Checklist'\]/);
  assert.match(html, /if \(name === 'checklist'\) renderChecklistPage\(\)/);
});

test('the page draws from the shared rules and saves through the safe path', () => {
  const body = html.slice(html.indexOf('function renderChecklistPage'), html.indexOf('// end of the Checklist page'));
  for (const fn of ['Checklist.history(', 'Checklist.streak(', 'Checklist.setRepeat(', 'Checklist.daysOf(',
    'Checklist.repeatFor(', 'ckMutate(']) assert.ok(body.includes(fn), fn);
  const mutate = html.slice(html.indexOf('function ckMutate'), html.indexOf('function ckToggle'));
  assert.match(mutate, /ckRefresh\(\)/, 'a change anywhere repaints the page too');
});

test('the Checklist page has a weight trend, kept by the server like before', () => {
  const page = html.slice(html.indexOf('id="page-checklist"'), html.indexOf('<!-- ============ FOCUS WRAP-UP'));
  assert.match(page, /id="wtCard"/);
  assert.match(page, /type="date"/, 'any day can be logged, not only today');
  assert.match(html, /if \(name === 'checklist'\) renderWeight\(\)/);
  const w = html.slice(html.indexOf('async function renderWeight'), html.indexOf('// end of Weight'));
  for (const s of ['/api/nutrition/weights', 'Nutrition.weightChange(', "wtSend('POST'", "wtSend('DELETE'"]) assert.ok(w.includes(s), s);
});

// ---- the routine trend ------------------------------------------------------
test('the rate counts due days ticked, and nothing else', () => {
  // Working days, ticked Mon 21, Tue 22 and Sat 26 (a skip day: a bonus, not counted).
  const c = tick(mk({ repeat: { mode: 'weekdays' } }), MON, '2026-09-22', SAT);
  assert.deepStrictEqual(C.rate([c], MON, SUN), { due: 5, done: 2 });
  // Before it existed nothing was due.
  const late = mk({ repeat: { mode: 'daily' }, createdAt: at(FRI) });
  assert.deepStrictEqual(C.rate([late], MON, SUN), { due: 3, done: 0 });
  // A one-off is never due.
  assert.deepStrictEqual(C.rate([mk({ repeat: null })], MON, SUN), { due: 0, done: 0 });
});

test('weeks start on Monday and are clipped to the range', () => {
  const c = tick(mk({ repeat: { mode: 'daily' } }), MON, '2026-09-22', '2026-09-30');
  const b = C.buckets([c], '2026-09-23', '2026-09-30', 'week');
  assert.deepStrictEqual(b.map((x) => [x.start, x.end, x.due, x.done]), [
    ['2026-09-21', '2026-09-27', 5, 0],     // Wed 23 – Sun 27 of the week of Mon 21
    ['2026-09-28', '2026-09-30', 3, 1],
  ]);
});

test('months run from the first, across a year end', () => {
  const c = mk({ repeat: { mode: 'daily' } });
  const b = C.buckets([c], '2026-11-30', '2027-01-02', 'month');
  assert.deepStrictEqual(b.map((x) => [x.start, x.due]), [['2026-11-01', 1], ['2026-12-01', 31], ['2027-01-01', 2]]);
});

test('the page has a look-back range that drives its charts', () => {
  const page = html.slice(html.indexOf('id="page-checklist"'), html.indexOf('<!-- ============ FOCUS WRAP-UP'));
  for (const r of ['28', '84', '182', '365', 'all']) assert.match(page, new RegExp('data-ckrange="' + r + '"'));
  const body = html.slice(html.indexOf('function renderChecklistPage'), html.indexOf('// end of the Checklist page'));
  assert.ok(body.includes('Checklist.buckets('), 'the routine chart');
  assert.ok(body.includes('Checklist.rate('), 'the per-routine hit rate');
  const w = html.slice(html.indexOf('async function renderWeight'), html.indexOf('// end of Weight'));
  assert.ok(w.includes('ckRangeFrom('), 'the weight chart follows the same range');
});

// ---- the page writes the checklist without wiping what Claude wrote ------
// Claude writes checklist.json too, and the page may not have noticed yet: it
// does not look while you type. This runs the page's real save path against a
// stand-in server.
function pageSaves(server, opts) {
  const src = html.slice(html.indexOf('let ckQueue'), html.indexOf('function ckToggle'));
  const puts = [];
  const fetch = async (url, o) => {
    if (o && o.method === 'PUT') {
      server = JSON.parse(o.body); puts.push(server);
      return { ok: true, json: async () => ({ rev: puts.length + 1 }) };
    }
    if (opts && opts.failRead) throw new Error('offline');
    return { ok: true, json: async () => ({ value: server }) };
  };
  const page = new Function('fetch', 'normChecklist', 'ckRefresh', 'flash', 'knownRev',
    'let checklist = [];\n' + src + '\nreturn { ckMutate };')(fetch, normChecklist, () => {}, () => {}, { stores: {} });
  return { page, puts };
}

test('a change in the app keeps what Claude wrote since the page last looked', async () => {
  const { page, puts } = pageSaves([{ id: 'a', text: 'Gym', repeat: { mode: 'daily' }, createdAt: at(MON), done: { [MON]: 1 } }]);
  await page.ckMutate((list) => { list.push(normChecklist({ id: 'b', text: 'Meds' })); });
  assert.deepStrictEqual(puts[0].map((c) => c.id), ['a', 'b']);
  assert.deepStrictEqual(puts[0][0].done, { [MON]: 1 }, "Claude's tick survives");
});

test('if the checklist cannot be read, nothing is written over it', async () => {
  const { page, puts } = pageSaves([], { failRead: true });
  await page.ckMutate((list) => { list.push(normChecklist({ text: 'x' })); });
  assert.strictEqual(puts.length, 0);
});

test('two quick changes both land', async () => {
  const { page, puts } = pageSaves([]);
  page.ckMutate((list) => { list.push(normChecklist({ id: 'a', text: 'Gym' })); });
  await page.ckMutate((list) => { list.push(normChecklist({ id: 'b', text: 'Meds' })); });
  assert.deepStrictEqual(puts[puts.length - 1].map((c) => c.id), ['a', 'b']);
});

test('every checklist change goes through the read-then-write path', () => {
  assert.doesNotMatch(html, /saveChecklist\(/);
});

test('a store that Claude creates is noticed, not swallowed as the baseline', () => {
  const poll = html.slice(html.indexOf('async function pollExternalChanges'));
  const body = poll.slice(0, poll.indexOf('\n}\n'));
  assert.doesNotMatch(body, /: knownRev\.stores\[k\] && /);
  assert.match(body, /\(knownRev\.stores\[k\] \|\| 0\) !== \(r\.stores\[k\] \|\| 0\)/);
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
