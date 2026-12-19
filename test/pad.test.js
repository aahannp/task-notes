// The pad (/pad) and the rules that keep the server to this Mac, driven over
// real HTTP against a throwaway data directory like the other server tests.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-pad-'));
const PORT = 6030 + Math.floor(Math.random() * 40);
const BASE = 'http://127.0.0.1:' + PORT;
let server;

// Raw requests, so Host and Origin can be set the way a hostile page would.
function raw(method, p, headers, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: headers || {} }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch {} resolve({ code: res.statusCode, text: d, body: j }); });
    });
    req.on('error', reject);
    if (body != null) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}
const json = { 'Content-Type': 'application/json' };

before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT), TASKNOTES_DATA: DIR }), stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(BASE + '/api/rev'); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
});
after(() => { if (server) server.kill(); fs.rmSync(DIR, { recursive: true, force: true }); });

// ------------------------------------------------------------------ the pad

test('/pad serves the pad, with the editor from the vendored copy', async () => {
  const r = await raw('GET', '/pad');
  assert.strictEqual(r.code, 200);
  assert.match(r.text, /\/vendor\/monaco\/vs\/loader\.js/);
  assert.doesNotMatch(r.text, /https?:\/\/(cdn|unpkg|jsdelivr)/, 'nothing is fetched from a CDN');
  assert.strictEqual((await raw('GET', '/vendor/monaco/vs/loader.js')).code, 200);
  assert.strictEqual((await raw('GET', '/vendor/monaco/vs/editor/editor.main.js')).code, 200);
});

test('the trimmed language workers are really gone, and the pad never asks for them', () => {
  const vs = path.join(__dirname, '..', 'public', 'vendor', 'monaco', 'vs');
  const left = fs.readdirSync(path.join(vs, 'assets')).filter((f) => /^(ts|json|css|html)\.worker-/.test(f));
  assert.deepStrictEqual(left, []);
  const pad = fs.readFileSync(path.join(__dirname, '..', 'public', 'pad.html'), 'utf8');
  for (const ns of ['typescript', 'json', 'css', 'html']) assert.match(pad, new RegExp('monaco\\.' + ns + ','));
  assert.match(pad, /setModeConfiguration/);
});

let docId;
test('a document remembers its language, and changing it is not an edit', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Pad test', content: 'fn main() {}', language: 'rust' });
  assert.strictEqual(c.code, 201);
  docId = c.body.document.id;
  assert.strictEqual(c.body.document.language, 'rust');
  const p = await raw('PUT', '/api/documents/' + docId, json, { language: 'go' });
  assert.strictEqual(p.body.document.language, 'go');
  assert.strictEqual(p.body.document.version, 1, 'no version for a language change');
  const v = await raw('GET', '/api/documents/' + docId + '/versions');
  assert.strictEqual(v.body.versions.length, 0, 'and nothing snapshotted');
});

test('a nonsense language is ignored, not stored', async () => {
  const p = await raw('PUT', '/api/documents/' + docId, json, { language: '<script>' });
  assert.strictEqual(p.body.document.language, 'go');
});

test('documents from before the pad read as having no language', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Old style', content: '# hi' });
  assert.strictEqual(c.body.document.language, '');
});

test('the pad saves with baseVersion, and a stale save is refused', async () => {
  const a = await raw('PUT', '/api/documents/' + docId, json, { content: 'one', baseVersion: 1 });
  assert.strictEqual(a.code, 200);
  const stale = await raw('PUT', '/api/documents/' + docId, json, { content: 'two', baseVersion: 1 });
  assert.strictEqual(stale.code, 409, 'an edit made elsewhere is not silently overwritten');
  const g = await raw('GET', '/api/documents/' + docId);
  assert.strictEqual(g.body.document.content, 'one');
});

