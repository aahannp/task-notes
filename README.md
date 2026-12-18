<div align="center">

# Task Notes

**A local-first personal operating system for your work — tasks, projects, learning, ideas, and a weekly review that tells you what actually happened.**

Runs entirely on your machine. Plain JSON files. No account, no cloud, no telemetry.

macOS desktop app · zero server dependencies · single-file frontend

</div>

<br>

![Today](docs/screenshots/today.png)

<br>

## Why this exists

Most productivity apps are one CRUD list wearing six different hats. This one is built around the idea that you think about your work in genuinely different ways:

|  | answers |
|---|---|
| **Tasks** | What do I need to **do**? |
| **Projects** | What am I trying to **accomplish**? |
| **Learning** | What do I want to **understand**? |
| **Ideas** | What might I **pursue**? |
| **Documents** | What have I actually **written down**? |
| **Inbox** | What did I **just think of**? |
| **Calendar** | **When** — and in what context? |
| **Weekly Review** | What actually **happened**? |

They aren't separate apps bolted together. A task belongs to a project, references something you're learning, and shows up in the weekly review — and it's the same underlying record everywhere you look at it.

<br>

## The Learning Bag

The part I'm most fond of. You constantly run into things you realise you don't properly understand — *"I should really know how mutexes work."* You don't want a task. You want to throw it in a bag and get to it.

So the bag is an actual bag. Chips sit inside it at slightly odd angles, the crowd parts a little as your cursor moves through it, and clicking one animates it out of the bag and into today's learning.

The chip you are reaching for **holds still**. An earlier version pushed every chip away from the cursor, which meant the one you wanted fled as you approached it and nothing could be caught; now the nearest chip is a fixed target that grows slightly and comes to the front, only its neighbours yield, and they yield by a few pixels rather than darting. Chips can also be **dragged** and stay where you drop them, so the bag can be arranged the way you think about it.

![Learning Bag](docs/screenshots/learning-bag.png)

Hover anything for a preview — you shouldn't need to open a modal just to remember what a thing was.

![Learning item preview](docs/screenshots/learning-hover.png)

**Pull one for today** picks for you with a light weighting — never studied, overdue, high priority, and how long it's been sitting all count, plus a little randomness — so the bag doesn't quietly become a graveyard. Starting a topic opens a **learning session** that tracks time, notes and what you actually understood. Nothing is ever auto-marked "Learned"; that stays your call.

Every item keeps the full detail behind it: what you want to understand, why you added it, context, source, priority, status, tags, notes, related project, related tasks, time spent, last studied.

Prefer not to rummage? There's a plain list view, every chip is keyboard-reachable, and `prefers-reduced-motion` turns the physics off while keeping the whole workflow.

Learning is purple throughout. Amber stays the app's "in progress" colour, so a topic and a task in flight are never confusable at a glance.

<br>

## A knowledge workspace, not a notes tab

Documents are a first-class entity with their own workspace: a sidebar (pinned, recent, tags, folders, full-text search), tabs, a block editor, a markdown source view, a reading view, a resizable split, an outline, and distraction-free writing.

![Documents](docs/screenshots/documents.png)

**Writing is block-based, not markdown-typing.** A heading looks like a heading as you write it, `**` never appears on screen, `/` opens a block menu, selecting text raises a formatting bar, and blocks drag to reorder. Lists indent with Tab, Enter on an empty list item ends the list, and Backspace at the start of a block merges it into the one above.

Every block has its own actions on the handle beside it — turn into, duplicate, move, delete — which is also the only way to remove a diagram, since one showing its picture has no text in it to put a caret in. The gutter appears on focus as well as on hover, the block menu is a real listbox that reports its selection, every control is labelled, and there is one visible focus ring throughout, so the editor is usable without a mouse.

A code block carries its language as a pill you pick from a list, is syntax-highlighted as you type — re-coloured on a pause, with the caret held by character offset and left alone mid-composition so an IME is never pulled apart — and can be copied or left from its own header. Four things leave it: Escape, ⌘Enter, a blank line then Enter, or that button. If it's the last block in the document a paragraph is created below, because being unable to get back out is the worst thing an editor can do to you.

**Diagrams render where you write them.** Set a code block's language to `mermaid` and it becomes the drawing — flowcharts, sequence diagrams, the rest — in a hand-drawn style, themed to match the app rather than dropped in as a foreign white rectangle. Toggle to **Source** to edit it, Escape to go back. The fence stays an ordinary ```mermaid block in the markdown, so the diagram is still just text in your file, and GitHub renders it too.

The file on disk is still a plain `.md`. The block editor is a *view* over the markdown rather than a separate format: every edit is serialised straight back to markdown, which then goes through the same autosave, draft and conflict handling as before. Anything the editor does not model — an HTML block, an indented code block, a footnote — is carried through untouched instead of being reformatted, and the round trip is idempotent, so opening a document never rewrites it. Prefer the source? **Edit** and **Split** are still there.

