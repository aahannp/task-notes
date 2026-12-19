// md-core: the plain functions over Markdown that the doc editor's modules
// (live preview, editing commands, reading view) are built on. Pure text in,
// plain data out — so every rule is pinned down here, edge cases included,
// along with how fast a long note is read.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const M = require('../public/editor/md-core.js');

// ------------------------------------------------------------------ helpers
const kinds = (text) => M.scan(text).lines.map((l) => l.kind);
const types = (line) => M.inline(line).map((s) => s.type);
const one = (line, type) => M.inline(line).find((s) => s.type === type);
const slice = (line, r) => line.slice(r[0], r[1]);
// Every span well-formed: inside the line, syntax round its words, and any
// two spans either apart or one inside the other.
function wellFormed(line, spans) {
  for (const s of spans) {
    assert.ok(s.from >= 0 && s.to <= line.length && s.from < s.to, 'bounds ' + JSON.stringify(s));
    assert.strictEqual(s.open[0], s.from, 'open starts the span');
    assert.strictEqual(s.close[1], s.to, 'close ends the span');
    assert.ok(s.open[0] <= s.open[1] && s.open[1] <= s.inner[0] + 0 && s.inner[0] <= s.inner[1] && s.inner[1] <= s.close[0], 'order ' + JSON.stringify(s));
    assert.ok(s.data && typeof s.data === 'object');
  }
  for (let i = 1; i < spans.length; i++) {
    const a = spans[i - 1], b = spans[i];
    assert.ok(a.from < b.from || (a.from === b.from && a.to >= b.to), 'sorted by start, parents first');
  }
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length; j++) {
      const a = spans[i], b = spans[j];
      const apart = a.to <= b.from || b.to <= a.from;
      const nested = (a.from <= b.from && b.to <= a.to) || (b.from <= a.from && a.to <= b.to);
      assert.ok(apart || nested, 'crossing spans ' + JSON.stringify([line, a, b]));
    }
  }
}
// Mark a selection with « » and read the result back the same way.
function W(marked, open, close) {
  const a = marked.indexOf('«'), b = marked.indexOf('»') - 1;
  const src = marked.replace('«', '').replace('»', '');
  const r = M.wrap(src, a, b, open, close);
  // `change` alone must turn the old text into the new one.
  const c = r.change;
  assert.strictEqual(src.slice(0, c.from) + c.insert + src.slice(c.to), r.text, 'change matches text');
  return r.text.slice(0, r.from) + '«' + r.text.slice(r.from, r.to) + '»' + r.text.slice(r.to);
}
// A small seeded random, so the fuzz test is the same every run.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// --------------------------------------------------------------------- UMD
test('loads as a browser global (MdCore) as well as a CommonJS module', () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/editor/md-core.js'), 'utf8');
  const box = { self: {} };
  vm.runInNewContext(src, box);
  assert.strictEqual(typeof box.self.MdCore.scan, 'function');
  for (const name of ['scan', 'inline', 'listInfo', 'continueList', 'renumber', 'toggleTask', 'setHeading', 'setListKind',
    'toggleQuote', 'wrap', 'clearInline', 'tableParse', 'tableFormat', 'tableCellAt', 'outline', 'slug', 'stats',
    'foldRanges', 'toc', 'nextFootnoteId', 'findHeadingLine', 'findBlockLine']) {
    assert.strictEqual(typeof M[name], 'function', name);
  }
  for (const op of ['insertRow', 'deleteRow', 'insertCol', 'deleteCol', 'moveRow', 'moveCol', 'sortBy']) {
    assert.strictEqual(typeof M.tableOps[op], 'function', op);
  }
});

// -------------------------------------------------------------------- scan
test('scan: one LineInfo per line, with its text and offset; empty text is one blank line', () => {
  const s = M.scan('');
  assert.strictEqual(s.lines.length, 1);
  assert.deepStrictEqual(s.lines[0], { kind: 'blank', text: '', offset: 0 });
  const t = M.scan('ab\n\ncd');
  assert.deepStrictEqual(t.lines.map((l) => [l.kind, l.text, l.offset]), [['para', 'ab', 0], ['blank', '', 3], ['para', 'cd', 4]]);
  assert.deepStrictEqual(M.scan(null).lines.length, 1);
});

test('scan: \\r\\n reads exactly like \\n', () => {
  const lf = '# T\n\n- a\n```js\nx\n```\n| a | b |\n| - | - |\n| 1 | 2 |';
  const a = M.scan(lf), b = M.scan(lf.replace(/\n/g, '\r\n'));
  assert.deepStrictEqual(b.lines.map((l) => [l.kind, l.text, l.offset]), a.lines.map((l) => [l.kind, l.text, l.offset]));
  assert.deepStrictEqual(b.headings, a.headings);
  assert.deepStrictEqual(b.fences, a.fences);
  assert.deepStrictEqual(M.scan('a\rb').lines.map((l) => l.text), ['a', 'b']);
});

test('scan: headings — levels, markers, trailing #s, {#id}, and what is not a heading', () => {
  const text = ['# One', '## Two ##', '### Three {#my-id}', '#### Four', '##### Five', '###### Six', '####### Seven',
    '#tag line', '# ', '   # Indented', '    # Code-ish', '# C#', '## **Bold** `x` [l](u)', '#\tTab'].join('\n');
  const s = M.scan(text);
  assert.deepStrictEqual(s.lines.map((l) => l.kind), ['heading', 'heading', 'heading', 'heading', 'heading', 'heading',
    'para', 'para', 'heading', 'heading', 'para', 'heading', 'heading', 'heading']);
  const h = s.headings;
  assert.deepStrictEqual(h.map((x) => [x.line, x.level, x.text]), [[1, 1, 'One'], [2, 2, 'Two'], [3, 3, 'Three'],
    [4, 4, 'Four'], [5, 5, 'Five'], [6, 6, 'Six'], [9, 1, ''], [10, 1, 'Indented'], [12, 1, 'C#'],
    [13, 2, '**Bold** `x` [l](u)'], [14, 1, 'Tab']]);
  assert.strictEqual(h[2].slug, 'my-id');
  assert.strictEqual(h[2].id, 'my-id');
  assert.strictEqual(h[9].plain, 'Bold x l');
  assert.strictEqual(h[9].slug, 'bold-x-l');
  assert.strictEqual(h[6].slug, 'section', 'an empty heading still gets an id');
  const two = s.lines[1];
  assert.strictEqual(two.level, 2);
  assert.strictEqual(two.markEnd, 3);
  assert.strictEqual(two.text.slice(two.markEnd, two.textEnd), 'Two');
  const ind = s.lines[9];
  assert.strictEqual(ind.text.slice(ind.markEnd, ind.textEnd), 'Indented');
  // A # just typed is not a heading yet: no jump in size on the way to #tag.
  assert.deepStrictEqual(kinds('#\n##\n#\tx'), ['para', 'para', 'heading']);
});

test('scan: heading slugs are unique — -1, -2, and never one already taken', () => {
  const h = M.scan('# A\n# A\n# A\n# A-1\n# Café ünd 日本\n# Hello, World!').headings.map((x) => x.slug);
  assert.deepStrictEqual(h, ['a', 'a-1', 'a-2', 'a-1-1', 'café-ünd-日本', 'hello-world']);
});

test('scan: fenced code — backticks and tildes, closers, unclosed, info strings', () => {
  const s = M.scan(['```js title="x"', 'a # not a heading', '- not a list', '```', '~~~~', '~~~', '```', '~~~~', 'after'].join('\n'));
  assert.deepStrictEqual(s.lines.map((l) => l.kind), ['fence', 'code', 'code', 'fence', 'fence', 'code', 'code', 'fence', 'para']);
  assert.deepStrictEqual(s.fences[0], { start: 1, end: 4, lang: 'js', closed: true, marker: '```', info: 'js title="x"', indent: 0 });
  assert.strictEqual(s.fences[1].marker, '~~~~');
  assert.strictEqual(s.fences[1].end, 8, 'a shorter run and the other character do not close it');
  assert.strictEqual(s.lines[0].open, true);
  assert.strictEqual(s.lines[3].open, false);
  assert.strictEqual(s.lines[1].fence, 0);
  assert.strictEqual(s.headings.length, 0);

  const u = M.scan('text\n```python\nx = 1\n\ny = 2');
  assert.deepStrictEqual(u.fences[0], { start: 2, end: 5, lang: 'python', closed: false, marker: '```', info: 'python', indent: 0 });
  assert.deepStrictEqual(kinds('text\n```python\nx = 1\n\ny = 2'), ['para', 'fence', 'code', 'code', 'code']);
  assert.deepStrictEqual(M.scan('```').fences[0], { start: 1, end: 1, lang: '', closed: false, marker: '```', info: '', indent: 0 });
  // ```js``` on one line is inline code; two backticks are not a fence.
  assert.deepStrictEqual(kinds('```js```\n``x``'), ['para', 'para']);
  // A fence inside a list item is indented, and still a fence.
  const l = M.scan('- item\n  ```sh\n  # comment\n  ```\n- next');
  assert.deepStrictEqual(l.lines.map((x) => x.kind), ['list', 'fence', 'code', 'fence', 'list']);
  assert.strictEqual(l.fences[0].indent, 2);
  assert.strictEqual(l.fences[0].lang, 'sh');
});