test('comments ride along with a doc: bounded, cleaned, and not an edit', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Comments', content: 'hello ==world==' });
  const id = c.body.document.id;
  assert.deepStrictEqual(c.body.document.comments || [], [], 'a new doc has none');
  const p = await raw('PUT', '/api/documents/' + id, json, { comments: [
    { id: 'c1', body: 'so cute', quote: 'world', start: 8, end: 13, at: 1, extra: 'not stored' },
    { id: 'c2', body: '   ' },            // nothing said: dropped
    { nope: true },                       // not a comment at all: dropped
  ] });
  assert.strictEqual(p.code, 200);
  assert.strictEqual(p.body.document.version, 1, 'a comment is not a new version');
  assert.deepStrictEqual(p.body.document.comments,
    [{ id: 'c1', body: 'so cute', quote: 'world', start: 8, end: 13, at: 1, done: false }]);
  const g = await raw('GET', '/api/documents/' + id);
  assert.strictEqual(g.body.document.comments[0].body, 'so cute', 'and they are there on the next read');
  assert.strictEqual(g.body.document.content, 'hello ==world==', 'the text is untouched');
});

test('highlights and strikethroughs are kept beside the text, never in it', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Marks', content: 'one two three' });
  const id = c.body.document.id;
  const p = await raw('PUT', '/api/documents/' + id, json, { highlights: [
    { id: 'h1', start: 0, end: 3, quote: 'one' },
    { id: 'h2', start: 8, end: 13, quote: 'three', kind: 'strike' },
    { id: 'h3', start: 5, end: 5 },                 // empty: dropped
    { id: 'h4', start: 4, end: 7, kind: 'blink' },  // unknown kind: a highlight
  ] });
  assert.strictEqual(p.code, 200);
  assert.strictEqual(p.body.document.version, 1, 'a mark is not a new version');
  assert.strictEqual(p.body.document.content, 'one two three', 'the text is untouched');
  assert.deepStrictEqual(p.body.document.highlights.map((h) => [h.id, h.start, h.end, h.kind]),
    [['h1', 0, 3, 'hl'], ['h2', 8, 13, 'strike'], ['h4', 4, 7, 'hl']]);
  const g = await raw('GET', '/api/documents/' + id);
  assert.strictEqual(g.body.document.highlights.length, 3, 'and they are there on the next read');
});

test('a new doc comes back the shape a read does, with no comments or marks yet', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Fresh', content: 'hi' });
  assert.strictEqual(c.code, 201);
  assert.deepStrictEqual(c.body.document.comments, []);
  assert.deepStrictEqual(c.body.document.highlights, []);
});

test('searching finds the words inside a note, and shows a little of it', async () => {
  const inBody = await raw('POST', '/api/documents', json, { title: 'Animals',
    content: 'Some words to start with. ' + 'filler '.repeat(20) + 'the Zebracorn lives here, ' + 'more filler '.repeat(20) });
  const inTitle = await raw('POST', '/api/documents', json, { title: 'zebracorn facts',
    content: 'It begins like this, and then it goes on. ' + 'and on '.repeat(30) });
  await raw('POST', '/api/documents', json, { title: 'Nothing to see', content: 'plain words' });
  const r = await raw('GET', '/api/documents?q=' + encodeURIComponent('ZEBRAcorn'));
  assert.strictEqual(r.code, 200);
  assert.deepStrictEqual(r.body.documents.map((d) => d.id).sort(),
    [inBody.body.document.id, inTitle.body.document.id].sort(), 'only the two that have the words, either case');
  const a = r.body.documents.find((d) => d.id === inBody.body.document.id).snippet;
  assert.match(a, /the Zebracorn lives/, 'around the first place the words are');
  assert.ok(a.startsWith('…') && a.endsWith('…'), a);
  assert.ok(a.length >= 60 && a.length <= 110, 'about 80 characters, not the whole note: ' + a.length);
  const t = r.body.documents.find((d) => d.id === inTitle.body.document.id).snippet;
  assert.ok(t.startsWith('It begins like this'), 'a title match shows how the note begins: ' + t);
  const all = await raw('GET', '/api/documents');
  assert.ok(all.body.documents.length >= 3);
  assert.ok(all.body.documents.every((d) => !('snippet' in d)), 'no search, no change to the list');
});

