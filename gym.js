// Gym — workouts imported from a Hevy CSV export.
//
// Hevy has no API without Pro, so the way in is the file its phone app
// exports (Profile → Settings → Export & Import Data → Export Workouts). This
// module reads that file, keeps the workouts in gym.json in the data folder,
// and answers the questions the Gym page, the Today card and Claude ask of
// them. No dependencies and no network, like the rest of the server; the
// HTTP around it lives in server.js.
//
// The file is the only source, so a re-import adds what is new, replaces what
// Hevy has since edited (renamed included), and leaves everything else alone —
// an export can be partial. It drops only a stale copy of a workout in the
// file, or, when told the file is the whole export, what the file lacks.
//
// A workout can also be typed in by hand (the Gym page, or Claude's
// log_workout). Those sit beside the imported ones, marked source "manual",
// and count everywhere an imported one does; an import that holds the same
// workout takes it over.

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'gym.json';
const file = (dir) => path.join(dir, FILE);

const NOT_HEVY = "This doesn't look like a Hevy export (no exercise_title / start_time columns)";
const LB = 0.45359237;
const MILE = 1.609344;

const round = (n, places) => {
  const f = Math.pow(10, places || 0);
  return Math.round(n * f) / f;
};
const pad = (n) => String(n).padStart(2, '0');

// ------------------------------------------------------------------- CSV

// RFC 4180, leniently: quoted fields may hold commas, doubled quotes and line
// breaks; a stray character after a closing quote is kept rather than fatal.
// Each record remembers the line it started on, so a skipped row can be named.
function csvRecords(text) {
  const out = [];
  const n = text.length;
  let i = 0;
  let line = 1;
  while (i < n) {
    const startLine = line;
    const fields = [];
    for (;;) {
      let field;
      if (text.charCodeAt(i) === 34) { // a quoted field
        i++;
        field = '';
        for (;;) {
          const q = text.indexOf('"', i);
          if (q === -1) { field += text.slice(i); i = n; break; }
          field += text.slice(i, q);
          i = q + 1;
          if (text.charCodeAt(i) === 34) { field += '"'; i++; continue; }
          break;
        }
        const breaks = field.match(/\r\n|\r|\n/g);
        if (breaks) line += breaks.length;
        while (i < n) {
          const c = text.charCodeAt(i);
          if (c === 44 || c === 10 || c === 13) break;
          field += text[i++];
        }
      } else {
        let j = i;
        while (j < n) {
          const c = text.charCodeAt(j);
          if (c === 44 || c === 10 || c === 13) break;
          j++;
        }
        field = text.slice(i, j);
        i = j;
      }
      fields.push(field);
      if (i >= n) break;
      const c = text.charCodeAt(i);
      if (c === 44) {
        i++;
        if (i >= n) { fields.push(''); break; }
        continue;
      }
      i += c === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
      line++;
      break;
    }
    out.push({ fields, line: startLine });
  }
  return out;
}

// ----------------------------------------------------------------- times

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
  'august', 'september', 'october', 'november', 'december'];
function monthNo(word) {
  const w = String(word || '').toLowerCase().replace(/\.$/, '');
  if (w.length < 3) return 0;
  const k = MONTHS.findIndex((m) => m.startsWith(w));
  return k + 1;
}
function wall(Y, Mo, D, h, mi) {
  const t = Date.UTC(Y, Mo - 1, D, h, mi);
  const d = new Date(t);
  if (!(Y >= 1970 && Y <= 2200) || d.getUTCFullYear() !== Y || d.getUTCMonth() !== Mo - 1 || d.getUTCDate() !== D) return null;
  if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59)) return null;
  return Y + '-' + pad(Mo) + '-' + pad(D) + 'T' + pad(h) + ':' + pad(mi);
}
function hour12(h, ap) {
  if (!ap) return h;
  if (h < 1 || h > 12) return -1;
  const pm = /^p/i.test(ap);
  return pm ? (h === 12 ? 12 : h + 12) : (h === 12 ? 0 : h);
}

const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)? ?(Z|[+-]\d{2}:?\d{2})?$/i;
const TIME = '(?:,? (?:at )?(\\d{1,2})[:.](\\d{2})(?:[:.](\\d{2}))? ?([ap]\\.?m\\.?)?)?';
// 16 Dec 2026, 18:34 · 16 Dec 2026, 6:34 PM · 16 December 2026 18:34
const DAY_FIRST = new RegExp('^(\\d{1,2})(?:st|nd|rd|th)? ([A-Za-z]+\\.?),? (\\d{4})' + TIME + '$', 'i');
// Dec 16, 2026, 6:34 PM · December 16 2026 18:34
const MONTH_FIRST = new RegExp('^([A-Za-z]+\\.?) (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})' + TIME + '$', 'i');

// A start or end time as local wall-clock "YYYY-MM-DDTHH:MM", or null.
// Hevy writes the phone's own format with no time zone, which is already the
// wall clock; an ISO time with an offset is moved to this Mac's.
function parseWhen(raw) {
  const s = String(raw == null ? '' : raw).replace(/[\s\u00a0\u202f\u2009]+/g, ' ').trim();
  if (!s) return null;
  let m = ISO.exec(s);
  if (m) {
    const Y = +m[1], Mo = +m[2], D = +m[3], h = +(m[4] || 0), mi = +(m[5] || 0), sec = +(m[6] || 0);
    if (!wall(Y, Mo, D, h, mi)) return null;
    if (!m[7]) return wall(Y, Mo, D, h, mi);
    const tz = m[7].toUpperCase();
    let off = 0;
    if (tz !== 'Z') {
      const t = tz.replace(':', '');
      off = (t[0] === '-' ? -1 : 1) * (+t.slice(1, 3) * 60 + +t.slice(3, 5));
    }
    const d = new Date(Date.UTC(Y, Mo - 1, D, h, mi, sec) - off * 60000);
    return wall(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes());
  }
  let Y, Mo, D, h, mi, ap;
  m = DAY_FIRST.exec(s);
  if (m) { D = +m[1]; Mo = monthNo(m[2]); Y = +m[3]; h = m[4]; mi = m[5]; ap = m[7]; }
  else {
    m = MONTH_FIRST.exec(s);
    if (!m) return null;
    Mo = monthNo(m[1]); D = +m[2]; Y = +m[3]; h = m[4]; mi = m[5]; ap = m[7];
  }
  if (!Mo) return null;
  if (h == null) { if (ap) return null; h = 0; mi = 0; }
  const H = hour12(+h, ap);
  if (H < 0) return null;
  return wall(Y, Mo, D, H, +mi);
}