test('scan: $$ math blocks — several lines, one line, and unclosed', () => {
  const s = M.scan('a\n$$\nx^2\n+ 1\n$$\nb\n$$ E = mc^2 $$\n$$\\frac12\ny$$');
  assert.deepStrictEqual(s.lines.map((l) => l.kind), ['para', 'mathfence', 'math', 'math', 'mathfence', 'para', 'mathfence', 'mathfence', 'mathfence']);
  assert.deepStrictEqual(s.mathBlocks, [
    { start: 2, end: 5, tex: 'x^2\n+ 1' }, { start: 7, end: 7, tex: 'E = mc^2' }, { start: 8, end: 9, tex: '\\frac12\ny' }]);
  assert.strictEqual(s.lines[2].block, 0);
  assert.deepStrictEqual(kinds('$$\nnever closed\n- x'), ['para', 'para', 'list']);
  assert.deepStrictEqual(kinds('$$$$\n$$ $$'), ['para', 'para']);
});

test('scan: a $$ with no closer before a blank line is text, not a formula', () => {
  // A $$ just typed above a formula: it must not pair with that formula's
  // closer and swallow the paragraphs between them.
  const typed = '# Math\n\n$$\n\nLots of prose.\n\nMore prose.\n\n$$\na^2\n$$\n\nThe end.';
  const s = M.scan(typed);
  assert.deepStrictEqual(s.mathBlocks, [{ start: 9, end: 11, tex: 'a^2' }]);
  assert.deepStrictEqual(s.lines.map((l) => l.kind),
    ['heading', 'blank', 'para', 'blank', 'para', 'blank', 'para', 'blank', 'mathfence', 'math', 'mathfence', 'blank', 'para']);
  // A formula's opener deleted: its closer is now a lone $$ that must not
  // pair with the next formula's opener.
  const opened = M.scan('a^2 + b^2\n$$\n\nProse here.\n\n$$\n\\int x\n$$');
  assert.deepStrictEqual(opened.mathBlocks, [{ start: 6, end: 8, tex: '\\int x' }]);
  assert.strictEqual(opened.lines[1].kind, 'para');
  assert.strictEqual(opened.lines[3].kind, 'para');
  // A whitespace-only line ends the search too; a stray opener stops only
  // itself, and a formula further down still closes.
  assert.deepStrictEqual(kinds('$$ x\n  \n$$'), ['para', 'blank', 'para']);
  assert.deepStrictEqual(M.scan('$$ a\nb\n\n$$ c\nd\n\n$$\ny\n$$').mathBlocks, [{ start: 7, end: 9, tex: 'y' }]);
  assert.deepStrictEqual(M.foldRanges('$$\n\nx\n$$').filter((r) => r.kind === 'math'), []);
});

test('scan: %% comments as whole lines', () => {
  const s = M.scan('%%\nhidden\n%% tail\nvisible\n%% one line %%\n%% a %% b\n%% never closed\nend');
  assert.deepStrictEqual(s.lines.map((l) => l.kind), ['comment', 'comment', 'comment', 'para', 'comment', 'para', 'para', 'para']);
  assert.deepStrictEqual(s.comments, [{ start: 1, end: 3, endCol: 2 }, { start: 5, end: 5, endCol: 14 }]);
  assert.strictEqual(s.lines[0].comment, 0);
});

test('scan: frontmatter only at the top, closed, and looking like YAML', () => {
  const s = M.scan('---\ntitle: My note\ntags: [a, b]\nlist:\n  - x\n# yaml comment\n---\n# Body');
  assert.deepStrictEqual(s.frontmatter, { start: 1, end: 7 });
  assert.deepStrictEqual(s.lines.map((l) => l.kind), ['front', 'front', 'front', 'front', 'front', 'front', 'front', 'heading']);
  assert.deepStrictEqual(M.scan('---\n---\nx').frontmatter, { start: 1, end: 2 });
  assert.deepStrictEqual(M.scan('---\na: 1\n...').frontmatter, { start: 1, end: 3 });
  // A divider, prose, and another divider is not frontmatter.
  const d = M.scan('---\nJust some prose here.\n---');
  assert.strictEqual(d.frontmatter, null);
  assert.deepStrictEqual(d.lines.map((l) => l.kind), ['hr', 'para', 'hr']);
  assert.strictEqual(M.scan('---\na: 1').frontmatter, null);
  assert.strictEqual(M.scan('x\n---\na: 1\n---').frontmatter, null);
});

test('scan: list items — markers, depth, tasks, and near misses', () => {
  const s = M.scan(['- a', '  * b', '    + c', '- [ ] todo', '- [x] done', '- [/] half', '1. one', '10) ten', '-', '-x',
    '* * *', '3.14 is pi', '\t- tab child', '- d'].join('\n'));
  assert.deepStrictEqual(s.lines.map((l) => l.kind), ['list', 'list', 'list', 'list', 'list', 'list', 'list', 'list', 'para', 'para', 'hr', 'para', 'list', 'list']);
  const L = (i) => s.lines[i].list;
  assert.deepStrictEqual([L(0).depth, L(1).depth, L(2).depth, L(3).depth], [1, 2, 3, 1]);
  assert.deepStrictEqual(L(0), { indent: 0, marker: '-', ordered: false, task: false, checked: false, status: '', contentStart: 2, markerStart: 0, markerEnd: 1, quoteEnd: 0, depth: 1 });
  assert.deepStrictEqual([L(3).task, L(3).checked, L(3).status, L(3).taskStart, L(3).taskEnd, L(3).contentStart], [true, false, ' ', 2, 5, 6]);
  assert.deepStrictEqual([L(4).checked, L(4).status], [true, 'x']);
  assert.deepStrictEqual([L(5).checked, L(5).status], [true, '/']);
  assert.deepStrictEqual([L(6).ordered, L(6).number, L(6).marker, L(6).contentStart], [true, 1, '1.', 3]);
  assert.deepStrictEqual([L(7).number, L(7).marker, L(7).markerEnd], [10, '1)', 3]);
  assert.strictEqual(L(12).depth, 1, 'a list that restarts after a break starts at depth 1');
  assert.strictEqual(L(13).depth, 1);
});

test('scan: quotes and callouts — depth, titles, folds, nesting', () => {
  const s = M.scan(['> plain quote', '', '> [!TIP]- Fold me', '> body *x*', '> > [!warning] Inner', '> > inner body',
    '> back out', '', '> [!faq]', 'not quoted', '> text', '> [!note] not first line'].join('\n'));
  assert.deepStrictEqual(s.lines.map((l) => l.kind), ['quote', 'blank', 'quote', 'quote', 'quote', 'quote', 'quote', 'blank', 'quote', 'para', 'quote', 'quote']);
  assert.strictEqual(s.lines[0].depth, 1);
  assert.strictEqual(s.lines[0].markEnd, 2);
  assert.strictEqual(s.lines[0].callout, undefined);
  assert.strictEqual(s.callouts.length, 3);
  assert.deepStrictEqual(s.callouts[0], { start: 3, end: 7, type: 'tip', kind: 'tip', title: 'Fold me', fold: '-', depth: 1, titleStart: 10 });
  assert.deepStrictEqual(s.callouts[1], { start: 5, end: 6, type: 'warning', kind: 'warning', title: 'Inner', fold: '', depth: 2, titleStart: 15 });
  assert.deepStrictEqual(s.callouts[2], { start: 9, end: 9, type: 'faq', kind: 'question', title: '', fold: '', depth: 1, titleStart: 8 });
  assert.deepStrictEqual([2, 3, 4, 5, 6].map((i) => s.lines[i].callout), [0, 0, 1, 1, 0]);
  assert.strictEqual(s.lines[4].depth, 2);
  assert.strictEqual(s.lines[4].markEnd, 4);
  assert.strictEqual(s.lines[11].callout, undefined, 'a callout only starts a quote');
});

test('scan: lists and code inside quotes', () => {
  const s = M.scan(['> [!todo]', '> - [ ] one', '>   - [x] two', '> ```js', '> # not a heading *x*', '> ```', '> after'].join('\n'));
  assert.deepStrictEqual(s.lines[1].list.task, true);
  assert.strictEqual(s.lines[1].list.quoteEnd, 2);
  assert.strictEqual(s.lines[1].list.markerStart, 2);
  assert.strictEqual(s.lines[1].list.depth, 1);
  assert.strictEqual(s.lines[2].list.depth, 2);
  assert.strictEqual(s.lines[2].list.checked, true);
  assert.deepStrictEqual([3, 4, 5, 6].map((i) => !!s.lines[i].inCode), [true, true, true, false]);
  assert.strictEqual(s.lines[4].list, undefined);
});

test('scan: tables — alignment, body rows, and what is not a table', () => {
  const s = M.scan(['| Name | Qty | Note |', '|:-----|----:|:----:|', '| a | 1 | x \\| y |', 'b | 2 | z', '', 'after'].join('\n'));
  assert.deepStrictEqual(s.lines.map((l) => l.kind), ['table', 'table', 'table', 'table', 'blank', 'para']);
  assert.deepStrictEqual(s.tables, [{ start: 1, end: 4, align: ['left', 'right', 'center'], header: 1, cols: 3 }]);
  assert.deepStrictEqual(s.lines.slice(0, 4).map((l) => l.row), ['header', 'sep', 'body', 'body']);
  assert.strictEqual(s.lines[2].table, 0);
  assert.deepStrictEqual(M.scan('a | b\n--- | ---').tables[0].align, ['', '']);
  assert.deepStrictEqual(kinds('| one |\n| --- |\n| 1 |'), ['table', 'table', 'table']);
  // The separator must match the header's cells, and have a pipe.
  assert.deepStrictEqual(kinds('| a | b |\n| --- |'), ['para', 'para']);
  assert.deepStrictEqual(kinds('a | b\n---'), ['para', 'hr']);
  assert.deepStrictEqual(kinds('| a |\n| - |\n# Head'), ['table', 'table', 'heading']);
  assert.deepStrictEqual(kinds('| a |\n| - |\nno pipe here'), ['table', 'table', 'para']);
});

