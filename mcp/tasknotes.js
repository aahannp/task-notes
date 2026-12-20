#!/usr/bin/env node
//
// Task Notes MCP server.
//
// Speaks MCP over stdio — newline-delimited JSON-RPC 2.0 — and translates it
// into calls against the app's own local HTTP API. Zero dependencies, like
// the rest of the server.
//
// Everything goes through the running app rather than the data directory.
// Every rule that makes the data coherent — carry-forward lineage, day-local
// dependencies, the activity log, document bodies as real .md files, atomic
// writes — lives in server.js. A second process editing the files directly
// would honour none of it, and would race with the app whenever it is open.
// One writer, one set of rules.
//
// Nothing here deletes. Claude can create and change; removing things stays
// something you do yourself.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const DATA_DIR = process.env.TASKNOTES_DATA || path.join(os.homedir(), 'task-notes', 'data');
const NOT_RUNNING = 'Task Notes is not running. Open the app, then try again.';

// ------------------------------------------------------------------ the log
//
// One line per call, appended here rather than sent to the app, for two
// reasons: Claude Code can run several of these processes at once and a
// whole-file rewrite from two of them would shred the file, and a call that
// failed *because the app was closed* is exactly the thing a health panel
// needs to show — there is nothing running to send it to.
const LOG = path.join(DATA_DIR, 'mcp-log.jsonl');
const SESSION = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const LOG_KEEP = 2000;

function logEvent(rec) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(LOG, JSON.stringify(rec) + '\n');
  } catch {}
}
// Once per process, and only when it has actually grown.
function trimLog() {
  try {
    if (fs.statSync(LOG).size < 300 * 1024) return;
    const lines = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean);
    if (lines.length <= LOG_KEEP) return;
    fs.writeFileSync(LOG, lines.slice(-LOG_KEEP).join('\n') + '\n');
  } catch {}
}
trimLog();

// ---------------------------------------------------------------- transport

// The app writes its port here when it binds; it removes the file on quit, so
// a missing file means "not running". The pid is checked because a hard crash
// leaves the file behind.
function appPort() {
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'port.json'), 'utf8')); } catch { return null; }
  if (!j || !j.port) return null;
  if (j.pid) {
    try { process.kill(j.pid, 0); } catch { return null; }   // stale file
  }
  return j.port;
}

function api(method, p, body) {
  return new Promise((resolve, reject) => {
    const port = appPort();
    if (!port) return reject(new Error(NOT_RUNNING));
    const data = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port, path: p, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        // A running app older than these tools has no PATCH route for the
        // stores or the day. It answers 405 in plain text, so this has to come
        // before the parse — otherwise it reads as a garbled response.
        if (res.statusCode === 405 && method === 'PATCH') {
          return reject(new Error('Task Notes is running an older build that cannot do this. Update the app (the version pill in the header), then try again.'));
        }
        let j = null;
        try { j = d ? JSON.parse(d) : {}; } catch {
          return reject(new Error(res.statusCode >= 400
            ? 'Task Notes answered HTTP ' + res.statusCode
            : 'Unreadable response from Task Notes'));
        }
        if (res.statusCode >= 400) return reject(new Error(j.error || ('HTTP ' + res.statusCode)));
        resolve(j);
      });
    });
    req.on('error', (e) => reject(new Error(e.code === 'ECONNREFUSED' ? NOT_RUNNING : e.message)));
    if (data) req.write(data);
    req.end();
  });
}

// ------------------------------------------------------------------ helpers

const iso = (d) => d.getFullYear() + '-'
  + String(d.getMonth() + 1).padStart(2, '0') + '-'
  + String(d.getDate()).padStart(2, '0');
const today = () => iso(new Date());

function theDate(a) {
  const d = (a && a.date) || today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('date must be YYYY-MM-DD, got ' + JSON.stringify(d));
  // 2026-02-30 has the right shape but is no day at all.
  const [y, m, n] = d.split('-').map(Number);
  const t = new Date(y, m - 1, n);
  if (t.getMonth() !== m - 1 || t.getDate() !== n) throw new Error(d + ' is not a real day');
  return d;
}
function need(a, k) {
  const v = a && a[k];
  if (v == null || String(v).trim() === '') throw new Error(k + ' is required');
  return typeof v === 'string' ? v.trim() : v;
}
const STATUSES = ['todo', 'progress', 'blocked', 'done'];
const PRIORITIES = ['high', 'normal', 'low'];
const IDEA_STATUS = ['captured', 'exploring', 'promising', 'converted', 'archived'];
const LEARN_STATUS = ['bag', 'learning', 'learned', 'paused', 'archived'];
const PROJECT_STATUS = ['planned', 'active', 'paused', 'done'];

function oneOf(field, allowed, v) {
  if (v == null) return undefined;
  if (!allowed.includes(v)) throw new Error(field + ' must be one of ' + allowed.join(', '));
  return v;
}
const thePriority = (v) => oneOf('priority', PRIORITIES, v);
const theStatus = (v) => oneOf('status', STATUSES, v);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v));
function theDay(v, field) {
  if (v == null || v === '') return null;
  if (!isDate(v)) throw new Error(field + ' must be YYYY-MM-DD, got ' + JSON.stringify(v));
  return v;
}

// The long-lived stores, through the app rather than the files.
const store = async (name) => (await api('GET', '/api/store?name=' + name)).value;
const addStore = (name, item) => api('POST', '/api/store?name=' + name, item);
const patchStore = (name, id, patch) =>
  api('PATCH', '/api/store?name=' + name + (id ? '&id=' + encodeURIComponent(id) : ''), patch);
async function findIn(name, id, label) {
  const found = (await store(name)).find((x) => x && x.id === id);
  if (!found) throw new Error('no ' + (label || name) + ' with id ' + id);
  return found;
}

// Only the keys the caller actually set. Everything left out keeps its value,
// which is what makes these tools safe to call with one field at a time.
function pick(a, keys) {
  const out = {};
  keys.forEach((k) => { if (a[k] !== undefined) out[k] = a[k]; });
  return out;
}
function some(patch) {
  if (!Object.keys(patch).length) throw new Error('nothing to change');
  return patch;
}

const mins = (s) => (s >= 3600 ? Math.floor(s / 3600) + 'h ' + Math.round((s % 3600) / 60) + 'm'
  : Math.round(s / 60) + 'm');
const ago = (ts) => {
  if (!ts) return '';
  const d = Math.round((Date.now() - ts) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + 'd ago';
};
const line = (t) => '- [' + t.status + (t.priority && t.priority !== 'normal' ? ' · ' + t.priority : '') + '] ' + t.text
  + (t.note ? '  — ' + t.note : '')
  + (t.estimateMin ? '  (' + t.estimateMin + 'm)' : '')
  + ((t.dependsOn || []).length ? '  ⛔ waits on ' + t.dependsOn.length : '')
  + ((t.people || []).length ? '  👥 ' + t.people.join(', ') : '')
  + (t.pickupDate ? '  ⏳ ' + t.pickupDate : '');

// The app's weeks start on Monday, so a review is keyed by that Monday.
function mondayOf(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return iso(x);
}

// --------------------------------------------------------------- nutrition
//
// The arithmetic is shared with the app (public/nutrition-core.js). The
// server does every sum that is stored; this only uses it to pick the one
// food a sentence means, and to name meals the way the page does.
const Nutrition = require('../public/nutrition-core.js');

// --------------------------------------------------------------- checklist
//
// What is due on which day, skip days, history and streaks come from the file
// the page loads too, so Claude and the app agree on what was missed.
const Checklist = require('../public/checklist-core.js');
const CK_REPEATS = ['daily', 'weekdays', 'weekends', 'custom', 'once'];

// The schedule a call asks for: null for a one-off, else { mode, days }.
function ckRepeat(a) {
  const mode = oneOf('repeat', CK_REPEATS, a.repeat) || 'daily';
  if (mode === 'once') return null;
  const days = (a.days || []).map((d) => {
    const i = Checklist.DAY_FULL.indexOf(d);
    if (i < 0) throw new Error('days are names like Mon, Tue, got ' + JSON.stringify(d));
    return i;
  });
  if (mode === 'custom' && !days.length) throw new Error('custom needs at least one day');
  return { mode, days: mode === 'custom' ? days : [1, 2, 3, 4, 5] };
}
const ckLine = (c) => c.text + (c.repeat ? ' — ↻ ' + Checklist.repeatLabel(c) : '') + '  #' + c.id;
const ckAll = async () => (await store('checklist')).map(Checklist.norm);
async function ckFind(id) {
  const c = (await ckAll()).find((x) => x.id === id);
  if (!c) throw new Error('no checklist item with id ' + id);
  return c;
}

async function nut(method, p, body) {
  try { return await api(method, '/api/nutrition' + p, body); } catch (e) {
    // A copy of the app started before Nutrition existed has no such routes
    // and answers a bare 404. Saying "reopen it" is the actually useful reply.
    if (/HTTP 404$/.test(e.message)) {
      throw new Error('This copy of Task Notes has no Nutrition yet. Quit and reopen the app (or update it), then try again.');
    }
    throw e;
  }
}
const kcal = (n) => (n == null ? '?' : Math.round(n).toLocaleString('en-US')) + ' kcal';
const grams = (n) => (n == null ? '?' : String(Math.round(n * 10) / 10)) + ' g';
const qtyText = (e) => e.quantity + ' ' + (e.unit === 'serving' ? (e.quantity === 1 ? 'serving' : 'servings') : e.unit);
function leftText(r, unit) {
  if (!r) return 'no target';
  const n = unit === 'kcal' ? kcal : grams;
  return r.over > 0 ? n(r.over) + ' over' : n(r.left) + ' left';
}
function entryText(e) {
  return '- ' + e.name + ' × ' + qtyText(e) + ' — ' + kcal(e.calories) + ' · ' + grams(e.protein) + ' protein'
    + ' · ' + grams(e.carbs) + ' carbs · ' + grams(e.fat) + ' fat'
    + (e.notes ? '  (' + e.notes + ')' : '') + '  [' + e.id + ']';
}
function dayText(v) {
  const t = v.totals, tg = v.targets, r = v.remaining;
  const out = [
    v.date + ' — ' + kcal(t.calories) + ' of ' + kcal(tg.calories) + ' (' + leftText(r.calories, 'kcal') + ')'
      + ' · ' + grams(t.protein) + ' of ' + grams(tg.protein) + ' protein (' + leftText(r.protein, 'g') + ')',
    'Fat ' + grams(t.fat) + (tg.fat != null ? ' of ' + grams(tg.fat) : '')
      + ' · carbs ' + grams(t.carbs) + (tg.carbs != null ? ' of ' + grams(tg.carbs) : ''),
  ];
  const gaps = ['carbs', 'fat'].filter((k) => t.missing[k]).map((k) => t.missing[k] + ' without ' + k);
  if (gaps.length) out.push('(' + gaps.join(', ') + ' — those totals are a floor)');
  let any = false;
  Nutrition.MEALS.forEach((m) => {
    const meal = v.meals[m];
    if (!meal.entries.length) return;
    any = true;
    out.push('', Nutrition.MEAL_LABEL[m] + ' — ' + kcal(meal.totals.calories) + ' · ' + grams(meal.totals.protein) + ' protein');
    meal.entries.forEach((e) => out.push(entryText(e)));
  });
  if (!any) out.push('', 'Nothing logged yet.');
  const w = v.weight || {};
  if (w.today != null || w.avg7 != null) {
    out.push('', 'Weight: ' + (w.today != null ? w.today + ' kg today' : 'not weighed today')
      + (w.avg7 != null ? ' · 7-day average ' + w.avg7 + ' kg' : ''));
  }
  return out.join('\n');
}
// A sentence names a food; the library has to supply exactly one. A tie is
// handed back with ids rather than guessed at — logging the wrong chicken is
// worse than asking.
async function pickFood(a) {
  const { foods } = await nut('GET', '/foods');
  if (a.foodId) {
    const f = foods.find((x) => x.id === a.foodId);
    if (!f) throw new Error('no saved food with id ' + a.foodId);
    return f;
  }
  const q = need(a, 'food');
  const r = Nutrition.resolveFood(foods, q);
  if (r.food) return r.food;
  if (r.matches.length) {
    throw new Error('More than one saved food matches “' + q + '”: '
      + r.matches.map((f) => f.name + ' [' + f.id + ']').join(', ') + '. Say which, or pass foodId.');
  }
  return null;
}

// -------------------------------------------------------------------- gym
//
// Workouts imported from Hevy (its CSV export; there is no API without Pro),
// and ones logged by hand. Reading is the rule: an imported workout is never
// changed here, since the next import would only undo it. The one write is
// log_workout, a new workout typed in — it never touches an imported one.
// The server does the arithmetic (gym.js); this only puts it into words.
const GYM_STEPS = 'in the Hevy app go to Profile → Settings (gear) → '
  + 'Export & Import Data → Export Workouts, send the CSV to this Mac (AirDrop puts it in Downloads), then in Task Notes '
  + 'open the Gym page → Import from Hevy (or drop the file on the page).';
const GYM_HOW = 'No workouts imported yet. To bring them in: ' + GYM_STEPS + ' Importing again later adds only what is new.';
// gym.json is there but will not parse. Saying "never imported" would be
// wrong, and the cure is the same import.
const GYM_UNREADABLE = 'The saved workouts could not be read (gym.json in the Task Notes data folder is damaged), so there is '
  + 'nothing to show right now. Importing the Hevy export again restores them: ' + GYM_STEPS;
async function gymGet(p) {
  try { return await api('GET', '/api/gym' + p); } catch (e) {
    // A copy of the app started before the Gym page existed answers a bare 404.
    if (/HTTP 404$/.test(e.message)) {
      throw new Error('This copy of Task Notes has no Gym page yet. Quit and reopen the app (or update it), then try again.');
    }
    throw e;
  }
}
const G_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const G_DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const gDow = (d) => G_DOW[new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay()];
// "Tue 16 Dec 2026"; "16 Dec 2026" with { plain: true }; "16 Dec" with { short: true }.
function gDate(d, o) {
  if (!d) return '?';
  const s = +d.slice(8, 10) + ' ' + G_MON[+d.slice(5, 7) - 1];
  if (o && o.short) return s;
  return (o && o.plain ? '' : gDow(d) + ' ') + s + ' ' + d.slice(0, 4);
}
const gDays = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10))
  - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000);
function gAgo(d) {
  const n = gDays(d, today());
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago';
}
const gHours = (m) => (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' m' : ''));
const gNum = (n) => (n == null ? '?' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 }));
const gClock = (sec) => (sec < 60 ? Math.round(sec) + ' s' : Math.floor(sec / 60) + ':' + String(Math.round(sec % 60)).padStart(2, '0'));
const gLine = (s) => String(s || '').replace(/\s*\n+\s*/g, ' / ').trim();
// What an exercise is measured in — the same rule as gym.js.
function gKind(sets) {
  if (sets.some((s) => s.kg > 0)) return 'weight';
  if (sets.some((s) => s.reps > 0)) return 'reps';
  if (sets.some((s) => s.km > 0)) return 'distance';
  if (sets.some((s) => s.sec > 0)) return 'time';
  return 'weight';
}
// 30×10 · bw×12 · 1:30 · 2.4 km in 12:05 — then what kind of set it was.
// With units, 30 kg × 10 and bw × 12: what log_workout says it saved, so a
// set misread ("3x10" as 3 kg) shows.
function gSet(s, kind, units) {
  let t;
  const by = units ? ' × ' : '×';
  if (kind === 'time') t = s.sec != null ? gClock(s.sec) : '?';
  else if (kind === 'distance') t = (s.km != null ? s.km + ' km' : '?') + (s.sec ? ' in ' + gClock(s.sec) : '');
  else if (s.kg != null) t = s.reps != null ? gNum(s.kg) + (units ? ' kg' : '') + by + s.reps : gNum(s.kg) + ' kg';
  else if (s.reps != null) t = 'bw' + by + s.reps;
  else t = s.sec ? gClock(s.sec) : '—';
  if ((kind === 'weight' || kind === 'reps') && s.sec && (s.kg != null || s.reps != null)) t += ' for ' + gClock(s.sec);
  if (kind !== 'distance' && s.km) t += ' · ' + s.km + ' km';
  const marks = [];
  if (s.type === 'warmup') marks.push('warm-up');
  else if (s.type === 'dropset') marks.push('drop');
  else if (s.type && s.type !== 'normal') marks.push(s.type);
  if (s.rpe != null) marks.push('RPE ' + s.rpe);
  return t + (marks.length ? ' (' + marks.join(', ') + ')' : '');
}
const gSets = (sets, units) => { const k = gKind(sets); return sets.map((s) => gSet(s, k, units)).join(', '); };
const gBest = (b, kind) => (b ? gSet(Object.assign({}, b, { type: 'normal', rpe: null }), kind) : '—');

