/*
 * live — Obsidian-style Live Preview inside the pad's Monaco editor.
 *
 * The note stays plain Markdown in the editor; this only changes how it
 * looks. Syntax is hidden (an inline class with font-size 0) except on the
 * lines you are on; headings get their size, lists their bullets and
 * checkboxes, quotes a bar, callouts a tinted box, code a soft block, and
 * pictures, embedded notes, diagrams and math appear under their lines as
 * Monaco view zones. Tables, $$ math and ```mermaid diagrams go further:
 * while the caret is elsewhere their source lines are hidden and only the
 * rendered block shows, in their place. It is all worked out again from
 * MdCore.scan on the next animation frame after a change, but only the
 * lines whose look changed are handed to Monaco again: touching a line's
 * decorations makes Monaco measure that line again, and doing that for
 * every line on every keystroke is what would make a long note feel slow.
 *
 * Also here, for Markdown notes in either mode: folding (with the gutter
 * tucked into the margin so the words do not move), headings for ⇧⌘O,
 * hovers on links, and ⌘-click to follow a link.
 */
(function () {
  'use strict';
  if (!window.Pad) return;

  window.Pad.ready((Pad) => {
    const monaco = Pad.monaco, editor = Pad.editor, Core = window.MdCore;
    if (!monaco || !editor || !Core) return;
    const model = () => editor.getModel();
    const R = () => window.MdRender || null;
    const esc = (s) => Pad.esc(s == null ? '' : s);
    const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const container = editor.getContainerDomNode();
    const NEVER = monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges;
    const CW = monaco.editor.ContentWidgetPositionPreference;
    const STOPS = monaco.editor.InjectedTextCursorStops;
    const MT = monaco.editor.MouseTargetType;

    // Line heights, as multipliers of the body's (Monaco's lineHeight
    // decoration): headings breathe, fence and --- lines are slim.
    const H_LH = [0, 1.7, 1.45, 1.3, 1.15, 1.05, 1];
    const SLIM = 0.8, CODE_LH = 0.88, SEP_LH = 0.7;

    // ------------------------------------------------------------ icons
    const svg = (d) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
    const ICON = {
      copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
      open: svg('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
      link: svg('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
      unlink: svg('<path d="m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="m5.17 11.75-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71"/><path d="M8 2v3M2 8h3M16 22v-3M22 16h-3"/>'),
      note: svg('<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M16 13H8M16 17H8M10 9H8"/>'),
      plus: svg('<path d="M12 5v14M5 12h14"/>'),
    };

    // Fence names people write that Monaco does not know by itself, so
    // ```bash or ```golang get their colours too.
    const ALIASES = {
      shell: ['Shell', 'sh', 'bash', 'zsh', 'console', 'shellscript', 'terminal'],
      csharp: ['C#', 'csharp', 'cs'], go: ['Go', 'golang'], dockerfile: ['Dockerfile', 'docker'],
      kotlin: ['Kotlin', 'kt', 'kts'], rust: ['Rust', 'rs'], python: ['Python', 'py', 'python3'],
      javascript: ['JavaScript', 'js', 'jsx', 'mjs', 'cjs', 'node'], typescript: ['TypeScript', 'ts', 'tsx'],
      cpp: ['C++', 'cpp', 'c++', 'cc', 'hpp', 'cxx'], json: ['JSON', 'json', 'jsonc', 'json5'],
      yaml: ['YAML', 'yaml', 'yml'], ruby: ['Ruby', 'rb'], markdown: ['Markdown', 'md'],
      html: ['HTML', 'htm', 'xhtml'],
    };
    const known = new Set(monaco.languages.getLanguages().map((l) => l.id));
    Object.keys(ALIASES).forEach((id) => {
      if (known.has(id)) try { monaco.languages.register({ id, aliases: ALIASES[id] }); } catch (e) { /* keep Monaco's own */ }
    });

    // ------------------------------------------------------------- state
    let on = false;                 // live decorations are showing
    let reading = false;            // the reading view is up (views says so)
    let groups = [];                // per line: { sig, ids, zones } — what Monaco has for it
    let orphans = [];               // decoration ids of lines that changed, to drop next pass
    const pool = new Map();         // zones of changed lines, waiting to be reused (same key)
    let doomed = [];                // zones to remove on the next pass
    const zones = new Set();        // zones attached to a line
    let cache = { ver: -1, text: '', info: null };
    let docsVer = 0, modeVer = 0;
    let raf = 0;
    let pendingFold = false;        // fold the '-' callouts once the note is open
    let pendingHeading = null;      // { id, heading, block, until } after following a link
    const stats = { full: 0, last: 0, lines: 0, changed: 0, scan: 0, build: 0, apply: 0, decos: 0 };

    // Blocks shown rendered in place of their source (tables, $$ math,
    // ```mermaid): their lines are hidden with Monaco's hidden areas under
    // live's own source, which Monaco 0.57 keeps apart from folding's and
    // merges with them, so neither undoes the other. Without that (an older
    // Monaco) they are simply never hidden.
    const HIDE_SRC = { id: 'live.renderInPlace' };
    let canHide = false;
    try {
      const hm = editor._getViewModel().hiddenAreasModel;
      canHide = typeof editor.setHiddenAreas === 'function' && !!hm && hm.hiddenAreas instanceof Map;
    } catch (e) { canHide = false; }
    let closed = [];                // blocks shown rendered now: { kind, start, end, parked }
    let blocks = { byEnd: new Map(), open: new Set() };   // this pass's, for buildLine
    let hiddenKey = '';             // what Monaco was last told to hide ('' = nothing, null = tell it again)
    let selfHide = false;
    let curMarks = null;            // the pad's highlights and comments, once per pass, for rendered tables
    let marksKey = '';              // …as they were last drawn into a table
    // While a mouse button is down (and a moment after, for a double-click)
    // the lines keep the look they had: revealing a line's syntax moves its
    // words, and Monaco would then select something other than was aimed at.
    let lastRev = null, mouseHold = false, holdTimer = 0;
    // What last moved the caret ('mouse', 'keyboard', 'api'…): a block that
    // opens because something else put the selection in it is scrolled to.
    let caretSource = '';
    // Diagrams whose code did not draw (by that code): never shown in
    // place of their source, which stays in sight with the error under it.
    const badMmd = new Set();
    // The shut blocks and their zones' heights as the pad was last told
    // ('blocks'), so it can lay its comment cards out again.
    let blocksKey = '';
    // A note just opened, its caret at 1:1 by default: a block there is
    // shown rendered all the same (see refresh).
    let fresh = false;
    // The last press on a rendered block, so the rest of a double-click
    // acts on what was pressed rather than on the source that opened under it.
    let zp = null;

    // ------------------------------------------------------- docs by title
    let titleMap = null;
    // A title with # | [ ] in it can't be written as such inside [[ ]]: the
    // editor writes those as spaces, so titles are also known by that form.
    const linkForm = (t) => String(t || '').replace(/[#|[\]]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    function resolveDoc(name) {
      const key = String(name || '').trim().toLowerCase();
      if (!key) return null;
      if (!titleMap) {
        titleMap = new Map();
        const docs = Pad.docs() || [];
        docs.forEach((d) => { const k = String(d.title || '').trim().toLowerCase(); if (k && !titleMap.has(k)) titleMap.set(k, d); });
        docs.forEach((d) => { const k = linkForm(d.title); if (k && !titleMap.has(k)) titleMap.set(k, d); });
      }
      return titleMap.get(key) || titleMap.get(linkForm(key)) || null;
    }
    const isImageName = (t) => /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(String(t || '').trim());
    // ![[file.png]]: a picture uploaded to this note (or a full /assets/… path).
    function embedImageUrl(target, docId) {
      const t = String(target || '').trim(), r = R();
      if (/^(\/assets\/|https?:)/i.test(t)) return r ? r.safeUrl(t, true) : '';
      const id = docId || (Pad.doc() && Pad.doc().id);
      if (!id || !/^[A-Za-z0-9_.-]+$/.test(t)) return '';
      return '/assets/' + id + '/' + t;
    }

    // ------------------------------------------------------------- scan
    function scanNow() {
      const m = model(), ver = m.getVersionId();
      if (cache.ver !== ver) {
        const t0 = performance.now();
        const text = m.getValue();
        cache = { ver, text, info: Core.scan(text) };
        stats.scan = performance.now() - t0;
      }
      return cache.info;
    }
    // inline() of a piece of a line, kept by its text: the same line is
    // asked for again by the chip, hovers and clicks.
    const spanCache = new Map();
    function spansOf(s) {
      let v = spanCache.get(s);
      if (!v) {
        v = Core.inline(s);
        if (spanCache.size > 5000) spanCache.clear();
        spanCache.set(s, v);
      }
      return v;
    }
    // Where a line's running text starts: after a heading's #s, a list
    // marker, a quote's >s… null for lines that hold no running text.
    function textStart(li) {
      switch (li.kind) {
        case 'para': return 0;
        case 'heading': return li.markEnd;
        case 'list': return li.list.contentStart;
        case 'footdef': return li.markEnd;
        case 'table': return li.row === 'sep' ? null : 0;
        case 'quote': return li.inCode ? null : (li.list ? li.list.contentStart : li.markEnd);
        default: return null;
      }
    }
    function lineSpans(li) {
      const from = textStart(li);
      if (from == null) return null;
      const end = li.kind === 'heading' ? li.textEnd : li.text.length;
      return { from, spans: spansOf(li.text.slice(from, end)) };
    }
    function shiftSpan(x, d) {
      return { type: x.type, from: x.from + d, to: x.to + d, open: [x.open[0] + d, x.open[1] + d],
        close: [x.close[0] + d, x.close[1] + d], inner: [x.inner[0] + d, x.inner[1] + d], data: x.data };
    }
    // The innermost span of one of `types` at column c (0-based) of line L.
    // 'caret': strictly inside; 'hover': the character at c; 'click': either edge.
    function spanAt(L, c, types, how) {
      const info = scanNow(), li = info.lines[L - 1];
      if (!li) return null;
      const ls = lineSpans(li);
      if (!ls) return null;
      let best = null;
      for (const x0 of ls.spans) {
        if (types.indexOf(x0.type) < 0) continue;
        const a = x0.from + ls.from, b = x0.to + ls.from;
        const hit = how === 'caret' ? a < c && c < b : how === 'hover' ? a <= c && c < b : a <= c && c <= b;
        if (hit && (!best || b - a <= best.to - best.from)) best = shiftSpan(x0, ls.from);
      }
      return best;
    }

    // ------------------------------------------- wrapping that knows the look
    // Monaco works out where a long line wraps by laying out its raw text in
    // the editor's font. Hidden syntax would still take room there (a line
    // with a long link url wraps early, leaving a row with nothing to see)
    // and a big heading would run off the page. So its line-break measurer
    // is handed a stand-in for each line it asks about: the same length (the
    // breaks are offsets into the line), hidden characters swapped for a
    // zero-width one, a list's or quote's marker swapped for whitespace (so
    // the wrapped rows hang under the text), and headings, code and tables
    // measured in their own font. Lines with extra room taken by padding or
    // bold wrap a little sooner. If any of this is missing from Monaco, it
    // simply wraps the plain way.
    const pendingMasks = new Map();   // line → mask, while a refresh hands Monaco new decorations
    const WRAP_OPT = { description: 'lp-wrap', showIfCollapsed: true, stickiness: NEVER, after: { content: '' } };
    const WIDER = { tag: 0.7, code: 0.7, kbd: 1.1, math: 0.6, strong: 0.1, strongem: 0.1 };
    const HEAD_SCALE = [1, 1.75, 1.45, 1.25, 1.1, 1, 0.95];
    const MONO = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace';
    function maskOf(L, text, out) {
      if (!out.hide.length && !out.pre && !out.prof && out.extra < 0.05) return null;
      const extra = Math.ceil(out.extra * 2) / 2;
      // A tab before the text is drawn k spaces a column (see metrics), so
      // such a line is measured with tabs k times as wide: the stand-in has
      // no more characters there than the line, and at the plain width its
      // tabs could not reach the indent drawn.
      const tab = out.pre && text.slice(0, out.pre.end).indexOf('\t') >= 0 && metrics.k > 1 ? (model().getOptions().tabSize || 4) * metrics.k : 0;
      return { text, hide: out.hide, pre: out.pre, prof: out.prof, extra, tab, key: out.prof + '|' + extra + '|' + tab, masked: null };
    }

    // Monaco indents a wrapped row by whole spaces of the body font: as
    // many as the leading whitespace of the (stand-in) line counts. So the
    // marker, the > and the indent before a line's text are drawn in whole
    // spaces too (live.css widens or narrows each of those characters to
    // --lp-u, k spaces, or to the checkbox's width), and the stand-in's
    // leading whitespace counts exactly as many: wrapped rows then start
    // exactly under the first row's words. k is the space count nearest a
    // monospaced character, so lists keep their look.
    const metrics = { sp: 0, k: 2, box: 6, ver: 0, key: '' };
    let probe = null;
    function measureMetrics() {
      let fi = null;
      try { fi = editor.getOption(monaco.editor.EditorOption.fontInfo); } catch (e) { return; }
      const fs = fi.fontSize, sp = fi.spaceWidth;
      if (!fs || !sp) return;
      if (!probe) {
        probe = document.createElement('div');
        probe.className = 'lp-probe';
        probe.setAttribute('aria-hidden', 'true');
        probe.innerHTML = '<span class="lp-ind">0000000000</span><span class="lp-num">0000000000</span>'
          + '<span class="lp-num">..........</span><span class="lp-num">))))))))))</span>';
        editor.getDomNode().appendChild(probe);
      }
      probe.style.fontFamily = fi.fontFamily;
      probe.style.fontSize = fs + 'px';
      const w = [...probe.children].map((s) => s.getBoundingClientRect().width / 10);
      if (!w[0]) return;                       // not on screen: keep what we have
      const k = Math.max(1, Math.min(2, Math.round(w[0] / sp)));
      const u = k * sp;
      // The checkbox: its "[" as wide as the box and a little room; the
      // space after it is one more step.
      const total = Math.max(k + 1, Math.ceil(1.4 * fs / sp));
      const box = total - k;
      const st = container.style, px = (v) => (Math.round(v * 1000) / 1000) + 'px';
      st.setProperty('--lp-sp', px(sp));
      st.setProperty('--lp-u', px(u));
      st.setProperty('--lp-wcbx', px(box * sp));
      st.setProperty('--lp-ls-num', px(u - w[1]));
      st.setProperty('--lp-ls-dot', px(u - w[2]));
      st.setProperty('--lp-ls-par', px(u - w[3]));
      const key = sp + '|' + k + '|' + box;
      if (key !== metrics.key) {
        Object.assign(metrics, { sp, k, box, key });
        metrics.ver++;
        if (on) schedule();
      }
    }
    // Visible columns of t[a, b), counting from column `from` (tabs jump).
    function vcols(t, a, b, from) {
      const tab = model().getOptions().tabSize || 4;
      let c = from || 0;
      for (let i = a; i < b; i++) c = t[i] === '\t' ? (Math.floor(c / tab) + 1) * tab : c + 1;
      return c - (from || 0);
    }
    // `end` characters that Monaco counts as `cols` columns of indent:
    // some tabs and spaces, then zero-width joiners (which end the indent).
    const indentCache = new Map();
    function indentChars(end, cols, tabSize) {
      const tab = tabSize || model().getOptions().tabSize || 4;
      const key = end + '|' + cols + '|' + tab;
      let s = indentCache.get(key);
      if (s != null) return s;
      let best = { d: Infinity, m: 0, t: 0 };
      for (let m = 1; m <= end && best.d; m++) {
        for (let t = 0; t <= m && best.d; t++) {
          let c = 0;
          for (let i = 0; i < t; i++) c = (Math.floor(c / tab) + 1) * tab;
          c += m - t;
          const d = Math.abs(c - cols);
          if (d < best.d) best = { d, m, t };
        }
      }
      s = cols > 0 ? '\t'.repeat(best.t) + ' '.repeat(best.m - best.t) + '\u2060'.repeat(end - best.m) : '\u2060'.repeat(end);
      if (indentCache.size > 500) indentCache.clear();
      indentCache.set(key, s);
      return s;
    }
    function maskFor(n, raw) {
      let m = pendingMasks.has(n) ? pendingMasks.get(n) : (groups[n - 1] && groups[n - 1].mask);
      if (m && m.text !== raw) m = null;
      if (!m) {
        // A line Monaco asks about before the next refresh (just edited):
        // still measure a heading in its own size, or it may run off the page.
        const h = on ? /^ {0,3}(#{1,6})[ \t]/.exec(raw) : null;
        return h ? { text: raw, hide: [], pre: null, prof: 'h' + h[1].length, extra: 0, key: 'h' + h[1].length + '|0', masked: raw } : null;
      }
      if (m.masked == null) {
        const a = raw.split('');
        for (const [x, y] of m.hide) for (let k = x; k < y && k < a.length; k++) a[k] = '\u2060';
        if (m.pre) { const ind = indentChars(m.pre.end, m.pre.cols, m.tab); for (let k = 0; k < m.pre.end && k < a.length; k++) a[k] = ind[k]; }
        m.masked = a.join('');
      }
      return m;
    }
    let wrapFactory = null;
    function patchWrapping() {
      let fac = null;
      try { fac = editor._getViewModel()._lines._domLineBreaksComputerFactory; } catch (e) { return; }
      if (!fac || fac === wrapFactory || typeof fac.createLineBreaksComputer !== 'function') return;
      wrapFactory = fac;
      const orig = fac.createLineBreaksComputer;
      fac.createLineBreaksComputer = function (src, fontInfo, tabSize, col) {
        const self = this, args = Array.prototype.slice.call(arguments);
        const plain = () => orig.apply(self, args);
        if (!on || !src || !fontInfo || col === -1 || !(col > 0)) return plain();
        const reqs = [];
        const fallback = () => { const c = plain(); reqs.forEach((q) => c.addRequest(q[0], q[1])); return c.finalize(); };
        return {
          addRequest: (line, prev) => { reqs.push([line, prev]); },
          finalize: () => {
            try { return measureMasked(self, orig, args, src, reqs); } catch (e) { console.error('[live] wrap', e); return fallback(); }
          },
        };
      };
    }
    function measureMasked(self, orig, args, src, reqs) {
      const fontInfo = args[1], col = args[3];
      const masked = { getLineContent: (n) => { const raw = src.getLineContent(n), m = maskFor(n, raw); return m ? m.masked : raw; },
        getLineInjectedText: (n) => src.getLineInjectedText(n) };
      const byKey = new Map();
      reqs.forEach((q, i) => {
        const m = maskFor(q[0], src.getLineContent(q[0]));
        const key = m ? m.key : '|0';
        if (!byKey.has(key)) byKey.set(key, { m, idx: [] });
        byKey.get(key).idx.push(i);
      });
      const res = new Array(reqs.length);
      for (const g of byKey.values()) {
        const a = args.slice();
        a[0] = masked;
        if (g.m) {
          const fi = Object.assign(Object.create(Object.getPrototypeOf(fontInfo)), fontInfo);
          const lv = /^h(\d)$/.exec(g.m.prof);
          if (lv) { fi.fontSize = fontInfo.fontSize * HEAD_SCALE[+lv[1]]; fi.fontWeight = '700'; } else if (g.m.prof === 'mono') { fi.fontFamily = MONO; fi.fontSize = fontInfo.fontSize * 0.86; }
          a[1] = fi;
          const w = fontInfo.typicalHalfwidthCharacterWidth || 8;
          a[3] = Math.max(8, col - g.m.extra * fontInfo.fontSize / w);
          if (g.m.tab) a[2] = g.m.tab;
        }
        const c = orig.apply(self, a);
        g.idx.forEach((i) => c.addRequest(reqs[i][0], reqs[i][1]));
        const out = c.finalize();
        g.idx.forEach((i, k) => { res[i] = out[k]; });
      }
      return res;
    }

    // --------------------------------------------------------- activation
    const want = () => !reading && Pad.isMarkdown() && model().getLanguageId() === 'markdown' && Pad.setting('live') === 'on';
    function schedule() { if (!raf) raf = requestAnimationFrame(refresh); }
    Pad.on('lang', () => { paintMode(); schedule(); });
    Pad.on('setting', (name) => { if (name === 'live') { schedule(); keepPlace(); } });
    Pad.on('mode', (r) => { reading = !!r; schedule(); });
    Pad.on('theme', () => { modeVer++; schedule(); });
    Pad.on('size', () => { paintVars(); schedule(); });
    Pad.on('list', () => { titleMap = null; docsVer++; if (on) { refreshEmbeds(); schedule(); } });
    Pad.on('open', (d, keep) => {
      chipDismissed = null;
      zp = null; lastMove = null;
      fresh = !keep && !!d;
      if (!keep) pendingFold = true;
      paintMode();
      schedule();
      // Opening by address can show the note twice in a row (the pad
      // follows the # change too), so the heading is found after each.
      const ph = pendingHeading;
      if (ph && d && d.id === ph.id && Date.now() < ph.until) setTimeout(() => revealHeading(ph.heading, ph.block, true), 0);
      else if (ph && (!d || d.id !== ph.id)) pendingHeading = null;
    });

    function setup() {
      on = true;
      groups = [];
      orphans = [];
      container.classList.add('lp-live');
    }
    function teardown() {
      on = false;
      const ids = orphans.slice();
      groups.forEach((g) => { if (g) ids.push(...g.ids); });
      groups = []; orphans = [];
      pendingMasks.clear();
      if (ids.length) model().deltaDecorations(ids, []);
      dropZones();
      codeWidgets.forEach((w) => editor.removeContentWidget(w.widget));
      codeWidgets.clear();
      hideChip();
      closed = [];
      blocks = { byEnd: new Map(), open: new Set() };
      applyHidden([]);
      lastRev = null;
      container.classList.remove('lp-live');
    }

    // ------------------------------------------------- following edits
    // Monaco moves decorations and view zones along with the text; this
    // keeps the per-line record in step, so a line that did not change is
    // known to be the same line wherever it moved to. Lines an edit
    // touched are dropped and built again on the next frame.
    editor.onDidChangeModelContent((e) => {
      if (!e.isFlush) fresh = false;
      if (!on) return;
      // Typing (or a change made by a click) shows the caret's line at once.
      mouseHold = false; clearTimeout(holdTimer); lastRev = null;
      if (e.isFlush) {
        // setValue: Monaco has already dropped every decoration, and the
        // lines it hid are shown again: they are hidden anew.
        groups.forEach((g) => { if (g) g.zones.forEach(poolZone); });
        groups = []; orphans = [];
        hiddenKey = null;
        closed = [];        // (nor is any block of the old text shown rendered)
        schedule();
        return;
      }
      const moved = [];
      const changes = e.changes.slice().sort((a, b) => b.range.startLineNumber - a.range.startLineNumber
        || b.range.startColumn - a.range.startColumn);
      for (const ch of changes) {
        const s = ch.range.startLineNumber, en = ch.range.endLineNumber;
        let added = 0;
        for (let k = ch.text.indexOf('\n'); k >= 0; k = ch.text.indexOf('\n', k + 1)) added++;
        const delta = added - (en - s);
        if (groups.length >= en) {
          const gone = groups.slice(s - 1, en);
          groups = groups.slice(0, s - 1).concat(new Array(added + 1).fill(null), groups.slice(en));
          gone.forEach((g) => { if (g) { orphans.push(...g.ids); g.zones.forEach(poolZone); } });
        } else {
          // Out of step (should not happen): let go of everything, build anew.
          groups.forEach((g) => { if (g) { orphans.push(...g.ids); g.zones.forEach(poolZone); } });
          groups = [];
        }
        if (delta) {
          zones.forEach((z) => {
            if (z.line <= en) return;
            z.line += delta;
            const after = Math.max(0, z.line + z.off);
            if (z.delegate.afterLineNumber !== after) { z.delegate.afterLineNumber = after; if (z.off) moved.push(z); }
          });
        }
      }
      // Monaco moves a zone along only when the edit is above the line it
      // follows. One placed before its own line (a callout's top edge, after
      // the line above the callout) stays behind on an Enter at the end of
      // that line above, so it is told where it belongs now.
      if (moved.length) {
        try { editor.changeViewZones((acc) => moved.forEach((z) => { if (z.id != null) acc.layoutZone(z.id); })); } catch (err) { console.error('[live] zones', err); }
      }
      schedule();
    });
    const FLUSH = monaco.editor.CursorChangeReason ? monaco.editor.CursorChangeReason.ContentFlush : 1;
    editor.onDidChangeCursorSelection((e) => {
      caretSource = e.source;
      // Moved after the note opened (not by its text being set): it counts.
      if (fresh && e.reason !== FLUSH) fresh = false;
      if (on && e.source === 'mouse' && e.selection.isEmpty() && !e.secondarySelections.length) snapClick(e.selection.getPosition());
      if (e.source === 'keyboard') endHold();
      if (on || chipShown) schedule();
    });
    // A press on the text holds the look until the button is up and the
    // double-click time has passed; a press on a zone or a widget does not.
    container.addEventListener('pointerdown', (e) => {
      const el = e.target;
      if (!on || e.button !== 0 || !el || !el.closest || !el.closest('.monaco-editor')) return;
      if (el.closest('.view-zones, .contentWidgets, .overlayWidgets')) return;
      mouseHold = true;
      clearTimeout(holdTimer);
    }, true);
    // The second press of a double-click on a rendered block lands on its
    // source, which the first press opened in its place, where other words
    // are now: it selects the word that was pressed (a third press, the
    // cell) instead of whatever is under the pointer now.
    function pressAgain(e) {
      if (!zp || e.button !== 0) return;
      const now = performance.now();
      const same = now - zp.t < 500 && Math.abs(e.clientX - zp.x) <= 6 && Math.abs(e.clientY - zp.y) <= 6
        && !e.shiftKey && !e.altKey && !META(e);
      if (!same) { if (e.type === 'pointerdown') zp = null; return; }
      stop(e);
      e.stopImmediatePropagation();
      if (e.type !== 'pointerdown') return;     // the mousedown of the same press
      zp.t = now;
      zp.n++;
      if (zp.kind !== 'table' || !on) return;
      const m = model(), p = zp.pos, L = p.lineNumber;
      if (L > m.getLineCount()) return;
      let range = null;
      if (zp.n === 2) {
        const w = m.getWordAtPosition(p);
        if (w) range = new monaco.Range(L, w.startColumn, L, w.endColumn);
      } else {
        const c = Core.tableCellAt(m.getLineContent(L), p.column - 1);
        if (c && c.to > c.from) range = new monaco.Range(L, c.from + 1, L, c.to + 1);
      }
      if (range) editor.setSelection(range);
    }
    container.addEventListener('pointerdown', pressAgain, true);
    container.addEventListener('mousedown', pressAgain, true);
    // A press in the page below a shut block that ends the note: Monaco
    // would put the caret on the last line it shows, above the block, and
    // what is typed would land there. A line is added after the block
    // instead (one undoable edit) and the caret goes on it; with ⇧, the
    // selection runs to the block's end.
    let below = null;
    function pressBelow(e) {
      if (e.type === 'mousedown' && below && below.x === e.clientX && below.y === e.clientY && performance.now() - below.t < 1000) {
        below = null; stop(e); e.stopImmediatePropagation(); return;
      }
      if (e.type !== 'pointerdown' || !on || e.button !== 0 || e.altKey || META(e) || !closed.length) return;
      const el = e.target;
      if (!el || !el.closest || !el.closest('.monaco-editor') || el.closest('.view-zones, .contentWidgets, .overlayWidgets, .margin, .scrollbar, .minimap')) return;
      const m = model(), N = m.getLineCount(), b = closed.find((x) => x.end === N);
      if (!b || b.parked) return;
      const z = zoneOf(b), top = z ? zoneTop(z) : null;
      if (top == null) return;
      const r = editor.getDomNode().getBoundingClientRect();
      if (e.clientX < r.left + editor.getLayoutInfo().contentLeft) return;
      if (e.clientY - r.top + editor.getScrollTop() < top + z.delegate.heightInPx) return;
      stop(e);
      e.stopImmediatePropagation();
      below = { x: e.clientX, y: e.clientY, t: performance.now() };
      zp = null;
      mouseHold = false; clearTimeout(holdTimer);       // (the press is ours: nothing to hold)
      const col = m.getLineMaxColumn(N);
      if (e.shiftKey) {
        const cur = editor.getSelection();
        enterAt(cur ? new monaco.Selection(cur.selectionStartLineNumber, cur.selectionStartColumn, N, col) : { lineNumber: N, column: col });
        return;
      }
      editor.pushUndoStop();
      editor.executeEdits('live', [{ range: new monaco.Range(N, col, N, col), text: m.getEOL() }], [new monaco.Selection(N + 1, 1, N + 1, 1)]);
      editor.pushUndoStop();
      editor.focus();
    }
    container.addEventListener('pointerdown', pressBelow, true);
    container.addEventListener('mousedown', pressBelow, true);
    addEventListener('pointerup', () => {
      if (!mouseHold) return;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(endHold, 350);
    }, true);
    addEventListener('blur', () => endHold());
    function endHold() {
      clearTimeout(holdTimer);
      if (!mouseHold) return;
      mouseHold = false;
      schedule();
    }
    function snapClick(p) {
      const g = groups[p.lineNumber - 1], c = p.column - 1;
      if (!g || !g.snap) return;
      for (const [a, b, end] of g.snap) {
        if (a < c && c < b) { const col = (end ? b : a) + 1; queueMicrotask(() => editor.setPosition({ lineNumber: p.lineNumber, column: col })); return; }
      }
    }
    editor.onDidChangeHiddenAreas(() => { if (on && !selfHide) schedule(); });
    editor.onDidLayoutChange(() => { paintVars(); if (on) layoutCodeWidgets(); });
    editor.onDidChangeConfiguration((e) => {
      if (e.hasChanged(monaco.editor.EditorOption.fontInfo)) { measureMetrics(); if (on) schedule(); }
    });

    // ------------------------------------------------------------ refresh
    function refresh() {
      raf = 0;
      if (!want()) { pendingFold = false; fresh = false; if (on) teardown(); hideChip(); tellBlocks(); return; }
      if (!on) setup();
      patchWrapping();
      if (!metrics.sp) measureMetrics();
      const t0 = performance.now();
      const info = scanNow();
      const N = info.lines.length;
      if (groups.length !== N) {
        groups.forEach((g) => { if (g) { orphans.push(...g.ids); g.zones.forEach(poolZone); } });
        groups = new Array(N).fill(null);
      }
      const rev = mouseHold && lastRev ? lastRev : revealed(N);
      lastRev = rev;
      const fi = foldState(info);
      // Blocks rendered in place: hidden first, so the lines built below
      // know which of them are out of sight.
      const was = closed;
      curMarks = null;
      blocks = renderBlocks(info, rev);
      closed = blocks.shut;
      applyHidden(closed);
      if (fresh) {
        // A note just opened has its caret at 1:1. In a block shown
        // rendered, it goes where Monaco draws it (the line after the
        // block), so what is typed lands there; ↑ goes into the block.
        // Never above it (a block that ends the note): that block opens.
        fresh = false;
        const p = editor.getPosition(), b = p && closed.find((x) => p.lineNumber >= x.start && p.lineNumber <= x.end);
        if (b && editor.getSelection().isEmpty()) {
          let q = null;
          try {
            const cc = editor._getViewModel().coordinatesConverter;
            q = cc.convertViewPositionToModelPosition(cc.convertModelPositionToViewPosition(p));
          } catch (e) { q = null; }
          if (q && q.lineNumber > b.end) editor.setPosition(q);
          else {
            closed = closed.filter((x) => x !== b);
            blocks.shut = closed;
            b.shut = false;
            for (let l = b.start; l <= b.end; l++) blocks.open.add(l);
            applyHidden(closed);
          }
        }
      }
      const hid = hiddenLines(closed);
      closed.forEach((b) => { b.parked = hid.fold.has(b.start); });
      const oldIds = orphans;
      orphans = [];
      const decos = [], built = [];
      for (let L = 1; L <= N; L++) {
        const li = info.lines[L - 1];
        const r = rev.has(L) || blocks.open.has(L), gone = hid.fold.has(L) || hid.ours.has(L);
        const sig = sigOf(L, li, info, r, fi) + (gone ? '\u0003' : '');
        const g = groups[L - 1];
        if (g && g.sig === sig) continue;
        if (g) for (const id of g.ids) oldIds.push(id);
        const out = { decos: [], zones: [], hide: [], snap: [], pre: null, prof: '', extra: 0, text: li.text };
        try { buildLine(L, li, info, r, fi, out); } catch (err) { console.error('[live]', err); out.decos = []; out.zones = []; out.hide = []; }
        // Out of sight (folded away, or a block shown rendered): Monaco would
        // paint a hidden line's decorations on the next line it shows, so it
        // gets none (its zones stay).
        if (gone) { out.decos = []; out.hide = []; out.pre = null; out.prof = ''; out.extra = 0; }
        const mask = maskOf(L, li.text, out);
        if (mask || (g && g.mask)) out.decos.push({ range: new monaco.Range(L, 1, L, 1), options: WRAP_OPT });
        pendingMasks.set(L, mask);
        built.push({ L, sig, n: out.decos.length, zones: out.zones, old: g ? g.zones : [], mask, snap: out.snap.length ? out.snap : null });
        for (const d of out.decos) decos.push(d);
      }
      const t1 = performance.now();
      const ids = oldIds.length || decos.length ? model().deltaDecorations(oldIds, decos) : [];
      const t2 = performance.now();
      let k = 0;
      for (const b of built) {
        groups[b.L - 1] = { sig: b.sig, ids: ids.slice(k, k + b.n), zones: [], mask: b.mask, snap: b.snap };
        k += b.n;
      }
      pendingMasks.clear();
      placeZones(built);
      parkZones(hid.fold);
      paintSelected();
      settleMermaid();
      tellBlocks();
      stats.last = performance.now() - t0;
      stats.build = t1 - t0; stats.apply = t2 - t1; stats.decos = decos.length;
      stats.lines = N; stats.changed = built.length;
      if (built.length === N) stats.full = stats.last;
      layoutCodeWidgets(info);
      if (pendingFold) { pendingFold = false; foldCallouts(info); }
      updateChip(info);
      // A block opened by something that put the selection's end in it
      // (Find, undo, a comment card): its lines were out of sight when that
      // scrolled, so the end is shown now. Not for the mouse or the keys,
      // which leave the view where the user has it (Monaco scrolls to an
      // arrow's caret itself; ⌘A is not a reason to scroll).
      const sel = editor.getSelection(), p = sel && sel.getPosition();
      if (p && caretSource !== 'mouse' && caretSource !== 'keyboard'
        && was.some((b) => !closed.some((c) => c.start === b.start) && p.lineNumber >= b.start && p.lineNumber <= b.end)) {
        editor.revealPositionInCenterIfOutsideViewport(p, monaco.editor.ScrollType.Immediate);
      }
    }

    // ------------------------------------------- blocks rendered in place
    // Tables, $$ math and closed ```mermaid fences. One is open (its source
    // shown, all of it) while a caret or an end of a selection is in it;
    // otherwise it is shut: its lines hidden and its rendering in their
    // place. Never the whole note, so there is always a line left for the
    // caret.
    function renderBlocks(info, rev) {
      const all = [];
      info.tables.forEach((t) => all.push({ kind: 'table', start: t.start, end: t.end }));
      info.mathBlocks.forEach((b) => all.push({ kind: 'math', start: b.start, end: b.end }));
      info.fences.forEach((f) => { if (f.closed && /^mermaid$/i.test(f.lang) && drawable(info, f)) all.push({ kind: 'mermaid', start: f.start, end: f.end }); });
      const N = info.lines.length, shut = [], open = new Set(), byEnd = new Map(), ends = rev.ends || rev;
      for (const b of all) {
        let touched = false;
        for (let l = b.start; l <= b.end && !touched; l++) touched = ends.has(l);
        if (touched) for (let l = b.start; l <= b.end; l++) open.add(l);
        else if (canHide && b.end - b.start + 1 < N) { b.shut = true; shut.push(b); }
        byEnd.set(b.end, b);
      }
      // Never every line (a note just opened that is only blocks): the
      // block with the caret stays open then.
      let gone = 0;
      for (const b of shut) gone += b.end - b.start + 1;
      if (shut.length && gone >= N) {
        const L = (editor.getPosition() || { lineNumber: 1 }).lineNumber;
        const b = shut.find((x) => L >= x.start && L <= x.end) || shut[0];
        shut.splice(shut.indexOf(b), 1);
        b.shut = false;
        for (let l = b.start; l <= b.end; l++) open.add(l);
      }
      shut.sort((a, b) => a.start - b.start);
      return { shut, open, byEnd };
    }
    // A diagram is shown in place of its source only while it can be
    // drawn: not once its code has failed to draw, nor while its body holds
    // a fence line (its own closing ``` gone, it runs on to a later block's
    // and takes the text between with it), which no diagram has.
    const FENCE_LINE = /^\s*(`{3,}|~{3,})/;
    function drawable(info, f) {
      for (let l = f.start + 1; l < f.end; l++) if (FENCE_LINE.test(info.lines[l - 1].text)) return false;
      return !badMmd.size || !badMmd.has(blockText(info, f.start + 1, f.end - 1));
    }
    // The zone a shut block is shown in.
    function zoneOf(b) {
      for (const z of zones) if (z.spec.inPlace && z.line === b.end && z.line + (z.back || 0) === b.start && z.id != null) return z;
      return null;
    }
    // Where a zone starts, in the editor's scroll coordinates (those of
    // getTopForLineNumber); null if Monaco does not say.
    function zoneTop(z) {
      try {
        const vl = editor._getViewModel().viewLayout, ws = vl.getWhitespaces(), i = ws.findIndex((w) => w.id === z.id);
        const ll = vl._linesLayout;
        return i >= 0 && ll && typeof ll.getVerticalOffsetForWhitespaceIndex === 'function' ? ll.getVerticalOffsetForWhitespaceIndex(i) : null;
      } catch (e) { return null; }
    }
    // A rendered table's rows, as offsets from the top of its zone: the
    // header's, then each body row's. Measured while it is on screen (Monaco
    // takes a zone out of the page while it is not).
    function measureRows(z) {
      if (z.kind !== 'table') return;
      const top = z.node.getBoundingClientRect().top, trs = z.inner.querySelectorAll('tr');
      if (!trs.length || !z.node.offsetHeight) return;
      z.rows = [...trs].map((tr) => Math.round(tr.getBoundingClientRect().top - top));
    }
    // Line L of table b → how far down its zone that row is drawn. The
    // |---| line goes with the header.
    function rowOffset(z, b, L) {
      measureRows(z);
      const n = b.end - b.start, row = L - b.start <= 1 ? 0 : L - b.start - 1;
      if (z.rows && z.rows.length === n) return z.rows[Math.min(row, n - 1)];
      return Math.round(6 + Math.max(0, z.h - 12) * row / Math.max(1, n));
    }
    // The y where line L, column c is drawn, in the editor's scroll
    // coordinates (those of getTopForLineNumber): in a shut block, its
    // zone's top, and a table's matching row below that.
    function topFor(L, c) {
      const b = on ? closed.find((x) => L >= x.start && L <= x.end && !x.parked) : null;
      const z = b && zoneOf(b), top = z ? zoneTop(z) : null;
      if (top == null) return editor.getTopForPosition(L, c || 1);
      return top + (b.kind === 'table' ? rowOffset(z, b, L) : 0);
    }
    // The pad is told when the shut blocks, or their zones' heights, change.
    function tellBlocks() {
      const key = closed.map((b) => { const z = zoneOf(b); return b.kind + b.start + '-' + b.end + (b.parked ? 'p' : '') + ':' + (z ? z.id + '/' + z.delegate.heightInPx : ''); }).join(',');
      if (key === blocksKey) return;
      blocksKey = key;
      Pad.emit('blocks');
    }
    // A shut block that a selection runs right across looks selected: it
    // is copied, cut or typed over with the rest.
    function paintSelected() {
      const sels = (editor.getSelections() || []).filter((s) => !s.isEmpty()), m = model();
      zones.forEach((z) => {
        if (!z.spec.inPlace) return;
        const a = z.line + (z.back || 0), b = z.line;
        const sel = !!sels.length && closed.some((x) => x.start === a && x.end === b) && b <= m.getLineCount()
          && sels.some((s) => (s.startLineNumber < a || (s.startLineNumber === a && s.startColumn === 1))
            && (s.endLineNumber > b || (s.endLineNumber === b && s.endColumn === m.getLineMaxColumn(b))));
        if (sel !== z.node.classList.contains('lp-zone-sel')) z.node.classList.toggle('lp-zone-sel', sel);
      });
    }
    // The source toggle (live on/off) keeps your place: the caret's line
    // (or the first one in view) stays where it was on the screen, once the
    // look has changed and again after the zones are measured.
    function keepPlace() {
      let at = null;
      try {
        const st = editor.getScrollTop(), h = editor.getLayoutInfo().height, p = editor.getPosition();
        const y = p ? topFor(p.lineNumber, p.column) - st : -1;
        if (p && y >= 0 && y < h) at = { L: p.lineNumber, c: p.column, dy: y };
        else {
          const vr = editor.getVisibleRanges();
          if (vr.length) at = { L: vr[0].startLineNumber, c: 1, dy: topFor(vr[0].startLineNumber, 1) - st };
        }
      } catch (e) { at = null; }
      if (!at) return;
      const put = () => { try { editor.setScrollTop(Math.max(0, topFor(at.L, at.c) - at.dy), monaco.editor.ScrollType.Immediate); } catch (e) { /* gone */ } };
      // (After the refresh schedule() asked for: frames run in order.)
      requestAnimationFrame(() => { put(); requestAnimationFrame(() => requestAnimationFrame(put)); });
    }
    function applyHidden(list) {
      if (!canHide) return;
      const key = list.map((b) => b.start + '-' + b.end).join(',');
      if (key === hiddenKey) return;
      const force = hiddenKey == null;
      hiddenKey = key;
      selfHide = true;
      try { editor.setHiddenAreas(list.map((b) => new monaco.Range(b.start, 1, b.end, 1)), HIDE_SRC, force); } catch (e) { console.error('[live] hide', e); } finally { selfHide = false; }
    }
    // Lines out of sight: folded away (fold), or shut blocks (ours).
    function hiddenLines(shut) {
      const fold = new Set(), ours = new Set();
      for (const b of shut) for (let l = b.start; l <= b.end; l++) ours.add(l);
      let live = [], kept = [];
      try {
        const vm = editor._getViewModel();
        live = vm.getHiddenAreas() || [];
        const hm = vm.hiddenAreasModel;
        if (hm && hm.hiddenAreas instanceof Map) hm.hiddenAreas.forEach((rs, src) => { if (src !== HIDE_SRC) kept.push(...rs); });
      } catch (e) { /* nothing hidden */ }
      // Folding's own ranges (they catch a block folded away whole), and
      // whatever else is hidden now that is not one of these blocks (its
      // ranges lag a moment behind an edit; the live ones do not).
      for (const a of kept) for (let l = a.startLineNumber; l <= a.endLineNumber; l++) fold.add(l);
      for (const a of live) for (let l = a.startLineNumber; l <= a.endLineNumber; l++) if (!ours.has(l)) fold.add(l);
      return { fold, ours };
    }
    // Into a block: the caret (or a selection) goes there, and the block
    // opens now rather than on the next frame.
    function enterAt(pos) {
      fresh = false;
      if (pos instanceof monaco.Selection) editor.setSelection(pos); else editor.setPosition(pos);
      editor.focus();
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      refresh();
      editor.revealPosition(pos instanceof monaco.Selection ? pos.getPosition() : pos, monaco.editor.ScrollType.Immediate);
    }
    // A shut block opens now, before Monaco acts on a key.
    function openNow(b) {
      closed = closed.filter((x) => x !== b);
      applyHidden(closed);
      schedule();
    }
    // ↓ on the last row of the line above a shut block (↑ on the first row
    // of the line below it, → at the end of the line before, ← at the start
    // of the line after) goes into its source instead of over it: the
    // block opens just before Monaco moves the caret, so the caret lands in
    // it as it would in plain text. Keys that would reach into a shut
    // block's hidden source from beside it act on the block as a whole
    // instead (see edgeKey).
    editor.onKeyDown((e) => {
      if (!on) return;
      const KC = monaco.KeyCode, k = e.keyCode;
      if (!closed.length) return;
      const sels = editor.getSelections();
      if (!sels || sels.length !== 1 || document.querySelector('.monaco-editor .suggest-widget.visible')) return;
      if (edgeKey(e, sels[0])) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const down = k === KC.DownArrow, up = k === KC.UpArrow, right = k === KC.RightArrow, left = k === KC.LeftArrow;
      if (!down && !up && !right && !left) return;
      const sel = sels[0], p = sel.getPosition(), L = p.lineNumber;
      if ((left || right) && !sel.isEmpty() && !e.shiftKey) return;
      let b = null;
      if (down || right) {
        if (right ? p.column !== model().getLineMaxColumn(L) : !onRow(p, false)) return;
        b = closed.find((x) => x.start === L + 1);
      } else {
        if (left ? p.column !== 1 : !onRow(p, true)) return;
        b = closed.find((x) => x.end === L - 1);
      }
      if (!b || b.parked) return;
      openNow(b);
    });
    // Beside a shut block, keys that act on the next line act on the block
    // as one piece, as it looks: ⌥↑/⌥↓ (and ⌃⇧↑/⌃⇧↓) move the lines past
    // the whole block rather than into its source, and Backspace at the
    // start of the line after it (Delete at the end of the line before it)
    // opens it and puts the caret at its edge rather than joining the line
    // onto its hidden last (first) line. An empty line just goes. Says
    // whether it took the key.
    function edgeKey(e, sel) {
      const KC = monaco.KeyCode, k = e.keyCode, m = model();
      const take = () => { e.preventDefault(); e.stopPropagation(); return true; };
      const vert = k === KC.UpArrow || k === KC.DownArrow;
      if (vert && !e.metaKey && ((e.altKey && !e.ctrlKey && !e.shiftKey) || (e.ctrlKey && e.shiftKey && !e.altKey))) {
        const a = sel.startLineNumber;
        let z = sel.endLineNumber;
        if (z > a && sel.endColumn === 1) z--;
        const down = k === KC.DownArrow;
        const b = down ? closed.find((x) => x.start === z + 1) : closed.find((x) => x.end === a - 1);
        if (!b || b.parked) return false;
        moveOver(sel, a, z, b, down);
        return take();
      }
      if ((k !== KC.Backspace && k !== KC.Delete) || !sel.isEmpty()) return false;
      const p = sel.getPosition(), L = p.lineNumber;
      if (!m.getLineLength(L)) return false;
      let b = null, to = null;
      if (k === KC.Backspace && p.column === 1) {
        b = closed.find((x) => x.end === L - 1);
        if (b) to = { lineNumber: b.end, column: m.getLineMaxColumn(b.end) };
      } else if (k === KC.Delete && p.column === m.getLineMaxColumn(L)) {
        b = closed.find((x) => x.start === L + 1);
        if (b) to = { lineNumber: b.start, column: 1 };
      }
      if (!b || b.parked) return false;
      enterAt(to);
      return take();
    }
    // Lines a..z swap places with block b, below them (down) or above, as
    // one undoable edit; the selection, the highlights and the comments go
    // along with their words.
    function moveOver(sel, a, z, b, down) {
      const m = model(), eol = m.getEOL();
      const text = (x, y) => m.getValueInRange(new monaco.Range(x, 1, y, m.getLineMaxColumn(y)));
      const mine = text(a, z), theirs = text(b.start, b.end);
      const first = down ? a : b.start, last = down ? b.end : z;
      const range = new monaco.Range(first, 1, last, m.getLineMaxColumn(last));
      const n = b.end - b.start + 1, d = down ? n : -n;
      const to = new monaco.Selection(sel.selectionStartLineNumber + d, sel.selectionStartColumn, sel.positionLineNumber + d, sel.positionColumn);
      // Offsets: each piece moves by the other's length and a line break.
      const off = (l) => m.getOffsetAt({ lineNumber: l, column: 1 });
      const S = mine.length, B = theirs.length, e = eol.length, mA = off(a), bA = off(b.start);
      const segs = [[mA, mA + S, down ? B + e : -(B + e)], [bA, bA + B, down ? -(S + e) : S + e]];
      const fwd = shifter(segs), back = shifter(segs.map(([x, y, k]) => [x + k, y + k, -k]));
      const apply = () => {
        editor.pushUndoStop();
        editor.executeEdits('live', [{ range, text: down ? theirs + eol + mine : mine + eol + theirs }], [to]);
        editor.pushUndoStop();
      };
      if (typeof Pad.moveMarks !== 'function') { apply(); return; }
      const pre = marksNow(), before = m.getAlternativeVersionId();
      Pad.moveMarks(fwd, apply);
      lastMove = { before, after: m.getAlternativeVersionId(), fwd, back, pre, post: marksNow() };
      editor.revealPosition(to.getPosition());
    }
    // A mark wholly inside one of the pieces [from, to) moves by its delta.
    const shifter = (segs) => (s, t) => {
      for (const [x, y, k] of segs) if (s >= x && t <= y) return [s + k, t + k];
      return null;
    };
    const marksNow = () => {
      let mk = {};
      try { mk = Pad.marks() || {}; } catch (e) { mk = {}; }
      return (mk.highlights || []).map((h) => h.start + ',' + h.end).join(';') + '|' + (mk.comments || []).map((c) => c.start + ',' + c.end).join(';');
    };
    // The text of a block move is one replacement of the same length, and
    // Monaco leaves marks inside such a replacement where they were; so
    // when ⌘Z (or ⇧⌘Z) takes the move back (or makes it again), its marks
    // are moved back (or again) with it — unless they already are.
    let lastMove = null;
    editor.onDidChangeModelContent((ev) => {
      const mv = lastMove;
      if (!mv || !(ev.isUndoing || ev.isRedoing)) return;
      // (Monaco sets the version an undo lands on just after telling of it.)
      queueMicrotask(() => {
        const v = model().getAlternativeVersionId();
        const undo = ev.isUndoing && v === mv.before, redo = ev.isRedoing && v === mv.after;
        if ((!undo && !redo) || lastMove !== mv || marksNow() === (undo ? mv.pre : mv.post)) return;
        Pad.moveMarks(undo ? mv.back : mv.fwd, () => {});
      });
    });
    // Is p on the first (or last) screen row of its line?
    function onRow(p, first) {
      try {
        const cc = editor._getViewModel().coordinatesConverter;
        const col = first ? 1 : model().getLineMaxColumn(p.lineNumber);
        return cc.convertModelPositionToViewPosition(p).lineNumber
          === cc.convertModelPositionToViewPosition(new monaco.Position(p.lineNumber, col)).lineNumber;
      } catch (e) { return true; }
    }
    // A click on a rendered block puts the caret in the same place in its
    // source: a table's cell (at the clicked letter), a formula's or a
    // diagram's first line. ⌘-click on a link in a table follows it.
    function zonePress(z, e) {
      if (e.button !== 0) return;
      stop(e);
      if (e.type !== 'pointerdown' || !on) return;
      const a = e.target.closest && e.target.closest('a');
      if (a && META(e)) { followAnchor(a, e); return; }
      const sc = e.target.closest && e.target.closest('.md-table');
      if (sc && e.clientY > sc.getBoundingClientRect().top + sc.clientTop + sc.clientHeight) return;   // its scrollbar
      const end = z.line, start = z.line + (z.back || 0), m = model();
      if (start < 1 || end > m.getLineCount()) return;
      let pos;
      if (z.kind === 'table') pos = tableCaret(e, start, end);
      else if (end - start >= 2) pos = { lineNumber: start + 1, column: m.getLineFirstNonWhitespaceColumn(start + 1) || 1 };
      else { const t = m.getLineContent(start), at = t.indexOf('$$'); pos = { lineNumber: start, column: at >= 0 ? at + 3 : m.getLineMaxColumn(start) }; }
      // ⇧-click: the selection runs on from where it started to here.
      if (e.shiftKey) {
        const cur = editor.getSelection();
        zp = null;
        enterAt(cur ? new monaco.Selection(cur.selectionStartLineNumber, cur.selectionStartColumn, pos.lineNumber, pos.column) : pos);
        return;
      }
      zp = { t: performance.now(), x: e.clientX, y: e.clientY, pos, kind: z.kind, n: 1 };
      // Commented words in a table: the comment's words are selected, as a
      // click on its card does, which lights the card up.
      const c = z.kind === 'table' && e.target.closest && e.target.closest('.lp-cmk') ? commentAt(m.getOffsetAt(pos)) : null;
      if (c) {
        const a = m.getPositionAt(c.start), b = m.getPositionAt(c.end);
        enterAt(new monaco.Selection(a.lineNumber, a.column, b.lineNumber, b.column));
      } else {
        enterAt(pos);
        dragFrom(pos, e);
      }
    }
    // A press on a rendered block that goes on into a drag selects, as in
    // text: the source is shown by then, and each point the pointer moves
    // to is found in it. The look is held until the button is up.
    function dragFrom(pos, e0) {
      const x0 = e0.clientX, y0 = e0.clientY;
      let moved = false;
      mouseHold = true;
      clearTimeout(holdTimer);
      const move = (ev) => {
        if (ev.pointerType === 'mouse' && !(ev.buttons & 1)) { end(); return; }
        if (!moved && Math.abs(ev.clientX - x0) < 4 && Math.abs(ev.clientY - y0) < 4) return;
        moved = true;
        const t = on && editor.getTargetAtClientPoint(ev.clientX, ev.clientY);
        if (!t || !t.position) return;
        const s = editor.getSelection(), q = t.position;
        if (s && s.selectionStartLineNumber === pos.lineNumber && s.selectionStartColumn === pos.column && s.getPosition().equals(q)) return;
        editor.setSelection(new monaco.Selection(pos.lineNumber, pos.column, q.lineNumber, q.column));
      };
      const end = () => {
        removeEventListener('pointermove', move, true);
        removeEventListener('pointerup', end, true);
        removeEventListener('pointercancel', end, true);
      };
      addEventListener('pointermove', move, true);
      addEventListener('pointerup', end, true);
      addEventListener('pointercancel', end, true);
    }
    // The open comment (not done) on the words at offset off; the shortest
    // one when they overlap.
    function commentAt(off) {
      let list = [];
      try { list = (Pad.marks() || {}).comments || []; } catch (e) { list = []; }
      let best = null;
      for (const c of list) {
        if (c.done || !(c.end > c.start) || off < c.start || off > c.end) continue;
        if (!best || c.end - c.start < best.end - best.start) best = c;
      }
      return best;
    }
    function tableCaret(e, start, end) {
      const cell = e.target.closest && e.target.closest('th, td');
      let line = start, idx = 0;
      if (cell) {
        const tr = cell.parentElement, part = tr && tr.parentElement;
        const row = part && part.tagName === 'THEAD' ? 0 : [...part.children].indexOf(tr) + 1;
        line = row ? start + 1 + row : start;    // the |---| line is not a row
        idx = cell.cellIndex;
      }
      line = Math.min(line, end);
      const t = model().getLineContent(line), c = cellAt(t, idx);
      if (!c) return { lineNumber: line, column: 1 };
      const vis = cell ? textOffset(cell, e.clientX, e.clientY) : 0;
      return { lineNumber: line, column: Math.min(c.from + visToSrc(t.slice(c.from, c.to), vis), c.to) + 1 };
    }
    function cellAt(t, idx) {
      for (let c = 0; c <= t.length;) {
        const x = Core.tableCellAt(t, c);
        if (!x) { c++; continue; }
        if (x.index === idx) return x;
        if (x.index > idx) return null;
        c = Math.max(c + 1, x.end + 1);
      }
      return null;
    }
    // How many characters of el's text come before the point (x, y).
    function textOffset(el, x, y) {
      const total = el.textContent.length;
      const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
      if (!r || !el.contains(r.startContainer)) { const b = el.getBoundingClientRect(); return x > b.left + b.width / 2 ? total : 0; }
      const before = document.createRange();
      before.setStart(el, 0);
      before.setEnd(r.startContainer, r.startOffset);
      return before.toString().length;
    }
    // A place in a cell's text as shown → the same place in its source,
    // where the ** of bold or the (url) of a link take room too.
    function visToSrc(src, vis) {
      const hide = new Uint8Array(src.length);
      for (const x of spansOf(src)) {
        if (x.type === 'tag' || x.type === 'html') continue;
        for (const [a, b] of [x.open, x.close]) for (let k = a; k < b; k++) hide[k] = 1;
      }
      let seen = 0;
      for (let k = 0; k < src.length; k++) {
        if (hide[k]) continue;
        if (seen >= vis) return k;
        seen++;
      }
      return src.length;
    }
    // Lines that hold a caret or touch a selection (their syntax shows),
    // and, as .ends, the lines a caret or a selection's end is on: only
    // those open a block. A selection that merely runs across a table (⌘A,
    // a shift-click further down) leaves it rendered (and looking
    // selected); it is copied as its source all the same.
    function revealed(N) {
      const set = new Set(), ends = new Set();
      const sels = editor.getSelections() || [];
      for (const s of sels) {
        let end = s.endLineNumber;
        if (end > s.startLineNumber && s.endColumn === 1) end--;
        for (let l = s.startLineNumber; l <= Math.min(end, N); l++) set.add(l);
        // Each end counts by its own line, never the line before it. An
        // end at column 1 that is the selection's bottom end holds nothing
        // of its line (a line picked whole, by a triple-click) and does not
        // count, unless it is the moving end and the keys put it there
        // (⇧↓ into a block, ⇧↑ back up through it): it stays in sight.
        const p = s.getPosition(), aL = s.selectionStartLineNumber;
        if (!(p.lineNumber > aL && p.column === 1 && caretSource !== 'keyboard')) ends.add(p.lineNumber);
        if (!(aL > p.lineNumber && s.selectionStartColumn === 1)) ends.add(aL);
      }
      if (fresh) ends.clear();
      set.ends = ends;
      return set;
    }

    // ------------------------------------------------------- per-line look
    // Everything a line's decorations depend on, as one string: a line
    // whose string is unchanged keeps what Monaco already has.
    function sigOf(L, li, info, r, fi) {
      let ctx = '';
      switch (li.kind) {
        case 'list': ctx = 'd' + li.list.depth; break;
        case 'quote': {
          ctx = 'q' + li.depth;
          if (li.callout != null) {
            const c = info.callouts[li.callout];
            ctx += 'c' + c.kind + (L === c.start ? 'S' + (fi.has(L) ? 'F' : '') + c.fold + (c.end > c.start ? '+' : '') : '') + (L === c.end ? 'E' : '');
          }
          if (li.list) ctx += 'd' + li.list.depth;
          if (li.inCode) ctx += 'k';
          break;
        }
        case 'fence': case 'code': {
          const f = info.fences[li.fence];
          ctx = (L === f.start ? 'S' : '') + (L === f.end ? 'E' : '') + (f.closed ? 'c' : '') + f.lang;
          if (L === f.end && f.closed && /^mermaid$/i.test(f.lang)) ctx += modeVer + ':' + lineIndent(info, f.start) + '\u0002' + blockText(info, f.start + 1, f.end - 1);
          break;
        }
        case 'math': case 'mathfence': {
          const b = info.mathBlocks[li.block];
          ctx = (L === b.start ? 'S' : '') + (L === b.end ? 'E' + (b.end - b.start) + ':' + lineIndent(info, b.start) + '\u0002' + b.tex : '');
          break;
        }
        case 'table': {
          ctx = li.row;
          const tb = info.tables[li.table], b = blocks.byEnd.get(L);
          if (tb && L === tb.end && b && b.shut) ctx += '\u0002' + docsVer + tableSrc(info, tb).key;
          break;
        }
        case 'front': ctx = (L === 1 ? 'S' : '') + (L === info.frontmatter.end ? 'E' : ''); break;
        default: break;
      }
      const t = li.text;
      let extra = '';
      if (t.indexOf('[[') >= 0) extra += docsVer;
      if (t.indexOf('![') >= 0) { const d = Pad.doc(); extra += d ? d.id : '-'; }
      return li.kind + '\u0001' + ctx + '\u0001' + (r ? 1 : 0) + extra + '\u0001' + metrics.ver + '\u0001' + t;
    }
    // A table's source and the pad's highlights and open comments on it
    // (as offsets into that source), for its rendering.
    function tableSrc(info, tb) {
      if (!curMarks) {
        let mk = null;
        try { mk = Pad.marks() || {}; } catch (e) { mk = {}; }
        const hl = mk.highlights || [], cm = (mk.comments || []).filter((c) => !c.done && c.end > c.start);
        curMarks = { hl, cm, tables: new Map() };
        marksKey = keyOfMarks(hl, cm);
      }
      let v = curMarks.tables.get(tb.start);
      if (v) return v;
      const src = blockText(info, tb.start, tb.end), m = model(), marks = [];
      const a = m.getOffsetAt({ lineNumber: tb.start, column: 1 });
      const b = m.getOffsetAt({ lineNumber: tb.end, column: m.getLineMaxColumn(tb.end) });
      // A model offset → the same place in the \n-joined source.
      const at = (off) => {
        const p = m.getPositionAt(off);
        let o = 0;
        for (let l = tb.start; l < p.lineNumber; l++) o += info.lines[l - 1].text.length + 1;
        return o + p.column - 1;
      };
      const cms = [];
      for (const h of curMarks.hl) {
        if (h.end <= a || h.start >= b) continue;
        marks.push({ start: at(Math.max(a, h.start)), end: at(Math.min(b, h.end)), kind: h.kind });
      }
      for (const c of curMarks.cm) {
        if (c.end <= a || c.start >= b) continue;
        cms.push({ start: at(Math.max(a, c.start)), end: at(Math.min(b, c.end)), kind: 'hl' });
      }
      v = { src, marks, cms, key: src + '\u0004' + keyOfMarks(marks, cms) };
      curMarks.tables.set(tb.start, v);
      return v;
    }
    const keyOfMarks = (hl, cm) => hl.map((x) => x.start + ',' + x.end + x.kind).join(';') + '\u0005' + cm.map((x) => x.start + ',' + x.end).join(';');
    // The pad's marks change without the text or the caret (a highlight
    // undone with ⌘Z, a comment resolved): a table drawn with them is drawn
    // again. Monaco tells of every change to decorations, the pad's marks'
    // among them; most are live's own, and leave the marks as they were.
    let marksRaf = 0;
    editor.onDidChangeModelDecorations(() => {
      if (!on || marksRaf || !closed.some((b) => b.kind === 'table')) return;
      marksRaf = requestAnimationFrame(() => {
        marksRaf = 0;
        if (!on) return;
        let mk = null;
        try { mk = Pad.marks() || {}; } catch (e) { return; }
        const key = keyOfMarks(mk.highlights || [], (mk.comments || []).filter((c) => !c.done && c.end > c.start));
        if (key !== marksKey) schedule();
      });
    });
    function blockText(info, a, b) {
      const out = [];
      for (let l = a; l <= b; l++) out.push(info.lines[l - 1].text);
      return out.join('\n');
    }

    // Decoration options, made once per class (Monaco copies them anyway).
    const OPT = new Map();
    // (Classes that change the text's size or face need nothing more here:
    // prose is measured by the browser, and wrapping by the stand-in above.)
    function opt(cls) {
      let o = OPT.get(cls);
      if (!o) { o = { description: 'lp', inlineClassName: cls, stickiness: NEVER }; OPT.set(cls, o); }
      return o;
    }
    function lineOpt(cls, lh) {
      const key = 'L' + (cls || '') + '\u0001' + (lh || '');
      let o = OPT.get(key);
      if (!o) {
        o = { description: 'lp-line', isWholeLine: true, stickiness: NEVER };
        if (cls) o.className = cls;
        if (lh && lh !== 1) o.lineHeight = lh;
        OPT.set(key, o);
      }
      return o;
    }
    function injOpt(content, cls, before) {
      const key = (before ? 'B' : 'A') + cls + '\u0001' + content;
      let o = OPT.get(key);
      if (!o) {
        const inj = { content, inlineClassName: cls, inlineClassNameAffectsLetterSpacing: true, cursorStops: STOPS ? STOPS.None : undefined };
        o = { description: 'lp-inj', showIfCollapsed: true, stickiness: NEVER };
        o[before ? 'before' : 'after'] = inj;
        OPT.set(key, o);
      }
      return o;
    }
    // Columns here are 0-based offsets in the line; Monaco's are 1-based.
    const span = (out, L, a, b, cls) => {
      if (b <= a) return;
      out.decos.push({ range: new monaco.Range(L, a + 1, L, b + 1), options: opt(cls) });
      if (cls === 'lp-hide') out.hide.push([a, b]);
    };
    const whole = (out, L, cls, lh) => { if (cls || (lh && lh !== 1)) out.decos.push({ range: new monaco.Range(L, 1, L, 1), options: lineOpt(cls, lh) }); };
    const inject = (out, L, col, content, cls, before) => out.decos.push({ range: new monaco.Range(L, col + 1, L, col + 1), options: injOpt(content, cls, before) });
    // A little room at the start of a line inside a box (code, properties):
    // a zero-width character whose left padding is the room. The caret at
    // the line's start is drawn where its text starts, after the room (an
    // injected space would leave it out in the box's margin).
    const indentIn = (out, L) => { inject(out, L, 0, '\u2060', 'lp-pad', true); out.extra += 0.7; };
    // The indent before a line's text: monospaced, each column k spaces wide.
    const indentRun = (out, L, a, b) => {
      if (b <= a) return 0;
      span(out, L, a, b, 'lp-ind');
      return vcols(out.text, a, b, vcols(out.text, 0, a)) * metrics.k;
    };
    const addPre = (out, end, cols) => { out.pre = { end, cols: (out.pre ? out.pre.cols : 0) + cols }; };
    // Syntax: hidden, or shown faded on the lines you are on.
    const mark = (out, L, a, b, r, mode, side) => {
      span(out, L, a, b, mode === 't' ? 'lp-mk-t' : (r ? 'lp-mk' : 'lp-hide'));
      if (!r && mode !== 't') snapTo(out, a, b, side);
    };
    // A click that lands among hidden characters (they are all at the same
    // spot) is moved to the side of the words it was on: inside the bold,
    // not between its two *s.
    const snapTo = (out, a, b, side) => { if (b - a > 1) out.snap.push([a, b, side === 'start' ? 0 : 1]); };

    function buildLine(L, li, info, r, fi, out) {
      const t = li.text, n = t.length;
      switch (li.kind) {
        case 'heading': {
          const lv = li.level;
          out.prof = 'h' + lv;
          whole(out, L, null, H_LH[lv]);
          span(out, L, 0, n, 'lp-h lp-h' + lv);
          span(out, L, 0, li.markEnd, r ? 'lp-hm' : 'lp-hide');
          span(out, L, li.textEnd, n, r ? 'lp-hm' : 'lp-hide');
          if (!r) { snapTo(out, 0, li.markEnd, 'end'); snapTo(out, li.textEnd, n, 'start'); }
          inlineLine(out, L, li, r, '');
          break;
        }
        case 'para': {
          const ind = /^[ \t]*/.exec(t)[0].length;
          if (ind && ind < n) addPre(out, ind, indentRun(out, L, 0, ind));
          inlineLine(out, L, li, r, '');
          break;
        }
        case 'list':
          listMarks(out, L, li.list, t.length, r);
          inlineLine(out, L, li, r, '');
          break;
        case 'footdef':
          span(out, L, 0, li.markEnd, 'lp-fdef');
          inlineLine(out, L, li, r, '');
          break;
        case 'quote': quoteLine(out, L, li, info, r, fi); break;
        case 'fence': case 'code': codeLine(out, L, li, info, r); break;
        case 'math': case 'mathfence': mathLine(out, L, li, info, r); break;
        case 'table': tableLine(out, L, li, info); break;
        case 'hr':
          if (!r) whole(out, L, 'lp-hr');
          span(out, L, 0, n, r ? 'lp-mk' : 'lp-hide');
          break;
        case 'front': frontLine(out, L, li, info, r); break;
        case 'comment': span(out, L, 0, n, 'lp-cmt'); break;
        default: break;
      }
    }

    // The running text of a line: bold, links, tags… and pictures/embeds,
    // which also ask for a view zone under the line.
    function inlineLine(out, L, li, r, mode) {
      const ls = lineSpans(li);
      if (!ls) return;
      const media = [];
      for (const x0 of ls.spans) inlineSpan(out, L, shiftSpan(x0, ls.from), r, mode, media);
      if (mode !== 't' && media.length) mediaZones(out, L, li.text, ls.from, media, r);
    }
    function inlineSpan(out, L, x, r, mode, media) {
      const T = mode === 't';
      const inner = (cls) => span(out, L, x.inner[0], x.inner[1], cls);
      // Room these take beyond their letters (padding, bold), for wrapping.
      if (!T) out.extra += WIDER[x.type] ? WIDER[x.type] + (x.type === 'strong' || x.type === 'strongem' ? 0.03 * (x.inner[1] - x.inner[0]) : 0) : 0;
      const marks = () => { mark(out, L, x.open[0], x.open[1], r, mode, 'end'); mark(out, L, x.close[0], x.close[1], r, mode, 'start'); };
      switch (x.type) {
        case 'strong': marks(); inner('lp-b'); break;
        case 'em': marks(); inner('lp-i'); break;
        case 'strongem': marks(); inner('lp-b lp-i'); break;
        case 'strike': marks(); inner('lp-s'); break;
        case 'mark': marks(); inner('lp-hlb'); break;
        case 'code': marks(); inner(T ? 'lp-code-t' : 'lp-code'); break;
        case 'u': marks(); inner('lp-u'); break;
        case 'sup': marks(); inner(T ? 'lp-mk-t' : 'lp-sup'); break;
        case 'sub': marks(); inner(T ? 'lp-mk-t' : 'lp-sub'); break;
        case 'kbd': marks(); inner(T ? 'lp-code-t' : 'lp-kbd'); break;
        case 'link': marks(); inner('lp-a'); break;
        case 'autolink':
          if (x.open[1] > x.open[0]) marks();
          inner('lp-a');
          break;
        case 'wikilink': {
          marks();
          const d = x.data;
          inner(d.target && !resolveDoc(d.target) ? 'lp-wiki lp-miss' : 'lp-wiki');
          break;
        }
        case 'image': case 'embed':
          if (T) { span(out, L, x.from, x.to, 'lp-mk-t'); break; }
          media.push(x);
          if (r) marks();
          else if (x.type === 'image') {
            // ![alt|w] stays, small; the (address) goes — it can be very long.
            span(out, L, x.from, x.close[0] + 1, 'lp-msrc');
            span(out, L, x.close[0] + 1, x.close[1], 'lp-hide');
            snapTo(out, x.close[0] + 1, x.close[1], 'start');
          } else span(out, L, x.from, x.to, 'lp-msrc');
          break;
        case 'tag': span(out, L, x.from, x.to, T ? 'lp-tag-t' : 'lp-tag'); break;
        case 'footref': marks(); inner(T ? 'lp-a' : 'lp-fn'); break;
        case 'footinline': marks(); inner(T ? 'lp-mk-t' : 'lp-fni'); break;
        case 'math': marks(); inner(T ? 'lp-code-t' : 'lp-math'); break;
        case 'comment': span(out, L, x.from, x.to, T ? 'lp-mk-t' : 'lp-cmt'); break;
        case 'escape': mark(out, L, x.open[0], x.open[1], r, mode); break;
        case 'blockid': span(out, L, x.from, x.to, T ? 'lp-mk-t' : 'lp-bid'); break;
        case 'html': span(out, L, x.from, x.to, 'lp-mk-t'); break;
        default: break;
      }
    }

    // • ◦ ▪, 1. 2. in quiet figures, [ ] as a drawn checkbox. The marker,
    // the space after it and the indent are each a whole number of spaces
    // wide (see metrics), so an item's text lines up with the indented lines
    // under it, and its wrapped rows hang exactly under its text.
    function listMarks(out, L, li, n, r) {
      const k = metrics.k;
      let cols = indentRun(out, L, out.pre ? out.pre.end : 0, li.markerStart);
      if (li.task) {
        // The - before a checkbox shows (faded) on the line you are on, so
        // a caret before it is seen to be outside the item; a number always.
        if (li.ordered) cols += numMarks(out, L, li) + indentRun(out, L, li.markerEnd, li.taskStart);
        else if (r) { span(out, L, li.markerStart, li.taskStart, 'lp-tmk'); cols += (li.taskStart - li.markerStart) * k; }
        else span(out, L, li.markerStart, li.taskStart, 'lp-hide');
        snapTo(out, r || li.ordered ? li.taskStart : li.markerStart, li.contentStart, 'end');
        const st = li.status;
        const kind = st === ' ' ? '' : st === '-' ? ' lp-cbx-dash' : st === '/' ? ' lp-cbx-half' : ' lp-cbx-on';
        span(out, L, li.taskStart, li.taskStart + 1, 'lp-cbr lp-cbx' + kind);
        span(out, L, li.taskStart + 1, li.taskEnd, 'lp-hide');
        cols += metrics.box + indentRun(out, L, li.taskEnd, li.contentStart);
        if (st !== ' ' && st !== '/') span(out, L, li.contentStart, n, 'lp-done');
      } else {
        if (li.ordered) cols += numMarks(out, L, li);
        else { span(out, L, li.markerStart, li.markerEnd, 'lp-bul lp-bul' + Math.min(3, li.depth || 1)); cols += (li.markerEnd - li.markerStart) * k; }
        cols += indentRun(out, L, li.markerEnd, li.contentStart);
      }
      addPre(out, li.contentStart, cols);
    }
    // "12." in the writing font's even figures; its . or ) on its own, so
    // live.css can make every character of it the same width.
    function numMarks(out, L, li) {
      const a = li.markerStart, b = li.markerEnd, p = out.text[b - 1];
      const stop = p === '.' || p === ')';
      span(out, L, a, stop ? b - 1 : b, 'lp-num');
      if (stop) span(out, L, b - 1, b, p === '.' ? 'lp-num lp-nump' : 'lp-num lp-nump lp-nump-p');
      return (b - a) * metrics.k;
    }
    // Leading whitespace of line l, in columns (render zones sit under it).
    const lineIndent = (info, l) => { const t = info.lines[l - 1].text; return vcols(t, 0, /^[ \t]*/.exec(t)[0].length); };

    function quoteLine(out, L, li, info, r, fi) {
      const t = li.text, n = t.length, me = li.markEnd;
      const c = li.callout != null ? info.callouts[li.callout] : null;
      if (c) {
        whole(out, L, 'lp-co lp-co-' + c.kind);
        // The top edge goes after any zone of the line above (a picture).
        if (L === c.start) out.zones.push({ kind: 'cap', key: 'cap-t:' + c.kind, off: -1, cls: 'lp-cap lp-cap-t lp-co-' + c.kind, h: 6, ordinal: 1e7 });
        if (L === c.end) out.zones.push({ kind: 'cap', key: 'cap-b:' + c.kind, off: 0, cls: 'lp-cap lp-cap-b lp-co-' + c.kind, h: 6 });
        // Folded: the bottom edge right under the title (the line after it
        // is hidden, so Monaco is told to show it all the same).
        if (L === c.start && fi.has(L)) out.zones.push({ kind: 'cap', key: 'cap-f:' + c.kind, off: 0, cls: 'lp-cap lp-cap-b lp-co-' + c.kind, h: 6, showHidden: true });
      } else {
        whole(out, L, 'lp-q lp-q' + Math.min(li.depth, 4));
      }
      // The >s are drawn k spaces each, like a list's marker: the first row
      // and the wrapped rows of a quote start at the same place.
      span(out, L, 0, me, r ? 'lp-qpre lp-qpre-on' : 'lp-qpre');
      addPre(out, me, vcols(t, 0, me) * metrics.k);
      if (c && L === c.start) {
        // > [!tip] Title — an icon where the > was, the title in bold.
        const ts = Math.max(me, Math.min(n, c.titleStart));
        const gt = t.lastIndexOf('>', me - 1);
        // (The icon has a space of room after it: one more column of indent.)
        if (!r && gt >= 0) { span(out, L, gt, gt + 1, 'lp-co-ic lp-co-' + c.kind); out.pre.cols += 1; }
        span(out, L, me, ts, r ? 'lp-mk' : 'lp-hide');
        if (!r) out.pre.end = ts;            // the hidden [!tip] is part of what comes before the title
        if (!r) snapTo(out, me, ts, 'end');
        if (ts < n) {
          span(out, L, ts, n, 'lp-co-title lp-co-' + c.kind);
          for (const x0 of spansOf(t.slice(ts))) inlineSpan(out, L, shiftSpan(x0, ts), r, '', []);
        } else if (!r) inject(out, L, n, c.kind[0].toUpperCase() + c.kind.slice(1), 'lp-co-title lp-co-' + c.kind);
        if (c.fold && c.end > c.start) {
          inject(out, L, n, '\u00a0\u00a0\u00a0', 'lp-co-fold' + (fi.has(L) ? ' lp-co-folded' : ''));
          // Its own chevron is the only one: live.css hides Monaco's gutter
          // chevron on this line and the … after a folded one.
          out.decos.push({ range: new monaco.Range(L, 1, L, 1), options: NOFOLD });
        }
        return;
      }
      if (li.inCode) {
        span(out, L, me, n, /^[ \t]*(`{3,}|~{3,})/.test(t.slice(me)) ? 'lp-fmk' : 'lp-cf');
        return;
      }
      if (li.list) listMarks(out, L, li.list, n, r);
      inlineLine(out, L, li, r, '');
    }
    const NOFOLD = { description: 'lp-nofold', isWholeLine: true, linesDecorationsClassName: 'lp-nofold', stickiness: NEVER };

    function codeLine(out, L, li, info, r) {
      const f = info.fences[li.fence], n = li.text.length;
      if (li.kind === 'fence') {
        whole(out, L, 'lp-cb ' + (li.open ? 'lp-cb-top' : 'lp-cb-bot'), SLIM);
        span(out, L, 0, n, r ? 'lp-fmk' : 'lp-hide');
        if (r) indentIn(out, L);
        if (!li.open && f.closed && /^mermaid$/i.test(f.lang)) {
          const code = blockText(info, f.start + 1, f.end - 1), ind = lineIndent(info, f.start);
          out.zones.push({ kind: 'mermaid', key: 'mmd:' + modeVer + ':' + ind + ':' + f.start, code, measure: true, interactive: true, h: 120,
            inPlace: true, back: f.start - f.end, ordinal: 1e5 + f.start, indent: ind });
        }
        return;
      }
      const last = !f.closed && L === f.end;
      out.prof = 'mono';
      whole(out, L, 'lp-cb' + (last ? ' lp-cb-bot' : ''), CODE_LH);
      span(out, L, 0, n, 'lp-cf');
      indentIn(out, L);
    }

    function mathLine(out, L, li, info, r) {
      const b = info.mathBlocks[li.block], n = li.text.length;
      if (li.kind === 'mathfence' && b.end > b.start) {
        whole(out, L, null, SLIM);
        span(out, L, 0, n, r ? 'lp-fmk' : 'lp-hide');
      } else {
        span(out, L, 0, n, 'lp-msrc lp-mathsrc');
      }
      if (L === b.end) {
        const ind = lineIndent(info, b.start);
        out.zones.push({ kind: 'math', key: 'math:' + ind + ':' + b.tex, tex: b.tex, measure: true, interactive: true, h: 48,
          inPlace: true, back: b.start - b.end, ordinal: 1e5 + b.start, indent: ind });
      }
    }

    // Tables line up in a monospaced face while you edit them; nothing
    // inside them is hidden, or the columns would no longer line up. When
    // the caret is elsewhere the table is shown rendered instead.
    function tableLine(out, L, li, info) {
      const t = li.text, n = t.length;
      const tb = info.tables[li.table], b = blocks.byEnd.get(L);
      if (tb && L === tb.end && b && b.shut) {
        const s = tableSrc(info, tb), ind = lineIndent(info, tb.start);
        out.zones.push({ kind: 'table', key: 'tbl:' + docsVer + ':' + ind + ':' + s.key, src: s.src, marks: s.marks, cms: s.cms, measure: true, interactive: true,
          h: (tb.end - tb.start) * Math.round(Pad.fontSize() * 2.3) + 14, inPlace: true, back: tb.start - tb.end, ordinal: 1e5 + tb.start, indent: ind });
      }
      out.prof = 'mono';
      if (li.row === 'sep') { whole(out, L, null, SEP_LH); span(out, L, 0, n, 'lp-tb lp-tsep'); return; }
      span(out, L, 0, n, 'lp-tb' + (li.row === 'header' ? ' lp-th' : ''));
      for (let k = 0; k < n; k++) {
        if (t[k] === '\\') { k++; continue; }
        if (t[k] === '|') span(out, L, k, k + 1, 'lp-pipe');
      }
      inlineLine(out, L, li, true, 't');
    }

    function frontLine(out, L, li, info, r) {
      const t = li.text, n = t.length, end = info.frontmatter.end;
      if (L === 1 || L === end) {
        whole(out, L, 'lp-fm ' + (L === 1 ? 'lp-fm-top' : 'lp-fm-bot'), SLIM);
        span(out, L, 0, n, r ? 'lp-fmk' : 'lp-hide');
        indentIn(out, L);
        if (L === 1 && !r) inject(out, L, n, 'Properties', 'lp-fm-label');
        return;
      }
      whole(out, L, 'lp-fm');
      indentIn(out, L);
      const m = /^([^\s:#][^:]*):/.exec(t);
      if (m) { span(out, L, 0, m[0].length, 'lp-fkey'); span(out, L, m[0].length, n, 'lp-fval'); } else span(out, L, 0, n, 'lp-fval');
    }

    // ------------------------------------------------- pictures and embeds
    function mediaZones(out, L, t, base, media, r) {
      const imgs = [];
      for (const x of media) {
        const d = x.data;
        if (x.type === 'image') {
          const url = R() ? R().safeUrl(d.url, true) : '';
          imgs.push({ url, alt: d.alt || '', width: d.width, height: d.height, ok: !!url, raw: d.url });
        } else if (isImageName(d.target)) {
          const url = embedImageUrl(d.target);
          imgs.push({ url, alt: d.target, width: d.width, height: d.height, ok: !!url, raw: d.target });
        } else {
          out.zones.push({ kind: 'embed', key: 'emb:' + d.target + '#' + (d.heading || '') + '^' + (d.block || ''),
            target: d.target, heading: d.heading, block: d.block, measure: true, interactive: true, h: 72 });
        }
      }
      // Keyed by the pictures, not their sizes: a new |width resizes in place.
      if (imgs.length) out.zones.push({ kind: 'img', key: 'img:' + JSON.stringify(imgs.map((i) => [i.url, i.ok, i.alt])), imgs, measure: true, interactive: true, h: estimateImgs(imgs) });
      // A line that is only pictures is kept small: it is the source of what
      // is shown under it, and still there to click into.
      if (!r) {
        let rest = t.slice(0, base), at = base;
        for (const x of media) { rest += t.slice(at, x.from); at = x.to; }
        rest += t.slice(at);
        if (!/[^\s>*+-]/.test(rest.replace(/^\s*(?:\d+[.)])?/, ''))) whole(out, L, null, SLIM);
      }
    }

    // ------------------------------------------------------------- zones
    function poolZone(z) {
      zones.delete(z);
      const prev = pool.get(z.key);
      if (prev && prev !== z) doomed.push(prev);
      pool.set(z.key, z);
    }
    function placeZones(built) {
      const adds = [], moves = [];
      for (const b of built) {
        const g = groups[b.L - 1];
        const old = b.old.slice();
        for (const spec of b.zones) {
          let z = null;
          const i = old.findIndex((o) => o.key === spec.key);
          if (i >= 0) z = old.splice(i, 1)[0];
          else if (pool.has(spec.key)) { z = pool.get(spec.key); pool.delete(spec.key); }
          if (z) {
            z.line = b.L;
            z.back = spec.back || 0;
            if (z.kind === 'img') sizeImages(z, spec);
            else if (z.kind === 'mermaid' && z.spec.code !== spec.code) redrawMermaid(z, spec, caretIn(b.L + (spec.back || 0), b.L));
            const after = Math.max(0, b.L + z.off);
            if (z.delegate.afterLineNumber !== after || z.id == null) { z.delegate.afterLineNumber = after; moves.push(z); }
          } else {
            z = makeZone(spec, b.L);
            adds.push(z);
          }
          zones.add(z);
          g.zones.push(z);
        }
        old.forEach((z) => { zones.delete(z); doomed.push(z); });
      }
      const gone = doomed.concat([...pool.values()]);
      doomed = [];
      pool.clear();
      if (!adds.length && !moves.length && !gone.length) return;
      editor.changeViewZones((acc) => {
        gone.forEach((z) => { if (z.id != null) acc.removeZone(z.id); disposeZone(z); });
        moves.forEach((z) => { if (z.id != null) acc.layoutZone(z.id); });
        adds.forEach((z) => { z.id = acc.addZone(z.delegate); });
      });
    }
    // A zone whose source is folded away is put away too (height 0). Monaco
    // would hide it only when the line after it is hidden, and a rendered
    // block's zone shows even among hidden lines (those are its own).
    function parkZones(fold) {
      const list = [];
      zones.forEach((z) => {
        const park = fold.has(z.line + (z.back || 0));
        if (park === !!z.parked) return;
        z.parked = park;
        z.delegate.heightInPx = park ? 0 : z.h;
        z.node.style.visibility = park ? 'hidden' : '';
        list.push(z);
      });
      if (list.length) editor.changeViewZones((acc) => list.forEach((z) => { if (z.id != null) acc.layoutZone(z.id); }));
    }
    function dropZones() {
      const all = [...zones, ...pool.values(), ...doomed];
      zones.clear(); pool.clear(); doomed = [];
      if (!all.length) return;
      editor.changeViewZones((acc) => all.forEach((z) => { if (z.id != null) acc.removeZone(z.id); disposeZone(z); }));
    }
    function disposeZone(z) {
      z.alive = false;
      z.id = null;
      clearTimeout(z.timer);
      if (z.ro) z.ro.disconnect();
    }
    // Is the caret on lines a..b?
    function caretIn(a, b) {
      const p = editor.getPosition();
      return !!p && p.lineNumber >= a && p.lineNumber <= b;
    }
    function makeZone(spec, line) {
      const node = document.createElement('div');
      node.className = 'lp-zone lp-zone-' + spec.kind + (spec.cls ? ' ' + spec.cls : '');
      const inner = document.createElement('div');
      inner.className = 'lp-zin';
      node.appendChild(inner);
      const z = { key: spec.key, kind: spec.kind, line, off: spec.off || 0, back: spec.back || 0, node, inner, h: spec.h || 24, id: null, ro: null, alive: true, spec };
      z.delegate = { afterLineNumber: Math.max(0, line + z.off), heightInPx: z.h, domNode: node, suppressMouseDown: !!spec.interactive };
      if (spec.ordinal) z.delegate.ordinal = spec.ordinal;
      if (spec.showHidden) z.delegate.showInHiddenAreas = true;
      if (spec.inPlace) {
        // Shown even while its block's lines are hidden: it then sits after
        // the last line shown before them, in their place.
        z.delegate.showInHiddenAreas = true;
        if (spec.indent) {
          const ind = 'calc(' + spec.indent + ' * var(--lp-u, .6em))';
          inner.style.marginLeft = ind;
          inner.style.maxWidth = 'calc(var(--lp-colw, 100%) - ' + ind + ')';
        }
        node.classList.add('lp-zone-rip');
        node.addEventListener('pointerdown', (e) => zonePress(z, e));
        node.addEventListener('mousedown', (e) => { if (e.button === 0) stop(e); });
        // Links in a rendered table never open by a plain click (that edits).
        node.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('a')) e.preventDefault(); });
      }
      if (spec.kind === 'img') fillImages(z);
      else if (spec.kind === 'embed') fillEmbed(z);
      else if (spec.kind === 'mermaid') fillMermaid(z);
      else if (spec.kind === 'math') fillMath(z);
      else if (spec.kind === 'table') fillTable(z);
      if (spec.measure && window.ResizeObserver) {
        z.ro = new ResizeObserver(() => measureZone(z));
        z.ro.observe(inner);
      }
      return z;
    }
    // A zone is as tall as what it shows, measured once it is on screen.
    function measureZone(z) {
      if (!z.alive || z.id == null) return;
      const h = Math.ceil(z.inner.offsetHeight);
      if (!h) return;                       // folded away: keep what it had
      measureRows(z);
      if (Math.abs(h - z.h) < 1) return;
      z.h = h;
      if (z.parked) return;                 // put away: it gets this height back when shown
      z.delegate.heightInPx = h;
      editor.changeViewZones((acc) => acc.layoutZone(z.id));
      if (on && z.spec.inPlace) tellBlocks();
    }

    const sizeCache = new Map();   // url → natural size, so a zone made again is the right height at once
    const colWidth = () => { const l = editor.getLayoutInfo(); return Math.max(120, l.contentWidth - l.verticalScrollbarWidth - 2); };
    function estimateImgs(imgs) {
      let h = 0;
      const col = colWidth();
      for (const it of imgs) {
        const s = sizeCache.get(it.url);
        if (it.width && it.height) h = Math.max(h, Math.round(Math.min(col, it.width) * it.height / it.width));
        else if (s && s.w) { const w = Math.min(col, it.width || s.w); h = Math.max(h, Math.round(w * s.h / s.w)); }
        else h = Math.max(h, it.ok ? 160 : 20);
      }
      return h + 12;
    }
    function sizeImages(z, spec) {
      z.spec = spec;
      const imgs = z.inner.querySelectorAll('img.lp-img');
      spec.imgs.filter((it) => it.ok).forEach((it, k) => {
        const img = imgs[k];
        if (!img) return;
        img.style.width = it.width ? it.width + 'px' : '';
        img.style.height = it.width && it.height ? it.height + 'px' : '';
      });
    }
    function fillImages(z) {
      z.spec.imgs.forEach((it, idx) => {
        if (!it.ok) {
          const p = document.createElement('div');
          p.className = 'lp-zmsg';
          p.textContent = it.raw ? 'This picture can’t be shown here' : 'No picture address yet';
          z.inner.appendChild(p);
          return;
        }
        const fig = document.createElement('figure');
        fig.className = 'lp-fig';
        const img = document.createElement('img');
        img.className = 'lp-img';
        img.alt = it.alt;
        img.draggable = false;
        if (it.width) img.style.width = it.width + 'px';
        if (it.width && it.height) img.style.height = it.height + 'px';
        img.addEventListener('load', () => sizeCache.set(it.url, { w: img.naturalWidth, h: img.naturalHeight }));
        img.addEventListener('error', () => {
          const p = document.createElement('div');
          p.className = 'lp-zmsg';
          p.textContent = 'Picture not found';
          fig.replaceWith(p);
        });
        img.src = it.url;
        const grip = document.createElement('span');
        grip.className = 'lp-grip';
        grip.title = 'Drag to resize';
        grip.addEventListener('pointerdown', (e) => startResize(e, z, idx, img, grip));
        fig.append(img, grip);
        z.inner.appendChild(fig);
      });
    }
    // Drag the corner: the picture follows, and on release its |width is
    // written into the note as one undoable edit.
    function startResize(e, z, idx, img, grip) {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const x0 = e.clientX, w0 = img.getBoundingClientRect().width;
      const max = Math.max(48, z.inner.clientWidth);
      let w = w0;
      try { grip.setPointerCapture(e.pointerId); } catch (err) { /* a synthetic event */ }
      z.node.classList.add('lp-sizing');
      const move = (ev) => {
        w = Math.round(Math.max(48, Math.min(max, w0 + ev.clientX - x0)));
        img.style.width = w + 'px';
        img.style.height = 'auto';
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        z.node.classList.remove('lp-sizing');
        if (Math.abs(w - w0) >= 2) setImageWidth(z.line, idx, w);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    }
    function setImageWidth(L, idx, w) {
      const m = model();
      if (L < 1 || L > m.getLineCount()) return false;
      const t = m.getLineContent(L);
      const ls = lineSpans(Core.scan(t).lines[0]) || { from: 0, spans: spansOf(t) };
      const media = ls.spans.map((x) => shiftSpan(x, ls.from))
        .filter((x) => x.type === 'image' || (x.type === 'embed' && isImageName(x.data.target)));
      const x = media[idx];
      if (!x) return false;
      const a = x.inner[0], b = x.inner[1], body = t.slice(a, b);
      const size = /\|\s*\d+(?:\s*x\s*\d+)?\s*$/;
      const next = (size.test(body) ? body.replace(size, '') : body.replace(/\s+$/, '')) + '|' + Math.round(w);
      editor.pushUndoStop();
      editor.executeEdits('live', [{ range: new monaco.Range(L, a + 1, L, b + 1), text: next }], editor.getSelections());
      editor.pushUndoStop();
      editor.focus();          // so ⌘Z takes it back straight away
      return true;
    }

    // Embedded notes: the note (or its section) rendered, a soft fade when
    // it runs long, and Open.
    const docCache = new Map();     // id → { content, updatedAt }
    async function docText(d) {
      const cur = Pad.doc();
      if (cur && cur.id === d.id) return model().getValue();
      const c = docCache.get(d.id);
      if (c && c.updatedAt === d.updatedAt) return c.content;
      const r = await Pad.api('GET', '/api/documents/' + encodeURIComponent(d.id));
      if (r.code !== 200 || !r.body || !r.body.document) throw new Error('Could not load it');
      const content = String(r.body.document.content || '');
      docCache.set(d.id, { content, updatedAt: d.updatedAt });
      return content;
    }
    function sectionOf(text, heading, block) {
      const src = String(text).replace(/\r\n?/g, '\n');
      const lines = src.split('\n');
      if (block) {
        const l = Core.findBlockLine(src, block);
        return l ? lines[l - 1].replace(/\s\^[A-Za-z0-9-]+\s*$/, '') : null;
      }
      if (heading) {
        const l = Core.findHeadingLine(src, heading);
        if (!l) return null;
        const hs = Core.scan(src).headings, h = hs.find((x) => x.line === l);
        const next = hs.find((x) => x.line > l && x.level <= h.level);
        return lines.slice(l - 1, next ? next.line - 1 : lines.length).join('\n');
      }
      const fm = Core.scan(src).frontmatter;
      return fm ? lines.slice(fm.end).join('\n') : src;
    }
    // The heading the box is already labelled with is not repeated under it.
    function dropTitle(src, title) {
      const lines = src.split('\n');
      let k = 0;
      while (k < lines.length && !lines[k].trim()) k++;
      const h = /^ {0,3}#{1,6}[ \t]+(.*)$/.exec(lines[k] || '');
      if (!h || Core.plain(h[1].replace(/[ \t]#+[ \t]*$/, '')).trim().toLowerCase() !== String(title || '').trim().toLowerCase()) return src;
      return lines.slice(k + 1).join('\n').replace(/^\s*\n/, '');
    }
    function renderMd(src, docId) {
      const r = R();
      if (!r) return '<pre>' + esc(src) + '</pre>';
      return r.render(src, {
        resolve: (name) => { const d = resolveDoc(name); return d ? { id: d.id, title: d.title } : null; },
        checkboxes: 'disabled', stripComments: true, idPrefix: 'lpe-',
        math: window.katex ? r.katexMath : undefined,
        // An embed inside an embed: pictures show, notes are a link.
        embed: (target, heading, depth, more) => {
          if (!isImageName(target)) return null;
          const url = embedImageUrl(target, docId);
          return url ? '<img class="md-img" src="' + esc(url) + '" alt="' + esc(target) + '"' + (more && more.width ? ' style="width:' + (+more.width) + 'px"' : '') + '>' : null;
        },
      });
    }
    async function fillEmbed(z) {
      const s = z.spec, inner = z.inner;
      const d = resolveDoc(s.target);
      z.doc = d;
      if (!d) {
        inner.innerHTML = '<div class="lp-emb-miss"><span>No note called “' + esc(s.target) + '”</span>'
          + '<button type="button" class="lp-zbtn" data-a="create">' + ICON.plus + 'Create it</button></div>';
        inner.querySelector('[data-a="create"]').addEventListener('click', () => createNote(s.target, false));
        return;
      }
      const sub = s.heading ? ' › ' + s.heading : s.block ? ' › ^' + s.block : '';
      inner.innerHTML = '<div class="lp-emb"><div class="lp-emb-head"><span class="lp-emb-title">' + ICON.note
        + '<span>' + esc(d.title || s.target) + (sub ? '<span class="lp-emb-sub">' + esc(sub) + '</span>' : '') + '</span></span>'
        + '<button type="button" class="lp-zbtn" data-a="open">' + ICON.open + 'Open</button></div>'
        + '<div class="lp-emb-body"><div class="lp-zmsg">Loading…</div></div></div>';
      inner.querySelector('[data-a="open"]').addEventListener('click', () => followNote(d, s.heading, s.block));
      inner.querySelector('.lp-emb-body').addEventListener('click', embedClick, true);
      try {
        const text = await docText(d);
        if (z.alive) paintEmbed(z, text);
      } catch (e) {
        const body = inner.querySelector('.lp-emb-body');
        if (z.alive && body) body.innerHTML = '<div class="lp-zmsg">' + esc(e.message || 'Could not load it') + '</div>';
      }
    }
    function paintEmbed(z, text) {
      const s = z.spec, body = z.inner.querySelector('.lp-emb-body');
      if (!body) return;
      const cur = Pad.doc();
      const self = cur && z.doc && z.doc.id === cur.id && !s.heading && !s.block;
      let sec = self ? null : sectionOf(text, s.heading, s.block);
      z.text = text;
      const fade = () => body.classList.toggle('lp-clip', body.scrollHeight > body.clientHeight + 2);
      if (self) body.innerHTML = '<div class="lp-zmsg">This note</div>';
      else if (sec == null) body.innerHTML = '<div class="lp-zmsg">No ' + (s.block ? 'block' : 'heading') + ' “' + esc(s.block || s.heading) + '” in it</div>';
      else if (!sec.trim()) body.innerHTML = '<div class="lp-zmsg">Empty note</div>';
      else {
        sec = dropTitle(sec, s.heading || (z.doc && z.doc.title));
        const id = z.doc && z.doc.id;
        body.innerHTML = renderMd(sec, id);
        const r = R();
        if (r && !window.katex && r.hasMath(sec)) r.loadKatex().then(() => { if (z.alive) { body.innerHTML = renderMd(sec, id); fade(); } }).catch(() => {});
      }
      fade();
      requestAnimationFrame(fade);
      body.querySelectorAll('img').forEach((im) => im.addEventListener('load', fade, { once: true }));
    }
    // Links inside an embed: notes open here, #anchors stay put (the pad
    // keeps the open note in the address's #), http goes to the browser.
    function embedClick(e) {
      const a = e.target.closest && e.target.closest('a');
      if (!a) return;
      e.preventDefault(); e.stopPropagation();
      followAnchor(a, e);
    }
    function followAnchor(a, e) {
      if (a.classList.contains('md-wikilink')) {
        const d = a.dataset.doc && (Pad.docs() || []).find((x) => x.id === a.dataset.doc);
        if (d) followNote(d, a.dataset.heading || '', a.dataset.block || '');
        else if (a.dataset.new) offerCreate(a.dataset.new, e);
        return;
      }
      if (a.classList.contains('md-tag')) { searchTag(a.dataset.tag); return; }
      const href = a.getAttribute('href') || '';
      if (href && href[0] !== '#') openUrl(href);
    }
    // A note changed elsewhere (or was made, or renamed): its embeds are painted again.
    function refreshEmbeds() {
      zones.forEach((z) => {
        if (z.kind !== 'embed' || !z.alive) return;
        const d = resolveDoc(z.spec.target);
        if (!d || !z.doc || z.doc.id !== d.id) { if (d || z.doc) { z.inner.textContent = ''; fillEmbed(z); } return; }
        z.doc = d;
        const c = docCache.get(d.id);
        if (c && c.updatedAt === d.updatedAt) return;
        docText(d).then((text) => { if (z.alive && text !== z.text) paintEmbed(z, text); }).catch(() => {});
      });
    }

    // A table, rendered as in the reading view (with the pad's highlights,
    // and its commented words underlined as in the editor).
    function fillTable(z) {
      const r = R(), s = z.spec;
      const paint = () => {
        const html = (marks) => r.render(s.src, {
          resolve: (name) => { const d = resolveDoc(name); return d ? { id: d.id, title: d.title } : null; },
          marks, checkboxes: 'disabled', stripComments: true, idPrefix: 'lpt-',
          math: window.katex ? r.katexMath : undefined,
        });
        z.inner.innerHTML = '<div class="lp-tbl">' + (r ? html(s.marks) : '<pre>' + esc(s.src) + '</pre>') + '</div>';
        if (r && s.cms && s.cms.length) underline(z.inner.firstChild, html(s.cms));
        // A wide table scrolls sideways under a sideways swipe; Monaco
        // would take the wheel for the page otherwise.
        const box = z.inner.querySelector('.md-table');
        if (box) {
          box.addEventListener('wheel', (e) => {
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && box.scrollWidth > box.clientWidth) e.stopPropagation();
          }, { passive: true });
        }
      };
      paint();
      if (r && !window.katex && r.hasMath && r.hasMath(s.src)) r.loadKatex().then(() => { if (z.alive) paint(); }).catch(() => {});
    }
    // md-render draws highlights but knows no comments, so the table is
    // rendered once more with its comments as highlights: the words marked
    // there (the text is the same, only the marks differ) are underlined in
    // the table shown.
    function underline(root, html) {
      const texts = (node) => { const out = [], w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n); return out; };
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      const runs = [];
      let at = 0;
      for (const n of texts(tpl.content)) {
        const len = n.data.length, last = runs[runs.length - 1];
        if (len && n.parentElement && n.parentElement.closest('mark.md-hl')) {
          if (last && last[1] === at) last[1] += len; else runs.push([at, at + len]);
        }
        at += len;
      }
      if (!runs.length) return;
      at = 0;
      for (const n of texts(root)) {
        const a = at, b = at + n.data.length;
        at = b;
        const cuts = runs.filter(([x, y]) => x < b && y > a);
        // From the right, so what is left of n keeps its offsets.
        for (let i = cuts.length - 1; i >= 0; i--) {
          const x = Math.max(cuts[i][0], a) - a, y = Math.min(cuts[i][1], b) - a;
          let mid = n;
          if (y < mid.data.length) mid.splitText(y);
          if (x > 0) mid = mid.splitText(x);
          const u = document.createElement('span');
          u.className = 'lp-cmk';
          mid.parentNode.insertBefore(u, mid);
          u.appendChild(mid);
        }
      }
    }

    // Diagrams: mermaid, loaded once, only when a note has one. The pad's
    // loader runs it out of reach of Monaco's AMD define (a plain script
    // tag would register it with that and leave no mermaid). Drawn one at
    // a time: mermaid keeps its settings globally.
    let mermaidP = null, mmdSeq = 0, mmdChain = Promise.resolve();
    function loadMermaid() {
      if (window.mermaid) return Promise.resolve(window.mermaid);
      if (typeof Pad.loadMermaid === 'function') return Pad.loadMermaid();
      if (mermaidP) return mermaidP;
      mermaidP = new Promise((res, rej) => {
        const fail = () => rej(new Error('Diagrams did not load'));
        const done = () => (window.mermaid ? res(window.mermaid) : fail());
        let s = document.querySelector('script[src$="/vendor/mermaid.min.js"]');
        if (s) { s.addEventListener('load', done); s.addEventListener('error', fail); return; }
        s = document.createElement('script');
        s.src = '/vendor/mermaid.min.js';
        s.async = true;
        s.onload = done;
        s.onerror = fail;
        document.head.appendChild(s);
      }).catch((e) => { mermaidP = null; throw e; });
      return mermaidP;
    }
    const isDark = () => document.documentElement.getAttribute('data-mode') === 'dark';
    function fillMermaid(z) {
      if (!z.spec.code.trim()) { z.inner.innerHTML = '<div class="lp-zmsg">Empty diagram</div>'; return; }
      z.inner.innerHTML = '<div class="lp-zmsg">Drawing…</div>';
      drawMermaid(z);
    }
    // Its code changed: drawn again — a moment after the last key while it
    // is being typed, and over the drawing it has, which stays until the
    // new one is ready. A half-typed line that does not parse leaves the
    // last good drawing (faded, the error over it), so the text below it
    // does not jump up and down with every key.
    function redrawMermaid(z, spec, typing) {
      z.spec = spec;
      clearTimeout(z.timer);
      z.seq = (z.seq || 0) + 1;
      if (!spec.code.trim()) { z.inner.innerHTML = '<div class="lp-zmsg">Empty diagram</div>'; return; }
      z.timer = setTimeout(() => { if (z.alive) drawMermaid(z); }, typing ? 400 : 0);
    }
    async function drawMermaid(z) {
      const code = z.spec.code, seq = z.seq = (z.seq || 0) + 1;
      const id = 'lp-mmd-' + (++mmdSeq);
      try {
        const job = mmdChain.then(async () => {
          const m = await loadMermaid();
          m.initialize({ startOnLoad: false, securityLevel: 'strict', theme: isDark() ? 'dark' : 'neutral' });
          return m.render(id, code);
        });
        mmdChain = job.catch(() => {});
        const r = await job;
        if (badMmd.delete(code) && on) schedule();
        if (z.alive && z.seq === seq) { z.err = null; z.inner.innerHTML = '<div class="lp-mmd">' + r.svg + '</div>'; }
      } catch (e) {
        // A failed render can leave its error drawing in the page.
        ['d' + id, id].forEach((x) => { const el = document.getElementById(x); if (el && !z.inner.contains(el)) el.remove(); });
        const msg = String((e && (e.message || e.str)) || e).split('\n').filter(Boolean).slice(0, 3).join(' ').slice(0, 240);
        // Never shown in place of its source again (until it draws).
        if (badMmd.size > 500) badMmd.clear();
        if (!badMmd.has(code)) { badMmd.add(code); if (on) schedule(); }
        if (!z.alive || z.seq !== seq) return;
        z.err = msg;
        // The last good drawing stays (faded) only while the caret is in
        // the diagram's source, being typed.
        const last = z.inner.querySelector(':scope > .lp-mmd');
        if (!last || !caretIn(z.line + (z.back || 0), z.line)) { mermaidError(z); return; }
        last.classList.add('lp-mmd-old');
        let note = z.inner.querySelector(':scope > .lp-mmd-err');
        if (!note) { note = document.createElement('div'); note.className = 'lp-zmsg lp-mmd-err'; z.inner.appendChild(note); }
        note.textContent = msg;
        note.title = msg;
      }
    }
    const mermaidError = (z) => { z.inner.innerHTML = '<div class="lp-zmsg lp-zerr">' + esc(z.err) + '</div>'; };
    // The caret has left a diagram that does not draw: its last good
    // drawing goes, and the error is all that is shown under its source.
    function settleMermaid() {
      zones.forEach((z) => {
        if (z.kind === 'mermaid' && z.err && z.alive && !caretIn(z.line + (z.back || 0), z.line) && z.inner.querySelector(':scope > .lp-mmd-old')) mermaidError(z);
      });
    }
    function fillMath(z) {
      const r = R();
      const plain = () => { z.inner.innerHTML = '<div class="lp-zmsg">' + esc(z.spec.tex) + '</div>'; };
      if (!r) { plain(); return; }
      const paint = () => {
        const html = r.katexMath(z.spec.tex, true);
        if (html) z.inner.innerHTML = '<div class="lp-math-out">' + html + '</div>'; else plain();
      };
      if (window.katex) { paint(); return; }
      z.inner.innerHTML = '<div class="lp-zmsg">…</div>';
      r.loadKatex().then(() => { if (z.alive) paint(); }).catch(() => { if (z.alive) plain(); });
    }

    // ------------------------------------------------ code block label + Copy
    const codeWidgets = new Map();   // fence index → { widget, node, line, lang, width }
    let hotFence = -1;
    function layoutCodeWidgets(info0) {
      if (!on) return;
      const info = info0 || scanNow();
      const fences = info.fences;
      const width = colWidth();
      const caret = editor.hasTextFocus() ? editor.getPosition() : null;
      for (let i = 0; i < fences.length; i++) {
        const f = fences[i];
        let w = codeWidgets.get(i);
        if (!w) w = addCodeWidget(i, f.start);
        const lang = String(f.lang || '').toLowerCase();
        if (w.lang !== lang) { w.lang = lang; w.node.querySelector('.lp-lang').textContent = lang; }
        if (w.width !== width) { w.width = width; w.node.style.width = width + 'px'; }
        const hot = i === hotFence || (caret && caret.lineNumber >= f.start && caret.lineNumber <= f.end);
        w.node.classList.toggle('lp-hot', !!hot);
        // A diagram shown in place of its source has no label or Copy.
        const hidden = closed.some((b) => b.start === f.start);
        if (w.line !== f.start || w.hidden !== hidden) { w.line = f.start; w.hidden = hidden; editor.layoutContentWidget(w.widget); }
      }
      for (const [i, w] of codeWidgets) if (i >= fences.length) { editor.removeContentWidget(w.widget); codeWidgets.delete(i); }
    }
    function addCodeWidget(i, line) {
      // Monaco sets the widget node's own display, so the row is inside it.
      const outer = document.createElement('div');
      outer.className = 'lp-codebar-w';
      const node = document.createElement('div');
      node.className = 'lp-codebar';
      node.innerHTML = '<span class="lp-lang"></span><button type="button" class="lp-copy" title="Copy the code">' + ICON.copy + '<span>Copy</span></button>';
      outer.appendChild(node);
      const w = { node, line, lang: null, width: 0, hidden: false };
      const btn = node.querySelector('.lp-copy');
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => { e.preventDefault(); copyCode(w.line, btn); });
      w.widget = {
        getId: () => 'lp.code.' + i, getDomNode: () => outer, suppressMouseDown: true,
        getPosition: () => (w.hidden ? null : { position: { lineNumber: w.line, column: 1 }, preference: [CW.EXACT] }),
      };
      codeWidgets.set(i, w);
      editor.addContentWidget(w.widget);
      return w;
    }
    editor.onMouseMove((e) => {
      if (!on) return;
      const t = e.target;
      let f = -1;
      if (t && t.type === MT.CONTENT_WIDGET) f = hotFence;
      else if (t && t.position) {
        const li = scanNow().lines[t.position.lineNumber - 1];
        if (li && (li.kind === 'fence' || li.kind === 'code')) f = li.fence;
      }
      if (f !== hotFence) { hotFence = f; layoutCodeWidgets(); }
    });
    editor.onMouseLeave(() => { if (hotFence !== -1) { hotFence = -1; layoutCodeWidgets(); } });
    function copyCode(line, btn) {
      const info = scanNow();
      const f = info.fences.find((x) => x.start === line);
      if (!f) return;
      copyText(blockText(info, f.start + 1, f.closed ? f.end - 1 : f.end)).then((ok) => {
        const lbl = btn.querySelector('span');
        lbl.textContent = ok ? 'Copied' : 'Could not copy';
        btn.classList.toggle('lp-done-btn', ok);
        setTimeout(() => { lbl.textContent = 'Copy'; btn.classList.remove('lp-done-btn'); }, 1400);
      });
    }
    async function copyText(text) {
      try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* the older way */ }
      try {
        const had = editor.hasTextFocus();
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (had) editor.focus();
        return ok;
      } catch (e) { return false; }
    }

    // ------------------------------------------------------------ folding
    let foldModel = null, foldAsked = false;
    async function getFoldModel() {
      let c = null;
      try { c = editor.getContribution('editor.contrib.folding'); } catch (e) { c = null; }
      if (!c || !c.getFoldingModel) return null;
      try { foldModel = await c.getFoldingModel(); } catch (e) { foldModel = null; }
      return foldModel;
    }
    // Callout title lines that are folded right now.
    function foldState(info) {
      const set = new Set();
      if (!info.callouts.some((c) => c.fold)) return set;
      if (!foldModel || !foldModel.regions) {
        if (!foldAsked) { foldAsked = true; getFoldModel().then((m) => { if (m) schedule(); }); }
        return set;
      }
      for (const c of info.callouts) {
        if (!c.fold || c.end <= c.start) continue;
        const r = foldModel.getRegionAtLine(c.start);
        if (r && r.startLineNumber === c.start && r.isCollapsed) set.add(c.start);
      }
      return set;
    }
    // The fold region starting at a line, once Monaco has worked it out
    // (it does so a moment after the text changes).
    async function regionAt(line, ver) {
      for (let k = 0; k < 30; k++) {
        const fm = await getFoldModel();
        if (model().getVersionId() !== ver) return null;
        const r = fm && fm.getRegionAtLine(line);
        if (r && r.startLineNumber === line) return { fm, r };
        await new Promise((res) => setTimeout(res, 80));
      }
      return null;
    }
    async function toggleFoldAt(line) {
      const got = await regionAt(line, model().getVersionId());
      if (got) got.fm.toggleCollapseState([got.r]);
    }
    // Callouts written "> [!note]-" start folded when the note opens.
    async function foldCallouts(info) {
      const lines = info.callouts.filter((c) => c.fold === '-' && c.end > c.start).map((c) => c.start);
      const ver = model().getVersionId();
      for (const l of lines) {
        const got = await regionAt(l, ver);
        if (!got) return;
        if (!got.r.isCollapsed) got.fm.toggleCollapseState([got.r]);
      }
    }
    monaco.languages.registerFoldingRangeProvider('markdown', {
      provideFoldingRanges(m) {
        return Core.foldRanges(m.getValue()).map((r) => ({ start: r.start, end: r.end,
          kind: r.kind === 'front' ? monaco.languages.FoldingRangeKind.Comment : undefined }));
      },
    });
    async function foldHeadings(collapse) {
      if (!collapse) { editor.trigger('live', 'editor.unfoldAll', null); return; }
      const fm = await getFoldModel();
      if (!fm) return;
      const lines = new Set(scanNow().headings.map((h) => h.line));
      const regs = [];
      for (let i = 0; i < fm.regions.length; i++) {
        if (lines.has(fm.regions.getStartLineNumber(i)) && !fm.regions.isCollapsed(i)) regs.push(fm.regions.toRegion(i));
      }
      if (regs.length) fm.toggleCollapseState(regs);
      else if (!lines.size) Pad.toast('No headings to fold');
    }
    Pad.command({ id: 'live.foldHeadings', label: 'Fold all headings', menu: 'more', section: 'fold', when: 'md', run: () => foldHeadings(true) });
    Pad.command({ id: 'live.unfoldAll', label: 'Unfold all', menu: 'more', section: 'fold', when: 'md', run: () => foldHeadings(false) });

    // The fold gutter sits in the page's margin, so the words stay level
    // with the title above them (live.css moves the editor left by it).
    function paintMode() {
      container.classList.toggle('lp-gut', Pad.isMarkdown());
      paintVars();
    }
    function paintVars() {
      const li = editor.getLayoutInfo();
      container.style.setProperty('--lp-gut', (Pad.isMarkdown() ? li.contentLeft : 0) + 'px');
      container.style.setProperty('--lp-fs', Pad.fontSize() + 'px');
      container.style.setProperty('--lp-lh', editor.getOption(monaco.editor.EditorOption.lineHeight) + 'px');
      container.style.setProperty('--lp-colw', colWidth() + 'px');
      measureMetrics();
    }
    Pad.options((o, k) => {
      if (k.md) {
        // Live's decorations change the size of letters (hidden syntax,
        // headings, code), which Monaco cannot know from the options: with
        // the Mono writing font it would otherwise place the caret,
        // selections and clicks by counting characters.
        Object.assign(o, { folding: true, showFoldingControls: 'mouseover', foldingHighlight: false,
          links: false, hover: { enabled: true, delay: 500, sticky: true, above: false }, disableMonospaceOptimizations: true });
      } else {
        // Code keeps Monaco's own defaults (a note may have changed them).
        Object.assign(o, { showFoldingControls: 'mouseover', foldingHighlight: true, links: true,
          hover: { enabled: true, delay: 300, sticky: true, above: true }, disableMonospaceOptimizations: false });
      }
    });
    paintMode();

    // ------------------------------------------------------ go to heading
    function sectionEnd(info, k) {
      const hs = info.headings, h = hs[k];
      let end = info.lines.length;
      for (let j = k + 1; j < hs.length; j++) if (hs[j].level <= h.level) { end = hs[j].line - 1; break; }
      while (end > h.line && info.lines[end - 1].kind === 'blank') end--;
      return end;
    }
    monaco.languages.registerDocumentSymbolProvider('markdown', {
      displayName: 'Headings',
      provideDocumentSymbols(m) {
        const info = Core.scan(m.getValue());
        const root = [], stack = [];
        info.headings.forEach((h, k) => {
          const end = sectionEnd(info, k);
          const sym = {
            name: h.plain || h.text || 'Untitled', detail: '', kind: monaco.languages.SymbolKind.String, tags: [],
            range: new monaco.Range(h.line, 1, end, m.getLineMaxColumn(end)),
            selectionRange: new monaco.Range(h.line, 1, h.line, m.getLineMaxColumn(h.line)), children: [],
          };
          while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
          (stack.length ? stack[stack.length - 1].sym.children : root).push(sym);
          stack.push({ level: h.level, sym });
        });
        return root;
      },
    });

    // -------------------------------------------------------- following links
    function openUrl(url) {
      const r = R();
      const safe = r ? r.safeUrl(url) : (/^(https?:|mailto:)/i.test(url) ? url : '');
      if (!safe) { Pad.toast('That link can’t be opened'); return; }
      if (safe[0] === '#') { let h = safe.slice(1); try { h = decodeURIComponent(h); } catch (e) { /* as written */ } revealHeading(h, ''); return; }
      window.open(safe, '_blank', 'noopener');
    }
    function revealLine(line, col) {
      if (!line) return false;
      editor.setPosition({ lineNumber: line, column: col || 1 });
      editor.revealLineNearTop(line, monaco.editor.ScrollType.Smooth);
      editor.focus();
      return true;
    }
    function revealHeading(heading, block, quiet) {
      const text = model().getValue();
      const line = block ? Core.findBlockLine(text, block) : Core.findHeadingLine(text, heading);
      if (!revealLine(line) && !quiet) Pad.toast(block ? 'No block ^' + block + ' in this note' : 'No heading “' + heading + '” in this note');
    }
    function followNote(d, heading, block) {
      const cur = Pad.doc();
      if (cur && cur.id === d.id) { if (heading || block) revealHeading(heading, block); return; }
      pendingHeading = heading || block ? { id: d.id, heading, block, until: Date.now() + 2500 } : null;
      Pad.openDoc(d.id);
    }
    async function createNote(title, open) {
      const name = String(title || '').trim();
      if (!name) return;
      try {
        const cur = Pad.doc();
        const d = await Pad.createDoc({ title: name, content: '', folder: (cur && cur.folder) || '', language: 'markdown' });
        if (open) Pad.openDoc(d.id);
        else Pad.toast('Made a note called “' + name + '”');
      } catch (e) { Pad.toast('Could not make that note'); }
    }
    function offerCreate(name, ev) {
      const r = chip.getBoundingClientRect();
      const x = ev ? ev.clientX : r.left, y = ev ? ev.clientY + 10 : r.bottom + 4;
      // The menu escapes its labels itself.
      Pad.menu([['Make a note called “' + name + '”', () => createNote(name, true)]], x, y, null, 'New note');
    }
    function searchTag(tag) {
      Pad.setSide(true);
      const f = document.getElementById('filter');
      if (!f) return;
      f.value = '#' + tag;
      f.dispatchEvent(new Event('input', { bubbles: true }));
      f.focus();
    }
    // What ⌘-click (and the chip's Open) does with the span under it.
    function follow(x, ev) {
      const d = x.data || {};
      switch (x.type) {
        case 'link': case 'autolink': case 'image': openUrl(d.url); return;
        case 'wikilink': case 'embed': {
          if (x.type === 'embed' && isImageName(d.target)) { const u = embedImageUrl(d.target); if (u) window.open(u, '_blank', 'noopener'); return; }
          if (!d.target) { revealHeading(d.heading, d.block); return; }
          const doc = resolveDoc(d.target);
          if (doc) followNote(doc, d.heading, d.block); else offerCreate(d.target, ev);
          return;
        }
        case 'footref': {
          const info = scanNow(), line = info.footnotes[d.id];
          if (line) revealLine(line, (info.lines[line - 1].markEnd || 0) + 1);
          else Pad.toast('No footnote [^' + d.id + '] in this note');
          return;
        }
        case 'tag': searchTag(d.tag); return;
        default:
      }
    }
    const FOLLOW = ['link', 'autolink', 'wikilink', 'embed', 'image', 'footref', 'tag'];
    const META = (e) => (IS_MAC ? e.metaKey : e.ctrlKey);

    // Clicks that must not move the caret (a checkbox, a callout's fold
    // chevron) and ⌘-clicks on links: caught before Monaco sees them.
    function onPress(e) {
      if (e.button !== 0 || !Pad.isMarkdown()) return;
      const el = e.target;
      if (!el || !el.closest || !el.closest('.view-lines')) return;
      const at = () => { const t = editor.getTargetAtClientPoint(e.clientX, e.clientY); return t && t.position ? t : null; };
      if (on && el.closest('.lp-cbr')) {
        stop(e);
        const t = e.type === 'pointerdown' && at();
        if (t) toggleTask(t.position.lineNumber);
        return;
      }
      if (on && el.closest('.lp-co-fold')) {
        stop(e);
        const t = e.type === 'pointerdown' && at();
        if (t) toggleFoldAt(t.position.lineNumber);
        return;
      }
      if (!META(e) || e.shiftKey || e.altKey) return;
      const t = at();
      if (!t || t.type !== MT.CONTENT_TEXT) return;
      const x = spanAt(t.position.lineNumber, t.position.column - 1, FOLLOW, 'click');
      if (!x) return;
      stop(e);
      if (e.type === 'pointerdown') follow(x, e);
    }
    function stop(e) { e.preventDefault(); e.stopPropagation(); }
    container.addEventListener('pointerdown', onPress, true);
    container.addEventListener('mousedown', onPress, true);
    // Holding ⌘ shows which words can be followed.
    const metaClass = (e) => container.classList.toggle('lp-meta', !!(e && e.key !== undefined && META(e)));
    addEventListener('keydown', metaClass, true);
    addEventListener('keyup', metaClass, true);
    addEventListener('blur', () => container.classList.remove('lp-meta'));
    container.addEventListener('mousemove', (e) => { if (container.classList.contains('lp-meta') !== META(e)) metaClass(Object.assign({ key: '' }, { metaKey: e.metaKey, ctrlKey: e.ctrlKey })); });

    // [ ] ↔ [x] as one undoable edit; the caret stays where it was.
    function toggleTask(L) {
      const m = model();
      if (L < 1 || L > m.getLineCount()) return false;
      const li = Core.scan(m.getLineContent(L)).lines[0];
      const info = li.kind === 'list' ? li.list : (li.kind === 'quote' ? li.list : null);
      if (!info || !info.task) return false;
      const col = info.taskStart + 2;          // the status character, 1-based
      editor.pushUndoStop();
      editor.executeEdits('live', [{ range: new monaco.Range(L, col, L, col + 1), text: info.status === ' ' ? 'x' : ' ' }], editor.getSelections());
      editor.pushUndoStop();
      return true;
    }

    // --------------------------------------------------------------- chip
    // Google Docs' link chip: where a link goes, and Open · Copy · Remove.
    let chipShown = false, chipKey = null, chipDismissed = null, chipSpan = null, chipLine = 0, chipText = '';
    const chipBox = document.createElement('div');
    chipBox.className = 'lp-chip-w';
    const chip = document.createElement('div');
    chip.className = 'lp-chip';
    chip.setAttribute('role', 'toolbar');
    chip.setAttribute('aria-label', 'Link');
    chipBox.appendChild(chip);
    const chipWidget = {
      getId: () => 'lp.chip', getDomNode: () => chipBox, suppressMouseDown: true,
      getPosition: () => (chipShown && chipSpan ? { position: { lineNumber: chipLine, column: chipSpan.from + 1 }, preference: [CW.BELOW, CW.ABOVE] } : null),
    };
    editor.addContentWidget(chipWidget);
    chip.addEventListener('mousedown', (e) => e.preventDefault());
    chip.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-a]');
      if (!b || !chipSpan) return;
      const x = chipSpan, L = chipLine;
      if (b.dataset.a === 'open') follow(x, null);
      else if (b.dataset.a === 'copy') copyText(linkTarget(x)).then((ok) => Pad.toast(ok ? 'Link copied' : 'Could not copy it'));
      else if (b.dataset.a === 'remove') removeLink(x, L);
      if (b.dataset.a !== 'open') editor.focus();
    });
    const linkTarget = (x) => (x.type === 'wikilink'
      ? '[[' + (x.data.target || '') + (x.data.heading ? '#' + x.data.heading : '') + (x.data.block ? '#^' + x.data.block : '') + ']]'
      : String(x.data.url || ''));
    // The link goes, its words stay.
    function removeLink(x, L) {
      const t = model().getLineContent(L);
      if (t.slice(x.from, x.to) !== chipText) return;
      let text;
      if (x.type === 'link' || x.type === 'autolink') text = t.slice(x.inner[0], x.inner[1]);
      else if (x.type === 'wikilink') text = x.data.alias || t.slice(x.inner[0], x.inner[1]).replace(/\\?\|.*$/, '');
      else return;
      const end = x.from + 1 + text.length;
      editor.pushUndoStop();
      editor.executeEdits('live', [{ range: new monaco.Range(L, x.from + 1, L, x.to + 1), text }], [new monaco.Selection(L, end, L, end)]);
      editor.pushUndoStop();
      hideChip();
    }
    function updateChip(info) {
      const sel = editor.getSelection();
      if (!on || !info || !sel || !sel.isEmpty() || !editor.hasTextFocus() || editor.getSelections().length > 1) { hideChip(); return; }
      const L = sel.startLineNumber;
      const x = spanAt(L, sel.startColumn - 1, ['link', 'autolink', 'wikilink'], 'caret');
      if (!x) { chipDismissed = null; hideChip(); return; }
      const t = info.lines[L - 1].text;
      const key = L + ':' + x.from + ':' + t.slice(x.from, x.to) + ':' + docsVer;
      if (key === chipDismissed) { hideChip(); return; }
      if (chipShown && key === chipKey) return;
      chipKey = key; chipSpan = x; chipLine = L; chipText = t.slice(x.from, x.to);
      chip.innerHTML = chipHtml(x);
      chipShown = true;
      editor.layoutContentWidget(chipWidget);
    }
    function hideChip() {
      if (!chipShown) return;
      chipShown = false; chipKey = null; chipSpan = null;
      editor.layoutContentWidget(chipWidget);
    }
    function chipHtml(x) {
      const d = x.data || {};
      let icon = ICON.link, dest = '', full = '', canRemove = true, create = false;
      if (x.type === 'wikilink') {
        icon = ICON.note;
        if (!d.target) dest = 'This note › ' + (d.heading || '^' + d.block);
        else {
          const doc = resolveDoc(d.target);
          const sub = d.heading ? ' › ' + d.heading : d.block ? ' › ^' + d.block : '';
          dest = doc ? (doc.title || d.target) + sub : 'No note called “' + d.target + '”';
          create = !doc;
        }
        full = dest;
      } else {
        const url = String(d.url || '');
        full = url;
        if (/^mailto:/i.test(url)) dest = url.slice(7);
        else if (url[0] === '#') dest = 'This note › ' + url.slice(1);
        else if (/^\/assets\//.test(url)) dest = url.split('/').pop();
        else { try { const u = new URL(url); dest = u.hostname.replace(/^www\./, '') + (u.pathname.length > 1 ? u.pathname : ''); } catch (e) { dest = url; } }
        if (x.type === 'autolink' && x.open[1] === x.open[0]) canRemove = false;
      }
      return '<span class="lp-chip-dest" title="' + esc(full) + '">' + icon + '<span>' + esc(dest) + '</span></span>'
        + '<button type="button" data-a="open" title="' + (IS_MAC ? '⌘' : 'Ctrl') + '-click opens it too">' + (create ? ICON.plus + 'Create' : ICON.open + 'Open') + '</button>'
        + '<button type="button" data-a="copy">' + ICON.copy + 'Copy</button>'
        + (canRemove ? '<button type="button" data-a="remove">' + ICON.unlink + 'Remove link</button>' : '');
    }
    // Esc that closes the chip is taken (the pad leaves full screen only on
    // an Esc nothing else used).
    editor.onKeyDown((e) => { if (chipShown && e.keyCode === monaco.KeyCode.Escape) { chipDismissed = chipKey; hideChip(); e.preventDefault(); } });
    editor.onDidBlurEditorText(() => setTimeout(() => { if (!editor.hasTextFocus()) hideChip(); }, 0));
    editor.onDidFocusEditorText(() => { if (on) schedule(); });

    // ------------------------------------------------------------- hovers
    const mdEsc = (s) => String(s).replace(/[\\`*_{}[\]()#+\-.!|<>~=$]/g, '\\$&');
    monaco.languages.registerHoverProvider('markdown', {
      async provideHover(m, pos) {
        if (!Pad.isMarkdown()) return null;
        const x = spanAt(pos.lineNumber, pos.column - 1, ['wikilink', 'embed', 'footref', 'link', 'autolink', 'image'], 'hover');
        if (!x) return null;
        // The chip under it already says where this link goes.
        if (chipShown && chipSpan && chipLine === pos.lineNumber && chipSpan.from === x.from) return null;
        const range = new monaco.Range(pos.lineNumber, x.from + 1, pos.lineNumber, x.to + 1);
        const d = x.data || {};
        const key = IS_MAC ? '⌘' : 'Ctrl';
        const hint = { value: '*' + key + '-click to open*' };
        if (x.type === 'footref') {
          const info = scanNow(), line = info.footnotes[d.id];
          if (!line) return { range, contents: [{ value: 'No footnote \\[^' + mdEsc(d.id) + '\\] in this note' }] };
          const li = info.lines[line - 1];
          return { range, contents: [{ value: mdEsc(li.text.slice(li.markEnd || 0)) || '*(empty)*' }] };
        }
        if (x.type === 'link' || x.type === 'autolink' || x.type === 'image') return { range, contents: [{ value: mdEsc(d.url || '') }, hint] };
        if (x.type === 'embed' && isImageName(d.target)) return { range, contents: [{ value: mdEsc(d.target) }] };
        if (!d.target) return { range, contents: [{ value: 'This note › ' + mdEsc(d.heading || '^' + d.block) }, hint] };
        const doc = resolveDoc(d.target);
        if (!doc) return { range, contents: [{ value: 'No note called “' + mdEsc(d.target) + '”' }, { value: '*' + key + '-click to make it*' }] };
        try {
          let sec = sectionOf(await docText(doc), d.heading, d.block);
          if (sec == null) sec = '';
          const lines = sec.split('\n');
          while (lines.length && !lines[0].trim()) lines.shift();
          // The note's own "# Title" would only repeat the bold title above.
          if (lines.length && !d.heading && Core.plain(lines[0].replace(/^#{1,6}\s+/, '')).trim().toLowerCase() === String(doc.title).trim().toLowerCase() && /^#{1,6}\s/.test(lines[0])) {
            lines.shift();
            while (lines.length && !lines[0].trim()) lines.shift();
          }
          let body = lines.slice(0, 20).join('\n').trim();
          if (lines.length > 20) body += '\n\n…';
          return { range, contents: [{ value: '**' + mdEsc(doc.title) + '**' }, { value: body || '*Empty note*' }, hint] };
        } catch (e) {
          return { range, contents: [{ value: '**' + mdEsc(doc.title) + '**' }] };
        }
      },
    });

    // A small handle for the other modules and for checks.
    window.PadLive = {
      active: () => on,
      // Blocks shown rendered in place of their source right now.
      shut: () => closed.map((b) => ({ kind: b.kind, start: b.start, end: b.end, parked: !!b.parked })),
      // Where (line, column) is drawn, as a y in the editor's scroll
      // coordinates (those of editor.getTopForLineNumber): in a block shown
      // rendered, its zone's top plus a table row's offset. Pad.emit('blocks')
      // says when that may have changed (blocks shut or opened, or resized).
      topFor: (line, column) => topFor(line, column),
      refresh: () => { cache.ver = -1; schedule(); },
      stats: () => Object.assign({}, stats),
      // Builds every line again now, for timing: { ms, scanMs, lines }.
      measure() {
        if (!on) return null;
        groups.forEach((g) => { if (g) { orphans.push(...g.ids); g.zones.forEach(poolZone); } });
        groups = new Array(model().getLineCount()).fill(null);
        cache.ver = -1;
        refresh();
        return { ms: stats.last, scanMs: stats.scan, lines: stats.lines };
      },
      toggleTask, setImageWidth,
    };
    schedule();
  });
})();
