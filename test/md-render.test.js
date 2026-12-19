// md-render: every construct the reading view, export and embeds rely on,
// the safety rules (nothing but http(s)/mailto/#/our own assets becomes a
// link, raw HTML stays text), the pad's highlight/strike marks, and the
// speed on big or hostile notes. Pure module, so plain Node.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const R = require('../public/editor/md-render.js');
const katex = require('../public/vendor/katex/katex.min.js');

const r = (src, opts) => R.render(src, opts);
const ri = (src, opts) => R.renderInline(src, opts);
const resolve = (name) => ({ note: { id: 'n1', title: 'Note' }, 'other note': { id: 'n2', title: 'Other note' } })[name.toLowerCase()] || null;

// ------------------------------------------------------------- the checker
// Every tag the renderer may write, every attribute, and what each may hold.
// Used on hand-written cases and on thousands of random ones below.
const TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'mark', 'u', 'sup', 'sub', 'kbd', 's',
  'code', 'pre', 'a', 'img', 'br', 'hr', 'ul', 'ol', 'li', 'input', 'blockquote', 'div', 'details', 'summary',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'section', 'span']);
const VOID = new Set(['br', 'hr', 'img', 'input']);
const BLOCK = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'div', 'details', 'summary',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'pre', 'hr', 'section']);
const PHRASING_ONLY = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'mark', 'u', 'sup', 'sub',
  'kbd', 's', 'code', 'a', 'span', 'summary', 'pre']);
const ATTRS = new Set(['class', 'id', 'href', 'target', 'rel', 'title', 'src', 'alt', 'loading', 'style', 'type',
  'disabled', 'checked', 'start', 'open', 'aria-label']);