test('a search snippet sits on the words even near the end, or after letters that grow when lowered', async () => {
  const end = await raw('POST', '/api/documents', json, { title: 'Ends',
    content: 'opening words '.repeat(10) + 'and the quokka' });
  const r = await raw('GET', '/api/documents?q=quokka');
  const a = r.body.documents.find((d) => d.id === end.body.document.id).snippet;
  assert.ok(a.endsWith('the quokka') && a.startsWith('…'), a);
  assert.ok(a.length >= 75, 'a full snippet, not a short tail: ' + a.length);
  // "İ" lowers to two characters; the snippet must still be around the match.
  const odd = await raw('POST', '/api/documents', json, { title: 'Odd letters',
    content: 'İ'.repeat(60) + ' some middle text ' + 'x'.repeat(40) + ' the kiwifruit is here ' + 'y'.repeat(60) });
  const k = await raw('GET', '/api/documents?q=kiwifruit');
  const b = k.body.documents.find((d) => d.id === odd.body.document.id).snippet;
  assert.match(b, /the kiwifruit is here/);
});

test('a text save and a marks save landing together both count', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Two saves', content: 'one' });
  const id = c.body.document.id;
  // The marks save arrives first but its body is slow; the text save lands
  // whole in between. The slow one must not write back what it saw before.
  const slow = new Promise((resolve, reject) => {
    const data = JSON.stringify({ highlights: [{ id: 'h1', start: 0, end: 3, quote: 'one' }] });
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/documents/' + id, method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      res.resume(); res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.write(data.slice(0, 4));
    setTimeout(() => req.end(data.slice(4)), 300);
  });
  await new Promise((r) => setTimeout(r, 80));
  const fast = await raw('PUT', '/api/documents/' + id, json, { content: 'one two', baseVersion: 1 });
  assert.strictEqual(fast.body.document.version, 2);
  assert.strictEqual(await slow, 200);
  const g = (await raw('GET', '/api/documents/' + id)).body.document;
  assert.strictEqual(g.content, 'one two');
  assert.strictEqual(g.version, 2, 'the version never goes backwards');
  assert.deepStrictEqual(g.highlights.map((h) => [h.start, h.end]), [[0, 3]], 'and the marks are kept');
});

test('an edit that says nothing of the marks (Claude, through MCP) carries them along', async () => {
  //            0     6    11    17   22
  const text = 'alpha beta gamma beta delta';
  const c = await raw('POST', '/api/documents', json, { title: 'Moving marks', content: text });
  const id = c.body.document.id;
  await raw('PUT', '/api/documents/' + id, json, {
    highlights: [
      { id: 'h1', start: 17, end: 21, quote: 'beta' },                  // the second beta
      { id: 'h2', start: 11, end: 16, quote: 'gamma', kind: 'strike' },
      { id: 'h3', start: 22, end: 27, quote: 'delta' },
    ],
    comments: [
      { id: 'c1', body: 'first', quote: 'alpha', start: 0, end: 5 },
      { id: 'c2', body: 'on gamma', quote: 'gamma', start: 11, end: 16 },
    ],
  });
  // A line added at the top and "gamma " taken out.
  //               0         9     15   20   25
  const next = 'NEW LINE\nalpha beta beta delta';
  const p = await raw('PUT', '/api/documents/' + id, json, { content: next });
  assert.strictEqual(p.code, 200);
  const d = (await raw('GET', '/api/documents/' + id)).body.document;
  const hl = Object.fromEntries(d.highlights.map((h) => [h.id, [h.start, h.end, next.slice(h.start, h.end)]]));
  assert.deepStrictEqual(hl.h1, [20, 24, 'beta'], 'the same beta, not the nearer first one');
  assert.deepStrictEqual(hl.h3, [25, 30, 'delta']);
  assert.ok(!hl.h2, 'struck words that are gone take their strike with them');
  const cm = Object.fromEntries(d.comments.map((x) => [x.id, x]));
  assert.deepStrictEqual([cm.c1.start, cm.c1.end], [9, 14]);
  assert.strictEqual(cm.c2.start, cm.c2.end, 'a comment whose words are gone stays, empty');
  assert.strictEqual(cm.c2.body, 'on gamma');
});

