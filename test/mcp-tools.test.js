// What the MCP server offers Claude now that some pages are gone, and what it
// shows of a note — over real stdio JSON-RPC, against a real server on a
// throwaway data directory, the path Claude actually takes.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-mcp-tools-'));
const PORT = 6130 + Math.floor(Math.random() * 30);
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
  // The MCP server finds the app through the port file the server writes.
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
async function api(method, p, body) {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json' }, body: body == null ? undefined : JSON.stringify(body) });
  return r.json();
}

// ------------------------------------------------------------ what is offered

test('tools for removed pages are not offered; the ones still in the app are', async () => {
  const names = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  for (const gone of ['list_projects', 'project_detail', 'add_project', 'update_project', 'convert_idea',
    'list_reminders', 'add_reminder', 'update_reminder', 'list_due', 'add_due', 'update_due',
    'list_graph', 'pull_into_graph', 'clear_graph', 'focus_summary', 'log_focus',
    'read_review', 'write_review']) {
    assert.ok(!names.includes(gone), gone + ' is not offered');
  }
  assert.deepStrictEqual(names.filter((n) => n.startsWith('nutrition_')), []);
  for (const kept of ['list_tasks', 'add_task', 'update_task', 'link_tasks', 'list_ideas', 'add_idea',
    'list_learning', 'learning_to_task', 'list_inbox', 'capture', 'process_inbox_item', 'list_backlog',
    'list_documents', 'read_document', 'write_document', 'update_document', 'day_summary', 'set_day',
    'get_settings', 'update_settings', 'recent_activity', 'list_events', 'play_music',
    'gym_summary', 'list_workouts', 'exercise_progress', 'log_workout',
    'list_checklist', 'add_checklist_item', 'update_checklist_item', 'tick_checklist_item', 'checklist_history',
    'log_weight', 'weight_history']) {
    assert.ok(names.includes(kept), kept + ' is still offered');
  }
});

test('a hidden tool still answers when called by name', async () => {
  const r = await call('list_projects');
  assert.ok(!r.error, r.text);
});

// ------------------------------------------------------------------ settings

test('a removed page cannot be switched back on, and nothing changes', async () => {
  const r = await call('update_settings', { pages: { projects: true, ideas: true } });
  assert.ok(r.error);
  assert.match(r.text, /The Projects page was removed from the app for good/);
  const s = (await api('GET', '/api/store?name=settings')).value || {};
  assert.ok(!(s.pages && 'ideas' in s.pages), 'not even the page that could have been');
  // Hiding one is harmless, and a page still in the app switches as before.
  const ok = await call('update_settings', { pages: { focus: false, ideas: true } });
  assert.ok(!ok.error, ok.text);
  assert.match(ok.text, /ideas shown/);
});

test('turning the Tasks page back on is refused without suggesting tasks are gone', async () => {
  const r = await call('update_settings', { pages: { Tasks: true, focus: true } });
  assert.ok(r.error);
  assert.match(r.text, /The Tasks and Focus pages were removed from the app for good/);
  assert.match(r.text, /tasks themselves are still on Today/);
});

test('settings no longer list a removed page as a switch', async () => {
  const r = await call('get_settings');
  assert.doesNotMatch(r.text, /^\s+focus:/m);
  assert.match(r.text, /Removed from the app for good/);
});

test('tools still offered no longer ask for a project, and a day says nothing of focus', async () => {
  const tools = (await rpc('tools/list', {})).result.tools;
  const asks = tools.filter((t) => t.inputSchema && t.inputSchema.properties && 'projectId' in t.inputSchema.properties);
  assert.deepStrictEqual(asks.map((t) => t.name), []);
  const day = tools.find((t) => t.name === 'day_summary');
  assert.doesNotMatch(day.description, /focus/i);
  const r = await call('day_summary', { date: '2026-01-05' });
  assert.ok(!r.error, r.text);
  assert.doesNotMatch(r.text, /Focused/);
  // A task can still carry one when asked by name — older conversations may.
  const t = await call('add_task', { text: 'kept for later', date: '2026-01-05', projectId: 'p1' });
  assert.ok(!t.error, t.text);
});

// ------------------------------------------------------------------ read_document