Markdown is rendered by a small purpose-built engine — GFM tables, task lists, fenced code with syntax highlighting, blockquotes, images — with **every URL allowlisted and every value escaped**, so a pasted document can't smuggle script into the app.

**`[[Wiki links]]`** are real relationships: they resolve to documents, offer to create the page when it doesn't exist yet, and produce **backlinks** on the other side.

![Reading mode and backlinks](docs/screenshots/documents-read.png)

**Images** paste, drop, or pick from a file dialog. They're stored on disk beside the document and served from the app — never a temporary blob URL, so they survive reload and packaging. Existing `.md` files can be imported and kept.

Click one and it gets a frame, a drag corner and a small bar: four widths, three alignments. The size is written into the markdown the way Obsidian writes it — `![alt|480|center](src)` — so it is still a plain image link anywhere else, and a document that leaves this app does not leave its layout behind. Nothing writes to the file directly: the controls set attributes on the image and the ordinary harvest turns those into markdown, so drafts, undo and the source view all agree.

**The editor stays out of the way.** The sidebar and the tab bar redraw only when something they show has actually moved — a title, a folder, a pin — rather than after every autosave, and the save indicator sits at a dim dot instead of flashing *Saving… Saved* over your shoulder once a second. It speaks up for the two states that matter: work not yet safe, and work that failed to save.

**Rename where the name is.** Double-click a title in the tab or the sidebar and type; Enter commits, Escape reverts. **Folders fold**, with a caret and a count, and each one remembers whether it was open. Dropping a document onto a closed folder opens it, so nothing disappears into a drawer you can't see.

**One document, many contexts.** A document links to a Project, a Task, a Learning item and an Idea, and shows up in each of them — the same record, never a copy. Creating a document from any of those carries the context automatically.

<br>

## Capture first, decide later

You constantly think of things mid-task. The Inbox is a buffer: dump it now, decide what it is later.

![Inbox](docs/screenshots/inbox.png)

On macOS, **⌘⇧Space** opens a tiny always-on-top capture window from anywhere — VS Code, a browser, anywhere. It writes straight to the same store; the main window doesn't need to be open.

<br>

## Backlog

Work you have decided on but are not doing yet. It sits collapsed under the board as a single line — `› Backlog 7 · 2 ready` — and stays out of the way until you click it.

Adding something always asks when it should come back: **Tomorrow · Next week · Next month**, a date, or **No date yet**. You are never refused — a half-formed thought still lands — but an undated item says so plainly on its row rather than quietly becoming something that never returns.

Three ways in, not one. The `+` on the strip; **📥 Backlog** in the task panel, which takes a task off the board and parks it with its note, estimate and project intact; and **📥 Backlog** on an Inbox row, for a thought that turned out to be work for later rather than now. All three ask the same question about when it comes back — asked where you are, so parking from the task panel does not send you hunting for a strip that may be switched off.

On the day an item comes due you get one native notification, once. **Pull in** puts it on the board for the day you're looking at; the backlog keeps the record of which task it became, so it reads as what came out of it, not just what's left. Parking runs the same way in reverse: the entry remembers the task it came from, and a carried task parked this way stops walking back onto tomorrow's board.

Backlog items live in their own store rather than in a day file — a backlog item has no day, and parking one in a future day file would put it in the path of the carry-forward reconciliation, which would then drag it between days as though it were live work.

<br>

## Task Graph

Tasks answers *what exists*. This answers *what am I working through*. Focus answers *what am I doing this minute*.

Pull two or three things onto a canvas and work them. Nodes are **references** — `{date, id}` pointers at real tasks in real day files — so the graph stores no task data at all. Edit a task anywhere and the node shows it; take a node off and the task is untouched. There is one source of truth and it is not this page.

**The picker is the day's board.** It reads the same array the To Do, In Progress, Blocked and Finished columns are drawing, with the board's own columns as its filters — so the two can never describe a day differently. It used to read every task in the history, which is how a copy of the same work from twelve days ago sat next to today's; carry-forward already brings anything unfinished onto today, so the board is the complete picture and one record per task falls out for free.

**It is a plan, not a mirror.** You pick the two or three things you mean to do next — from today's board, searchable — and draw arrows for the order: *this, then this, then this*. Nothing arrives that you did not choose.

It mirrored the whole board for one release, and that was a mistake worth recording: **a mirror cannot have a delete button.** Anything taken off came straight back on the next open, so removal had to write a permanent per-day exception list to fight the sync — and pressing Clear wrote one entry per task, quietly suppressing an entire day's board until you found a button called *Show all*. The exception list only ever existed to fight an auto-fill nobody wanted. Both are gone. **Clear** now just empties the canvas, and nothing on this page changes a task's status.