test('words added right where a mark starts go in front of it, even with an earlier copy close by', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Cats', content: 'cat and cat' });
  const id = c.body.document.id;
  await raw('PUT', '/api/documents/' + id, json, { highlights: [{ id: 'h1', start: 8, end: 11, quote: 'cat' }] });
  const next = 'cat and much more text cat';
  await raw('PUT', '/api/documents/' + id, json, { content: next });
  const h = (await raw('GET', '/api/documents/' + id)).body.document.highlights;
  assert.deepStrictEqual(h.map((x) => [x.start, x.end]), [[23, 26]], 'still the second cat');
  // Typed in front of it, beginning with the same letter ("cow " before "cat").
  const c2 = await raw('POST', '/api/documents', json, { title: 'Cows', content: 'cat hi cat' });
  await raw('PUT', '/api/documents/' + c2.body.document.id, json, { highlights: [{ id: 'h1', start: 7, end: 10, quote: 'cat' }] });
  await raw('PUT', '/api/documents/' + c2.body.document.id, json, { content: 'cat hi cow and a good many more words cat' });
  const h2 = (await raw('GET', '/api/documents/' + c2.body.document.id)).body.document.highlights;
  assert.deepStrictEqual(h2.map((x) => [x.start, x.end]), [[38, 41]]);
  // Added at the very end, nothing before it moves onto the new copy.
  const c3 = await raw('POST', '/api/documents', json, { title: 'Append', content: 'ab' });
  await raw('PUT', '/api/documents/' + c3.body.document.id, json, { highlights: [{ id: 'h1', start: 0, end: 2, quote: 'ab' }] });
  await raw('PUT', '/api/documents/' + c3.body.document.id, json, { content: 'abab' });
  const h3 = (await raw('GET', '/api/documents/' + c3.body.document.id)).body.document.highlights;
  assert.deepStrictEqual(h3.map((x) => [x.start, x.end]), [[0, 2]]);
});

test('words added after a mark that end with the same words leave the mark where it was', async () => {
  const cases = [
    // [before, mark start, mark end, after, where it should be]
    ['I like cat.', 7, 10, 'I like cat and another cat.', 7],
    ['- milk\n- eggs\n', 2, 6, '- milk\n- oat milk\n- eggs\n', 2],
    ['x\nTODO buy milk\ny', 2, 15, 'x\nTODO buy milk\nTODO buy milk\ny', 2],
    // The mirror: typed in front, starting with the mark's own letter.
    ['cat cat', 4, 7, 'cat cow cat', 8],
  ];
  for (const [before, s, e, after, want] of cases) {
    const c = await raw('POST', '/api/documents', json, { title: 'Same words', content: before });
    const id = c.body.document.id;
    const quote = before.slice(s, e);
    await raw('PUT', '/api/documents/' + id, json, {
      highlights: [{ id: 'h1', start: s, end: e, quote }],
      comments: [{ id: 'c1', body: 'note', start: s, end: e, quote }],
    });
    await raw('PUT', '/api/documents/' + id, json, { content: after });
    const d = (await raw('GET', '/api/documents/' + id)).body.document;
    assert.deepStrictEqual(d.highlights.map((x) => [x.start, x.end]), [[want, want + e - s]], JSON.stringify(after));
    assert.deepStrictEqual(d.comments.map((x) => [x.start, x.end]), [[want, want + e - s]], JSON.stringify(after));
  }
});

