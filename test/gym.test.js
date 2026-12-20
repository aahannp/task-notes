// Gym: the Hevy CSV import, the numbers drawn from it, the /api/gym routes
// and the MCP tools Claude reads it with. Every file here is made up — never
// a real export.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const Gym = require('../gym');

// ------------------------------------------------------------- fixtures

const HEADER = ['title', 'start_time', 'end_time', 'description', 'exercise_title', 'superset_id',
  'exercise_notes', 'set_index', 'set_type', 'weight_kg', 'reps', 'distance_km', 'duration_seconds', 'rpe'];
// Strings quoted, numbers bare and empty numbers left empty — as Hevy writes them.
const cell = (v) => (v == null ? '' : typeof v === 'number' ? String(v) : '"' + String(v).replace(/"/g, '""') + '"');
function csvOf(rows, header) {
  const h = header || HEADER;
  return [h.map((k) => '"' + k + '"').join(',')].concat(rows.map((r) => h.map((k) => cell(r[k])).join(','))).join('\n') + '\n';
}
// One workout's rows: exercises as [title, [[type, kg, reps], ...], notes].
function rowsOf(title, start, end, exercises, description) {
  const out = [];
  exercises.forEach(([ex, sets, notes]) => sets.forEach(([type, kg, reps], i) => out.push({
    title, start_time: start, end_time: end, description: description || '', exercise_title: ex,
    exercise_notes: notes || '', set_index: i, set_type: type, weight_kg: kg, reps,
  })));
  return out;
}
const PUSH = rowsOf('Push 💪', '14 Dec 2026, 07:10', '14 Dec 2026, 08:05', [
  ['Incline Bench Press (Dumbbell)', [['warmup', 22.5, 15], ['normal', 25, 10], ['normal', 25, 9]]],
  ['Lateral Raise (Dumbbell)', [['normal', 8, 15], ['failure', 8, 12], ['dropset', 6, 10]], 'slow, "controlled"'],
]);
const PULL = rowsOf('Pull', '11 Dec 2026, 18:00', '11 Dec 2026, 19:15', [
  ['Lat Pulldown (Cable)', [['normal', 55, 12], ['normal', 60, 10]]],
  ['Pull Up', [['normal', null, 8], ['normal', null, 6]]],
], 'felt strong,\nslept well');
const SAMPLE = csvOf(PUSH.concat(PULL));

// ------------------------------------------------------------- parser

test('a Hevy export reads as workouts, newest first, with every set', () => {
  const r = Gym.parseHevyCsv(SAMPLE);
  assert.strictEqual(r.rows, 10);
  assert.deepStrictEqual(r.skipped, []);
  assert.strictEqual(r.workouts.length, 2);
  const [push, pull] = r.workouts;
  assert.match(push.id, /^w_[0-9a-f]{12}$/);
  assert.strictEqual(push.title, 'Push 💪');
  assert.strictEqual(push.start, '2026-12-14T07:10');
  assert.strictEqual(push.end, '2026-12-14T08:05');
  assert.deepStrictEqual(push.exercises.map((e) => e.title), ['Incline Bench Press (Dumbbell)', 'Lateral Raise (Dumbbell)']);
  assert.deepStrictEqual(push.exercises[0].sets[0], { i: 0, type: 'warmup', kg: 22.5, reps: 15, km: null, sec: null, rpe: null });
  assert.strictEqual(push.exercises[1].notes, 'slow, "controlled"');
  assert.deepStrictEqual(push.exercises[1].sets.map((s) => s.type), ['normal', 'failure', 'dropset']);
  assert.strictEqual(push.exercises[0].superset, null);
  assert.strictEqual(pull.description, 'felt strong,\nslept well', 'commas and line breaks inside quotes are kept exactly');
  assert.deepStrictEqual(pull.exercises[1].sets.map((s) => [s.kg, s.reps]), [[null, 8], [null, 6]], 'empty weight is null, not 0');
});

test('ids are stable: the same start and title always give the same id', () => {
  const a = Gym.parseHevyCsv(SAMPLE).workouts.map((w) => w.id);
  const b = Gym.parseHevyCsv(csvOf(PULL.concat(PUSH))).workouts.map((w) => w.id);
  assert.deepStrictEqual(a, b);
  assert.notStrictEqual(a[0], a[1]);
});

test('a BOM, CRLF line ends, columns in another order and unknown columns are all fine', () => {
  const header = ['exercise_title', 'reps', 'weight_kg', 'set_type', 'set_index', 'start_time', 'title', 'end_time', 'something_new'];
  const text = '\ufeff' + csvOf(PUSH, header).replace(/\n/g, '\r\n');
  const r = Gym.parseHevyCsv(text);
  assert.strictEqual(r.workouts.length, 1);
  assert.strictEqual(r.workouts[0].title, 'Push 💪');
  assert.strictEqual(r.workouts[0].description, '', 'no description column is an empty description');
  assert.deepStrictEqual(r.workouts[0].exercises[0].sets.map((s) => s.kg), [22.5, 25, 25]);
});

test('a US export in pounds and miles is converted to kg and km', () => {
  const header = HEADER.map((k) => (k === 'weight_kg' ? 'weight_lbs' : k === 'distance_km' ? 'distance_miles' : k));
  const r = Gym.parseHevyCsv(csvOf([
    { title: 'Run + lift', start_time: '1 Jun 2026, 06:00', end_time: '1 Jun 2026, 07:00', exercise_title: 'Deadlift (Barbell)', set_index: 0, set_type: 'normal', weight_lbs: 225, reps: 5 },
    { title: 'Run + lift', start_time: '1 Jun 2026, 06:00', end_time: '1 Jun 2026, 07:00', exercise_title: 'Running', set_index: 0, set_type: 'normal', distance_miles: 3.1, duration_seconds: 1500 },
  ], header));
  const [dl, run] = r.workouts[0].exercises;
  assert.strictEqual(dl.sets[0].kg, 102.1);
  assert.strictEqual(run.sets[0].km, 4.99);
  assert.strictEqual(run.sets[0].sec, 1500);
  assert.strictEqual(run.sets[0].kg, null);
});

test('every time format Hevy might write is read as local wall time', () => {
  const W = Gym.parseWhen;
  assert.strictEqual(W('3 Feb 2026, 07:45'), '2026-02-03T07:45');
  assert.strictEqual(W('Dec 16, 2026, 6:34 PM'), '2026-12-16T18:34');
  assert.strictEqual(W('16 Dec 2026, 6:34 PM'), '2026-12-16T18:34');
  assert.strictEqual(W('16 Dec 2026, 6:34\u202fpm'), '2026-12-16T18:34', 'the narrow space newer phones put before PM');
  assert.strictEqual(W('Dec 16, 2026, 12:05 AM'), '2026-12-16T00:05');
  assert.strictEqual(W('Dec 16, 2026, 12:05 PM'), '2026-12-16T12:05');
  assert.strictEqual(W('2026-12-16 18:34'), '2026-12-16T18:34');
  assert.strictEqual(W('2026-12-16 18:34:59'), '2026-12-16T18:34');
  assert.strictEqual(W('2026-12-16T18:34:00'), '2026-12-16T18:34', 'no offset: already wall time');
  assert.strictEqual(W('5 September 2026, 09:00'), '2026-09-05T09:00');
  // With an offset it is moved to this machine's clock.
  const local = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    + 'T' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  assert.strictEqual(W('2026-12-16T18:34:00Z'), local(new Date('2026-12-16T18:34:00Z')));
  assert.strictEqual(W('2026-12-16T18:34:00+05:30'), local(new Date('2026-12-16T18:34:00+05:30')));
  assert.strictEqual(W('2026-07-01T23:50:00.000-04:00'), local(new Date('2026-07-01T23:50:00-04:00')));
  for (const bad of ['', 'yesterday', '31 Feb 2026, 10:00', '16 Dec 2026, 25:00', '16 Dec 2026, 13:00 PM', '16 Foo 2026, 10:00', '2026-13-01 10:00']) {
    assert.strictEqual(W(bad), null, JSON.stringify(bad));
  }
});

test('the same exercise twice in one workout stays two blocks', () => {
  const rows = rowsOf('Upper', '3 Mar 2026, 10:00', '3 Mar 2026, 11:00', [
    ['Face Pull', [['normal', 20, 15]]],
    ['Shoulder Press (Dumbbell)', [['normal', 20, 10], ['normal', 20, 8]]],
    ['Face Pull', [['normal', 22.5, 12], ['normal', 22.5, 12]]],
  ]);
  // And back to back: the set numbers starting over is what splits them.
  const again = rowsOf('Upper', '3 Mar 2026, 10:00', '3 Mar 2026, 11:00', [['Face Pull', [['normal', 25, 10]]]]);
  const w = Gym.parseHevyCsv(csvOf(rows.concat(again))).workouts[0];
  assert.deepStrictEqual(w.exercises.map((e) => [e.title, e.sets.length]),
    [['Face Pull', 1], ['Shoulder Press (Dumbbell)', 2], ['Face Pull', 2], ['Face Pull', 1]]);
});

test('set types are normalised, and an unknown one is kept as given', () => {
  const rows = rowsOf('Types', '2 Feb 2026, 10:00', '2 Feb 2026, 10:30', [
    ['Squat (Barbell)', [['Warm-Up', 60, 5], ['', 100, 5], ['FAILURE', 100, 4], ['drop', 80, 6], ['Cluster', 90, 3]]],
  ]);
  const sets = Gym.parseHevyCsv(csvOf(rows)).workouts[0].exercises[0].sets;
  assert.deepStrictEqual(sets.map((s) => s.type), ['warmup', 'normal', 'failure', 'dropset', 'Cluster']);
});

test('a row that cannot be read is skipped and named by its line; the rest still import', () => {
  const rows = PUSH.slice(0, 2).concat([
    Object.assign({}, PUSH[2], { start_time: 'sometime', description: 'two\nlines' }),
    Object.assign({}, PUSH[3], { exercise_title: '' }),
  ]).concat(PULL);
  const r = Gym.parseHevyCsv(csvOf(rows) + '\n\n');
  assert.strictEqual(r.rows, 2 + 2 + PULL.length, 'blank lines are not rows');
  assert.deepStrictEqual(r.skipped, [
    { line: 4, reason: 'start time not understood: "sometime"' },
    { line: 6, reason: 'no exercise name' },     // line 5 is the second line of the quoted description
  ]);
  assert.strictEqual(r.workouts.length, 2);
  assert.strictEqual(r.workouts[0].exercises[0].sets.length, 2);
});

test('something that is not a Hevy export is refused in plain words', () => {
  const msg = "This doesn't look like a Hevy export (no exercise_title / start_time columns)";
  assert.throws(() => Gym.parseHevyCsv('date,amount,payee\n2026-01-01,12.50,Coffee\n'), { message: msg });
  assert.throws(() => Gym.parseHevyCsv('"title","start_time"\n"x","1 Jan 2026, 10:00"\n'), { message: msg });
  assert.throws(() => Gym.parseHevyCsv('%PDF-1.7\n\u0000\u0001binary'), { message: msg });
  assert.throws(() => Gym.parseHevyCsv(''), { message: 'That file is empty.' });
  assert.throws(() => Gym.parseHevyCsv('\ufeff \n'), { message: 'That file is empty.' });
});

// --------------------------------------------------------------- merge

test('a re-import adds what is new, replaces what was edited, and removes nothing', () => {
  const first = Gym.parseHevyCsv(SAMPLE).workouts;
  const frozen = JSON.stringify(first);
  const same = Gym.mergeWorkouts(first, Gym.parseHevyCsv(SAMPLE).workouts);
  assert.deepStrictEqual([same.added, same.updated, same.unchanged, same.workouts.length], [0, 0, 2, 2]);

  // Hevy edited Pull (one more set), a new workout arrived, and Push is not in
  // this file at all.
  const legs = rowsOf('Legs', '16 Dec 2026, 17:00', '16 Dec 2026, 18:00', [['Leg Press (Machine)', [['normal', 120, 12]]]]);
  const edited = PULL.concat([Object.assign({}, PULL[PULL.length - 1], { set_index: 2, reps: 4 })]);
  const m = Gym.mergeWorkouts(first, Gym.parseHevyCsv(csvOf(legs.concat(edited))).workouts);
  assert.deepStrictEqual([m.added, m.updated, m.unchanged], [1, 1, 0]);
  assert.deepStrictEqual(m.workouts.map((w) => w.title), ['Legs', 'Push 💪', 'Pull'], 'newest first, Push kept');
  assert.strictEqual(m.workouts[2].exercises[1].sets.length, 3);
  assert.strictEqual(JSON.stringify(first), frozen, 'the existing list is not mutated');
});

test('a workout renamed in Hevy, or with its start moved, is updated — never a second copy', () => {
  const first = Gym.parseHevyCsv(SAMPLE).workouts;
  const renamed = Gym.parseHevyCsv(csvOf(PUSH.map((r) => Object.assign({}, r, { title: 'Chest + triceps' })).concat(PULL))).workouts;
  assert.strictEqual(renamed[0].id, first[0].id, 'the id follows the start, not the title');
  const m = Gym.mergeWorkouts(first, renamed);
  assert.deepStrictEqual([m.added, m.updated, m.unchanged, m.removed], [0, 1, 1, 0]);
  assert.deepStrictEqual(m.workouts.map((w) => w.title), ['Chest + triceps', 'Pull']);
  assert.deepStrictEqual(Gym.weekOf(m.workouts, '2026-12-14').workouts, 1);

  // The start moved 07:10 → 07:05 (same end, same sets): the same workout.
  const moved = Gym.parseHevyCsv(csvOf(PUSH.map((r) => Object.assign({}, r, { start_time: '14 Dec 2026, 07:05' })))).workouts;
  const mv = Gym.mergeWorkouts(first, moved);
  assert.deepStrictEqual([mv.added, mv.updated, mv.removed, mv.workouts.length], [0, 1, 0, 2]);
  assert.strictEqual(mv.workouts[0].start, '2026-12-14T07:05');
  assert.strictEqual(mv.workouts[0].id, first[0].id, 'and keeps the id it had');

  // Two workouts in one minute are still two, told apart by title.
  const twin = rowsOf('Abs', '14 Dec 2026, 07:10', '14 Dec 2026, 07:20', [['Crunch', [['normal', null, 20]]]]);
  const both = Gym.parseHevyCsv(csvOf(PUSH.concat(twin))).workouts;
  assert.strictEqual(new Set(both.map((w) => w.id)).size, 2);
  const mb = Gym.mergeWorkouts(first, both);
  assert.deepStrictEqual([mb.added, mb.updated, mb.unchanged, mb.workouts.length], [1, 0, 1, 3]);
  assert.deepStrictEqual(Gym.mergeWorkouts(mb.workouts, both).unchanged, 2, 'and stay put on the next import');
});

test('gym.json from before (ids from start + title) merges cleanly, and a stale copy from a rename goes', () => {
  const crypto = require('node:crypto');
  const oldId = (w) => Object.assign({}, w, { id: 'w_' + crypto.createHash('sha1').update(w.start + '|' + w.title).digest('hex').slice(0, 12) });
  const saved = Gym.parseHevyCsv(SAMPLE).workouts.map(oldId);
  const same = Gym.mergeWorkouts(saved, Gym.parseHevyCsv(SAMPLE).workouts);
  assert.deepStrictEqual([same.added, same.updated, same.unchanged, same.removed], [0, 0, 2, 0]);
  assert.deepStrictEqual(same.workouts.map((w) => w.id), saved.map((w) => w.id), 'ids already handed out stay');

  // An earlier import kept both names of a renamed workout.
  const renamedRows = PUSH.map((r) => Object.assign({}, r, { title: 'Chest + triceps' }));
  const stale = saved.concat(Gym.parseHevyCsv(csvOf(renamedRows)).workouts.map(oldId));
  const healed = Gym.mergeWorkouts(stale, Gym.parseHevyCsv(csvOf(renamedRows.concat(PULL))).workouts);
  assert.deepStrictEqual([healed.added, healed.updated, healed.unchanged, healed.removed], [0, 0, 2, 1]);
  assert.deepStrictEqual(healed.workouts.map((w) => w.title), ['Chest + triceps', 'Pull']);

  // A workout the file simply leaves out is kept — unless the file is the whole export.
  const partial = Gym.parseHevyCsv(csvOf(PULL)).workouts;
  assert.deepStrictEqual(Gym.mergeWorkouts(saved, partial).workouts.length, 2);
  const all = Gym.mergeWorkouts(saved, partial, { replace: true });
  assert.deepStrictEqual([all.added, all.unchanged, all.removed], [0, 1, 1]);
  assert.deepStrictEqual(all.workouts.map((w) => w.title), ['Pull']);
});

// ------------------------------------------------------------- storage

test('gym.json: missing reads empty, corrupt reads empty and is set aside on the next write', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-gym-store-'));
  try {
    assert.deepStrictEqual(Gym.readGym(dir), { v: 1, source: 'hevy', importedAt: null, workouts: [] });
    fs.writeFileSync(path.join(dir, 'gym.json'), '{"v":1,"workouts":[{"id":');
    const bad = Gym.readGym(dir);
    assert.strictEqual(bad.corrupt, true);
    assert.deepStrictEqual(bad.workouts, []);
    assert.ok(fs.existsSync(path.join(dir, 'gym.json')), 'reading never touches it');

    const ws = Gym.parseHevyCsv(SAMPLE).workouts;
    Gym.writeGym(dir, { importedAt: 123, workouts: ws });
    const aside = fs.readdirSync(dir).filter((f) => /^gym\.json\.bad-\d+$/.test(f));
    assert.strictEqual(aside.length, 1);
    assert.strictEqual(fs.readFileSync(path.join(dir, aside[0]), 'utf8'), '{"v":1,"workouts":[{"id":');
    const back = Gym.readGym(dir);
    assert.strictEqual(back.corrupt, undefined);
    assert.strictEqual(back.importedAt, 123);
    assert.deepStrictEqual(back.workouts, ws);
    // One set per line keeps the file small and its git history readable.
    const text = fs.readFileSync(path.join(dir, 'gym.json'), 'utf8');
    assert.match(text, /\n {12}\{"i":0,"type":"warmup","kg":22\.5,"reps":15,"km":null,"sec":null,"rpe":null\},\n/);
    assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ------------------------------------------------------------- numbers

test('bestSet is the heaviest working set; a tie goes to more reps; warm-ups never count', () => {
  const s = (type, kg, reps) => ({ type, kg, reps, km: null, sec: null });
  assert.deepStrictEqual(Gym.bestSet([s('warmup', 40, 5), s('normal', 30, 8), s('failure', 30, 10), s('normal', 27.5, 12)]), s('failure', 30, 10));
  assert.strictEqual(Gym.bestSet([s('warmup', 20, 10)]), null);
  assert.strictEqual(Gym.bestSet([]), null);
  assert.deepStrictEqual(Gym.bestSet([s('normal', null, 8), s('normal', null, 11)]), s('normal', null, 11), 'bodyweight: most reps');
});

test('est1RM is Epley for 1–12 reps and nothing outside that', () => {
  assert.strictEqual(Gym.est1RM(100, 1), 100);
  assert.strictEqual(Gym.est1RM(100, 10), 133.3);
  assert.strictEqual(Gym.est1RM(60, 12), 84);
  assert.strictEqual(Gym.est1RM(60, 13), null);
  assert.strictEqual(Gym.est1RM(60, 0), null);
  assert.strictEqual(Gym.est1RM(0, 5), null);
  assert.strictEqual(Gym.est1RM(null, 5), null);
});

test('volume counts working sets only; duration is end minus start', () => {
  const sets = [{ type: 'warmup', kg: 20, reps: 10 }, { type: 'normal', kg: 30, reps: 10 }, { type: 'dropset', kg: 22.5, reps: 8 }, { type: 'normal', kg: null, reps: 10 }];
  assert.strictEqual(Gym.volume(sets), 480);
  assert.strictEqual(Gym.durationMin({ start: '2026-12-14T23:30', end: '2026-12-15T00:45' }), 75);
  assert.strictEqual(Gym.durationMin({ start: '2026-12-14T10:00', end: null }), null);
  assert.strictEqual(Gym.durationMin({ start: '2026-12-14T10:00', end: '2026-12-14T09:00' }), null);
});

test('weeks start on Monday', () => {
  const ws = Gym.parseHevyCsv(SAMPLE).workouts;   // Mon 14 Dec and Fri 11 Dec 2026
  const wk = Gym.weekOf(ws, '2026-12-20');          // a Sunday
  assert.deepStrictEqual(wk, { start: '2026-12-14', end: '2026-12-20', workouts: 1, minutes: 55, days: ['2026-12-14'] });
  assert.strictEqual(Gym.weekOf(ws, '2026-12-14').start, '2026-12-14');
  assert.strictEqual(Gym.weekOf(ws, '2026-12-13').start, '2026-12-07');
  assert.strictEqual(Gym.weekOf(ws, '2026-12-13').workouts, 1);
  assert.strictEqual(Gym.mondayOf('2027-01-03'), '2026-12-28', 'across a year end');
});

// A few months of a made-up routine, for the queries below.
function routine() {
  const rows = [];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmt = (d, hh) => d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ', ' + hh;
  for (let k = 0; k < 16; k++) {
    const d = new Date(Date.UTC(2026, 8, 7 + k * 7));    // Mondays from 7 Sep 2026
    const kg = 60 + k * 2.5;
    rows.push(...rowsOf('Bench day', fmt(d, '18:00'), fmt(d, '19:00'), [
      ['Bench Press (Barbell)', [['warmup', 40, 10], ['normal', kg, 8], ['normal', kg, 6]]],
      ['Incline Bench Press (Dumbbell)', [['normal', 20, 10]]],
      ['Plank', []],
    ]));
    if (k < 12) {    // a second, steady lift that stops after 12 weeks
      const t = new Date(Date.UTC(2026, 8, 10 + k * 7));
      rows.push(...rowsOf('Row day', fmt(t, '07:00'), fmt(t, '07:40'), [['Bent Over Row (Barbell)', [['normal', 70, 8]]]]));
    }
  }
  return Gym.parseHevyCsv(csvOf(rows)).workouts;
}

test('the exercise list: most recent first, best with the date it was first done, trend oldest first', () => {
  const ws = routine();
  const list = Gym.exerciseList(ws);
  assert.deepStrictEqual(list.map((x) => x.title), ['Bench Press (Barbell)', 'Incline Bench Press (Dumbbell)', 'Bent Over Row (Barbell)']);
  const bench = list[0];
  assert.strictEqual(bench.workouts, 16);
  assert.strictEqual(bench.sets, 48);
  assert.strictEqual(bench.first, '2026-09-07');
  assert.strictEqual(bench.last, '2026-12-21');
  assert.deepStrictEqual(bench.best, { kg: 97.5, reps: 8, sec: null, km: null, date: '2026-12-21' });
  assert.deepStrictEqual(bench.best1RM, { value: 123.5, date: '2026-12-21' });
  assert.strictEqual(bench.trend.length, 16);
  assert.deepStrictEqual(bench.trend[0], { date: '2026-09-07', kg: 60, reps: 8, e1rm: 76, volume: 840 });
  const incline = list[1];
  assert.deepStrictEqual(incline.best, { kg: 20, reps: 10, sec: null, km: null, date: '2026-09-07' }, 'a tie stays with the first time');
});

test('an exercise is found by its name, any case, or by the closest match', () => {
  const ws = routine();
  const exact = Gym.exerciseHistory(ws, 'bench press (barbell)');
  assert.strictEqual(exact.title, 'Bench Press (Barbell)');
  assert.strictEqual(exact.exact, true);
  assert.strictEqual(exact.history.length, 16);
  assert.strictEqual(exact.history[0].date, '2026-12-21', 'newest first');
  assert.deepStrictEqual(exact.history[0].best, { type: 'normal', kg: 97.5, reps: 8, km: null, sec: null, rpe: null, i: 1 });
  assert.strictEqual(exact.history[0].e1rm, 123.5);
  assert.strictEqual(exact.history[0].volume, 1365);
  assert.strictEqual(Gym.exerciseHistory(ws, 'incline db').title, 'Incline Bench Press (Dumbbell)');
  assert.strictEqual(Gym.exerciseHistory(ws, 'bench press').title, 'Bench Press (Barbell)', 'not the incline one');
  assert.strictEqual(Gym.exerciseHistory(ws, 'bent ovver row').title, 'Bent Over Row (Barbell)', 'one typo');
  const fuzzy = Gym.exerciseHistory(ws, 'Bench');
  assert.strictEqual(fuzzy.exact, false);
  assert.deepStrictEqual(fuzzy.alternatives, ['Incline Bench Press (Dumbbell)']);
  assert.strictEqual(Gym.exerciseHistory(ws, 'deadlift'), null);
  assert.strictEqual(Gym.exerciseHistory([], 'bench'), null);
});

test('everyday names find the lift: plurals, hyphens, and words split or joined', () => {
  const ws = Gym.parseHevyCsv(csvOf(rowsOf('Mixed', '1 Dec 2026, 18:00', '1 Dec 2026, 19:00', [
    ['Pull Up', [['normal', null, 8]]], ['Push Up', [['normal', null, 20]]], ['Lat Pulldown (Cable)', [['normal', 50, 10]]],
    ['Leg Press (Machine)', [['normal', 120, 10]]], ['Shoulder Press (Dumbbell)', [['normal', 20, 8]]], ['Crunch', [['normal', null, 20]]],
    ['Bicep Curl (Dumbbell)', [['normal', 12, 10]]], ['Preacher Curl (Barbell)', [['normal', 20, 10]]],
    ['Lateral Raise (Dumbbell)', [['normal', 8, 15]]], ['Single Arm Lateral Raise (Cable)', [['normal', 5, 12]]],
    ['T-Bar Row', [['normal', 40, 10]]],
  ]))).workouts;
  const find = (q) => { const h = Gym.exerciseHistory(ws, q); return h && h.title; };
  for (const q of ['pull ups', 'pull-ups', 'pullups', 'Pull-Up']) assert.strictEqual(find(q), 'Pull Up', q);
  for (const q of ['push ups', 'push-ups', 'pushups']) assert.strictEqual(find(q), 'Push Up', q);
  for (const q of ['lat pull down', 'pull down', 'lat pulldowns']) assert.strictEqual(find(q), 'Lat Pulldown (Cable)', q);
  assert.strictEqual(find('leg presses'), 'Leg Press (Machine)');
  assert.strictEqual(find('shoulder presses'), 'Shoulder Press (Dumbbell)');
  assert.strictEqual(find('crunches'), 'Crunch');
  assert.strictEqual(find('tbar row'), 'T-Bar Row');
  assert.strictEqual(find('single-arm lateral raise'), 'Single Arm Lateral Raise (Cable)');
  // A plural filters as wide as the singular.
  const titles = (q) => Gym.filterWorkouts(ws, { exercise: q }).exercises.sort();
  assert.deepStrictEqual(titles('curls'), titles('curl'));
  assert.deepStrictEqual(titles('curls'), ['Bicep Curl (Dumbbell)', 'Preacher Curl (Barbell)']);
  assert.deepStrictEqual(titles('lateral raises'), titles('lateral raise'));
  assert.strictEqual(titles('lateral raises').length, 2);
  assert.deepStrictEqual(titles('pull ups'), ['Pull Up'], 'not Lat Pulldown');
  assert.strictEqual(find('zumba'), null);
});

test('filtering workouts by dates, by exercise and by count', () => {
  const ws = routine();
  const f = Gym.filterWorkouts(ws, { exercise: 'bench', limit: 3 });
  assert.strictEqual(f.matched, 16);
  assert.strictEqual(f.workouts.length, 3);
  assert.deepStrictEqual(f.exercises.sort(), ['Bench Press (Barbell)', 'Incline Bench Press (Dumbbell)']);
  const r = Gym.filterWorkouts(ws, { from: '2026-09-07', to: '2026-09-13' });
  assert.deepStrictEqual(r.workouts.map((w) => w.title), ['Row day', 'Bench day']);
  assert.strictEqual(Gym.filterWorkouts(ws, { exercise: 'zumba' }).matched, 0);
});

test('summary: this week first, the last workout, the streak, lifts up and down', () => {
  const ws = routine();
  const s = Gym.summary(ws, { weeks: 3, today: '2026-12-23' });
  assert.deepStrictEqual(s.weeks, [
    { start: '2026-12-21', workouts: 1, minutes: 60, days: ['2026-12-21'] },
    { start: '2026-12-14', workouts: 1, minutes: 60, days: ['2026-12-14'] },
    { start: '2026-12-07', workouts: 1, minutes: 60, days: ['2026-12-07'] },
  ]);
  assert.strictEqual(s.total, 28);
  assert.strictEqual(s.streakWeeks, 16);
  assert.strictEqual(s.last.title, 'Bench day');
  assert.strictEqual(s.last.date, '2026-12-21');
  assert.strictEqual(s.last.exercises, 2, 'the plank with no sets never became a block');
  assert.strictEqual(s.last.minutes, 60);
  assert.deepStrictEqual(s.trending.up.map((x) => x.title), ['Bench Press (Barbell)']);
  assert.strictEqual(s.trending.up[0].by, 'e1rm');
  assert.deepStrictEqual(s.trending.up[0].to, { kg: 97.5, reps: 8, e1rm: 123.5 });
  // A week not yet trained in does not break the streak; a missed one does.
  assert.strictEqual(Gym.summary(ws, { today: '2026-12-28' }).streakWeeks, 16);
  assert.strictEqual(Gym.summary(ws, { today: '2027-01-04' }).streakWeeks, 0);
  assert.deepStrictEqual(Gym.summary([], { today: '2026-12-23' }).last, null);
});

test('a top-set trend never puts a negative percentage under Up', () => {
  const day = (d, ex, kg, reps) => rowsOf('Push', d + ', 18:00', d + ', 19:00', [[ex, [['normal', kg, reps]]]]);
  // Dips: bodyweight ×15, then 10 kg ×5 twice. Up, but kilos against reps is no percentage.
  const dips = Gym.parseHevyCsv(csvOf([].concat(day('15 Dec 2026', 'Dips', 10, 5), day('8 Dec 2026', 'Dips', 10, 5), day('15 Oct 2026', 'Dips', null, 15)))).workouts;
  const t = Gym.trends(dips, { today: '2026-12-19' });
  assert.deepStrictEqual(t.up.map((r) => [r.title, r.by, r.pct]), [['Dips', 'top', null]]);
  // Same weight, more reps: up by the reps (no 1RM past 12 reps).
  const shrug = Gym.parseHevyCsv(csvOf([].concat(day('15 Dec 2026', 'Shrug', 30, 17), day('15 Oct 2026', 'Shrug', 30, 14)))).workouts;
  assert.deepStrictEqual(Gym.trends(shrug, { today: '2026-12-19' }).up.map((r) => [r.by, r.pct]), [['top', 21.4]]);
  // Weighted back to bodyweight: down, again with no percentage.
  const back = Gym.parseHevyCsv(csvOf([].concat(day('15 Dec 2026', 'Dips', null, 12), day('8 Dec 2026', 'Dips', null, 12), day('15 Oct 2026', 'Dips', 10, 5)))).workouts;
  assert.deepStrictEqual(Gym.trends(back, { today: '2026-12-19' }).down.map((r) => r.pct), [null]);
});

test('a run is measured by how far, then how fast; a hold by how long', () => {
  const H = HEADER.map((k) => '"' + k + '"').join(',') + '\n';
  const run = (d, km, sec) => '"Run","' + d + ', 07:00","' + d + ', 07:40","","Running",,"",0,"normal",,,' + km + ',' + sec + ',\n';
  const ws = Gym.parseHevyCsv(H + run('10 Dec 2026', 5, 1500) + run('3 Dec 2026', 3, 1560) + run('1 Dec 2026', 5, 1620)).workouts;
  const r = Gym.exerciseList(ws)[0];
  assert.strictEqual(r.kind, 'distance');
  assert.deepStrictEqual(r.best, { kg: null, reps: null, sec: 1500, km: 5, date: '2026-12-10' }, 'the 5 km, and the faster of the two');
  assert.strictEqual(Gym.kindOf([{ sec: 60 }]), 'time');
  assert.deepStrictEqual(Gym.bestSet([{ type: 'normal', sec: 45 }, { type: 'normal', sec: 70 }]), { type: 'normal', sec: 70 });
});

test('a workout counts each exercise once, however many blocks it was done in', () => {
  const ws = Gym.parseHevyCsv(csvOf(rowsOf('Shoulder', '26 Apr 2026, 10:00', '26 Apr 2026, 11:00', [
    ['Upright Row (Cable)', [['normal', 20, 12]]], ['Lateral Raise (Dumbbell)', [['normal', 8, 15]]],
    ['Upright Row (Cable)', [['normal', 25, 10]]], ['Lateral Raise (Dumbbell)', [['normal', 10, 12]]], ['Face Pull', [['normal', 15, 15]]],
  ]))).workouts;
  assert.strictEqual(ws[0].exercises.length, 5, 'five blocks');
  const last = Gym.summary(ws, { today: '2026-04-26' }).last;
  assert.deepStrictEqual([last.exercises, last.names.length, last.sets], [3, 3, 5]);
});

// ---------------------------------------------------------- per week

// Just enough of a workout for the counting: an id, a start, no sets.
const at = (start, extra) => Object.assign({ id: 'w_' + start.replace(/\D/g, '').slice(0, 12), title: 'x', start, end: null, exercises: [] }, extra || {});

test('per week, year by year: the first year from the first workout, this one to today', () => {
  const ws = [at('2024-11-26T18:00'), at('2024-12-30T07:00'), at('2025-03-01T10:00'), at('2025-12-31T23:30'), at('2026-01-05T18:00')];
  const ys = Gym.yearly(ws, '2026-01-14');
  assert.deepStrictEqual(ys.map((y) => [y.year, y.workouts, y.days, y.perWeek, y.current, y.partial, y.from, y.to]), [
    [2026, 1, 14, 0.5, true, false, '2026-01-01', '2026-01-14'],
    [2025, 2, 365, 0, false, false, '2025-01-01', '2025-12-31'],
    [2024, 2, 36, 0.4, false, true, '2024-11-26', '2024-12-31'],
  ], 'a late-night workout counts on the day it started');
  assert.strictEqual(ys[0].weeks, 2);
  assert.strictEqual(ys[2].weeks, 36 / 7, 'weeks are not rounded');
  const all = Gym.overallPerWeek(ws, '2026-01-14');
  assert.deepStrictEqual([all.workouts, all.days, all.perWeek, all.from, all.to], [5, 36 + 365 + 14, 0.1, '2024-11-26', '2026-01-14']);
  assert.strictEqual(Gym.yearly(ws, '2026-12-31')[0].days, 365, 'on Dec 31 the year is whole');
  assert.deepStrictEqual(Gym.yearly(ws.slice(0, 4), '2026-01-01').map((y) => [y.year, y.workouts, y.days, y.perWeek])[0],
    [2026, 0, 1, 0], 'on Jan 1 a new year is one day old, with nothing in it yet');
  assert.strictEqual(Gym.yearly(ws, '2026-01-01')[0].days, 5, 'a workout dated after today (a clock set wrong) stretches the year to it');
});

test('per week: a year with no workouts counts as none, and nothing at all is no years', () => {
  const ys = Gym.yearly([at('2023-06-01T09:00'), at('2025-02-01T09:00')], '2025-06-30');
  assert.deepStrictEqual(ys.map((y) => [y.year, y.workouts, y.days]), [[2025, 1, 181], [2024, 0, 366], [2023, 1, 214]]);
  assert.deepStrictEqual(ys.map((y) => y.perWeek), [0, 0, 0]);
  const fresh = Gym.yearly([at('2026-12-10T09:00'), at('2026-12-12T09:00'), at('2026-12-14T09:00')], '2026-12-16');
  assert.deepStrictEqual(fresh.map((y) => [y.year, y.days, y.perWeek, y.current, y.partial]), [[2026, 7, 3, true, true]],
    'a first year still under way is both');
  assert.deepStrictEqual(Gym.yearly([], '2026-12-19'), []);
  assert.deepStrictEqual(Gym.yearly(null), []);
  assert.strictEqual(Gym.overallPerWeek([], '2026-12-19'), null);
  const s = Gym.summary([], { today: '2026-12-19' });
  assert.deepStrictEqual([s.years, s.overall, s.manual], [[], null, 0]);
});

// ---------------------------------------------------------- by hand

const BY_HAND = {
  title: '  chest tri  ', start: '2026-12-18T19:15', durationMin: 65, description: 'quick one',
  exercises: [
    { title: 'Incline Bench Press (Dumbbell)', sets: [{ type: 'warm-up', kg: '22.5', reps: 15 }, { kg: 30, reps: 10, rpe: 8 }] },
    { title: ' Plank ', notes: 'felt it', sets: [{ sec: 60 }, { type: 'failure', sec: 75 }] },
  ],
};

test('a workout typed in is kept in the same shape as an imported one', () => {
  const w = Gym.manualWorkout(BY_HAND);
  assert.deepStrictEqual(w, {
    source: 'manual', title: 'chest tri', start: '2026-12-18T19:15', end: '2026-12-18T20:20', description: 'quick one',
    exercises: [
      { title: 'Incline Bench Press (Dumbbell)', notes: '', superset: null, sets: [
        { i: 0, type: 'warmup', kg: 22.5, reps: 15, km: null, sec: null, rpe: null },
        { i: 1, type: 'normal', kg: 30, reps: 10, km: null, sec: null, rpe: 8 }] },
      { title: 'Plank', notes: 'felt it', superset: null, sets: [
        { i: 0, type: 'normal', kg: null, reps: null, km: null, sec: 60, rpe: null },
        { i: 1, type: 'failure', kg: null, reps: null, km: null, sec: 75, rpe: null }] },
    ],
  });
  assert.ok(!('id' in w), 'the id is the server’s to give');
  const one = { start: '2026-12-18T23:30', exercises: [{ title: 'Push Up', sets: [{ reps: 20 }] }] };
  const d = Gym.manualWorkout(one);
  assert.deepStrictEqual([d.title, d.end, d.description], ['Workout', '2026-12-19T00:30', ''], 'an hour by default, past midnight too');
  assert.strictEqual(Gym.manualWorkout(Object.assign({}, one, { end: '2026-12-19T00:05', durationMin: 90 })).end, '2026-12-19T00:05', 'an end wins over a duration');
  assert.strictEqual(Gym.manualWorkout(Object.assign({}, one, { durationMin: 0 })).end, one.start);
  assert.strictEqual(Gym.manualWorkout(Object.assign({}, one, { start: '2026-12-18 07:05:59' })).start, '2026-12-18T07:05');
  // Sent back whole (an Undo), the extra fields are ignored and nothing changes.
  const back = Object.assign({ id: 'm_0123456789ab' }, w);
  assert.deepStrictEqual(Gym.manualWorkout(back), w);
  assert.match(Gym.newManualId(), Gym.MANUAL_ID);
  assert.notStrictEqual(Gym.newManualId(), Gym.newManualId());
});

test('a workout typed in is refused, in plain words, when it does not add up', () => {
  const base = { start: '2026-12-18T19:15', exercises: [{ title: 'Squat (Barbell)', sets: [{ kg: 100, reps: 5 }] }] };
  const ex = (sets) => Object.assign({}, base, { exercises: [{ title: 'Squat (Barbell)', sets }] });
  const cases = [
    [null, /JSON object/],
    [[], /JSON object/],
    [{ exercises: base.exercises }, /When did it start\?/],
    [Object.assign({}, base, { start: '2026-02-30T10:00' }), /is not a real date and time/],
    [Object.assign({}, base, { start: '18 Dec 2026' }), /is not a real date and time/],
    [Object.assign({}, base, { end: '2026-12-18T19:00' }), /ends before it starts/],
    [Object.assign({}, base, { end: '2026-12-19T19:16' }), /more than 24 hours/],
    [Object.assign({}, base, { end: 'later' }), /The end, "later", is not a real date/],
    [Object.assign({}, base, { durationMin: 2000 }), /duration has to be a number of minutes/],
    [Object.assign({}, base, { durationMin: 'an hour' }), /duration/],
    [Object.assign({}, base, { title: 'x'.repeat(121) }), /title is too long \(120 characters at most\)/],
    [Object.assign({}, base, { title: 5 }), /title must be text/],
    [Object.assign({}, base, { exercises: [] }), /Add at least one exercise/],
    [Object.assign({}, base, { exercises: 'squats' }), /Add at least one exercise/],
    [Object.assign({}, base, { exercises: Array.from({ length: 41 }, () => base.exercises[0]) }), /more than 40 exercises/],
    [Object.assign({}, base, { exercises: [{ title: '  ', sets: [{ reps: 5 }] }] }), /Exercise 1 has no name/],
    [Object.assign({}, base, { exercises: [{ title: 'y'.repeat(121), sets: [{ reps: 5 }] }] }), /too long/],
    [ex([]), /Squat \(Barbell\) has no sets/],
    [ex(Array.from({ length: 51 }, () => ({ reps: 5 }))), /more than 50 sets/],
    [ex([{ kg: 100, reps: 5 }, {}]), /Squat \(Barbell\), set 2 has no weight, reps, time or distance/],
    [ex([{ kg: -1, reps: 5 }]), /set 1: the weight has to be from 0 to 1000 kg/],
    [ex([{ kg: 1000.5, reps: 5 }]), /weight has to be from 0 to 1000 kg/],
    [ex([{ kg: 100, reps: 'five' }]), /the reps has to be a number/],
    [ex([{ kg: 100, reps: 1001 }]), /reps has to be from 0 to 1000/],
    [ex([{ sec: 86401 }]), /time has to be from 0 to 86400 seconds/],
    [ex([{ km: 1001 }]), /distance has to be from 0 to 1000 km/],
    [ex([{ kg: 100, reps: 5, rpe: 11 }]), /RPE has to be from 1 to 10/],
    [ex([{ kg: 100, reps: 5, rpe: 0 }]), /RPE has to be from 1 to 10/],
    [ex([{ kg: Infinity, reps: 5 }]), /weight has to be a number/],
    [ex([{ kg: true, reps: 5 }]), /weight has to be a number/],
    [ex([{ kg: 100, reps: 5, type: 'superset' }]), /type has to be normal, warmup, failure or dropset/],
    [ex(['100x5']), /set 1 is not a set/],
    // Only plain digits in text: what Number() would also read is refused.
    [ex([{ kg: '0x10', reps: 5 }]), /set 1: the weight has to be a number/],
    [ex([{ kg: '1e2', reps: 5 }]), /set 1: the weight has to be a number/],
    [ex([{ kg: 100, reps: '0b11' }]), /set 1: the reps has to be a number/],
    [Object.assign({}, base, { durationMin: '0x10' }), /duration has to be a number of minutes/],
    // Nothing done, as it would be kept: 0 × 0, or 0.4 s rounded to 0.
    [ex([{ kg: 0, reps: 0 }]), /set 1 has no weight, reps, time or distance/],
    [ex([{ sec: 0.4 }]), /set 1 has no weight, reps, time or distance/],
    [ex([{ km: 0.0004 }]), /set 1 has no weight, reps, time or distance/],
  ];
  cases.forEach(([body, re]) => assert.throws(() => Gym.manualWorkout(body), re, JSON.stringify(body).slice(0, 80)));
  const ok = Gym.manualWorkout(ex([{ kg: 0, reps: 8, rpe: 10 }, { kg: 140, reps: 0 }, { km: 0.4 }, { sec: 0.5 },
    { type: 'drop', kg: 1000, reps: 1000 }, { kg: ' 27,5 ', reps: '10' }, { kg: '.5', reps: 3 }]));
  assert.deepStrictEqual(ok.exercises[0].sets.map((s) => [s.kg, s.reps, s.km, s.sec]),
    [[0, 8, null, null], [140, 0, null, null], [null, null, 0.4, null], [null, null, null, 1], [1000, 1000, null, null], [27.5, 10, null, null], [0.5, 3, null, null]]);
});

test('a workout typed in cannot start after tomorrow; a slipped year is pointed out', () => {
  const at = (start) => ({ start, exercises: [{ title: 'Squat (Barbell)', sets: [{ kg: 100, reps: 5 }] }] });
  const today = { today: '2026-12-19' };
  assert.throws(() => Gym.manualWorkout(at('2027-12-18T18:00'), today), /^Error: That’s in the future \(18 Dec 2027\) — did you mean 2026\?$/);
  assert.throws(() => Gym.manualWorkout(at('2026-12-21T00:00'), today), /^Error: That’s in the future \(21 Dec 2026\)\.$/, 'no other year to suggest');
  assert.throws(() => Gym.manualWorkout(at('2028-02-29T09:00'), today), /^Error: That’s in the future \(29 Feb 2028\)\.$/, 'no 29 Feb this year');
  assert.strictEqual(Gym.manualWorkout(at('2026-12-20T23:59'), today).start, '2026-12-20T23:59', 'tomorrow is allowed: a clock or a time zone');
  assert.strictEqual(Gym.manualWorkout(at('2026-12-19T21:00'), today).start, '2026-12-19T21:00');
  assert.strictEqual(Gym.futureStart('2024-01-01T10:00', '2026-12-19'), null);
  assert.match(Gym.futureStart('2099-01-01T10:00'), /^That’s in the future \(1 Jan 2099\)/, 'today is this Mac’s by default');
});

test('a later import that holds a workout typed in takes it over; replace leaves the rest typed in alone', () => {
  const legs = Object.assign({ id: 'm_00000000000a' }, Gym.manualWorkout({
    title: 'legs', start: '2026-12-16T17:00', durationMin: 60,
    exercises: [{ title: 'Leg Press (Machine)', sets: [{ kg: 120, reps: 12 }] }],
  }));
  const other = Object.assign({ id: 'm_00000000000b' }, Gym.manualWorkout({
    title: 'walk', start: '2026-12-17T07:00', exercises: [{ title: 'Walking', sets: [{ km: 3 }] }],
  }));
  const pull = Gym.parseHevyCsv(csvOf(PULL)).workouts;
  const file = Gym.parseHevyCsv(csvOf(rowsOf('Legs', '16 Dec 2026, 17:00', '16 Dec 2026, 18:10', [
    ['Leg Press (Machine)', [['normal', 120, 12], ['normal', 130, 10]]]]))).workouts;
  const m = Gym.mergeWorkouts([legs, other].concat(pull), file.concat(pull));
  assert.deepStrictEqual([m.added, m.updated, m.unchanged, m.removed], [0, 1, 1, 0], 'counted as updated');
  const now = m.workouts.find((w) => w.start === '2026-12-16T17:00');
  assert.deepStrictEqual(now, file[0], 'Hevy’s copy, its id and all, and no longer by hand');
  assert.ok(!Gym.isManual(now));
  assert.ok(Gym.isManual(m.workouts.find((w) => w.id === other.id)), 'the one Hevy does not have stays');
  assert.strictEqual(m.workouts.length, 3);
  // The same end and the same sets, the start moved: the same workout too.
  const moved = Gym.parseHevyCsv(csvOf(rowsOf('Legs', '16 Dec 2026, 16:55', '16 Dec 2026, 18:00', [
    ['Leg Press (Machine)', [['normal', 120, 12]]]]))).workouts;
  const m2 = Gym.mergeWorkouts([legs], moved);
  assert.deepStrictEqual([m2.added, m2.updated, m2.workouts.length, m2.workouts[0].id], [0, 1, 1, moved[0].id]);
  // A whole export drops what Hevy no longer has — never what was typed in.
  const r = Gym.mergeWorkouts([legs, other].concat(pull), file, { replace: true });
  assert.deepStrictEqual([r.updated, r.removed], [1, 1]);
  assert.deepStrictEqual(r.workouts.map((w) => w.id).sort(), [file[0].id, other.id].sort());
});

test('a workout typed in with its time a little out is still taken over; one only alike is named, not dropped', () => {
  const typed = (id, title, start, durationMin, sets) => Object.assign({ id }, Gym.manualWorkout({
    title, start, durationMin, exercises: [{ title: 'Incline Bench Press (Dumbbell)', sets: sets || [{ kg: 30, reps: 10 }] }],
  }));
  // Hevy: push pull 18:34–19:44 on Mon 9 Mar.
  const file = Gym.parseHevyCsv(csvOf(rowsOf('push pull', '9 Mar 2026, 18:34', '9 Mar 2026, 19:44', [
    ['Incline Bench Press (Dumbbell)', [['warmup', 25, 15], ['normal', 30, 10], ['normal', 30, 7]]]]))).workouts;
  const hevy = file[0];

  // Typed in at 18:30 for 70 minutes (a time rounded, a length guessed): the
  // same session, whatever its sets.
  const near = typed('m_00000000001a', 'push pull', '2026-03-09T18:30', 70);
  const m = Gym.mergeWorkouts([near], file);
  assert.deepStrictEqual([m.added, m.updated, m.workouts.length, m.possibleDuplicates], [0, 1, 1, []]);
  assert.deepStrictEqual(m.workouts[0], hevy, 'Hevy’s copy, its id and all');
  // Overlapping is enough, whatever the title: no one does two workouts at once.
  assert.deepStrictEqual(Gym.mergeWorkouts([typed('m_00000000001b', 'push', '2026-03-09T19:30', 60)], file).workouts.map((w) => w.id), [hevy.id]);
  // Two typed in over it (a retry): the one with the same title is the one
  // taken over; the other is left, and named.
  const twice = Gym.mergeWorkouts([typed('m_00000000001c', 'gym', '2026-03-09T18:40', 60), typed('m_00000000001d', 'Push Pull', '2026-03-09T19:00', 30)], file);
  assert.deepStrictEqual(twice.workouts.map((w) => w.id), ['m_00000000001c', hevy.id], 'newest first');
  assert.deepStrictEqual(twice.possibleDuplicates.map((d) => [d.manualId, d.hevyId]), [['m_00000000001c', hevy.id]]);
  // With no end on Hevy's side, a start within 30 minutes.
  const open = file.map((w) => Object.assign({}, w, { end: null }));
  assert.strictEqual(Gym.mergeWorkouts([typed('m_00000000001e', 'x', '2026-03-09T18:04', 20)], open).updated, 1);
  assert.strictEqual(Gym.mergeWorkouts([typed('m_00000000001f', 'x', '2026-03-09T18:03', 20)], open).added, 1);

  // Back to back is two workouts: a run ending as the lifting starts stays.
  const run = Object.assign({ id: 'm_00000000002a' }, Gym.manualWorkout({ title: 'run', start: '2026-03-09T17:30', end: '2026-03-09T18:34',
    exercises: [{ title: 'Running', sets: [{ km: 5, sec: 1800 }] }] }));
  const r = Gym.mergeWorkouts([run], file);
  assert.deepStrictEqual([r.added, r.updated, r.workouts.length, r.possibleDuplicates], [1, 0, 2, []], 'nothing alike about it either');
  // The same title on the same day at another time (a time left to its
  // default, say) is not taken over — it may be a second session — but named,
  // so the page can offer to remove the copy typed in. So is one with the
  // same exercises under another title.
  const early = typed('m_00000000002b', 'Push Pull', '2026-03-09T15:00', 60);
  const same = typed('m_00000000002c', 'Workout', '2026-03-09T08:00', 45);
  const other = typed('m_00000000002d', 'push pull', '2026-03-08T18:34', 70);
  const d = Gym.mergeWorkouts([early, same, other], file);
  assert.deepStrictEqual([d.added, d.updated, d.workouts.length], [1, 0, 4]);
  assert.deepStrictEqual(d.possibleDuplicates, [
    { manualId: early.id, hevyId: hevy.id, date: '2026-03-09', manualTitle: 'Push Pull', manualStart: '2026-03-09T15:00', hevyTitle: 'push pull', hevyStart: '2026-03-09T18:34' },
    { manualId: same.id, hevyId: hevy.id, date: '2026-03-09', manualTitle: 'Workout', manualStart: '2026-03-09T08:00', hevyTitle: 'push pull', hevyStart: '2026-03-09T18:34' },
  ], 'another day is not named');
  // Once Hevy's is in, importing it again does not ask again.
  assert.deepStrictEqual(Gym.mergeWorkouts(d.workouts, file).possibleDuplicates, []);
  // An imported workout is never taken over this way, only one typed in.
  const imported = Gym.parseHevyCsv(csvOf(rowsOf('cardio', '9 Mar 2026, 18:00', '9 Mar 2026, 19:00', [['Running', [['normal', null, null]]]]))).workouts;
  assert.deepStrictEqual(Gym.mergeWorkouts(imported, file).workouts.length, 2);
});

test('summaries count workouts typed in like any other', () => {
  const pull = Gym.parseHevyCsv(csvOf(PULL)).workouts;   // Fri 11 Dec 2026
  const typed = Object.assign({ id: 'm_00000000000c' }, Gym.manualWorkout({
    title: 'arms', start: '2026-12-14T18:00', durationMin: 45,
    exercises: [{ title: 'Lat Pulldown (Cable)', sets: [{ kg: 70, reps: 8 }] }],
  }));
  const ws = pull.concat([typed]);
  const s = Gym.summary(ws, { weeks: 2, today: '2026-12-16' });
  assert.deepStrictEqual(s.weeks.map((w) => [w.start, w.workouts, w.minutes]), [['2026-12-14', 1, 45], ['2026-12-07', 1, 75]]);
  assert.deepStrictEqual([s.total, s.manual, s.last.title, s.last.source, s.streakWeeks], [2, 1, 'arms', 'manual', 2]);
  assert.deepStrictEqual(s.years.map((y) => [y.year, y.workouts]), [[2026, 2]]);
  assert.strictEqual(Gym.summarizeWorkout(pull[0]).source, 'hevy');
  const lp = Gym.exerciseList(ws).find((x) => x.title === 'Lat Pulldown (Cable)');
  assert.deepStrictEqual([lp.workouts, lp.best.kg, lp.best.date], [2, 70, '2026-12-14']);
  assert.strictEqual(Gym.exerciseHistory(ws, 'lat pulldown').history[0].workoutTitle, 'arms');
});

test('saving keeps “never imported” as never imported', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-gym-hand-'));
  try {
    const typed = Object.assign({ id: 'm_00000000000d' }, Gym.manualWorkout({ start: '2026-12-14T18:00', exercises: [{ title: 'Plank', sets: [{ sec: 60 }] }] }));
    Gym.writeGym(dir, { importedAt: null, workouts: [typed] });
    const back = Gym.readGym(dir);
    assert.deepStrictEqual([back.importedAt, back.workouts.length, back.workouts[0].source], [null, 1, 'manual']);
    Gym.writeGym(dir, { importedAt: 123, workouts: [typed] });
    assert.strictEqual(Gym.readGym(dir).importedAt, 123);
    Gym.writeGym(dir, { workouts: [typed] });
    assert.ok(Gym.readGym(dir).importedAt > 123, 'an import says when');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a name said loosely is filed under the exercise it plainly means — and only then', () => {
  const ex = (title, workouts) => ({ title, workouts, last: '2026-12-01' });
  const list = [ex('Incline Bench Press (Dumbbell)', 90), ex('Bench Press (Barbell)', 28), ex('Bench Press (Dumbbell)', 24),
    ex('Lat Pulldown (Cable)', 98), ex('Lat Pulldown (Machine)', 1), ex('Squat (Barbell)', 19), ex('Pendulum Squat (Machine)', 1),
    ex('Pull Up', 37), ex('Triceps Pushdown', 69), ex('Romanian Deadlift (Barbell)', 1), ex('Leg Curl (Lying)', 20), ex('Leg Curl (Seated)', 7)];
  const r = (n) => { const x = Gym.resolveExercise(list, n); return [x.how, x.title]; };
  assert.deepStrictEqual(r('pull up'), ['exact', 'Pull Up']);
  assert.deepStrictEqual(r('  PULL   UP '), ['exact', 'Pull Up']);
  assert.deepStrictEqual(r('pull ups'), ['match', 'Pull Up'], 'the same words, plural or not');
  assert.deepStrictEqual(r('incline db press'), ['match', 'Incline Bench Press (Dumbbell)']);
  assert.deepStrictEqual(r('tricep pushdown'), ['match', 'Triceps Pushdown']);
  assert.deepStrictEqual(r('rdl'), ['match', 'Romanian Deadlift (Barbell)']);
  assert.deepStrictEqual(r('squats'), ['match', 'Squat (Barbell)'], 'the whole name but the kit in brackets');
  assert.deepStrictEqual(r('lat pulldown'), ['match', 'Lat Pulldown (Cable)'], 'one done far more than the other');
  assert.deepStrictEqual(r('hip thrust'), ['new', 'hip thrust']);
  const bench = Gym.resolveExercise(list, 'bench press');
  assert.deepStrictEqual([bench.how, bench.title, bench.given], ['unsure', 'bench press', 'bench press'], 'too close to call: kept as given');
  assert.deepStrictEqual(bench.alternatives, ['Bench Press (Barbell)', 'Bench Press (Dumbbell)']);
  assert.deepStrictEqual(r('leg curl'), ['unsure', 'leg curl']);
  assert.deepStrictEqual(Gym.resolveExercise([], 'Bench Press').how, 'new');

  // One title fits, but it adds a word that makes it another movement, and it
  // was hardly ever done: asked about, not assumed — a deadlift filed under
  // Romanian Deadlift would be in its records.
  const more = list.concat([ex('Seated Dips', 2), ex('Sit Up (Weighted)', 1), ex('Ab Wheel', 1),
    ex('Seated Incline Curl (Dumbbell)', 41), ex('Seated Calf Raise', 21), ex('Iso-Lateral Row (Machine)', 5),
    ex('Lunge (Dumbbell)', 1), ex('T-Bar Row', 2), ex('Lat Pulldown - Close Grip (Cable)', 2)]);
  const m = (n) => { const x = Gym.resolveExercise(more, n); return [x.how, x.how === 'unsure' ? x.alternatives : x.title]; };
  assert.deepStrictEqual(m('deadlift'), ['unsure', ['Romanian Deadlift (Barbell)']]);
  assert.deepStrictEqual(m('deadlifts'), ['unsure', ['Romanian Deadlift (Barbell)']]);
  assert.deepStrictEqual(m('dips'), ['unsure', ['Seated Dips']]);
  assert.deepStrictEqual(m('sit ups'), ['unsure', ['Sit Up (Weighted)']], 'weighted in brackets is a movement, not kit');
  assert.deepStrictEqual(m('abs'), ['unsure', ['Ab Wheel']]);
  // Done often, the same shape of name is what is meant.
  assert.deepStrictEqual(m('incline curl'), ['match', 'Seated Incline Curl (Dumbbell)']);
  assert.deepStrictEqual(m('calf raise'), ['match', 'Seated Calf Raise']);
  assert.deepStrictEqual(m('row machine'), ['match', 'Iso-Lateral Row (Machine)']);
  // Nothing added but the kit, or words written apart: still the one, however rare.
  assert.deepStrictEqual(m('rdl'), ['match', 'Romanian Deadlift (Barbell)']);
  assert.deepStrictEqual(m('lunges'), ['match', 'Lunge (Dumbbell)']);
  assert.deepStrictEqual(m('tbar row'), ['match', 'T-Bar Row']);
  assert.deepStrictEqual(m('close grip lat pull down'), ['match', 'Lat Pulldown - Close Grip (Cable)']);
});

// ------------------------------------------------------------------ HTTP

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-gym-'));
const PORT = 6250 + Math.floor(Math.random() * 30);
const BASE = 'http://127.0.0.1:' + PORT;
let server, mcp, buf = '', seq = 0;
const waiting = new Map();

before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT), TASKNOTES_DATA: DIR }), stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(BASE + '/api/rev'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  for (let i = 0; i < 50 && !fs.existsSync(path.join(DIR, 'port.json')); i++) await new Promise((r) => setTimeout(r, 50));
  mcp = spawn(process.execPath, [path.join(__dirname, '..', 'mcp', 'tasknotes.js')], {
    env: Object.assign({}, process.env, { TASKNOTES_DATA: DIR }), stdio: ['pipe', 'pipe', 'ignore'],
  });
  mcp.stdout.setEncoding('utf8');
  mcp.stdout.on('data', (c) => {
    buf += c;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
      if (waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
    }
  });
  await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'test' } });
});
after(() => { if (mcp) mcp.kill(); if (server) server.kill(); fs.rmSync(DIR, { recursive: true, force: true }); });