**The canvas catches up with the day.** Unfinished work is carried onto the next day as a *new* record with a `srcId` pointing back, so a node pulled in on Monday would be showing Monday's copy by Wednesday — the same work, the wrong record, and nothing you do to it lands where you are. Opening the page walks each node's lineage to its latest incarnation and moves the node there, keeping its position. Anything finished in the meantime comes off, and so does a reference to a task that no longer exists.

Arrows are drawn off the **measured** cards, not an assumed size — a card with a wrapped title, a waiting line and a reason is nearly three times the height of a short one, and anchoring at a constant put every arrow somewhere near the top of a tall card, ending in mid-air. Each one leaves and arrives on whichever sides face each other: left to right for a chain, top to bottom for a stack.

**Draw the arrows yourself**, two ways: drag the connector on a card's right edge onto another card, or press **→ Link** and then click the task that comes after. The second exists because the first is a fourteen-pixel target and a drag, which is fine with a mouse and miserable on a trackpad. Arrows come off the same way they go on: hover one and a **✕** appears at its midpoint — clicking the line still works, but a two-pixel line is not an affordance anyone can find. **Any node links to any node** — the board's own resolver already follows a dependency across days and lineage, and each carry rewrites the id onto that day's copy, so the graph refusing cross-day links was the view being stricter than the thing it views. The only refusal left is a loop. It writes the board's own `dependsOn` — the same field the task panel edits and the board warns on — so there is no second notion of *comes before* anywhere in the app. Loops are refused, and two cards from different days can't be joined, because dependencies here have always been day-local.

Dependencies become the layout — chains run left to right, everything unrelated sits in a loose grid beside them — and a node you drag keeps where you put it, because a layout pass that overrules the person who moved something is a layout pass nobody trusts. Edges from a finished prerequisite turn green.

**Suggested** pulls a few based on what's overdue, already started, high priority, carried too many times, or no longer actually blocked — and every node says which of those it was. No opaque ranking. There's a shuffle across the shortlist so it isn't the same three forever.

Each node can start a **Focus** session against that exact task — the existing timer, music, session log and floating window, not a second implementation — and the focused node is marked while it runs. A project can open a handful of its active work onto the canvas, not all forty.

Animation carries cause and effect and nothing else: a picked row flies into place and grows on the way, remaining nodes glide rather than teleport, a completed node draws its tick and leaves. All of it is skipped under `prefers-reduced-motion`, and **no state change waits on an animation** — a hidden tab suspends Web Animations, and a node stranded because someone switched windows is a bug, not a flourish.

`npm test` covers the transition rules and the graph/task synchronisation. Over MCP: `list_graph` · `pull_into_graph` · `clear_graph` · `learning_to_task`.

<br>

## Due

One page that answers *what has to be done by when*.

The app already had five places that carry a date — a project's due, a learning item's deadline, a reminder, a backlog pick-up, a task's pick-up date — and no way to see them together. **Due** is two halves. Its own small store, for a commitment that isn't yet a task or a project and shouldn't have to become one just to hold a date. And underneath, a read-only roll-up of every dated thing that already exists, so this doesn't become a sixth place to lose a deadline. Click a rolled-up row and you go to the thing itself, which is where it's edited.

Items group as **Overdue · Today · Tomorrow · This week · Later · No date yet**, overdue in red, and each one links to **anything** — a task, a project, a document, an idea, a learning topic, a reminder — through one picker over all of them, because "link it to whatever" shouldn't be six separate controls. The sidebar carries a badge for what's late or landing today, which is the only number worth putting on a nav item.

Over MCP: `list_due` (with `includeOthers` for the roll-up) · `add_due` · `update_due`.

<br>

## Knowledge that comes back

Marking something "Learned" usually means never seeing it again. Learned topics resurface on a widening schedule (5 → 13 → 30 → 60 → 120 days), pulled in sooner if you keep postponing them or flagged them high priority.

When one comes up you're asked what you remember **before** you're shown your notes — recall, not rereading. Revisit, not now, snooze, or archive.

<br>

## Projects that know their own progress

Progress is computed from real tasks — never a number you typed in.

![Projects](docs/screenshots/projects.png)

Each project opens into a command center: **health**, progress, completed/remaining/blocked, time spent (derived from focus sessions), tasks grouped by status, learning topics, documents, dependencies, notes, and its own history.

Health is explained in words, never an opaque score — *"Active this week, nothing blocked"*, *"No activity for 9 days"*, *"3 blocked tasks and deadline approaching"* — plus a momentum strip of tasks finished per week. Tasks can **depend on** other tasks; a blocked one says what it's waiting on, and the project shows the chain.

![Project detail](docs/screenshots/project-detail.png)