test('an edit in two places keeps marks on repeated lines on their own line', async () => {
  const text = '# Standup\n\nMon: review PR\nTue: review PR\nWed: review PR\n';
  const c = await raw('POST', '/api/documents', json, { title: 'Standup', content: text });
  const id = c.body.document.id;
  const at = (line) => text.indexOf(line) + 5;          // "review PR" on that line
  await raw('PUT', '/api/documents/' + id, json, {
    highlights: [
      { id: 'mon', start: at('Mon'), end: at('Mon') + 9, quote: 'review PR', kind: 'strike' },
      { id: 'tue', start: at('Tue'), end: at('Tue') + 9, quote: 'review PR', kind: 'strike' },
      { id: 'wed', start: at('Wed'), end: at('Wed') + 9, quote: 'review PR' },
    ],
    comments: [{ id: 'cwed', body: 'ask Sam', start: at('Wed'), end: at('Wed') + 9, quote: 'review PR' }],
  });
  // The heading renamed and a line added at the end: two changes at once.
  const next = '# Daily standup\n\nMon: review PR\nTue: review PR\nWed: review PR\nThu: retro\n';
  await raw('PUT', '/api/documents/' + id, json, { content: next });
  const d = (await raw('GET', '/api/documents/' + id)).body.document;
  const lineOf = (m) => next.slice(next.lastIndexOf('\n', m.start - 1) + 1, m.end);
  const hl = Object.fromEntries(d.highlights.map((h) => [h.id, lineOf(h)]));
  assert.deepStrictEqual(hl, { mon: 'Mon: review PR', tue: 'Tue: review PR', wed: 'Wed: review PR' });
  assert.strictEqual(lineOf(d.comments[0]), 'Wed: review PR');
});

test('marks sent from a page that had not seen the latest text find their words again', async () => {
  const t1 = 'A long introduction that is about to be cut away entirely by an edit. \n\nPlan\nThe risk is the migration itself.';
  const c = await raw('POST', '/api/documents', json, { title: 'PlanB', content: t1 });
  const id = c.body.document.id;
  // Claude cuts the introduction.
  const t2 = t1.slice(t1.indexOf('Plan'));
  await raw('PUT', '/api/documents/' + id, json, { content: t2, baseVersion: 1 });
  // A marks save made against the old text lands after it.
  const s1 = t1.indexOf('the migration'), s2 = t1.indexOf('Plan');
  await raw('PUT', '/api/documents/' + id, json, {
    highlights: [{ id: 'h1', start: s1, end: s1 + 13, quote: 'the migration' }, { id: 's1', start: s2, end: s2 + 4, quote: 'Plan', kind: 'strike' }],
    comments: [{ id: 'c1', body: 'why?', start: s1, end: s1 + 13, quote: 'the migration' }],
  });
  const d = (await raw('GET', '/api/documents/' + id)).body.document;
  assert.deepStrictEqual(d.highlights.map((h) => [h.id, t2.slice(h.start, h.end)]), [['h1', 'the migration'], ['s1', 'Plan']]);
  assert.strictEqual(t2.slice(d.comments[0].start, d.comments[0].end), 'the migration');
});

test('a highlight whose words were replaced does not pile onto its neighbour', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Two cats', content: 'cat cat' });
  const id = c.body.document.id;
  await raw('PUT', '/api/documents/' + id, json, { highlights: [
    { id: 'h1', start: 0, end: 3, quote: 'cat' }, { id: 'h2', start: 4, end: 7, quote: 'cat' },
    { id: 's1', start: 4, end: 7, quote: 'cat', kind: 'strike' },
  ] });
  await raw('PUT', '/api/documents/' + id, json, { content: 'dog cat' });
  const h = (await raw('GET', '/api/documents/' + id)).body.document.highlights;
  assert.deepStrictEqual(h.map((x) => [x.id, x.start, x.end, x.kind]),
    [['h2', 4, 7, 'hl'], ['s1', 4, 7, 'strike']], 'the replaced cat\'s highlight went; a strike on the same words is its own thing');
});

test('a long mark keeps its whole length when it moves, though only 1000 characters are compared', async () => {
  const long = Array.from({ length: 300 }, (_, i) => 'w' + i).join(' ');     // well over 1000
  const c = await raw('POST', '/api/documents', json, { title: 'Long mark', content: 'start ' + long + ' end' });
  const id = c.body.document.id;
  await raw('PUT', '/api/documents/' + id, json, { highlights: [{ id: 'h1', start: 6, end: 6 + long.length, quote: long.slice(0, 1000) }] });
  await raw('PUT', '/api/documents/' + id, json, { content: 'a new start ' + long + ' end' });
  const h = (await raw('GET', '/api/documents/' + id)).body.document.highlights;
  assert.deepStrictEqual(h.map((x) => [x.start, x.end]), [[12, 12 + long.length]]);
});

