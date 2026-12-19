// Spelling — a soft wavy line under words the dictionary does not know, in
// Markdown notes, and a right-click menu to put them right (as in Google
// Docs): a few suggestions, Add to dictionary, Ignore.
//
// Monaco paints its own text, so the browser's spellchecker never sees it.
// In the app, the preload hands over the same dictionary (window.tn.spell,
// or the app window's when the pad is its Doc tab); in a plain browser there
// is none, and this does nothing at all.
(function () {
  'use strict';

  // ------------------------------------------------------- the words of a note
  // Pure, so the harness can test it (window.SpellCore): which words of a
  // line are prose worth checking. Code, URLs, link and wikilink targets,
  // tags, math, HTML tags and the like are not; nor are words with digits,
  // short ALLCAPS (API, NASA) or mixed case (iPhone, JavaScript, PDFs).

  // Lines with no prose on them at all.
  const SKIP_LINE = new Set(['blank', 'fence', 'code', 'math', 'mathfence', 'front', 'comment', 'hr']);
  // Spans whose whole text is not prose. (sup and sub hold ordinals,
  // exponents and footnote marks: "4<sup>th</sup>" would flag "th".)
  const SKIP_SPAN = new Set(['code', 'math', 'autolink', 'tag', 'footref', 'html', 'comment', 'blockid',
    'embed', 'image', 'escape', 'kbd', 'sup', 'sub']);
  // A link's "](url)" is a URL rather than a marker: it ends the word.
  const SPLIT_CLOSE = new Set(['link']);
  // Characters that make a whole run of text code, a path, an address or a
  // handle rather than words: snake_case, a/b, me@x.com, x=1, C#, C++, AT&T.
  const CODE_CHARS = /[@/\\_=<>{}|$#&*+[\]^~`]|\(\)/;
  // a.b or a:b between letters or digits: x.com, e.g, file.txt, 10:30.
  const JOINED = /[\p{L}\p{N}][.:][\p{L}\p{N}]/u;
  // Letters (with their accents) and digits; apostrophes only inside a word.
  const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
  // Scripts written without spaces between words: no way to split them here.
  const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
  const MAX_WORD = 48;

  // Is this word worth asking the dictionary about?
  function checkable(word) {
    const n = [...word].length;
    if (n < 2 || n > MAX_WORD) return false;
    if (/\p{N}/u.test(word) || UNSPACED.test(word)) return false;
    const upper = word.toUpperCase(), cased = upper !== word.toLowerCase();
    if (cased && word === upper) return word.replace(/[^\p{L}]/gu, '').length > 5;  // NASA, API's: left alone
    return !/\p{Lu}/u.test([...word].slice(1).join(''));                // iPhone, McDonald, PDFs: names
  }
  // A run of text (no spaces) that is code or an address as a whole.
  const codeLike = (chunk) => CODE_CHARS.test(chunk) || JOINED.test(chunk) || /^www\./i.test(chunk);

  // Where a line's prose starts and ends, by what kind of line it is;
  // null when there is nothing on it to check.
  function proseRange(scan, lineNo) {
    const info = scan.lines[lineNo - 1];
    if (!info || SKIP_LINE.has(info.kind)) return null;
    const len = info.text.length;
    switch (info.kind) {
      case 'heading': return [info.markEnd || 0, info.textEnd != null ? info.textEnd : len];
      case 'list': return [info.list.contentStart, len];
      case 'footdef': return [info.markEnd || 0, len];
      case 'table': return info.row === 'sep' ? null : [0, len];
      case 'quote': {
        if (info.inCode) return null;
        let from = info.list ? info.list.contentStart : info.markEnd || 0;
        const c = info.callout != null && scan.callouts[info.callout];
        if (c && c.start === lineNo && c.titleStart != null) from = Math.max(from, c.titleStart);  // past [!type]
        return [from, len];
      }
      default: return [0, len];
    }
  }

  // A line as it reads: `flat`, its prose with markers taken out and
  // skipped text as spaces, and `cols`, the line's column for each
  // character of it. A word runs across formatting markers ("**H**ello" is
  // one word); anything skipped splits words.
  function flatten(scan, lineNo) {
    const range = proseRange(scan, lineNo);
    if (!range || range[1] <= range[0]) return null;
    const [start, end] = range;
    const text = scan.lines[lineNo - 1].text;
    // Per column: 0 keep, 1 drop (a marker, no width), 2 split (a space).
    const how = new Uint8Array(text.length);
    const mark = (a, b, v) => { for (let i = Math.max(a, 0); i < Math.min(b, text.length); i++) if (how[i] < v) how[i] = v; };
    for (const s of window.MdCore.inline(text)) {
      if (s.to <= start || s.from >= end) continue;
      if (SKIP_SPAN.has(s.type) || (s.type === 'wikilink' && !(s.data && s.data.alias))) { mark(s.from, s.to, 2); continue; }
      mark(s.open[0], s.open[1], 1);
      mark(s.close[0], s.close[1], SPLIT_CLOSE.has(s.type) ? 2 : 1);
    }
    if (scan.lines[lineNo - 1].kind === 'table') for (let i = 0; i < text.length; i++) if (text[i] === '|') how[i] = 2;
    let flat = '';
    const cols = [];
    for (let i = start; i < end; i++) {
      if (how[i] === 1) continue;
      flat += how[i] === 2 ? ' ' : text[i];
      cols.push(i);
    }
    return { flat, cols };
  }

  // The words on one line: [{ word, from, to }], columns 0-based in the
  // line, `to` exclusive (markers inside a word are inside its range).
  function lineWords(scan, lineNo) {
    const f = flatten(scan, lineNo);
    if (!f) return [];
    const out = [];
    const chunks = /\S+/g;
    for (let m; (m = chunks.exec(f.flat));) {
      if (codeLike(m[0])) continue;
      WORD.lastIndex = 0;
      for (let w; (w = WORD.exec(m[0]));) {
        if (!checkable(w[0])) continue;
        const a = m.index + w.index, b = a + w[0].length;
        out.push({ word: w[0], from: f.cols[a], to: f.cols[b - 1] + 1 });
      }
    }
    return out;
  }
  // The line's column for each character of a word lineWords found.
  function wordCols(scan, lineNo, w) {
    const f = flatten(scan, lineNo), a = f ? f.cols.indexOf(w.from) : -1;
    return a < 0 ? null : f.cols.slice(a, a + w.word.length);
  }
  // The smallest edits that turn a word into a suggestion: only the letters
  // that differ change, and every marker stays where it is ("**H**elo" →
  // "**H**ello"), so highlights and comments on the word stay put too.
  // [{ from, to, text }] in line columns, left to right. When the letters
  // that differ sit between markers, the new ones go in the longest run of
  // them and the other runs are removed.
  function fixEdit(word, cols, s) {
    const n = word.length;
    let p = 0;
    while (p < n && p < s.length && word[p] === s[p]) p++;
    let q = 0;
    while (q < n - p && q < s.length - p && word[n - 1 - q] === s[s.length - 1 - q]) q++;
    const text = s.slice(p, s.length - q);
    if (p === n - q) { const at = p > 0 ? cols[p - 1] + 1 : cols[0]; return [{ from: at, to: at, text }]; }
    const runs = [];
    for (let i = p; i < n - q; i++) {
      const last = runs[runs.length - 1];
      if (last && last.to === cols[i]) last.to++;
      else runs.push({ from: cols[i], to: cols[i] + 1, text: '' });
    }
    runs.reduce((best, r) => (r.to - r.from > best.to - best.from ? r : best)).text = text;
    return runs;
  }

  // Every word of a note, for tests: [{ line, word, from, to }].
  function words(text) {
    if (!window.MdCore) return [];
    const scan = window.MdCore.scan(String(text == null ? '' : text));
    const out = [];
    for (let ln = 1; ln <= scan.lines.length; ln++) lineWords(scan, ln).forEach((w) => out.push(Object.assign({ line: ln }, w)));
    return out;
  }

  // refresh() checks the screen again now (set once the editor exists).
  const SpellCore = window.SpellCore = { checkable, codeLike, proseRange, flatten, lineWords, wordCols, fixEdit, words, refresh() {} };

  if (!window.Pad) return;

  // ------------------------------------------------------------- in the pad
  Pad.ready((Pad) => {
    const editor = Pad.editor, monaco = Pad.monaco;
    const model = () => editor.getModel();
    const deco = editor.createDecorationsCollection();
    const DECO = {
      description: 'spell', inlineClassName: 'sp-bad',
      stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
    };
    const known = new Map();          // word → misspelled? as the dictionary answered
    const IGNORE_KEY = 'pad.spell.ignored';
    const ignored = new Set();        // lower case: Ignore, and Add to dictionary, for this session
    try { JSON.parse(sessionStorage.getItem(IGNORE_KEY) || '[]').forEach((w) => ignored.add(String(w))); } catch {}
    const isIgnored = (w) => ignored.has(w.toLowerCase());
    let reading = false;              // the reading view is on (views emits 'mode')
    let typing = false;               // the caret is where the last edit was typed
    let selfEdit = false;             // a fix from the menu is not typing
    let timer = 0, frame = 0;
    let scanned = { ver: '', scan: null };

    // The app's dictionary, through the preload: this window's, or the app
    // window's when the pad is its Doc tab. Looked up each time, as cheap.
    function bridge() {
      for (const w of [window, window.parent]) {
        try {
          const s = w && w.tn && w.tn.spell;
          if (s && typeof s.misspelled === 'function') return s;
        } catch {}                    // a parent from another origin
      }
      return null;
    }
    const active = () => !!(window.MdCore && bridge() && Pad.isMarkdown() && Pad.setting('spell') === 'on' && !reading);

    // With no dictionary (a plain browser) the Spelling switch in the Aa
    // panel would do nothing, so it is not shown.
    function paintSwitch() {
      const label = document.getElementById('spellL');
      const row = label && label.closest('.pop-row');
      if (row) row.style.display = bridge() ? '' : 'none';
    }

    function scanNow() {
      const ver = model().id + ':' + model().getVersionId();
      if (scanned.ver !== ver) scanned = { ver, scan: window.MdCore.scan(model().getValue()) };
      return scanned.scan;
    }
    // The lines worth looking at: those on screen, and 50 either side.
    function region() {
      const n = model().getLineCount();
      const vr = editor.getVisibleRanges();
      if (!vr.length) return [1, Math.min(n, 100)];
      return [Math.max(1, vr[0].startLineNumber - 50), Math.min(n, vr[vr.length - 1].endLineNumber + 50)];
    }
    // A line's words only change with its text, its kind and where its
    // prose starts, so a keystroke re-reads one line, not the whole screen.
    const byLine = new Map();
    function wordsOf(scan, ln) {
      const info = scan.lines[ln - 1], range = proseRange(scan, ln);
      if (!range) return [];
      const key = info.kind + ':' + range + '\u0000' + info.text;
      let ws = byLine.get(key);
      if (!ws) {
        if (byLine.size > 4000) byLine.clear();
        byLine.set(key, ws = lineWords(scan, ln));
      }
      return ws;
    }
    function wordsOnScreen() {
      const scan = scanNow(), [a, b] = region(), out = [];
      for (let ln = a; ln <= b; ln++) for (const w of wordsOf(scan, ln)) out.push({ word: w.word, from: w.from, to: w.to, ln });
      return out;
    }

    // Underline what the dictionary called wrong, except the word being
    // typed (it is not finished yet) and anything ignored.
    function paint(list) {
      if (!active()) { if (deco.length) deco.clear(); return; }
      const at = typing ? editor.getPosition() : null;
      const ranges = [];
      for (const w of list || wordsOnScreen()) {
        if (known.get(w.word) !== true || isIgnored(w.word)) continue;
        if (at && at.lineNumber === w.ln && at.column - 1 >= w.from && at.column - 1 <= w.to) continue;
        ranges.push(new monaco.Range(w.ln, w.from + 1, w.ln, w.to + 1));
      }
      // The same as is there already: leave Monaco be.
      const now = deco.getRanges();
      if (now.length === ranges.length && now.every((r, i) => r.equalsRange(ranges[i]))) return;
      deco.set(ranges.map((range) => ({ range, options: DECO })));
    }
    function paintSoon() {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; paint(); });
    }

    // Ask about the words not seen before. An unknown word can take the
    // dictionary a millisecond or more, so a long note goes in slices of
    // about 10 ms, painting as it goes.
    function pass() {
      timer = 0;
      paintSwitch();
      if (!active()) { if (deco.length) deco.clear(); return; }
      const list = wordsOnScreen();
      const todo = [...new Set(list.filter((w) => !known.has(w.word) && !isIgnored(w.word)).map((w) => w.word))];
      if (todo.length) {
        const sp = bridge(), t0 = performance.now();
        let i = 0;
        try {
          while (i < todo.length && performance.now() - t0 < 10) {
            const batch = todo.slice(i, i + 4);
            const bad = new Set(sp.misspelled(batch) || []);
            batch.forEach((w) => known.set(w, bad.has(w)));
            i += batch.length;
          }
        } catch { return; }           // the app window went away: leave things be
        if (known.size > 50000) known.clear();
        if (i < todo.length) timer = setTimeout(pass, 16);
      }
      paint(list);
    }
    function checkSoon(ms) {
      clearTimeout(timer);
      timer = setTimeout(pass, ms);
    }
    SpellCore.refresh = () => checkSoon(0);

    editor.onDidChangeModelContent((e) => {
      typing = !selfEdit && !e.isFlush && !e.isUndoing && !e.isRedoing;
      paintSoon();
      checkSoon(400);
    });
    // Moving the caret away (a click, an arrow key) finishes the word.
    editor.onDidChangeCursorPosition((e) => {
      if (typing && e.reason === monaco.editor.CursorChangeReason.Explicit) { typing = false; paintSoon(); }
    });
    editor.onDidBlurEditorText(() => { if (typing) { typing = false; paintSoon(); } });
    editor.onDidScrollChange((e) => { if (e.scrollTopChanged) checkSoon(150); });
    editor.onDidLayoutChange(() => checkSoon(150));
    Pad.on('open', () => { typing = false; deco.clear(); checkSoon(60); });
    Pad.on('lang', () => checkSoon(0));
    Pad.on('setting', (name) => { if (name === 'spell') checkSoon(0); });
    Pad.on('mode', (on) => { reading = !!on; checkSoon(0); });

    // ------------------------------------------------------------ the menu
    // The underlined word at a position: its range as it is now, the text
    // there (`raw`, markers and all) and the word as it reads.
    function flaggedAt(pos) {
      if (!pos || !deco.length) return null;
      const r = deco.getRanges().find((x) => x.containsPosition(pos));
      if (!r || r.startLineNumber !== r.endLineNumber) return null;
      const scan = scanNow(), ln = r.startLineNumber;
      const w = wordsOf(scan, ln).find((x) => x.from === r.startColumn - 1 && x.to === r.endColumn - 1);
      const cols = w && wordCols(scan, ln, w);
      // Not the word it was (the line changed since): the editor's menu instead.
      return cols ? { range: r, raw: model().getValueInRange(r), word: w.word, cols } : null;
    }
    function openMenu(hit, x, y) {
      let sugg = [];
      try { sugg = bridge().suggest(hit.word) || []; } catch {}
      sugg = [...new Set(sugg)].filter((s) => typeof s === 'string' && s && s !== hit.word).slice(0, 5);
      const items = sugg.map((s) => [s, () => replace(hit, s), '', 'sp-sugg']);
      if (items.length) items.push(null);
      items.push(['Add to dictionary', () => addWord(hit.word)]);
      items.push(['Ignore', () => ignore(hit.word)]);
      Pad.menu(items, x, y, { focus: () => editor.focus() }, 'Spelling', sugg.length ? null : 'No suggestions');
    }
    // One undoable edit, only if the word is still there, and the caret
    // left at the end of the word.
    function replace(hit, s) {
      const r = hit.range, ln = r.startLineNumber;
      if (model().getValueInRange(r) !== hit.raw) return;
      const edits = fixEdit(hit.word, hit.cols, s);
      const end = edits.reduce((c, x) => c + x.text.length - (x.to - x.from), r.endColumn);
      selfEdit = true;
      try {
        editor.pushUndoStop();
        editor.executeEdits('spell', edits.map((x) => ({ range: new monaco.Range(ln, x.from + 1, ln, x.to + 1), text: x.text })),
          [new monaco.Selection(ln, end, ln, end)]);
        editor.pushUndoStop();
      } finally { selfEdit = false; }
      editor.focus();
    }
    function ignore(word) {
      ignored.add(word.toLowerCase());
      try { sessionStorage.setItem(IGNORE_KEY, JSON.stringify([...ignored].slice(-2000))); } catch {}
      paint();
      editor.focus();
    }
    // Into the app's dictionary for good. Ignored here at once, so the line
    // goes away whatever the dictionary takes to answer.
    function addWord(word) {
      ignore(word);
      const said = (ok) => { if (ok !== true) Pad.toast('Could not add “' + word + '” to the dictionary. It is ignored for now.'); };
      try {
        const sp = bridge();
        Promise.resolve(sp && sp.add(word)).then(said, () => said(false));
      } catch { said(false); }
    }

    // A right-click (or Control-click) on an underlined word opens this
    // menu instead of the editor's; anywhere else, the editor's own.
    const host = editor.getContainerDomNode();
    host.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented || !active() || !(e.target instanceof Element) || !e.target.closest('.sp-bad')) return;
      const t = editor.getTargetAtClientPoint(e.clientX, e.clientY);
      const hit = t && t.type === monaco.editor.MouseTargetType.CONTENT_TEXT && flaggedAt(t.position);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      openMenu(hit, e.clientX, e.clientY);
    }, true);
    // The menu key, or Shift+F10, with the caret in an underlined word.
    host.addEventListener('keydown', (e) => {
      const menuKey = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !e.metaKey && !e.altKey && !e.ctrlKey);
      if (!menuKey || e.defaultPrevented || !active() || !editor.hasTextFocus()) return;
      const sel = editor.getSelection(), hit = sel && sel.isEmpty() && flaggedAt(sel.getPosition());
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      const p = editor.getScrolledVisiblePosition(hit.range.getStartPosition());
      const box = editor.getDomNode().getBoundingClientRect();
      openMenu(hit, box.left + p.left, box.top + p.top + p.height + 4);
    }, true);

    paintSwitch();
    checkSoon(60);
  });
})();
