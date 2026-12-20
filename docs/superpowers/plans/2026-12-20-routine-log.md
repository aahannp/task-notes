# Routine Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tick off a daily routine on Today's checklist, with editable skip days per routine, a 14-day look-back with streaks, and MCP tools for Claude.

**Architecture:** The checklist's day rules move out of `public/index.html` into `public/checklist-core.js` (UMD, global `Checklist`), loaded by the page and required by `mcp/tasknotes.js`. The MCP writes through the app's existing `/api/store?name=checklist` routes; the page already reloads a store changed elsewhere via `/api/rev`.

**Tech Stack:** Plain JS, Node `node:test`, zero dependencies.

**Spec:** `docs/superpowers/specs/2026-12-20-routine-log-design.md`

## Global Constraints

- Zero new dependencies.
- `checklist-core.js` never asks what day it is; callers pass `today`/`day` as `YYYY-MM-DD`.
- Nothing appears on a day before the item existed.
- MCP tools never delete.
- Each PR ≤ ~400 changed lines including tests; stop and re-split if it grows.
- Commit titles are plain sentences like the repo's history; end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `npm test` passes before every commit.

## Review Focus

1. Schedule edited twice on one day → the old schedule is recorded once, not twice (Task 1).
2. Custom schedule with no days → never due, streak 0, no endless loop (Task 1).
3. Ticking a future day, or a day before the item existed, through Claude → refused with a clear message (Task 2).
4. Day arithmetic across month, year and leap-day boundaries (Task 1).
5. An item stored by an older version (no `pastRepeats`, or junk in it) → normalised, not trusted (Task 1).

---

## PR 1 — `feat/routine-core`

### Task 1: Shared checklist rules with dated schedules, history and streak

**Files:**
- Create: `public/checklist-core.js`
- Modify: `public/index.html` (checklist block at the `// CHECKLIST — the day` marker; one `<script>` tag beside `/nutrition-core.js`)
- Test: `test/checklist.test.js`

**Interfaces — Produces (global `Checklist` / `module.exports`):**
- `MODES` = `{ daily: 'Every day', weekdays: 'Working days', weekends: 'Days off', custom: 'Custom' }`, `DAY_NAMES`, `DAY_FULL` (moved as-is)
- `dayOf(ts: number) → 'YYYY-MM-DD'` (local), `shiftDay(day, n) → 'YYYY-MM-DD'`
- `norm(c) → { id, text, repeat: {mode, days}|null, pastRepeats: [{mode, days, until}], createdAt, done }`
- `isDone(item, day) → boolean`
- `scheduleOn(item, day) → repeat|null` — the first `pastRepeats` entry (sorted by `until`) with `day < until`, else `item.repeat`
- `isDue(item, day) → boolean` — exists by `day` and the schedule in force that day covers its weekday
- `onDay(item, day) → boolean` — today's `ckOnDay` rules, using `scheduleOn`
- `repeatLabel(item) → string` (unchanged output)
- `setRepeat(item, repeat, today) → item` — pushes `{...old, until: today}` onto `pastRepeats` unless the item was created `today` or an entry with `until === today` already exists; then sets `repeat`
- `history(item, endDay, n) → [{ day, state }]`, oldest first; `state` ∈ `'done' | 'missed' | 'open' | 'off'`; `'open'` only for `endDay` when due and not ticked
- `streak(item, today) → number`

- [ ] **Step 1: Point the existing tests at the module, add the new ones**

Replace `lift()` with `require('../public/checklist-core.js')`; existing tests keep their assertions under the new names (`norm`, `onDay`, `isDone`, `repeatLabel`). Keep the two wiring tests (`load()` calls `renderChecklist()`; `checklist: 'checklist.json'` in server.js). Add, with `createdAt` 2026-09-01:
- `a schedule change applies from that day on` — weekdays item; `setRepeat(c, {mode:'daily'}, '2026-09-28')`; `isDue(c, '2026-09-26')` false, `isDue(c, '2026-10-03')` true.
- `changing a schedule twice in one day keeps the older schedule once` — two `setRepeat` on `'2026-09-28'` → `pastRepeats.length === 1`, its `mode === 'weekdays'`.
- `an item created that day has no past to keep` — created 2026-09-28, `setRepeat` on `'2026-09-28'` → `pastRepeats` empty.
- `history marks done, missed, open and off` — weekdays item, ticks Mon 09-21; `history(c, '2026-09-23', 4)` → states `['off','done','missed','open']` for 09-20..09-23.
- `streak counts due days in a row and passes over skip days` — weekdays item ticked Thu 09-24, Fri 09-25, Mon 09-28 → `streak(c, '2026-09-28') === 3`; not ticking 09-28 → `streak(c,'2026-09-28') === 2`.
- `a miss ends the streak` — daily item ticked 09-26 and 09-28 only → `streak(c,'2026-09-28') === 1`.
- `streak stops where the item began` — daily item created 09-26, ticked 09-26..09-28 → `3`.
- `a custom schedule with no days is never due and never streaks` — `isDue` false for a week; `streak === 0`.
- `day arithmetic crosses month, year and leap day` — `shiftDay('2026-12-31',1) === '2027-01-01'`, `shiftDay('2028-02-28',1) === '2028-02-29'`, `shiftDay('2026-03-01',-1) === '2026-02-28'`.
- `junk in pastRepeats is dropped` — `norm({text:'x', pastRepeats:[{mode:'daily',until:'nope'}, 5]}).pastRepeats` deep-equals `[]`.