function rpc(method, params) {
  const id = ++seq;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
async function call(name, args) {
  const r = await rpc('tools/call', { name, arguments: args || {} });
  return { text: r.result.content[0].text, error: !!r.result.isError };
}
async function api(method, p, body, headers) {
  const r = await fetch(BASE + p, {
    method, headers: headers || { 'Content-Type': 'application/json' },
    body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { code: r.status, body: await r.json() };
}
const importCsv = (csv) => api('POST', '/api/gym/import', { csv, name: 'workout_data.csv' });

test('MCP: the gym tools are offered, and with nothing imported they say how to import', async () => {
  const names = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  for (const n of ['gym_summary', 'list_workouts', 'exercise_progress', 'log_workout']) assert.ok(names.includes(n), n);
  for (const n of ['gym_summary', 'list_workouts']) {
    const r = await call(n);
    assert.ok(!r.error, r.text);
    assert.match(r.text, /No workouts imported yet/);
    assert.match(r.text, /Export Workouts/);
    assert.match(r.text, /Gym page → Import from Hevy/);
  }
  const p = await call('exercise_progress', { exercise: 'bench' });
  assert.ok(!p.error, p.text);
  assert.match(p.text, /No workouts imported yet/);
});

test('HTTP: before any import the gym is empty, not an error', async () => {
  const r = await api('GET', '/api/gym');
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual(r.body, { workouts: [], importedAt: null, total: 0 });
  assert.deepStrictEqual((await api('GET', '/api/gym/exercises')).body, []);
  const s = (await api('GET', '/api/gym/summary')).body;
  assert.strictEqual(s.total, 0);
  assert.strictEqual(s.last, null);
  assert.strictEqual((await api('GET', '/api/gym/exercise?name=bench')).code, 404);
});

test('HTTP: a file that is not a Hevy export is a 400 in plain words, and nothing is written', async () => {
  const r = await importCsv('Date,Description,Amount\n2026-01-02,Groceries,-54.20\n');
  assert.strictEqual(r.code, 400);
  assert.strictEqual(r.body.error, "This doesn't look like a Hevy export (no exercise_title / start_time columns)");
  assert.strictEqual((await api('POST', '/api/gym/import', 'not json')).code, 400);
  assert.strictEqual((await api('POST', '/api/gym/import', { name: 'x.csv' })).code, 400);
  const none = await importCsv(HEADER.map((k) => '"' + k + '"').join(',') + '\n');
  assert.strictEqual(none.code, 400);
  assert.match(none.body.error, /no workouts/);
  assert.ok(!fs.existsSync(path.join(DIR, 'gym.json')));
});

test('HTTP: import, then re-import, then an edited and partial export', async () => {
  const rev0 = (await api('GET', '/api/rev')).body.stores.gym;
  const a = await importCsv(SAMPLE);
  assert.strictEqual(a.code, 200);
  assert.deepStrictEqual(
    { added: a.body.added, updated: a.body.updated, unchanged: a.body.unchanged, total: a.body.total, skipped: a.body.skipped, from: a.body.from, to: a.body.to },
    { added: 2, updated: 0, unchanged: 0, total: 2, skipped: 0, from: '2026-12-11', to: '2026-12-14' });
  assert.ok(a.body.importedAt > 0);
  const rev1 = (await api('GET', '/api/rev')).body.stores.gym;
  assert.ok(rev1 > 0 && rev1 !== rev0, 'the app sees the change');
  assert.strictEqual(a.body.rev, rev1, 'and the importer can rebase on it');

  const g = (await api('GET', '/api/gym')).body;
  assert.strictEqual(g.total, 2);
  assert.strictEqual(g.workouts[0].title, 'Push 💪', 'emoji survive the trip');
  assert.strictEqual(g.importedAt, a.body.importedAt);

  const text = fs.readFileSync(path.join(DIR, 'gym.json'), 'utf8');
  const b = await importCsv(SAMPLE);
  assert.deepStrictEqual([b.body.added, b.body.updated, b.body.unchanged, b.body.total], [0, 0, 2, 2]);
  // Nothing changed, so nothing is written: no sync commit, no reload elsewhere.
  assert.strictEqual(b.body.upToDate, true);
  assert.strictEqual(b.body.importedAt, a.body.importedAt);
  assert.strictEqual(fs.readFileSync(path.join(DIR, 'gym.json'), 'utf8'), text);
  assert.strictEqual((await api('GET', '/api/rev')).body.stores.gym, rev1);
  assert.strictEqual(b.body.rev, rev1);

  const legs = rowsOf('Legs', '16 Dec 2026, 17:00', '16 Dec 2026, 18:00', [['Leg Press (Machine)', [['normal', 120, 12]]]]);
  const edited = PULL.map((r) => Object.assign({}, r, r.set_index === 0 && r.exercise_title === 'Pull Up' ? { reps: 9 } : {}));
  const c = await importCsv(csvOf(legs.concat(edited)));
  assert.deepStrictEqual([c.body.added, c.body.updated, c.body.unchanged, c.body.total], [1, 1, 0, 3]);
  const titles = (await api('GET', '/api/gym')).body.workouts.map((w) => w.title);
  assert.deepStrictEqual(titles, ['Legs', 'Push 💪', 'Pull'], 'Push is kept though the file left it out');
});

test('HTTP: the CSV can also be sent as text/csv', async () => {
  const r = await api('POST', '/api/gym/import', csvOf(PUSH), { 'Content-Type': 'text/csv; charset=utf-8' });
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual([r.body.added, r.body.updated, r.body.unchanged, r.body.total], [0, 0, 1, 3]);
});

test('HTTP: exercises, one exercise, the summary and filters', async () => {
  const list = (await api('GET', '/api/gym/exercises')).body;
  assert.deepStrictEqual(list.map((x) => x.title).slice(0, 2), ['Leg Press (Machine)', 'Incline Bench Press (Dumbbell)']);
  const lp = list.find((x) => x.title === 'Lat Pulldown (Cable)');
  assert.deepStrictEqual(lp.best, { kg: 60, reps: 10, sec: null, km: null, date: '2026-12-11' });
  assert.strictEqual(lp.kind, 'weight');
  assert.strictEqual(list.find((x) => x.title === 'Pull Up').kind, 'reps');

  const one = await api('GET', '/api/gym/exercise?name=' + encodeURIComponent('lat pulldown'));
  assert.strictEqual(one.code, 200);
  assert.strictEqual(one.body.title, 'Lat Pulldown (Cable)');
  assert.strictEqual(one.body.history.length, 1);
  assert.strictEqual(one.body.history[0].workoutTitle, 'Pull');
  assert.strictEqual(one.body.history[0].e1rm, 80);
  assert.strictEqual((await api('GET', '/api/gym/exercise?name=zumba')).code, 404);
  assert.strictEqual((await api('GET', '/api/gym/exercise')).code, 400);

  const s = (await api('GET', '/api/gym/summary?weeks=2&today=2026-12-17')).body;
  assert.deepStrictEqual(s.weeks.map((w) => [w.start, w.workouts, w.days]), [
    ['2026-12-14', 2, ['2026-12-14', '2026-12-16']], ['2026-12-07', 1, ['2026-12-11']]]);
  assert.strictEqual(s.last.title, 'Legs');
  assert.strictEqual(s.streakWeeks, 2);
  assert.ok(s.importedAt > 0);
  assert.strictEqual((await api('GET', '/api/gym/summary?today=17-12-2026')).code, 400);

  const f = (await api('GET', '/api/gym?exercise=raise&limit=5')).body;
  assert.deepStrictEqual([f.total, f.matched, f.workouts.length], [3, 1, 1]);
  assert.deepStrictEqual(f.exercises, ['Lateral Raise (Dumbbell)']);
  const d = (await api('GET', '/api/gym?from=2026-12-12&to=2026-12-15')).body;
  assert.deepStrictEqual(d.workouts.map((w) => w.title), ['Push 💪']);
  assert.strictEqual((await api('GET', '/api/gym?from=yesterday')).code, 400);
  assert.strictEqual((await api('GET', '/api/gym/nope')).code, 404);
  assert.strictEqual((await api('DELETE', '/api/gym')).code, 404, 'only one workout at a time, by id');
});

test('HTTP: answers are plain ASCII on the wire, so no reader can split an emoji', async () => {
  const raw = await new Promise((resolve, reject) => {
    http.get(BASE + '/api/gym', (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
  assert.ok(raw.every((b) => b < 0x80));
  assert.strictEqual(JSON.parse(raw.toString()).workouts[1].title, 'Push 💪');
});

test('HTTP: a 6,000-row export imports in well under a second, emoji and all, and again unchanged', async () => {
  const rows = [];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const EX = ['Squat (Barbell)', 'Romanian Deadlift (Barbell)', 'Leg Extension (Machine)', 'Seated Calf Raise'];
  for (let k = 0; k < 300; k++) {
    const d = new Date(Date.UTC(2023, 0, 2 + k * 2));
    const when = (hh) => d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ', ' + hh;
    rows.push(...rowsOf('Leg day 🏋️‍♀️ #' + k, when('06:00'), when('07:10'),
      EX.map((e, j) => [e, [['warmup', 40, 10], ['normal', 60 + j, 8], ['normal', 60 + j, 8], ['failure', 60 + j, 6], ['dropset', 40, 10]], j === 0 ? 'knees “out”, 🔥' : ''])));
  }
  assert.strictEqual(rows.length, 6000);
  const csv = csvOf(rows);
  const t0 = Date.now();
  const r = await importCsv(csv);
  const ms = Date.now() - t0;
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.rows, 6000);
  assert.strictEqual(r.body.added, 300);
  assert.ok(ms < 1000, 'took ' + ms + ' ms');
  const again = await importCsv(csv);
  assert.deepStrictEqual([again.body.added, again.body.updated, again.body.unchanged], [0, 0, 300],
    'every title arrived intact, so every id matched');
  const g = (await api('GET', '/api/gym?from=2023-01-02&to=2023-01-02')).body;
  assert.strictEqual(g.workouts[0].title, 'Leg day 🏋️‍♀️ #0');
  assert.strictEqual(g.workouts[0].exercises[0].notes, 'knees “out”, 🔥');
  assert.strictEqual(g.total, 303);
});

test('MCP: gym_summary, list_workouts and exercise_progress read well', async () => {
  const s = await call('gym_summary', { weeks: 2 });
  assert.ok(!s.error, s.text);
  assert.match(s.text, /^303 workouts from Hevy, 2 Jan 2023 – 16 Dec 2026/);
  assert.match(s.text, /Last workout: Legs — Wed 16 Dec 2026, 17:00 · 1 h · 1 exercise, 1 set \(/);
  assert.match(s.text, /Weeks \(Mon–Sun\):\n- This week: /);
  assert.match(s.text, /Streak: \d+ weeks? in a row/);

  const l = await call('list_workouts', { from: '2026-12-01', limit: 2 });
  assert.ok(!l.error, l.text);
  assert.match(l.text, /^Showing 2 of 3 workouts since 2026-12-01, newest first\./);
  assert.match(l.text, /\nPush 💪 — Mon 14 Dec 2026, 07:10 · 55 min {2}\[w_[0-9a-f]{12}\]\n/);
  assert.match(l.text, /\n {2}Incline Bench Press \(Dumbbell\): 22\.5×15 \(warm-up\), 25×10, 25×9\n/);
  assert.match(l.text, /\n {2}Lateral Raise \(Dumbbell\): 8×15, 8×12 \(failure\), 6×10 \(drop\) — note: slow, "controlled"/);
  assert.match(l.text, /1 older not shown/);

  const pu = await call('list_workouts', { exercise: 'pull up' });
  assert.match(pu.text, /^Showing 1 of 1 workout with Pull Up, newest first\./);
  assert.match(pu.text, /\n {2}“felt strong, \/ slept well”\n {2}Pull Up: bw×9, bw×6\n {2}\(\+1 other exercise\)/);
  assert.match((await call('list_workouts', { exercise: 'zumba' })).text, /No exercise matches “zumba”/);
  assert.ok((await call('list_workouts', { from: 'last week' })).error);

  const p = await call('exercise_progress', { exercise: 'squat', limit: 2 });
  assert.ok(!p.error, p.text);
  assert.match(p.text, /^Squat \(Barbell\) — 300 sessions, 2 Jan 2023 → /);
  assert.match(p.text, /\(closest match for “squat”\)/);
  assert.match(p.text, /First → latest best set: 60×8 \(2 Jan 2023\) → 60×8 \(.+\), same weight · est\. 1RM 76 → 76 kg/);
  assert.match(p.text, /Best set: 60×8 on 2 Jan 2023 · best est\. 1RM 76 kg on 2 Jan 2023/);
  assert.match(p.text, /Recent sessions, newest first:\n- \w{3} \d+ \w{3} \d{4} \(Leg day 🏋️‍♀️ #299\): 40×10 \(warm-up\), 60×8, 60×8, 60×6 \(failure\), 40×10 \(drop\) · best 60×8 · est\. 1RM 76 kg · volume 1,720 kg/);
  assert.match(p.text, /… 298 earlier sessions/);

  const bw = await call('exercise_progress', { exercise: 'Pull Up' });
  assert.match(bw.text, /^Pull Up — 1 session, 11 Dec 2026 → 11 Dec 2026/);
  assert.match(bw.text, /Best set: bw×9 on 11 Dec 2026/);
  assert.doesNotMatch(bw.text, /closest match/);

  const none = await call('exercise_progress', { exercise: 'zumba' });
  assert.match(none.text, /^Nothing matches “zumba”\. Done most recently: Leg Press \(Machine\), /);
});

test('HTTP: a corrupt gym.json reads as empty, and the next import sets it aside', async () => {
  fs.writeFileSync(path.join(DIR, 'gym.json'), '<<<<<<< HEAD\n{');
  const g = (await api('GET', '/api/gym')).body;
  assert.deepStrictEqual([g.total, g.corrupt], [0, true]);
  const ex = await api('GET', '/api/gym/exercise?name=bench');
  assert.deepStrictEqual([ex.code, /could not be read/.test(ex.body.error)], [404, true]);
  assert.strictEqual((await api('DELETE', '/api/gym/workout?id=w_000000000000')).code, 409);
  // Claude is told the saved workouts could not be read — not that none were ever imported.
  for (const [n, a] of [['gym_summary', {}], ['list_workouts', {}], ['exercise_progress', { exercise: 'bench' }]]) {
    const r = await call(n, a);
    assert.ok(!r.error, r.text);
    assert.match(r.text, /^The saved workouts could not be read/, n);
    assert.match(r.text, /Gym page → Import from Hevy/, n);
    assert.doesNotMatch(r.text, /No workouts imported yet/, n);
  }
  assert.strictEqual(fs.readFileSync(path.join(DIR, 'gym.json'), 'utf8'), '<<<<<<< HEAD\n{', 'a read never overwrites it');
  const r = await importCsv(SAMPLE);
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual([r.body.added, r.body.total], [2, 2]);
  assert.ok(fs.readdirSync(DIR).some((f) => /^gym\.json\.bad-\d+$/.test(f)));
  assert.strictEqual((await api('GET', '/api/gym')).body.corrupt, undefined);
});

test('HTTP: a rename is an update; replace drops what the export lacks; one workout can be removed', async () => {
  const before = (await api('GET', '/api/gym')).body.workouts;   // Push and Pull, from the test above
  assert.deepStrictEqual(before.map((w) => w.title), ['Push 💪', 'Pull']);
  const r = await importCsv(csvOf(PUSH.concat(PULL.map((x) => Object.assign({}, x, { title: 'Back + biceps' })))));
  assert.deepStrictEqual([r.body.added, r.body.updated, r.body.unchanged, r.body.removed, r.body.total], [0, 1, 1, 0, 2]);
  const after = (await api('GET', '/api/gym')).body.workouts;
  assert.deepStrictEqual(after.map((w) => [w.id, w.title]), [[before[0].id, 'Push 💪'], [before[1].id, 'Back + biceps']]);
  const s = (await api('GET', '/api/gym/summary?weeks=1&today=2026-12-11')).body;
  assert.strictEqual(s.weeks[0].workouts, 1, 'counted once');

  const rp = await api('POST', '/api/gym/import', { csv: csvOf(PUSH), name: 'workout_data.csv', replace: true });
  assert.deepStrictEqual([rp.body.added, rp.body.unchanged, rp.body.removed, rp.body.total], [0, 1, 1, 1]);
  assert.deepStrictEqual((await api('GET', '/api/gym')).body.workouts.map((w) => w.title), ['Push 💪']);
  const back = await api('POST', '/api/gym/import?replace=1', csvOf(PUSH.concat(PULL)), { 'Content-Type': 'text/csv' });
  assert.deepStrictEqual([back.body.added, back.body.removed, back.body.total], [1, 0, 2]);

  const rev = (await api('GET', '/api/rev')).body.stores.gym;
  const del = await api('DELETE', '/api/gym/workout?id=' + before[0].id);
  assert.strictEqual(del.code, 200);
  assert.deepStrictEqual([del.body.removed.title, del.body.total], ['Push 💪', 1]);
  assert.notStrictEqual(del.body.rev, rev);
  assert.deepStrictEqual((await api('GET', '/api/gym')).body.workouts.map((w) => w.title), ['Pull']);
  assert.strictEqual((await api('DELETE', '/api/gym/workout?id=' + before[0].id)).code, 404);
  assert.strictEqual((await api('DELETE', '/api/gym/workout')).code, 400);
});

test('HTTP: a file over 20 MB is refused', async () => {
  const big = 'x'.repeat(20 * 1024 * 1024 + 10);
  const code = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/gym/import', method: 'POST', headers: { 'Content-Type': 'text/csv' } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(big);
  });
  assert.strictEqual(code, 413);
});

// --------------------------------------------------- by hand, over HTTP

const postW = (body) => api('POST', '/api/gym/workout', body);
const ARMS = {
  title: 'arms', start: '2026-12-15T18:00', durationMin: 45, description: 'pump',
  exercises: [{ title: 'Lat Pulldown (Cable)', sets: [{ kg: 70, reps: 8 }, { kg: 70, reps: 7, type: 'failure' }] }],
};
const NOT_MANUAL = 'Imported from Hevy — change it in Hevy and import again.';

test('HTTP: a workout typed in gets an id of its own; a bad one is a 400 and nothing is written', async () => {
  const f = path.join(DIR, 'gym.json');
  const before = fs.readFileSync(f, 'utf8');   // just Pull, from the tests above
  for (const [body, re] of [
    [{}, /When did it start\?/],
    [Object.assign({}, ARMS, { exercises: [] }), /Add at least one exercise/],
    [Object.assign({}, ARMS, { start: '2026-12-15T25:00' }), /is not a real date and time/],
    [Object.assign({}, ARMS, { end: '2026-12-15T17:00' }), /ends before it starts/],
    [Object.assign({}, ARMS, { exercises: [{ title: 'Lat Pulldown (Cable)', sets: [{ kg: 70, reps: 8 }, { type: 'normal' }] }] }),
      /Lat Pulldown \(Cable\), set 2 has no weight, reps, time or distance/],
  ]) {
    const r = await postW(body);
    assert.strictEqual(r.code, 400, JSON.stringify(body));
    assert.match(r.body.error, re);
  }
  assert.strictEqual((await api('POST', '/api/gym/workout', 'not json')).code, 400);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), before, 'nothing written');

  const rev0 = (await api('GET', '/api/rev')).body.stores.gym;
  const importedAt = (await api('GET', '/api/gym')).body.importedAt;
  const r = await postW(ARMS);
  assert.strictEqual(r.code, 201);
  const w = r.body.workout;
  assert.match(w.id, /^m_[0-9a-f]{12}$/);
  assert.deepStrictEqual([w.source, w.title, w.start, w.end, w.description], ['manual', 'arms', '2026-12-15T18:00', '2026-12-15T18:45', 'pump']);
  assert.notStrictEqual(r.body.rev, rev0);
  assert.strictEqual(r.body.rev, (await api('GET', '/api/rev')).body.stores.gym, 'the rev the app will see next');
  const g = (await api('GET', '/api/gym')).body;
  assert.deepStrictEqual(g.workouts.map((x) => [x.title, x.source]), [['arms', 'manual'], ['Pull', 'hevy']], 'newest first, each saying where it came from');
  assert.strictEqual(g.importedAt, importedAt, 'typing one in is not an import');
  const d = await postW({ start: '2026-12-16T07:00', exercises: [{ title: 'Plank', sets: [{ sec: 60 }] }] });
  assert.deepStrictEqual([d.code, d.body.workout.title, d.body.workout.end], [201, 'Workout', '2026-12-16T08:00']);
  assert.notStrictEqual(d.body.workout.id, w.id);
});

test('HTTP: only a workout typed in is changed or removed by id, and Undo brings back the same one', async () => {
  const all = (await api('GET', '/api/gym')).body.workouts;
  const arms = all.find((x) => x.title === 'arms'), pull = all.find((x) => x.title === 'Pull');
  const put = await api('PUT', '/api/gym/workout/' + arms.id, Object.assign({}, ARMS, { title: 'arms + abs', durationMin: 50, id: 'm_ffffffffffff', source: 'hevy' }));
  assert.strictEqual(put.code, 200);
  assert.deepStrictEqual([put.body.workout.id, put.body.workout.source, put.body.workout.title, put.body.workout.end],
    [arms.id, 'manual', 'arms + abs', '2026-12-15T18:50'], 'its id and source are kept');
  assert.ok(put.body.rev > 0);
  const bad = await api('PUT', '/api/gym/workout/' + arms.id, { start: 'soon', exercises: ARMS.exercises });
  assert.strictEqual(bad.code, 400);
  assert.match(bad.body.error, /is not a real date and time/);
  for (const M of ['PUT', 'DELETE']) {
    const no = await api(M, '/api/gym/workout/' + pull.id, M === 'PUT' ? ARMS : undefined);
    assert.deepStrictEqual([no.code, no.body.error], [403, NOT_MANUAL], M);
    assert.strictEqual((await api(M, '/api/gym/workout/m_000000000000', M === 'PUT' ? ARMS : undefined)).code, 404, M);
  }
  const total = (await api('GET', '/api/gym')).body.total;

  const del = await api('DELETE', '/api/gym/workout/' + arms.id);
  assert.strictEqual(del.code, 200);
  assert.strictEqual(del.body.removed.title, 'arms + abs');
  assert.deepStrictEqual(del.body.removed.exercises[0].sets.map((s) => [s.kg, s.reps, s.type]), [[70, 8, 'normal'], [70, 7, 'failure']], 'the whole workout, for Undo');
  assert.strictEqual(del.body.rev, (await api('GET', '/api/rev')).body.stores.gym);
  assert.strictEqual((await api('GET', '/api/gym')).body.total, total - 1);
  const undo = await postW(del.body.removed);
  assert.strictEqual(undo.code, 201);
  assert.deepStrictEqual(undo.body.workout, del.body.removed, 'the same workout, under the same id');
  assert.strictEqual((await api('GET', '/api/gym')).body.total, total);
  assert.strictEqual((await postW(del.body.removed)).code, 409, 'Undo twice is still one workout');
  assert.strictEqual((await postW(Object.assign({}, ARMS, { id: pull.id }))).code, 400, 'never an imported id');
  assert.strictEqual((await postW(Object.assign({}, ARMS, { id: 'm_xyz' }))).code, 400);
  assert.strictEqual((await api('PATCH', '/api/gym/workout/' + arms.id, ARMS)).code, 404);
});

test('HTTP: an import that holds a workout typed in replaces it; summaries count both kinds', async () => {
  const typed = (await postW({ title: 'legs', start: '2026-12-17T17:00', exercises: [{ title: 'Leg Press (Machine)', sets: [{ kg: 120, reps: 12 }] }] })).body.workout;
  const s0 = (await api('GET', '/api/gym/summary?weeks=1&today=2026-12-17')).body;
  assert.deepStrictEqual([s0.weeks[0].workouts, s0.total, s0.manual, s0.last.title, s0.last.source], [3, 4, 3, 'legs', 'manual']);
  assert.deepStrictEqual(s0.years.map((y) => [y.year, y.workouts, y.from, y.to, y.current, y.partial]),
    [[2026, 4, '2026-12-11', '2026-12-17', true, true]]);
  assert.deepStrictEqual([s0.overall.workouts, s0.overall.days, s0.overall.perWeek], [4, 7, 4]);

  const r = await importCsv(csvOf(rowsOf('Legs', '17 Dec 2026, 17:00', '17 Dec 2026, 18:05', [
    ['Leg Press (Machine)', [['normal', 120, 12], ['normal', 130, 10]]]])));
  assert.deepStrictEqual([r.body.added, r.body.updated, r.body.total], [0, 1, 4], 'counted as updated, not added');
  const day = (await api('GET', '/api/gym?from=2026-12-17&to=2026-12-17')).body.workouts;
  assert.deepStrictEqual(day.map((x) => [x.title, x.source, /^w_[0-9a-f]{12}$/.test(x.id), x.end]), [['Legs', 'hevy', true, '2026-12-17T18:05']]);
  assert.strictEqual((await api('DELETE', '/api/gym/workout/' + typed.id)).code, 404, 'the typed-in copy is gone');
  assert.strictEqual((await api('DELETE', '/api/gym/workout/' + day[0].id)).code, 403, 'and Hevy’s is not removed this way');
  const s1 = (await api('GET', '/api/gym/summary?weeks=1&today=2026-12-17')).body;
  assert.deepStrictEqual([s1.weeks[0].workouts, s1.total, s1.manual], [3, 4, 2]);
});

test('HTTP: an import takes over a workout typed in a few minutes out, and names one only alike', async () => {
  const near = (await postW({ title: 'push', start: '2026-12-13T10:00', durationMin: 60,
    exercises: [{ title: 'Bench Press (Barbell)', sets: [{ kg: 60, reps: 8 }] }] })).body.workout;
  const alike = (await postW({ title: 'Pull day', start: '2026-12-12T07:00', durationMin: 45,
    exercises: [{ title: 'Pull Up', sets: [{ reps: 8 }] }] })).body.workout;
  const total = (await api('GET', '/api/gym')).body.total;
  const r = await importCsv(csvOf(rowsOf('Push', '13 Dec 2026, 10:07', '13 Dec 2026, 11:02', [['Bench Press (Barbell)', [['normal', 60, 8], ['normal', 62.5, 6]]]])
    .concat(rowsOf('pull day', '12 Dec 2026, 18:00', '12 Dec 2026, 19:00', [['Pull Up', [['normal', null, 8]]]]))));
  assert.deepStrictEqual([r.code, r.body.added, r.body.updated, r.body.total], [200, 1, 1, total + 1]);
  assert.deepStrictEqual(r.body.possibleDuplicates.map((d) => [d.manualId, d.manualTitle, d.hevyTitle, d.hevyStart]),
    [[alike.id, 'Pull day', 'pull day', '2026-12-12T18:00']]);
  const days = (await api('GET', '/api/gym?from=2026-12-12&to=2026-12-13')).body.workouts;
  assert.deepStrictEqual(days.map((x) => [x.title, x.source, x.start]),
    [['Push', 'hevy', '2026-12-13T10:07'], ['pull day', 'hevy', '2026-12-12T18:00'], ['Pull day', 'manual', '2026-12-12T07:00']]);
  assert.strictEqual((await api('DELETE', '/api/gym/workout/' + near.id)).code, 404, 'the one typed in became Hevy’s');
  // Removing the copy typed in, as the page would offer, leaves Hevy's.
  assert.strictEqual((await api('DELETE', '/api/gym/workout/' + alike.id)).code, 200);
  const again = await importCsv(csvOf(rowsOf('pull day', '12 Dec 2026, 18:00', '12 Dec 2026, 19:00', [['Pull Up', [['normal', null, 8]]]])));
  assert.deepStrictEqual([again.body.upToDate, again.body.possibleDuplicates], [true, []]);
});

test('MCP: log_workout files the sets under the exercises already done, and says what it did', async () => {
  const r = await call('log_workout', {
    title: 'back', date: '2026-12-18', time: '6:30 pm', durationMin: 50, notes: 'short one',
    exercises: [
      { name: 'lat pulldown', sets: '50x12 w, 65x10, 70x8 f, 70x6x2' },
      { name: 'pull ups', sets: [{ reps: 8 }, { reps: 6, type: 'failure' }] },
      { name: 'hip thrust', sets: 'bw x 15, 40kg x 10 @8' },
      { name: 'plank', sets: '60s, 1:30' },
    ],
  });
  assert.ok(!r.error, r.text);
  assert.match(r.text, /^Logged back — Fri 18 Dec 2026, 18:30 · 50 min {2}\[m_[0-9a-f]{12}\]\n {2}“short one”\n/);
  // Kilos written out, so a set read otherwise than meant would show.
  assert.match(r.text, /\n {2}Lat Pulldown \(Cable\): 50 kg × 12 \(warm-up\), 65 kg × 10, 70 kg × 8 \(failure\), 70 kg × 6, 70 kg × 6\n/);
  assert.match(r.text, /\n {2}Pull Up: bw × 8, bw × 6 \(failure\)\n/);
  assert.match(r.text, /\n {2}hip thrust: bw × 15, 40 kg × 10 \(RPE 8\)\n/);
  assert.match(r.text, /\n {2}Plank: 1:00, 1:30\n/);
  assert.match(r.text, /\nMatched: “lat pulldown” → Lat Pulldown \(Cable\); “pull ups” → Pull Up\.\n/);
  assert.match(r.text, /\nNew exercise, not done before: hip thrust\.\n/);
  assert.match(r.text, /marked as added by hand\.$/);
  const id = /\[(m_[0-9a-f]{12})\]/.exec(r.text)[1];
  const w = (await api('GET', '/api/gym?from=2026-12-18&to=2026-12-18')).body.workouts.find((x) => x.id === id);
  assert.deepStrictEqual([w.source, w.start, w.end, w.description], ['manual', '2026-12-18T18:30', '2026-12-18T19:20', 'short one']);
  assert.deepStrictEqual(w.exercises[2].sets.map((s) => [s.kg, s.reps, s.rpe]), [[null, 15, null], [40, 10, 8]]);

  const twice = await call('log_workout', { title: 'back again', date: '2026-12-18', time: '18:30', exercises: [{ name: 'plank', sets: '60s' }] });
  assert.ok(twice.error);
  assert.match(twice.text, /already a workout at Fri 18 Dec 2026, 18:30: back \[m_[0-9a-f]{12}\]\. Nothing was logged/);
  const twin = await call('log_workout', { title: 'Back', date: '2026-12-18', time: '07:00', exercises: [{ name: 'Pull Up', sets: 'bw x 5' }] });
  assert.ok(!twin.error, twin.text);
  assert.match(twin.text, /\nNote: back at 18:30 that day is already there \[m_[0-9a-f]{12}\] — if it is the same workout, delete this one on the Gym page\./);

  for (const [args, re] of [
    [{ exercises: [{ name: 'Pull Up', sets: '32,5x6' }] }, /Could not read “32” in the sets for Pull Up/],
    [{ exercises: [{ name: 'Pull Up', sets: '' }] }, /No sets for Pull Up/],
    [{ exercises: [{ name: '', sets: 'bw x 5' }] }, /exercise 1 has no name/],
    [{ exercises: [] }, /exercises is required/],
    [{ time: '25:00', exercises: [{ name: 'Pull Up', sets: 'bw x 5' }] }, /time must be HH:mm/],
    [{ date: '18/12/2026', exercises: [{ name: 'Pull Up', sets: 'bw x 5' }] }, /date must be YYYY-MM-DD/],
    [{ durationMin: 0, exercises: [{ name: 'Pull Up', sets: 'bw x 5' }] }, /durationMin/],
    [{ exercises: [{ name: 'Pull Up', sets: [{ kg: 2000, reps: 5 }] }] }, /Pull Up, set 1: the weight has to be from 0 to 1000 kg/],
    // Pull Up has only ever been done at bodyweight: "3x10" is asked about,
    // never saved as 3 kg.
    [{ exercises: [{ name: 'pull ups', sets: '3x10' }] },
      /^Error: “3x10” reads as 3 kg × 10 reps, but Pull Up has never been done with weight\. For 3 sets of 10 at bodyweight, write "bw x 10 x 3"; if 3 kg really was added, write "3kg x 10"\.$/],
    [{ exercises: [{ name: 'Pull Up', sets: 'bw x 8, 5x8x2' }] }, /“5x8x2” reads as 5 kg × 8 reps/],
    // A bare m is never minutes; under 100 it could be either, so it is asked.
    [{ exercises: [{ name: 'Plank', sets: '2m' }] }, /^Error: Is “2m” for Plank minutes or metres\? Write "2 min" for a time, or "2 metres" for a distance\.$/],
    [{ exercises: [{ name: 'Plank', sets: '20 kg x 2m' }] }, /Could not read “20 kg x 2m”/],
    [{ date: '2099-12-18', time: '18:00', exercises: [{ name: 'Pull Up', sets: 'bw x 5' }] }, /^Error: That’s in the future \(18 Dec 2099\)/],
  ]) {
    const e = await call('log_workout', args);
    assert.ok(e.error, JSON.stringify(args));
    assert.match(e.text, re);
  }

  // Metres, and minutes only as min; "3x10" stays kilos where kilos are usual.
  const cardio = await call('log_workout', { title: 'cardio', date: '2026-12-18', time: '06:00', durationMin: 30, exercises: [
    { name: 'rowing', sets: '500m, 2000 m in 7:30, 400 metres' }, { name: 'plank', sets: '2 min' }, { name: 'lat pulldown', sets: '3x10' }] });
  assert.ok(!cardio.error, cardio.text);
  assert.match(cardio.text, /\n {2}rowing: 0\.5 km, 2 km in 7:30, 0\.4 km\n {2}Plank: 2:00\n {2}Lat Pulldown \(Cable\): 3 kg × 10\n/);
  const cw = (await api('GET', '/api/gym?from=2026-12-18&to=2026-12-18')).body.workouts.find((x) => x.title === 'cardio');
  assert.deepStrictEqual(cw.exercises[0].sets.map((x) => [x.km, x.sec]), [[0.5, null], [2, 450], [0.4, null]]);
  assert.deepStrictEqual(cw.exercises[1].sets.map((x) => x.sec), [120]);
  // A name that only a rarely done, longer title fits is kept as written,
  // and the answer names that title.
  assert.ok(!(await call('log_workout', { date: '2026-12-18', time: '04:00', exercises: [{ name: 'Seated Dips', sets: 'bw x 10' }] })).error);
  const dips = await call('log_workout', { date: '2026-12-18', time: '05:00', exercises: [{ name: 'dips', sets: 'bw x 12' }] });
  assert.ok(!dips.error, dips.text);
  assert.match(dips.text, /\n {2}dips: bw × 12\n“dips” kept as written — it may be Seated Dips\. To file it under that, edit the workout on the Gym page\.\n/);

  const s = await call('gym_summary', {});
  assert.ok(!s.error, s.text);
  assert.match(s.text, /^\d+ workouts \(\d+ added by hand\), 11 Dec 2026 – /);
  assert.match(s.text, /\nPer week: \d{4} \d+\.\d \(so far[^)]*\)/);
});

test('HTTP: with gym.json unreadable, nothing typed in is saved over it', async () => {
  const f = path.join(DIR, 'gym.json');
  const keep = fs.readFileSync(f, 'utf8');
  const some = (await api('GET', '/api/gym')).body.workouts.find((x) => x.source === 'manual');
  fs.writeFileSync(f, '{ broken');
  try {
    assert.strictEqual((await postW(ARMS)).code, 409);
    assert.strictEqual((await api('PUT', '/api/gym/workout/' + some.id, ARMS)).code, 409);
    assert.strictEqual((await api('DELETE', '/api/gym/workout/' + some.id)).code, 409);
    const e = await call('log_workout', { date: '2026-12-19', time: '10:00', exercises: [{ name: 'Pull Up', sets: 'bw x 5' }] });
    assert.ok(e.error);
    assert.match(e.text, /could not be read/);
    assert.strictEqual(fs.readFileSync(f, 'utf8'), '{ broken');
  } finally {
    fs.writeFileSync(f, keep);
  }
});