test('marks past the end of the text are pulled back inside it', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Short', content: 'short' });
  const id = c.body.document.id;
  const p = await raw('PUT', '/api/documents/' + id, json, {
    highlights: [{ id: 'h1', start: 2, end: 50 }, { id: 'h2', start: 10, end: 20 }],
    comments: [{ id: 'c1', body: 'lost', start: 30, end: 40 }],
  });
  assert.deepStrictEqual(p.body.document.highlights.map((h) => [h.id, h.start, h.end]), [['h1', 2, 5]]);
  assert.deepStrictEqual(p.body.document.comments.map((x) => [x.id, x.start, x.end]), [['c1', 5, 5]]);
});

// -------------------------------------------------------------- local only

test('a request naming another host is refused before anything is read', async () => {
  const r = await raw('GET', '/api/documents', { Host: 'evil.example:' + PORT });
  assert.strictEqual(r.code, 403);
  assert.doesNotMatch(r.text, /Pad test/);
});

test('a write from another site is refused, and nothing is created', async () => {
  const before = (await raw('GET', '/api/documents')).body.documents.length;
  const r1 = await raw('POST', '/api/documents', { Origin: 'https://evil.example', 'Content-Type': 'text/plain' }, '{"title":"pwned"}');
  const r2 = await raw('POST', '/api/documents', { Origin: 'null' }, '{"title":"pwned"}');
  assert.strictEqual(r1.code, 403);
  assert.strictEqual(r2.code, 403);
  assert.strictEqual((await raw('GET', '/api/documents')).body.documents.length, before);
});

test("this Mac's own pages, and the MCP server, still get through", async () => {
  for (const origin of ['http://127.0.0.1:' + PORT, 'http://localhost:' + PORT, 'http://127.0.0.1:51234']) {
    const r = await raw('PUT', '/api/documents/' + docId, Object.assign({ Origin: origin }, json), { title: 'Pad test' });
    assert.strictEqual(r.code, 200, origin);
  }
  const mcp = await raw('PUT', '/api/documents/' + docId, json, { title: 'Pad test' });     // no Origin at all
  assert.strictEqual(mcp.code, 200);
  const viaLocalhost = await raw('GET', '/api/documents', { Host: 'localhost:' + PORT });
  assert.strictEqual(viaLocalhost.code, 200);
});

test('run directly, the server listens on this Mac only', (t) => {
  // What it is bound to, not whether a connection happens to get through:
  // a firewall can hide an all-interfaces bind, and did on the machine this
  // was written on. `listen(PORT)` with no host binds every interface.
  let out;
  try {
    out = require('node:child_process').execFileSync('lsof', ['-nP', '-a', '-p', String(server.pid), '-iTCP:' + PORT, '-sTCP:LISTEN'], { encoding: 'utf8' });
  } catch { return t.skip('lsof is not available here'); }
  const addrs = out.split('\n').slice(1).filter(Boolean).map((l) => l.trim().split(/\s+/)[8]);
  assert.ok(addrs.length, 'the server is listening');
  addrs.forEach((a) => assert.match(a, /^127\.0\.0\.1:\d+$/, 'bound to ' + a));
});

// ------------------------------------------------------- version history