const unent = (v) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function check(html, label) {
  const where = () => (label ? label + ': ' : '') + html.slice(0, 400);
  const stack = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^<>]*)>/g;
  let m, last = 0;
  const textOk = (t) => assert.ok(!/[<>]/.test(t), 'raw < or > in text — ' + where());
  while ((m = re.exec(html))) {
    textOk(html.slice(last, m.index));
    last = re.lastIndex;
    const [, close, name, rest] = m;
    const tag = name.toLowerCase();
    assert.ok(TAGS.has(tag), 'unexpected tag <' + tag + '> — ' + where());
    if (close) {
      assert.strictEqual(rest, '', 'attributes on a closing tag — ' + where());
      assert.strictEqual(stack.pop(), tag, 'tags out of order at </' + tag + '> — ' + where());
      continue;
    }
    if (BLOCK.has(tag)) {
      const bad = stack.find((s) => PHRASING_ONLY.has(s));
      assert.ok(!bad || (tag === 'pre' && false), '<' + tag + '> inside <' + bad + '> — ' + where());
    }
    if (tag === 'a') assert.ok(!stack.includes('a'), 'a link inside a link — ' + where());
    const ar = /\s([a-z][a-z0-9-]*)(?:="([^"<>]*)")?/y;
    let pos = 0, a;
    while (pos < rest.length) {
      ar.lastIndex = pos;
      a = ar.exec(rest);
      assert.ok(a, 'cannot read attributes "' + rest + '" — ' + where());
      pos = ar.lastIndex;
      const [, an, av = ''] = a;
      assert.ok(ATTRS.has(an) || /^data-[a-z-]+$/.test(an), 'unexpected attribute ' + an + ' — ' + where());
      if (an === 'href') assert.strictEqual(R.safeUrl(unent(av)), unent(av), 'unsafe href ' + av + ' — ' + where());
      if (an === 'src') assert.strictEqual(R.safeUrl(unent(av), true), unent(av), 'unsafe src ' + av + ' — ' + where());
      if (an === 'style') assert.match(av, /^(text-align:(left|center|right)|width:\d+px(;height:\d+px)?|height:\d+px)$/, where());
      if (an === 'class') assert.match(av, /^(language-[\w+#.-]+|[a-z][a-z0-9-]*)( [a-z][a-z0-9-]*)*$/, where());
      if (an === 'target') assert.strictEqual(av, '_blank');
      if (an === 'type') assert.strictEqual(av, 'checkbox');
    }
    if (!VOID.has(tag)) stack.push(tag);
  }
  textOk(html.slice(last));
  assert.deepStrictEqual(stack, [], 'unclosed tags — ' + where());
  assert.ok(!/[\uE010-\uE015]/.test(html), 'internal marker characters leaked — ' + where());
  return html;
}

// ------------------------------------------------------------------ basics
test('exports the API the modules use', () => {
  for (const k of ['render', 'renderInline', 'escapeHtml', 'safeUrl', 'loadKatex', 'katexMath', 'hasMath']) assert.strictEqual(typeof R[k], 'function', k);
  assert.match(R.KATEX_VERSION, /^0\.16\.\d+$/);
  assert.strictEqual(katex.version, R.KATEX_VERSION, 'the vendored KaTeX is the version md-render names');
});

test('escapeHtml and safeUrl', () => {
  assert.strictEqual(R.escapeHtml(`<a href="x" onclick='y'>&`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;');
  assert.strictEqual(R.escapeHtml(null), '');
  for (const ok of ['https://a.b/c?d=1#e', 'http://x', 'HTTPS://X', 'mailto:a@b.c', '#heading', '/assets/abc_1-2/pic.png']) assert.strictEqual(R.safeUrl(ok), ok);
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:x', 'vbscript:x', 'data:text/html,<script>', 'file:///etc/passwd',
    '//evil.com', 'other.md', './x', '/assets/../x', '/assets/a/b/c.png', '/api/documents', 'data:image/png;base64,AAAA']) assert.strictEqual(R.safeUrl(bad), '', bad);
  assert.strictEqual(R.safeUrl('data:image/png;base64,iVBORw0KGgo=', true), 'data:image/png;base64,iVBORw0KGgo=');
  assert.strictEqual(R.safeUrl('data:image/svg+xml;base64,PHN2Zz4=', true), '', 'svg data urls can carry script');
  assert.strictEqual(R.safeUrl('data:text/html;base64,PHN2Zz4=', true), '');
});

test('empty, blank, CRLF and unicode input', () => {
  assert.strictEqual(r(''), '');
  assert.strictEqual(r(null), '');
  assert.strictEqual(r('   \n\n\t\n'), '');
  assert.strictEqual(r('# T\r\n\r\nline one\r\nline two'), '<h1>T</h1>\n<p>line one\nline two</p>');
  assert.strictEqual(r('a\rb'), '<p>a\nb</p>');
  assert.strictEqual(r('Ünïcödé — 日本語 😀 **ça**'), '<p>Ünïcödé — 日本語 😀 <strong>ça</strong></p>');
  assert.strictEqual(r('a\u0000b'), '<p>a\uFFFDb</p>');
});

// ---------------------------------------------------------------- headings
test('headings, closing hashes, ids', () => {
  assert.strictEqual(r('# One\n## Two ##\n###### Six\n####### seven'), '<h1>One</h1>\n<h2>Two</h2>\n<h6>Six</h6>\n<p>####### seven</p>');
  assert.strictEqual(r('#tag is not a heading'), '<p><a class="md-tag" data-tag="tag">#tag</a> is not a heading</p>');
  assert.strictEqual(r('# C#'), '<h1>C#</h1>');
  assert.strictEqual(r('#'), '<h1></h1>');
  assert.strictEqual(r('# *Hello* `x`'), '<h1><em>Hello</em> <code>x</code></h1>');
  assert.strictEqual(r('\\# not a heading'), '<p># not a heading</p>');
  const ids = r('# Hello World\n## Hello World\n# Hello World\n# Custom {#my-id}\n# !!!', { headingIds: true });
  assert.match(ids, /<h1 id="hello-world">Hello World<\/h1>/);
  assert.match(ids, /<h2 id="hello-world-1">/);
  assert.match(ids, /<h1 id="hello-world-2">/);
  assert.match(ids, /<h1 id="my-id">Custom<\/h1>/);
  assert.match(ids, /<h1 id="section">!!!<\/h1>/);
  assert.match(r('# A b', { headingIds: true, idPrefix: 'vw-"x' }), /<h1 id="vw-xa-b">/, 'prefix kept to safe characters');
  assert.ok(!/id=/.test(r('# A')), 'no ids unless asked');
  assert.strictEqual(r('## Title ^abc'), '<h2>Title</h2>');
});

test('heading ids are the ones md-core gives the outline', () => {
  const core = (() => { try { return require('../public/editor/md-core.js'); } catch { return {}; } })();
  const src = '# Title ^abc\n## **Bold** [l](http://x)\n# Custom {#my-id}\n# Title\n# Title-1\n# Title\n### C# and `code`\n#### A #tag here ##\n# \n## Ünï ==hl== [[Note|al]]\n## Note $x$ ^[n] ![i](https://x/i.png) %%c%%';
  const ids = [...r(src, { headingIds: true }).matchAll(/<h\d id="([^"]*)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(ids, ['title', 'bold-l', 'my-id', 'title-1', 'title-1-1', 'title-2', 'c-and-code', 'a-tag-here', 'section', 'ünï-hl-al', 'note-x']);
  if (typeof core.outline === 'function') assert.deepStrictEqual(ids, core.outline(src).map((h) => h.slug), 'same as MdCore.outline');
});

test('heading ids follow MdCore.slug when md-core provides one', () => {
  const core = (() => { try { return require('../public/editor/md-core.js'); } catch { return {}; } })();
  const html = r('# Ünïcode, Title & More!', { headingIds: true });
  if (typeof core.slug === 'function') assert.ok(html.includes('id="' + R.escapeHtml(core.slug('Ünïcode, Title & More!')) + '"'), html);
  else assert.match(html, /id="ünïcode-title--more"/);
});

// -------------------------------------------------------------- paragraphs
test('paragraphs, soft and hard breaks', () => {
  assert.strictEqual(r('one\ntwo'), '<p>one\ntwo</p>');
  assert.strictEqual(r('one  \ntwo'), '<p>one<br>\ntwo</p>');
  assert.strictEqual(r('one\\\ntwo'), '<p>one<br>\ntwo</p>');
  assert.strictEqual(r('one\ntwo', { breaks: true }), '<p>one<br>\ntwo</p>');
  assert.strictEqual(r('end with spaces   '), '<p>end with spaces</p>');
  assert.strictEqual(r('end with \\'), '<p>end with \\</p>');
  assert.strictEqual(r('a\n\n\nb'), '<p>a</p>\n<p>b</p>');
  assert.strictEqual(r('   indented'), '<p>indented</p>');
  assert.strictEqual(r('a\n    b'), '<p>a\nb</p>');
});

// ------------------------------------------------------------------ inline
test('emphasis by CommonMark rules', () => {
  const cases = {
    '**b** *i* _i_ __b__ ***bi***': '<strong>b</strong> <em>i</em> <em>i</em> <strong>b</strong> <em><strong>bi</strong></em>',
    '**bold *nested* bold**': '<strong>bold <em>nested</em> bold</strong>',
    '*a **b** c*': '<em>a <strong>b</strong> c</em>',
    'snake_case_word and 2*3*4': 'snake_case_word and 2<em>3</em>4',
    '* not emphasis *': '* not emphasis *',
    '**unclosed': '**unclosed',
    '*a**': '<em>a</em>*',
    '**a*': '*<em>a</em>',
    '\\*escaped\\*': '*escaped*',
    '`*code*` *em*': '<code>*code*</code> <em>em</em>',
    '~~strike~~ ~single~ ~~~three~~~': '<del>strike</del> ~single~ ~~~three~~~',
    '==mark== a == b': '<mark>mark</mark> a == b',
    '**~~both~~**': '<strong><del>both</del></strong>',
    '_a_b': '_a_b',
    'x*y*z': 'x<em>y</em>z',
  };
  for (const [src, want] of Object.entries(cases)) assert.strictEqual(ri(src), want, src);
});

test('code spans', () => {
  assert.strictEqual(ri('``a ` b`` and ` c `'), '<code>a ` b</code> and <code>c</code>');
  assert.strictEqual(ri('`<script>`'), '<code>&lt;script&gt;</code>');
  assert.strictEqual(ri('`unclosed **b**'), '`unclosed <strong>b</strong>');
  assert.strictEqual(ri('` `'), '<code> </code>');
  assert.strictEqual(r('`a\nb`'), '<p><code>a b</code></p>');
});

test('allowed inline HTML tags, everything else as text', () => {
  assert.strictEqual(ri('<u>under</u> x<sup>2</sup> H<sub>2</sub>O <kbd>⌘</kbd> <mark>m</mark> <s>s</s> a<br>b<br/>c<BR />d'),
    '<u>under</u> x<sup>2</sup> H<sub>2</sub>O <kbd>⌘</kbd> <mark>m</mark> <s>s</s> a<br>b<br>c<br>d');
  assert.strictEqual(ri('<U>caps</U>'), '<u>caps</u>');
  assert.strictEqual(ri('<u>**bold** inside</u>'), '<u><strong>bold</strong> inside</u>');
  assert.strictEqual(ri('<u>never closed'), '&lt;u&gt;never closed');
  assert.strictEqual(ri('</u> stray'), '&lt;/u&gt; stray');
  assert.strictEqual(ri('<u onclick="x">a</u>'), '&lt;u onclick=&quot;x&quot;&gt;a&lt;/u&gt;');
  assert.strictEqual(ri('*a <u>b* c</u>'), '*a <u>b* c</u>', 'emphasis never crosses a tag');
  assert.strictEqual(ri('<div>block</div>'), '&lt;div&gt;block&lt;/div&gt;');
  assert.strictEqual(ri('a <!-- hidden --> b'), 'a  b');
  assert.strictEqual(ri('a <!-- shown --> b', { stripComments: false }), 'a <span class="md-comment">&lt;!-- shown --&gt;</span> b');
});

test('entities', () => {
  assert.strictEqual(ri('&copy; &amp; &#169; &#xA9; &bogus; & AT&T'), '&copy; &amp; &#169; &#xA9; &bogus; &amp; AT&amp;T');
  assert.strictEqual(ri('&#0; &#xD800;'), '\uFFFD \uFFFD');
  assert.strictEqual(ri('\\&copy;'), '&amp;copy;');
});

// ------------------------------------------------------------------- links
test('links: titles, parentheses, angle brackets, external targets', () => {
  const ext = ' target="_blank" rel="noopener noreferrer"';
  assert.strictEqual(ri('[a](https://x.com "T")'), '<a href="https://x.com" title="T"' + ext + '>a</a>');
  assert.strictEqual(ri('[w](https://en.wikipedia.org/wiki/Pi_(letter))'), '<a href="https://en.wikipedia.org/wiki/Pi_(letter)"' + ext + '>w</a>');
  assert.strictEqual(ri('[s](<https://x.com/a b>)'), '<a href="https://x.com/a%20b"' + ext + '>s</a>');
  assert.strictEqual(ri('[m](mailto:a@b.c) [h](#top) [f](/assets/ab/c.pdf)'),
    '<a href="mailto:a@b.c">m</a> <a href="#top">h</a> <a href="/assets/ab/c.pdf"' + ext + '>f</a>');
  assert.strictEqual(ri('[**bold** link](https://x)'), '<a href="https://x"' + ext + '><strong>bold</strong> link</a>');
  assert.strictEqual(ri('[a [b] c](https://x)'), '<a href="https://x"' + ext + '>a [b] c</a>');
  assert.strictEqual(ri('[![img](https://x/i.png)](https://x)'), '<a href="https://x"' + ext + '><img class="md-img" src="https://x/i.png" alt="img" loading="lazy"></a>');
  assert.strictEqual(ri('[no link] (https://x)'), '[no link] (<a class="md-autolink" href="https://x"' + ext + '>https://x</a>)');
  assert.strictEqual(ri('[rel](other.md)'), '[rel](other.md)', 'relative links stay text');
  assert.strictEqual(ri('[x](https://a.com/?q=1&r=2)'), '<a href="https://a.com/?q=1&amp;r=2"' + ext + '>x</a>');
});

test('reference links', () => {
  const ext = ' target="_blank" rel="noopener noreferrer"';
  const src = 'See [the site][s], [S][] and [s].\n\n[s]: https://s.com "Site"\n[TODO]: call Sam';
  assert.strictEqual(r(src), '<p>See <a href="https://s.com" title="Site"' + ext + '>the site</a>, <a href="https://s.com" title="Site"' + ext + '>S</a> and <a href="https://s.com" title="Site"' + ext + '>s</a>.</p>\n<p>[TODO]: call Sam</p>');
  assert.strictEqual(r('[x][bad]\n\n[bad]: javascript:alert(1)'), '<p>[x][bad]</p>');
});

test('autolinks', () => {
  const ext = ' target="_blank" rel="noopener noreferrer"';
  assert.strictEqual(ri('go to https://x.com/a?b=c. Or (https://y.com/z) or https://w.org/Pi_(x)'),
    'go to <a class="md-autolink" href="https://x.com/a?b=c"' + ext + '>https://x.com/a?b=c</a>. Or (<a class="md-autolink" href="https://y.com/z"' + ext + '>https://y.com/z</a>) or <a class="md-autolink" href="https://w.org/Pi_(x)"' + ext + '>https://w.org/Pi_(x)</a>');
  assert.strictEqual(ri('<https://a.b> <me@x.org>'), '<a class="md-autolink" href="https://a.b"' + ext + '>https://a.b</a> <a class="md-autolink" href="mailto:me@x.org">me@x.org</a>');
  assert.strictEqual(ri('xhttps://no.pe and https:// alone'), 'xhttps://no.pe and https:// alone');
  assert.strictEqual(ri('**https://b.com**'), '<strong><a class="md-autolink" href="https://b.com"' + ext + '>https://b.com</a></strong>');
  assert.strictEqual(ri('[see https://x.com](https://y.com)'), '<a href="https://y.com"' + ext + '>see https://x.com</a>', 'no links in links');
});

test('wikilinks', () => {
  assert.strictEqual(ri('[[Note]]', { resolve }), '<a class="md-wikilink" data-doc="n1" data-target="Note">Note</a>');
  assert.strictEqual(ri('[[note|my alias]]', { resolve }), '<a class="md-wikilink" data-doc="n1" data-target="note">my alias</a>');
  assert.strictEqual(ri('[[Note#Part two]]', { resolve }), '<a class="md-wikilink" data-doc="n1" data-target="Note" data-heading="Part two">Note &gt; Part two</a>');
  assert.strictEqual(ri('[[Note#^b1]]', { resolve }), '<a class="md-wikilink" data-doc="n1" data-target="Note" data-block="b1">Note</a>');
  assert.strictEqual(ri('[[#Local heading]]', { resolve }), '<a class="md-wikilink" data-heading="Local heading">Local heading</a>');
  assert.strictEqual(ri('[[Nowhere]]', { resolve }), '<a class="md-wikilink missing" data-new="Nowhere" data-target="Nowhere">Nowhere</a>');
  assert.strictEqual(ri('[[Nowhere]]'), '<a class="md-wikilink" data-target="Nowhere">Nowhere</a>', 'without a resolver nothing is called missing');
  assert.strictEqual(ri('[[Note.md]]', { resolve }), '<a class="md-wikilink" data-doc="n1" data-target="Note.md">Note.md</a>');
  assert.strictEqual(ri('[[a]b]]'), '[[a]b]]');
  assert.strictEqual(ri('[[Note]]', { resolve: () => { throw new Error('x'); } }), '<a class="md-wikilink missing" data-new="Note" data-target="Note">Note</a>');
});

test('embeds: blocks through opts.embed, images, and a link otherwise', () => {
  const seen = [];
  const embed = (target, heading, depth, info) => { seen.push([target, heading, depth, info.block, info.width]); return '<p>embedded ' + R.escapeHtml(target) + '</p>'; };
  assert.strictEqual(r('Before\n![[Note#Plan]]\nafter', { embed, sourceLines: true }),
    '<p data-line="1">Before</p>\n<div class="md-embed" data-line="2" data-target="Note" data-heading="Plan"><p>embedded Note</p></div>\n<p data-line="3">after</p>');
  r('![[Note#^blk|300]]', { embed, depth: 1 });
  assert.deepStrictEqual(seen[1], ['Note', '^blk', 2, 'blk', 300]);
  assert.strictEqual(r('![[Note]]', { resolve, embed: () => null }), '<p><a class="md-wikilink md-embed-link" data-doc="n1" data-target="Note">Note</a></p>');
  assert.strictEqual(r('![[Note]]', { embed: () => { throw new Error('boom'); } }), '<p><a class="md-wikilink md-embed-link" data-target="Note">Note</a></p>');
  assert.strictEqual(r('![[/assets/a1/pic.png|240]]'), '<p><img class="md-img" src="/assets/a1/pic.png" alt="pic.png" loading="lazy" style="width:240px"></p>');
  assert.strictEqual(r('![[https://x.com/p.jpg|caption|100x50]]'), '<p><img class="md-img" src="https://x.com/p.jpg" alt="caption" loading="lazy" style="width:100px;height:50px"></p>');
  assert.strictEqual(r('text ![[Note]] inline'), '<p>text <a class="md-wikilink md-embed-link" data-target="Note">Note</a> inline</p>');
});

test('images', () => {
  assert.strictEqual(ri('![a cat|300](https://x/c.png "Cat")'), '<img class="md-img" src="https://x/c.png" alt="a cat" title="Cat" loading="lazy" style="width:300px">');
  assert.strictEqual(ri('![diagram | v2](/assets/ab/d.png)'), '<img class="md-img" src="/assets/ab/d.png" alt="diagram | v2" loading="lazy">');
  assert.strictEqual(ri('![x|200x100|center](https://x/y.png)'), '<img class="md-img" src="https://x/y.png" alt="x" loading="lazy" style="width:200px;height:100px" data-align="center">');
  assert.strictEqual(ri('![d](data:image/png;base64,iVBO=)'), '<img class="md-img" src="data:image/png;base64,iVBO=" alt="d" loading="lazy">');
  assert.strictEqual(ri('![x](javascript:alert(1))'), '![x](javascript:alert(1))');
});

test('tags', () => {
  const t = (x) => '<a class="md-tag" data-tag="' + x + '">#' + x + '</a>';
  assert.strictEqual(ri('#work and #area/sub-topic, (#in) #ünï'), t('work') + ' and ' + t('area/sub-topic') + ', (' + t('in') + ') ' + t('ünï'));
  assert.strictEqual(ri('#123 a#b &#tag C#'), '#123 a#b &amp;#tag C#');
  assert.strictEqual(ri('#2024-plan'), t('2024-plan'));
  assert.strictEqual(ri('https://x.com/#frag'), '<a class="md-autolink" href="https://x.com/#frag" target="_blank" rel="noopener noreferrer">https://x.com/#frag</a>');
});

test('footnotes: references, inline notes, numbering, back links', () => {
  const html = r('A[^b] and B[^a] and A again[^b] and ^[inline *one*].\n\n[^a]: Second.\n[^b]: First,\n  continued.\n[^c]: Never cited.');
  assert.strictEqual(html, '<p>A<sup class="md-fn" id="fnref-1"><a href="#fn-1">1</a></sup> and B<sup class="md-fn" id="fnref-2"><a href="#fn-2">2</a></sup>'
    + ' and A again<sup class="md-fn" id="fnref-1-2"><a href="#fn-1">1</a></sup> and <sup class="md-fn" id="fnref-3"><a href="#fn-3">3</a></sup>.</p>\n'
    + '<section class="md-footnotes"><ol>'
    + '<li id="fn-1">First,\ncontinued. <a href="#fnref-1" class="md-fn-back" aria-label="Back to text">\u21A9\uFE0E</a></li>'
    + '<li id="fn-2">Second. <a href="#fnref-2" class="md-fn-back" aria-label="Back to text">\u21A9\uFE0E</a></li>'
    + '<li id="fn-3">inline <em>one</em> <a href="#fnref-3" class="md-fn-back" aria-label="Back to text">\u21A9\uFE0E</a></li>'
    + '<li id="fn-4">Never cited.</li></ol></section>');
  assert.strictEqual(r('No such[^zz].'), '<p>No such[^zz].</p>');
  assert.match(r('x[^1]\n\n[^1]: y', { idPrefix: 'p-' }), /id="p-fnref-1"><a href="#p-fn-1">.*<li id="p-fn-1">y <a href="#p-fnref-1"/s);
  assert.strictEqual(ri('^[inline] [^1]'), '^[inline] [^1]', 'renderInline has no footnote section');
});

test('a footnote inside a link’s text is numbered, but is not a link inside the link', () => {
  const back = (n) => '<a href="#fnref-' + n + '" class="md-fn-back" aria-label="Back to text">\u21A9\uFE0E</a>';
  assert.strictEqual(check(r('[see ^[a note] here](https://x.com)')),
    '<p><a href="https://x.com" target="_blank" rel="noopener noreferrer">see <sup class="md-fn" id="fnref-1">1</sup> here</a></p>\n'
    + '<section class="md-footnotes"><ol><li id="fn-1">a note ' + back(1) + '</li></ol></section>');
  assert.strictEqual(check(r('[see [^1] here](https://x.com)\n\n[^1]: n')),
    '<p><a href="https://x.com" target="_blank" rel="noopener noreferrer">see <sup class="md-fn" id="fnref-1">1</sup> here</a></p>\n'
    + '<section class="md-footnotes"><ol><li id="fn-1">n ' + back(1) + '</li></ol></section>');
  // Nested in emphasis, in a reference link, and the same note cited outside the link too.
  check(r('[a **[^1]** and *^[x]*](https://x.com)\n\n[^1]: n'));
  check(r('[see [^1] here][r]\n\n[r]: https://y.com\n[^1]: n'));
  assert.match(check(r('[in [^1]](https://x.com) and out[^1]\n\n[^1]: n')),
    /id="fnref-1">1<\/sup> *<\/a> and out<sup class="md-fn" id="fnref-1-2"><a href="#fn-1">1<\/a><\/sup>/);
});

test('block ids are hidden, comments removed', () => {
  assert.strictEqual(r('A paragraph ^abc-1\n\n- item ^x\n\n^lonely'), '<p>A paragraph</p>\n<ul><li>item</li></ul>');
  assert.strictEqual(r('2^10 and x ^y z'), '<p>2^10 and x ^y z</p>');
  assert.strictEqual(r('a %%secret%% b\n\n%%\nblock\nsecret\n%%\n\n%% one line %%\nafter'), '<p>a  b</p>\n<p>after</p>');
  assert.strictEqual(r('%%\nhidden\n%% visible'), '<p>visible</p>');
  assert.strictEqual(r('%%\nnever closed\n\nstill hidden'), '');
  assert.strictEqual(r('a %%x%% b\n\n%% blk %%', { stripComments: false }), '<p>a <span class="md-comment">%%x%%</span> b</p>\n<div class="md-comment">blk</div>');
  assert.strictEqual(r('100%% sure'), '<p>100%% sure</p>');
});

// ------------------------------------------------------------------ blocks
test('lists: nesting, numbering, tight and loose, lazy lines', () => {
  assert.strictEqual(r('- a\n- b\n  - c\n    - d\n- e'), '<ul><li>a</li><li>b\n<ul><li>c\n<ul><li>d</li></ul></li></ul></li><li>e</li></ul>');
  assert.strictEqual(r('3. three\n4. four\n\n1) x'), '<ol start="3"><li>three</li><li>four</li></ol>\n<ol><li>x</li></ol>');
  assert.strictEqual(r('- a\n\n- b'), '<ul><li><p>a</p></li><li><p>b</p></li></ul>');
  assert.strictEqual(r('- a\n* b\n+ c'), '<ul><li>a</li></ul>\n<ul><li>b</li></ul>\n<ul><li>c</li></ul>');
  assert.strictEqual(r('- one\nlazy'), '<ul><li>one\nlazy</li></ul>');
  assert.strictEqual(r('Para\n- item'), '<p>Para</p>\n<ul><li>item</li></ul>');
  assert.strictEqual(r('Year\n2024. was good'), '<p>Year\n2024. was good</p>');
  assert.strictEqual(r('- a\n\n  more a\n- b'), '<ul><li><p>a</p>\n<p>more a</p></li><li><p>b</p></li></ul>');
  assert.strictEqual(r('-\n- x'), '<ul><li></li><li>x</li></ul>');
  assert.strictEqual(r('- - -'), '<hr>');
  assert.strictEqual(r('- ```js\n  let a;\n  ```'), '<ul><li><pre class="md-code" data-lang="js"><code class="language-js">let a;</code></pre></li></ul>');
  assert.strictEqual(r('- > quoted\n- # Head'), '<ul><li><blockquote><p>quoted</p></blockquote></li><li><h1>Head</h1></li></ul>');
  assert.strictEqual(r('1. a\n\t- tabbed'), '<ol><li>a\n<ul><li>tabbed</li></ul></li></ol>');
});

test('task lists: disabled or interactive checkboxes with source lines', () => {
  assert.strictEqual(r('- [ ] todo\n- [x] done\n- [/] half\n- [] not a task'),
    '<ul class="md-tasks"><li class="md-task" data-task=" "><input type="checkbox" class="md-check" disabled> todo</li>'
    + '<li class="md-task md-done" data-task="x"><input type="checkbox" class="md-check" checked disabled> done</li>'
    + '<li class="md-task" data-task="/"><input type="checkbox" class="md-check" disabled> half</li><li>[] not a task</li></ul>');
  const html = r('Intro\n\n> [!todo] List\n> - [ ] in a callout\n>   - [X] nested', { checkboxes: 'interactive' });
  assert.match(html, /<input type="checkbox" class="md-check" data-line="4"> in a callout/);
  assert.match(html, /<input type="checkbox" class="md-check" checked data-line="5"> nested/);
  assert.strictEqual(r('- [ ] a\n\n- [x] b'), '<ul class="md-tasks"><li class="md-task" data-task=" "><p><input type="checkbox" class="md-check" disabled> a</p></li>'
    + '<li class="md-task md-done" data-task="x"><p><input type="checkbox" class="md-check" checked disabled> b</p></li></ul>');
  assert.strictEqual(r('- [ ]'), '<ul class="md-tasks"><li class="md-task" data-task=" "><input type="checkbox" class="md-check" disabled></li></ul>');
  assert.strictEqual(r('1. [x] numbered'), '<ol class="md-tasks"><li class="md-task md-done" data-task="x"><input type="checkbox" class="md-check" checked disabled> numbered</li></ol>');
});

test('blockquotes and callouts', () => {
  assert.strictEqual(r('> a\n> b\n>\n> c\n\n> d'), '<blockquote><p>a\nb</p>\n<p>c</p></blockquote>\n<blockquote><p>d</p></blockquote>');
  assert.strictEqual(r('> a\n>> b'), '<blockquote><p>a</p>\n<blockquote><p>b</p></blockquote></blockquote>');
  assert.strictEqual(r('> [!warning] Mind **this**\n> body'), '<div class="md-callout" data-callout="warning"><div class="md-callout-title">Mind <strong>this</strong></div><div class="md-callout-body"><p>body</p></div></div>');
  assert.strictEqual(r('> [!TLDR]'), '<div class="md-callout" data-callout="abstract"><div class="md-callout-title">Tldr</div></div>');
  assert.strictEqual(r('> [!faq]- Closed\n> answer'), '<details class="md-callout" data-callout="question" data-fold="-"><summary class="md-callout-title">Closed</summary><div class="md-callout-body"><p>answer</p></div></details>');
  assert.strictEqual(r('> [!tip]+ Open\n> x'), '<details class="md-callout" data-callout="tip" data-fold="+" open><summary class="md-callout-title">Open</summary><div class="md-callout-body"><p>x</p></div></details>');
  assert.strictEqual(r('> [!my-Custom] T'), '<div class="md-callout" data-callout="my-custom"><div class="md-callout-title">T</div></div>');
  const nested = r('> [!note] Outer\n> > [!bug] Inner\n> > text\n> - list');
  assert.match(nested, /^<div class="md-callout" data-callout="note"><div class="md-callout-title">Outer<\/div><div class="md-callout-body"><div class="md-callout" data-callout="bug">/);
  assert.match(nested, /<ul><li>list<\/li><\/ul><\/div><\/div>$/);
  const types = { summary: 'abstract', hint: 'tip', important: 'tip', check: 'success', done: 'success', help: 'question', caution: 'warning', attention: 'warning', fail: 'failure', missing: 'failure', error: 'danger', cite: 'quote', info: 'info', example: 'example' };
  for (const [t, fam] of Object.entries(types)) assert.match(r('> [!' + t + ']'), new RegExp('data-callout="' + fam + '"'), t);
});

test('tables: alignment, pipes in code and links, ragged rows', () => {
  assert.strictEqual(r('| Name | Qty | Note |\n|:---|:-:|--:|\n| **a** | 1 | `x|y` |\n| [[Note|n]] \\| b |\n\nafter', { resolve }),
    '<div class="md-table"><table><thead><tr><th style="text-align:left">Name</th><th style="text-align:center">Qty</th><th style="text-align:right">Note</th></tr></thead>'
    + '<tbody><tr><td style="text-align:left"><strong>a</strong></td><td style="text-align:center">1</td><td style="text-align:right"><code>x|y</code></td></tr>'
    + '<tr><td style="text-align:left"><a class="md-wikilink" data-doc="n1" data-target="Note">n</a> | b</td><td style="text-align:center"></td><td style="text-align:right"></td></tr></tbody></table></div>\n<p>after</p>');
  assert.strictEqual(r('a | b\n--- | ---'), '<div class="md-table"><table><thead><tr><th>a</th><th>b</th></tr></thead></table></div>');
  assert.strictEqual(r('| a | b |\n|---|\n| c |'), '<p>| a | b |\n|---|\n| c |</p>', 'header and separator must agree');
  assert.strictEqual(r('text\n| a |\n|---|\n| b |\nno pipe'), '<p>text</p>\n<div class="md-table"><table><thead><tr><th>a</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table></div>\n<p>no pipe</p>');
  assert.strictEqual(r('| `a\\|b` |\n|---|'), '<div class="md-table"><table><thead><tr><th><code>a|b</code></th></tr></thead></table></div>');
});

test('fenced code: languages, highlight hook, fences inside fences', () => {
  assert.strictEqual(r('```js\nif (a < b) {}\n```'), '<pre class="md-code" data-lang="js"><code class="language-js">if (a &lt; b) {}</code></pre>');
  assert.strictEqual(r('~~~\n```\nnot closed by backticks\n~~~'), '<pre class="md-code"><code>```\nnot closed by backticks</code></pre>');
  assert.strictEqual(r('````md\n```js\nx\n```\n````'), '<pre class="md-code" data-lang="md"><code class="language-md">```js\nx\n```</code></pre>');
  assert.strictEqual(r('```\nunclosed\n# still code'), '<pre class="md-code"><code>unclosed\n# still code</code></pre>');
  assert.strictEqual(r('  ```\n  indented\n    more\n  ```'), '<pre class="md-code"><code>indented\n  more</code></pre>');
  assert.strictEqual(r('```c++ {1,3}\nint x;\n```'), '<pre class="md-code" data-lang="c++"><code class="language-c++">int x;</code></pre>');
  assert.strictEqual(r('```py\n\n\n```'), '<pre class="md-code" data-lang="py"><code class="language-py">\n</code></pre>');
  const calls = [];
  const highlight = (code, lang) => { calls.push([code, lang]); return '<span class="tok">' + R.escapeHtml(code) + '</span>'; };
  assert.strictEqual(r('```go\nfmt.Println("<hi>")\n```', { highlight }), '<pre class="md-code" data-lang="go"><code class="language-go"><span class="tok">fmt.Println(&quot;&lt;hi&gt;&quot;)</span></code></pre>');
  assert.deepStrictEqual(calls, [['fmt.Println("<hi>")', 'go']]);
  assert.strictEqual(r('```go\nx\n```', { highlight: () => Promise.resolve('<b>') }), '<pre class="md-code" data-lang="go"><code class="language-go">x</code></pre>', 'a non-string is ignored');
  assert.strictEqual(r('```go\nx\n```', { highlight: () => { throw new Error('no'); } }), '<pre class="md-code" data-lang="go"><code class="language-go">x</code></pre>');
  assert.strictEqual(r('``` inline ``` text'), '<p><code>inline</code> text</p>');
});

test('mermaid fences are left for the caller', () => {
  assert.strictEqual(r('```mermaid\ngraph TD; A-->B["<b>x</b>"]\n```', { sourceLines: true }),
    '<div class="md-mermaid" data-line="1" data-code="graph TD; A--&gt;B[&quot;&lt;b&gt;x&lt;/b&gt;&quot;]"></div>');
});

test('math: inline, blocks, the hook and its fallback', () => {
  assert.strictEqual(ri('$x^2$ and $a+b$'), '<code class="md-math">x^2</code> and <code class="md-math">a+b</code>');
  assert.strictEqual(ri('costs $5 and $10, or $ 5 $'), 'costs $5 and $10, or $ 5 $');
  assert.strictEqual(ri('\\$x$ and $x\\$'), '$x$ and $x$');
  assert.strictEqual(ri('$x$5'), '$x$5');
  assert.strictEqual(ri('`$x$` $<b>$'), '<code>$x$</code> <code class="md-math">&lt;b&gt;</code>');
  assert.strictEqual(r('$$\n\\frac{a}{b}\n$$'), '<div class="md-math-block"><code class="md-math">\\frac{a}{b}</code></div>');
  assert.strictEqual(r('$$ E=mc^2 $$'), '<div class="md-math-block"><code class="md-math">E=mc^2</code></div>');
  assert.strictEqual(r('$$a\nb$$'), '<div class="md-math-block"><code class="md-math">a\nb</code></div>');
  assert.strictEqual(r('```math\nx\n```'), '<div class="md-math-block"><code class="md-math">x</code></div>');
  assert.strictEqual(r('$$\nnever closed'), '<p>$$\nnever closed</p>');
  assert.strictEqual(r('inline display $$x$$ here'), '<p>inline display <code class="md-math">x</code> here</p>');
  const seen = [];
  const math = (tex, display) => { seen.push([tex, display]); return '<span class="m">' + R.escapeHtml(tex) + '</span>'; };
  assert.strictEqual(r('$a$\n\n$$\nb\n$$', { math }), '<p><span class="m">a</span></p>\n<div class="md-math-block"><span class="m">b</span></div>');
  assert.deepStrictEqual(seen, [['a', false], ['b', true]]);
  assert.strictEqual(ri('$a$', { math: () => null }), '<code class="md-math">a</code>');
  assert.strictEqual(ri('$a$', { math: () => { throw new Error('x'); } }), '<code class="md-math">a</code>');
});

test('math: a $$ not closed before a blank line is text, and later $$ blocks still work', () => {
  assert.strictEqual(r('$$\nx\n\ny\n$$'), '<p>$$\nx</p>\n<p>y\n$$</p>');
  assert.strictEqual(r('$$\nx\n  \n$$'), '<p>$$\nx</p>\n<p>$$</p>', 'a line of spaces is blank too');
  assert.strictEqual(r('$$\nx\n\n$$\ny\n$$'), '<p>$$\nx</p>\n<div class="md-math-block"><code class="md-math">y</code></div>');
  assert.strictEqual(r('a\n$$\nb\n\nc$$'), '<p>a\n$$\nb</p>\n<p>c$$</p>', 'it does not end the paragraph above it');
  assert.strictEqual(r('> $$\n> x\n>\n> y $$'), '<blockquote><p>$$\nx</p>\n<p>y $$</p></blockquote>');
  assert.strictEqual(r('$$\nx\ny $$\n\nz'), '<div class="md-math-block"><code class="md-math">x\ny</code></div>\n<p>z</p>');
});

test('KaTeX through katexMath: renders, and cannot make links', () => {
  assert.strictEqual(R.katexMath('x'), null, 'null until KaTeX is loaded');
  globalThis.katex = katex;
  try {
    const html = r('$x^2$ and\n\n$$\\int_0^1 f$$', { math: R.katexMath });
    assert.match(html, /<span class="katex">/);
    assert.match(html, /<span class="katex-display">/);
    const evil = R.katexMath('\\href{javascript:alert(1)}{x} \\url{javascript:y} \\htmlClass{a}{b}', false);
    assert.ok(!/javascript:/i.test(evil.replace(/<annotation[\s\S]*?<\/annotation>/g, '')), evil);
    assert.ok(!/<a /.test(evil));
    assert.match(R.katexMath('\\frac{', false), /katex/, 'a TeX error renders, it does not throw');
  } finally { delete globalThis.katex; }
});

test('hasMath', () => {
  for (const yes of ['$x$', 'a $$b$$', '$$\nx\n$$', '```math\nx\n```', 'and $\\alpha$.']) assert.ok(R.hasMath(yes), yes);
  for (const no of ['$5 and $10', 'no math', 'price: $ 5 $', '\\$x$', '']) assert.ok(!R.hasMath(no), no);
});

test('loadKatex needs a page', async () => {
  await assert.rejects(R.loadKatex(), /page/);
});

test('rules and front matter', () => {
  assert.strictEqual(r('a\n\n---\n***\n_ _ _\n\nb'), '<p>a</p>\n<hr>\n<hr>\n<hr>\n<p>b</p>');
  assert.strictEqual(r('Text\n---'), '<p>Text</p>\n<hr>', 'no setext headings');
  const fm = r('---\ntitle: "Plan: v2"\ntags: [work, "#deep"]\naliases:\n  - P2\n  - Plan two\nlink: "[[Note]]"\nempty:\nbody: |\n  line one\n  line two\n# comment\n---\n# Body', { resolve, sourceLines: true });
  assert.strictEqual(fm, '<table class="md-props" data-line="1"><tbody>'
    + '<tr><th>title</th><td>Plan: v2</td></tr>'
    + '<tr><th>tags</th><td><a class="md-tag" data-tag="work">#work</a> <a class="md-tag" data-tag="deep">#deep</a></td></tr>'
    + '<tr><th>aliases</th><td>P2, Plan two</td></tr>'
    + '<tr><th>link</th><td><a class="md-wikilink" data-doc="n1" data-target="Note">Note</a></td></tr>'
    + '<tr><th>empty</th><td></td></tr>'
    + '<tr><th>body</th><td>line one line two</td></tr></tbody></table>\n<h1 data-line="14">Body</h1>');
  assert.strictEqual(r('---\nJust a paragraph between rules.\n---'), '<hr>\n<p>Just a paragraph between rules.</p>\n<hr>', 'not YAML, not front matter');
  assert.strictEqual(r('---\n---\ntext'), '<p>text</p>');
  assert.strictEqual(r('---\ntitle: x'), '<hr>\n<p>title: x</p>', 'unclosed is not front matter');
});

test('source lines on every top-level block', () => {
  const html = r('# H\n\npara\nmore\n\n- a\n- b\n\n> q\n\n```\nc\n```\n\n| a |\n|---|\n\n---\n\n$$\nx\n$$', { sourceLines: true });
  for (const [tag, n] of [['h1', 1], ['p', 3], ['ul', 6], ['blockquote', 9], ['pre class="md-code"', 11], ['div class="md-table"', 15], ['hr', 18], ['div class="md-math-block"', 20]]) {
    assert.ok(html.includes('<' + tag + ' data-line="' + n + '"') || html.includes('<' + tag + ' data-line="' + n + '">'), tag + ' ' + n + '\n' + html);
  }
  assert.ok(!/<li data-line/.test(html) && !/<p data-line="9"/.test(html), 'only the top level');
});

// ------------------------------------------------------------------- marks
test('marks: highlights and strikes from the pad, by offset', () => {
  const H = (s, e) => ({ start: s, end: e, kind: 'hl' }), S = (s, e) => ({ start: s, end: e, kind: 'strike' });
  assert.strictEqual(r('Hello world', { marks: [H(0, 5)] }), '<p><mark class="md-hl">Hello</mark> world</p>');
  assert.strictEqual(r('Hello world', { marks: [S(6, 11)] }), '<p>Hello <del class="md-strike">world</del></p>');
  // across bold: split around the tag, never crossing it
  assert.strictEqual(r('a **bold** b', { marks: [H(0, 7)] }), '<p><mark class="md-hl">a </mark><strong><mark class="md-hl">bol</mark>d</strong> b</p>');
  // across paragraphs and a heading: each block gets its own piece
  const src = '# Title\n\nFirst para\n\nSecond';
  assert.strictEqual(r(src, { marks: [H(2, src.indexOf('para'))] }), '<h1><mark class="md-hl">Title</mark></h1>\n<p><mark class="md-hl">First </mark>para</p>\n<p>Second</p>');
  // a mark over the hidden ** moves outside the run, it does not split it
  assert.strictEqual(r('x **b** y', { marks: [H(3, 9)] }), '<p>x <strong><mark class="md-hl">b</mark></strong><mark class="md-hl"> y</mark></p>');
  // overlapping highlight and strike
  assert.strictEqual(r('abcdef', { marks: [H(0, 4), S(2, 6)] }),
    '<p><mark class="md-hl">ab</mark><mark class="md-hl"><del class="md-strike">cd</del></mark><del class="md-strike">ef</del></p>');
  // in a link's words, in a list, a table cell, a quote and code
  assert.strictEqual(r('[link text](https://x)', { marks: [H(1, 5)] }), '<p><a href="https://x" target="_blank" rel="noopener noreferrer"><mark class="md-hl">link</mark> text</a></p>');
  assert.strictEqual(r('- one\n- two', { marks: [H(2, 11)] }), '<ul><li><mark class="md-hl">one</mark></li><li><mark class="md-hl">two</mark></li></ul>');
  assert.strictEqual(r('| a | bc |\n|---|---|', { marks: [H(6, 8)] }), '<div class="md-table"><table><thead><tr><th>a</th><th><mark class="md-hl">bc</mark></th></tr></thead></table></div>');
  assert.strictEqual(r('> quoted', { marks: [H(2, 8)] }), '<blockquote><p><mark class="md-hl">quoted</mark></p></blockquote>');
  const hl = { highlight: () => '<i>coloured</i>' };
  assert.strictEqual(r('```js\nlet x;\n```', Object.assign({ marks: [H(10, 11)] }, hl)), '<pre class="md-code" data-lang="js"><code class="language-js">let <mark class="md-hl">x</mark>;</code></pre>', 'marked code is shown plain, with the mark');
  assert.strictEqual(r('```js\nlet x;\n```\nafter', Object.assign({ marks: [H(17, 22)] }, hl)), '<pre class="md-code" data-lang="js"><code class="language-js"><i>coloured</i></code></pre>\n<p><mark class="md-hl">after</mark></p>');
  // a mark that only covers a link's url shows nothing, and breaks nothing
  assert.strictEqual(r('[a](https://x.com)', { marks: [H(5, 10)] }), '<p><a href="https://x.com" target="_blank" rel="noopener noreferrer">a</a></p>');
  // offsets count \r\n as two characters, like the editor's own text
  assert.strictEqual(r('ab\r\ncd', { marks: [H(4, 6)] }), '<p>ab\n<mark class="md-hl">cd</mark></p>');
  // nonsense marks are ignored
  assert.strictEqual(r('abc', { marks: [null, H(2, 1), H(-5, 1), { start: 'x', end: 2 }, H(1, 99)] }), '<p><mark class="md-hl">a</mark><mark class="md-hl">bc</mark></p>');
  // a mark inside math or a wikilink target keeps the HTML whole
  check(r('a $x+y$ b [[Note#Head|alias]] c #tag d', { resolve, marks: [H(3, 5), H(13, 20), H(34, 36)], math: (t) => '<span class="m">' + R.escapeHtml(t) + '</span>' }));
});

test('marks on renderInline count from the text', () => {
  assert.strictEqual(ri('a *b* c', { marks: [{ start: 2, end: 5, kind: 'hl' }] }), 'a <em><mark class="md-hl">b</mark></em> c');
});

// -------------------------------------------------------------------- XSS
test('XSS: nothing in a note becomes script, a handler or a dangerous url', () => {
  const nasty = [
    '[x](javascript:alert(1))', '[x](JAVASCRIPT:alert(1))', '[x]( javascript:alert(1))', '[x](<javascript:alert(1)>)',
    '[x](java\tscript:alert(1))', '[x](jav&#97;script:alert(1))', '[x](javascript&#58;alert(1))', '[x](&#106;avascript:alert(1))',
    '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)', '[x](vbscript:msgbox(1))', '[x](file:///etc/passwd)',
    '<javascript:alert(1)>', '<data:text/html,x>', '![x](javascript:alert(1))', '![x](data:image/svg+xml;base64,PHN2Zz4=)',
    '![x](data:text/html;base64,PHNjcmlwdD4=)', '[x][r]\n\n[r]: javascript:alert(1)', '[r]\n\n[r]: data:text/html,x',
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<svg onload=alert(1)>', '<iframe src="https://x">',
    '<a href="javascript:alert(1)">x</a>', '<style>body{}</style>', '<u onclick="alert(1)">x</u>', '<!-- --><script>x</script>',
    '<<script>script>alert(1)<</script>/script>', '<u><script>x</script></u>', '<kbd><img src=x onerror=y></kbd>',
    '[x](https://a.com" onmouseover="alert(1))', '[x](https://a.com "t\\" onmouseover=\\"alert(1)")', '[x](https://a.com \'t" onclick="y\')',
    '![a" onerror="alert(1)](https://x/y.png)', '![a\' onerror=\'x](https://x/y.png "t\\" onload=\\"y")',
    '[[" onmouseover="alert(1)]]', '[[x|" onclick="y]]', '[[x#" onclick="y]]', '![[" onerror="x]]', '![[x.png" onerror="y.png]]',
    '#"onload=x', '#tag"><script>', '```"><script>alert(1)</script>\ncode\n```', '```js" onclick="x\ncode\n```',
    '> [!x" onclick="y] t', '> [!<script>]', '[^"><script>]\n\n[^"><script>]: x', '# head {#x" onclick="y}',
    '```mermaid\n</div><script>alert(1)</script>\n```', '---\n"<script>": "<img onerror=x>"\n---', '---\ntags: ["\\"><script>"]\n---',
    'https://x.com/"onmouseover="alert(1)', 'https://x.com/<script>', '$<img src=x onerror=y>$', '$$\n</div><script>\n$$',
    '&lt;script&gt;', '&#60;script&#62;', '\\<script>', '`<script>`', '%%<script>%%', '<!--<script>-->',
  ];
  const opts = [{}, { resolve, headingIds: true, sourceLines: true, checkboxes: 'interactive', stripComments: false }];
  for (const src of nasty) {
    for (const o of opts) {
      const html = check(r(src, o), src);
      assert.ok(!/<(script|iframe|svg|style|object|embed|form|base|meta|link)\b/i.test(html), src + ' → ' + html);
      const tags = (html.match(/<[^>]*>/g) || []).join(' ').replace(/="[^"]*"/g, '=""');
      assert.ok(!/\son[a-z]+\s*=/i.test(tags), 'handler attribute: ' + src + ' → ' + html);
      assert.ok(!/(href|src)="\s*(javascript|vbscript|data:text|file)/i.test(html), src + ' → ' + html);
    }
  }
  // the hostile text is still there for the reader, as text
  assert.strictEqual(r('<script>alert(1)</script>'), '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  assert.strictEqual(r('[x](javascript:alert(1))'), '<p>[x](javascript:alert(1))</p>');
  assert.strictEqual(r('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.strictEqual(r('[[" onmouseover="alert(1)]]', { resolve }), '<p><a class="md-wikilink missing" data-new="&quot; onmouseover=&quot;alert(1)" data-target="&quot; onmouseover=&quot;alert(1)">&quot; onmouseover=&quot;alert(1)</a></p>');
  assert.strictEqual(r('```"><script>\nx\n```'), '<pre class="md-code" data-lang="&quot;&gt;&lt;script&gt;"><code>x</code></pre>');
  assert.strictEqual(r('> [!x" onclick="y] t'), '<blockquote><p>[!x&quot; onclick=&quot;y] t</p></blockquote>', 'a type with a space is no callout');
  assert.strictEqual(r('> [!x"onclick="y] t'), '<div class="md-callout" data-callout="xonclicky"><div class="md-callout-title">t</div></div>');
});

test('XSS: ids, titles and data attributes stay quoted', () => {
  const html = r('# "><img src=x onerror=y>\n\n[a](https://x.com "\\"><b>")', { headingIds: true });
  check(html);
  assert.match(html, /<h1 id="section">&quot;&gt;&lt;img src=x onerror=y&gt;<\/h1>/, 'the tag is shown as text; its id is md-core\'s');
  assert.match(html, /title="&quot;&gt;&lt;b&gt;"/);
});

// ------------------------------------------------------------- random notes
// A small seeded generator, so a failure here can be replayed exactly.
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const BITS = ['*', '**', '***', '_', '__', '~~', '~', '==', '`', '``', '[', ']', '(', ')', '[[', ']]', '![', '![[', '<', '>', '<u>', '</u>',
  '<sup>', '</sup>', '<kbd>', '<br>', '&amp;', '&#60;', '&', '#', '# ', '## ', '- ', '* ', '1. ', '2) ', '> ', '>> ', '> [!tip] ', '> [!faq]- ',
  '| ', ' | ', '|---|---|', '|:-:|', '---', '```', '```js', '```mermaid', '~~~', '$', '$$', '%%', '^[', '[^1]', '[^1]: ', '[^x]', '\n', '\n\n',
  '  ', '   ', '\t', 'a', 'word ', 'Note', 'https://x.com/a_(b)', 'javascript:alert(1)', '"', "'", '\\', '- [ ] ', '- [x] ', ' ^id',
  '<!--', '-->', ':', 'é', '😀', '\r\n', ' ', '{#x}', '|', '[x]: https://y.com', '<me@x.org>', '<https://z.com>', '](https://q.com)',
  '](javascript:x)', '(data:image/png;base64,AAAA)', '#tag', '=', '\\|', '\\*', '<!-- x -->', '![[Note]]', '[[Note|a]]', '$x$', '---\nk: v\n---\n'];
test('random notes always give well-formed, whitelisted HTML', () => {
  const rand = rng(20261219);
  const embed = (t, h, depth) => (depth > 2 ? null : '<p>embedded</p>');
  for (let n = 0; n < 2500; n++) {
    let src = '';
    const len = 1 + Math.floor(rand() * 50);
    for (let k = 0; k < len; k++) src += BITS[Math.floor(rand() * BITS.length)];
    const marks = [];
    for (let k = Math.floor(rand() * 4); k > 0; k--) {
      const a = Math.floor(rand() * (src.length + 1)), b = Math.floor(rand() * (src.length + 1));
      marks.push({ start: Math.min(a, b), end: Math.max(a, b), kind: rand() < 0.5 ? 'hl' : 'strike' });
    }
    const opts = n % 2
      ? { marks, resolve, embed, headingIds: true, sourceLines: true, checkboxes: 'interactive', idPrefix: 'p-' }
      : { marks, stripComments: false, breaks: true };
    let html;
    try { html = r(src, opts); } catch (e) { assert.fail('threw on ' + JSON.stringify(src) + ': ' + e.stack); }
    check(html, JSON.stringify(src));
    check(ri(src, { marks }), 'inline ' + JSON.stringify(src));
  }
});

// -------------------------------------------------------------------- speed
const ms = (fn) => { const t = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - t) / 1e6; };
test('a 200 KB note renders quickly', () => {
  const part = '# Heading {n}\n\nSome **bold** and *italic* text with a [link](https://example.com/{n}) and [[Note {n}]] and #tag{n}, `code`, $x_{n}$.\n'
    + 'A second line with ==highlight== and ~~strike~~ and a footnote[^f{n}].\n\n- item one\n- item two\n  - nested [ ] two\n- [x] done\n\n'
    + '> [!tip] Callout {n}\n> body text\n\n| a | b |\n|---|:-:|\n| 1 | 2 |\n\n```js\nconst x = {n};\n```\n\n[^f{n}]: Footnote {n}.\n\n';
  let src = '', n = 0;
  while (src.length < 200 * 1024) src += part.replace(/\{n\}/g, String(n++));
  const marks = [];
  for (let k = 0; k < 300; k++) marks.push({ start: k * 600, end: k * 600 + 40, kind: k % 2 ? 'hl' : 'strike' });
  r(src.slice(0, 5000));
  const t = ms(() => r(src, { resolve, headingIds: true, sourceLines: true, marks, checkboxes: 'interactive' }));
  assert.ok(t < 1500, '200 KB took ' + t.toFixed(0) + ' ms');
  check(r(src, { resolve, marks }));
});

test('hostile notes do not blow up time or the stack', () => {
  const cases = {
    stars: '*a '.repeat(30000), closers: 'a* '.repeat(30000), unders: '_'.repeat(60000), mixed: '*_'.repeat(30000),
    brackets: '['.repeat(60000), closing: ']'.repeat(60000), links: '[a]('.repeat(20000), images: '!['.repeat(30000),
    dollars: '$a '.repeat(30000), ticks: '`a ``b '.repeat(15000), tags: '<u>'.repeat(30000), close: '</u>'.repeat(30000),
    comments: '<!--'.repeat(30000), percent: '%%x '.repeat(30000), wiki: '[[a'.repeat(30000), tildes: '~~a '.repeat(30000),
    quotes: '> '.repeat(5000) + 'deep', nestedLists: Array.from({ length: 400 }, (_, k) => ' '.repeat(k * 2) + '- x').join('\n'),
    nestedQuotes: Array.from({ length: 3000 }, () => '>').join('') + ' x', urls: 'https://a.com/'.repeat(10000) + ')'.repeat(20000),
    parens: '[a](' + '('.repeat(5000) + ')'.repeat(5000) + ')', lines: 'a\n'.repeat(100000), blanks: '\n'.repeat(200000),
    table: '| a |\n|---|\n' + '| b |\n'.repeat(20000), entity: '&#'.repeat(40000), carets: '^['.repeat(30000),
    longLine: 'word '.repeat(60000), fences: '```\n'.repeat(20000), headings: '# x\n'.repeat(30000),
    footrefs: '[^'.repeat(40000), titles: '[a](b "'.repeat(20000), angles: '[a](<'.repeat(20000),
    unclosedMath: '$$a\n'.repeat(20000), tableRow: '| a |\n|---|\n| ' + '[[a `'.repeat(20000) + ' |',
    blockIds: 'x ^a\n'.repeat(30000), hardBreaks: 'a  \n'.repeat(30000), refLabels: '['.repeat(3000) + ']'.repeat(3000) + '\n\n[a]: https://x',
  };
  for (const [name, src] of Object.entries(cases)) {
    let html;
    const t = ms(() => { html = r(src, { headingIds: true, marks: [{ start: 1, end: src.length - 1, kind: 'hl' }] }); });
    assert.ok(t < 2000, name + ' took ' + t.toFixed(0) + ' ms');
    check(html, name);
  }
});

test('module file is self-contained (no require besides md-core)', () => {
  const src = require('node:fs').readFileSync(path.join(__dirname, '../public/editor/md-render.js'), 'utf8');
  const reqs = src.match(/require\(['"][^'"]+['"]\)/g) || [];
  assert.deepStrictEqual(reqs, ["require('./md-core.js')"]);
});