The two destructive controls say which they are, because they are easy to confuse and expensive to get wrong. **Unlink** takes a task out of the project and leaves it on its day. **🗑** deletes the task itself. And deleting a project asks first, naming it and how many tasks go with it — it takes them, rather than leaving orphans pointing at something that no longer exists.

<br>

## Ideas → Projects

Ideas are for thoughts you haven't committed to. Capture fast, expand later, and when one earns it, convert it into a project — carrying its description, notes and tags across instead of leaving you with a blank page.

![Ideas](docs/screenshots/ideas.png)

<br>

## Weekly Review

One page you look at once a week. Focus time, tasks completed, projects that moved (and by how much), what you learned, work vs personal split, and the flow through your learning bag — all from real data.

![Weekly Review](docs/screenshots/weekly-review.png)

Past weeks are **snapshotted** the first time you view them after they end, so history stays honest instead of quietly rewriting itself as your current data changes. Your written reflections — what went well, what didn't, what's next — persist per week and stay editable forever.

<br>

## Full-screen now playing

The Spotify card opens into a full-screen player — **⛶** on the card, or double-click the artwork. The date and time sit top-left the way a lock screen keeps them, and bottom-left is **one** thing: what you are working on. Never a list. The running focus session wins if there is one — that *is* what you are doing this minute — otherwise the top In Progress task by priority, and if there is neither, the corner is simply not there. The artwork itself is the room: blown up, blurred and dimmed behind a sharp copy of itself, with the title in serif at poster size, the green scrubber (click to seek), play/next/previous, the heart, and volume. Esc leaves. It closes itself when the music stops, and the ambient layer is deliberately static — an animated blur is a GPU heater.

<br>

## Focus

A full-screen focus mode with pause/resume, a daily goal ring, and a session log. A session attaches to **what you're actually doing** — a task, project, learning item or document — and shows that thing's context while you work. Quick thoughts go on the session itself, and when you stop it asks what you accomplished and what's next (the "next" becomes a capture so it isn't lost).

![Focus](docs/screenshots/focus.png)

On macOS, starting a focus session also opens a small **always-on-top companion window** so the timer stays with you while you work in your editor:

```
┌──────────────────────────┐
│ ● FOCUSING          +  ✕ │
│         42:18            │
│  🎧 Bloody Samaritan     │
│    ⏸    ■    ⏮ ▶ ⏭      │
└──────────────────────────┘
```

It's the *same* session — one timer, one music player. Pause in the mini window and the main app pauses; resume in the app and the mini window follows. It remembers where you put it, survives app reloads, and because the timer is derived from timestamps rather than ticks, it stays correct across sleep/wake.

The **+** (or `N`) turns the card into a one-line note field: type the thought, press Enter, and it lands in your inbox without leaving the session. It stays open for the next one; `Esc` goes back to the timer.

When a session ends you're asked what you got done and what should happen next. The answer is kept on the session itself, in that day's file — and the **Focus Log** is where you read it back.

<br>

## Focus Log

Pick a day and see every session you ran on it: when it started and ended, how long you actually focused, what it was on, and the wrap-up you wrote afterwards.

Above the list, the day in numbers — total focused, how many sessions, the longest one, and how much of the stretch between your first start and your last stop was real focus — with the total set against the **median** of your recent active days, so one unusually long day doesn't make every ordinary one look like a failure.

A strip of the last four weeks sits at the top; click any bar to jump to that day. Below the stats, the day as a timeline: where the sessions actually sat, with each block fading in proportion to how much of its window was paused, because two hours in one block is not the same as two hours in eight pieces.

Starts under a minute are counted at the bottom and kept out of the numbers.

<br>

## Your real calendar

Task Notes reads the calendars already on your Mac — including a work Google Workspace account added through **System Settings → Internet Accounts**. That route matters: macOS does the OAuth through Apple's own verified client, so it works on managed accounts where a third-party app would be blocked outright.

Today's meetings sit above the board: what's on, what's next, how much of the day is already spoken for. All-day items are separated out, and declined or cancelled invitations don't clutter it.

Open a meeting and it becomes something you can act on — **focus until it starts** (the timer counts down to it), turn it into a task, or spin up a notes document pre-filled with the time, organiser and an actions checklist. The month grid marks days that have meetings, the Weekly Review reports hours spent in them, and a meeting-heavy day quietly changes the day's suggestions from deep work to something that fits between calls.

![Calendar week](docs/screenshots/calendar-week.png)

There is a full **Calendar page** too — **Day**, **Week**, **Month** and **Year** — reading the same calendars. Day and Week are hour grids with overlapping meetings laid out side by side and a line showing where you are in the day; Month lists what is on each day; Year marks the days that have anything on them. Clicking any day drops into it.

![Calendar month](docs/screenshots/calendar-month.png)