// log_workout: matching a loosely said exercise to one already done is the
// same arithmetic as the Gym page's, so it comes from gym.js itself.
const GymCore = require('../gym');
const g2 = (n) => String(n).padStart(2, '0');

// "18:30", "6:30 pm", "6pm" → "HH:mm", or null.
function gTime(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  let m = /^(\d{1,2})[:.](\d{2})$/.exec(s);
  if (m) return +m[1] <= 23 && +m[2] <= 59 ? g2(+m[1]) + ':' + m[2] : null;
  m = /^(\d{1,2})(?:[:.](\d{2}))? ?([ap])\.?m\.?$/.exec(s);
  if (!m || +m[1] < 1 || +m[1] > 12 || +(m[2] || 0) > 59) return null;
  const h = (+m[1] % 12) + (m[3] === 'p' ? 12 : 0);
  return g2(h) + ':' + (m[2] || '00');
}

// "60s", "90 sec", "2 min", "1:30" → seconds, or null. A bare "m" is not
// minutes: "500m" on a rower is metres (see the distances below).
function gSecs(s) {
  let m = /^(\d+(?:\.\d+)?) ?(?:s|secs?|seconds?)$/.exec(s);
  if (m) return +m[1];
  m = /^(\d+(?:\.\d+)?) ?(?:mins?|minutes?)$/.exec(s);
  if (m) return +m[1] * 60;
  m = /^(\d+):([0-5]\d)$/.exec(s);
  return m ? +m[1] * 60 + +m[2] : null;
}
const G_KINDS = [[/^(?:w|wu|warm[ -]?ups?)$/, 'warmup'], [/^(?:f|fail|failure)$/, 'failure'],
  [/^(?:d|drop|drop[ -]?set)$/, 'dropset'], [/^(?:n|normal)$/, 'normal']];
const gKindWord = (w) => { const k = G_KINDS.find(([re]) => re.test(w)); return k ? k[1] : null; };

// Shorthand sets, one per comma (or semicolon, or line): "30x10" is kg × reps
// and "30x10x3" three of them; "bw x 12", "x12" or "12 reps" bodyweight reps;
// "60s", "2 min" or "1:30" a hold; "2.4 km", "500m" or "1 mi" (or "… in
// 12:05") a distance; "20 kg x 60s" a loaded carry. lb is turned into kg. A
// kind before or after a set — w / warm-up, f / failure, d / drop — and "@8"
// for RPE. What could mean two things is refused rather than guessed at:
// "32,5x6" must not quietly become 32 reps, nor "20m" be minutes or metres.
// measured is how the exercise has been measured so far (gym.js kindOf), if
// it has been done: done only without weight (at bodyweight, timed or by
// distance), "3x10" is far likelier 3 sets of 10 than 3 kg, so a light weight
// with no unit there is asked about.
function gParseSets(text, exName, measured) {
  const bad = (bit) => new Error('Could not read “' + bit + '” in the sets for ' + exName + '. Write them like '
    + '"30x10, 30x8, 32.5x6" (kg × reps), "bw x 12", "60s" or "2 km in 12:00" — with w, f or d after a set for warm-up, failure or drop.');
  const out = [];
  String(text).split(/[,;\n]+/).forEach((raw) => {
    let s = raw.trim().toLowerCase().replace(/[×*]/g, 'x').replace(/\s+/g, ' ');
    if (!s) return;
    let type = 'normal', rpe = null, m;
    const kind = (w) => { const k = gKindWord(w); if (k) type = k; return !!k; };
    m = / ?(?:@ ?(?:rpe ?)?|\brpe ?)(\d+(?:\.\d+)?)$/.exec(s);
    if (m) { rpe = +m[1]; s = s.slice(0, m.index).trim(); }
    if ((m = / ?[([] ?([a-z -]+?) ?[)\]]$/.exec(s)) && kind(m[1])) s = s.slice(0, m.index);
    else if ((m = / ([a-z]+(?:[ -]?(?:up|set))?)$/.exec(s)) && kind(m[1])) s = s.slice(0, m.index);
    else if ((m = /\d([wfd])$/.exec(s)) && kind(m[1])) s = s.slice(0, -1);
    if (type === 'normal' && (m = /^([a-z]+(?:[ -]?(?:up|set))?) ?[: ] ?/.exec(s)) && kind(m[1])) s = s.slice(m[0].length);
    s = s.trim();
    const kgOf = (n, unit) => (/^b/.test(n) ? null : /^lb/.test(unit || '') ? Math.round(+n * 0.45359237 * 10) / 10 : +n);
    let sets = null;
    if ((m = /^(bw|body ?weight|\d+(?:\.\d+)?) ?(kgs?|lbs?)? ?x ?(\d+(?:\.\d+)?) ?(?:reps?)?(?: ?x ?(\d+))?$/.exec(s))) {
      const n = m[4] ? +m[4] : 1;
      if (n < 1 || n > 50) throw bad(raw.trim());
      if (!m[2] && /^\d+$/.test(m[1]) && +m[1] <= 10 && measured && measured !== 'weight') {
        throw new Error('“' + raw.trim() + '” reads as ' + +m[1] + ' kg × ' + m[3] + ' reps, but ' + exName + ' has never been done with weight. '
          + 'For ' + +m[1] + ' sets of ' + m[3] + ' at bodyweight, write "bw x ' + m[3] + ' x ' + +m[1] + '"; if ' + +m[1] + ' kg really was added, write "' + +m[1] + 'kg x ' + m[3] + '".');
      }
      sets = Array.from({ length: n }, () => ({ kg: kgOf(m[1], m[2]), reps: +m[3] }));
    } else if ((m = /^(bw|body ?weight|\d+(?:\.\d+)?) ?(kgs?|lbs?)? ?x ?(.+)$/.exec(s)) && gSecs(m[3]) != null) {
      sets = [{ kg: kgOf(m[1], m[2]), sec: gSecs(m[3]) }];
    } else if ((m = /^(?:(\d+) ?reps?|x ?(\d+))$/.exec(s))) {
      sets = [{ reps: +(m[1] || m[2]) }];
    } else if (gSecs(s) != null) {
      sets = [{ sec: gSecs(s) }];
    } else if ((m = /^(\d+(?:\.\d+)?) ?(km|k|mi|miles?|m|meters?|metres?)(?: in (.+))?$/.exec(s)) && (!m[3] || gSecs(m[3]) != null)) {
      // "500m" is metres. Under 100 with nothing after it, "20m" could as
      // well be minutes: asked, not guessed.
      if (m[2] === 'm' && !m[3] && +m[1] < 100) {
        throw new Error('Is “' + raw.trim() + '” for ' + exName + ' minutes or metres? Write "' + m[1] + ' min" for a time, or "' + m[1] + ' metres" for a distance.');
      }
      const km = /^mi/.test(m[2]) ? Math.round(+m[1] * 1.609344 * 100) / 100 : /^m/.test(m[2]) ? +m[1] / 1000 : +m[1];
      sets = [m[3] ? { km, sec: gSecs(m[3]) } : { km }];
    }
    if (!sets) throw bad(raw.trim());
    sets.forEach((x) => out.push(Object.assign(x, { type }, rpe != null ? { rpe } : {})));
  });
  if (!out.length) throw new Error('No sets for ' + exName + '. Write them like "30x10, 30x8, 32.5x6" (kg × reps).');
  return out;
}
// An exercise's sets as given: shorthand, or a list of { kg, reps, … } (a
// string in the list is shorthand too).
function gSetsIn(v, exName, measured) {
  if (typeof v === 'string') return gParseSets(v, exName, measured);
  if (!Array.isArray(v) || !v.length) throw new Error('No sets for ' + exName + '. Give them as "30x10, 30x8" or as [{ kg, reps }].');
  const out = [];
  v.forEach((s) => {
    if (typeof s === 'string') out.push(...gParseSets(s, exName, measured));
    else if (s && typeof s === 'object') out.push(pick(s, ['kg', 'reps', 'type', 'sec', 'km', 'rpe']));
    else throw new Error('A set for ' + exName + ' is neither { kg, reps } nor shorthand like "30x10".');
  });
  return out;
}

// --------------------------------------------------------- removed features
//
// Pages taken out of the app for good on 2026-12-18 (the GONE set in
// public/index.html). Their tools are no longer offered, so Claude does not
// reach for a Projects or a Focus that is not there. They still answer if
// called by name — an older conversation may — and what they stored stays in
// the data folder untouched. Task dependencies (link_tasks) are still on
// Today, so that tool stays; convert_idea only ever made projects, so it goes.
const GONE_PAGES = ['tasks', 'projects', 'graph', 'due', 'reminders', 'focus', 'nutrition', 'review'];
const GONE_TOOLS = new Set([
  'list_projects', 'project_detail', 'add_project', 'update_project', 'convert_idea',
  'list_reminders', 'add_reminder', 'update_reminder',
  'list_due', 'add_due', 'update_due',
  'list_graph', 'pull_into_graph', 'clear_graph',
  'focus_summary', 'log_focus',
  'read_review', 'write_review',
]);
const goneTool = (name) => GONE_TOOLS.has(name) || name.startsWith('nutrition_');
// How a person would name them: "the Tasks page", "the Focus and Review
// pages". Only the Tasks page went; tasks themselves are still on Today.
function gonePagesNamed(list) {
  const n = [...new Set(list.map((p) => p.toLowerCase()))].map((p) => p.charAt(0).toUpperCase() + p.slice(1));
  return 'the ' + (n.length === 1 ? n[0] + ' page' : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] + ' pages');
}
const TASKS_STAY = 'tasks themselves are still on Today';

// -------------------------------------------------------------------- tools
//
// Everything the app itself can do, minus removing things. Each tool is
// named for what a person would say they are doing, and every write comes
// back describing what changed so the log reads as an audit trail.