test('a version is kept every ten minutes or so of typing, not on every save', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'History', content: 'one' });
  const id = c.body.document.id;
  // The pad's own saves while you type say so (autosave).
  const put = (content) => raw('PUT', '/api/documents/' + id, json, { content, autosave: true });
  const versions = async () => (await raw('GET', '/api/documents/' + id + '/versions')).body.versions;
  const file = path.join(DIR, 'docs', id + '.versions.json');
  const age = (ms) => {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    kept[0].keptAt -= ms; kept[0].at -= ms;
    fs.writeFileSync(file, JSON.stringify(kept));
  };
  // A burst of typing: the note as it was before it is kept, once.
  for (const t of ['one two', 'one two three', 'one two three four']) assert.strictEqual((await put(t)).code, 200);
  let v = await versions();
  assert.deepStrictEqual(v.map((x) => x.content), ['one']);
  assert.strictEqual(v[0].version, 1);
  // Nine minutes on, still the same stretch of writing.
  age(9 * 60 * 1000);
  await put('five');
  assert.strictEqual((await versions()).length, 1);
  // Ten minutes on, the state being left is kept.
  age(60 * 1000);
  await put('six');
  v = await versions();
  assert.deepStrictEqual(v.map((x) => x.content), ['five', 'one']);
  assert.ok(v[0].keptAt > v[1].keptAt, 'newest first');
  // Within the window again: not kept.
  await put('seven');
  assert.strictEqual((await versions()).length, 2);
  // The words are what count: a rename keeps the words under their old name
  // once, and nothing changed keeps nothing.
  await raw('PUT', '/api/documents/' + id, json, { title: 'History, renamed' });
  v = await versions();
  assert.strictEqual(v.length, 3, 'a rename keeps what was there');
  assert.strictEqual(v[0].title, 'History');
  await raw('PUT', '/api/documents/' + id, json, { title: 'History, renamed' });
  assert.strictEqual((await versions()).length, 3, 'nothing changed, nothing kept');
});

test('anything but your own typing always keeps the text it replaces', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Shared', content: 'base' });
  const id = c.body.document.id;
  const versions = async () => (await raw('GET', '/api/documents/' + id + '/versions')).body.versions.map((x) => x.content);
  const doc = async () => (await raw('GET', '/api/documents/' + id)).body.document;
  // You type (the first save keeps the original).
  await raw('PUT', '/api/documents/' + id, json, { content: 'mine v1', autosave: true, baseVersion: 1 });
  // Claude replaces it a minute later: your words are kept.
  await raw('PUT', '/api/documents/' + id, json, { content: 'THEIR paragraph', baseVersion: (await doc()).version });
  assert.deepStrictEqual(await versions(), ['mine v1', 'base']);
  // Your next save had started from the old text: refused…
  const stale = await raw('PUT', '/api/documents/' + id, json, { content: 'mine v1 more', autosave: true, baseVersion: 2 });
  assert.strictEqual(stale.code, 409);
  // …and "Keep mine" (no baseVersion) keeps theirs.
  await raw('PUT', '/api/documents/' + id, json, { content: 'mine v1 more' });
  assert.deepStrictEqual(await versions(), ['THEIR paragraph', 'mine v1', 'base']);
  // The first typing save after someone else wrote keeps their text too.
  await raw('PUT', '/api/documents/' + id, json, { content: 'Claude again', baseVersion: (await doc()).version });
  await raw('PUT', '/api/documents/' + id, json, { content: 'Claude again, edited', autosave: true, baseVersion: (await doc()).version });
  assert.deepStrictEqual((await versions()).slice(0, 2), ['Claude again', 'mine v1 more']);
});

test('a restore, and undoing it, add no copies of text already kept', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Undo', content: 'O' });
  const id = c.body.document.id;
  const versions = async () => (await raw('GET', '/api/documents/' + id + '/versions')).body.versions.map((x) => x.content);
  await raw('PUT', '/api/documents/' + id, json, { content: 'A', autosave: true });
  await raw('PUT', '/api/documents/' + id, json, { content: 'B' });          // someone else
  assert.deepStrictEqual(await versions(), ['A', 'O']);
  await raw('PUT', '/api/documents/' + id, json, { content: 'O' });          // restore O
  assert.deepStrictEqual(await versions(), ['B', 'A', 'O']);
  await raw('PUT', '/api/documents/' + id, json, { content: 'B' });          // undo the restore
  assert.deepStrictEqual(await versions(), ['B', 'A', 'O'], 'O was already kept');
});