// ---------------------------------------------------------------- import

function num(v) {
  let s = String(v == null ? '' : v).trim();
  if (!s) return null;
  if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');   // a decimal comma
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
const KNOWN_TYPES = ['normal', 'warmup', 'failure', 'dropset'];
function setType(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return 'normal';
  const low = s.toLowerCase().replace(/[\s_-]/g, '');
  if (low === 'warmup') return 'warmup';
  if (low === 'drop' || low === 'dropset') return 'dropset';
  return KNOWN_TYPES.includes(low) ? low : s;
}
// A workout is its start: renaming it in Hevy must not make it a new one. Only
// when two workouts in a file start in the same minute does the title tell
// them apart.
function workoutId(start, title) {
  return 'w_' + crypto.createHash('sha1').update(title == null ? start : start + '|' + title).digest('hex').slice(0, 12);
}
// One typed in rather than imported (see "by hand" below).
const isManual = (w) => !!w && w.source === 'manual';

// parseHevyCsv(text) → { workouts, skipped: [{ line, reason }], rows }
// Throws a plain-words Error for a file that is not a Hevy export at all.
function parseHevyCsv(text) {
  let src = String(text == null ? '' : text);
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  if (!src.trim()) throw new Error('That file is empty.');
  const recs = csvRecords(src);
  const blank = (r) => r.fields.length === 1 && r.fields[0].trim() === '';
  let h = 0;
  while (h < recs.length && blank(recs[h])) h++;
  const head = recs[h] ? recs[h].fields : [];
  const col = {};
  head.forEach((name, k) => {
    const key = String(name).replace(/^\ufeff/, '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (key && col[key] == null) col[key] = k;
  });
  if (col.exercise_title == null || col.start_time == null) throw new Error(NOT_HEVY);
  const has = (k) => col[k] != null;
  const get = (rec, k) => (col[k] == null || rec.fields[col[k]] == null ? '' : rec.fields[col[k]]);

  const kgOf = (rec) => {
    if (has('weight_kg')) {
      const kg = num(get(rec, 'weight_kg'));
      if (kg != null || !has('weight_lbs')) return kg;
    }
    const lb = num(get(rec, 'weight_lbs'));
    return lb == null ? null : round(lb * LB, 1);
  };
  const kmOf = (rec) => {
    if (has('distance_km')) {
      const km = num(get(rec, 'distance_km'));
      if (km != null || !has('distance_miles')) return km;
    }
    const mi = num(get(rec, 'distance_miles'));
    return mi == null ? null : round(mi * MILE, 2);
  };

  // Every set of a workout repeats its start and end, so each is read once.
  const seenWhen = new Map();
  const when = (raw) => {
    if (!seenWhen.has(raw)) seenWhen.set(raw, parseWhen(raw));
    return seenWhen.get(raw);
  };

  const byKey = new Map();
  const skipped = [];
  let rows = 0;
  for (let r = h + 1; r < recs.length; r++) {
    const rec = recs[r];
    if (blank(rec)) continue;
    rows++;
    const rawStart = get(rec, 'start_time');
    const start = when(rawStart);
    if (!start) {
      skipped.push({ line: rec.line, reason: rawStart.trim() ? 'start time not understood: "' + rawStart.trim().slice(0, 40) + '"' : 'no start time' });
      continue;
    }
    const exTitle = get(rec, 'exercise_title').trim();
    if (!exTitle) { skipped.push({ line: rec.line, reason: 'no exercise name' }); continue; }
    const title = get(rec, 'title');
    const key = start + '|' + title;
    let w = byKey.get(key);
    if (!w) {
      w = { title, start, end: null, description: '', exercises: [], cur: null, lastIdx: null };
      byKey.set(key, w);
    }
    if (!w.end) w.end = when(get(rec, 'end_time'));
    const desc = get(rec, 'description');
    if (!w.description && desc) w.description = desc;

    const idxRaw = num(get(rec, 'set_index'));
    const idx = idxRaw == null ? null : Math.round(idxRaw);
    // A new block when the exercise changes, or when the set numbers start
    // over — the same exercise done twice in one workout.
    let ex = w.cur;
    if (!ex || ex.title !== exTitle || (idx != null && w.lastIdx != null && idx <= w.lastIdx)) {
      const ss = get(rec, 'superset_id').trim();
      ex = { title: exTitle, notes: '', superset: ss === '' ? null : (num(ss) != null ? num(ss) : ss), sets: [] };
      w.exercises.push(ex);
      w.cur = ex;
    }
    const notes = get(rec, 'exercise_notes');
    if (!ex.notes && notes) ex.notes = notes;
    w.lastIdx = idx;
    const reps = num(get(rec, 'reps'));
    ex.sets.push({
      i: idx == null ? ex.sets.length : idx,
      type: setType(get(rec, 'set_type')),
      kg: kgOf(rec),
      reps: reps == null ? null : (Number.isInteger(reps) ? reps : round(reps, 2)),
      km: kmOf(rec),
      sec: num(get(rec, 'duration_seconds')),
      rpe: num(get(rec, 'rpe')),
    });
  }
  const perStart = new Map();
  byKey.forEach((w) => perStart.set(w.start, (perStart.get(w.start) || 0) + 1));
  const workouts = sortNewest([...byKey.values()].map((w) => ({
    id: workoutId(w.start, perStart.get(w.start) > 1 ? w.title : null),
    title: w.title, start: w.start, end: w.end, description: w.description,
    exercises: w.exercises,
  })));
  return { workouts, skipped, rows };
}

function sortNewest(list) {
  return list.sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : (a.title < b.title ? -1 : a.title > b.title ? 1 : 0)));
}

// Key order differs between a workout parsed now and one read back from disk
// in principle, so "the same" is decided on sorted keys.
function canon(o) {
  if (o === null || typeof o !== 'object') return JSON.stringify(o);
  if (Array.isArray(o)) return '[' + o.map(canon).join(',') + ']';
  return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}';
}