test('scan: dividers, footnote definitions and block ids', () => {
  assert.deepStrictEqual(kinds('---\n***\n___\n- - -\n * * *\n--\n_ _'), ['hr', 'hr', 'hr', 'hr', 'hr', 'para', 'para']);
  const s = M.scan('Text[^1] here ^para-1\n\n[^1]: The note.\n[^long-name]: Another\n- item ^li\n```\ncode ^nope\n```\n| a |\n| - |\n| b | ^row\n^own\n[^1]: again');
  assert.deepStrictEqual({ ...s.footnotes }, { 1: 3, 'long-name': 4 });
  assert.deepStrictEqual({ ...s.blockIds }, { 'para-1': 1, li: 5, row: 11, own: 12 });
  assert.strictEqual(s.lines[2].kind, 'footdef');
  assert.strictEqual(s.lines[2].id, '1');
  assert.strictEqual(s.lines[2].text.slice(s.lines[2].markEnd), 'The note.');
  // Ids are keys of a map with no prototype: "constructor" is just a name.
  assert.deepStrictEqual({ ...M.scan('a ^constructor\n[^__proto__]: x').blockIds }, { constructor: 1 });
  assert.strictEqual(M.scan('[^__proto__]: x').footnotes.__proto__, 1);
});

// ------------------------------------------------------------------- inline
test('inline: plain or empty text has no spans', () => {
  assert.deepStrictEqual(M.inline(''), []);
  assert.deepStrictEqual(M.inline(null), []);
  assert.deepStrictEqual(M.inline('Just words, commas. And full stops!'), []);
});

test('inline: bold, italic, both, strike and highlight, with exact ranges', () => {
  const line = '**bold** *em* _em_ __b__ ***both*** ~~gone~~ ==mark==';
  const sp = M.inline(line);
  assert.deepStrictEqual(sp.map((s) => s.type), ['strong', 'em', 'em', 'strong', 'strongem', 'strike', 'mark']);
  const b = sp[0];
  assert.deepStrictEqual([b.from, b.to, b.open, b.close, b.inner], [0, 8, [0, 2], [6, 8], [2, 6]]);
  const se = sp[4];
  assert.deepStrictEqual([slice(line, se.open), slice(line, se.inner), slice(line, se.close)], ['***', 'both', '***']);
  assert.strictEqual(slice(line, sp[5].inner), 'gone');
  assert.strictEqual(slice(line, sp[6].inner), 'mark');
  wellFormed(line, sp);
});

test('inline: emphasis follows CommonMark — nesting, flanking, the rule of 3, intraword _', () => {
  const at = (line) => M.inline(line).map((s) => s.type + ':' + slice(line, s.inner));
  assert.deepStrictEqual(at('*foo**bar**baz*'), ['em:foo**bar**baz', 'strong:bar']);
  assert.deepStrictEqual(at('*foo**bar*'), ['em:foo**bar']);
  assert.deepStrictEqual(at('***foo** bar*'), ['em:**foo** bar', 'strong:foo']);
  assert.deepStrictEqual(at('*foo *bar**'), ['em:foo *bar*', 'em:bar']);
  assert.deepStrictEqual(at('foo***bar***baz'), ['strongem:bar']);
  assert.deepStrictEqual(at('*(**foo**)*'), ['em:(**foo**)', 'strong:foo']);
  assert.deepStrictEqual(at('**a *b* c**'), ['strong:a *b* c', 'em:b']);
  assert.deepStrictEqual(at('snake_case_name file_name.txt'), []);
  assert.deepStrictEqual(at('_foo_bar'), []);
  assert.deepStrictEqual(at('__init__'), ['strong:init']);
  assert.deepStrictEqual(at('2 * 3 * 4'), []);
  assert.deepStrictEqual(at('a * foo bar*'), []);
  assert.deepStrictEqual(at('*foo bar *'), []);
  assert.deepStrictEqual(at('**foo bar **'), []);
  assert.deepStrictEqual(at('**bold**text'), ['strong:bold']);
  assert.deepStrictEqual(at('** not bold **'), []);
  assert.deepStrictEqual(at('****'), []);
  // Only two ~ or = make strike and highlight.
  assert.deepStrictEqual(at('~~~x~~~ ~x~ a == b a==b ===x==='), []);
  assert.deepStrictEqual(at('a==b==c'), ['mark:b']);
  // Letters of any script and emoji are words like any other.
  assert.deepStrictEqual(at('**😀** *日本* _café_'), ['strong:😀', 'em:日本', 'em:café']);
});

test('inline: code spans are opaque, of any backtick run', () => {
  const line = '`a*b*c` and ``x ` y`` and ``` ``` ` unclosed *em*';
  const sp = M.inline(line);
  assert.deepStrictEqual(sp.map((s) => s.type), ['code', 'code', 'code', 'em']);
  assert.strictEqual(sp[0].data.code, 'a*b*c');
  assert.strictEqual(sp[1].data.code, 'x ` y');
  assert.deepStrictEqual([slice(line, sp[1].open), slice(line, sp[1].close)], ['``', '``']);
  assert.deepStrictEqual(types('`code with [link](u) and #tag and $x$`'), ['code']);
  assert.deepStrictEqual(types('``unclosed`'), []);
  assert.strictEqual(one('`` `tick` ``', 'code').data.code, '`tick`');
});

test('inline: backslash escapes never open anything', () => {
  const line = '\\*not em\\* \\[not](link) \\`no code\\` \\#notag \\a';
  const sp = M.inline(line);
  assert.deepStrictEqual(sp.map((s) => s.type), ['escape', 'escape', 'escape', 'escape', 'escape', 'escape']);
  assert.deepStrictEqual(sp[0].open, [0, 1]);
  assert.strictEqual(sp[0].data.char, '*');
  assert.strictEqual(slice(line, sp[0].inner), '*');
  assert.deepStrictEqual(types('**a\\*b**'), ['strong', 'escape']);
});

test('inline: links — urls with parentheses, titles, <urls>, ranges', () => {
  const line = '[text](https://x.com/a_(b)_c "Title") end';
  const l = one(line, 'link');
  assert.deepStrictEqual(l.data, { url: 'https://x.com/a_(b)_c', title: 'Title' });
  assert.deepStrictEqual([l.from, l.to], [0, 37]);
  assert.deepStrictEqual([slice(line, l.open), slice(line, l.inner), slice(line, l.close)], ['[', 'text', '](https://x.com/a_(b)_c "Title")']);
  assert.deepStrictEqual(one("[a](u 'single')", 'link').data, { url: 'u', title: 'single' });
  assert.deepStrictEqual(one('[a](u (paren))', 'link').data, { url: 'u', title: 'paren' });
  assert.deepStrictEqual(one('[a](<my file.md>)', 'link').data, { url: 'my file.md', title: '' });
  assert.deepStrictEqual(one('[a]()', 'link').data, { url: '', title: '' });
  assert.deepStrictEqual(one('[a](x\\)y)', 'link').data.url, 'x)y');
  assert.strictEqual(one('[a [b] c](u)', 'link').data.url, 'u');
  assert.strictEqual(slice('[a [b] c](u)', one('[a [b] c](u)', 'link').inner), 'a [b] c');
  assert.deepStrictEqual(types('[text] (url)'), []);
  assert.deepStrictEqual(types('[a](b c d)'), []);
  assert.deepStrictEqual(types('[a](u "unclosed)'), []);
  assert.deepStrictEqual(types('[a](((((nested))))'), [], 'unbalanced parentheses');
});

test('inline: link text holds formatting but no other link; links do not cross emphasis', () => {
  assert.deepStrictEqual(types('[**bold** link](u)'), ['link', 'strong']);
  assert.deepStrictEqual(types('**[link](u)**'), ['strong', 'link']);
  // The inner link wins; the outer brackets are text.
  const nested = M.inline('[a [b](c) d](e)');
  assert.deepStrictEqual(nested.map((s) => [s.type, s.data.url]), [['link', 'c']]);
  // A badge: an image inside a link.
  assert.deepStrictEqual(types('[![img](a.png)](https://b.com)'), ['link', 'image']);
  // Urls, tags and wikilinks in a link's text are the link's text.
  assert.deepStrictEqual(types('[https://x.com #tag [[n]]](https://y.com)'), ['link']);
  // An * inside link text cannot pair with one outside it.
  assert.deepStrictEqual(types('*a [b* c](u)'), ['link']);
  // Code inside link text keeps its ] from closing the link.
  const c = M.inline('[a `]` b](u)');
  assert.deepStrictEqual(c.map((s) => s.type), ['link', 'code']);
  assert.strictEqual(c[0].data.url, 'u');
});