Last week through next month is fetched in one call and kept, so moving between days and months does not wait on anything. A day it does not yet hold says it is loading — it will never show you one day's meetings under another day's date.

**New meetings find you.** Invitations arrive while you are working, and a calendar you only read is one you hear about too late, so Task Notes watches the coming week and tells you when a meeting is added or moved. Recurring series are understood, so your standing weekly meetings do not announce themselves every few minutes.

You can also **manage the calendar from here**: add an event, edit one, or delete it. Moving the start drags the end along so the duration holds. Every occurrence of a recurring series shares one identifier in EventKit, so editing "Wednesday's standup" the naive way changes Monday's — the app addresses the occurrence you actually opened, and says so before it changes anything. Writes go to the calendar macOS already syncs, so an event created in Task Notes turns up in Google Calendar — without this app ever holding a token of its own. Pick which calendars are included from the ⚙ on the agenda.

Event data never leaves the machine.

Under the hood this is a small compiled EventKit helper (`helpers/tn-calendar`), not AppleScript — driving Calendar.app over Apple events takes about eleven seconds for a single week even when it returns nothing, which is far too slow to sit behind a request. EventKit answers in milliseconds and doesn't need Calendar.app running. macOS will ask for Calendar permission the first time. **Full Access** is needed to *read* your agenda; "Add Events Only" is enough to *add* events, and the app asks for only what each action requires.

Why not a Google sign-in? Because it would be strictly worse: a sensitive Calendar scope from an unverified personal app is the category a Workspace admin normally blocks, and it would mean storing a client secret and refresh token on disk. Going through the account macOS already holds needs no approval and no credentials here.

<br>

## Reminders that don't go quiet

Set a reminder for a day — tomorrow, in three days, next week — and from that day on it sits at the top of the board every time you open it.

When one comes due it **takes over the screen**. That is the point of it: it covers the app, ignores Escape, ignores a click outside, and waits. Being on another page is not an exemption — it will find you there.

Two buttons, and the difference between them is everything. **Done** clears it for good, with a tick that draws itself and a small burst of confetti, because finishing something should feel like something. **Ack — let me work** is the way back to your day: it buys quiet, and each successive ack buys less — an hour, then thirty minutes, twelve, five, two. Wave it away often enough and it turns red and tells you how many times you have. Behind it a quiet line keeps count: *2 reminders put off · back in 12 min*, with a **Show now** if you would rather deal with it. A reminder you never mark done keeps appearing on every later day too, labelled with the day it was actually for.

On macOS it also fires a desktop notification the first time you reach its day.

A **Reminders** tab lists everything you have set — overdue, today, later — with how many times each has been put off, how long it is currently quiet for, and when you set it. Move one to another day from the date field on its row, mark it done, reopen it, or delete it outright.

<br>

## Calendar & day context

Mark days as working, off, vacation or holiday; track home vs office and login/logout. The rest of the app uses that context — for example, Learning nudges you more gently on days you actually have room to breathe.

![Calendar](docs/screenshots/calendar.png)

<br>

## Every task, everywhere

The board is where you work a single day. The Tasks page is every task you have, across every day — grouped by date, filterable by state and project, and showing what each one is attached to.

![Tasks](docs/screenshots/tasks.png)

<br>

## Everything else

- **Kanban board** — To Do / In Progress / Blocked / Finished, drag between columns, confetti when you finish something
- **Carry-forward** — unfinished tasks follow you to the next day, with a carry count so you notice what keeps slipping
- **Global task view** — every task across every day, filterable by state and project
- **Estimates vs actuals** — estimate a task, then see it against the time you actually focused
- **Spotify control** — play/pause, skip, volume, seek and search-and-play against the desktop app (optional)
- **Day-aware suggestions** — the app knows if you're at the office, working from home or off, and suggests accordingly (it never schedules anything for you)
- **Things that have gone quiet** — stale projects, tasks, learning, ideas and documents, with keep / snooze / archive, so commitments don't silently pile up
- **Command palette** (⌘K) — every command that actually does something, plus document search
- **Search, keyboard shortcuts, and a motion language** that's meant to be felt more than noticed

<br>

## Every page, one click away

A page covers the sidebar. So the way to a page you were not already on used to be Escape, find it in the sidebar, click — three moves to do one thing. Now a strip across the top carries **every page, always**, with the one you are on lit up: hop straight from Docs to the graph to Review without going home in between. **☰ Today** is the way back to the board, and the tabs **drag to reorder** — the default is the order the app grew in, which is nobody's order.

Nothing up there closes, because there is nothing to close — the strip is a map of the app, not a list of what you happen to have opened. Pages switched off in Settings stay off it, and narrow windows drop the labels rather than the pages.

<br>

## How it looks