// Which workout already here one in the file is, in this order:
//  1. the same id;
//  2. the same start: renamed or edited in Hevy. When two here share that
//     minute, the same title, then the same sets, then the one left over;
//  3. the same end and the very same sets: its start time was moved.
//  4. a workout added by hand whose time overlaps it: the same session, typed
//     in before the export with its times a few minutes out (no one does two
//     workouts at once). With an end missing on either side, a start within
//     30 minutes. Where several overlap, the same title first, then the most
//     time in common.
// A match keeps the id it has here and takes the file's content — updated if
// anything differs, else unchanged. Anything else in the file is added. A
// workout added by hand that the file holds becomes Hevy's, id and all: it is
// no longer one typed in.
//
// One added by hand that only looks like one the file adds — the same day, and
// the same title or the same exercises, at another time — is left alone but
// named in possibleDuplicates, so whoever imported can be asked.
//
// Nothing is removed for being absent, since an export can be partial. The
// one exception is an exact copy (the same sets, at the same start or end) of
// a workout in the file: the stale half of a rename or a moved start, left by
// an earlier import. With { replace: true } the file is the whole history of
// what is in Hevy, and whatever of that it lacks goes — but not a workout
// added by hand, which was never Hevy's to drop.
function mergeWorkouts(existing, incoming, opts) {
  const replace = !!(opts && opts.replace);
  const unique = (list) => {
    const ids = new Set();
    return (Array.isArray(list) ? list : []).filter((w) => w && w.id && !ids.has(w.id) && ids.add(w.id));
  };
  const old = unique(existing), inc = unique(incoming);
  const setsKey = new Map();
  const setsOf = (w) => { if (!setsKey.has(w)) setsKey.set(w, canon(w.exercises)); return setsKey.get(w); };
  const mine = new Map();    // a workout in the file → the one here it is
  const taken = new Set();   // workouts here already matched
  const pair = (w, o) => { mine.set(w, o); taken.add(o); };

  const byId = new Map(old.map((o) => [o.id, o]));
  inc.forEach((w) => { const o = byId.get(w.id); if (o && !taken.has(o)) pair(w, o); });

  const group = (list, keep) => {
    const m = new Map();
    list.forEach((w) => { if (keep(w)) { if (!m.has(w.start)) m.set(w.start, []); m.get(w.start).push(w); } });
    return m;
  };
  const oldAt = group(old, (o) => !taken.has(o));
  group(inc, (w) => !mine.has(w)).forEach((ws, start) => {
    const os = oldAt.get(start);
    if (!os) return;
    [(w, o) => w.title === o.title, (w, o) => setsOf(w) === setsOf(o)].forEach((same) => ws.forEach((w) => {
      if (mine.has(w)) return;
      const o = os.find((x) => !taken.has(x) && same(w, x));
      if (o) pair(w, o);
    }));
    const wl = ws.filter((w) => !mine.has(w)), ol = os.filter((o) => !taken.has(o));
    if (wl.length === 1 && ol.length === 1) pair(wl[0], ol[0]);
  });

  inc.forEach((w) => {
    if (mine.has(w) || !w.end) return;
    const o = old.find((x) => !taken.has(x) && x.end === w.end && setsOf(x) === setsOf(w));
    if (o) pair(w, o);
  });

  const sameTitle = (w, o) => exKey(w.title) === exKey(o.title);
  const near = [];
  old.forEach((o) => {
    if (!isManual(o) || taken.has(o)) return;
    inc.forEach((w) => {
      if (mine.has(w)) return;
      const t = together(w, o);
      if (t > 0) near.push({ w, o, t, same: sameTitle(w, o) });
    });
  });
  near.sort((a, b) => (b.same - a.same) || (b.t - a.t));
  near.forEach(({ w, o }) => { if (!mine.has(w) && !taken.has(o)) pair(w, o); });

  let added = 0, updated = 0, unchanged = 0, removed = 0;
  const out = [];
  inc.forEach((w) => {
    const o = mine.get(w);
    if (!o) { added++; out.push(w); return; }
    const next = w.id === o.id || isManual(o) ? w : Object.assign({}, w, { id: o.id });
    if (canon(next) === canon(o)) { unchanged++; out.push(o); } else { updated++; out.push(next); }
  });
  const copyOf = (o, w) => (o.start === w.start || (!!o.end && o.end === w.end)) && setsOf(o) === setsOf(w);
  const handKept = [];
  old.forEach((o) => {
    if (taken.has(o)) return;
    if ((replace && !isManual(o)) || inc.some((w) => copyOf(o, w))) { removed++; return; }
    out.push(o);
    if (isManual(o)) handKept.push(o);
  });

  // Only against what this import brings in (added, or taken over from one
  // typed in): one already imported before was there to see when this was
  // typed in, and asking again on every import would only nag.
  const exNames = (w) => [...new Set(w.exercises.map((e) => exKey(e.title)))].sort().join('|');
  const possibleDuplicates = [];
  handKept.forEach((o) => inc.forEach((w) => {
    const m = mine.get(w);
    if ((m && !isManual(m)) || dateOf(w) !== dateOf(o)) return;
    if (!sameTitle(w, o) && exNames(w) !== exNames(o) && !(together(w, o) > 0)) return;
    possibleDuplicates.push({
      manualId: o.id, hevyId: w.id, date: dateOf(o),
      manualTitle: o.title, manualStart: o.start, hevyTitle: w.title, hevyStart: w.start,
    });
  }));
  return { workouts: sortNewest(out), added, updated, unchanged, removed, possibleDuplicates };
}

// How much two workouts share in time, in minutes; 0 or less is none. A
// workout with no length is its own minute. With an end missing on either
// side, a start within 30 minutes counts as a little.
function together(a, b) {
  const s1 = minuteOf(a.start), s2 = minuteOf(b.start);
  const e1 = endMinute(a, s1), e2 = endMinute(b, s2);
  if (e1 == null || e2 == null) return 30 - Math.abs(s1 - s2) + 0.5;
  return Math.min(e1, e2) - Math.max(s1, s2);
}
function endMinute(w, s) {
  if (!w.end || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(w.end)) return null;
  const e = minuteOf(w.end);
  return e > s ? e : e === s ? s + 1 : null;
}

// ---------------------------------------------------------------- storage

const EMPTY = () => ({ v: 1, source: 'hevy', importedAt: null, workouts: [] });
function validWorkout(w) {
  return w && typeof w === 'object' && typeof w.id === 'string' && typeof w.start === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(w.start) && Array.isArray(w.exercises);
}

// A missing file is simply no workouts yet. A file that will not parse also
// reads as empty — never a crash — and says so with `corrupt`, so the next
// write can set it aside instead of over it.
function readGym(dir) {
  let raw;
  try { raw = fs.readFileSync(file(dir), 'utf8'); } catch { return EMPTY(); }
  let v;
  try { v = JSON.parse(raw); } catch { v = null; }
  if (!v || typeof v !== 'object' || Array.isArray(v) || !Array.isArray(v.workouts)) {
    return Object.assign(EMPTY(), { corrupt: true });
  }
  return {
    v: 1, source: v.source || 'hevy',
    importedAt: typeof v.importedAt === 'number' ? v.importedAt : null,
    workouts: sortNewest(v.workouts.filter(validWorkout)),
  };
}