test('inline: images — alt, |width and |WxH, title', () => {
  const i = one('![A cat|300](/assets/ab/cat.png "Hi")', 'image');
  assert.deepStrictEqual(i.data, { url: '/assets/ab/cat.png', alt: 'A cat', width: 300, height: null, title: 'Hi' });
  assert.deepStrictEqual(one('![|120x80](x.png)', 'image').data, { url: 'x.png', alt: '', width: 120, height: 80, title: '' });
  assert.deepStrictEqual(one('![a|b](x.png)', 'image').data.alt, 'a|b');
  assert.strictEqual(one('![a|b](x.png)', 'image').data.width, null);
  const line = '![alt](u)';
  const s = one(line, 'image');
  assert.deepStrictEqual([slice(line, s.open), slice(line, s.inner), slice(line, s.close)], ['![', 'alt', '](u)']);
});

test('inline: wikilinks and embeds', () => {
  const w = (line) => one(line, 'wikilink') || one(line, 'embed');
  assert.deepStrictEqual(w('[[Note]]').data, { target: 'Note', heading: '', block: '', alias: '' });
  assert.deepStrictEqual(w('[[Note#Part two|see this]]').data, { target: 'Note', heading: 'Part two', block: '', alias: 'see this' });
  assert.deepStrictEqual(w('[[Note#^abc-1]]').data, { target: 'Note', heading: '', block: 'abc-1', alias: '' });
  assert.deepStrictEqual(w('[[#Same note]]').data, { target: '', heading: 'Same note', block: '', alias: '' });
  assert.deepStrictEqual(w('| [[Note\\|alias]] |').data, { target: 'Note', heading: '', block: '', alias: 'alias' });
  const line = 'x [[Note|Shown]] y';
  const a = w(line);
  assert.deepStrictEqual([slice(line, a.open), slice(line, a.inner), slice(line, a.close)], ['[[Note|', 'Shown', ']]']);
  const p = w('[[Plain]]');
  assert.deepStrictEqual([p.open, p.inner, p.close], [[0, 2], [2, 7], [7, 9]]);
  assert.deepStrictEqual(w('![[pic.png|300]]').data, { target: 'pic.png', heading: '', block: '', alias: '', width: 300, height: null });
  assert.deepStrictEqual(w('![[Note#Head|200x100]]').data, { target: 'Note', heading: 'Head', block: '', alias: '', width: 200, height: 100 });
  assert.deepStrictEqual(w('![[Note|Alias]]').data, { target: 'Note', heading: '', block: '', alias: 'Alias', width: null, height: null });
  assert.strictEqual(w('![[Note]]').type, 'embed');
  assert.deepStrictEqual(types('[[]] [[ ]] [[a[b]] [[open'), []);
  assert.deepStrictEqual(types('[[a *b* c]]'), ['wikilink'], 'opaque inside');
});

test('inline: autolinks — <…>, bare urls, trailing punctuation, parentheses', () => {
  const urls = (line) => M.inline(line).filter((s) => s.type === 'autolink').map((s) => s.data.url);
  // A broken <…> is not an autolink, but the bare url inside it still is.
  assert.deepStrictEqual(urls('<https://z.com/a b> <https://z.com> <MAILTO:me@x.com> <me@x.com>'), ['https://z.com/a', 'https://z.com', 'MAILTO:me@x.com', 'mailto:me@x.com']);
  assert.deepStrictEqual(urls('<javascript:alert(1)> <ftp://x>'), []);
  assert.deepStrictEqual(urls('see https://x.com/a_b. and (https://y.com/q) or https://w.org/wiki/A_(b).'),
    ['https://x.com/a_b', 'https://y.com/q', 'https://w.org/wiki/A_(b)']);
  assert.deepStrictEqual(urls('**https://bold.com** ==https://m.com== "https://q.com"'), ['https://bold.com', 'https://m.com', 'https://q.com']);
  assert.deepStrictEqual(urls('xhttps://x.com https:// http://localhost:3000/a'), ['http://localhost:3000/a']);
  assert.deepStrictEqual(urls('| https://a.com | https://b.com |'), ['https://a.com', 'https://b.com']);
  const line = 'go https://x.com now';
  const s = one(line, 'autolink');
  assert.deepStrictEqual([s.open, s.inner, s.close], [[3, 3], [3, 16], [16, 16]], 'nothing hidden on a bare url');
  const a = one('<https://z.com>', 'autolink');
  assert.deepStrictEqual([a.open, a.close], [[0, 1], [14, 15]]);
  assert.deepStrictEqual(types('**https://x.com/a_b_c**'), ['strong', 'autolink'], 'no emphasis inside a url');
});

test('inline: tags — not inside words, not &#39;, not numbers', () => {
  const tags = (line) => M.inline(line).filter((s) => s.type === 'tag').map((s) => s.data.tag);
  assert.deepStrictEqual(tags('#tag #nested/tag/ #with-dash #under_score #日本 #y1984'), ['tag', 'nested/tag', 'with-dash', 'under_score', '日本', 'y1984']);
  assert.deepStrictEqual(tags('a#b &#39; #123 #2024-01 C# # space #/x'), []);
  assert.deepStrictEqual(tags('(#paren) **#bold** "#q"'), ['paren', 'bold', 'q']);
  assert.deepStrictEqual(tags('https://x.com/#frag `#code` [[Note#Head]]'), []);
  const t = one('a #tag b', 'tag');
  assert.deepStrictEqual([t.from, t.to, t.open, t.inner, t.close], [2, 6, [2, 2], [2, 6], [6, 6]]);
});

test('inline: footnotes — references, not definitions, and inline ^[notes]', () => {
  const line = 'Text[^1] and ^[an *inline* note] and [^long-id].';
  const sp = M.inline(line);
  assert.deepStrictEqual(sp.map((s) => s.type), ['footref', 'footinline', 'em', 'footref']);
  assert.deepStrictEqual(sp[0].data, { id: '1' });
  assert.deepStrictEqual([slice(line, sp[0].open), slice(line, sp[0].inner), slice(line, sp[0].close)], ['[^', '1', ']']);
  assert.deepStrictEqual([slice(line, sp[1].open), slice(line, sp[1].inner), slice(line, sp[1].close)], ['^[', 'an *inline* note', ']']);
  assert.deepStrictEqual(types('[^1]: the definition'), []);
  assert.deepStrictEqual(types('  [^1]: indented definition'), []);
  assert.deepStrictEqual(types('see [^1]: not at the start'), ['footref']);
  assert.deepStrictEqual(types('^[with [a link](u) inside]'), ['footinline', 'link']);
  assert.deepStrictEqual(types('[^has space]'), []);
});

test('inline: $math$ — and money is not math', () => {
  const tex = (line) => M.inline(line).filter((s) => s.type === 'math').map((s) => s.data.tex);
  assert.deepStrictEqual(tex('area $\\pi r^2$ and $x$'), ['\\pi r^2', 'x']);
  assert.deepStrictEqual(tex('it cost $5 and $10'), []);
  assert.deepStrictEqual(tex('cost $5 and $10, math $x^2$'), ['x^2']);
  assert.deepStrictEqual(tex('$ 5$ $x $ $x$5 $$display$$ $$'), []);
  assert.deepStrictEqual(tex('$a\\$b$'), ['a\\$b'], 'an escaped $ does not close it');
  assert.deepStrictEqual(tex('\\$x$'), [], 'an escaped $ does not open it');
  assert.deepStrictEqual(types('$a*b*c$ and *d*'), ['math', 'em'], 'opaque');
  const s = one('$x$', 'math');
  assert.deepStrictEqual([s.open, s.inner, s.close], [[0, 1], [1, 2], [2, 3]]);
});

test('inline: %% comments, ^block ids', () => {
  const line = 'shown %% hidden *x* %% shown ^block-1';
  const sp = M.inline(line);
  assert.deepStrictEqual(sp.map((s) => s.type), ['comment', 'blockid']);
  assert.strictEqual(slice(line, sp[0].inner), ' hidden *x* ');
  assert.deepStrictEqual(sp[1].data, { id: 'block-1' });
  assert.deepStrictEqual([sp[1].from, sp[1].to], [29, 37]);
  assert.deepStrictEqual(types('%% open only'), []);
  assert.deepStrictEqual(types('x^2 and ^mid text'), []);
  assert.deepStrictEqual(types('^solo'), ['blockid']);
  assert.deepStrictEqual(types('end ^id  '), ['blockid']);
});

test('inline: html — <u> <sup> <sub> <kbd> pairs, other tags single', () => {
  const line = 'H<sub>2</sub>O x<sup>2</sup> <u>under *x*</u> <kbd>⌘</kbd> <br> <span class="a">s</span> <!-- c -->';
  const sp = M.inline(line);
  assert.deepStrictEqual(sp.map((s) => s.type), ['sub', 'sup', 'u', 'em', 'kbd', 'html', 'html', 'html', 'html']);
  assert.deepStrictEqual([slice(line, sp[0].open), slice(line, sp[0].inner), slice(line, sp[0].close)], ['<sub>', '2', '</sub>']);
  assert.deepStrictEqual(sp[5].data, { name: 'br', closing: false });
  assert.deepStrictEqual(sp[7].data, { name: 'span', closing: true });
  assert.deepStrictEqual(sp[8].data.name, '!--');
  assert.deepStrictEqual(types('<U>upper</U>'), ['u']);
  assert.deepStrictEqual(types('<u class="x">attrs</u>'), ['html', 'html'], 'only bare tags pair');
  assert.deepStrictEqual(types('<u>never closed'), ['html']);
  assert.deepStrictEqual(types('a < b > c <3'), []);
  // Pairs and links never cross.
  assert.deepStrictEqual(types('<u>[a</u>](b)'), ['u']);
  assert.deepStrictEqual(types('[<u>a](b)</u>'), ['link', 'html', 'html']);
  assert.deepStrictEqual(types('*a <u>b* c</u>'), ['u']);
});