- [ ] **Step 2: Run, expect failure** — `node --test test/checklist.test.js` → FAIL: cannot find module `../public/checklist-core.js`.

- [ ] **Step 3: Write `public/checklist-core.js`** with the UMD wrapper from `nutrition-core.js` and the interfaces above. Day math on `new Date(day + 'T12:00:00')` so DST never shifts a day. `streak` walks back with `shiftDay` and stops at the creation day, so it always ends.

- [ ] **Step 4: Page uses it** — add `<script src="/checklist-core.js"></script>` beside `/nutrition-core.js`; in the checklist block replace the moved definitions with aliases (`const CK_MODES = Checklist.MODES`, `normChecklist = Checklist.norm`, `ckIsDone = Checklist.isDone`, `ckOnDay = Checklist.onDay`, `ckRepeatLabel = Checklist.repeatLabel`, `CK_DAY_NAMES`, `CK_DAY_FULL`); delete `ckDoneDays`.

- [ ] **Step 5: Run** — `npm test` → all pass.

- [ ] **Step 6: Commit** — `git add public/checklist-core.js public/index.html test/checklist.test.js docs/superpowers` ; title: `The checklist's rules in one shared file, with skip days that keep their history`.

## PR 2 — `feat/routine-mcp` (stacked on PR 1)

### Task 2: Five checklist tools for Claude

**Files:** Modify `mcp/tasknotes.js` (new `// checklist` section in `TOOLS`, `const Checklist = require('../public/checklist-core.js')`); Test: `test/mcp-tools.test.js` (add the five names to the `kept` list, plus the cases below).

**Interfaces — Consumes:** Task 1's `Checklist.*`; existing `store`, `addStore`, `patchStore`, `findIn`, `need`, `theDate`, `today`.

**Tools** (`days` are names `'Sun'..'Sat'`; `repeat` ∈ `daily|weekdays|weekends|custom|once`):
- `list_checklist {date?}` → `- [x] Gym  ↻ Every day  #id` per item on that day, or `Nothing on the checklist for <date>.`
- `add_checklist_item {text, repeat='daily', days?}` (write) → `On the checklist: <text> — ↻ <label>  #id`. `custom` with no days → error `custom needs at least one day`.
- `update_checklist_item {id, text?, repeat?, days?}` (write) → schedule via `Checklist.setRepeat(item, r, today())`; patches `text`, `repeat`, `pastRepeats`. Nothing given → `nothing to change`.
- `tick_checklist_item {id, date?, done=true}` (write) → patches `done`. Future date → `can't tick a day that hasn't happened yet`; before creation → `that is before <text> existed (added <day>)`.
- `checklist_history {days=14 (1–90), id?}` → header with the date range, then per routine `<text>  ■■·■…○  streak N · done/due` (■ done, · missed, ○ open, – off).

**Tests:** one per tool's happy path; `custom` with no days refused; future tick refused; tick before creation refused; history row for a ticked item shows `streak 1`.

**Commit title:** `Claude can read, add, tick and reschedule the checklist`.

## PR 3 — `feat/routine-page` (stacked on PR 2)

Replaces the earlier `feat/routine-lookback` (a 14-day switch on Today), dropped when the user asked for a page.

### Task 3: The Checklist page

**Files:** Modify `public/index.html` (nav button, `PAGES`, `SETTING_PAGES`, `openPage`, `#page-checklist` markup, CSS, page renderer, a link on the Today card), `public/checklist-core.js`; Test: `test/checklist.test.js`.

**Interfaces — Produces:** `Checklist.daysOf(repeat) → number[]` (due weekdays, sorted), `Checklist.repeatFor(days) → {mode, days}` (all seven → daily, Mon–Fri → weekdays, Sat+Sun → weekends, else custom); `repeatLabel` reads "Skips …" when fewer days are off than on, and "Every day" for all seven. **Consumes:** `ckMutate` from PR 2; `history`, `streak`, `setRepeat`.

- Nav **Checklist** (`i-tasks`), `PAGES` + `SETTING_PAGES` entry `checklist`, `openPage` → `renderChecklistPage()`.
- Each routine row: name (click → rename), seven day toggles (click → `setRepeat(c, repeatFor(days), today)`; the last day cannot be switched off), 14 cells (click → tick that day; before creation disabled), streak, remove.
- Add a routine (every day, created now). Pending one-offs listed with a tick.
- `ckMutate` re-renders the page too, so a change anywhere shows everywhere.
- Today card: an "All routines" link that opens the page (hidden when the page is switched off).
- Tests: `daysOf`/`repeatFor` round-trip; labels incl. all seven days; wiring: the page renderer uses `Checklist.history`, `Checklist.streak`, `Checklist.setRepeat`, and goes through `ckMutate`.
- Verify in the browser on throwaway data.

## PR 4 — `feat/version-label` (from `main`)

### Task 4: The version is always in the header

`renderVerPill` shows `v<current>` when there is nothing to do, and keeps "Restart to update" / "Update available" when there is. Test: wiring check that the pill is not hidden when idle.