// Two-space JSON like every other store, except that each set is one compact
// line: two years of training is thousands of sets, and nine lines apiece
// made the file far bigger and its git history unreadable. A set stands in as
// a numbered placeholder while the rest is indented; only a line holding
// nothing but a placeholder is swapped back, so no text in a title or a note
// can be mistaken for one.
function serialize(data) {
  const sets = [];
  const json = JSON.stringify(data, (k, v) => {
    if (k === 'sets' && Array.isArray(v)) return v.map((s) => { sets.push(s); return '\u0000' + (sets.length - 1); });
    return v;
  }, 2);
  return json.replace(/^(\s*)"\\u0000(\d+)"(,?)$/gm, (_, ind, n, comma) => ind + JSON.stringify(sets[+n]) + comma) + '\n';
}

function writeGym(dir, data) {
  const f = file(dir);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(f) && readGym(dir).corrupt) {
    fs.renameSync(f, f + '.bad-' + Date.now());
  }
  // importedAt is when Hevy was last imported. A write that is not an import
  // passes the one it read — null when there has never been one — and keeps it.
  const at = data && data.importedAt;
  const out = {
    v: 1, source: (data && data.source) || 'hevy',
    importedAt: typeof at === 'number' && at > 0 ? at : at === null ? null : Date.now(),
    workouts: sortNewest(((data && data.workouts) || []).slice()),
  };
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, serialize(out));
  fs.renameSync(tmp, f);
  return out;
}

// ---------------------------------------------------------------- numbers

const isWork = (s) => s && s.type !== 'warmup';

// Heaviest working set; a tie goes to more reps — which also makes it the
// right answer for bodyweight work. Past that, a run or a row is better for
// going further, then for the faster pace (the same distance in less time);
// a timed hold, for lasting longer.
function better(a, b) {
  if (!b) return true;
  const kg = (a.kg || 0) - (b.kg || 0), reps = (a.reps || 0) - (b.reps || 0);
  if (kg) return kg > 0;
  if (reps) return reps > 0;
  const kmA = a.km || 0, kmB = b.km || 0;
  if (kmA > 0 || kmB > 0) {
    if (kmA !== kmB) return kmA > kmB;
    return a.sec > 0 && b.sec > 0 && a.sec < b.sec;
  }
  return (a.sec || 0) > (b.sec || 0);
}
function bestSet(sets) {
  let best = null;
  (sets || []).forEach((s) => { if (isWork(s) && better(s, best)) best = s; });
  return best;
}

// Epley. Past 12 reps it says more about endurance than strength, so none.
function est1RM(kg, reps) {
  if (!(kg > 0) || !(reps >= 1 && reps <= 12)) return null;
  return reps === 1 ? kg : round(kg * (1 + reps / 30), 1);
}
// The best estimate from the session's straight sets (drop sets are the tail
// end of one, and estimate low). When the heavy work was all high-rep, the
// estimate from a lighter set would come out below a weight actually lifted:
// then there is no meaningful estimate, and it says so (null).
function maxE1RM(sets) {
  let best = null;
  (sets || []).forEach((s) => {
    if (!isWork(s) || s.type === 'dropset') return;
    const e = est1RM(s.kg, s.reps);
    if (e != null && (best == null || e > best)) best = e;
  });
  const top = bestSet(sets);
  if (best != null && top && top.kg > best) return null;
  return best;
}
function volume(sets) {
  let v = 0;
  (sets || []).forEach((s) => { if (isWork(s)) v += (s.kg || 0) * (s.reps || 0); });
  return round(v, 1);
}

const minuteOf = (t) => Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10), +t.slice(11, 13), +t.slice(14, 16)) / 60000;
function durationMin(w) {
  if (!w || !w.start || !w.end) return null;
  const d = minuteOf(w.end) - minuteOf(w.start);
  return d >= 0 && d <= 24 * 60 ? Math.round(d) : null;
}

// What an exercise is measured in, for showing it: kilos, reps, time or distance.
function kindOf(sets) {
  const ss = sets || [];
  if (ss.some((s) => s.kg > 0)) return 'weight';
  if (ss.some((s) => s.reps > 0)) return 'reps';
  if (ss.some((s) => s.km > 0)) return 'distance';   // a run has a time too; how far is what it is measured in
  if (ss.some((s) => s.sec > 0)) return 'time';
  return 'weight';
}

// ------------------------------------------------------------------ dates

const dateOf = (w) => w.start.slice(0, 10);
const dayNo = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;
const fromDayNo = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const addDays = (d, k) => fromDayNo(dayNo(d) + k);
function mondayOf(d) {
  const n = dayNo(d);
  return fromDayNo(n - ((new Date(n * 86400000).getUTCDay() + 6) % 7));
}
function localToday() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

// The Monday-to-Sunday week holding dateISO.
function weekOf(workouts, dateISO) {
  const start = mondayOf(isDate(dateISO) ? dateISO : localToday());
  const end = addDays(start, 6);
  const ws = (workouts || []).filter((w) => { const d = dateOf(w); return d >= start && d <= end; });
  return {
    start, end, workouts: ws.length,
    minutes: ws.reduce((t, w) => t + (durationMin(w) || 0), 0),
    days: [...new Set(ws.map(dateOf))].sort(),
  };
}

// One workout, without its sets.
function summarizeWorkout(w) {
  if (!w) return null;
  const sets = w.exercises.reduce((t, e) => t + e.sets.length, 0);
  const names = [...new Set(w.exercises.map((e) => e.title))];
  return {
    id: w.id, source: w.source || 'hevy', title: w.title, date: dateOf(w), start: w.start, end: w.end,
    // Distinct exercises, as the Gym page and the Today card count them: one
    // done in two blocks is still one.
    minutes: durationMin(w), exercises: names.length, sets,
    volume: round(w.exercises.reduce((t, e) => t + volume(e.sets), 0), 1),
    names,
  };
}

// ------------------------------------------------------------- exercises

const exKey = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
const ALIAS = Object.assign(Object.create(null), { db: 'dumbbell', dbs: 'dumbbell', bb: 'barbell', kb: 'kettlebell', ez: 'ez',
  ohp: 'overhead press', rdl: 'romanian deadlift', bw: 'bodyweight', pullup: 'pull up', chinup: 'chin up', pushup: 'push up',
  situp: 'sit up', flye: 'fly', calve: 'calf' });