test("a note the pad starts keeps no stub of its first few letters", async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Gr', content: '# Gr', autosave: true });
  const id = c.body.document.id;
  await raw('PUT', '/api/documents/' + id, json, { content: '# Grocery run\n\nMilk.', autosave: true, baseVersion: 1 });
  const v = (await raw('GET', '/api/documents/' + id + '/versions')).body.versions;
  assert.deepStrictEqual(v, [], 'the start of the same stretch of writing');
  // One Claude made is someone else's text: the pad's first save keeps it.
  const m = await raw('POST', '/api/documents', json, { title: 'From Claude', content: 'Claude wrote this' });
  await raw('PUT', '/api/documents/' + m.body.document.id, json, { content: 'Claude wrote this, and I added', autosave: true, baseVersion: 1 });
  const mv = (await raw('GET', '/api/documents/' + m.body.document.id + '/versions')).body.versions.map((x) => x.content);
  assert.deepStrictEqual(mv, ['Claude wrote this']);
});

test('a note written from blank keeps a version ten minutes in, and a wipe is always kept', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Essay', content: 'First', autosave: true });
  const id = c.body.document.id;
  const file = path.join(DIR, 'documents.json');
  const versions = async () => (await raw('GET', '/api/documents/' + id + '/versions')).body.versions.map((x) => x.content);
  const back = (ms) => {
    const docs = JSON.parse(fs.readFileSync(file, 'utf8'));
    const d = docs.find((x) => x.id === id);
    d.stretchAt -= ms; d.createdAt -= ms;
    fs.writeFileSync(file, JSON.stringify(docs));
  };
  await raw('PUT', '/api/documents/' + id, json, { content: 'First words', autosave: true });
  assert.deepStrictEqual(await versions(), [], 'the start of the stretch');
  // Eleven minutes of steady writing later (each save moves contentAt, not the stretch).
  back(11 * 60 * 1000);
  await raw('PUT', '/api/documents/' + id, json, { content: 'First words, and more', autosave: true });
  assert.deepStrictEqual(await versions(), ['First words']);
  // Select all and type over it, a minute later: what was there is kept.
  const long = 'x'.repeat(400);
  await raw('PUT', '/api/documents/' + id, json, { content: long, autosave: true });
  await raw('PUT', '/api/documents/' + id, json, { content: 'gone', autosave: true });
  assert.deepStrictEqual((await versions())[0], long);
  // An empty note is never a version.
  const e = await raw('POST', '/api/documents', json, { title: 'Blank', content: '' });
  await raw('PUT', '/api/documents/' + e.body.document.id, json, { content: 'Now words' });
  assert.deepStrictEqual((await raw('GET', '/api/documents/' + e.body.document.id + '/versions')).body.versions, []);
});

test('a version is dated when its words were written, not when it was kept', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Dated', content: 'old words' });
  const id = c.body.document.id;
  const file = path.join(DIR, 'documents.json');
  const docs = JSON.parse(fs.readFileSync(file, 'utf8'));
  const d = docs.find((x) => x.id === id);
  d.contentAt = Date.now() - 2 * 86400e3;          // written two days ago
  fs.writeFileSync(file, JSON.stringify(docs));
  await raw('PUT', '/api/documents/' + id, json, { content: 'new words', autosave: true });
  const v = (await raw('GET', '/api/documents/' + id + '/versions')).body.versions[0];
  assert.strictEqual(v.content, 'old words');
  assert.ok(Date.now() - v.at > 86400e3, 'dated two days back');
  assert.ok(Date.now() - v.keptAt < 60e3, 'kept just now');
});

test('at most 60 versions are kept, the oldest go first', async () => {
  const c = await raw('POST', '/api/documents', json, { title: 'Long history', content: 'v0' });
  const id = c.body.document.id;
  const file = path.join(DIR, 'docs', id + '.versions.json');
  const long = Array.from({ length: 60 }, (_, i) => ({ version: 60 - i, title: 'Long history', content: 'old ' + (60 - i), tags: [], at: Date.now() - (i + 1) * 3600e3 }));
  fs.writeFileSync(file, JSON.stringify(long));
  await raw('PUT', '/api/documents/' + id, json, { content: 'v1' });
  const v = (await raw('GET', '/api/documents/' + id + '/versions')).body.versions;
  assert.strictEqual(v.length, 60);
  assert.strictEqual(v[0].content, 'v0');
  assert.strictEqual(v[59].content, 'old 2', 'the oldest one went');
});
