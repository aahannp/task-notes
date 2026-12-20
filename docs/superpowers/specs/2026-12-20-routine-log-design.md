# Routine log — design

## Why
Record the daily routine (gym, football, skin care, meds, protein, diet) by
ticking it, and look back at how the days went. Ticks only: no amounts, sets
or doses — nothing Nutrition-like.

## Approach
Build on Today's checklist, which already repeats items and keeps a tick per
day. Considered and dropped: a separate Routine page (duplicates the
checklist, adds a page right after pages were cut), and no change (no
look-back at all).

## What it does
- **Shared rules** in `public/checklist-core.js`, loaded by the page and
  required by the MCP — the `nutrition-core.js` pattern — so both agree on
  which item is due on which day.
- **Skip days per routine, editable.** Each routine's due days are its own;
  the rest are skip days and never count as misses. They are set when adding
  and can be changed later. A change applies from that day on: past days keep
  the schedule they had, so widening a schedule never turns old days into
  misses or breaks a streak.
- **A Checklist page** (nav, beside Gym; can be switched off in Settings like
  the others): every routine as a row with its days as S M T W T F S toggles
  (click a day to make it a skip day or not), the last 14 days (click one to
  tick it), its streak, and remove. A name is renamed by clicking it. "Add a
  routine" adds one that is on every day. Pending one-offs are listed below.
- **Today keeps its quick tick list** for the day, with a link to the page.
  (Decided 2026-12-20: keep both, rather than moving everything to the page.)
- **MCP tools:** `list_checklist`, `add_checklist_item`,
  `update_checklist_item`, `tick_checklist_item`, `checklist_history`. None
  delete.

## Rules
- Streak: due days ticked in a row, counting back from today. Today not yet
  ticked does not break it. Skip days are passed over. Stops where the item
  was created.
- Cells: done, missed, open (today, due, not ticked), off (not due, or before
  the item existed).
- One-offs are not in the look-back.

## Not doing
Categories, amounts, reminders, deleting through Claude.

## Delivery
Four PRs into `main`, each under ~400 changed lines: core rules → MCP tools
→ Checklist page; and, on its own, the app version always shown in the header.