// A word as both sides are compared: plural cut back to singular, so "pull
// ups" is Pull Up, "presses" press, "crunches" crunch, "flies" fly.
function stem(w) {
  if (w.length < 3 || /\d/.test(w) || /(ss|us|is)$/.test(w)) return w;
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (/(ss|ch|sh|x)es$/.test(w)) return w.slice(0, -2);
  return w.endsWith('s') ? w.slice(0, -1) : w;
}
const words = (s) => exKey(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
  .map((w) => ALIAS[w] || ALIAS[stem(w)] || stem(w)).join(' ').split(' ').filter(Boolean);
function nearWord(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}
// How well a query names a title: 0 is not at all. Every word has to be found
// in the title — whole, as a prefix, or one typo away. A word split in two
// on one side and not the other still counts as whole: "lat pull down" is
// Lat Pulldown, "tbar row" T-Bar Row.
function matchScore(query, title) {
  const q = words(query), t = words(title);
  if (!q.length) return 0;
  const joined = t.slice(1).map((x, k) => t[k] + x);
  const said = [];   // the query as the title spells it, for the bonuses below
  let score = 0;
  for (let k = 0; k < q.length; k++) {
    const w = q[k], two = k + 1 < q.length ? w + q[k + 1] : null;
    if (t.includes(w)) { score += 2; said.push(w); }
    else if (two && t.includes(two)) { score += 4; said.push(two); k++; }
    else if (joined.includes(w)) { score += 2; said.push(w); }
    else if (w.length >= 3 && t.some((x) => x.startsWith(w))) { score += 1.5; said.push(w); }
    else if (t.some((x) => nearWord(w, x))) { score += 1; said.push(w); }
    else return 0;
  }
  if (t.join(' ').includes(said.join(' '))) score += 1;
  if (said.every((w, k) => t[k] === w)) score += 0.5;   // "bench press" is Bench Press, not Incline Bench Press
  return score - Math.max(0, t.length - said.length) * 0.1;   // fewer extra words is closer
}

// Per exercise, most recently used first.
function exerciseList(workouts) {
  const map = new Map();
  sortNewest((workouts || []).slice()).forEach((w) => {
    const date = dateOf(w);
    const here = new Map();
    w.exercises.forEach((e) => {
      const k = exKey(e.title);
      if (!here.has(k)) here.set(k, { title: e.title, sets: [] });
      here.get(k).sets.push(...e.sets);
    });
    here.forEach((x, k) => {
      let a = map.get(k);
      if (!a) {
        a = { title: x.title, workouts: 0, sets: 0, first: date, last: date, kind: 'weight',
          best: null, best1RM: null, trend: [], all: [] };
        map.set(k, a);
      }
      a.workouts++;
      a.sets += x.sets.length;
      a.first = date;
      a.all.push(...x.sets);
      // Walking newest to oldest, so a tie moves the record to when it was
      // first done.
      const b = bestSet(x.sets);
      if (b && (!a.best || !better(a.best, b))) a.best = { kg: b.kg, reps: b.reps, sec: b.sec, km: b.km, date };
      const e1 = maxE1RM(x.sets);
      if (e1 != null && (!a.best1RM || e1 >= a.best1RM.value)) a.best1RM = { value: e1, date };
      a.trend.push({ date, kg: b ? b.kg : null, reps: b ? b.reps : null, e1rm: e1, volume: volume(x.sets) });
    });
  });
  return [...map.values()].map((a) => {
    a.trend.reverse();
    a.kind = kindOf(a.all);
    delete a.all;
    return a;
  }).sort((x, y) => (x.last < y.last ? 1 : x.last > y.last ? -1 : 0));
}

// The exercise a name means: the same title ignoring case, or else the closest
// one — ties to the one done most often, then most recently.
function matchExercise(list, name) {
  const q = exKey(name);
  if (!q) return null;
  const exact = list.find((x) => exKey(x.title) === q);
  if (exact) return { title: exact.title, exact: true, alternatives: [] };
  // A small nudge toward what is actually done: "curl" is the curl done a
  // hundred times, not the one done once.
  const scored = list.map((x) => {
    const s = matchScore(name, x.title);
    return { x, s: s > 0 ? s + 0.05 * Math.log2(1 + (x.workouts || 0)) : 0 };
  }).filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || b.x.workouts - a.x.workouts || (a.x.last < b.x.last ? 1 : -1));
  if (!scored.length) return null;
  return { title: scored[0].x.title, exact: false, alternatives: scored.slice(1, 6).map((r) => r.x.title) };
}

// Every time an exercise was done, newest first.
function exerciseHistory(workouts, name) {
  const list = exerciseList(workouts);
  const m = matchExercise(list, name);
  if (!m) {
    return null;
  }
  const k = exKey(m.title);
  const ex = list.find((x) => exKey(x.title) === k);
  const history = [];
  sortNewest((workouts || []).slice()).forEach((w) => {
    const sets = [];
    w.exercises.forEach((e) => { if (exKey(e.title) === k) sets.push(...e.sets); });
    if (!sets.length) return;
    const b = bestSet(sets);
    history.push({
      date: dateOf(w), workoutId: w.id, workoutTitle: w.title, sets,
      best: b ? Object.assign({}, b) : null, e1rm: maxE1RM(sets), volume: volume(sets),
    });
  });
  return {
    title: m.title, query: String(name), exact: m.exact, alternatives: m.alternatives,
    kind: ex.kind, workouts: ex.workouts, first: ex.first, last: ex.last, best: ex.best, best1RM: ex.best1RM,
    history,
  };
}

// The titles an exercise filter means. Every exercise whose name holds all
// the words (so "bench" is every bench press), or else the closest single one.
function exerciseFilter(workouts, q) {
  const list = exerciseList(workouts);
  const key = exKey(q);
  const exact = list.filter((x) => exKey(x.title) === key);
  if (exact.length) return new Set(exact.map((x) => exKey(x.title)));
  const hits = list.filter((x) => matchScore(q, x.title) >= words(q).length * 1.5);
  if (hits.length) return new Set(hits.map((x) => exKey(x.title)));
  const m = matchExercise(list, q);
  return new Set(m ? [exKey(m.title)] : []);
}

// GET /api/gym with from / to / exercise / limit.
function filterWorkouts(workouts, opts) {
  const o = opts || {};
  let list = (workouts || []).slice();
  if (isDate(o.from)) list = list.filter((w) => dateOf(w) >= o.from);
  if (isDate(o.to)) list = list.filter((w) => dateOf(w) <= o.to);
  let titles = null;
  if (o.exercise && String(o.exercise).trim()) {
    const keys = exerciseFilter(workouts, o.exercise);
    list = list.filter((w) => w.exercises.some((e) => keys.has(exKey(e.title))));
    titles = [...new Set((workouts || []).flatMap((w) => w.exercises.filter((e) => keys.has(exKey(e.title))).map((e) => e.title)))];
  }
  const matched = list.length;
  const limit = Number(o.limit);
  if (limit > 0) list = list.slice(0, Math.floor(limit));
  return { workouts: list, matched, exercises: titles };
}