const TOOLS = [
  // ------------------------------------------------------------------ tasks
  {
    name: 'list_tasks',
    description: "The task board for a day: every task with its column (todo, progress, blocked, done), priority, note, estimate, who is on it, what it waits on. Defaults to today.",
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' } } },
    async run(a) {
      const date = theDate(a);
      const { tasks } = await api('GET', '/api/tasks?date=' + date);
      if (!tasks.length) return 'No tasks on ' + date + '.';
      const by = new Map(tasks.map((t) => [t.id, t]));
      return date + '\n' + tasks.map((t) => {
        const dep = (t.dependsOn || []).map((id) => (by.get(id) || {}).text || id).filter(Boolean);
        return line(t) + '  #' + t.id + (dep.length ? '\n    waits on: ' + dep.join('; ') : '');
      }).join('\n');
    },
  },
  {
    name: 'add_task',
    write: true,
    description: 'Put a new task on a day\'s board. Defaults to today and to the "todo" column.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'What the task is.' },
        date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
        note: { type: 'string' },
        estimateMin: { type: 'number', description: 'Estimate in minutes.' },
        status: { type: 'string', enum: STATUSES, description: 'Defaults to todo.' },
        priority: { type: 'string', enum: PRIORITIES, description: 'Defaults to normal. Open columns sort high first.' },
        learningId: { type: 'string', description: 'Attach to something you are learning — see list_learning.' },
        people: { type: 'array', items: { type: 'string' }, description: 'Who else is on this.' },
        pickupDate: { type: 'string', description: 'YYYY-MM-DD — when you mean to actually start it.' },
        dependsOn: { type: 'array', items: { type: 'string' }, description: 'Task ids on the same day that must finish first.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const r = await api('POST', '/api/tasks?date=' + date, {
        text: need(a, 'text'),
        status: theStatus(a.status) || 'todo',
        priority: thePriority(a.priority) || 'normal',
        note: a.note || '',
        estimateMin: a.estimateMin || null,
        projectId: a.projectId || null,
        learningId: a.learningId || null,
        people: Array.isArray(a.people) ? a.people : [],
        pickupDate: theDay(a.pickupDate, 'pickupDate'),
        dependsOn: Array.isArray(a.dependsOn) ? a.dependsOn : [],
      });
      return 'Added to ' + date + ': ' + r.task.text + '  #' + r.task.id;
    },
  },
  {
    name: 'update_task',
    write: true,
    description: 'Change an existing task — move it between columns, reword it, reprioritise, set an estimate, say who is on it. Get ids from list_tasks.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        date: { type: 'string', description: 'The day the task is on. Defaults to today.' },
        status: { type: 'string', enum: STATUSES },
        priority: { type: 'string', enum: PRIORITIES },
        text: { type: 'string' },
        note: { type: 'string' },
        estimateMin: { type: 'number' },
        learningId: { type: 'string' },
        people: { type: 'array', items: { type: 'string' } },
        pickupDate: { type: 'string', description: 'YYYY-MM-DD, or "" to clear it.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const patch = pick(a, ['text', 'note', 'estimateMin', 'projectId', 'learningId', 'people']);
      if (a.status != null) patch.status = theStatus(a.status);
      if (a.priority != null) patch.priority = thePriority(a.priority);
      if (a.pickupDate !== undefined) patch.pickupDate = theDay(a.pickupDate, 'pickupDate');
      const r = await api('PATCH', '/api/tasks?date=' + date + '&id=' + encodeURIComponent(need(a, 'id')), some(patch));
      return 'Updated on ' + date + ': ' + line(r.task);
    },
  },
  {
    name: 'link_tasks',
    write: true,
    description: 'Say that one task waits on another. The blocked task cannot be finished until what it waits on is done, and the board shows the chain. Both tasks must be on the same day. Use action "unlink" to take the dependency off again.',
    inputSchema: {
      type: 'object',
      required: ['id', 'dependsOnId'],
      properties: {
        id: { type: 'string', description: 'The task that is waiting.' },
        dependsOnId: { type: 'string', description: 'The task it waits on.' },
        date: { type: 'string', description: 'The day both are on. Defaults to today.' },
        action: { type: 'string', enum: ['link', 'unlink'], description: 'Defaults to link.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const id = need(a, 'id');
      const on = need(a, 'dependsOnId');
      if (id === on) throw new Error('a task cannot wait on itself');
      const { tasks } = await api('GET', '/api/tasks?date=' + date);
      const me = tasks.find((t) => t.id === id);
      const other = tasks.find((t) => t.id === on);
      if (!me) throw new Error('no task ' + id + ' on ' + date);
      if (!other) throw new Error('no task ' + on + ' on ' + date + ' — dependencies only work within a day');
      const cur = Array.isArray(me.dependsOn) ? me.dependsOn.slice() : [];
      if (a.action === 'unlink') {
        const next = cur.filter((x) => x !== on);
        if (next.length === cur.length) return '“' + me.text + '” was not waiting on “' + other.text + '” anyway.';
        await api('PATCH', '/api/tasks?date=' + date + '&id=' + encodeURIComponent(id), { dependsOn: next });
        return '“' + me.text + '” no longer waits on “' + other.text + '”.';
      }
      // A depends on B depends on A would deadlock the board.
      const wouldCycle = (from, target, seen) => {
        if (from === target) return true;
        if (seen.has(from)) return false;
        seen.add(from);
        const t = tasks.find((x) => x.id === from);
        return (t && (t.dependsOn || []).some((d) => wouldCycle(d, target, seen))) || false;
      };
      if (wouldCycle(on, id, new Set())) throw new Error('that would make a loop — “' + other.text + '” already waits on “' + me.text + '”');
      if (cur.includes(on)) return '“' + me.text + '” already waits on “' + other.text + '”.';
      cur.push(on);
      await api('PATCH', '/api/tasks?date=' + date + '&id=' + encodeURIComponent(id), { dependsOn: cur });
      return '“' + me.text + '” now waits on “' + other.text + '”.';
    },
  },

  // --------------------------------------------------------------- projects
  {
    name: 'list_projects',
    description: 'Every project, with its status and id. Use this to find a projectId before attaching a task to one.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const value = await store('projects');
      if (!value.length) return 'No projects yet.';
      return value.map((p) => '- ' + (p.title || '(untitled)') + '  [' + (p.status || 'planned') + ']'
        + (p.due ? '  due ' + p.due : '') + '  #' + p.id).join('\n');
    },
  },
  {
    name: 'project_detail',
    description: 'One project in full: its description and notes, the tasks attached to it across every day, its documents, and how long has been focused on it.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    async run(a) {
      const id = need(a, 'id');
      const p = await findIn('projects', id, 'project');
      const [{ days }, { documents }] = await Promise.all([
        api('GET', '/api/alldays'),
        api('GET', '/api/documents'),
      ]);
      const mine = [];
      (days || []).forEach((d) => (d.tasks || []).forEach((t) => { if (t.projectId === id) mine.push(Object.assign({ _date: d.date }, t)); }));
      const docs = (documents || []).filter((d) => d.projectId === id);
      const done = mine.filter((t) => t.status === 'done').length;
      const out = ['# ' + (p.title || '(untitled)') + '   [' + (p.status || 'planned') + ']  #' + p.id];
      if (p.desc) out.push('', p.desc);
      if (p.start || p.due) out.push('', (p.start ? 'Starts ' + p.start : '') + (p.due ? (p.start ? ' · ' : '') + 'Due ' + p.due : ''));
      if (p.focusSeconds) out.push('', 'Focused ' + mins(p.focusSeconds) + ' on it.');
      out.push('', 'Tasks: ' + done + ' done of ' + mine.length);
      mine.slice(0, 40).forEach((t) => out.push('  ' + t._date + '  ' + line(t) + '  #' + t.id));
      if (docs.length) { out.push('', 'Documents:'); docs.forEach((d) => out.push('  - ' + d.title + '  #' + d.id)); }
      if (p.notes) out.push('', 'Notes:', p.notes);
      return out.join('\n');
    },
  },
  {
    name: 'add_project',
    write: true,
    description: 'Start a new project — a container for related tasks, documents and focus time, which the app tracks progress against.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        desc: { type: 'string', description: 'What you are trying to accomplish.' },
        status: { type: 'string', enum: PROJECT_STATUS, description: 'Defaults to active.' },
        start: { type: 'string', description: 'YYYY-MM-DD' },
        due: { type: 'string', description: 'YYYY-MM-DD' },
        notes: { type: 'string' },
      },
    },
    async run(a) {
      // The store calls it `title`; the tool calls it `name` because that is
      // what a person says. Sending `name` created untitled projects.
      const r = await addStore('projects', {
        title: need(a, 'name'), desc: a.desc || '', status: oneOf('status', PROJECT_STATUS, a.status) || 'active',
        start: theDay(a.start, 'start') || '', due: theDay(a.due, 'due') || '', notes: a.notes || '',
        learningIds: [], fromIdeaId: null, focusSeconds: 0,
      });
      return 'Project created: ' + r.item.title + '  #' + r.item.id;
    },
  },
  {
    name: 'update_project',
    write: true,
    description: 'Change a project — rename it, move it between planned, active, paused and done, set dates, or add to its notes.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        desc: { type: 'string' },
        status: { type: 'string', enum: PROJECT_STATUS },
        start: { type: 'string', description: 'YYYY-MM-DD, or "" to clear.' },
        due: { type: 'string', description: 'YYYY-MM-DD, or "" to clear.' },
        notes: { type: 'string', description: 'Replaces the notes. Read them with project_detail first if you mean to add.' },
      },
    },
    async run(a) {
      const patch = pick(a, ['desc', 'notes']);
      if (a.name != null) patch.title = a.name;
      if (a.status != null) patch.status = oneOf('status', PROJECT_STATUS, a.status);
      if (a.start !== undefined) patch.start = theDay(a.start, 'start') || '';
      if (a.due !== undefined) patch.due = theDay(a.due, 'due') || '';
      const r = await patchStore('projects', need(a, 'id'), some(patch));
      return 'Updated project: ' + r.item.title + '  [' + r.item.status + ']';
    },
  },

  // ------------------------------------------------------------------ ideas
  {
    name: 'list_ideas',
    description: 'The idea shelf — things worth thinking about that are not work yet. Each carries a status from captured through exploring and promising to converted or archived.',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: IDEA_STATUS, description: 'Only ideas in this state.' } } },
    async run(a) {
      let value = await store('ideas');
      if (a.status) value = value.filter((i) => i.status === oneOf('status', IDEA_STATUS, a.status));
      if (!value.length) return a.status ? 'No ideas are ' + a.status + '.' : 'No ideas yet.';
      return value.map((i) => '- ' + i.title + '  [' + (i.status || 'captured') + ']'
        + ((i.tags || []).length ? '  ' + i.tags.map((t) => '#' + t).join(' ') : '')
        + '  · ' + ago(i.updatedAt || i.createdAt) + '  #' + i.id
        + (i.desc ? '\n    ' + i.desc : '')).join('\n');
    },
  },
  {
    name: 'add_idea',
    write: true,
    description: 'Put something on the idea shelf. Not a task and not a project — a thing worth coming back to.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string' },
        desc: { type: 'string', description: 'The thought itself.' },
        tags: { type: 'array', items: { type: 'string' } },
        status: { type: 'string', enum: IDEA_STATUS, description: 'Defaults to captured.' },
      },
    },
    async run(a) {
      const r = await addStore('ideas', {
        title: need(a, 'title'), desc: a.desc || '', notes: '',
        tags: Array.isArray(a.tags) ? a.tags : [],
        status: oneOf('status', IDEA_STATUS, a.status) || 'captured',
        updatedAt: Date.now(), convertedProjectId: null, sparks: [],
      });
      return 'On the idea shelf: ' + r.item.title + '  #' + r.item.id;
    },
  },
  {
    name: 'update_idea',
    write: true,
    description: 'Change an idea — move it along from captured to exploring to promising, retitle it, add notes or tags.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        desc: { type: 'string' },
        notes: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        status: { type: 'string', enum: IDEA_STATUS },
      },
    },
    async run(a) {
      const patch = pick(a, ['title', 'desc', 'notes', 'tags']);
      if (a.status != null) patch.status = oneOf('status', IDEA_STATUS, a.status);
      patch.updatedAt = Date.now();
      if (Object.keys(patch).length === 1) throw new Error('nothing to change');
      const r = await patchStore('ideas', need(a, 'id'), patch);
      return 'Updated idea: ' + r.item.title + '  [' + r.item.status + ']';
    },
  },
  {
    name: 'convert_idea',
    write: true,
    description: 'Turn an idea into a real project. The idea is kept and marked converted, with a link to the project it became — the shelf stays a record of where work came from.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'The idea.' },
        name: { type: 'string', description: 'Project name. Defaults to the idea\'s title.' },
      },
    },
    async run(a) {
      const id = need(a, 'id');
      const idea = await findIn('ideas', id, 'idea');
      if (idea.convertedProjectId) throw new Error('that idea already became project ' + idea.convertedProjectId);
      const r = await addStore('projects', {
        title: a.name || idea.title, desc: idea.desc || '', status: 'active',
        start: '', due: '', notes: idea.notes || '', learningIds: [],
        fromIdeaId: idea.id, focusSeconds: 0,
      });
      await patchStore('ideas', id, { status: 'converted', convertedProjectId: r.item.id, updatedAt: Date.now() });
      return '“' + idea.title + '” is now a project: ' + r.item.title + '  #' + r.item.id;
    },
  },

  // --------------------------------------------------------------- learning
  {
    name: 'list_learning',
    description: 'The learning bag — topics, books and skills you mean to pick up, with where each one stands and how long you have spent on it.',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: LEARN_STATUS } } },
    async run(a) {
      let value = await store('learning');
      if (a.status) value = value.filter((l) => l.status === oneOf('status', LEARN_STATUS, a.status));
      if (!value.length) return a.status ? 'Nothing is ' + a.status + '.' : 'The learning bag is empty.';
      return value.map((l) => '- ' + l.name + '  [' + (l.status || 'bag') + ']'
        + (l.priority && l.priority !== 'normal' ? ' · ' + l.priority : '')
        + (l.totalSeconds ? '  ' + mins(l.totalSeconds) : '')
        + (l.deadline ? '  by ' + l.deadline : '')
        + '  #' + l.id
        + (l.want ? '\n    want: ' + l.want : '')).join('\n');
    },
  },
  {
    name: 'add_learning',
    write: true,
    description: 'Put something in the learning bag. "want" is what you want to be able to do afterwards, which is what makes it finishable rather than open-ended.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'The topic, book or skill.' },
        want: { type: 'string', description: 'What you want to be able to do once you know it.' },
        why: { type: 'string', description: 'Why now.' },
        source: { type: 'string', description: 'Book, course, docs — where you are learning it from.' },
        desc: { type: 'string' },
        status: { type: 'string', enum: LEARN_STATUS, description: 'Defaults to bag.' },
        priority: { type: 'string', enum: PRIORITIES, description: 'Defaults to normal.' },
        deadline: { type: 'string', description: 'YYYY-MM-DD' },
        expectedMin: { type: 'number', description: 'Roughly how many minutes you think it will take.' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
    async run(a) {
      const r = await addStore('learning', {
        name: need(a, 'name'), desc: a.desc || '', want: a.want || '', why: a.why || '',
        context: '', source: a.source || '',
        priority: thePriority(a.priority) || 'normal',
        status: oneOf('status', LEARN_STATUS, a.status) || 'bag',
        tags: Array.isArray(a.tags) ? a.tags : [], notes: '',
        lastStudied: null, totalSeconds: 0, projectId: a.projectId || null,
        deadline: theDay(a.deadline, 'deadline') || '',
        expectedMin: a.expectedMin || null, parts: [], sessions: [],
      });
      return 'In the learning bag: ' + r.item.name + '  #' + r.item.id;
    },
  },
  {
    name: 'update_learning',
    write: true,
    description: 'Change something in the learning bag — move it from bag to learning to learned, sharpen what you want out of it, add notes.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        want: { type: 'string' },
        why: { type: 'string' },
        source: { type: 'string' },
        desc: { type: 'string' },
        notes: { type: 'string' },
        status: { type: 'string', enum: LEARN_STATUS },
        priority: { type: 'string', enum: PRIORITIES },
        deadline: { type: 'string', description: 'YYYY-MM-DD, or "" to clear.' },
        expectedMin: { type: 'number' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
    async run(a) {
      const patch = pick(a, ['name', 'want', 'why', 'source', 'desc', 'notes', 'expectedMin', 'projectId', 'tags']);
      if (a.status != null) patch.status = oneOf('status', LEARN_STATUS, a.status);
      if (a.priority != null) patch.priority = thePriority(a.priority);
      if (a.deadline !== undefined) patch.deadline = theDay(a.deadline, 'deadline') || '';
      const r = await patchStore('learning', need(a, 'id'), some(patch));
      return 'Updated: ' + r.item.name + '  [' + r.item.status + ']';
    },
  },

  // ------------------------------------------------------------------ inbox
  {
    name: 'list_inbox',
    description: 'The Inbox — thoughts captured but not yet sorted into anything. Defaults to the ones still open.',
    inputSchema: {
      type: 'object',
      properties: { includeProcessed: { type: 'boolean', description: 'Also show what has already been dealt with.' } },
    },
    async run(a) {
      const value = await store('captures');
      const rows = a.includeProcessed ? value : value.filter((c) => c.status === 'open');
      if (!rows.length) return a.includeProcessed ? 'Inbox is empty.' : 'Inbox is clear.';
      return rows.slice(0, 60).map((c) => '- [' + (c.status || 'open') + '] ' + c.text
        + (c.note ? '  — ' + c.note : '')
        + '  · ' + ago(c.createdAt)
        + (c.becameKind ? '  → ' + c.becameKind : '')
        + '  #' + c.id).join('\n');
    },
  },
  {
    name: 'capture',
    write: true,
    description: 'Drop a thought into the Inbox to be sorted out later. Use this when something is worth keeping but is not yet a task.',
    inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' }, note: { type: 'string' } } },
    async run(a) {
      const r = await addStore('captures', {
        text: need(a, 'text'), note: a.note || '', context: 'claude', status: 'open',
        becameKind: null, becameId: null, processedAt: null,
      });
      return 'In your inbox: ' + r.item.text;
    },
  },
  {
    name: 'process_inbox_item',
    write: true,
    description: 'Clear something out of the Inbox by turning it into a task, an idea, a learning topic or a document — or just by marking it dealt with. The capture stays as a record of where the thing came from.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'The capture — see list_inbox.' },
        into: { type: 'string', enum: ['task', 'idea', 'learning', 'document', 'backlog', 'nothing'], description: 'What to make of it. "nothing" just marks it processed.' },
        date: { type: 'string', description: 'For into="task" — which day\'s board. Defaults to today.' },
        pickupDate: { type: 'string', description: 'For into="backlog" — YYYY-MM-DD it should come back.' },
      },
    },
    async run(a) {
      const id = need(a, 'id');
      const c = await findIn('captures', id, 'capture');
      if (c.status === 'processed') throw new Error('that capture was already processed');
      const into = a.into || 'nothing';
      let kind = null, madeId = null, said = 'Marked processed';
      if (into === 'task') {
        const date = theDate(a);
        const r = await api('POST', '/api/tasks?date=' + date, {
          text: c.text, status: 'todo', priority: 'normal', note: c.note || '',
          estimateMin: null, projectId: null, learningId: null, people: [], pickupDate: null, dependsOn: [],
        });
        kind = 'task'; madeId = r.task.id; said = 'Now a task on ' + date;
      } else if (into === 'idea') {
        const r = await addStore('ideas', {
          title: c.text, desc: c.note || '', notes: '', tags: [], status: 'captured',
          updatedAt: Date.now(), convertedProjectId: null, sparks: [],
        });
        kind = 'idea'; madeId = r.item.id; said = 'Now an idea';
      } else if (into === 'learning') {
        const r = await addStore('learning', {
          name: c.text, desc: c.note || '', want: '', why: '', context: '', source: '',
          priority: 'normal', status: 'bag', tags: [], notes: '', lastStudied: null,
          totalSeconds: 0, projectId: null, deadline: '', expectedMin: null, parts: [], sessions: [],
        });
        kind = 'learning'; madeId = r.item.id; said = 'Now in the learning bag';
      } else if (into === 'document') {
        const r = await api('POST', '/api/documents', { title: c.text.slice(0, 120), content: c.note || '' });
        kind = 'doc'; madeId = r.document.id; said = 'Now a document';
      } else if (into === 'backlog') {
        const when = theDay(a.pickupDate, 'pickupDate');
        const r = await addStore('backlog', {
          text: c.text, note: c.note || '', pickupDate: when, projectId: null,
          estimateMin: null, fromTaskId: null, promotedTo: null, promotedOn: null, notifiedOn: null,
        });
        kind = 'backlog'; madeId = r.item.id;
        said = 'Parked in the backlog' + (when ? ' until ' + when : ' with no date');
      }
      await patchStore('captures', id, { status: 'processed', becameKind: kind, becameId: madeId, processedAt: Date.now() });
      return said + ': ' + c.text + (madeId ? '  #' + madeId : '');
    },
  },

  // -------------------------------------------------------------- reminders
  {
    name: 'list_reminders',
    description: 'Reminders, by the day each one is set for. On its day the app blocks the screen until the reminder is acknowledged or marked done.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Only this day. Omit for all open reminders.' },
        includeDone: { type: 'boolean' },
      },
    },
    async run(a) {
      let value = await store('reminders');
      if (a.date) value = value.filter((r) => r.date === theDay(a.date, 'date'));
      if (!a.includeDone) value = value.filter((r) => r.status !== 'done' && !r.doneAt);
      if (!value.length) return 'No reminders' + (a.date ? ' on ' + a.date : '') + '.';
      return value.map((r) => '- ' + r.date + '  ' + r.text
        + '  [' + (r.doneAt ? 'done' : r.status || 'open') + ']'
        + (r.acks ? '  · snoozed ' + r.acks + '×' : '') + '  #' + r.id).join('\n');
    },
  },
  {
    name: 'add_reminder',
    write: true,
    description: 'Set a reminder for a day. On that day the app blocks the screen until it is acknowledged or marked done.',
    inputSchema: {
      type: 'object',
      required: ['text', 'date'],
      properties: {
        text: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        taskId: { type: 'string', description: 'If it is about a specific task.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const r = await addStore('reminders', {
        text: need(a, 'text'), date, status: 'open', acks: 0,
        quietUntil: null, doneAt: null, notifiedOn: null, taskId: a.taskId || null,
      });
      return 'Reminder set for ' + date + ': ' + r.item.text;
    },
  },
  {
    name: 'update_reminder',
    write: true,
    description: 'Change a reminder — mark it done, move it to another day, or reword it.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        text: { type: 'string' },
        date: { type: 'string', description: 'Move it to this day. YYYY-MM-DD.' },
        done: { type: 'boolean', description: 'true marks it done; false reopens it.' },
      },
    },
    async run(a) {
      const patch = pick(a, ['text']);
      if (a.date != null) patch.date = theDay(a.date, 'date');
      if (a.done != null) { patch.status = a.done ? 'done' : 'open'; patch.doneAt = a.done ? Date.now() : null; }
      const r = await patchStore('reminders', need(a, 'id'), some(patch));
      return 'Reminder ' + (r.item.doneAt ? 'done' : 'set for ' + r.item.date) + ': ' + r.item.text;
    },
  },

  // ---------------------------------------------------------------- backlog
  {
    name: 'list_backlog',
    description: 'Work parked for later, with the date each item is meant to come back.',
    inputSchema: { type: 'object', properties: { includePromoted: { type: 'boolean', description: 'Also show items already pulled onto a board.' } } },
    async run(a) {
      const value = await store('backlog');
      const rows = a.includePromoted ? value : value.filter((b) => !b.promotedTo);
      if (!rows.length) return 'Backlog is empty.';
      return rows.map((b) => '- ' + b.text + '  [' + (b.pickupDate || 'no date') + ']'
        + (b.estimateMin ? '  (' + b.estimateMin + 'm)' : '')
        + (b.promotedOn ? '  → board on ' + b.promotedOn : '')
        + '  #' + b.id).join('\n');
    },
  },
  {
    name: 'add_backlog',
    write: true,
    description: 'Park something for later rather than putting it on today\'s board. A pick-up date is how it comes back; without one it only surfaces when you go looking.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string' },
        note: { type: 'string' },
        pickupDate: { type: 'string', description: 'YYYY-MM-DD — the day it should come back.' },
        estimateMin: { type: 'number' },
      },
    },
    async run(a) {
      const r = await addStore('backlog', {
        text: need(a, 'text'), note: a.note || '', pickupDate: theDay(a.pickupDate, 'pickupDate'),
        projectId: a.projectId || null, estimateMin: a.estimateMin || null,
        promotedTo: null, promotedOn: null, notifiedOn: null,
      });
      return 'In the backlog: ' + r.item.text + (r.item.pickupDate ? ' — back on ' + r.item.pickupDate : ' — no date set');
    },
  },
  {
    name: 'update_backlog',
    write: true,
    description: 'Change a parked item — most usefully, give it the pick-up date it is missing so it comes back on its own.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        text: { type: 'string' },
        note: { type: 'string' },
        pickupDate: { type: 'string', description: 'YYYY-MM-DD, or "" to clear it.' },
        estimateMin: { type: 'number' },
      },
    },
    async run(a) {
      const patch = pick(a, ['text', 'note', 'estimateMin', 'projectId']);
      if (a.pickupDate !== undefined) patch.pickupDate = theDay(a.pickupDate, 'pickupDate');
      const r = await patchStore('backlog', need(a, 'id'), some(patch));
      return 'Backlog updated: ' + r.item.text + (r.item.pickupDate ? ' — back on ' + r.item.pickupDate : ' — no date set');
    },
  },
  {
    name: 'promote_backlog',
    write: true,
    description: 'Pull something out of the backlog and onto a day\'s board. The backlog entry stays, marked with the task it became.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        date: { type: 'string', description: 'Which day\'s board. Defaults to today.' },
        priority: { type: 'string', enum: PRIORITIES },
      },
    },
    async run(a) {
      const date = theDate(a);
      const id = need(a, 'id');
      const b = await findIn('backlog', id, 'backlog item');
      if (b.promotedTo) throw new Error('that was already pulled onto ' + (b.promotedOn || 'a board'));
      const r = await api('POST', '/api/tasks?date=' + date, {
        text: b.text, status: 'todo', priority: thePriority(a.priority) || 'normal',
        note: b.note || '', estimateMin: b.estimateMin || null, projectId: b.projectId || null,
        learningId: null, people: [], pickupDate: null, dependsOn: [],
      });
      await patchStore('backlog', id, { promotedTo: r.task.id, promotedOn: date });
      return 'On the board for ' + date + ': ' + r.task.text + '  #' + r.task.id;
    },
  },
  {
    name: 'park_task',
    write: true,
    description: 'The opposite of promote_backlog: take a task off a day\'s board and park it in the backlog. Nothing is lost — its note, estimate and the rest go with it, and the backlog entry remembers the task it came from. A carried task parked this way stops coming back.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'The task — see list_tasks.' },
        date: { type: 'string', description: 'The day it is on. Defaults to today.' },
        pickupDate: { type: 'string', description: 'YYYY-MM-DD it should come back. Defaults to the task\'s own pick-up date; without either it only surfaces when you go looking.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const body = {};
      if (a.pickupDate !== undefined) body.pickupDate = theDay(a.pickupDate, 'pickupDate');
      const r = await api('POST', '/api/tasks/park?date=' + date + '&id=' + encodeURIComponent(need(a, 'id')), body);
      return 'Parked off ' + date + ': ' + r.item.text
        + (r.item.pickupDate ? ' — back on ' + r.item.pickupDate : ' — no date set')
        + '  #' + r.item.id;
    },
  },

  // ----------------------------------------------------------- task graph
  {
    name: 'list_graph',
    description: 'What is on the Task Graph right now — the small set of tasks pulled into the working canvas, with their status, what each is waiting on, and why it was pulled in. The graph holds references, never copies: every row is a real task on a real day.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const g = (await api('GET', '/api/store?name=graph')).value || {};
      const nodes = Array.isArray(g.nodes) ? g.nodes : [];
      if (!nodes.length) return 'The graph is empty.';
      const byDate = {};
      nodes.forEach((n) => { (byDate[n.date] = byDate[n.date] || []).push(n); });
      const out = [];
      for (const date of Object.keys(byDate).sort()) {
        const { tasks } = await api('GET', '/api/tasks?date=' + date);
        byDate[date].forEach((n) => {
          const t = tasks.find((x) => x.id === n.id);
          if (!t) { out.push('- (gone) ' + n.id); return; }
          const waiting = (t.dependsOn || [])
            .map((d) => tasks.find((x) => x.id === d))
            .filter((x) => x && x.status !== 'done')
            .map((x) => x.text);
          out.push(line(t) + '  #' + t.id
            + (waiting.length ? '\n    waiting on: ' + waiting.join('; ') : '')
            + (n.why ? '\n    pulled in because: ' + n.why : ''));
        });
      }
      return nodes.length + ' on the canvas\n' + out.join('\n');
    },
  },
  {
    name: 'pull_into_graph',
    write: true,
    description: 'Pull a task onto the Task Graph — the canvas of what is actually being worked through. A task in To Do starts when it is pulled in; a blocked task stays blocked if it is still waiting on unfinished work, because clicking a node does not finish its dependencies. Nothing is copied: the node points at the real task.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'The task — see list_tasks.' },
        date: { type: 'string', description: 'The day it is on. Defaults to today.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const id = need(a, 'id');
      const { tasks } = await api('GET', '/api/tasks?date=' + date);
      const t = tasks.find((x) => x.id === id);
      if (!t) throw new Error('no task ' + id + ' on ' + date);
      const g = (await api('GET', '/api/store?name=graph')).value || {};
      const nodes = Array.isArray(g.nodes) ? g.nodes : [];
      if (nodes.some((n) => n.date === date && n.id === id)) return 'Already on the canvas: ' + t.text;

      let moved = '';
      const waiting = (t.dependsOn || [])
        .map((d) => tasks.find((x) => x.id === d))
        .filter((x) => x && x.status !== 'done');
      if (t.status === 'todo' || (t.status === 'blocked' && !waiting.length)) {
        await api('PATCH', '/api/tasks?date=' + date + '&id=' + encodeURIComponent(id), { status: 'progress' });
        moved = ' — started';
      } else if (t.status === 'blocked') {
        moved = ' — still blocked, waiting on ' + waiting.map((x) => x.text).join('; ');
      }
      nodes.push({ date, id, x: null, y: null, addedAt: Date.now(), why: 'pulled in from chat' });
      await api('PATCH', '/api/store?name=graph', { nodes });
      return 'On the graph: ' + t.text + moved;
    },
  },
  {
    name: 'clear_graph',
    write: true,
    description: 'Take tasks off the Task Graph. This only clears the canvas — no task is deleted, changed or moved by it. Pass an id to remove one, or nothing to clear the whole canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'One task to take off. Omit to clear everything.' },
        date: { type: 'string', description: 'The day that task is on. Defaults to today.' },
      },
    },
    async run(a) {
      const g = (await api('GET', '/api/store?name=graph')).value || {};
      const nodes = Array.isArray(g.nodes) ? g.nodes : [];
      if (!a.id) {
        await api('PATCH', '/api/store?name=graph', { nodes: [] });
        return 'Canvas cleared — ' + nodes.length + ' taken off, every task untouched.';
      }
      const date = theDate(a);
      const left = nodes.filter((n) => !(n.date === date && n.id === a.id));
      if (left.length === nodes.length) return 'That one was not on the canvas.';
      await api('PATCH', '/api/store?name=graph', { nodes: left });
      return 'Off the canvas. The task itself is untouched.';
    },
  },
  {
    name: 'learning_to_task',
    write: true,
    description: 'Turn a learning topic into an ordinary task on a day\'s board, keeping the relationship back to it. The result is a normal task in every respect — status, priority, dependencies, documents — not a special kind of task.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'The learning item — see list_learning.' },
        date: { type: 'string', description: "Which day's board. Defaults to today." },
      },
    },
    async run(a) {
      const date = theDate(a);
      const l = await findIn('learning', need(a, 'id'), 'learning item');
      const note = [l.want && 'Want: ' + l.want, l.why && 'Why: ' + l.why, l.source && 'Source: ' + l.source]
        .filter(Boolean).join('\n');
      const r = await api('POST', '/api/tasks?date=' + date, {
        text: l.name, status: 'todo',
        priority: PRIORITIES.includes(l.priority) ? l.priority : 'normal',
        note, estimateMin: l.expectedMin || null, projectId: l.projectId || null,
        learningId: l.id, people: [], pickupDate: l.deadline || null, dependsOn: [],
      });
      if (l.status === 'bag') await patchStore('learning', l.id, { status: 'learning' });
      return '“' + l.name + '” is a task on ' + date + '  #' + r.task.id + ' — still linked to the learning item.';
    },
  },

  // ------------------------------------------------------------------- due
  {
    name: 'list_due',
    description: 'Everything with a day it has to be done by — the Due list, grouped from overdue through to no-date-yet. Pass includeOthers to also roll up the dates already carried elsewhere in the app: project due dates, learning deadlines, reminders, backlog pick-ups and task pick-up dates.',
    inputSchema: {
      type: 'object',
      properties: {
        includeDone: { type: 'boolean' },
        includeOthers: { type: 'boolean', description: 'Also list dated things from the rest of the app.' },
      },
    },
    async run(a) {
      const all = await store('todos');
      const rows = a.includeDone ? all : all.filter((t) => t.status !== 'done');
      const day = (d) => {
        if (!d) return null;
        const x = new Date(d + 'T00:00:00'); x.setHours(0, 0, 0, 0);
        const n = new Date(); n.setHours(0, 0, 0, 0);
        return Math.round((x - n) / 86400000);
      };
      const word = (d) => {
        const n = day(d);
        return n === null ? 'no date' : n < 0 ? Math.abs(n) + 'd late' : n === 0 ? 'today' : n === 1 ? 'tomorrow' : 'in ' + n + 'd';
      };
      const out = [];
      if (!rows.length) out.push('Nothing on the Due list.');
      else {
        rows.slice().sort((x, y) => String(x.due || '9999').localeCompare(String(y.due || '9999')))
          .forEach((t) => out.push('- [' + (t.status === 'done' ? 'done' : word(t.due)) + '] ' + t.text
            + (t.due ? '  (' + t.due + ')' : '')
            + (t.priority && t.priority !== 'normal' ? '  · ' + t.priority : '')
            + (t.note ? '\n    ' + t.note : '')
            + '  #' + t.id));
      }
      if (a.includeOthers) {
        const [projects, learning, reminders, backlog, days] = await Promise.all([
          store('projects'), store('learning'), store('reminders'), store('backlog'),
          api('GET', '/api/alldays').then((r) => r.days || []),
        ]);
        const other = [];
        projects.filter((p) => p.due && p.status !== 'done').forEach((p) => other.push(['Project', p.title, p.due]));
        learning.filter((l) => l.deadline && l.status !== 'learned').forEach((l) => other.push(['Learning', l.name, l.deadline]));
        reminders.filter((r) => r.status !== 'done' && !r.doneAt).forEach((r) => other.push(['Reminder', r.text, r.date]));
        backlog.filter((b) => b.pickupDate && !b.promotedTo).forEach((b) => other.push(['Backlog', b.text, b.pickupDate]));
        days.forEach((d) => (d.tasks || []).forEach((t) => {
          if (t.pickupDate && t.status !== 'done') other.push(['Task', t.text, t.pickupDate]);
        }));
        // A carried task appears once per day carried, same date every time.
        const seen = new Set();
        const uniq = other.filter((o) => {
          const k = o.join('\u0000');
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        uniq.sort((x, y) => String(x[2]).localeCompare(String(y[2])));
        out.push('', 'Already dated elsewhere (' + uniq.length + '):');
        uniq.slice(0, 60).forEach((o) => out.push('- ' + o[2] + '  [' + o[0] + ']  ' + o[1]));
      }
      return out.join('\n');
    },
  },
  {
    name: 'add_due',
    write: true,
    description: 'Put something on the Due list — a commitment with the day it has to be done by. Use this for "X by Friday" when X is not yet a task on a board, a project or anything else. It can be linked to any of those afterwards, or right away.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string' },
        due: { type: 'string', description: 'YYYY-MM-DD it must be done by. Leave it out for something with no date yet.' },
        note: { type: 'string', description: 'Any leeway, conditions or detail.' },
        priority: { type: 'string', enum: PRIORITIES, description: 'Defaults to normal.' },
        taskId: { type: 'string' },
        projectId: { type: 'string' },
        docId: { type: 'string' },
        ideaId: { type: 'string' },
        learningId: { type: 'string' },
        reminderId: { type: 'string' },
      },
    },
    async run(a) {
      const r = await addStore('todos', {
        text: need(a, 'text'), note: a.note || '', due: theDay(a.due, 'due'),
        priority: thePriority(a.priority) || 'normal', status: 'open', doneAt: null,
        taskId: a.taskId || null, projectId: a.projectId || null, docId: a.docId || null,
        ideaId: a.ideaId || null, learningId: a.learningId || null, reminderId: a.reminderId || null,
      });
      return 'On the Due list: ' + r.item.text + (r.item.due ? ' — by ' + r.item.due : ' — no date yet') + '  #' + r.item.id;
    },
  },
  {
    name: 'update_due',
    write: true,
    description: 'Change something on the Due list — move its date, mark it done, reword it, or link it to a task, project, document, idea, learning item or reminder.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        text: { type: 'string' },
        note: { type: 'string' },
        due: { type: 'string', description: 'YYYY-MM-DD, or "" to take the date off.' },
        priority: { type: 'string', enum: PRIORITIES },
        done: { type: 'boolean' },
        taskId: { type: 'string', description: 'Link to a task; "" unlinks.' },
        projectId: { type: 'string' },
        docId: { type: 'string' },
        ideaId: { type: 'string' },
        learningId: { type: 'string' },
        reminderId: { type: 'string' },
      },
    },
    async run(a) {
      const patch = pick(a, ['text', 'note']);
      if (a.due !== undefined) patch.due = theDay(a.due, 'due');
      if (a.priority != null) patch.priority = thePriority(a.priority);
      if (a.done != null) { patch.status = a.done ? 'done' : 'open'; patch.doneAt = a.done ? Date.now() : null; }
      ['taskId', 'projectId', 'docId', 'ideaId', 'learningId', 'reminderId'].forEach((k) => {
        if (a[k] !== undefined) patch[k] = a[k] || null;
      });
      const r = await patchStore('todos', need(a, 'id'), some(patch));
      return 'Due updated: ' + r.item.text + (r.item.status === 'done' ? ' — done' : r.item.due ? ' — by ' + r.item.due : ' — no date');
    },
  },

  // -------------------------------------------------------------- documents
  {
    name: 'list_documents',
    description: 'Documents in the workspace, with their folders and tags. Pass q to search titles, tags and bodies.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Free-text search.' },
        folder: { type: 'string', description: 'Only this folder.' },
        tag: { type: 'string', description: 'Only documents carrying this tag.' },
      },
    },
    async run(a) {
      const qs = [];
      if (a.q) qs.push('q=' + encodeURIComponent(a.q));
      if (a.tag) qs.push('tag=' + encodeURIComponent(a.tag));
      const { documents } = await api('GET', '/api/documents' + (qs.length ? '?' + qs.join('&') : ''));
      let rows = documents || [];
      if (a.folder) rows = rows.filter((d) => (d.folder || '') === a.folder);
      if (!rows.length) return a.q ? 'Nothing matches “' + a.q + '”.' : 'No documents here.';
      const folders = [...new Set(rows.map((d) => d.folder).filter(Boolean))];
      return rows.map((d) => '- ' + (d.pinned ? '📌 ' : '') + d.title
          + (d.folder ? '  [' + d.folder + ']' : '')
          + ((d.tags || []).length ? '  ' + d.tags.map((t) => '#' + t).join(' ') : '')
          + '  #' + d.id + (d.snippet ? '\n    ' + d.snippet : '')).join('\n')
        + (folders.length ? '\n\nFolders: ' + folders.join(', ') : '');
    },
  },
  {
    name: 'read_document',
    description: 'The full markdown of one document, then — when it has any — the words highlighted or struck through in it and its comments (what each says, the words it is on, and whether it is done). Get ids from list_documents.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    async run(a) {
      const { document } = await api('GET', '/api/documents/' + encodeURIComponent(need(a, 'id')));
      const text = document.content || '';
      const out = ['# ' + document.title + '\n\n' + (text || '(empty)')];
      // Highlights, strikethroughs and comments are kept beside the text, not
      // in it, so the markdown alone never shows them. Said here, after it, and
      // only when there are some. The words are read off the text where the
      // mark now sits; the stored quote is the fallback.
      const words = (m) => {
        const w = (m.end > m.start && text.slice(m.start, m.end)) || m.quote || '';
        const flat = w.replace(/\s+/g, ' ').trim();
        return '“' + (flat.length > 200 ? flat.slice(0, 200) + '…' : flat) + '”';
      };
      const marks = (document.highlights || []).slice().sort((x, y) => x.start - y.start);
      if (marks.length) {
        out.push('---\nHighlights and strikethroughs:\n'
          + marks.map((h) => '- ' + (h.kind === 'strike' ? 'strike' : 'highlight') + ': ' + words(h)).join('\n'));
      }
      const notes = (document.comments || []).slice().sort((x, y) => x.start - y.start);
      if (notes.length) {
        out.push('---\nComments:\n' + notes.map((c) => '- [' + (c.done ? 'done' : 'open') + '] ' + c.body.replace(/\s+/g, ' ').trim()
          + (c.end > c.start ? '  — on ' + words(c) : '  — the words it was on were deleted' + (c.quote ? ' (' + words(c) + ')' : ''))).join('\n'));
      }
      return out.join('\n\n');
    },
  },
  {
    name: 'write_document',
    write: true,
    description: 'Create a document, or change one that exists. With an id and mode "append" the content is added to the end; with mode "replace" it overwrites. Every write keeps a version, so nothing is lost.',
    inputSchema: {
      type: 'object',
      required: ['content'],
      properties: {
        content: { type: 'string' },
        id: { type: 'string', description: 'Omit to create a new document.' },
        title: { type: 'string', description: 'Required when creating.' },
        mode: { type: 'string', enum: ['append', 'replace'], description: 'Only when editing. Defaults to append.' },
        folder: { type: 'string', description: 'When creating — which folder it goes in. "A/B" is folder B inside folder A.' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
    async run(a) {
      const content = a.content == null ? '' : String(a.content);
      if (!a.id) {
        const r = await api('POST', '/api/documents', {
          title: a.title || 'Untitled', content,
          folder: a.folder || '', tags: Array.isArray(a.tags) ? a.tags : [],
        });
        return 'Created “' + r.document.title + '”  #' + r.document.id;
      }
      const id = need(a, 'id');
      const { document } = await api('GET', '/api/documents/' + encodeURIComponent(id));
      const next = (a.mode === 'replace')
        ? content
        : (document.content ? document.content.replace(/\s*$/, '') + '\n\n' + content : content);
      const body = { content: next, baseVersion: document.version };
      if (a.title) body.title = a.title;
      await api('PUT', '/api/documents/' + encodeURIComponent(id), body);
      return (a.mode === 'replace' ? 'Replaced' : 'Appended to') + ' “' + (a.title || document.title) + '”';
    },
  },
  {
    name: 'update_document',
    write: true,
    description: 'Everything about a document except its body — rename it, move it to a folder, retag it, pin it, attach it to a task, or archive it. Archiving is reversible: pass archived false to bring it back.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        folder: { type: 'string', description: 'Use "" for the top level, and "A/B" for folder B inside folder A.' },
        tags: { type: 'array', items: { type: 'string' } },
        pinned: { type: 'boolean' },
        archived: { type: 'boolean', description: 'true files it away, false brings it back. Nothing is lost either way.' },
        taskId: { type: 'string' },
        ideaId: { type: 'string' },
        learningId: { type: 'string' },
      },
    },
    async run(a) {
      const id = need(a, 'id');
      const body = pick(a, ['title', 'folder', 'tags', 'pinned', 'projectId', 'taskId', 'ideaId', 'learningId']);
      let said = [];
      if (Object.keys(body).length) {
        const r = await api('PUT', '/api/documents/' + encodeURIComponent(id), body);
        said.push('Updated “' + r.document.title + '”');
      }
      if (a.archived != null) {
        const r = await api('POST', '/api/documents/' + encodeURIComponent(id) + '/' + (a.archived ? 'archive' : 'restore'));
        said.push(a.archived ? 'Archived “' + r.document.title + '”' : 'Back in the workspace: “' + r.document.title + '”');
      }
      if (!said.length) throw new Error('nothing to change');
      return said.join('. ') + '.';
    },
  },

  // -------------------------------------------------------------------- day
  {
    name: 'day_summary',
    description: 'What a day looked like: the board by column (older days also show the time tracked and the clock-in/out stamps they logged). Defaults to today.',
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' } } },
    async run(a) {
      const date = theDate(a);
      const [{ tasks }, { meta }] = await Promise.all([
        api('GET', '/api/tasks?date=' + date),
        api('GET', '/api/meta?date=' + date),
      ]);
      const m = meta || {};
      const by = (s) => tasks.filter((t) => t.status === s);
      const secs = (m.sessions || []).reduce((sum, x) => sum + (x.seconds || x.accumulatedSec || 0), 0);
      const out = [date + (m.dayType ? '  (' + m.dayType + (m.offLabel ? ' — ' + m.offLabel : '') + ')' : '')];
      STATUSES.forEach((s) => {
        const g = by(s);
        if (g.length) out.push('', s.toUpperCase() + ' (' + g.length + ')', ...g.map((t) => line(t)));
      });
      if (!tasks.length) out.push('', 'Nothing on the board.');
      // Focus is gone from the app; a day from before then still shows what it logged.
      if ((m.sessions || []).length) out.push('', 'Focused ' + mins(secs) + ' across ' + m.sessions.length + ' session(s).');
      if (m.login) out.push('Clocked in ' + m.login + (m.logout ? ', out ' + m.logout : ''));
      if (m.location) out.push('Working from ' + m.location);
      return out.join('\n');
    },
  },
  {
    name: 'set_day',
    write: true,
    description: 'The shape of a day rather than what is on it — whether it is a working day or off, what to call the time off, and whether yesterday\'s unfinished work carries onto it.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
        dayType: { type: 'string', enum: ['work', 'off'], description: 'A working day or a day off. Weekends are off unless set to work.' },
        offLabel: { type: 'string', description: 'Why it is off — leave, holiday, sick.' },
        // location, login and logout went with the Today strip that showed
        // them; they are no longer offered, but still taken if an older
        // conversation passes them.
        noCarry: { type: 'boolean', description: 'Stop yesterday\'s unfinished work carrying onto this day.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const patch = pick(a, ['offLabel', 'location', 'noCarry']);
      if (a.dayType != null) patch.dayType = oneOf('dayType', ['work', 'off'], a.dayType);
      ['login', 'logout'].forEach((k) => {
        if (a[k] == null) return;
        if (!/^\d{1,2}:\d{2}$/.test(a[k])) throw new Error(k + ' must look like HH:MM');
        patch[k] = a[k];
      });
      const r = await api('PATCH', '/api/meta?date=' + date, some(patch));
      const m = r.meta || {};
      return date + ' set: ' + Object.keys(patch).map((k) => k + ' = ' + JSON.stringify(m[k])).join(', ');
    },
  },

  // ------------------------------------------------------------------ focus
  {
    name: 'focus_summary',
    description: 'Every focus session on a day — when it ran, how long, what it was on, and the wrap-up written afterwards. Defaults to today.',
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' } } },
    async run(a) {
      const date = theDate(a);
      const { meta } = await api('GET', '/api/meta?date=' + date);
      const ss = ((meta || {}).sessions || []).filter((x) => (x.seconds || x.accumulatedSec || 0) >= 60);
      if (!ss.length) return 'No focus sessions on ' + date + '.';
      const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
      const total = ss.reduce((sum, x) => sum + (x.seconds || x.accumulatedSec || 0), 0);
      return date + ' — ' + mins(total) + ' across ' + ss.length + ' session(s)\n'
        + ss.map((x) => '- ' + hhmm(x.start) + (x.end ? '–' + hhmm(x.end) : '–now')
            + '  ' + mins(x.seconds || x.accumulatedSec || 0)
            + '  ' + (x.taskText || 'Free focus')
            + (x.accomplished ? '\n    ✓ ' + x.accomplished : '')
            + (x.nextStep ? '\n    → ' + x.nextStep : '')).join('\n');
    },
  },
  {
    name: 'log_focus',
    write: true,
    description: 'Record a stretch of focused work that happened away from the app, with the wrap-up — what got done and what is next. It lands in the Focus Log and counts toward the day\'s totals, exactly like a session run with the timer.',
    inputSchema: {
      type: 'object',
      required: ['minutes'],
      properties: {
        minutes: { type: 'number', description: 'How long it ran.' },
        date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
        taskText: { type: 'string', description: 'What it was on. Left out, it reads as free focus.' },
        taskId: { type: 'string', description: 'If it was a task on that day\'s board.' },
        accomplished: { type: 'string', description: 'What actually got done.' },
        nextStep: { type: 'string', description: 'Where to pick it up.' },
        startedAt: { type: 'string', description: 'Clock time it began, HH:MM. Defaults to working back from now.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const minutes = Number(a.minutes);
      if (!(minutes > 0)) throw new Error('minutes must be a positive number');
      if (minutes > 24 * 60) throw new Error('that is more than a day');
      const seconds = Math.round(minutes * 60);
      let start;
      if (a.startedAt) {
        if (!/^\d{1,2}:\d{2}$/.test(a.startedAt)) throw new Error('startedAt must look like HH:MM');
        const [h, m] = a.startedAt.split(':').map(Number);
        start = new Date(date + 'T00:00:00');
        start.setHours(h, m, 0, 0);
        start = start.getTime();
      } else {
        start = Date.now() - seconds * 1000;
      }
      await api('PATCH', '/api/meta?date=' + date, {
        appendSession: {
          start, end: start + seconds * 1000, accumulatedSec: seconds, seconds,
          runningSince: null, taskId: a.taskId || null, taskText: a.taskText || '',
          accomplished: a.accomplished || '', nextStep: a.nextStep || '', source: 'claude',
        },
      });
      return 'Logged ' + mins(seconds) + ' of focus on ' + date + (a.taskText ? ' — ' + a.taskText : '') + '.';
    },
  },

  // ----------------------------------------------------------- weekly review
  {
    name: 'read_review',
    description: 'The weekly review for a week: the numbers the app worked out — tasks finished, focus hours, documents, ideas — alongside whatever reflection is written against it.',
    inputSchema: { type: 'object', properties: { week: { type: 'string', description: 'The Monday of the week, YYYY-MM-DD. Defaults to this week.' } } },
    async run(a) {
      const week = a.week ? theDay(a.week, 'week') : mondayOf(new Date());
      const all = (await api('GET', '/api/store?name=reviews')).value || {};
      const r = all[week];
      if (!r) return 'No review saved for the week of ' + week + ' yet. The app writes one when you open the Weekly Review page.';
      const s = r.snapshot || {};
      const out = ['Week of ' + week];
      if (s.start) out.push(s.start + ' → ' + s.end);
      out.push('', 'Tasks: ' + (s.tasksCompleted || 0) + ' done of ' + (s.tasksTotal || 0)
        + (s.completionRate != null ? '  (' + Math.round(s.completionRate * 100) + '%)' : ''));
      if (s.focusSeconds) out.push('Focused ' + mins(s.focusSeconds));
      if (s.docsCreated || s.docsUpdated) out.push('Documents: ' + (s.docsCreated || 0) + ' new, ' + (s.docsUpdated || 0) + ' edited');
      if (s.ideasCaptured || s.ideasConverted) out.push('Ideas: ' + (s.ideasCaptured || 0) + ' captured, ' + (s.ideasConverted || 0) + ' converted');
      if (s.learnedCount) out.push('Learned: ' + (s.learnedNames || []).join(', '));
      if (r.well || r.bad || r.next) {
        out.push('', 'Reflection');
        if (r.well) out.push('What went well: ' + r.well);
        if (r.bad) out.push("What didn't: " + r.bad);
        if (r.next) out.push('Next week: ' + r.next);
      }
      return out.join('\n');
    },
  },
  {
    name: 'write_review',
    write: true,
    description: "The reflection half of a weekly review — what went well, what didn't, what next week should be about. The numbers beside it are the app's own and are not editable.",
    inputSchema: {
      type: 'object',
      properties: {
        week: { type: 'string', description: 'The Monday of the week, YYYY-MM-DD. Defaults to this week.' },
        well: { type: 'string', description: 'What went well.' },
        bad: { type: 'string', description: "What didn't." },
        next: { type: 'string', description: 'What next week should be about.' },
      },
    },
    async run(a) {
      const week = a.week ? theDay(a.week, 'week') : mondayOf(new Date());
      const patch = some(pick(a, ['well', 'bad', 'next']));
      await patchStore('reviews', week, patch);
      return 'Reflection saved for the week of ' + week + ': ' + Object.keys(patch).join(', ') + '.';
    },
  },

  // --------------------------------------------------------------- settings
  {
    name: 'get_settings',
    description: 'Which parts of the app are switched on — the panels on the Today page and the pages in the sidebar. Anything not listed is on.',
    inputSchema: { type: 'object', properties: {} },
    async run() {
      const v = (await api('GET', '/api/store?name=settings')).value || {};
      const show = (o, skip) => Object.keys(o || {}).filter((k) => !(skip || []).includes(k))
        .map((k) => '  ' + k + ': ' + (o[k] === false ? 'hidden' : 'shown')).join('\n');
      const out = [];
      out.push('Panels:', show(v.sections) || '  (all shown)');
      // A removed page may still have a switch saved from before; it means
      // nothing now, so it is not shown as one.
      out.push('Pages:', show(v.pages, GONE_PAGES) || '  (all shown)');
      out.push('Removed from the app for good (no switch brings them back): ' + gonePagesNamed(GONE_PAGES) + ' (' + TASKS_STAY + ').');
      out.push('Downloads: ' + ((v.downloads && v.downloads.keepOld)
        ? 'every version is kept in Downloads'
        : 'a new download replaces the last one (the old disk image goes to the Trash)'));
      return out.join('\n');
    },
  },
  {
    name: 'update_settings',
    write: true,
    description: 'Show or hide parts of the app. "sections" are the panels on the Today page; "pages" are the entries in the sidebar. Pass only what you want to change — the rest is left alone. The Tasks, Projects, Graph, Due, Reminders, Focus, Nutrition and Review pages were removed from the app and cannot be switched back on (' + TASKS_STAY + ').',
    inputSchema: {
      type: 'object',
      properties: {
        sections: { type: 'object', description: 'Panel name to true (shown) or false (hidden), e.g. {"spotify": false}. Read get_settings for the names.' },
        pages: { type: 'object', description: 'Page name to true or false.' },
        keepOldDownloads: { type: 'boolean', description: 'true keeps every downloaded disk image; false (the default) moves the previous one to the Trash when a new one lands.' },
      },
    },
    async run(a) {
      const patch = {};
      if (a.keepOldDownloads != null) patch.downloads = { keepOld: !!a.keepOldDownloads };
      ['sections', 'pages'].forEach((k) => {
        if (a[k] == null) return;
        if (typeof a[k] !== 'object' || Array.isArray(a[k])) throw new Error(k + ' must be an object of name → true/false');
        const clean = {};
        Object.keys(a[k]).forEach((n) => { clean[n] = a[k][n] !== false; });
        // A removed page has no way back in: saying it is on would only make
        // a switch that does nothing.
        const back = k === 'pages' ? Object.keys(clean).filter((n) => clean[n] && GONE_PAGES.includes(n.toLowerCase())) : [];
        if (back.length) {
          const named = gonePagesNamed(back);
          const one = new Set(back.map((n) => n.toLowerCase())).size === 1;
          throw new Error(named.charAt(0).toUpperCase() + named.slice(1) + (one ? ' was' : ' were')
            + ' removed from the app for good, so ' + (one ? 'it' : 'they') + ' cannot be switched back on'
            + (back.some((n) => n.toLowerCase() === 'tasks') ? ' (' + TASKS_STAY + ')' : '') + '. Nothing was changed.');
        }
        patch[k] = clean;
      });
      await patchStore('settings', null, some(patch));
      const changed = [];
      ['sections', 'pages'].forEach((k) => {
        if (patch[k]) Object.keys(patch[k]).forEach((n) => changed.push(n + ' ' + (patch[k][n] ? 'shown' : 'hidden')));
      });
      if (patch.downloads) changed.push(patch.downloads.keepOld ? 'keeping every download' : 'replacing old downloads');
      return changed.join(', ') + '.';
    },
  },

  // --------------------------------------------------------------- activity
  {
    name: 'recent_activity',
    description: 'The app\'s own history — tasks finished, learning sessions and the like (older entries can mention pages that have since been removed). Useful for answering "what have I actually been doing".',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'How many entries. Defaults to 40.' },
        days: { type: 'number', description: 'Only the last N days.' },
      },
    },
    async run(a) {
      let value = await store('activity');
      if (a.days) {
        const since = Date.now() - Number(a.days) * 86400000;
        value = value.filter((r) => (r.ts || 0) >= since);
      }
      value = value.slice(0, Math.max(1, Math.min(200, Number(a.limit) || 40)));
      if (!value.length) return 'Nothing logged.';
      return value.map((r) => '- ' + new Date(r.ts).toISOString().slice(0, 16).replace('T', ' ')
        + '  [' + r.type + ']  ' + r.text).join('\n');
    },
  },

  // --------------------------------------------------------------- calendar
  {
    name: 'list_events',
    description: 'Calendar events in a date range, read from the calendars macOS already syncs. Defaults to today.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
        to: { type: 'string', description: 'YYYY-MM-DD. Defaults to `from`.' },
      },
    },
    async run(a) {
      const from = a.from ? theDay(a.from, 'from') : today();
      const to = a.to ? theDay(a.to, 'to') : from;
      const r = await api('GET', '/api/calendar/events?from=' + from + '&to=' + to);
      if (r.error) throw new Error('Calendar unavailable: ' + r.error);
      const ev = r.events || [];
      if (!ev.length) return 'Nothing in the calendar ' + (from === to ? 'on ' + from : 'between ' + from + ' and ' + to) + '.';
      const clock = (s) => (s || '').slice(11, 16);
      return ev.map((e) => '- ' + (e.start || '').slice(0, 10) + '  '
        + (e.allDay ? 'all day' : clock(e.start) + '–' + clock(e.end))
        + '  ' + (e.title || '(untitled)')
        + (e.location ? '  @ ' + e.location : '')
        + (e.calendar ? '  [' + e.calendar + ']' : '')).join('\n');
    },
  },
  {
    name: 'add_event',
    write: true,
    description: 'Put an event on the calendar. It goes into the calendar macOS already syncs, so it reaches Google or Exchange the same way anything else you add does. No invitations are sent — this creates an entry, it does not invite anyone.',
    inputSchema: {
      type: 'object',
      required: ['title', 'start'],
      properties: {
        title: { type: 'string' },
        start: { type: 'string', description: 'Local time, "YYYY-MM-DDTHH:MM". A bare date means an all-day event.' },
        end: { type: 'string', description: 'Local time. Defaults to an hour after start.' },
        location: { type: 'string' },
        notes: { type: 'string' },
        allDay: { type: 'boolean' },
        calendarId: { type: 'string', description: 'Which calendar. Defaults to the default one.' },
      },
    },
    async run(a) {
      const start = need(a, 'start');
      if (!/^\d{4}-\d{2}-\d{2}([T ]\d{1,2}:\d{2}(:\d{2})?)?/.test(start)) {
        throw new Error('start must look like 2026-09-16T14:30 (or 2026-09-16 for an all-day event)');
      }
      const allDay = a.allDay != null ? !!a.allDay : !/[T ]\d/.test(start);
      let end = a.end;
      if (!end && !allDay) {
        const d = new Date(start.replace(' ', 'T'));
        if (isNaN(d)) throw new Error('could not read that start time');
        end = new Date(d.getTime() + 3600000).toISOString().slice(0, 16);
      }
      const r = await api('POST', '/api/calendar/event', {
        title: need(a, 'title'), start, end: end || start,
        location: a.location || '', notes: a.notes || '',
        allDay, calendarId: a.calendarId || undefined,
      });
      return 'On the calendar: ' + a.title + '  ' + start + (r.calendar ? '  [' + r.calendar + ']' : '');
    },
  },

  {
    name: 'update_event',
    write: true,
    description: 'Change an event already on the calendar — move it, rename it, add a location or notes. For a repeating event, pass the occurrence you mean, or the change lands on the first one in the series.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'The event id, from list_events.' },
        occurrence: { type: 'string', description: 'Which occurrence of a repeating event — its current start, as returned by list_events.' },
        title: { type: 'string' },
        start: { type: 'string', description: 'Local time, "YYYY-MM-DDTHH:MM".' },
        end: { type: 'string', description: 'Local time.' },
        location: { type: 'string' },
        notes: { type: 'string' },
      },
    },
    async run(a) {
      const body = pick(a, ['title', 'location', 'notes', 'occurrence']);
      ['start', 'end'].forEach((k) => {
        if (a[k] == null) return;
        if (!/^\d{4}-\d{2}-\d{2}([T ]\d{1,2}:\d{2}(:\d{2})?)?/.test(a[k])) {
          throw new Error(k + ' must look like 2026-09-16T14:30');
        }
        body[k] = a[k];
      });
      body.id = need(a, 'id');
      if (Object.keys(body).length === 1) throw new Error('nothing to change');
      const r = await api('PUT', '/api/calendar/event', body);
      return 'Calendar updated: ' + (a.title || r.title || 'that event') + (a.start ? '  → ' + a.start : '');
    },
  },

  // ------------------------------------------------------------------ music
  {
    name: 'play_music',
    write: true,
    description: 'Play something in Spotify without leaving what you are doing. Give it words to search for, or a spotify: URI directly. Needs Spotify set up in the app and the desktop client running.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'What to play — a song, an album, a playlist, or a spotify: URI.' },
      },
    },
    async run(a) {
      const q = need(a, 'query');
      let uri = q;
      let said = q;
      if (!/^spotify:(track|album|playlist|artist):[A-Za-z0-9]+$/.test(q)) {
        const r = await api('GET', '/api/spotify/search?q=' + encodeURIComponent(q));
        if (r.needsSetup) throw new Error('Spotify is not connected yet — connect it from the Today page first.');
        if (r.error) throw new Error('Spotify search failed: ' + r.error);
        const hit = (r.results || [])[0];
        if (!hit) return 'Nothing on Spotify matches “' + q + '”.';
        uri = hit.uri;
        said = hit.name + (hit.artist ? ' — ' + hit.artist : '');
      }
      const p = await api('POST', '/api/spotify/play?uri=' + encodeURIComponent(uri));
      if (p.needsPermission) throw new Error('macOS has not granted Task Notes permission to control Spotify yet.');
      if (p.supported === false) throw new Error('playback control only works on macOS');
      if (!p.ok) throw new Error('Spotify would not start it — is the desktop app running?');
      return 'Playing ' + said + '.';
    },
  },

  // -------------------------------------------------------------- checklist
  {
    name: 'list_checklist',
    description: 'The checklist for a day: routines (gym, skin care, meds…) and one-offs, each ticked or not. Defaults to today.',
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' } } },
    async run(a) {
      const day = theDate(a);
      const items = (await ckAll()).filter((c) => Checklist.onDay(c, day));
      if (!items.length) return 'Nothing on the checklist for ' + day + '.';
      return day + '\n' + items.map((c) => '- [' + (Checklist.isDone(c, day) ? 'x' : ' ') + '] ' + ckLine(c)).join('\n');
    },
  },
  {
    name: 'add_checklist_item',
    write: true,
    description: 'Add something to tick off: a routine that repeats (every day unless told otherwise) or a one-off. The days a routine is not on are its skip days and never count as missed.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        text: { type: 'string' },
        repeat: { type: 'string', enum: CK_REPEATS, description: 'Defaults to daily. "once" for a one-off.' },
        days: { type: 'array', items: { type: 'string', enum: Checklist.DAY_FULL }, description: 'For custom: the days it is on, e.g. ["Mon","Wed","Fri"].' },
      },
    },
    async run(a) {
      const r = await addStore('checklist', {
        // Days given without a repeat mean just those days, as in update.
        text: need(a, 'text'), repeat: ckRepeat({ repeat: a.repeat || (a.days ? 'custom' : undefined), days: a.days }),
        pastRepeats: [], createdAt: Date.now(), done: {},
      });
      return 'On the checklist: ' + ckLine(Checklist.norm(r.item));
    },
  },
  {
    name: 'update_checklist_item',
    write: true,
    description: 'Rename a checklist item, or change which days a routine is on (and so its skip days). A new schedule applies from today; past days keep the one they had, so history and streaks stay true.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        text: { type: 'string' },
        repeat: { type: 'string', enum: CK_REPEATS.filter((m) => m !== 'once') },
        days: { type: 'array', items: { type: 'string', enum: Checklist.DAY_FULL }, description: 'The days it is on. Given alone, means custom.' },
      },
    },
    async run(a) {
      const c = await ckFind(need(a, 'id'));
      const patch = {};
      if (a.text !== undefined) patch.text = need(a, 'text');
      if (a.repeat !== undefined || a.days !== undefined) {
        const r = ckRepeat({ repeat: a.repeat || 'custom', days: a.days });
        if (!r) throw new Error('a routine cannot become a one-off; remove it in the app instead');
        Checklist.setRepeat(c, r, today());
        Object.assign(patch, { repeat: c.repeat, pastRepeats: c.pastRepeats });
      }
      const res = await patchStore('checklist', c.id, some(patch));
      return 'Checklist updated: ' + ckLine(Checklist.norm(res.item));
    },
  },
  {
    name: 'tick_checklist_item',
    write: true,
    description: 'Tick a checklist item for a day (today by default), or untick it with done: false. Past days can be ticked, for the day you forgot.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
        done: { type: 'boolean', description: 'false to untick. Defaults to true.' },
      },
    },
    async run(a) {
      const day = theDate(a);
      const c = await ckFind(need(a, 'id'));
      if (day > today()) throw new Error("can't tick a day that hasn't happened yet");
      const added = Checklist.dayOf(c.createdAt);
      if (day < added) throw new Error('that is before ' + c.text + ' existed (added ' + added + ')');
      // ponytail: read-then-write of `done`; a tick made in the app in the same
      // instant could be lost. A server-side per-day patch if that ever bites.
      c.done = Object.assign({}, c.done);
      if (a.done === false) delete c.done[day];
      else c.done[day] = Date.now();
      await patchStore('checklist', c.id, { done: c.done });
      return (a.done === false ? 'Unticked ' : 'Ticked ') + c.text + ' for ' + day
        + (c.repeat ? ' · streak ' + Checklist.streak(c, today()) : '') + '  #' + c.id;
    },
  },
  {
    name: 'checklist_history',
    description: 'How the routines went: each one over the last N days (14 unless told otherwise) with its streak. ■ done, · missed, ○ today and not done yet, – skip day. One-offs are left out.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: '1 to 90. Defaults to 14.' },
        id: { type: 'string', description: 'Just this routine.' },
      },
    },
    async run(a) {
      const n = a.days == null ? 14 : a.days;
      if (!(Number.isInteger(n) && n >= 1 && n <= 90)) throw new Error('days must be a whole number from 1 to 90');
      const end = today();
      const rows = (await ckAll()).filter((c) => c.repeat && (!a.id || c.id === a.id));
      if (!rows.length) return a.id ? 'No routine with id ' + a.id + '.' : 'No routines on the checklist yet.';
      const mark = { done: '■', missed: '·', open: '○', off: '–' };
      const from = Checklist.shiftDay(end, 1 - n);
      let out = from + ' to ' + end + '\n' + rows.map((c) => {
        const h = Checklist.history(c, end, n);
        const done = h.filter((x) => x.state === 'done').length;
        const due = h.filter((x) => x.state !== 'off').length;
        return c.text + '  ' + h.map((x) => mark[x.state]).join('') + '  streak ' + Checklist.streak(c, end)
          + ' · ' + done + '/' + due + '  #' + c.id;
      }).join('\n');
      // Over two weeks or more, the trend: due days done, week by week.
      if (n >= 14) {
        const weeks = Checklist.buckets(rows, from, end, 'week').filter((b) => b.due)
          .map((b) => b.start + ' ' + Math.round(100 * b.done / b.due) + '% (' + b.done + '/' + b.due + ')');
        if (weeks.length) out += '\nBy week (due days done): ' + weeks.join(' · ');
      }
      return out;
    },
  },
  // -------------------------------------------------------------------- gym
  //
  // Read-only. Workouts come from the Hevy export, imported on the Gym page.
  {
    name: 'gym_summary',
    description: "Training at a glance, from workouts imported from Hevy (and any logged by hand): the last few weeks (workouts, time, which days), the last workout, the weekly streak, workouts a week year by year, and lifts trending up or down (last 4 weeks against the 8 before). Start here for 'how is my training going' or 'how often do I lift'.",
    inputSchema: { type: 'object', properties: { weeks: { type: 'number', description: 'Weeks to show, this one first. Defaults to 4.' } } },
    async run(a) {
      const n = Math.max(1, Math.min(52, Math.round(Number(a.weeks) || 4)));
      const s = await gymGet('/summary?weeks=' + n);
      if (s.corrupt) return GYM_UNREADABLE;
      if (!s.total) return GYM_HOW;
      const out = [s.total + ' workouts ' + (s.manual ? '(' + s.manual + ' added by hand)' : 'from Hevy') + ', '
        + gDate(s.first, { plain: true }) + ' – ' + gDate(s.latest, { plain: true })
        + (s.importedAt ? ' · last imported ' + gDate(iso(new Date(s.importedAt)), { short: true }) : '')];
      const L = s.last;
      if (L) {
        out.push('Last workout: ' + L.title + ' — ' + gDate(L.date) + ', ' + L.start.slice(11)
          + (L.minutes != null ? ' · ' + gHours(L.minutes) : '') + ' · ' + L.exercises + ' exercise' + (L.exercises === 1 ? '' : 's')
          + ', ' + L.sets + ' set' + (L.sets === 1 ? '' : 's') + ' (' + gAgo(L.date) + ')', '  ' + L.names.join(', '));
      }
      out.push('', 'Weeks (Mon–Sun):');
      s.weeks.forEach((w, k) => out.push('- ' + (k === 0 ? 'This week' : k === 1 ? 'Last week' : 'Week of ' + gDate(w.start, { short: true })) + ': '
        + (w.workouts ? w.workouts + ' workout' + (w.workouts === 1 ? '' : 's') + ' · ' + gHours(w.minutes) + ' · ' + w.days.map(gDow).join(', ') : 'none')));
      out.push('Streak: ' + s.streakWeeks + ' week' + (s.streakWeeks === 1 ? '' : 's') + ' in a row with at least one workout.');
      // Workouts a week, year by year: this year so far, the first from the
      // first workout.
      if (s.years && s.years.length) {
        out.push('Per week: ' + s.years.map((y) => y.year + ' ' + y.perWeek.toFixed(1)
          + (y.current || y.partial ? ' (' + [y.current ? 'so far' : '', y.partial ? 'from ' + gDate(y.from, { short: true }) : '']
            .filter(Boolean).join(', ') + ')' : '')).join(' · '));
      }
      const t = s.trending || { up: [], down: [] };
      // A percentage only where it says the same as the list it is in.
      const row = (r, sign) => {
        const k = r.from.kg > 0 || r.to.kg > 0 ? 'weight' : 'reps';
        const pct = r.pct == null || Math.sign(r.pct) !== sign ? '' : (r.pct > 0 ? '+' : '') + r.pct + '%';
        return '- ' + r.title + ': ' + gBest(r.from, k) + ' → ' + gBest(r.to, k) + ' ('
          + (r.by === 'e1rm' ? 'est. 1RM ' + gNum(r.from.e1rm) + ' → ' + gNum(r.to.e1rm) + ' kg' : 'top set') + (pct ? ', ' + pct : '') + ')';
      };
      const section = (list, label, sign) => {
        if (!list.length) return;
        out.push(label + ':');
        list.slice(0, 6).forEach((r) => out.push(row(r, sign)));
        if (list.length > 6) out.push('  … and ' + (list.length - 6) + ' more');
      };
      out.push('');
      if (!t.up.length && !t.down.length) out.push('Lifts: nothing moved more than 2.5% (last 4 weeks against the 8 before).');
      else {
        out.push('Lifts, last 4 weeks (since ' + gDate(t.since, { short: true }) + ') against the 8 before — by best est. 1RM, or top set for high-rep and bodyweight work:');
        section(t.up, 'Up', 1);
        section(t.down, 'Down', -1);
      }
      return out.join('\n');
    },
  },
  {
    name: 'list_workouts',
    description: 'Workouts imported from Hevy, newest first, with every exercise and its sets as kg×reps — "Incline Bench Press (Dumbbell): 27.5×17 (warm-up), 30×10, 30×7, 30×8" (bw = bodyweight; failure and drop sets are marked). Filter by dates, or by exercise named loosely ("bench" finds every bench press, and then only those exercises are shown).',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD, the first day to include.' },
        to: { type: 'string', description: 'YYYY-MM-DD, the last day to include.' },
        limit: { type: 'number', description: 'How many workouts. Defaults to 10, at most 50.' },
        exercise: { type: 'string', description: 'Only workouts with this exercise.' },
      },
    },
    async run(a) {
      const from = theDay(a.from, 'from'), to = theDay(a.to, 'to');
      const limit = Math.max(1, Math.min(50, Math.round(Number(a.limit) || 10)));
      const ex = a.exercise == null ? '' : String(a.exercise).trim();
      const qs = new URLSearchParams({ limit: String(limit) });
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      if (ex) qs.set('exercise', ex);
      const r = await gymGet('?' + qs.toString());
      if (r.corrupt) return GYM_UNREADABLE;
      if (!r.total) return GYM_HOW;
      const names = r.exercises || [];
      if (ex && !names.length) return 'No exercise matches “' + ex + '”. exercise_progress with a rough name, or list_workouts without a filter, shows what there is.';
      const only = ex ? new Set(names.map((t) => t.toLowerCase())) : null;
      const which = ex ? ' with ' + (names.length > 4 ? names.slice(0, 4).join(', ') + ' and ' + (names.length - 4) + ' more' : names.join(', ')) : '';
      const range = from || to ? (from && to ? ' from ' + from + ' to ' + to : from ? ' since ' + from : ' up to ' + to) : '';
      if (!r.workouts.length) return 'No workouts' + which + range + '.';
      const out = ['Showing ' + r.workouts.length + ' of ' + r.matched + ' workout' + (r.matched === 1 ? '' : 's') + which + range + ', newest first.'];
      r.workouts.forEach((w) => {
        const min = w.end ? gDays(w.start.slice(0, 10), w.end.slice(0, 10)) * 1440
          + (+w.end.slice(11, 13) * 60 + +w.end.slice(14, 16)) - (+w.start.slice(11, 13) * 60 + +w.start.slice(14, 16)) : null;
        out.push('', w.title + ' — ' + gDate(w.start.slice(0, 10)) + ', ' + w.start.slice(11)
          + (min != null && min >= 0 && min <= 1440 ? ' · ' + min + ' min' : '') + '  [' + w.id + ']');
        if (w.description) out.push('  “' + gLine(w.description) + '”');
        const shown = only ? w.exercises.filter((e) => only.has(e.title.toLowerCase())) : w.exercises;
        shown.forEach((e) => out.push('  ' + e.title + ': ' + gSets(e.sets) + (e.notes ? ' — note: ' + gLine(e.notes) : '')));
        const rest = w.exercises.length - shown.length;
        if (rest) out.push('  (+' + rest + ' other exercise' + (rest === 1 ? '' : 's') + ')');
      });
      if (r.matched > r.workouts.length) out.push('', (r.matched - r.workouts.length) + ' older not shown — raise limit, or narrow with from / to.');
      return out.join('\n');
    },
  },
  {
    name: 'exercise_progress',
    description: "One exercise over time, from Hevy: first → latest best set, personal records, best estimated 1RM, and recent sessions with every set. Name it loosely ('incline db press', 'lat pulldown') — the closest match is used, and named.",
    inputSchema: {
      type: 'object',
      required: ['exercise'],
      properties: {
        exercise: { type: 'string', description: 'The exercise, e.g. "Incline Bench Press (Dumbbell)" or just "incline bench".' },
        limit: { type: 'number', description: 'Recent sessions to list. Defaults to 8, at most 40.' },
      },
    },
    async run(a) {
      const q = need(a, 'exercise');
      const n = Math.max(1, Math.min(40, Math.round(Number(a.limit) || 8)));
      let h;
      try { h = await gymGet('/exercise?name=' + encodeURIComponent(q)); } catch (e) {
        if (/^No workouts imported yet/.test(e.message)) return GYM_HOW;
        if (/^The saved workouts could not be read/.test(e.message)) return GYM_UNREADABLE;
        if (/^No exercise matches/.test(e.message)) {
          const list = await gymGet('/exercises');
          return 'Nothing matches “' + q + '”. Done most recently: ' + list.slice(0, 15).map((x) => x.title).join(', ') + '.';
        }
        throw e;
      }
      const kind = h.kind;
      const weighted = kind === 'weight';
      const hist = h.history.filter((x) => x.best).reverse();   // oldest first
      const out = [h.title + ' — ' + h.workouts + ' session' + (h.workouts === 1 ? '' : 's') + ', '
        + gDate(h.first, { plain: true }) + ' → ' + gDate(h.last, { plain: true }) + ' (last ' + gAgo(h.last) + ')'];
      if (!h.exact) out.push('(closest match for “' + q + '”' + (h.alternatives.length ? '; also close: ' + h.alternatives.slice(0, 3).join(', ') : '') + ')');
      const metric = kind === 'time' ? 'sec' : kind === 'distance' ? 'km' : kind === 'reps' ? 'reps' : 'kg';
      if (hist.length > 1) {
        const f = hist[0], l = hist[hist.length - 1];
        const d = (l.best[metric] || 0) - (f.best[metric] || 0);
        const unit = { kg: ' kg', reps: ' reps', sec: ' s', km: ' km' }[metric];
        out.push('First → latest best set: ' + gBest(f.best, kind) + ' (' + gDate(f.date, { plain: true }) + ') → '
          + gBest(l.best, kind) + ' (' + gDate(l.date, { plain: true }) + ')'
          + (d ? ', ' + (d > 0 ? '+' : '') + gNum(d) + unit : ', same ' + (metric === 'kg' ? 'weight' : metric))
          + (weighted && f.e1rm && l.e1rm ? ' · est. 1RM ' + gNum(f.e1rm) + ' → ' + gNum(l.e1rm) + ' kg' : ''));
      }
      if (h.best) {
        out.push('Best set: ' + gBest(h.best, kind) + ' on ' + gDate(h.best.date, { plain: true })
          + (h.best1RM ? ' · best est. 1RM ' + gNum(h.best1RM.value) + ' kg on ' + gDate(h.best1RM.date, { plain: true }) : ''));
      }
      // A record is a session whose best beat every one before it.
      const prs = [];
      let top = -Infinity;
      hist.forEach((x) => { const v = x.best[metric] || 0; if (v > top) { top = v; prs.push(x); } });
      if (prs.length > 1) {
        const what = { kg: 'heavier', reps: 'more reps', sec: 'longer', km: 'further' }[metric];
        out.push('Records (' + what + ' than ever before): ' + (prs.length - 1) + ' since the first session — '
          + (prs.length > 6 ? '… ' : '') + prs.slice(-6).map((x) => gBest(x.best, kind) + ' (' + gDate(x.date, { plain: true }) + ')').join(' → '));
      }
      out.push('', 'Recent sessions, newest first:');
      h.history.slice(0, n).forEach((x) => out.push('- ' + gDate(x.date) + ' (' + x.workoutTitle + '): ' + gSets(x.sets)
        + (x.best && weighted ? ' · best ' + gBest(x.best, kind) : '')
        + (x.e1rm != null ? ' · est. 1RM ' + gNum(x.e1rm) + ' kg' : '')
        + (weighted && x.volume ? ' · volume ' + gNum(x.volume) + ' kg' : '')));
      if (h.history.length > n) out.push('… ' + (h.history.length - n) + ' earlier session' + (h.history.length - n === 1 ? '' : 's') + ' (raise limit to see them)');
      return out.join('\n');
    },
  },
  {
    name: 'log_workout',
    write: true,
    description: 'Log a workout by hand — one not tracked in Hevy, or not exported yet. Each exercise with its sets, as shorthand '
      + '"30x10, 30x8, 32.5x6" (kg × reps — the first number is always kilos; "30x10x3" is three sets of 30 kg × 10, and 3 sets of 10 at bodyweight is "bw x 10 x 3"; '
      + 'also "bw x 12", "60s", "2 min", "2 km in 12:00", "500m" (metres); w / f / d after a set for warm-up, failure, drop) '
      + 'or as a list of { kg, reps, type }. Exercise names are matched to ones already done ("incline db press" → Incline Bench Press (Dumbbell)); '
      + 'a new or unclear name is kept as written, and the answer says which. It shows on the Gym page marked as added by hand and counts like any other. '
      + 'Give the real start time and length when known: if a later Hevy import holds the same workout (one whose time overlaps this one), it replaces this copy; '
      + 'one at another time that only looks the same is left, and the import names it as a possible duplicate.',
    inputSchema: {
      type: 'object',
      required: ['exercises'],
      properties: {
        title: { type: 'string', description: 'What it was, e.g. "chest tri". Defaults to "Workout".' },
        date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
        time: { type: 'string', description: 'When it started, HH:mm (24-hour). Defaults to now minus the duration.' },
        durationMin: { type: 'number', description: 'How long it took, in minutes. Defaults to 60.' },
        notes: { type: 'string', description: 'A note on the workout as a whole.' },
        exercises: {
          type: 'array',
          description: 'In the order done.',
          items: {
            type: 'object',
            required: ['name', 'sets'],
            properties: {
              name: { type: 'string', description: 'The exercise, e.g. "Incline Bench Press (Dumbbell)" or loosely "incline db press".' },
              sets: {
                description: 'Shorthand like "30x10, 30x8, 32.5x6", or a list of sets.',
                anyOf: [
                  { type: 'string' },
                  {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        kg: { type: 'number' }, reps: { type: 'number' },
                        type: { type: 'string', enum: ['normal', 'warmup', 'failure', 'dropset'] },
                        sec: { type: 'number', description: 'For a hold or a run.' }, km: { type: 'number' },
                      },
                    },
                  },
                ],
              },
              notes: { type: 'string', description: 'A note on this exercise.' },
            },
          },
        },
      },
    },
    async run(a) {
      const date = theDate(a);
      const dur = a.durationMin == null || a.durationMin === '' ? 60 : Number(a.durationMin);
      if (!(dur >= 1 && dur <= 1440)) throw new Error('durationMin must be minutes, from 1 to 1440, got ' + JSON.stringify(a.durationMin));
      let time;
      if (a.time != null && String(a.time).trim() !== '') {
        time = gTime(a.time);
        if (!time) throw new Error('time must be HH:mm, got ' + JSON.stringify(a.time));
      } else {
        const now = new Date();
        const m = Math.max(0, now.getHours() * 60 + now.getMinutes() - Math.round(dur));
        time = g2(Math.floor(m / 60)) + ':' + g2(m % 60);
      }
      const start = date + 'T' + time;
      // The same words the server would refuse it with, before anything else.
      const ahead = GymCore.futureStart(start, today());
      if (ahead) throw new Error(ahead);
      const list = a.exercises;
      if (!Array.isArray(list) || !list.length) throw new Error('exercises is required: [{ name, sets: "30x10, 30x8" }]');

      const known = await gymGet('/exercises');
      const exercises = list.map((e, k) => {
        if (!e || typeof e !== 'object') throw new Error('exercise ' + (k + 1) + ' must be { name, sets }');
        const name = String(e.name != null ? e.name : e.title != null ? e.title : '').trim();
        if (!name) throw new Error('exercise ' + (k + 1) + ' has no name');
        const r = GymCore.resolveExercise(Array.isArray(known) ? known : [], name);
        // How it has been measured so far, when it is one already done.
        const was = r.how === 'exact' || r.how === 'match' ? known.find((x) => x.title === r.title) : null;
        return { r, title: r.title, notes: typeof e.notes === 'string' ? e.notes : '', sets: gSetsIn(e.sets, r.title, was ? was.kind : null) };
      });

      // Said twice (a retry, say) is one workout, not two.
      const day = await gymGet('?from=' + date + '&to=' + date);
      const there = day.workouts || [];
      const clash = there.find((w) => w.start === start);
      if (clash) {
        throw new Error('There is already a workout at ' + gDate(date) + ', ' + time + ': ' + clash.title + ' [' + clash.id + ']. '
          + 'Nothing was logged. If this is a different one, give it its own time.');
      }
      let r;
      try {
        r = await api('POST', '/api/gym/workout', {
          title: a.title, start, durationMin: Math.round(dur), description: a.notes,
          exercises: exercises.map((x) => ({ title: x.title, notes: x.notes, sets: x.sets })),
        });
      } catch (e) {
        if (/^no such gym endpoint/.test(e.message)) {
          throw new Error('This copy of Task Notes cannot log workouts yet. Quit and reopen the app (or update it), then try again.');
        }
        throw e;
      }
      const w = r.workout;
      const min = Math.round((Date.parse(w.end + ':00Z') - Date.parse(w.start + ':00Z')) / 60000);
      const out = ['Logged ' + w.title + ' — ' + gDate(w.start.slice(0, 10)) + ', ' + w.start.slice(11) + ' · ' + min + ' min  [' + w.id + ']'];
      if (w.description) out.push('  “' + gLine(w.description) + '”');
      // Kilos written out, so a set read otherwise than meant shows.
      w.exercises.forEach((e) => out.push('  ' + e.title + ': ' + gSets(e.sets, true) + (e.notes ? ' — note: ' + gLine(e.notes) : '')));
      const said = exercises.map((x) => x.r);
      const matched = said.filter((x) => x.how === 'match');
      if (matched.length) out.push('Matched: ' + matched.map((x) => '“' + x.given + '” → ' + x.title).join('; ') + '.');
      const fresh = said.filter((x) => x.how === 'new');
      if (fresh.length && Array.isArray(known) && known.length) out.push('New exercise' + (fresh.length === 1 ? '' : 's') + ', not done before: ' + fresh.map((x) => x.title).join(', ') + '.');
      const orList = (l) => (l.length > 1 ? l.slice(0, -1).join(', ') + ' or ' + l[l.length - 1] : l.join(''));
      said.filter((x) => x.how === 'unsure').forEach((x) => out.push('“' + x.given + '” kept as written — it may be '
        + orList(x.alternatives) + '. To file it under ' + (x.alternatives.length > 1 ? 'one of those' : 'that') + ', edit the workout on the Gym page.'));
      const twin = there.find((x) => x.title.trim().toLowerCase() === w.title.trim().toLowerCase());
      if (twin) {
        out.push('Note: ' + twin.title + ' at ' + twin.start.slice(11) + ' that day is already there' + (twin.source === 'manual' ? '' : ' (from Hevy)')
          + ' [' + twin.id + '] — if it is the same workout, delete this one on the Gym page.');
      }
      out.push('On the Gym page, marked as added by hand.');
      return out.join('\n');
    },
  },

  // -------------------------------------------------------------- nutrition
  //
  // Calories, protein and bodyweight. Nothing here deletes: an entry logged by
  // mistake is changed with nutrition_update_food_log, and removing one is
  // something you do on the Nutrition page, where it can be undone.
  {
    name: 'nutrition_today',
    description: "Today's nutrition: calories, protein, fat and carbs eaten against the targets, what is left, every logged food by meal (with ids), and today's weight. Use it for 'what have I eaten today' and 'how much protein do I have left'.",
    inputSchema: { type: 'object', properties: {} },
    async run() { return dayText(await nut('GET', '/day?date=' + today())); },
  },
  {
    name: 'nutrition_get_day',
    description: 'Nutrition for one day — totals against that day\'s targets, what is left, each meal and each logged food with its id.',
    inputSchema: { type: 'object', required: ['date'], properties: { date: { type: 'string', description: 'YYYY-MM-DD' } } },
    async run(a) { return dayText(await nut('GET', '/day?date=' + theDate(a))); },
  },
  {
    name: 'nutrition_list_foods',
    description: 'The saved food library — name, serving, calories and macros per serving, and id. Pass q to search. Values marked ≈ are typical estimates, not label values.',
    inputSchema: { type: 'object', properties: { q: { type: 'string', description: 'Search words, e.g. "amul" or "chicken".' } } },
    async run(a) {
      const { foods } = await nut('GET', '/foods' + (a.q ? '?q=' + encodeURIComponent(a.q) : ''));
      if (!foods.length) return a.q ? 'No saved food matches “' + a.q + '”.' : 'The food library is empty.';
      return foods.map((f) => '- ' + (f.estimate ? '≈ ' : '') + f.name + (f.brand && !f.name.includes(f.brand) ? ' (' + f.brand + ')' : '')
        + ' — per ' + f.servingSize + ' ' + f.servingUnit + ': ' + kcal(f.calories) + ' · ' + grams(f.protein) + ' protein · '
        + grams(f.carbs) + ' carbs · ' + grams(f.fat) + ' fat  [' + f.id + ']').join('\n');
    },
  },
  {
    name: 'nutrition_log_food',
    write: true,
    description: "Log something eaten. Name the food and the library supplies the numbers: 'two Amul protein shakes' is food \"Amul protein shake\", quantity 2; '200g chicken breast' is food \"chicken breast\", quantity 200, unit \"g\". If nothing saved matches, give calories (and protein, carbs, fat) to log it as a one-off. The numbers are copied onto the entry, so editing the saved food later never changes what was logged.",
    inputSchema: {
      type: 'object',
      properties: {
        food: { type: 'string', description: 'What was eaten, as said.' },
        foodId: { type: 'string', description: 'A saved food id, instead of food.' },
        quantity: { type: 'number', description: 'How much. Defaults to 1 serving.' },
        unit: { type: 'string', description: '"serving" (default) or the food\'s own unit — "g", "ml", "egg"…' },
        meal: { type: 'string', enum: ['breakfast', 'lunch', 'snack', 'dinner', 'other'], description: 'Defaults from the time of day.' },
        date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
        notes: { type: 'string', description: 'Preparation — "air fried", "restaurant", "with 10 g olive oil".' },
        calories: { type: 'number', description: 'Only for a one-off food with nothing saved.' },
        protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' },
        saveFood: { type: 'boolean', description: 'Save a one-off food to the library as well. Defaults to false.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const body = { date, meal: a.meal, quantity: a.quantity == null ? 1 : a.quantity, unit: a.unit, notes: a.notes };
      const f = await pickFood(a);
      if (f) body.foodId = f.id;
      else if (a.calories != null) {
        body.custom = { name: need(a, 'food'), calories: a.calories, protein: a.protein, carbs: a.carbs, fat: a.fat };
        body.save = !!a.saveFood;
        body.quantity = a.quantity == null ? 1 : a.quantity;
      } else {
        throw new Error('No saved food matches “' + a.food + '”. Give its calories (and protein, carbs, fat) to log it as a one-off, or add it with nutrition_add_food first.');
      }
      const r = await nut('POST', '/log', body);
      const e = r.entry, v = r.day;
      return 'Logged ' + e.name + ' × ' + qtyText(e) + ' to ' + Nutrition.MEAL_LABEL[e.meal].toLowerCase() + ' on ' + date
        + ' — ' + kcal(e.calories) + ' · ' + grams(e.protein) + ' protein  [' + e.id + ']'
        + (e.estimate ? '\n(≈ the saved values are a typical estimate — worth checking against the real thing)' : '')
        + '\nDay so far: ' + kcal(v.totals.calories) + ' (' + leftText(v.remaining.calories, 'kcal') + ') · '
        + grams(v.totals.protein) + ' protein (' + leftText(v.remaining.protein, 'g') + ')';
    },
  },
  {
    name: 'nutrition_copy_meal',
    write: true,
    description: "Log a meal again. With no fromDate it repeats the most recent earlier one — 'add my usual breakfast'. With fromDate it copies that day's meal. Foods still in the library are logged with their current values.",
    inputSchema: {
      type: 'object',
      required: ['meal'],
      properties: {
        meal: { type: 'string', enum: ['breakfast', 'lunch', 'snack', 'dinner', 'other'], description: 'The meal to log into.' },
        date: { type: 'string', description: 'YYYY-MM-DD to log into. Defaults to today.' },
        fromDate: { type: 'string', description: 'YYYY-MM-DD to copy from. Left out, the most recent earlier day with that meal.' },
        fromMeal: { type: 'string', enum: ['breakfast', 'lunch', 'snack', 'dinner', 'other'], description: 'Defaults to the same meal.' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const r = await nut('POST', '/copy', { toDate: date, meal: a.meal, fromDate: theDay(a.fromDate, 'fromDate') || undefined, fromMeal: a.fromMeal });
      const v = r.day;
      return 'Copied ' + r.count + ' item' + (r.count === 1 ? '' : 's') + ' from ' + r.from + ' into ' + Nutrition.MEAL_LABEL[Nutrition.theMeal(a.meal)].toLowerCase() + ' on ' + date + ':\n'
        + r.entries.map(entryText).join('\n')
        + '\nDay so far: ' + kcal(v.totals.calories) + ' (' + leftText(v.remaining.calories, 'kcal') + ') · '
        + grams(v.totals.protein) + ' protein (' + leftText(v.remaining.protein, 'g') + ')';
    },
  },
  {
    name: 'nutrition_update_food_log',
    write: true,
    description: 'Change a logged food — its quantity, unit, meal or notes. Quantity changes are worked out from the numbers the entry was logged with. Get the id from nutrition_today or nutrition_get_day.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD the entry is on. Defaults to today.' },
        quantity: { type: 'number' },
        unit: { type: 'string' },
        meal: { type: 'string', enum: ['breakfast', 'lunch', 'snack', 'dinner', 'other'] },
        notes: { type: 'string' },
      },
    },
    async run(a) {
      const date = theDate(a);
      const patch = some(pick(a, ['quantity', 'unit', 'meal', 'notes']));
      const r = await nut('PATCH', '/log?date=' + date + '&id=' + encodeURIComponent(need(a, 'id')), patch);
      const v = r.day;
      return 'Updated on ' + date + ':\n' + entryText(r.entry)
        + '\nDay now: ' + kcal(v.totals.calories) + ' (' + leftText(v.remaining.calories, 'kcal') + ') · '
        + grams(v.totals.protein) + ' protein (' + leftText(v.remaining.protein, 'g') + ')';
    },
  },
  {
    name: 'nutrition_add_food',
    write: true,
    description: 'Save a food to the library so it can be logged by name. Numbers are per serving — e.g. servingSize 200, servingUnit "ml" for a carton, or 1 "egg".',
    inputSchema: {
      type: 'object',
      required: ['name', 'calories'],
      properties: {
        name: { type: 'string' }, brand: { type: 'string' },
        servingSize: { type: 'number', description: 'Defaults to 1.' },
        servingUnit: { type: 'string', description: 'g, ml, egg, bar, cup… Defaults to "serving".' },
        calories: { type: 'number' }, protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' },
        notes: { type: 'string', description: 'Preparation or source — "label values", "homemade".' },
      },
    },
    async run(a) {
      const r = await nut('POST', '/foods', pick(a, ['name', 'brand', 'servingSize', 'servingUnit', 'calories', 'protein', 'carbs', 'fat', 'notes']));
      const f = r.food;
      return 'Saved ' + f.name + ' — per ' + f.servingSize + ' ' + f.servingUnit + ': ' + kcal(f.calories) + ' · '
        + grams(f.protein) + ' protein · ' + grams(f.carbs) + ' carbs · ' + grams(f.fat) + ' fat  [' + f.id + ']';
    },
  },
  {
    name: 'nutrition_update_food',
    write: true,
    description: 'Correct a saved food — its serving or its numbers. Takes effect for everything logged from now on; entries already logged keep their own numbers.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The food id. Or give food to find it by name.' },
        food: { type: 'string', description: 'The food, by name, if no id.' },
        name: { type: 'string', description: 'A new name.' }, brand: { type: 'string' },
        servingSize: { type: 'number' }, servingUnit: { type: 'string' },
        calories: { type: 'number' }, protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' },
        notes: { type: 'string' },
      },
    },
    async run(a) {
      const f = await pickFood({ foodId: a.id, food: a.id ? undefined : a.food });
      if (!f) throw new Error('No saved food matches “' + a.food + '”.');
      const patch = some(pick(a, ['name', 'brand', 'servingSize', 'servingUnit', 'calories', 'protein', 'carbs', 'fat', 'notes']));
      // Numbers you give are what the label says, so it is no longer a guess.
      if (['calories', 'protein', 'carbs', 'fat'].some((k) => patch[k] !== undefined)) patch.estimate = false;
      const r = await nut('PATCH', '/foods?id=' + encodeURIComponent(f.id), patch);
      const n = r.food;
      return 'Updated ' + n.name + ' — per ' + n.servingSize + ' ' + n.servingUnit + ': ' + kcal(n.calories) + ' · '
        + grams(n.protein) + ' protein · ' + grams(n.carbs) + ' carbs · ' + grams(n.fat) + ' fat  [' + n.id + ']'
        + '\nEarlier entries keep the numbers they were logged with.';
    },
  },
  {
    name: 'nutrition_log_weight',
    write: true,
    description: 'Record bodyweight in kilograms. Logging again for the same day corrects that day rather than adding a second reading.',
    inputSchema: {
      type: 'object',
      required: ['kg'],
      properties: { kg: { type: 'number' }, date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' } },
    },
    async run(a) {
      const date = theDate(a);
      const r = await nut('POST', '/weights', { date, kg: a.kg });
      const s = r.stats;
      return (r.updated ? 'Corrected ' : 'Logged ') + r.weight.kg + ' kg for ' + date + '  [' + r.weight.id + ']'
        + (s.avg7 != null ? '\n7-day average ' + s.avg7 + ' kg' : '') + (s.avg30 != null ? ' · 30-day ' + s.avg30 + ' kg' : '');
    },
  },
  {
    name: 'nutrition_get_weight_history',
    description: 'Bodyweight over time — every weigh-in with the 7-day average at that point, plus the current 7- and 30-day averages. The average is the trend; single days move with water and food.',
    inputSchema: { type: 'object', properties: { days: { type: 'number', description: 'How far back. Defaults to 30.' } } },
    async run(a) {
      const days = Math.max(1, Math.min(730, Math.round(a.days || 30)));
      const to = today();
      const r = await nut('GET', '/weights?from=' + Nutrition.shiftDay(to, -(days - 1)) + '&to=' + to);
      if (!r.trend.length) return 'No weigh-ins in the last ' + days + ' days.';
      const s = r.stats;
      return 'Last ' + days + ' days — latest ' + (s.latest ? s.latest.kg + ' kg on ' + s.latest.date : '—')
        + (s.avg7 != null ? ' · 7-day average ' + s.avg7 + ' kg' : '') + (s.avg30 != null ? ' · 30-day ' + s.avg30 + ' kg' : '') + '\n'
        + r.trend.map((x) => '- ' + x.date + '  ' + x.kg + ' kg  (7-day avg ' + x.avg7 + ')').join('\n');
    },
  },
  {
    name: 'nutrition_summary',
    description: 'Averages over a stretch of days — calories, protein, carbs, fat, bodyweight and its change, and how many days met the calorie and protein targets. Averages count only days with food logged. Defaults to the last 7 days.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'How many days, ending on `to`. Defaults to 7.' },
        to: { type: 'string', description: 'YYYY-MM-DD, the last day. Defaults to today.' },
      },
    },
    async run(a) {
      const to = theDay(a.to, 'to') || today();
      const n = Math.max(1, Math.min(366, Math.round(a.days || 7)));
      const s = await nut('GET', '/summary?from=' + Nutrition.shiftDay(to, -(n - 1)) + '&to=' + to);
      if (!s.daysLogged && !s.weight.readings) return 'Nothing logged between ' + s.from + ' and ' + s.to + '.';
      const av = s.averages;
      const w = s.weight;
      return s.from + ' – ' + s.to + ' · food logged on ' + s.daysLogged + ' of ' + s.days + ' days\n'
        + (s.daysLogged
          ? '- Calories: ' + kcal(av.calories) + '/day\n- Protein: ' + grams(av.protein) + '/day\n- Carbs: ' + grams(av.carbs)
            + '/day\n- Fat: ' + grams(av.fat) + '/day\n'
            + '- Calorie target (' + s.calorieTarget.rule + '): ' + s.calorieTarget.hit + ' / ' + s.calorieTarget.of + ' days\n'
            + '- Protein target hit: ' + s.proteinTarget.hit + ' / ' + s.proteinTarget.of + ' days\n'
          : '')
        + (w.readings
          ? '- Weight: ' + (w.change != null ? w.first.kg + ' → ' + w.last.kg + ' kg (' + (w.change > 0 ? '+' : '') + w.change + ')' : w.last.kg + ' kg')
            + ' · average ' + w.average + ' kg over ' + w.readings + ' weigh-in' + (w.readings === 1 ? '' : 's')
          : '- No weigh-ins');
    },
  },
  {
    name: 'nutrition_update_settings',
    write: true,
    description: 'Change nutrition targets or profile. New targets apply from effectiveFrom (default today) onward — earlier days keep the targets they had. Fat and carbs targets can be set to null to switch them off.',
    inputSchema: {
      type: 'object',
      properties: {
        calories: { type: 'number' }, protein: { type: 'number' },
        fat: { type: ['number', 'null'] }, carbs: { type: ['number', 'null'] },
        goal: { type: 'string', enum: ['maintain', 'cut', 'gain'] },
        weightKg: { type: 'number' }, heightCm: { type: 'number' }, age: { type: 'number' },
        effectiveFrom: { type: 'string', description: 'YYYY-MM-DD the new targets start. Defaults to today.' },
      },
    },
    async run(a) {
      const patch = some(pick(a, ['calories', 'protein', 'fat', 'carbs', 'goal', 'weightKg', 'heightCm', 'age', 'effectiveFrom']));
      const r = await nut('PATCH', '/settings', patch);
      const t = r.targets, s = r.settings;
      return 'Targets from ' + r.effectiveFrom + ': ' + kcal(t.calories) + ' · ' + grams(t.protein) + ' protein'
        + ' · fat ' + (t.fat != null ? grams(t.fat) : 'off') + ' · carbs ' + (t.carbs != null ? grams(t.carbs) : 'off')
        + '\nGoal ' + s.goal + ' · ' + s.weightKg + ' kg · ' + s.heightCm + ' cm · ' + s.age + ' years';
    },
  },
];
// Weight outlived the Nutrition page, so its two tools are offered again under
// the names a person would use; the nutrition_ ones still answer if called.
[['nutrition_log_weight', 'log_weight'], ['nutrition_get_weight_history', 'weight_history']]
  .forEach(([from, to]) => TOOLS.push(Object.assign({}, TOOLS.find((t) => t.name === from), { name: to })));