test('read_document shows the highlights, strikethroughs and comments', async () => {
  const text = 'Buy milk and bread. Call the bank tomorrow.';
  const { document } = await api('POST', '/api/documents', { title: 'Errands', content: text });
  await api('PUT', '/api/documents/' + document.id, {
    highlights: [
      { id: 'h1', start: 4, end: 8, quote: 'milk' },
      { id: 'h2', start: 20, end: 33, quote: 'Call the bank', kind: 'strike' },
    ],
    comments: [
      { id: 'c1', body: 'oat milk please', quote: 'milk', start: 4, end: 8 },
      { id: 'c2', body: 'done already', quote: 'bread', start: 13, end: 18, done: true },
      { id: 'c3', body: 'about a thing', quote: 'a word', start: 0, end: 0 },
    ],
  });
  const r = await call('read_document', { id: document.id });
  assert.ok(!r.error, r.text);
  assert.ok(r.text.startsWith('# Errands\n\n' + text), 'the note itself first, as before');
  assert.match(r.text, /Highlights and strikethroughs:\n- highlight: “milk”\n- strike: “Call the bank”/);
  assert.match(r.text, /Comments:/);
  assert.match(r.text, /- \[open\] oat milk please {2}— on “milk”/);
  assert.match(r.text, /- \[done\] done already {2}— on “bread”/);
  assert.match(r.text, /- \[open\] about a thing {2}— the words it was on were deleted/);
});

test('a note with no marks reads exactly as before', async () => {
  const { document } = await api('POST', '/api/documents', { title: 'Plain', content: 'just text' });
  const r = await call('read_document', { id: document.id });
  assert.strictEqual(r.text, '# Plain\n\njust text');
});

test('rewriting a note through MCP keeps its marks on their words', async () => {
  const { document } = await api('POST', '/api/documents', { title: 'Plan', content: 'step one\nstep two' });
  await api('PUT', '/api/documents/' + document.id, {
    highlights: [{ id: 'h1', start: 9, end: 17, quote: 'step two' }],
    comments: [{ id: 'c1', body: 'why?', quote: 'step one', start: 0, end: 8 }],
  });
  const w = await call('write_document', { id: document.id, mode: 'replace', content: 'step zero\nstep one\nstep two' });
  assert.ok(!w.error, w.text);
  const r = await call('read_document', { id: document.id });
  assert.match(r.text, /- highlight: “step two”/);
  assert.match(r.text, /- \[open\] why\? {2}— on “step one”/);
  const d = (await api('GET', '/api/documents/' + document.id)).document;
  assert.deepStrictEqual([d.highlights[0].start, d.highlights[0].end], [19, 27]);
  assert.deepStrictEqual([d.comments[0].start, d.comments[0].end], [10, 18]);
});