// ---------------------------------------------------------------- summary

// The working set with the highest estimated 1RM, or null when none has one
// (only high-rep, bodyweight or timed sets).
function e1RMSet(sets) {
  let best = null, value = null;
  (sets || []).forEach((s) => {
    if (!isWork(s)) return;
    const e = est1RM(s.kg, s.reps);
    if (e != null && (value == null || e > value)) { best = s; value = e; }
  });
  return best ? { set: best, value } : null;
}

// Which lifts moved: the last four weeks against the eight before them. On
// estimated 1RM where both have one, so 72.5×12 → 80×5 is not called
// progress; otherwise on the top set — heavier, or as heavy for more reps.
// A change under 2.5% is noise. Down needs two recent sessions: one light day
// is not a trend.
function trends(workouts, opts) {
  const o = opts || {};
  const today = isDate(o.today) ? o.today : localToday();
  const recentFrom = addDays(today, -7 * (o.recentWeeks || 4) + 1);
  const baseFrom = addDays(recentFrom, -7 * (o.baseWeeks || 8));
  const per = new Map();
  (workouts || []).forEach((w) => {
    const d = dateOf(w);
    if (d < baseFrom || d > today) return;
    const recent = d >= recentFrom;
    w.exercises.forEach((e) => {
      const k = exKey(e.title);
      if (!per.has(k)) per.set(k, { title: e.title, last: d, recent: [], base: [], rs: new Set() });
      const p = per.get(k);
      if (d > p.last) { p.last = d; p.title = e.title; }
      (recent ? p.recent : p.base).push(...e.sets);
      if (recent) p.rs.add(w.id);
    });
  });
  const up = [], down = [];
  const pctOf = (a, b) => (a > 0 ? round(((b - a) / a) * 100, 1) : null);
  per.forEach((p) => {
    const ea = e1RMSet(p.base), eb = e1RMSet(p.recent);
    let a, b, by, pct, dir;
    if (ea && eb) {
      a = ea.set; b = eb.set; by = 'e1rm';
      pct = pctOf(ea.value, eb.value);
      dir = pct >= 2.5 ? 1 : pct <= -2.5 ? -1 : 0;
    } else {
      a = bestSet(p.base); b = bestSet(p.recent); by = 'top';
      if (!a || !b) return;
      const kgA = a.kg || 0, kgB = b.kg || 0, rA = a.reps || 0, rB = b.reps || 0;
      dir = kgB > kgA || (kgB === kgA && rB > rA) ? 1 : kgB < kgA || (kgB === kgA && rB < rA) ? -1 : 0;
      // The change in whatever decided it: kilos when they differ, else reps.
      // Bodyweight to weighted (or back) has no percentage worth a number.
      pct = kgA === kgB ? pctOf(rA, rB) : kgA > 0 && kgB > 0 ? pctOf(kgA, kgB) : null;
    }
    const row = {
      title: p.title, by,
      from: { kg: a.kg, reps: a.reps, e1rm: est1RM(a.kg, a.reps) },
      to: { kg: b.kg, reps: b.reps, e1rm: est1RM(b.kg, b.reps) },
      pct, sessions: p.rs.size, last: p.last,
    };
    if (dir > 0) up.push(row);
    else if (dir < 0 && p.rs.size >= 2) down.push(row);
  });
  const size = (r) => Math.abs(r.pct || 0);
  up.sort((x, y) => size(y) - size(x));
  down.sort((x, y) => size(y) - size(x));
  return { since: recentFrom, against: baseFrom, up, down };
}

// The last few weeks (this one first), the last workout, the streak.
function summary(workouts, opts) {
  const o = opts || {};
  const ws = sortNewest((workouts || []).slice());
  const today = isDate(o.today) ? o.today : localToday();
  const n = Math.max(1, Math.min(104, Math.floor(Number(o.weeks) || 4)));
  const byWeek = new Map();
  ws.forEach((w) => {
    const m = mondayOf(dateOf(w));
    if (!byWeek.has(m)) byWeek.set(m, []);
    byWeek.get(m).push(w);
  });
  const thisMonday = mondayOf(today);
  const weeks = [];
  for (let k = 0; k < n; k++) {
    const start = addDays(thisMonday, -7 * k);
    const list = byWeek.get(start) || [];
    weeks.push({
      start, workouts: list.length,
      minutes: list.reduce((t, w) => t + (durationMin(w) || 0), 0),
      days: [...new Set(list.map(dateOf))].sort(),
    });
  }
  // A week still under way has not broken the streak yet.
  let streak = 0;
  for (let k = byWeek.has(thisMonday) ? 0 : 1; byWeek.has(addDays(thisMonday, -7 * k)); k++) streak++;
  return {
    today, weeks,
    last: summarizeWorkout(ws.find((w) => dateOf(w) <= today) || ws[0]),
    total: ws.length,
    manual: ws.filter(isManual).length,
    first: ws.length ? dateOf(ws[ws.length - 1]) : null,
    latest: ws.length ? dateOf(ws[0]) : null,
    streakWeeks: streak,
    trending: trends(ws, { today }),
    years: yearly(ws, today),
    overall: overallPerWeek(ws, today),
  };
}

// --------------------------------------------------------------- per week

// Workouts a week over [from, to], both days counted. Weeks are days / 7 and
// not rounded — a year twelve days old is 1.7 weeks, not 2 — and the average
// is rounded to one place.
function perWeekOver(n, from, to) {
  const days = dayNo(to) - dayNo(from) + 1;
  const weeks = days / 7;
  // Under a week (the first days of a year, or of your first one), the
  // count itself, not a rate scaled up from a day or two.
  return { workouts: n, weeks, perWeek: round(n / Math.max(weeks, 1), 1), days, from, to };
}