test('inline: ranges are well formed and never cross, across many lines and random input', () => {
  const lines = [
    '**bold [link *em*](u) `c`** and ~~s ==m== s~~', '*a **b [c](d) e** f*', '[![i](a)](b) <u>*x*</u> ^[n *e*]',
    '- [ ] task #tag [[Note|alias]] $x$ %%c%% ^id', '| a | **b** | `c|d` |', '***a** b* **c *d***', '_a __b__ c_ __a _b_ c__',
    '<kbd>[a](b)</kbd> [<sup>x</sup>](y)', '*[a*](b) [*a](b)*', '**a <u>b** c</u> d', 'https://x.com/*a*_b_ *https://y.com*',
  ];
  for (const l of lines) wellFormed(l, M.inline(l));
  const alphabet = ['*', '**', '_', '__', '~~', '==', '`', '[', ']', '(', ')', '![', '[[', ']]', '^[', '[^1]', '<u>', '</u>',
    '<sup>', '</sup>', '<br>', '$', '%%', '#', 'https://x.co/', '\\', ' ', ' ', 'a', 'b', 'word', '日', '😀', '|', '"', ':', '>', '<'];
  const rand = rng(42);
  for (let n = 0; n < 3000; n++) {
    let line = '';
    const len = 1 + Math.floor(rand() * 24);
    for (let k = 0; k < len; k++) line += alphabet[Math.floor(rand() * alphabet.length)];
    let sp;
    assert.doesNotThrow(() => { sp = M.inline(line); }, line);
    wellFormed(line, sp);
  }
});

test('inline: a trailing \\r is ignored', () => {
  assert.deepStrictEqual(M.inline('**a**\r'), M.inline('**a**'));
});

test('plain: what a reader sees of a line', () => {
  assert.strictEqual(M.plain('**Bold** and *it* [link](u) `code` ~~s~~ ==m== <u>u</u>'), 'Bold and it link code s m u');
  assert.strictEqual(M.plain('a ![img](x) b %% note %% c[^1] d ^[foot] e ^id'), 'a  b  c d  e ');
  assert.strictEqual(M.plain('[[Note|Alias]] [[Other#Head]] #tag \\*x\\*'), 'Alias Other#Head #tag *x*');
  assert.strictEqual(M.plain('no syntax'), 'no syntax');
  assert.strictEqual(M.plain(''), '');
});

// ------------------------------------------------------------- list edits
test('listInfo: items, tasks, quoted items, and lines that are not items', () => {
  assert.deepStrictEqual(M.listInfo('  - [x] done'), { indent: 2, marker: '-', ordered: false, task: true, checked: true, status: 'x',
    contentStart: 8, markerStart: 2, markerEnd: 3, quoteEnd: 0, taskStart: 4, taskEnd: 7 });
  assert.deepStrictEqual(M.listInfo('12. twelve'), { indent: 0, marker: '1.', ordered: true, task: false, checked: false, status: '',
    contentStart: 4, markerStart: 0, markerEnd: 3, quoteEnd: 0, number: 12 });
  const q = M.listInfo('> - [ ] quoted');
  assert.deepStrictEqual([q.indent, q.markerStart, q.quoteEnd, q.task, q.contentStart], [0, 2, 2, true, 8]);
  assert.strictEqual(M.listInfo('- [ ]').task, true, 'an empty task');
  assert.strictEqual(M.listInfo('- [x](url)').task, false, 'a link, not a box');
  assert.strictEqual(M.listInfo('- [ab] x').task, false);
  for (const no of ['', 'text', '-', '-x', '* * *', '---', '1.5 kg', '1234567890. too long', '> quote', '#tag', '+1 agreed']) {
    assert.strictEqual(M.listInfo(no), null, JSON.stringify(no));
  }
  assert.strictEqual(M.listInfo('- a\r').contentStart, 2);
});

test('continueList: Enter carries bullets, numbers, tasks and quotes on', () => {
  const ins = (l) => M.continueList(l);
  assert.deepStrictEqual(ins('- a'), { insert: '\n- ' });
  assert.deepStrictEqual(ins('* a'), { insert: '\n* ' });
  assert.deepStrictEqual(ins('  + a'), { insert: '\n  + ' });
  assert.deepStrictEqual(ins('1. a'), { insert: '\n2. ' });
  assert.deepStrictEqual(ins('9) a'), { insert: '\n10) ' });
  assert.deepStrictEqual(ins('- [x] done'), { insert: '\n- [ ] ' });
  assert.deepStrictEqual(ins('3. [ ] numbered task'), { insert: '\n4. [ ] ' });
  assert.deepStrictEqual(ins('-   spaced'), { insert: '\n-   ' });
  assert.deepStrictEqual(ins('\t- tab'), { insert: '\n\t- ' });
  assert.deepStrictEqual(ins('> quote'), { insert: '\n> ' });
  assert.deepStrictEqual(ins('>tight'), { insert: '\n> ' });
  assert.deepStrictEqual(ins('> > deep'), { insert: '\n> > ' });
  assert.deepStrictEqual(ins('> [!note] Title'), { insert: '\n> ' });
  assert.deepStrictEqual(ins('> - in a quote'), { insert: '\n> - ' });
  assert.deepStrictEqual(ins('> 2. in a quote'), { insert: '\n> 3. ' });
  for (const no of ['plain', '# heading', '* * *', '', '| a | b |']) assert.strictEqual(ins(no), null, no);
});

test('continueList: Enter on an empty item leaves the list, or steps out one level', () => {
  const ex = (l, o) => M.continueList(l, o);
  assert.deepStrictEqual(ex('- '), { exit: true, replace: '' });
  assert.deepStrictEqual(ex('1. '), { exit: true, replace: '' });
  assert.deepStrictEqual(ex('- [ ] '), { exit: true, replace: '' });
  assert.deepStrictEqual(ex('  - '), { exit: true, replace: '- ' });
  assert.deepStrictEqual(ex('    - [ ] '), { exit: true, replace: '  - [ ] ' });
  assert.deepStrictEqual(ex('\t\t- '), { exit: true, replace: '\t- ' });
  assert.deepStrictEqual(ex('   3. '), { exit: true, replace: ' 3. ' });
  assert.deepStrictEqual(ex('   3. ', { unit: 3 }), { exit: true, replace: '3. ' });
  assert.deepStrictEqual(ex('    - ', { unit: '    ' }), { exit: true, replace: '- ' });
  assert.deepStrictEqual(ex('> '), { exit: true, replace: '' });
  assert.deepStrictEqual(ex('>'), { exit: true, replace: '' });
  assert.deepStrictEqual(ex('> > '), { exit: true, replace: '> ' });
  assert.deepStrictEqual(ex('> - '), { exit: true, replace: '> ' });
});

test('renumber: puts 1. 2. 3. back in order at each indent', () => {
  const lines = ['1. a', '1. b', '   1. x', '   5. y', '2. c', '', '7. d', '- bullet', '1. new run', 'para', '9. other list'];
  assert.deepStrictEqual(M.renumber(lines, 2), [
    { line: 2, text: '2. b' }, { line: 4, text: '   2. y' }, { line: 5, text: '3. c' }, { line: 7, text: '4. d' }]);
  // A run keeps its first number.
  assert.deepStrictEqual(M.renumber(['5. a', '5. b', '5. c'], 1), [{ line: 2, text: '6. b' }, { line: 3, text: '7. c' }]);
  // ) and . are different lists.
  assert.deepStrictEqual(M.renumber(['1. a', '1) b', '1) c'], 1), [{ line: 3, text: '2) c' }]);
  // Code inside an item is not renumbered.
  assert.deepStrictEqual(M.renumber(['1. a', '   ```', '   1. not an item', '   ```', '1. b'], 1), [{ line: 5, text: '2. b' }]);
  assert.deepStrictEqual(M.renumber(['> 1. a', '> 1. b'], 1), [{ line: 2, text: '> 2. b' }]);
  assert.deepStrictEqual(M.renumber(['1. a', '2. b'], 1), []);
  assert.deepStrictEqual(M.renumber([], 1), []);
  assert.deepStrictEqual(M.renumber('1. a\n3. b', 1), [{ line: 2, text: '2. b' }], 'text works as well as lines');
});

test('toggleTask: ticks and unticks; anything else becomes a task', () => {
  const t = M.toggleTask;
  assert.strictEqual(t('- [ ] a'), '- [x] a');
  assert.strictEqual(t('- [x] a'), '- [ ] a');
  assert.strictEqual(t('- [X] a'), '- [ ] a');
  assert.strictEqual(t('- [/] a'), '- [ ] a');
  assert.strictEqual(t('  * [ ]'), '  * [x]');
  assert.strictEqual(t('> - [ ] q'), '> - [x] q');
  assert.strictEqual(t('- plain'), '- [ ] plain');
  assert.strictEqual(t('1. num'), '1. [ ] num');
  assert.strictEqual(t('text'), '- [ ] text');
  assert.strictEqual(t('  indented'), '  - [ ] indented');
  assert.strictEqual(t('## heading'), '- [ ] heading');
  assert.strictEqual(t('> quoted'), '> - [ ] quoted');
  assert.strictEqual(t(''), '- [ ] ');
});