test('a search through MCP shows where the words are', async () => {
  await api('POST', '/api/documents', { title: 'Trip', content: 'Pack the passport and the charger before Friday.' });
  const r = await call('list_documents', { q: 'passport' });
  assert.match(r.text, /- Trip {2}#\w+\n {4}Pack the passport/);
});

// ------------------------------------------------------------------ checklist

const DAY = (n) => {
  const d = new Date(); d.setDate(d.getDate() + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
const idOf = (text) => text.match(/#(\S+)/)[1];

test('a routine is added, listed for today, ticked and unticked', async () => {
  const a = await call('add_checklist_item', { text: 'Skin care PM' });
  assert.ok(!a.error, a.text);
  assert.match(a.text, /^On the checklist: Skin care PM — ↻ Every day  #/);
  const id = idOf(a.text);
  assert.match((await call('list_checklist')).text, new RegExp('- \\[ \\] Skin care PM .*#' + id));
  assert.ok(!(await call('tick_checklist_item', { id })).error);
  assert.match((await call('list_checklist')).text, new RegExp('- \\[x\\] Skin care PM .*#' + id));
  await call('tick_checklist_item', { id, done: false });
  assert.match((await call('list_checklist')).text, new RegExp('- \\[ \\] Skin care PM .*#' + id));
});

test('custom days are named, and custom with none is refused', async () => {
  const bad = await call('add_checklist_item', { text: 'Football', repeat: 'custom' });
  assert.ok(bad.error);
  assert.match(bad.text, /custom needs at least one day/);
  const ok = await call('add_checklist_item', { text: 'Football', repeat: 'custom', days: ['Sat', 'Wed'] });
  assert.ok(!ok.error, ok.text);
  assert.match(ok.text, /↻ Wed · Sat/);
});

test('a routine can be renamed and given new skip days', async () => {
  const id = idOf((await call('add_checklist_item', { text: 'Gym' })).text);
  const r = await call('update_checklist_item', { id, text: 'Gym PPL', repeat: 'custom', days: ['Mon', 'Tue', 'Thu', 'Fri'] });
  assert.ok(!r.error, r.text);
  assert.match(r.text, /Gym PPL — ↻ Skips Sun · Wed · Sat/);
  const none = await call('update_checklist_item', { id });
  assert.ok(none.error);
  assert.match(none.text, /nothing to change/);
});

test('a new schedule keeps the old one for the days before', async () => {
  const { item } = await api('POST', '/api/store?name=checklist', {
    text: 'Meds', repeat: { mode: 'weekdays', days: [1, 2, 3, 4, 5] },
    createdAt: Date.parse(DAY(-10) + 'T09:00:00'), done: {},
  });
  const r = await call('update_checklist_item', { id: item.id, repeat: 'daily' });
  assert.ok(!r.error, r.text);
  const saved = (await api('GET', '/api/store?name=checklist')).value.find((c) => c.id === item.id);
  assert.deepStrictEqual(saved.pastRepeats.map((p) => [p.mode, p.until]), [['weekdays', DAY(0)]]);
  assert.strictEqual(saved.repeat.mode, 'daily');
});

test('a day that has not happened, or before the item existed, cannot be ticked', async () => {
  const id = idOf((await call('add_checklist_item', { text: 'Protein 150g' })).text);
  const future = await call('tick_checklist_item', { id, date: DAY(1) });
  assert.ok(future.error);
  assert.match(future.text, /can't tick a day that hasn't happened yet/);
  const before = await call('tick_checklist_item', { id, date: DAY(-3) });
  assert.ok(before.error);
  assert.match(before.text, /that is before Protein 150g existed \(added /);
});

test('history shows each routine with its streak, and leaves one-offs out', async () => {
  const id = idOf((await call('add_checklist_item', { text: 'Journal' })).text);
  await call('tick_checklist_item', { id });
  await call('add_checklist_item', { text: 'Reply to Priya', repeat: 'once' });
  const h = await call('checklist_history', { days: 7 });
  assert.ok(!h.error, h.text);
  assert.match(h.text, /Journal {2}[–■·○]{6}■ {2}streak 1 · 1\/1/);
  assert.doesNotMatch(h.text, /Reply to Priya/);
  assert.ok((await call('checklist_history', { days: 0 })).error, 'days below 1 is refused');
});

test('days given without a repeat mean just those days', async () => {
  const r = await call('add_checklist_item', { text: 'Swim', days: ['Tue', 'Thu'] });
  assert.ok(!r.error, r.text);
  assert.match(r.text, /Swim — ↻ Tue · Thu/);
});

test('a date that does not exist is refused', async () => {
  const id = idOf((await call('add_checklist_item', { text: 'Stretch' })).text);
  const r = await call('tick_checklist_item', { id, date: '2026-02-30' });
  assert.ok(r.error);
  assert.match(r.text, /2026-02-30 is not a real day/);
});

test('weight is offered under plain names, and keeps its hundredths', async () => {
  const r = await call('log_weight', { kg: 77.15, date: '2026-12-11' });
  assert.ok(!r.error, r.text);
  assert.match(r.text, /^Logged 77\.15 kg for 2026-12-11/);
  const h = await call('weight_history', { days: 30 });
  assert.ok(!h.error, h.text);
  assert.match(h.text, /77\.15/);
});

test('history over two weeks or more also gives the rate by week', async () => {
  await call('add_checklist_item', { text: 'Read 10 pages' });
  const h = await call('checklist_history', { days: 14 });
  assert.ok(!h.error, h.text);
  assert.match(h.text, /\nBy week \(due days done\): .*\d+% \(\d+\/\d+\)/);
  assert.doesNotMatch((await call('checklist_history', { days: 7 })).text, /By week/);
});