// How many workouts a week, year by year, newest year first. A year runs from
// Jan 1 — or from the first workout ever, when that is later, so the first
// year is only the part of it trained in — to Dec 31, or to today in the year
// under way. Workouts count in the year of their local start date. A year in
// between with none at all is there too, as 0: an average that skipped it
// would flatter.
function yearly(workouts, todayISO) {
  const dates = (workouts || []).filter(validWorkout).map(dateOf).sort();
  if (!dates.length) return [];
  const today = isDate(todayISO) ? todayISO : localToday();
  const first = dates[0];
  const per = new Map();   // year → { n, last }
  dates.forEach((d) => {
    const y = +d.slice(0, 4);
    const p = per.get(y) || { n: 0, last: d };
    p.n++;
    p.last = d;
    per.set(y, p);
  });
  const thisYear = +today.slice(0, 4);
  const out = [];
  for (let y = Math.max(thisYear, +dates[dates.length - 1].slice(0, 4)); y >= +first.slice(0, 4); y--) {
    const p = per.get(y);
    // A year still to come is there only if something is dated in it (a clock
    // set wrong); it runs to that workout.
    if (y > thisYear && !p) continue;
    const jan1 = y + '-01-01';
    const from = first > jan1 ? first : jan1;
    let to = y < thisYear ? y + '-12-31' : y === thisYear ? today : p.last;
    if (p && p.last > to) to = p.last;
    out.push(Object.assign({ year: y }, perWeekOver(p ? p.n : 0, from, to), {
      current: y === thisYear, partial: from !== jan1,
    }));
  }
  return out;
}

// The same since the first workout, through today.
function overallPerWeek(workouts, todayISO) {
  const dates = (workouts || []).filter(validWorkout).map(dateOf).sort();
  if (!dates.length) return null;
  const today = isDate(todayISO) ? todayISO : localToday();
  const latest = dates[dates.length - 1];
  return perWeekOver(dates.length, dates[0], latest > today ? latest : today);
}

// ---------------------------------------------------------------- by hand
//
// Not every workout is in Hevy: one can be typed in on the Gym page or told to
// Claude. Each is kept in gym.json beside the imported ones with source
// "manual" and an id of its own — random, since nothing typed in is stable
// enough to hash, and never a w_ id, so it cannot meet an imported one.

const MANUAL_ID = /^m_[0-9a-f]{12}$/;
const newManualId = () => 'm_' + crypto.randomBytes(6).toString('hex');

const LIMIT = {
  kg: [0, 1000, 'weight', ' kg'], reps: [0, 1000, 'reps', ''], km: [0, 1000, 'distance', ' km'],
  sec: [0, 86400, 'time', ' seconds'], rpe: [1, 10, 'RPE', ''],
};
const MAX = { title: 120, description: 4000, notes: 2000, exercises: 40, sets: 50, minutes: 24 * 60 };

function addMinutes(t, k) {
  const d = new Date((minuteOf(t) + k) * 60000);
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate())
    + 'T' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
}
// "YYYY-MM-DDTHH:mm" (seconds, if sent, are dropped) as a real wall-clock
// minute, or null.
function localTime(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(String(v == null ? '' : v).trim());
  return m ? wall(+m[1], +m[2], +m[3], +m[4], +m[5]) : null;
}

// A workout typed in cannot have started after tomorrow (a day of slack for a
// clock or a time zone). One mistyped year would otherwise stretch every
// per-week average out to it. → the words to refuse it with, or null.
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function futureStart(start, todayISO) {
  const today = isDate(todayISO) ? todayISO : localToday();
  const day = String(start || '').slice(0, 10);
  if (!isDate(day) || day <= addDays(today, 1)) return null;
  const shown = +day.slice(8, 10) + ' ' + MON[+day.slice(5, 7) - 1] + ' ' + day.slice(0, 4);
  // The year is the likely slip: the same day this year, if that has been.
  const y = today.slice(0, 4);
  const guess = day.slice(0, 4) !== y && wall(+y, +day.slice(5, 7), +day.slice(8, 10), 0, 0) && y + day.slice(4) <= addDays(today, 1);
  return 'That’s in the future (' + shown + ')' + (guess ? ' — did you mean ' + y + '?' : '.');
}

// A number sent as text: digits, with a decimal point or comma — nothing
// Number() would also take, like "0x10" or "1e2".
const NUM_TEXT = /^-?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/;
function numIn(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  return NUM_TEXT.test(s) ? Number(s.replace(',', '.')) : null;
}

// The body of POST or PUT /api/gym/workout as a workout to keep, without its
// id — or an Error that says, in plain words, what is wrong. Fields it does not
// know are ignored, so a workout sent back whole (Undo) goes through as is.
//   { title, start: "YYYY-MM-DDTHH:mm", end? | durationMin?, description?,
//     exercises: [{ title, notes?, sets: [{ type?, kg?, reps?, km?, sec?, rpe? }] }] }
// opts.today ("YYYY-MM-DD", default this Mac's) is for tests.
function manualWorkout(body, opts) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Send the workout as a JSON object.');
  const text = (v, what, max) => {
    if (v == null) return '';
    if (typeof v !== 'string') throw new Error(what + ' must be text.');
    const s = v.trim();
    if (s.length > max) throw new Error(what + ' is too long (' + max + ' characters at most).');
    return s;
  };
  const title = text(body.title, 'The title', MAX.title) || 'Workout';

  if (body.start == null || body.start === '') throw new Error('When did it start? Send start as YYYY-MM-DDTHH:mm.');
  const start = localTime(body.start);
  if (!start) throw new Error('The start, "' + String(body.start).slice(0, 40) + '", is not a real date and time (YYYY-MM-DDTHH:mm).');
  const ahead = futureStart(start, opts && opts.today);
  if (ahead) throw new Error(ahead);
  let end;
  if (body.end != null && body.end !== '') {
    end = localTime(body.end);
    if (!end) throw new Error('The end, "' + String(body.end).slice(0, 40) + '", is not a real date and time (YYYY-MM-DDTHH:mm).');
  } else if (body.durationMin != null && body.durationMin !== '') {
    const d = numIn(body.durationMin);
    if (d == null || d < 0 || d > MAX.minutes) throw new Error('The duration has to be a number of minutes, from 0 to ' + MAX.minutes + '.');
    end = addMinutes(start, Math.round(d));
  } else {
    end = addMinutes(start, 60);
  }
  const span = minuteOf(end) - minuteOf(start);
  if (span < 0) throw new Error('It ends before it starts.');
  if (span > MAX.minutes) throw new Error('A workout can’t last more than 24 hours.');
  const description = text(body.description, 'The description', MAX.description);

  const list = body.exercises;
  if (!Array.isArray(list) || !list.length) throw new Error('Add at least one exercise.');
  if (list.length > MAX.exercises) throw new Error('That is more than ' + MAX.exercises + ' exercises for one workout.');
  const exercises = list.map((e, k) => {
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Error('Exercise ' + (k + 1) + ' is not an exercise.');
    const name = text(e.title != null ? e.title : e.name, 'The name of exercise ' + (k + 1), MAX.title);
    if (!name) throw new Error('Exercise ' + (k + 1) + ' has no name.');
    const notes = text(e.notes, 'The note on ' + name, MAX.notes);
    const sets = e.sets;
    if (!Array.isArray(sets) || !sets.length) throw new Error(name + ' has no sets.');
    if (sets.length > MAX.sets) throw new Error(name + ' has more than ' + MAX.sets + ' sets.');
    return {
      title: name, notes, superset: null,
      sets: sets.map((s, j) => {
        const where = name + ', set ' + (j + 1);
        if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error(where + ' is not a set.');
        const type = s.type == null || s.type === '' ? 'normal' : setType(s.type);
        if (!KNOWN_TYPES.includes(type)) throw new Error(where + ': the type has to be normal, warmup, failure or dropset.');
        const v = {};
        Object.keys(LIMIT).forEach((k2) => {
          const raw = s[k2];
          if (raw == null || raw === '') { v[k2] = null; return; }
          const n = numIn(raw);
          const [lo, hi, word, unit] = LIMIT[k2];
          if (n == null) throw new Error(where + ': the ' + word + ' has to be a number.');
          if (n < lo || n > hi) throw new Error(where + ': the ' + word + ' has to be from ' + lo + ' to ' + hi + unit + '.');
          v[k2] = n;
        });
        const set = {
          i: j, type,
          kg: v.kg == null ? null : round(v.kg, 2),
          reps: v.reps == null ? null : (Number.isInteger(v.reps) ? v.reps : round(v.reps, 2)),
          km: v.km == null ? null : round(v.km, 3),
          sec: v.sec == null ? null : Math.round(v.sec),
          rpe: v.rpe == null ? null : round(v.rpe, 1),
        };
        // Something done, as it will be kept: 0 kg × 0, or 0.4 s (kept as
        // 0 s), is a set with nothing in it.
        if (!(set.kg > 0 || set.reps > 0 || set.sec > 0 || set.km > 0)) {
          throw new Error(where + ' has no weight, reps, time or distance.');
        }
        return set;
      }),
    };
  });
  return { source: 'manual', title, start, end, description, exercises };
}