Flat liquid glass, and **no gradients anywhere** — not one, in about nine thousand lines of markup, styles and logic.

Two typefaces, each with one job. The interface is the system sans. Anything that is *prose* — a document, a page title, the day's date, a weekly reflection — is set in New York, the serif macOS already ships, at a measure that stops around 68 characters. A writing surface in a serif reads as something you compose in rather than something you configure. Navigation is drawn icons rather than emoji, which render differently on every machine and read as decoration where you want structure.

Depth comes from stacked translucency instead of painted light: three surface tiers over one still ground, hairline edges, a specular top edge, and a two-layer shadow (ambient spread plus a tight contact shadow) so a panel reads as a pane above the page rather than a rectangle with a drop shadow.

Glass needs something behind it or it reads as pale grey card, so a layer of flat colour blocks — softened by the compositor, still not a gradient — sits under everything for the panels above to refract. Dense grids and long-form reading damp it deliberately: a wash of colour under 11px event labels costs legibility and buys nothing.

<br>

## A note on animation and glass

This app is built on frosted glass — around forty `backdrop-filter` layers. That look has a bill attached, and it is not paid per layer, it is paid per *frame in which anything on screen moves*: the compositor re-renders every blur on the page, every frame, for as long as something is animating.

Which meant five 2.5px equaliser bars bouncing on the Spotify card cost **75% of a CPU core, sustained, for as long as music played** — measured on the real app, GPU process, twenty-second samples. Freezing just those bars: **1.4%**. The property being animated barely mattered (`height` 70.7%, `transform` 75.4%), so this was never a slow-property problem. `contain` did not help either, except `contain: strict`, which "helped" by collapsing the widget to nothing.

So the equaliser holds a static spread at rest and only animates while the pointer is on the card. The rule this leaves behind: **on a glass UI, nothing animates continuously unless someone is looking at it.**

<br>

## Install

