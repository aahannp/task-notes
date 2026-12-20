// Checklist — which item belongs on which day, and nothing else.
//
// One file, loaded twice: the page loads it as a plain script, and the MCP
// requires it to answer "did I do skin care this week?" The two have to agree
// on what was due, and the only way to promise that is one copy of the rules.
//
// The distinction that matters is per ITEM: "clear the email clutter before
// bed" is the same thing every day, "reply to Priya" is done once. Completion
// is recorded per DAY ({ 'YYYY-MM-DD': timestamp }), which is what makes a
// repeating item possible: ticking it on Tuesday says nothing about Wednesday.
//
// It never asks what day it is. Callers pass the day in, so "today" means
// what it means on the board and every rule here can be tested on any date.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Checklist = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MODES = { daily: 'Every day', weekdays: 'Working days', weekends: 'Days off', custom: 'Custom' };
  const DAY_NAMES = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const DAY_FULL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    + '-' + String(d.getDate()).padStart(2, '0');
  const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s));
  const dayOf = (ts) => iso(new Date(ts));
  // Noon, so a daylight-saving shift can never push the result into another day.
  function shiftDay(day, n) {
    const d = new Date(day + 'T12:00:00');
    d.setDate(d.getDate() + n);
    return iso(d);
  }

  function normRepeat(r) {
    return {
      mode: MODES[r.mode] ? r.mode : 'daily',
      days: Array.isArray(r.days) ? r.days.filter((d, i, a) => d >= 0 && d <= 6 && a.indexOf(d) === i) : [1, 2, 3, 4, 5],
    };
  }

  function norm(c) {
    c = c || {};
    return {
      id: c.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      text: String(c.text || ''),
      repeat: c.repeat ? normRepeat(c.repeat) : null,
      // Schedules this item had before, each in force for the days before its
      // `until`. Oldest first, so the first one that covers a day is the one.
      pastRepeats: (Array.isArray(c.pastRepeats) ? c.pastRepeats : [])
        .filter((p) => p && typeof p === 'object' && isDay(p.until))
        .map((p) => Object.assign(normRepeat(p), { until: p.until }))
        .sort((a, b) => (a.until < b.until ? -1 : a.until > b.until ? 1 : 0)),
      createdAt: c.createdAt || Date.now(),
      done: (c.done && typeof c.done === 'object' && !Array.isArray(c.done)) ? c.done : {},
    };
  }

  const isDone = (item, day) => !!(item.done && item.done[day]);

  // The weekdays a schedule is on (0 is Sunday), and the schedule a set of
  // weekdays is: a named one where it fits, so labels stay short.
  function daysOf(r) {
    if (!r) return [];
    if (r.mode === 'daily') return [0, 1, 2, 3, 4, 5, 6];
    if (r.mode === 'weekdays') return [1, 2, 3, 4, 5];
    if (r.mode === 'weekends') return [0, 6];
    return (r.days || []).slice().sort((a, b) => a - b);
  }
  function repeatFor(days) {
    const d = days.slice().sort((a, b) => a - b);
    const k = d.join();
    const mode = k === '0,1,2,3,4,5,6' ? 'daily' : k === '1,2,3,4,5' ? 'weekdays' : k === '0,6' ? 'weekends' : 'custom';
    return { mode, days: d };
  }

  function scheduleOn(item, day) {
    const past = (item.pastRepeats || []).find((p) => day < p.until);
    return past || item.repeat;
  }

  // Was this a day the item was meant to be done? Days outside its schedule are
  // its skip days, and nothing is due before the item existed — otherwise
  // adding a daily ritual would fill every past day with something you never
  // failed to do.
  function isDue(item, day) {
    if (dayOf(item.createdAt) > day) return false;
    return daysOf(scheduleOn(item, day)).includes(new Date(day + 'T12:00:00').getDay());
  }

  // Does this item show on the given day's list?
  function onDay(item, day) {
    if (dayOf(item.createdAt) > day) return false;
    if (!item.repeat) {
      // A one-off stays put until it is cleared, then shows struck through for
      // the rest of that day and is gone tomorrow.
      const days = Object.keys(item.done || {});
      return days.length === 0 || days.includes(day);
    }
    return isDone(item, day) || isDue(item, day);   // always show what you did
  }

  function repeatLabel(item) {
    const r = item.repeat;
    if (!r) return '';
    if (r.mode !== 'custom') return MODES[r.mode];
    const d = daysOf(r);
    if (!d.length) return 'Never';
    if (d.length === 7) return MODES.daily;
    // On most days, the shorter thing to read is the days it skips.
    const skips = [0, 1, 2, 3, 4, 5, 6].filter((n) => !d.includes(n));
    if (skips.length < d.length) return 'Skips ' + skips.map((n) => DAY_FULL[n]).join(' · ');
    return d.map((n) => DAY_FULL[n]).join(' · ');
  }

  // A new schedule applies from `today` on. The old one is kept for the days
  // before, so widening Gym from Mon/Wed/Fri to every day does not turn last
  // week's Tuesday into a miss. Changed twice in a day, the schedule in force
  // before today is already on record; an item made today has no past at all.
  // A one-off was due on no day, so becoming a routine leaves its past empty.
  function setRepeat(item, repeat, today) {
    const recorded = (item.pastRepeats || []).some((p) => p.until === today);
    if (dayOf(item.createdAt) < today && !recorded) {
      const was = item.repeat || { mode: 'custom', days: [] };
      item.pastRepeats = (item.pastRepeats || []).concat(Object.assign({}, was, { until: today }));
    }
    item.repeat = normRepeat(repeat);
    return item;
  }

  // The last n days up to endDay, oldest first. `open` is endDay when it is
  // due and not ticked yet: the day is not over, so it is not a miss.
  function history(item, endDay, n) {
    const start = dayOf(item.createdAt);
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const day = shiftDay(endDay, -i);
      let state;
      if (day < start) state = 'off';
      else if (isDone(item, day)) state = 'done';
      else if (!isDue(item, day)) state = 'off';
      else state = day === endDay ? 'open' : 'missed';
      out.push({ day, state });
    }
    return out;
  }

  // Due days ticked in a row, counting back from today. Today not ticked yet
  // does not break it; skip days are passed over; it stops where the item began.
  // ponytail: walks back one day at a time to creation, fine for years of data.
  function streak(item, today) {
    const start = dayOf(item.createdAt);
    let n = 0;
    let day = isDone(item, today) ? today : shiftDay(today, -1);
    for (; day >= start; day = shiftDay(day, -1)) {
      if (isDone(item, day)) n++;
      else if (isDue(item, day)) break;
    }
    return n;
  }

  // ---- the trend: how many due days were done, over any stretch of time ----
  // Only due days count. A skip day is not held against you, and a tick on one
  // is a bonus that does not lift the rate (it does count toward a streak).
  function rate(items, from, to) {
    let due = 0, done = 0;
    for (let d = from; d <= to; d = shiftDay(d, 1)) {
      for (const c of items) {
        if (!isDue(c, d)) continue;
        due++;
        if (isDone(c, d)) done++;
      }
    }
    return { due, done };
  }
  // The same, cut into weeks (Monday first, like the rest of the app) or
  // calendar months; the first and last are clipped to the range.
  function buckets(items, from, to, unit) {
    const startOf = unit === 'month'
      ? (d) => d.slice(0, 8) + '01'
      : (d) => shiftDay(d, -((new Date(d + 'T12:00:00').getDay() + 6) % 7));
    const next = unit === 'month'
      ? (d) => { const [y, m] = d.split('-').map(Number); return iso(new Date(y, m, 1, 12)); }
      : (d) => shiftDay(d, 7);
    const out = [];
    for (let s = startOf(from); s <= to; s = next(s)) {
      const last = shiftDay(next(s), -1);
      const end = last > to ? to : last;
      out.push(Object.assign({ start: s, end }, rate(items, s < from ? from : s, end)));
    }
    return out;
  }

  return {
    MODES, DAY_NAMES, DAY_FULL, rate, buckets,
    dayOf, shiftDay, norm, isDone, daysOf, repeatFor, scheduleOn, isDue, onDay, repeatLabel, setRepeat, history, streak,
  };
});