test('setHeading: levels 1–6 and back to normal text, list and quote markers kept in front', () => {
  const h = M.setHeading;
  assert.strictEqual(h('plain', 2), '## plain');
  assert.strictEqual(h('## two', 3), '### two');
  assert.strictEqual(h('## two', 2), '## two');
  assert.strictEqual(h('## closed ##', 0), 'closed');
  assert.strictEqual(h('## closed ##', 1), '# closed');
  assert.strictEqual(h('# Title {#id}', 2), '## Title {#id}');
  assert.strictEqual(h('# Title {#id}', 0), 'Title');
  assert.strictEqual(h('  spaced', 1), '# spaced');
  assert.strictEqual(h('> quote', 1), '> # quote');
  assert.strictEqual(h('> ## quote', 0), '> quote');
  assert.strictEqual(h('- item', 2), '- ## item');
  assert.strictEqual(h('- [ ] task', 3), '- [ ] ### task');
  assert.strictEqual(h('', 2), '## ');
  assert.strictEqual(h('#', 0), '#', 'a lone # is not a heading');
  assert.strictEqual(h('# x', 9), '###### x');
  assert.strictEqual(h('#tag', 1), '# #tag');
});

test('setListKind: bulleted, numbered, checklist — and off again when all are that already', () => {
  const k = M.setListKind;
  assert.deepStrictEqual(k(['a', 'b', '', '  c'], 'bullet'), ['- a', '- b', '', '- c']);
  assert.deepStrictEqual(k(['- a', '* b'], 'bullet'), ['a', 'b']);
  assert.deepStrictEqual(k(['- a', '  - b', '  - c', '- d'], 'number'), ['1. a', '  1. b', '  2. c', '2. d']);
  assert.deepStrictEqual(k(['1. a', '2) b'], 'number'), ['a', 'b']);
  assert.deepStrictEqual(k(['1. a', '2) b'], 'task'), ['- [ ] a', '- [ ] b']);
  assert.deepStrictEqual(k(['- [x] a', 'b'], 'task'), ['- [x] a', '- [ ] b'], 'a ticked task stays ticked');
  assert.deepStrictEqual(k(['- [x] a', '- [ ] b'], 'task'), ['a', 'b']);
  assert.deepStrictEqual(k(['- [x] a', '* b'], 'bullet'), ['- a', '* b']);
  assert.deepStrictEqual(k(['  - a', '1. b'], 'none'), ['a', 'b']);
  assert.deepStrictEqual(k(['# Heading'], 'bullet'), ['- # Heading']);
  assert.strictEqual(k('> a\n> b', 'number'), '> 1. a\n> 2. b');
  assert.deepStrictEqual(k(['', ''], 'bullet'), ['', '']);
});

test('toggleQuote: quotes a block, unquotes it when all of it is quoted', () => {
  assert.deepStrictEqual(M.toggleQuote(['a', '', 'b']), ['> a', '>', '> b']);
  assert.deepStrictEqual(M.toggleQuote(['> a', '>', '> b']), ['a', '', 'b']);
  assert.deepStrictEqual(M.toggleQuote(['', 'a', '']), ['', '> a', ''], 'blank edges stay outside');
  assert.deepStrictEqual(M.toggleQuote(['> a', 'b']), ['> a', '> b']);
  assert.deepStrictEqual(M.toggleQuote(['> > deep']), ['> deep']);
  assert.strictEqual(M.toggleQuote('x\ny'), '> x\n> y');
});

// ----------------------------------------------------------- inline edits
test('wrap: wraps, and unwraps when the markers are just outside or just inside', () => {
  assert.strictEqual(W('hello «world» x', '**'), 'hello **«world»** x');
  assert.strictEqual(W('hello **«world»** x', '**'), 'hello «world» x');
  assert.strictEqual(W('hello «**world**» x', '**'), 'hello «world» x');
  assert.strictEqual(W('a «b» c', '<u>', '</u>'), 'a <u>«b»</u> c');
  assert.strictEqual(W('a <u>«b»</u> c', '<u>'), 'a «b» c', 'the closer is worked out when not given');
  assert.strictEqual(W('a «b» c', '<sup>'), 'a <sup>«b»</sup> c');
  assert.strictEqual(W('~~«x»~~', '~~'), '«x»');
  assert.strictEqual(W('«==x==»', '=='), '«x»');
  assert.strictEqual(W('`«x»`', '`'), '«x»');
  // Spaces at the selection's ends stay outside the markers.
  assert.strictEqual(W('«  word » next', '**'), '  **«word»**  next');
});

test('wrap: toggles by meaning — bold inside italic, italic inside bold, _ or *', () => {
  assert.strictEqual(W('hello **«world»** x', '*'), 'hello ***«world»*** x');
  assert.strictEqual(W('hello *«world»* x', '**'), 'hello ***«world»*** x');
  assert.strictEqual(W('hello ***«world»*** x', '*'), 'hello **«world»** x');
  assert.strictEqual(W('hello ***«world»*** x', '**'), 'hello *«world»* x');
  assert.strictEqual(W('_«em»_ here', '*'), '«em» here');
  assert.strictEqual(W('__«strong»__', '**'), '«strong»');
});

test('wrap: part of a formatted run comes out of it, Google Docs style', () => {
  assert.strictEqual(W('**abc «def» ghi**', '**'), '**abc** «def» **ghi**');
  assert.strictEqual(W('**abc «def»** ghi', '**'), '**abc** «def» ghi');
  assert.strictEqual(W('**abc *«def»* ghi**', '**'), '**abc** *«def»* **ghi**');
  assert.strictEqual(W('**abc *«def»* ghi**', '*'), '**abc «def» ghi**');
  // Formatting it touches is folded in, rather than nested or crossed.
  assert.strictEqual(W('a **b «c** d» e', '**'), 'a **«b c d»** e');
  assert.strictEqual(W('«x **b** y»', '**'), '**«x b y»**');
  assert.strictEqual(W('«*a* b»', '*'), '*«a b»*');
});

test('wrap: never cuts into links, code, urls or other syntax', () => {
  assert.strictEqual(W('x «a [b»](u) c y', '**'), 'x **«a [b](u)»** c y');
  assert.strictEqual(W('x [a «b» c](u) y', '**'), 'x [a **«b»** c](u) y', 'inside link text is fine');
  assert.strictEqual(W('x [a **«b»** c](u) y', '**'), 'x [a «b» c](u) y');
  assert.strictEqual(W('see `co«de` and» x', '**'), 'see **«`code` and»** x');
  assert.strictEqual(W('see «https://x».com y', '**'), 'see **«https://x.com»** y');
  assert.strictEqual(W('«[a](u)»', '**'), '**«[a](u)»**');
  assert.strictEqual(W('**«[a](u)»**', '**'), '«[a](u)»');
  assert.strictEqual(W('a [[No«te]] b»', '*'), 'a *«[[Note]] b»*');
});

test('wrap: several lines and table cells are wrapped one by one, block markers left out', () => {
  assert.strictEqual(W('«- item one\n- item two»', '**'), '- **«item one**\n- **item two»**');
  assert.strictEqual(W('«> quote line»', '=='), '> ==«quote line»==');
  assert.strictEqual(W('«## Heading»', '**'), '## **«Heading»**');
  assert.strictEqual(W('«- [ ] task»', '**'), '- [ ] **«task»**');
  assert.strictEqual(W('«a\n\nb»', '**'), '**«a**\n\n**b»**');
  assert.strictEqual(W('«**a**\n**b**»', '**'), '«a\nb»');
  assert.strictEqual(W('«**a**\nb»', '**'), '«**a**\n**b»**', 'mixed: the rest is made bold too');
  assert.strictEqual(W('| a | «b | c» |', '**'), '| a | **«b** | **c»** |');
  assert.strictEqual(W('«one\r\ntwo»', '**'), '**«one**\r\n**two»**');
});

test('wrap: an empty selection gets a pair, takes an empty pair away, or unformats the word it is in', () => {
  const r = M.wrap('hello', 2, 2, '**');
  assert.deepStrictEqual(r, { text: 'he****llo', from: 4, to: 4, change: { from: 2, to: 2, insert: '****' } });
  assert.strictEqual(W('he**«»**llo', '**'), 'he«»llo');
  assert.strictEqual(W('he**«»**llo', '*'), 'he***«»***llo', 'an empty bold pair is not an italic one');
  assert.strictEqual(W('**bo«»ld** x', '**'), 'bo«»ld x');
  assert.strictEqual(W('*bo«»ld* x', '*'), 'bo«»ld x');
  assert.strictEqual(W('<u>bo«»ld</u>', '<u>'), 'bo«»ld');
  assert.strictEqual(W('%%«»%%', '%%'), '«»');
  assert.strictEqual(W('«   » x', '**'), '**«»**    x', 'only spaces: a pair at the start');
});

test('wrap: code keeps backticks inside it working', () => {
  assert.strictEqual(W('say «a`b» now', '`'), 'say ``«a`b»`` now');
  assert.strictEqual(W('say «`b» now', '`'), 'say `` «`b» `` now');
  assert.strictEqual(W('say «a``b» now', '`'), 'say ```«a``b»``` now');
});