On a Mac, in Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/aahannp/task-notes/main/install.sh | bash
```

That fetches the latest release, checks it against GitHub's SHA-256 for the file, and puts Task Notes in Applications. The app is not signed, and a disk image downloaded in a browser gets quarantined, which makes macOS refuse to open it; `install.sh` fetches with `curl`, which does not. Run it again any time to reinstall. Your notes are not touched: they live in `~/task-notes/data`, outside the app.

## Running it

Requires Node.js. There are no dependencies to install — the server uses only Node's standard library.

```bash
node server.js
```

Then open <http://localhost:4321>.

### Build the macOS app

```bash
npm install
npm run dist
```

That produces `dist-app/Task Notes-<version>-arm64.dmg`. The build is unsigned: a copy downloaded in a browser has to be allowed once in System Settings → Privacy & Security, which `install.sh` avoids.

<br>

## Driving it from Claude

There is an MCP server at `mcp/tasknotes.js` — stdio, zero dependencies, like everything else here. Point Claude Code at it and everything the app does, you can also ask for.

```bash
claude mcp add task-notes --scope user -- node ~/task-notes/mcp/tasknotes.js
```

Working inside this repo, the checked-in `.mcp.json` does the same thing without the setup.

**Fifty tools**, one per thing a person would say they are doing:

| | |
|---|---|
| **Tasks** | `list_tasks` · `add_task` · `update_task` · `link_tasks` |
| **Projects** | `list_projects` · `project_detail` · `add_project` · `update_project` |
| **Ideas** | `list_ideas` · `add_idea` · `update_idea` · `convert_idea` |
| **Learning** | `list_learning` · `add_learning` · `update_learning` |
| **Inbox** | `list_inbox` · `capture` · `process_inbox_item` |
| **Reminders** | `list_reminders` · `add_reminder` · `update_reminder` |
| **Backlog** | `list_backlog` · `add_backlog` · `update_backlog` · `promote_backlog` · `park_task` |
| **Documents** | `list_documents` · `read_document` · `write_document` · `update_document` |
| **Due** | `list_due` · `add_due` · `update_due` |
| **Task Graph** | `list_graph` · `pull_into_graph` · `clear_graph` · `learning_to_task` |
| **The day** | `day_summary` · `set_day` |
| **Focus** | `focus_summary` · `log_focus` |
| **Weekly review** | `read_review` · `write_review` |
| **Settings** | `get_settings` · `update_settings` |
| **History** | `recent_activity` |
| **Calendar** | `list_events` · `add_event` · `update_event` |
| **Music** | `play_music` |

`link_tasks` is the one worth calling out: it sets a real dependency between two tasks on the same day, so one cannot be finished until what it waits on is done. It refuses a loop, and `action: "unlink"` takes it off again.

**Nothing deletes.** Claude can create and change; removing a task, a project or a document stays something you do yourself, so a misread instruction cannot erase work. Two things come close and are deliberately reversible instead: `update_document` can archive a document and bring it back, and `update_settings` can hide a panel and show it again.

Everything goes through the running app's local HTTP API rather than the data directory. Every rule that keeps the data coherent — carry-forward lineage, day-local dependencies, the activity log, document bodies as real `.md` files, atomic writes — lives in `server.js`, and a second process editing files directly would honour none of it. So the app has to be open; if it isn't, the tools say so rather than guessing.

The app publishes its port to `data/port.json` when it starts and removes it on quit, which is how the MCP server finds it. And because there are now two writers, the app polls for changes it did not make and picks them up within fifteen seconds — a task added from a chat appears on the board on its own, and the next save from the app will not write over it.

### Seeing what it did

There is a **● MCP** pill in the header. Grey when nothing has connected, green when it has been used recently, amber when calls are failing — hover for the reason.

Open it for the panel: calls today and this week, sessions, error rate, a fourteen-day bar chart, a per-tool breakdown with median and p95 latency, the last failures with their real messages, and — the part that matters — **what Claude changed**, in words, newest first:

```
write_document   Created “Notes from chat”  #mtvgslnhqlzc          2m ago
add_project      Project created: Service auth phase 2             5m ago
add_backlog      In the backlog: read the s2s pfs again — 24 Sep   5m ago
add_task         Added to 2026-09-10: review the grants audit      6m ago
```

Every row is clickable and goes to the thing itself — the day, the document, the page. An assistant with write access to your work is only reasonable if you can see what it wrote.

Downloads do not pile up. Every release lands under a new filename, so a folder of 129 MB disk images builds quietly; unless Settings says otherwise, the previous one moves to the **Trash** — the Trash, not deleted — once the new one has finished. **Settings → When an update downloads** switches between *Replace the old one* and *Keep every version*.

The log lives in `data/mcp-log.jsonl`, one line per call, appended by the MCP server rather than sent to the app — so a call that failed *because the app was closed* is recorded too. It keeps the last 2000 lines.

### Priority

Every task carries one: **High**, **Normal** or **Low**, set from the task panel or over MCP. The three open columns lead with High and sink Low, and because the sort is stable, any order you set by dragging survives inside a band.

**Finished is deliberately not sorted this way.** Once something is done its priority is history; the useful order is the one you did them in, oldest first, so the column reads as the story of the day.

<br>

## Keeping it current by itself

`skills/` holds a Claude Code skill that watches the conversation you are already having and records what is durable — a learning becomes a document, a piece of work becomes a project, a next step becomes a task — deduping against what is there and staying quiet when nothing qualifies. It reaches the app through the MCP server. See `skills/README.md` to install it.

<br>

## Two laptops

The data folder can be a git repository of its own. Committing is the offline copy and pushing is the sync — which is the whole reason for git rather than something bespoke: an edit made on a plane is just a commit that has not been pushed yet.

```bash
cd ~/task-notes/data
git init -b main
git add -A && git commit -m "task notes data"
git remote add origin <your private repo url>
git push -u origin main
```

Nothing in the app creates a repository or a remote on its own — where your work goes is a decision, not a side effect of launching something. Until you do the above, the **Sync** pill says *not set up* and behaves exactly as before.

Once it is set up: the app **pulls before the server starts**, pushes when you leave the window, every five minutes, and on quit. That last one is what makes switching machines work — closing the lid leaves everything pushed before you open the other laptop. Offline, edits still commit locally and go up next time.

**Four things never travel.** `port.json` most of all: it says where *this* machine's server is listening, and a synced copy would have one laptop's MCP server dialling the other's port. Also `mini-window.json` (window position), `mcp-log.jsonl` (append-only, would conflict every time) and `.sync-ack`.

**The Spotify token is handled specially.** `spotify-user.json` is rewritten whenever the access token refreshes — roughly hourly — so committing it naively would mean a commit an hour, each carrying a live credential into history that outlives any later rotation. It is only committed when the *refresh* token actually changes.

**Commit hooks are turned off in the data repo.** Cloning it on a work machine picks up whatever hooks are configured globally, which on ours means a secret scanner — and it would block the sync outright on a folder that deliberately holds an OAuth token. The repo gets its own empty hooks directory rather than a `--no-verify` on a scanner doing its job somewhere it was never meant to run.

The **⟳** next to the Sync pill does it on demand: pull, push, then re-read the day, the stores and whichever page is open — pulling files that nothing looks at is not syncing.

If a machine has no history at all, the board says which folder it is reading and whether that folder is connected to anything. An empty board on a new laptop looks exactly like an empty board on a new day, and the difference is the whole problem.

### When both machines changed

Nothing is ever merged automatically. Every write in this app rewrites a whole file, so a three-way merge would produce something neither machine wrote. Instead the local side is parked on a `local-<timestamp>` branch, the remote is taken as canonical, and the app says so until you have looked:

> **Both machines changed things.** Your local work is safe on the branch `local-2026-09-11T23-16-08`, and the version from the other machine is what you are looking at now.

The branch is never deleted. *I've looked at it* only stops the warning, and it survives quitting the app — the warning is read back off the repository rather than remembered, so closing the lid cannot quietly clear a notice about work still sitting unread on a branch.

Every record now carries `updatedAt`, stamped server-side by comparing against what was on disk, so a future merge can tell two versions of the same task apart. It is set once per real change and never by a no-op save.

<br>

## Updating

An installed copy keeps itself up to date (`updater.js`). A few times a day it checks this repo's latest release; when there is a newer one it downloads the `.dmg` in the background into the app's own folder, checks it against GitHub's SHA-256 for the file, copies the app out of it and checks that it really is Task Notes and the version promised. Then a **Restart to update** chip appears in the header.

The new version goes in when you quit, or straight away from **Restart now** in the Version panel. The stock updaters for Electron refuse an unsigned app, so this does it the plain way: a small script waits for the app to be gone (after it has pushed your notes), renames the old app out of Applications and the new one in — two renames on one disk — and puts the old one back if the second fails. The next launch says *Updated to …* once.

A copy that cannot replace itself — run from source, straight from the disk image, or from a folder it cannot write to — says why in the Version panel and falls back to downloading the `.dmg` into Downloads (with **Move to Applications** when it is running from the disk image). Your data is untouched either way; it lives outside the app.

<br>

## Your data

Everything lives in `data/`, which is git-ignored:

| file | holds |
|---|---|
| `YYYY-MM-DD.json` | that day's tasks |
| `YYYY-MM-DD.meta.json` | that day's login/logout, location, day type, focus sessions, today's learning |
| `projects.json` | projects |
| `learning.json` | the learning bag |
| `ideas.json` | ideas |
| `activity.json` | the activity log that feeds project history and the weekly review |
| `reviews.json` | weekly reflections and frozen week snapshots |
| `captures.json` | the capture inbox |
| `reminders.json` | reminders, and how many times each has been waved away |
| `backlog.json` | work parked for later, and the task each item became |
| `documents.json` | document metadata (never bodies) |
| `docs/<id>.md` | one plain markdown file per document — readable outside the app |
| `port.json` | where the app is listening, so the MCP server can find it; removed on quit |
| `mcp-log.jsonl` | one line per MCP call — what was asked, what changed, how long it took |
| `.gitignore`, `.sync-ack` | written by the sync; the things that must never travel, and the conflict you have already seen |
| `docs/<id>.versions.json` | recent version history for that document |
| `assets/<id>/…` | images embedded in that document |

Plain JSON you can read, back up, grep, or edit by hand. The desktop app stores it in `~/task-notes/data`; set `TASKNOTES_DATA` to point it somewhere else.

Nothing leaves your machine. The only outbound calls are the ones Spotify makes if you choose to use it.

<br>

## Keyboard shortcuts

| key | |
|---|---|
| `N` | add a task |
| `/` | search |
| `F` | focus mode |
| `T` `P` `L` `I` `W` | Tasks · Projects · Learning · Ideas · Weekly Review |
| `C` | capture a thought |
| `D` | day planner (day types, jump to a day) |
| `S` | summary |
| `/` (in a document) | block menu |
| `⌘B` `⌘I` `⌘K` (in a document) | bold · italic · link |
| `⌘K` | command palette |
| `⌘⇧Space` | global quick capture (anywhere on macOS) |
| `←` `→` | previous / next day |
| `Esc` | close whatever's open |

<br>

## Architecture

Deliberately small and boring so it stays hackable:

- **`server.js`** — a zero-dependency Node HTTP server. Serves the frontend and a small JSON API over the files above.
- **`public/vendor/`** — the one piece of third-party code in the app: `mermaid.min.js`, pinned, vendored rather than fetched from a CDN so diagrams work offline and nothing about a document leaves the machine. It is loaded lazily, so a document without a diagram never pays for it.
- **`public/index.html`** — the entire frontend. One file: markup, styles and logic, including a dependency-free markdown parser, sanitiser and highlighter.
- **`public/mini.html` / `public/capture.html`** — the two small native companion windows.
- **`helpers/tn-calendar.swift`** — an EventKit helper that prints JSON: reads your agenda, and creates, edits and deletes events. It takes the occurrence's start date alongside the event id, because every occurrence of a recurring series shares one identifier and looking one up by id alone returns the first. Built by `npm run build:helper`, which `npm run dist` runs for you.
- **`main.js` / `preload.js`** — the Electron shell for the macOS app, the Focus companion and Quick Capture windows, and native notifications, talking over a tiny explicit IPC bridge.

<br>

## License

MIT