// --------------------------------------------------------------- JSON-RPC

const PROTOCOL = '2025-06-18';
const KNOWN = ['2024-11-05', '2025-03-26', '2025-06-18'];

function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
function reply(id, result) { send({ jsonrpc: '2.0', id, result }); }
function fail(id, code, message) { send({ jsonrpc: '2.0', id, error: { code, message } }); }

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;

  if (method === 'initialize') {
    const want = params && params.protocolVersion;
    const who = (params && params.clientInfo) || {};
    logEvent({
      ts: Date.now(), kind: 'connect', session: SESSION, ok: true,
      client: [who.name, who.version].filter(Boolean).join(' ') || 'unknown',
      protocol: want || null,
    });
    return reply(id, {
      protocolVersion: KNOWN.includes(want) ? want : PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'task-notes', version: '1.0.0' },
    });
  }
  if (method === 'ping') return reply(id, {});
  if (method === 'notifications/initialized' || (method || '').startsWith('notifications/')) return;

  if (method === 'tools/list') {
    return reply(id, { tools: TOOLS.filter((t) => !goneTool(t.name))
      .map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
  }

  if (method === 'tools/call') {
    const name = params && params.name;
    const started = Date.now();
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) {
      logEvent({ ts: started, kind: 'call', session: SESSION, tool: String(name), ok: false, ms: 0, err: 'unknown tool' });
      return fail(id, -32602, 'Unknown tool: ' + name);
    }
    try {
      const text = await tool.run((params && params.arguments) || {});
      logEvent({
        ts: started, kind: 'call', session: SESSION, tool: name, ok: true,
        ms: Date.now() - started, write: !!tool.write,
        // The first line of the result already says what changed, in words,
        // with the id in it. That is the audit trail.
        result: String(text).split('\n')[0].slice(0, 200),
      });
      return reply(id, { content: [{ type: 'text', text: String(text) }] });
    } catch (e) {
      logEvent({
        ts: started, kind: 'call', session: SESSION, tool: name, ok: false,
        ms: Date.now() - started, write: !!tool.write, err: String(e.message || e).slice(0, 240),
      });
      // A tool failing is a result the model should see and can act on, not a
      // protocol error — so it comes back as an errored result, not a fault.
      return reply(id, { content: [{ type: 'text', text: 'Error: ' + (e.message || String(e)) }], isError: true });
    }
  }

  if (isRequest) fail(id, -32601, 'Method not found: ' + method);
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const raw = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!raw) continue;
    let msg;
    try { msg = JSON.parse(raw); } catch { continue; }   // never crash on garbage
    Promise.resolve(handle(msg)).catch((e) => {
      if (msg && msg.id != null) fail(msg.id, -32603, e.message || String(e));
    });
  }
});
process.stdin.on('end', () => process.exit(0));