test('wrap: markers it does not know are toggled as exact text', () => {
  assert.strictEqual(W('a «b» c', '%%'), 'a %%«b»%% c');
  assert.strictEqual(W('a %%«b»%% c', '%%'), 'a «b» c');
  assert.strictEqual(W('a «%%b%%» c', '%%'), 'a «b» c');
  assert.strictEqual(W('a «b» c', '[', ']'), 'a [«b»] c');
  const r = M.wrap('abc', 5, -3, '*');
  assert.strictEqual(r.text, '*abc*', 'offsets are clamped and ordered');
});

test('clearInline: formatting off, links and blocks stay, code blocks untouched', () => {
  assert.strictEqual(M.clearInline('**b** *i* ***bi*** ~~s~~ ==m== `c` <u>u</u> <sup>2</sup> <kbd>k</kbd> <b>x</b> <span>y</span>'),
    'b i bi s m c u 2 k x y');
  assert.strictEqual(M.clearInline('[**l**](x) [[N]] #tag snake_case 2 * 3 <br>'), '[l](x) [[N]] #tag snake_case 2 * 3 <br>');
  assert.strictEqual(M.clearInline('- [ ] **task**\n## *Head*'), '- [ ] task\n## Head');
  assert.strictEqual(M.clearInline('```\na * b * c\n```\n$$\n*x*\n$$\n**y**'), '```\na * b * c\n```\n$$\n*x*\n$$\ny');
  assert.strictEqual(M.clearInline(''), '');
});

// ---------------------------------------------------------------- tables
test('tableParse: rows and alignment, escaped pipes kept, short rows padded', () => {
  const t = M.tableParse(['| Name | Qty |', '|:-----|----:|', '| apple | 3 |', 'pear | 10', '| x \\| y |']);
  assert.deepStrictEqual(t, { rows: [['Name', 'Qty'], ['apple', '3'], ['pear', '10'], ['x \\| y', '']], align: ['left', 'right'] });
  assert.deepStrictEqual(M.tableParse('| a | b |\n| a1 | b1 | c1 |'), { rows: [['a', 'b', ''], ['a1', 'b1', 'c1']], align: ['', '', ''] });
  assert.deepStrictEqual(M.tableParse([]), { rows: [], align: [] });
});

test('tableFormat: pipes lined up, alignment kept, wide characters counted twice', () => {
  const t = M.tableParse(['| Name | Qty | Mid |', '|:-|-:|:-:|', '| apple | 3 | x |', '| 日本 | 10 | yyyyy |']);
  assert.deepStrictEqual(M.tableFormat(t.rows, t.align), [
    '| Name  | Qty |  Mid  |',
    '| :---- | --: | :---: |',
    '| apple |   3 |   x   |',
    '| 日本  |  10 | yyyyy |',
  ]);
  assert.deepStrictEqual(M.tableFormat([['a', 'b'], ['1']], null), ['| a   | b   |', '| --- | --- |', '| 1   |     |']);
  // Cell text is made safe for a row: pipes escaped (not twice), lines joined.
  assert.deepStrictEqual(M.tableFormat([['a|b', 'c\\|d', 'e\nf']], []), ['| a\\|b | c\\|d | e f |', '| ---- | ---- | --- |']);
  assert.deepStrictEqual(M.tableFormat([], []), []);
  // Formatting a formatted table changes nothing.
  const f = M.tableFormat(t.rows, t.align);
  const again = M.tableParse(f);
  assert.deepStrictEqual(M.tableFormat(again.rows, again.align), f);
  assert.strictEqual(M.scan(f.join('\n')).tables.length, 1);
});

test('tableCellAt: which cell, where its words are', () => {
  const row = '| a | bb |  |';
  assert.deepStrictEqual(M.tableCellAt(row, 0), { index: 0, from: 2, to: 3, start: 1, end: 4, count: 3 });
  assert.deepStrictEqual(M.tableCellAt(row, 4).index, 0, 'just before a pipe is the cell on its left');
  assert.deepStrictEqual(M.tableCellAt(row, 5), { index: 1, from: 6, to: 8, start: 5, end: 9, count: 3 });
  assert.deepStrictEqual(M.tableCellAt(row, 11), { index: 2, from: 11, to: 11, start: 10, end: 12, count: 3 });
  assert.deepStrictEqual(M.tableCellAt(row, 99).index, 2);
  assert.deepStrictEqual(M.tableCellAt('a | b', 3), { index: 1, from: 4, to: 5, start: 3, end: 5, count: 2 });
  assert.deepStrictEqual(M.tableCellAt('| x \\| y | z |', 4).index, 0, 'an escaped pipe is text');
  assert.strictEqual(M.tableCellAt('no pipe', 2), null);
});

test('tableOps: rows and columns in and out, moved, sorted — new arrays, input untouched', () => {
  const R = [['h1', 'h2'], ['b', '2'], ['a', '10'], ['', '1']];
  const frozen = JSON.stringify(R);
  const T = M.tableOps;
  assert.deepStrictEqual(T.insertRow(R, 1), [['h1', 'h2'], ['', ''], ['b', '2'], ['a', '10'], ['', '1']]);
  assert.deepStrictEqual(T.insertRow(R, 0)[1], ['', ''], 'never above the header');
  assert.deepStrictEqual(T.insertRow(R).length, 5);
  assert.deepStrictEqual(T.deleteRow(R, 2), [['h1', 'h2'], ['b', '2'], ['', '1']]);
  assert.deepStrictEqual(T.deleteRow([['only']], 0), [['only']], 'the last row stays');
  assert.deepStrictEqual(T.moveRow(R, 3, 1), [['h1', 'h2'], ['', '1'], ['b', '2'], ['a', '10']]);
  assert.deepStrictEqual(T.moveRow(R, 1, 0)[0], ['h1', 'h2'], 'the header stays on top');
  assert.deepStrictEqual(T.insertCol(R, ['left', 'right'], 1), { rows: [['h1', '', 'h2'], ['b', '', '2'], ['a', '', '10'], ['', '', '1']], align: ['left', '', 'right'] });
  assert.deepStrictEqual(T.insertCol([['a']], 5).rows, [['a', '']], 'rows, at — without an alignment');
  assert.deepStrictEqual(T.deleteCol(R, ['left', 'right'], 0), { rows: [['h2'], ['2'], ['10'], ['1']], align: ['right'] });
  assert.deepStrictEqual(T.deleteCol([['a'], ['b']], [''], 0).rows, [['a'], ['b']], 'the last column stays');
  assert.deepStrictEqual(T.moveCol(R, ['left', 'right'], 0, 1), { rows: [['h2', 'h1'], ['2', 'b'], ['10', 'a'], ['1', '']], align: ['right', 'left'] });
  assert.deepStrictEqual(T.sortBy(R, 0), [['h1', 'h2'], ['a', '10'], ['b', '2'], ['', '1']], 'empty cells last');
  assert.deepStrictEqual(T.sortBy(R, 0, true), [['h1', 'h2'], ['b', '2'], ['a', '10'], ['', '1']]);
  assert.deepStrictEqual(T.sortBy(R, 1), [['h1', 'h2'], ['', '1'], ['b', '2'], ['a', '10']], 'numbers by value');
  assert.deepStrictEqual(T.sortBy([['h'], ['**b**'], ['a'], ['B']], 0), [['h'], ['a'], ['**b**'], ['B']], 'by the words, stable');
  assert.deepStrictEqual(T.setAlign(['left'], 2, 'center'), ['left', '', 'center']);
  assert.deepStrictEqual(T.setAlign(['left'], 0, 'bogus'), ['']);
  assert.strictEqual(JSON.stringify(R), frozen, 'input untouched');
});

// ------------------------------------------------------ reading the note
test('slug and outline', () => {
  assert.strictEqual(M.slug('Hello, World!'), 'hello-world');
  assert.strictEqual(M.slug('Café ünd 日本'), 'café-ünd-日本');
  assert.strictEqual(M.slug('C++ & Go'), 'c--go');
  assert.strictEqual(M.slug('snake_case-and-dash'), 'snake_case-and-dash');
  assert.strictEqual(M.slug(''), '');
  const text = '# A\n```\n# not\n```\n## B';
  assert.deepStrictEqual(M.outline(text), M.scan(text).headings);
  assert.deepStrictEqual(M.outline(text).map((h) => h.text), ['A', 'B']);
});

test('stats: words and characters of what a reader sees', () => {
  const s = M.stats('---\ntitle: not counted\n---\n# Hello world\n\nThis is **bold** text with a [link](https://example.com).\nSecond line.\n\n- item one\n- [ ] item two\n\n%% secret words here %%\nvisible %%inline secret%% words\n日本語です');
  // Hello world (2) + This is bold text with a link. (7) + Second line. (2) + item one (2) + item two (2)
  // + visible words (2) + 日本語です (5 CJK characters)
  assert.strictEqual(s.words, 22);
  assert.strictEqual(s.paragraphs, 5);
  assert.strictEqual(s.readingMinutes, 1);
  assert.strictEqual(M.stats('a b').chars, 3);
  assert.strictEqual(M.stats('a b').charsNoSpaces, 2);
  assert.strictEqual(M.stats('**ab** cd').chars, 5, 'markers are not characters');
  assert.strictEqual(M.stats('👍🏽 é').chars, 3, 'an emoji with its skin tone is one character');
  assert.deepStrictEqual(M.stats(''), { words: 0, chars: 0, charsNoSpaces: 0, paragraphs: 0, readingMinutes: 0 });
  assert.strictEqual(M.stats('well-known don\'t — 42').words, 3, 'a dash alone is not a word');
});