// The words of a title that a name (as words()) does not say: those outside
// the brackets, and in them the ones that change the movement — "Sit Up
// (Weighted)" is not a sit-up, while "(Dumbbell)" is only the kit. A title
// word is said when a name word is it, starts it, is a typo of it, or when
// two words on one side are one on the other ("pull down", "Pulldown").
const MOVES = new Set(['weighted', 'assisted']);
function extraWords(q, title) {
  const out = words(String(title).replace(/\([^)]*\)/g, ' '));
  const kit = (String(title).match(/\([^)]*\)/g) || []).flatMap((b) => words(b)).filter((w) => MOVES.has(w));
  const t = out.concat(kit);
  const said = t.map((x) => q.some((w) => w === x || (w.length >= 3 && x.startsWith(w)) || nearWord(w, x)));
  for (let k = 0; k + 1 < t.length; k++) if (q.includes(t[k] + t[k + 1])) said[k] = said[k + 1] = true;
  for (let k = 0; k + 1 < q.length; k++) t.forEach((x, j) => { if (x === q[k] + q[k + 1]) said[j] = true; });
  return t.filter((_, k) => !said[k]);
}

// The title to log an exercise under, for a name said loosely (Claude's
// log_workout): the one already done when the name plainly means it, else the
// name as given — a new exercise, or one too close to call between two
// (how: "unsure", with the candidates, so whoever asked can be told).
//   → { title, given, how: "exact" | "match" | "unsure" | "new", alternatives }
function resolveExercise(list, name) {
  const given = String(name == null ? '' : name).trim().replace(/\s+/g, ' ');
  const done = (title, how, alternatives) => ({ title, given, how, alternatives: alternatives || [] });
  const all = list || [];
  const exact = all.find((x) => exKey(x.title) === exKey(given));
  if (exact) return done(exact.title, 'exact');
  const q = words(given);
  if (!q.length) return done(given, 'new');
  // The same words once plurals, abbreviations and punctuation are set aside:
  // "pull ups" is Pull Up, "lat pull-down (cable)" Lat Pulldown (Cable).
  const same = all.filter((x) => words(x.title).join(' ') === q.join(' ')
    || words(x.title).join('') === q.join(''));
  if (same.length === 1) return done(same[0].title, 'match');
  const uses = (x) => x.workouts || 0;
  const scored = all.map((x) => ({ x, s: matchScore(given, x.title) })).filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || uses(b.x) - uses(a.x) || (a.x.last < b.x.last ? 1 : -1));
  if (!scored.length) return done(given, 'new');
  // A title that adds a word the name lacks may be another movement:
  // "deadlift" is not plainly Romanian Deadlift, nor "dips" Seated Dips. It is
  // taken only when it is what is actually done (as often as the rule below
  // asks); else the answer is unsure, and names it.
  const plain = (x) => uses(x) >= 5 || !extraWords(q, x.title).length;
  // Every word found whole or as a start, on the whole — not by typos alone.
  const strong = scored[0].s >= 1.5 * q.length;
  // Too close to call apart by the name: less than a word between them.
  const close = strong ? scored.filter((r) => scored[0].s - r.s < 1).map((r) => r.x) : [];
  if (close.length === 1 && plain(close[0])) return done(close[0].title, 'match');
  // The name is the whole title but for the kit in brackets: "squat" is Squat
  // (Barbell), not Pendulum Squat (Machine).
  const core = (t) => words(String(t).replace(/\([^)]*\)/g, ' ')).join(' ');
  const bare = all.filter((x) => core(x.title) === q.join(' '));
  if (bare.length === 1 && plain(bare[0])) return done(bare[0].title, 'match');
  // Several fit, but one is what is actually done — "lat pulldown" is the
  // cable one done a hundred times, not the machine tried once.
  const pool = (bare.length ? bare : close).slice().sort((a, b) => uses(b) - uses(a));
  if (pool.length > 1 && uses(pool[0]) >= 5 && uses(pool[0]) >= 4 * uses(pool[1])) return done(pool[0].title, 'match');
  return done(given, 'unsure', (pool.length ? pool : scored.map((r) => r.x)).slice(0, 3).map((x) => x.title));
}

module.exports = {
  FILE, file, NOT_HEVY,
  parseHevyCsv, parseWhen, mergeWorkouts, readGym, writeGym, serialize,
  weekOf, exerciseList, exerciseHistory, matchExercise, filterWorkouts, summary, trends,
  summarizeWorkout, bestSet, est1RM, maxE1RM, volume, durationMin, kindOf, mondayOf, addDays,
  yearly, overallPerWeek,
  MANUAL_ID, newManualId, isManual, manualWorkout, futureStart, resolveExercise,
};