test('stats: code counted unless skipCode; tables and quotes counted by their words', () => {
  const text = 'Intro\n```js\nconst x = 1;\n```\n$$\nx + y\n$$\n| Name | Qty |\n| - | - |\n| apple pie | 3 |\n> quoted words\n> more';
  const all = M.stats(text), prose = M.stats(text, { skipCode: true });
  // Intro (1) + Name Qty (2) + apple pie 3 (3) + quoted words more (3)
  assert.strictEqual(prose.words, 1 + 2 + 3 + 3);
  assert.strictEqual(all.words, prose.words + 3 + 2);
  assert.strictEqual(prose.paragraphs, 3);
  assert.strictEqual(all.paragraphs, 5);
  assert.strictEqual(M.stats('> [!tip] Callout title\n> body').words, 3);
  assert.strictEqual(M.stats('word '.repeat(450)).readingMinutes, 2);
});

test('foldRanges: headings, code, math, callouts, lists and frontmatter', () => {
  const text = ['---', 'a: 1', '---', '# A', 'text', '', '## B', 'more', '', '', '# C', '- a', '  - b', '    - c', '', '  - d', '- e',
    '```', 'x', '```', '> [!note]', '> body', '$$', 'x', '$$'].join('\n');
  assert.deepStrictEqual(M.foldRanges(text), [
    { start: 1, end: 3, kind: 'front' },
    { start: 4, end: 8, kind: 'heading' },
    { start: 7, end: 8, kind: 'heading' },
    { start: 11, end: 25, kind: 'heading' },
    { start: 12, end: 16, kind: 'list' },
    { start: 13, end: 14, kind: 'list' },
    { start: 18, end: 20, kind: 'fence' },
    { start: 21, end: 22, kind: 'callout' },
    { start: 23, end: 25, kind: 'math' },
  ]);
  assert.deepStrictEqual(M.foldRanges('# Only a heading\n\n'), []);
  assert.deepStrictEqual(M.foldRanges(''), []);
});

test('toc: [[#Heading]] links nested by level, from headings or the text', () => {
  const text = '# Title\n## Intro: start\n### Deep **one**\n#### Four\n## Two | pipes [x]\n# \n## Last';
  assert.strictEqual(M.toc(M.outline(text)), [
    '- [[#Title]]', '  - [[#Intro start]]', '    - [[#Deep one]]', '      - [[#Four]]', '  - [[#Two pipes x]]', '  - [[#Last]]'].join('\n'));
  assert.strictEqual(M.toc(text, { minLevel: 2, maxLevel: 3 }), ['- [[#Intro start]]', '  - [[#Deep one]]', '- [[#Two pipes x]]', '- [[#Last]]'].join('\n'));
  assert.strictEqual(M.toc('# A\n### Skips a level'), '- [[#A]]\n  - [[#Skips a level]]', 'never indented more than one step');
  assert.strictEqual(M.toc([]), '');
  // Every link it makes leads back to its heading.
  for (const line of M.toc(text).split('\n')) {
    const name = /\[\[#(.*)\]\]/.exec(line)[1];
    assert.ok(M.findHeadingLine(text, name) > 0, name);
  }
});

test('nextFootnoteId, findHeadingLine, findBlockLine', () => {
  assert.strictEqual(M.nextFootnoteId('a[^1] b[^3]\n[^3]: x [^note]'), '4');
  assert.strictEqual(M.nextFootnoteId(''), '1');
  const text = '# Title\n## Intro: start\n### Deep **one**\n# B\n## Intro: start\nCafé ^cafe-1\n## Café Ünd';
  assert.strictEqual(M.findHeadingLine(text, 'Intro: start'), 2);
  assert.strictEqual(M.findHeadingLine(text, 'intro start'), 2);
  assert.strictEqual(M.findHeadingLine(text, '#Deep one'), 3);
  assert.strictEqual(M.findHeadingLine(text, 'Deep **one**'), 3);
  assert.strictEqual(M.findHeadingLine(text, 'B#Intro start'), 5, 'a heading under another');
  assert.strictEqual(M.findHeadingLine(text, 'Nope#Intro start'), 2, 'falls back to the last part');
  assert.strictEqual(M.findHeadingLine(text, 'café-ünd'), 7, 'by slug');
  assert.strictEqual(M.findHeadingLine(text, 'missing'), 0);
  assert.strictEqual(M.findHeadingLine(text, ''), 0);
  assert.strictEqual(M.findHeadingLine('', 'x'), 0);
  assert.strictEqual(M.findBlockLine(text, 'cafe-1'), 6);
  assert.strictEqual(M.findBlockLine(text, '^cafe-1'), 6);
  assert.strictEqual(M.findBlockLine(text, 'nope'), 0);
  assert.strictEqual(M.findBlockLine(text, ''), 0);
});

test('calloutType and textWidth', () => {
  assert.strictEqual(M.calloutType('TLDR'), 'abstract');
  assert.strictEqual(M.calloutType('caution'), 'warning');
  assert.strictEqual(M.calloutType('whatever'), 'note');
  assert.strictEqual(M.calloutType('constructor'), 'note');
  assert.strictEqual(M.textWidth('abc'), 3);
  assert.strictEqual(M.textWidth('日本'), 4);
  assert.strictEqual(M.textWidth('e\u0301'), 1);
  assert.strictEqual(M.textWidth('😀'), 2);
});

// ------------------------------------------------------------------ speed
// The live preview rescans on every change, so a long note must be cheap.
function mixedNote(lines) {
  const block = [
    '## Section with **bold** and a [[Wiki link]]', '',
    'A paragraph with *emphasis*, **strong**, `code`, a [link](https://example.com/path_(x)) and #tag/nested text.',
    'It mentions $x^2$, ==highlight==, ~~strike~~ and https://bare.example.org/a?b=c, plus a footnote[^1].',
    '- bullet item', '  - nested item ^block-id', '- [ ] task item <u>underlined</u> <kbd>⌘</kbd>', '1. ordered item', '2. ordered item two',
    '> [!tip] A callout', '> with body text and *em*', '',
    '```js', 'const a = b * c * d; // not *emphasis*', '```',
    '| Name | Qty |', '| :--- | --: |', '| apple | 3 |', '',
    'A plain prose line with no syntax at all, just words and more words to read.',
  ];
  const out = [];
  while (out.length < lines) out.push(...block);
  return out.slice(0, lines).join('\n');
}
function median(fn, warm, runs) {
  for (let i = 0; i < warm; i++) fn();
  const t = [];
  for (let i = 0; i < runs; i++) { const t0 = process.hrtime.bigint(); fn(); t.push(Number(process.hrtime.bigint() - t0) / 1e6); }
  return t.sort((a, b) => a - b)[Math.floor(runs / 2)];
}

test('speed: a 2,000-line note — scan plus inline on every line — well under 15 ms', () => {
  const text = mixedNote(2000);
  const ms = median(() => { const s = M.scan(text); for (const l of s.lines) M.inline(l.text); }, 15, 25);
  assert.ok(ms < 15, 'scan + inline took ' + ms.toFixed(2) + ' ms');
  const scanMs = median(() => M.scan(text), 10, 25);
  assert.ok(scanMs < 8, 'scan alone took ' + scanMs.toFixed(2) + ' ms');
  const foldMs = median(() => M.foldRanges(text), 5, 15);
  assert.ok(foldMs < 15, 'foldRanges took ' + foldMs.toFixed(2) + ' ms');
});

test('speed: hostile lines stay quick — nothing quadratic', () => {
  const lines = [
    '*a'.repeat(20000), '_'.repeat(50000), '['.repeat(20000) + ']'.repeat(20000), '[a]('.repeat(10000), '[a](u ('.repeat(8000),
    '![a]('.repeat(8000), '[['.repeat(20000), '[[a'.repeat(20000), '<u>*'.repeat(8000), '`a'.repeat(20000), '$a '.repeat(20000),
    'https://x.com/' + ')'.repeat(40000), '#a '.repeat(20000), '\\'.repeat(50000), '^['.repeat(20000), '%%a'.repeat(1) + 'b'.repeat(50000),
  ];
  // Each input is timed as the median of three runs, against a generous
  // bound: these take a few ms, and a single run can stall far past its
  // usual time when the test files run side by side on a busy machine. A
  // run slow enough to measure well is also timed on twice the input,
  // which must take about twice as long, not four times: that catches a
  // quadratic pass that is still under the bound at this length.
  const quick = (what, f, x, twice) => {
    const ms = median(() => f(x), 0, 3);
    assert.ok(ms < 1000, what + ' took ' + ms.toFixed(0) + ' ms');
    if (ms < 50) return;
    const ms2 = median(() => f(twice), 0, 3);
    assert.ok(ms2 < ms * 3.5, what + ' took ' + ms.toFixed(0) + ' ms, and ' + ms2.toFixed(0) + ' ms at twice the length');
  };
  for (const l of lines) quick(JSON.stringify(l.slice(0, 8)) + ' x' + l.length, (s) => M.inline(s), l, l + l);
  const notes = ['$$\n'.repeat(5000), '%% x\n'.repeat(5000), '```\n'.repeat(5000), '---\n' + 'k: v\n'.repeat(5000),
    Array.from({ length: 3000 }, (_, i) => '  '.repeat(i % 40) + '- item').join('\n')];
  for (const t of notes) quick(JSON.stringify(t.slice(0, 8)), (s) => { M.scan(s); M.foldRanges(s); }, t, t + '\n' + t);
});
