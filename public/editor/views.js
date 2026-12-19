/*
 * views — the ways of looking at a note, and of getting between notes.
 *
 * Reading view (⌘E), the outline and backlinks in the left margin, version
 * history with a line diff and Restore, the word count, export (Markdown,
 * a web page, print / PDF, rich copy) and import, the keyboard shortcuts
 * dialog (⌘/), the quick switcher (⌘O), back and forward between notes,
 * Today's note and new notes from a template.
 *
 * Everything that changes how a note looks is for Markdown notes; a code
 * doc keeps the editor as it was. It reaches the page only through
 * window.Pad (see pad.html), and puts its own elements next to the pad's,
 * never inside Monaco.
 */
(function () {
  'use strict';
  if (!window.Pad) return;

  Pad.ready((Pad) => {
    const editor = Pad.editor, monaco = Pad.monaco;
    const K = monaco.KeyMod, C = monaco.KeyCode;
    const $ = (id) => document.getElementById(id);
    const esc = Pad.esc;
    const Core = window.MdCore, Render = window.MdRender;
    if (!Core || !Render) { console.error('[views] needs md-core and md-render'); return; }
    const model = () => editor.getModel();
    const textNow = () => editor.getValue();
    const isMd = () => Pad.isMarkdown();
    const isProse = () => Pad.isProse();
    const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const darkMode = () => document.documentElement.dataset.mode === 'dark';
    const themeId = () => document.documentElement.dataset.theme || 'light';
    function make(tag, cls, html) {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (html != null) e.innerHTML = html;
      return e;
    }
    const docTitle = (d) => (d && d.title) || 'Untitled';
    const nf = (n) => Number(n || 0).toLocaleString();
    // A cache that forgets its oldest entries past `max`.
    const remember = (map, key, value, max) => {
      map.delete(key);
      map.set(key, value);
      if (map.size > max) map.delete(map.keys().next().value);
      return value;
    };

    const ICON = {
      edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 19.5h4l10-10a2.1 2.1 0 0 0-3-3l-10 10z"/><path d="m13.5 8.5 3 3"/></svg>',
      copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></svg>',
      check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
      close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
      restore: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.3-5.4"/><path d="M4.5 4.5v4.2h4.2"/></svg>',
      search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/></svg>',
      doc: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.8h5.3l3 3v9.4H4z"/><path d="M9.2 1.8v3.1h3.1"/></svg>',
      plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
      template: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M2.5 6h11M6 6v7.5"/></svg>',
    };

    // ------------------------------------------------------------ the notes
    // [[Name]] finds a note by its title, case aside; "Folder/Name" works too.
    function findDoc(name) {
      const n = String(name || '').trim().replace(/\.md$/i, '').toLowerCase();
      if (!n) return null;
      const all = Pad.docs();
      // (A title with # | [ ] in it is linked with those as spaces: see edit.)
      const linkForm = (t) => String(t || '').replace(/[#|[\]]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      return all.find((d) => docTitle(d).toLowerCase() === n)
        || all.find((d) => ((d.folder ? d.folder + '/' : '') + docTitle(d)).toLowerCase() === n)
        || all.find((d) => linkForm(docTitle(d)) === linkForm(n)) || null;
    }
    const resolveLink = (name) => { const d = findDoc(name); return d ? { id: d.id, title: docTitle(d) } : null; };

    // Other notes' text, fetched when an embed or a backlink needs it, and
    // kept until the note changes (its updatedAt) or a minute has passed.
    const bodies = new Map();
    async function bodyOf(id, updatedAt) {
      const c = bodies.get(id);
      const meta = Pad.docs().find((d) => d.id === id);
      const stamp = updatedAt != null ? updatedAt : meta && meta.updatedAt;
      if (c && !c.missing && (stamp == null || c.updatedAt === stamp) && Date.now() - c.at < 60e3) return c;
      let r = null;
      try { r = await Pad.api('GET', '/api/documents/' + encodeURIComponent(id)); } catch { r = null; }
      if (!r || r.code !== 200) { remember(bodies, id, { missing: true, at: Date.now() }, 300); return null; }
      const d = r.body.document;
      return remember(bodies, id, { content: d.content || '', title: d.title, updatedAt: d.updatedAt, at: Date.now() }, 300);
    }

    // A heading's section (or a ^block's paragraph) of a note, for an embed.
    function sectionOf(content, heading) {
      if (!heading) return content;
      const lines = content.split(/\r?\n/);
      if (heading[0] === '^') {
        const ln = Core.findBlockLine(content, heading.slice(1));
        if (!ln) return null;
        let s = ln;
        while (s > 1 && lines[s - 2].trim()) s--;
        return lines.slice(s - 1, ln).join('\n');
      }
      const ln = Core.findHeadingLine(content, heading);
      if (!ln) return null;
      const hs = Core.scan(content).headings;
      const h = hs.find((x) => x.line === ln);
      const next = hs.find((x) => x.line > ln && x.level <= (h ? h.level : 6));
      return lines.slice(ln - 1, next ? next.line - 1 : lines.length).join('\n');
    }

    // ------------------------------------------------------------ rendering
    // One way to turn the note into HTML, for the reading view, print and
    // export: MdRender plus what it leaves to its caller — other notes for
    // embeds, KaTeX once loaded, and afterwards code colours and diagrams.
    let embedSeq = 0;
    const isImageName = (t) => /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(t);
    function renderOpts(ctx, o) {
      const opts = {
        resolve: resolveLink,
        checkboxes: o.interactive ? 'interactive' : 'disabled',
        headingIds: true, idPrefix: o.idPrefix || '', sourceLines: !!o.sourceLines,
        marks: o.marks || [],
        math: o.math !== undefined ? o.math : (window.katex ? Render.katexMath : null),
        depth: o.depth || 0,
      };
      opts.embed = (target, heading, depth, x) => embedHtml(ctx, o, target, heading, depth, x || {});
      return opts;
    }
    function embedHtml(ctx, o, target, heading, depth, x) {
      // ![[picture.png]]: one of this note's own uploads.
      if (isImageName(target)) {
        const id = ctx.selfId;
        if (!id || !/^[A-Za-z0-9_.-]+$/.test(target)) return null;
        const src = Render.safeUrl('/assets/' + id + '/' + target, true);
        return src ? '<img class="md-img" src="' + esc(src) + '" alt="' + esc(target) + '" loading="lazy"'
          + (x.width ? ' style="width:' + x.width + 'px"' : '') + '>' : null;
      }
      if (depth > 2) return null;
      const d = findDoc(target);
      if (!d) return '<div class="vw-embed-missing">No note called “' + esc(target) + '”</div>';
      // A note inside itself would never end: a link will do.
      if (d.id === ctx.selfId && !heading) return null;
      const c = d.id === ctx.selfId ? { content: ctx.selfText } : bodies.get(d.id);
      if (!c || (c.missing && Date.now() - c.at > 60e3)) {
        ctx.need.add(d.id);
        return '<div class="vw-embed-wait">Loading “' + esc(docTitle(d)) + '”…</div>';
      }
      if (c.missing) return '<div class="vw-embed-missing">Could not open “' + esc(docTitle(d)) + '”</div>';
      // Changed since it was read (or read a while ago): shown as it was
      // for now, so it does not flicker, and read again.
      if (d.id !== ctx.selfId && ((d.updatedAt || 0) > (c.updatedAt || 0) || Date.now() - c.at > 60e3)) ctx.need.add(d.id);
      const part = sectionOf(c.content, heading);
      if (part == null) return '<div class="vw-embed-missing">No “' + esc(heading.replace(/^\^/, '')) + '” in “' + esc(docTitle(d)) + '”</div>';
      const inner = Render.render(part, renderOpts(ctx, { idPrefix: 'em' + (++embedSeq) + '-', depth, math: o.math, marks: [] }));
      // A heading's section starts with the heading itself: the note's name will do.
      const label = docTitle(d) + (heading && heading[0] === '^' ? ' › ' + heading.slice(1) : '');
      return '<div class="vw-embed"><div class="vw-embed-head"><span class="vw-embed-title">' + esc(label) + '</span>'
        + '<a class="md-wikilink vw-embed-open" data-doc="' + esc(d.id) + '"'
        + (heading && heading[0] !== '^' ? ' data-heading="' + esc(heading) + '"' : '')
        + ' title="Open “' + esc(docTitle(d)) + '”">Open</a></div><div class="vw-embed-body">'
        + (inner || '<p class="vw-muted">Empty</p>') + '</div></div>';
    }
    // The notes embeds are waiting for, or have out of date. Says whether
    // any text arrived that is not what was shown: only then is it worth
    // drawing again (else a list that disagrees with the note would have
    // the reading view drawn over and over).
    async function fetchNeeded(need) {
      let got = false;
      await Promise.all([...need].map(async (id) => {
        const was = bodies.get(id), b = await bodyOf(id);
        if (b && (!was || was.missing || was.content !== b.content)) got = true;
      }));
      return got;
    }

    // Code languages as Monaco names them, from what people write after ```.
    const LANG_ALIAS = {
      js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', node: 'javascript',
      ts: 'typescript', tsx: 'typescript', py: 'python', python3: 'python', sh: 'shell', bash: 'shell', zsh: 'shell',
      console: 'shell', fish: 'shell', shellscript: 'shell', yml: 'yaml', golang: 'go', rb: 'ruby', rs: 'rust', kt: 'kotlin',
      kts: 'kotlin', 'c++': 'cpp', cc: 'cpp', hpp: 'cpp', h: 'c', cs: 'csharp', 'c#': 'csharp', docker: 'dockerfile',
      gql: 'graphql', htm: 'html', svg: 'xml', jsonc: 'json', json5: 'json', psql: 'pgsql', protobuf: 'proto',
      ps1: 'powershell', tf: 'hcl', toml: 'ini', objc: 'objective-c', ex: 'elixir', exs: 'elixir',
    };
    let langIndex = null;
    function monacoLang(lang) {
      const l = String(lang || '').trim().toLowerCase();
      if (!l || /^(mermaid|math|text|txt|plain|plaintext)$/.test(l)) return null;
      if (!langIndex) {
        langIndex = new Map();
        monaco.languages.getLanguages().forEach((x) => {
          const add = (k) => { k = String(k).toLowerCase(); if (k && !langIndex.has(k)) langIndex.set(k, x.id); };
          add(x.id);
          (x.aliases || []).forEach(add);
          (x.extensions || []).forEach((e) => add(String(e).replace(/^\./, '')));
        });
      }
      return langIndex.get(LANG_ALIAS[l] || l) || null;
    }
    // Monaco's own colours for a code block (the theme's mtk classes).
    const colorCache = new Map();
    async function colorizeIn(root, alive) {
      const theme = themeId();
      for (const code of root.querySelectorAll('pre.md-code > code')) {
        const pre = code.parentNode, lang = monacoLang(pre.dataset.lang);
        if (!lang || pre.classList.contains('vw-colored')) continue;
        const src = code.textContent, key = theme + '\u0001' + lang + '\u0001' + src;
        let html = colorCache.get(key);
        if (html == null) {
          try { html = await monaco.editor.colorize(src, lang, { tabSize: 2 }); } catch { continue; }
          html = remember(colorCache, key, html.replace(/<br\/>$/, ''), 300);
        }
        if (!alive()) return;
        code.innerHTML = html;
        pre.classList.add('vw-colored');
      }
    }
    // The same colours written into the HTML, for a page that has no Monaco
    // (export and print), from a light theme's syntax palette.
    function tokenColour(type, t) {
      const s = t.syntax || TNThemes.byId.light.syntax;
      const is = (p) => type === p || type.startsWith(p + '.');
      if (is('comment')) return [s.comment, true];
      if (is('keyword')) return [s.keyword];
      if (is('string') || is('regexp') || is('attribute.value')) return [s.string];
      if (is('number') || is('constant')) return [s.number];
      if (is('type')) return [s.type];
      if (is('tag') || is('metatag')) return [s.tag];
      if (is('attribute.name') || is('attribute')) return [s.attr];
      if (is('variable')) return [s.variable];
      return null;
    }
    async function inlineColours(root, t) {
      for (const code of root.querySelectorAll('pre.md-code > code')) {
        const lang = monacoLang(code.parentNode.dataset.lang);
        if (!lang) continue;
        const src = code.textContent;
        try {
          await monaco.editor.colorize(src, lang, {});      // loads the language's tokenizer
          const lines = monaco.editor.tokenize(src, lang), text = src.split(/\r?\n/);
          code.innerHTML = lines.map((toks, i) => toks.map((tk, j) => {
            const part = text[i].slice(tk.offset, j + 1 < toks.length ? toks[j + 1].offset : undefined);
            const c = tokenColour(tk.type || '', t);
            return c ? '<span style="color:' + c[0] + (c[1] ? ';font-style:italic' : '') + '">' + esc(part) + '</span>' : esc(part);
          }).join('')).join('\n');
        } catch { /* left plain */ }
      }
    }

    // Mermaid, loaded once, the first time a note has a diagram. Diagrams
    // are drawn one at a time: mermaid keeps its settings globally.
    let mermaidP = null, mermChain = Promise.resolve(), mermSeq = 0;
    const mermCache = new Map();
    function loadMermaid() {
      if (window.mermaid && window.mermaid.render) return Promise.resolve(window.mermaid);
      // The pad's loader, when it has one: it hides Monaco's AMD `define`
      // from the library, which would otherwise throw and leave no mermaid.
      if (typeof Pad.loadMermaid === 'function') return Pad.loadMermaid();
      if (mermaidP) return mermaidP;
      mermaidP = new Promise((resolve, reject) => {
        const old = document.querySelector('script[src$="/vendor/mermaid.min.js"]');
        const s = old || make('script');
        const done = () => (window.mermaid && window.mermaid.render ? resolve(window.mermaid) : reject(new Error('Mermaid did not load')));
        s.addEventListener('load', done);
        s.addEventListener('error', () => reject(new Error('Could not load Mermaid')));
        if (!old) { s.src = '/vendor/mermaid.min.js'; document.head.appendChild(s); }
        else setTimeout(() => { if (window.mermaid && window.mermaid.render) resolve(window.mermaid); }, 0);
      }).catch((e) => { mermaidP = null; throw e; });
      return mermaidP;
    }
    function mermaidSvg(code, dark) {
      const key = (dark ? 'd' : 'l') + code;
      if (mermCache.has(key)) return Promise.resolve(mermCache.get(key));
      const job = mermChain.then(async () => {
        if (mermCache.has(key)) return mermCache.get(key);
        let out;
        const id = 'vw-merm-' + (++mermSeq);
        try {
          const m = await loadMermaid();
          m.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'neutral',
            fontFamily: getComputedStyle(document.body).fontFamily });
          out = { svg: (await m.render(id, code)).svg };
        } catch (e) {
          out = { error: String((e && e.message) || e || 'This diagram could not be drawn').split('\n')[0].slice(0, 240) };
        }
        // Mermaid leaves its scratch element behind when a diagram fails.
        ['d' + id, id].forEach((x) => { const el = document.getElementById(x); if (el && !el.closest('.vw-doc')) el.remove(); });
        return remember(mermCache, key, out, 60);
      });
      mermChain = job.catch(() => {});
      return job;
    }
    async function mermaidIn(root, dark, alive) {
      for (const host of root.querySelectorAll('.md-mermaid[data-code]')) {
        const code = host.getAttribute('data-code') || '';
        if (!code.trim()) { host.innerHTML = '<div class="vw-merm-err">An empty diagram</div>'; continue; }
        const r = await mermaidSvg(code, dark);
        if (!alive()) return;
        host.innerHTML = r.svg || '<div class="vw-merm-err">' + esc(r.error) + '</div>';
        host.classList.toggle('vw-merm-failed', !r.svg);
      }
    }
    // An embed taller than its box fades out at the bottom (views.css).
    function fadeTallEmbeds(root) {
      requestAnimationFrame(() => root.querySelectorAll('.vw-embed-body').forEach((b) => {
        b.classList.toggle('vw-tall', b.scrollHeight > b.clientHeight + 4);
      }));
    }
    // A Copy button on each code block (reading view only).
    function addCopyButtons(root) {
      root.querySelectorAll('pre.md-code').forEach((pre) => {
        if (pre.querySelector(':scope > .vw-copy')) return;
        const b = make('button', 'vw-copy', ICON.copy + '<span>Copy</span>');
        b.type = 'button';
        b.title = 'Copy this code';
        pre.appendChild(b);
      });
    }

    // ---------------------------------------------------------- reading view
    // The note as it reads, in the same column and font, instead of the
    // editor. Checkboxes still tick (an edit to the text, so ⌘Z undoes it),
    // links and notes open, and ⌘E or Esc goes back to writing where you were.
    const read = { on: false, root: null, art: null, back: null, seq: 0, timer: 0, hintAt: 0 };
    const TOOLS = ['insBtn', 'fmtBtn', 'hlBtn', 'stBtn', 'cmBtn'];
    function readRoot() {
      if (read.root) return read.root;
      const root = read.root = make('div', 'vw-read');
      root.tabIndex = -1;
      root.setAttribute('role', 'document');
      root.setAttribute('aria-label', 'Reading view');
      root.hidden = true;
      read.art = make('article', 'vw-doc');
      root.appendChild(read.art);
      const back = read.back = make('button', 'vw-editbtn', ICON.edit + '<span>Edit</span>');
      back.type = 'button';
      back.title = 'Back to writing (⌘E)';
      back.hidden = true;
      back.onclick = () => setReading(false);
      $('editwrap').append(root, back);
      root.addEventListener('click', (e) => onDocClick(e, root, true));
      root.addEventListener('scroll', () => { paintReadEdge(); outlineCurrentSoon(); }, { passive: true });
      root.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1 || e.target.closest('input, textarea')) return;
        // Typing does nothing here: say why, now and then.
        if (Date.now() - read.hintAt > 6000) { read.hintAt = Date.now(); Pad.toast('Reading view — press ⌘E or Esc to write'); }
      });
      return root;
    }
    // The soft top edge, while the view is scrolled.
    const paintReadEdge = () => { if (read.root) read.root.classList.toggle('vw-scrolled', read.root.scrollTop > 0); };
    function readCtx() {
      const d = Pad.doc();
      return { selfId: d && d.id, selfText: textNow(), need: new Set() };
    }
    function renderReading(keepScroll) {
      const root = readRoot(), art = read.art, seq = ++read.seq;
      const alive = () => read.on && seq === read.seq;
      const src = textNow(), top = root.scrollTop;
      const ctx = readCtx();
      root.style.setProperty('--vw-size', Pad.fontSize() + 'px');
      art.innerHTML = src.trim()
        ? Render.render(src, renderOpts(ctx, { interactive: true, marks: Pad.marks().highlights, idPrefix: 'rd-', sourceLines: true }))
        : '<p class="vw-empty">Nothing here yet. Press ⌘E to start writing.</p>';
      if (keepScroll) root.scrollTop = top;
      addCopyButtons(art);
      fadeTallEmbeds(art);
      colorizeIn(art, alive);
      mermaidIn(art, darkMode(), alive);
      const again = () => { if (alive()) renderReading(true); };
      if (ctx.need.size) fetchNeeded(ctx.need).then((got) => { if (got) again(); });
      if (!window.katex && Render.hasMath(src)) Render.loadKatex().then(again, () => {});
    }
    const renderReadingSoon = () => {
      clearTimeout(read.timer);
      read.timer = setTimeout(() => { if (read.on) renderReading(true); }, 120);
    };

    // Where you are, from one view to the other: the top-level blocks carry
    // their source line (data-line), and the scroll position maps between
    // the editor's top of each line and the block's top, in proportion.
    function anchors() {
      const root = read.root, base = root.getBoundingClientRect().top - root.scrollTop, n = model().getLineCount();
      const out = [{ line: 1, rY: 0, eY: 0 }];
      for (const el of read.art.children) {
        const ln = +el.getAttribute('data-line');
        if (!ln || ln > n) continue;
        const rY = el.getBoundingClientRect().top - base, eY = editor.getTopForLineNumber(ln);
        const last = out[out.length - 1];
        if (ln > last.line && rY >= last.rY && eY >= last.eY) out.push({ line: ln, rY, eY });
      }
      return out;
    }
    // Anchor i, and how far (0–1) from it to the next, for a position y;
    // past the last anchor, how far past it.
    function locate(list, key, y) {
      let i = 0;
      while (i + 1 < list.length && list[i + 1][key] <= y) i++;
      const a = list[i], b = list[i + 1];
      const span = b ? b[key] - a[key] : 0;
      return [i, span > 0 ? Math.min(1, Math.max(0, (y - a[key]) / span)) : 0, b ? 0 : Math.max(0, y - a[key])];
    }
    // The line at a height in the editor (a binary search over line tops).
    function lineAtY(y) {
      let lo = 1, hi = model().getLineCount();
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (editor.getTopForLineNumber(mid) <= y) lo = mid; else hi = mid - 1; }
      return lo;
    }
    // A line for the caret at a height, not above line `min`. A block shown
    // rendered (or a fold) hides its lines, which all report the top of the
    // line before it, and a caret on one opens the block: so this counts
    // the lines on screen instead, where a height over a rendered block is
    // the line after it.
    function caretLineAtY(y, min) {
      try {
        const vm = editor._getViewModel(), cc = vm.coordinatesConverter;
        const v = Math.max(vm.viewLayout.getLineNumberAtVerticalOffset(y), cc.convertModelPositionToViewPosition(new monaco.Position(min, 1)).lineNumber);
        return cc.convertViewPositionToModelPosition(new monaco.Position(v, 1)).lineNumber;
      } catch (e) { return Math.max(min, lineAtY(y)); }
    }

    // Insert, Format and the marks rest while reading or in history.
    function syncTools() {
      const off = read.on || hist.on;
      TOOLS.forEach((id) => {
        const b = $(id);
        if (!b) return;
        if (off) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
      });
    }
    function setReading(want) {
      want = !!want && isMd();
      if (want === read.on) return;
      const root = readRoot();
      if (want) {
        closeWordCount();
        const eTop = editor.getScrollTop();
        read.on = true;
        root.hidden = false; read.back.hidden = false;
        document.body.classList.add('vw-reading');
        renderReading(false);
        const list = anchors(), [i, f, over] = locate(list, 'eY', eTop), b = list[i + 1];
        root.scrollTop = b ? list[i].rY + f * (b.rY - list[i].rY) : list[i].rY + over;
        paintReadEdge();
        syncTools();
        root.focus({ preventScroll: true });
        Pad.emit('mode', true);
      } else {
        const list = anchors(), [i, f, over] = locate(list, 'rY', root.scrollTop);
        const a = list[i], b = list[i + 1];
        read.on = false; read.seq++;
        root.hidden = true; read.back.hidden = true;
        document.body.classList.remove('vw-reading');
        syncTools();
        Pad.emit('mode', false);
        // Live preview puts its decorations back on the next frame, which
        // changes line heights: place the scroll now, and again after it.
        const place = () => {
          const ya = editor.getTopForLineNumber(a.line);
          editor.setScrollTop(Math.max(0, b ? ya + f * (editor.getTopForLineNumber(b.line) - ya) : ya + over));
        };
        place();
        editor.focus();
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (read.on) return;
          place();
          // The caret goes where you are looking, unless it is in view already.
          const p = editor.getPosition(), top = editor.getScrollTop(), h = editor.getLayoutInfo().height;
          const y = p ? editor.getTopForLineNumber(p.lineNumber) : -1;
          if (y < top || y > top + h - 24) editor.setPosition({ lineNumber: caretLineAtY(top + 2, a.line), column: 1 });
        }));
      }
      outlinePlaceSoon();
      paintWordsSoon();
    }
    const toggleReading = () => setReading(!read.on);

    // A checkbox ticked in the reading view: the [ ] in that line of the
    // text, as one undoable edit. The view follows the text.
    function toggleTaskLine(n) {
      const m = model();
      if (!(n >= 1 && n <= m.getLineCount())) return false;
      const mm = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([^\]])\]/.exec(m.getLineContent(n));
      if (!mm) return false;
      const col = mm[1].length + 1;
      editor.pushUndoStop();
      editor.executeEdits('views', [{ range: new monaco.Range(n, col, n, col + 1), text: mm[2] === ' ' ? 'x' : ' ' }]);
      editor.pushUndoStop();
      return true;
    }

    // Clicks in a rendered note: links, notes, tags, footnotes, checkboxes.
    function onDocClick(e, root, live) {
      const copy = e.target.closest('.vw-copy');
      if (copy) {
        const code = copy.parentNode.querySelector('code');
        copyText(code ? code.textContent : '').then((ok) => {
          if (!ok) return;
          copy.classList.add('done');
          copy.innerHTML = ICON.check + '<span>Copied</span>';
          setTimeout(() => { copy.classList.remove('done'); copy.innerHTML = ICON.copy + '<span>Copy</span>'; }, 1400);
        });
        return;
      }
      const box = e.target.closest('input.md-check');
      if (box) {
        if (!live || !box.hasAttribute('data-line') || !toggleTaskLine(+box.getAttribute('data-line'))) { e.preventDefault(); return; }
        const li = box.closest('li.md-task');
        if (li) li.classList.toggle('md-done', box.checked);
        return;
      }
      const a = e.target.closest('a');
      if (!a || !root.contains(a)) return;
      e.preventDefault();
      if (a.classList.contains('md-wikilink')) return openWikilink(a);
      if (a.classList.contains('md-tag')) return searchTag(a.getAttribute('data-tag') || a.textContent.replace(/^#/, ''));
      // Only the links a note may have (http, mailto, #, our own uploads):
      // a diagram's labels can carry others (tel:, xmpp:), which would
      // start another app.
      const href = a.getAttribute('href');
      if (!href) return;
      const safe = Render.safeUrl(href);
      if (!safe) { Pad.toast('That link can’t be opened'); return; }
      if (safe[0] === '#') return jumpInDoc(root, safe.slice(1));
      window.open(safe, '_blank', 'noopener');
    }
    function jumpInDoc(root, frag) {
      let name = frag;
      try { name = decodeURIComponent(frag); } catch {}
      let el = null;
      try { el = root.querySelector('#' + CSS.escape(name)) || root.querySelector('#' + CSS.escape('rd-' + name)); } catch {}
      if (!el && root === read.root) {
        const ln = Core.findHeadingLine(textNow(), name);
        if (ln) el = read.art.querySelector('[data-line="' + ln + '"]');
      }
      if (el) scrollToEl(root, el);
    }
    function scrollToEl(root, el) {
      const y = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 12;
      root.scrollTo({ top: Math.max(0, y), behavior: reduced() ? 'auto' : 'smooth' });
    }
    // A [[note]]: open it (at its heading), or, when there is none yet,
    // offer to make it.
    function openWikilink(a) {
      const id = a.getAttribute('data-doc'), heading = a.getAttribute('data-heading') || '', block = a.getAttribute('data-block') || '';
      const here = Pad.doc() && Pad.doc().id;
      if (a.classList.contains('missing')) {
        const name = a.getAttribute('data-new') || a.textContent;
        const r = a.getBoundingClientRect();
        Pad.menu([['Create “' + name + '”', () => createAndOpen({ title: name })]], r.left, r.bottom + 4, a, 'Create note', 'No note called “' + name + '” yet');
        return;
      }
      if (!id || id === here) return revealHeading(heading, block);
      goTo(id, () => revealHeading(heading, block));
    }
    // A heading (or ^block) of the note on the page, at the top of the view,
    // with the caret on it when writing.
    function revealHeading(heading, block) {
      const text = textNow();
      const ln = block ? Core.findBlockLine(text, block) : heading ? Core.findHeadingLine(text, heading) : 0;
      if (!ln) return;
      if (read.on) {
        let el = null;
        for (const x of read.art.children) { const n = +x.getAttribute('data-line'); if (n && n <= ln) el = x; }
        if (el) scrollToEl(read.root, el);
        return;
      }
      revealLine(ln);
    }
    function revealLine(ln) {
      editor.setPosition({ lineNumber: ln, column: model().getLineMaxColumn(ln) });
      editor.setScrollTop(Math.max(0, editor.getTopForLineNumber(ln) - 8), reduced() ? 1 : 0);
      editor.focus();
    }
    function searchTag(tag) {
      const f = $('filter');
      if (!f || !tag) return;
      f.value = '#' + tag;
      Pad.setSide(true);
      f.dispatchEvent(new Event('input', { bubbles: true }));
    }

    // ------------------------------------------------------- getting around
    // Opening a note by its address (one open, not two), then doing
    // something once it is on the page.
    const nav = { list: [], at: -1, moving: false, after: null, mem: new Map(), cur: null, suppress: false };
    // Says, once the pad is done, whether the note is open now.
    async function goTo(id, then) {
      if (!id) return false;
      // Already here: no 'open' comes, so nothing is on its way.
      if (Pad.doc() && Pad.doc().id === id) { nav.moving = false; if (then) then(); return true; }
      nav.after = { id, fn: then || null };
      try { await Pad.openDoc(id); } catch {}
      if (Pad.doc() && Pad.doc().id === id) return true;
      // It did not open (gone, or the note on the page could not be left):
      // the next note you open is an ordinary open, not this one arriving.
      nav.moving = false;
      if (nav.after && nav.after.id === id) nav.after = null;
      return false;
    }
    const currentFolder = () => (Pad.doc() && Pad.doc().folder) || '';
    async function createAndOpen({ title, content, folder, select }) {
      let d;
      try {
        d = await Pad.createDoc({ title: title || 'Untitled', content: content || '', folder: folder != null ? folder : currentFolder(), language: 'markdown' });
      } catch { Pad.toast('Could not make that note'); return null; }
      const opened = await goTo(d.id, () => {
        if (read.on) setReading(false);
        const m = model();
        if (select) editor.setSelection(monaco.Range.fromPositions(m.getPositionAt(select[0]), m.getPositionAt(select[1])));
        else editor.setPosition(m.getFullModelRange().getEndPosition());
        editor.revealPositionInCenterIfOutsideViewport(editor.getPosition());
        editor.focus();
      });
      if (opened) return d;
      // The pad would not leave the note on the page (it changed elsewhere,
      // or its words are not saved yet) and has said why. The note made for
      // this goes again, as long as nothing has touched it, rather than
      // staying behind empty — one more on every try.
      await dropUntouched(d);
      return null;
    }
    async function dropUntouched(d) {
      const at = '/api/documents/' + encodeURIComponent(d.id);
      try {
        const r = await Pad.api('GET', at);
        if (r.code !== 200 || !r.body.document || r.body.document.version !== d.version || (Pad.doc() && Pad.doc().id === d.id)) return;
        await Pad.api('DELETE', at);
      } catch { return; }
      Pad.tell('tn:docs-changed', d.id);
      try { await Pad.loadList(); } catch {}
    }

    // Where you were in each note this session, for back and forward. A new
    // note's text arriving (a flush) is not you moving.
    const notePlace = () => { if (!nav.suppress && nav.cur) remember(nav.mem, nav.cur, { top: editor.getScrollTop(), pos: editor.getPosition() }, 200); };
    editor.onDidChangeModelContent((e) => { if (e.isFlush) nav.suppress = true; });
    editor.onDidScrollChange(notePlace);
    editor.onDidChangeCursorPosition(notePlace);
    function onOpenNav(d, keep) {
      nav.suppress = false;
      if (!d) { nav.cur = null; return; }
      const id = d.id;
      nav.cur = id;
      if (!keep) {
        noteRecent(id);
        if (nav.moving) {
          nav.moving = false;
          const m = nav.mem.get(id);
          editor.setScrollTop(m ? m.top : 0);
          if (m && m.pos) editor.setPosition(m.pos);
        } else if (nav.list[nav.at] !== id) {
          nav.list = nav.list.slice(0, nav.at + 1).concat(id).slice(-100);
          nav.at = nav.list.length - 1;
        }
      }
      if (nav.after && nav.after.id === id) {
        const fn = nav.after.fn;
        nav.after = null;
        // After the pad has finished opening it (it focuses the editor).
        if (fn) setTimeout(fn, 0);
      }
    }
    async function step(dir) {
      const known = new Set(Pad.docs().map((d) => d.id)), here = Pad.doc() && Pad.doc().id;
      let i = nav.at + dir;
      // Past notes that are gone, and past the one you are on (it comes up
      // again when a note between two visits to it has gone).
      while (i >= 0 && i < nav.list.length && ((known.size && !known.has(nav.list[i])) || nav.list[i] === here)) i += dir;
      if (i < 0 || i >= nav.list.length) { Pad.toast(dir < 0 ? 'No earlier note to go back to' : 'No later note to go forward to'); return; }
      const was = nav.at;
      nav.at = i;
      nav.moving = true;
      if (!(await goTo(nav.list[i])) && nav.at === i) nav.at = was;
    }
    // Recent notes, newest first, kept across sessions for the switcher.
    const RECENT_KEY = 'vw.recent';
    function recentIds() { try { const v = JSON.parse(Pad.store.get(RECENT_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
    function noteRecent(id) { Pad.store.set(RECENT_KEY, JSON.stringify([id].concat(recentIds().filter((x) => x !== id)).slice(0, 40))); }

    // ------------------------------------------------- outline and backlinks
    // A quiet list of the headings in the margin left of the page, when
    // there is room for it, the section you are in marked; and under it the
    // notes that link here.
    const ol = { el: null, list: null, bl: null, heads: [], sig: '', cur: -1, links: [], blSig: '[]', blSeq: 0, blFor: '', blAt: 0, timer: 0, raf: 0, room: false };
    function outlineEl() {
      if (ol.el) return ol.el;
      const el = ol.el = make('nav', 'vw-outline');
      el.setAttribute('aria-label', 'Outline and backlinks');
      el.hidden = true;
      ol.list = make('div', 'vw-ol');
      ol.bl = make('div', 'vw-bl');
      el.append(ol.list, ol.bl);
      $('editwrap').appendChild(el);
      el.addEventListener('click', (e) => {
        const h = e.target.closest('[data-line]');
        if (h) { e.preventDefault(); goToHeading(+h.getAttribute('data-line')); return; }
        const b = e.target.closest('[data-id]');
        if (b) { e.preventDefault(); goTo(b.getAttribute('data-id'), () => { if (!read.on) editor.focus(); }); }
      });
      return el;
    }
    const outlineWanted = () => isMd() && Pad.setting('outline') !== 'off' && !hist.on;
    function goToHeading(ln) {
      if (read.on) {
        const el = read.art.querySelector('[data-line="' + ln + '"]');
        if (el) scrollToEl(read.root, el);
        return;
      }
      revealLine(ln);
    }
    function readHeadings() {
      ol.heads = isMd() ? Core.scan(textNow()).headings : [];
      const sig = JSON.stringify(ol.heads.map((h) => [h.line, h.level, h.plain != null ? h.plain : h.text]));
      if (sig !== ol.sig) { ol.sig = sig; paintOutline(); }
    }
    function paintOutline() {
      outlineEl();
      const hs = ol.heads;
      ol.cur = -1;
      if (hs.length < 2) { ol.list.innerHTML = ''; return; }
      const min = Math.min(...hs.map((h) => h.level));
      ol.list.innerHTML = '<div class="vw-ol-h">Outline</div><ol>' + hs.map((h, i) => {
        const name = (h.plain != null ? h.plain : h.text).trim() || 'Untitled section';
        return '<li><a href="#" data-line="' + h.line + '" data-i="' + i + '" style="--lvl:' + Math.min(4, h.level - min) + '" title="' + esc(name) + '">'
          + esc(name) + '</a></li>';
      }).join('') + '</ol>';
      markCurrent();
    }
    // The line you are on: the caret's, when you are writing and it is in
    // view; else the one at the top of the view.
    function currentLine() {
      if (read.on && read.root) {
        const top = read.root.getBoundingClientRect().top + 24;
        let ln = 1;
        for (const el of read.art.children) {
          const n = +el.getAttribute('data-line');
          if (!n) continue;
          if (el.getBoundingClientRect().top > top) break;
          ln = n;
        }
        return ln;
      }
      const p = editor.getPosition(), top = editor.getScrollTop(), h = editor.getLayoutInfo().height;
      if (p && editor.hasTextFocus()) {
        const y = editor.getTopForLineNumber(p.lineNumber);
        if (y >= top && y < top + h) return p.lineNumber;
      }
      return lineAtY(top + 24);
    }
    function markCurrent() {
      if (!ol.el || ol.el.hidden || ol.heads.length < 2) return;
      const ln = currentLine();
      let cur = -1;
      ol.heads.forEach((h, i) => { if (h.line <= ln) cur = i; });
      if (cur === ol.cur) return;
      ol.cur = cur;
      ol.list.querySelectorAll('a.on').forEach((a) => { a.classList.remove('on'); a.removeAttribute('aria-current'); });
      const a = ol.list.querySelector('a[data-i="' + cur + '"]');
      if (!a) return;
      a.classList.add('on');
      a.setAttribute('aria-current', 'location');
      // Kept in sight in a long outline, without moving the page.
      const box = ol.el, r = a.getBoundingClientRect(), b = box.getBoundingClientRect();
      if (r.top < b.top + 24 || r.bottom > b.bottom - 8) box.scrollTop += r.top - b.top - box.clientHeight / 3;
    }
    function outlineCurrentSoon() {
      cancelAnimationFrame(ol.raf);
      ol.raf = requestAnimationFrame(markCurrent);
    }
    // Shown when there is something to show and at least 200px of margin
    // left of the column.
    function placeOutline() {
      const el = outlineEl();
      const wrap = $('editwrap').getBoundingClientRect(), ed = $('editor').getBoundingClientRect();
      const margin = ed.left - wrap.left;
      const room = outlineWanted() && margin >= 200 && ed.width > 0;
      const roomBefore = ol.room;
      ol.room = room;
      // Backlinks are only looked for while there is somewhere to show them.
      if (room && !roomBefore) maybeBacklinks();
      const show = room && (ol.heads.length >= 2 || ol.links.length > 0);
      const was = !el.hidden;
      el.hidden = !show;
      if (!show) return;
      const w = Math.min(240, margin - 56);
      el.style.width = w + 'px';
      el.style.left = Math.max(16, margin - 36 - w) + 'px';
      if (!was) { ol.cur = -1; markCurrent(); }
    }
    function outlinePlaceSoon() { requestAnimationFrame(placeOutline); }
    function outlineTextChanged() {
      clearTimeout(ol.timer);
      ol.timer = setTimeout(() => { readHeadings(); placeOutline(); }, 250);
    }

    function toggleOutline() {
      const on = Pad.setting('outline') === 'off';
      Pad.setSetting('outline', on ? 'on' : 'off');
      if (!on) return;
      placeOutline();
      if (!ol.room) Pad.toast('The outline shows in the margin when there is room — try a narrower page (Aa)');
      else if (ol.heads.length < 2 && !ol.links.length) Pad.toast('The outline shows once the note has two headings');
    }

    // Backlinks: the server finds the notes that mention "[[Title"; each is
    // read to be sure it really links to this note.
    const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const linkRe = (title) => new RegExp('\\[\\[[ \\t]*' + reEsc(title) + '(?:\\.md)?[ \\t]*(?:[#|^\\]]|\\\\\\|)', 'i');
    async function loadBacklinks() {
      const d = Pad.doc(), seq = ++ol.blSeq;
      ol.blAt = Date.now();
      if (!d || !isMd()) { setBacklinks([]); return; }
      const title = docTitle(d);
      ol.blFor = d.id + '\u0001' + title;
      let r = null;
      try { r = await Pad.api('GET', '/api/documents?q=' + encodeURIComponent('[[' + title)); } catch {}
      if (seq !== ol.blSeq) return;
      const hits = ((r && r.body && r.body.documents) || []).filter((x) => x.id !== d.id).slice(0, 40);
      const re = linkRe(title), out = [];
      for (const h of hits) {
        const b = await bodyOf(h.id, h.updatedAt);
        if (seq !== ol.blSeq) return;
        if (b && re.test(b.content)) out.push({ id: h.id, title: docTitle(h), folder: h.folder || '' });
      }
      setBacklinks(out);
    }
    function setBacklinks(list) {
      ol.links = list;
      const sig = JSON.stringify(list);
      if (sig === ol.blSig) return;
      ol.blSig = sig;
      outlineEl();
      ol.bl.innerHTML = list.length ? '<div class="vw-ol-h">Backlinks<span class="vw-n">' + list.length + '</span></div><ul>'
        + list.map((x) => '<li><a href="#" data-id="' + esc(x.id) + '" title="' + esc((x.folder ? x.folder.split('/').join(' / ') + ' / ' : '') + x.title) + '">'
          + ICON.doc + '<span>' + esc(x.title) + '</span></a></li>').join('') + '</ul>' : '';
      placeOutline();
    }
    // Asked for when the note opens or is renamed, and every 30 s while the
    // margin shows.
    function maybeBacklinks(force) {
      const d = Pad.doc();
      if (!d || !isMd()) { ol.blSeq++; ol.blFor = ''; if (ol.links.length) setBacklinks([]); return; }
      const key = d.id + '\u0001' + docTitle(d);
      if (key !== ol.blFor && ol.links.length) setBacklinks([]);
      if (!ol.room) { if (key !== ol.blFor) { ol.blSeq++; ol.blFor = ''; } return; }
      if (force || key !== ol.blFor || Date.now() - ol.blAt > 30e3) loadBacklinks();
    }
    setInterval(() => { if (!document.hidden && ol.room) maybeBacklinks(true); }, 30e3);

    // ------------------------------------------------------ version history
    // A panel beside the page listing the versions the server kept, newest
    // first. Picking one shows it against the note as it is now, line by
    // line; Restore puts it back as one edit (⌘Z, or Undo, takes it back).
    const hist = { on: false, panel: null, listEl: null, view: null, list: [], sel: -1, docId: null, seq: 0 };
    function histEls() {
      if (hist.panel) return;
      const p = hist.panel = make('aside', 'vw-hist');
      p.setAttribute('aria-label', 'Version history');
      p.hidden = true;
      p.innerHTML = '<div class="vw-hist-head"><span class="vw-hist-t">Version history</span><span class="grow"></span>'
        + '<button type="button" class="vw-tbtn" data-act="close" title="Close (Esc)">' + ICON.close + '<span>Close</span></button></div>'
        + '<p class="vw-hist-note">A version is kept every ten minutes or so while you write.</p>'
        + '<div class="vw-hist-list" role="listbox" aria-label="Versions"></div>';
      hist.listEl = p.querySelector('.vw-hist-list');
      document.querySelector('.paper').appendChild(p);
      p.addEventListener('click', (e) => {
        if (e.target.closest('[data-act="close"]')) return closeHistory();
        const row = e.target.closest('.vw-hrow');
        if (row) showVersion(+row.dataset.i);
      });
      hist.listEl.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const i = Math.max(0, Math.min(hist.list.length - 1, hist.sel + (e.key === 'ArrowDown' ? 1 : -1)));
        showVersion(i);
        const row = hist.listEl.querySelector('[data-i="' + i + '"]');
        if (row) row.focus();
      });
      const v = hist.view = make('div', 'vw-diff');
      v.hidden = true;
      v.tabIndex = -1;
      v.setAttribute('aria-label', 'The version picked, against the note now');
      $('editwrap').appendChild(v);
      v.addEventListener('click', (e) => {
        const b = e.target.closest('[data-act]'), ver = hist.list[hist.sel];
        if (!b || !ver) return;
        if (b.dataset.act === 'restore') restoreVersion(ver);
        else if (b.dataset.act === 'copy') copyText(ver.content).then((ok) => ok && Pad.toast('Copied the text of that version'));
      });
    }
    // "Today 3:41 pm", "Yesterday 9:02 am", "Monday 3:41 pm", "18 Dec, 3:41 am".
    function whenText(at) {
      const d = new Date(at), now = new Date();
      const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
      const ago = Math.round((day(now) - day(d)) / 864e5);
      const time = d.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });
      if (ago === 0) return 'Today ' + time;
      if (ago === 1) return 'Yesterday ' + time;
      if (ago > 1 && ago < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' }) + ' ' + time;
      const o = { day: 'numeric', month: 'short' };
      if (d.getFullYear() !== now.getFullYear()) o.year = 'numeric';
      return d.toLocaleDateString('en-GB', o) + ', ' + time;
    }
    // Words put in and taken out between two texts, counting each word.
    const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu;
    function wordDelta(from, to) {
      const count = (t) => { const m = new Map(); for (const w of String(t).toLowerCase().match(WORD_RE) || []) m.set(w, (m.get(w) || 0) + 1); return m; };
      const a = count(from), b = count(to);
      let add = 0, del = 0, words = 0;
      b.forEach((n, w) => { add += Math.max(0, n - (a.get(w) || 0)); words += n; });
      a.forEach((n, w) => { del += Math.max(0, n - (b.get(w) || 0)); });
      return { add, del, words };
    }
    async function openHistory() {
      const d = Pad.doc();
      if (!d) { Pad.toast('No history yet — it starts once the note is saved'); return; }
      closeLayer(true);
      closeWordCount();
      histEls();
      const seq = ++hist.seq;
      hist.on = true; hist.docId = d.id; hist.list = []; hist.sel = -1;
      document.body.classList.add('vw-history');
      hist.panel.hidden = false;
      syncTools();
      hist.listEl.innerHTML = '<p class="vw-hist-empty">Looking for earlier versions…</p>';
      outlinePlaceSoon();
      // Whatever is still waiting to be saved goes first, so the newest
      // version kept is in the list.
      try { await Pad.saveNow(); } catch {}
      let r = null;
      try { r = await Pad.api('GET', '/api/documents/' + encodeURIComponent(d.id) + '/versions'); } catch {}
      if (seq !== hist.seq || !hist.on) return;
      const list = (r && r.code === 200 && Array.isArray(r.body.versions) ? r.body.versions : [])
        .filter((v) => v && typeof v.content === 'string').sort((x, y) => (y.at || 0) - (x.at || 0));
      hist.list = list;
      if (!list.length) {
        hist.listEl.innerHTML = '<p class="vw-hist-empty">No earlier versions yet. Keep writing — one is kept every ten minutes or so.</p>';
        hist.panel.querySelector('[data-act="close"]').focus();
        return;
      }
      const cur = docTitle(Pad.doc());
      hist.listEl.innerHTML = list.map((v, i) => {
        const older = list[i + 1], dw = wordDelta(older ? older.content : '', v.content);
        // The oldest one's length is counted as the status bar counts it.
        const total = older ? 0 : statsOf(v.content).words;
        const meta = 'v' + esc(v.version || '?') + ' · ' + (older ? '+' + nf(dw.add) + ' / −' + nf(dw.del) + ' words' : nf(total) + (total === 1 ? ' word' : ' words'));
        return '<button type="button" class="vw-hrow" role="option" aria-selected="false" data-i="' + i + '">'
          + '<span class="vw-hwhen">' + esc(whenText(v.at)) + '</span><span class="vw-hmeta">' + meta + '</span>'
          + (v.title && v.title !== cur ? '<span class="vw-htitle">“' + esc(v.title) + '”</span>' : '') + '</button>';
      }).join('');
      showVersion(0);
      const row = hist.listEl.querySelector('.vw-hrow');
      if (row) row.focus({ preventScroll: true });
    }
    function showVersion(i, keep) {
      const v = hist.list[i];
      if (!v) return;
      hist.sel = i;
      hist.listEl.querySelectorAll('.vw-hrow').forEach((r) => r.setAttribute('aria-selected', String(+r.dataset.i === i)));
      const view = hist.view, top = view.scrollTop;
      const ops = diffLines(model().getLinesContent(), v.content.split(/\r?\n/));
      const adds = ops.filter((o) => o.t === 'add').length, dels = ops.filter((o) => o.t === 'del').length;
      const lines = (n) => nf(n) + (n === 1 ? ' line' : ' lines');
      const sign = { same: '', add: '+', del: '−' };
      view.style.setProperty('--vw-size', Pad.fontSize() + 'px');
      view.innerHTML = '<div class="vw-dbar"><div class="vw-dwhen"><b>' + esc(whenText(v.at)) + '</b><span> · v' + esc(v.version || '?') + '</span></div>'
        + '<div class="vw-dlegend">' + (adds || dels
          ? (adds ? '<span class="vw-chip add">' + lines(adds) + ' only in this version</span>' : '')
            + (dels ? '<span class="vw-chip del">' + lines(dels) + ' only in the note now</span>' : '')
          : '<span class="vw-chip">The same as the note now</span>') + '</div>'
        + '<span class="grow"></span><div class="vw-dacts">'
        + '<button type="button" class="vw-tbtn" data-act="copy" title="Copy the text of this version">' + ICON.copy + '<span>Copy text</span></button>'
        + '<button type="button" class="vw-tbtn vw-primary" data-act="restore"' + (adds || dels ? '' : ' disabled') + ' title="Put this version back in the note">'
        + ICON.restore + '<span>Restore this version</span></button></div></div>'
        + '<div class="vw-dbody">' + ops.map((o) => '<div class="vw-dl ' + o.t + '"><i aria-hidden="true">' + sign[o.t] + '</i>'
          + (o.s ? esc(o.s) : '&#8203;') + '</div>').join('') + '</div>';
      view.hidden = false;
      document.body.classList.add('vw-hview');
      if (keep) { view.scrollTop = top; return; }
      // To the first change, a little way down the view.
      const first = view.querySelector('.vw-dl.add, .vw-dl.del');
      view.scrollTop = first ? Math.max(0, first.offsetTop - view.clientHeight / 4) : 0;
    }
    function closeHistory() {
      if (!hist.on) return;
      hist.on = false; hist.seq++;
      document.body.classList.remove('vw-history', 'vw-hview');
      if (hist.panel) hist.panel.hidden = true;
      syncTools();
      if (hist.view) { hist.view.hidden = true; hist.view.innerHTML = ''; }
      outlinePlaceSoon();
      if (read.on) read.root.focus({ preventScroll: true }); else editor.focus();
    }
    const toggleHistory = () => (hist.on ? closeHistory() : openHistory());

    // Lines of a and b: the same in both, only in a (del), only in b (add).
    // The longest common run of lines, once the shared start and end are set
    // aside; past a few million cells the middle is simply all changed.
    function diffLines(a, b) {
      let p = 0;
      while (p < a.length && p < b.length && a[p] === b[p]) p++;
      let q = 0;
      while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
      const A = a.slice(p, a.length - q), B = b.slice(p, b.length - q), n = A.length, m = B.length, mid = [];
      if (n * m > 4e6) { A.forEach((s) => mid.push({ t: 'del', s })); B.forEach((s) => mid.push({ t: 'add', s })); }
      else {
        const W = m + 1, T = new (Math.min(n, m) < 65535 ? Uint16Array : Uint32Array)((n + 1) * W);
        for (let i = n - 1; i >= 0; i--) {
          for (let j = m - 1; j >= 0; j--) T[i * W + j] = A[i] === B[j] ? T[(i + 1) * W + j + 1] + 1 : Math.max(T[(i + 1) * W + j], T[i * W + j + 1]);
        }
        let i = 0, j = 0;
        while (i < n && j < m) {
          if (A[i] === B[j]) { mid.push({ t: 'same', s: A[i] }); i++; j++; }
          else if (T[(i + 1) * W + j] >= T[i * W + j + 1]) mid.push({ t: 'del', s: A[i++] });
          else mid.push({ t: 'add', s: B[j++] });
        }
        while (i < n) mid.push({ t: 'del', s: A[i++] });
        while (j < m) mid.push({ t: 'add', s: B[j++] });
      }
      return a.slice(0, p).map((s) => ({ t: 'same', s })).concat(mid, a.slice(a.length - q).map((s) => ({ t: 'same', s })));
    }
    // The diff as edits to the note (lines 1-based, as Monaco's), each
    // range [startLine, startCol, endLine, endCol]. A run of lines replaced
    // by as many new ones is edited word by word, so the highlights and
    // comments on words that did not change stay on them; other runs are
    // replaced whole.
    function diffEdits(ops, n, maxCol, eol) {
      const edits = [];
      let ai = 0, k = 0;
      while (k < ops.length) {
        if (ops[k].t === 'same') { ai++; k++; continue; }
        const s = ai, ins = [], dels = [];
        while (k < ops.length && ops[k].t !== 'same') { if (ops[k].t === 'del') { dels.push(ops[k].s); ai++; } else ins.push(ops[k].s); k++; }
        const e = ai;
        if (dels.length && dels.length === ins.length) dels.forEach((old, j) => lineEdits(s + j + 1, old, ins[j], edits));
        else if (e < n) edits.push({ range: [s + 1, 1, e + 1, 1], text: ins.map((x) => x + eol).join('') });
        else if (s > 0) edits.push({ range: [s, maxCol(s), n, maxCol(n)], text: ins.map((x) => eol + x).join('') });
        else edits.push({ range: [1, 1, n, maxCol(n)], text: ins.join(eol) });
      }
      return edits;
    }
    // One line into another: words, spaces and marks as the pieces.
    const PIECE = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
    function lineEdits(ln, a, b, edits) {
      const pa = a.match(PIECE) || [], pb = b.match(PIECE) || [];
      let ops;
      if (pa.length * pb.length <= 250000) ops = diffLines(pa, pb);
      else {
        // Very long lines: what they start and end with in common, kept.
        let p = 0, q = 0;
        while (p < a.length && p < b.length && a[p] === b[p]) p++;
        while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
        ops = [{ t: 'same', s: a.slice(0, p) }, { t: 'del', s: a.slice(p, a.length - q) }, { t: 'add', s: b.slice(p, b.length - q) }, { t: 'same', s: a.slice(a.length - q) }];
      }
      let col = 1, k = 0;
      while (k < ops.length) {
        if (ops[k].t === 'same') { col += ops[k].s.length; k++; continue; }
        const start = col;
        let text = '';
        while (k < ops.length && ops[k].t !== 'same') { if (ops[k].t === 'del') col += ops[k].s.length; else text += ops[k].s; k++; }
        if (col > start || text) edits.push({ range: [ln, start, ln, col], text });
      }
    }
    // The note's text made into `want` with as small edits as it takes, as
    // one undoable step. Says whether anything changed.
    // Each change goes in as a deletion and then an insertion, never as a
    // replacement: Monaco keeps a highlight or comment inside a replaced
    // stretch at the same offset, so it would land on whatever new words
    // are there. Deleted, it goes, as when you delete the words yourself
    // (and ⌘Z brings it back with them).
    const rangeAt = (m, a, b) => monaco.Range.fromPositions(m.getPositionAt(a), m.getPositionAt(b));
    function putText(want) {
      const m = model(), cur = m.getLinesContent();
      const edits = diffEdits(diffLines(cur, want.split(/\r?\n/)), cur.length, (l) => m.getLineMaxColumn(l), m.getEOL());
      if (!edits.length) return false;
      const parts = edits.map((x) => {
        const r = new monaco.Range(...x.range);
        return { from: m.getOffsetAt(r.getStartPosition()), to: m.getOffsetAt(r.getEndPosition()), text: x.text };
      }).sort((a, b) => a.from - b.from);
      // Where each insertion goes once the deletions before it are done.
      const ins = [];
      let gone = 0;
      parts.forEach((p) => {
        const at = p.from - gone, last = ins[ins.length - 1];
        if (p.text) { if (last && last.at === at) last.text += p.text; else ins.push({ at, text: p.text }); }
        gone += p.to - p.from;
      });
      editor.pushUndoStop();
      const dels = parts.filter((p) => p.to > p.from).map((p) => ({ range: rangeAt(m, p.from, p.to), text: '' }));
      if (dels.length) editor.executeEdits('views', dels);
      if (ins.length) editor.executeEdits('views', ins.map((p) => ({ range: rangeAt(m, p.at, p.at), text: p.text })));
      // The edits give exactly that text; were they ever not to, the rest
      // is put right in the same step.
      if (m.getValue(1) !== want.replace(/\r\n/g, '\n')) editor.executeEdits('views', [{ range: m.getFullModelRange(), text: want }]);
      editor.pushUndoStop();
      return true;
    }
    function restoreVersion(v) {
      const id = Pad.doc() && Pad.doc().id;
      if (!putText(v.content)) { Pad.toast('That version is the same as the note now'); return; }
      // The note just as the restore left it: Undo takes back the restore,
      // and only while nothing has changed since.
      const ver = model().getAlternativeVersionId(), marks = JSON.stringify(Pad.marks());
      const label = whenText(v.at);
      closeHistory();
      // Saved now, as a restore: kept in the history, not folded into typing.
      Promise.resolve(Pad.saveNow('restore')).catch(() => {});
      const undo = () => {
        if (!(Pad.doc() && Pad.doc().id === id) || model().getAlternativeVersionId() !== ver || JSON.stringify(Pad.marks()) !== marks) {
          Pad.toast('The note has changed since — Version history can take it back');
          return;
        }
        // The pad's own undo, so the marks the restore cut come back with it.
        window.postMessage({ type: 'tn:edit', action: 'undo' }, location.origin);
      };
      // The pad hides the toast once the text changes, or another note opens.
      undo.marks = true;
      Pad.toast('Restored the version from ' + label, undo);
    }

    // ----------------------------------------------------------- word count
    // The status bar says how long the note is ("340 words", or "12 of 340
    // words" with some selected); ⇧⌘C, or a click on it, opens the full count.
    const wc = { el: null, timer: 0, raf: 0, total: null, ver: -1, painted: '' };
    const sb = $('sbWords');
    const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    const graphemes = (s) => (segmenter && !/^[\x00-\x7f]*$/.test(s) ? [...segmenter.segment(s)].length : [...s].length);
    function plainStats(t) {
      const words = (t.match(/\S+/g) || []).length;
      const paragraphs = t.split(/\n[ \t]*\n/).filter((x) => x.trim()).length;
      return { words, chars: graphemes(t), charsNoSpaces: graphemes(t.replace(/\s+/g, '')), paragraphs, readingMinutes: words ? Math.max(1, Math.round(words / 225)) : 0 };
    }
    const statsOf = (t) => (isMd() ? Core.stats(t) : plainStats(t));
    function totalStats() {
      const v = model().getAlternativeVersionId();
      if (wc.ver !== v || !wc.total) { wc.total = statsOf(textNow()); wc.ver = v; }
      return wc.total;
    }
    function selectedText() {
      if (read.on || hist.on) return '';
      const m = model();
      return editor.getSelections().filter((s) => !s.isEmpty()).map((s) => m.getValueInRange(s)).join('\n');
    }
    // In a Markdown note the count is of the words you read (no # or *),
    // the same as the full count's.
    function paintWords() {
      if (!sb) return;
      const sel = isProse() ? selectedText() : '';
      const words = (n) => nf(n) + (n === 1 ? ' word' : ' words');
      if (!isProse() || (!isMd() && !sel)) {
        // Plain text or code: the pad's own count stands. It only repaints
        // when the text changes, so one of ours still showing ("3 of 10
        // words") goes back to the pad's, counted as the pad counts.
        if (wc.painted && sb.textContent === wc.painted) sb.textContent = words(plainStats(textNow()).words);
        wc.painted = '';
        return;
      }
      const total = totalStats().words;
      const t = sel ? nf(statsOf(sel).words) + ' of ' + words(total) : words(total);
      wc.painted = t;
      if (sb.textContent !== t) sb.textContent = t;
    }
    const paintWordsSoon = () => { cancelAnimationFrame(wc.raf); wc.raf = requestAnimationFrame(() => { paintWords(); paintWordCount(); }); };
    if (sb) {
      // The pad repaints its own count after each change; ours goes back on.
      new MutationObserver(() => { if (sb.textContent !== wc.painted) paintWordsSoon(); })
        .observe(sb, { childList: true, characterData: true, subtree: true });
      sb.setAttribute('aria-haspopup', 'dialog');
      sb.setAttribute('aria-expanded', 'false');
      sb.addEventListener('click', (e) => { e.preventDefault(); toggleWordCount(); });
    }
    editor.onDidChangeCursorSelection(paintWordsSoon);
    editor.onDidChangeModelContent(() => {
      clearTimeout(wc.timer);
      wc.timer = setTimeout(paintWordsSoon, 300);
    });
    function wordCountHtml() {
      const all = totalStats(), selT = selectedText(), sel = selT ? statsOf(selT) : null;
      const mins = (s) => (s.words ? nf(s.readingMinutes) + ' min' : '—');
      const rows = [['Words', (s) => nf(s.words)], ['Characters', (s) => nf(s.chars)], ['Characters without spaces', (s) => nf(s.charsNoSpaces)],
        ['Paragraphs', (s) => nf(s.paragraphs)], ['Reading time', mins]];
      return '<div class="vw-wc-h">Word count</div><table><thead><tr><td></td>' + (sel ? '<th scope="col">Selection</th>' : '') + '<th scope="col">Note</th></tr></thead><tbody>'
        + rows.map(([label, f]) => '<tr><th scope="row">' + label + '</th>' + (sel ? '<td>' + f(sel) + '</td>' : '') + '<td>' + f(all) + '</td></tr>').join('')
        + '</tbody></table>';
    }
    function paintWordCount() {
      if (!wc.el || wc.el.hidden) return;
      const html = wordCountHtml();
      if (wc.el.innerHTML !== html) wc.el.innerHTML = html;
      placeWordCount();
    }
    function placeWordCount() {
      const r = (sb || document.body).getBoundingClientRect();
      wc.el.style.right = Math.max(8, innerWidth - r.right - 4) + 'px';
      wc.el.style.bottom = Math.max(8, innerHeight - r.top + 8) + 'px';
    }
    function toggleWordCount() {
      if (wc.el && !wc.el.hidden) { closeWordCount(); return; }
      if (!wc.el) {
        wc.el = make('div', 'vw-wc');
        wc.el.setAttribute('role', 'dialog');
        wc.el.setAttribute('aria-label', 'Word count');
        wc.el.hidden = true;
        document.body.appendChild(wc.el);
      }
      closeLayer(true);
      wc.el.hidden = false;
      if (sb) sb.setAttribute('aria-expanded', 'true');
      paintWordCount();
    }
    function closeWordCount() {
      if (!wc.el || wc.el.hidden) return;
      wc.el.hidden = true;
      if (sb) sb.setAttribute('aria-expanded', 'false');
    }
    document.addEventListener('mousedown', (e) => {
      if (wc.el && !wc.el.hidden && !wc.el.contains(e.target) && !(sb && sb.contains(e.target))) closeWordCount();
    }, true);
    window.addEventListener('resize', () => { if (wc.el && !wc.el.hidden) placeWordCount(); });

    // --------------------------------------------------------------- export
    // The text with the pad's highlights and strikes written back in as
    // ==…== and ~~…~~, so a note keeps them outside the app (and the pad
    // turns them back into marks when the file comes back in).
    const OPAQUE = new Set(['code', 'link', 'image', 'wikilink', 'embed', 'autolink', 'math', 'html', 'footref', 'tag', 'comment']);
    function markedText() {
      const text = textNow();
      const hs = Pad.marks().highlights.filter((h) => h.end > h.start);
      if (!hs.length || !isMd()) return text;
      const info = Core.scan(text), lines = text.split('\n'), starts = [];
      let at = 0;
      lines.forEach((l) => { starts.push(at); at += l.length + 1; });
      const spans = new Map();
      const spansOf = (i) => { if (!spans.has(i)) spans.set(i, Core.inline(lines[i]).filter((s) => OPAQUE.has(s.type))); return spans.get(i); };
      const ins = [];
      hs.forEach((h) => {
        const mk = h.kind === 'strike' ? '~~' : '==';
        for (let i = 0; i < lines.length; i++) {
          const ls = starts[i], le = ls + lines[i].length;
          if (le < h.start) continue;
          if (ls >= h.end) break;
          const L = info.lines[i];
          if (!L || /^(code|fence|math|mathfence|front|comment|hr|blank|table)$/.test(L.kind) || L.inCode) continue;
          const lead = L.kind === 'heading' ? L.markEnd : L.kind === 'list' ? L.list.contentStart
            : L.kind === 'quote' ? (L.list ? L.list.contentStart : L.markEnd) : L.kind === 'footdef' ? L.markEnd : 0;
          const t = lines[i];
          let a = Math.max(h.start, ls + lead) - ls, b = Math.min(h.end, le) - ls;
          while (a < b && /\s/.test(t[a])) a++;
          while (b > a && /\s/.test(t[b - 1])) b--;
          if (b <= a) continue;
          // Never inside code, a link or a tag: around the whole of it.
          spansOf(i).forEach((s) => {
            if (s.from < a && a < s.to) a = s.from;
            if (s.from < b && b < s.to) b = s.to;
          });
          ins.push([ls + a, mk, 1], [ls + b, mk, 0]);
        }
      });
      // From the end, so earlier offsets still hold; at one spot a mark that
      // ends goes before one that starts.
      ins.sort((x, y) => y[0] - x[0] || y[2] - x[2]);
      let out = text;
      ins.forEach(([o, mk]) => { out = out.slice(0, o) + mk + out.slice(o); });
      return out;
    }
    // The light twin of a dark theme, for pages and paper.
    const LIGHT_TWIN = { dark: 'light', 'one-dark': 'github-light', dracula: 'lavender-haze', monokai: 'light', nord: 'light',
      'solarized-dark': 'solarized-light', 'cocoa-night': 'strawberry-milk', 'hc-dark': 'hc-light' };
    function lightTheme() {
      const t = TNThemes.byId[themeId()];
      if (t && t.mode === 'light') return t;
      return TNThemes.byId[LIGHT_TWIN[themeId()]] || TNThemes.byId.light;
    }
    function lightVars() {
      const t = lightTheme();
      const v = Object.assign({
        '--hl': 'color-mix(in srgb, #f2c94c 25%, transparent)',
        '--ok': '#2f855a', '--warn': '#c05621', '--bad': '#c53030',
        '--r-xs': '6px', '--r-sm': '8px', '--r-md': '12px',
        '--writing': getComputedStyle(document.documentElement).getPropertyValue('--writing').trim()
          || '"SF Pro Rounded", ui-rounded, -apple-system, BlinkMacSystemFont, sans-serif',
        '--ui': '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif',
        '--accent-tint': 'color-mix(in srgb, var(--link) 12%, transparent)',
        '--accent-line': 'color-mix(in srgb, var(--link) 45%, var(--line))',
        '--ink-strong': 'color-mix(in srgb, var(--side-text) 60%, #000)',
        '--accent-text': 'color-mix(in srgb, var(--link) 60%, var(--ink-strong))',
        '--vw-size': '16px',
      }, TNThemes.cssVars(t));
      delete v['--active'];
      return { t, v };
    }
    // The reading view's typography, which the exported page shares: the
    // part of views.css between its vw-doc markers.
    let docCssP = null;
    function docCss() {
      if (!docCssP) {
        docCssP = fetch('/editor/views.css').then((r) => r.text()).then((css) => {
          const a = css.indexOf('/* vw-doc:start */'), b = css.indexOf('/* vw-doc:end */');
          return a >= 0 && b > a ? css.slice(a, b) : '';
        }).catch(() => { docCssP = null; return ''; });
      }
      return docCssP;
    }
    function fileName() {
      const d = Pad.doc(), base = d ? docTitle(d) : 'Untitled';
      return base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[.\s-]+|[.\s]+$/g, '').slice(0, 80) || 'Untitled';
    }
    function download(name, type, data) {
      const url = URL.createObjectURL(new Blob([data], { type }));
      const a = make('a');
      a.href = url; a.download = name; a.hidden = true;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
    }
    const dataUrl = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(blob); });
    // The note rendered for somewhere outside the editor: kind 'html' (a
    // page of its own), 'print' or 'rich' (the clipboard). Gives the title
    // and a <main class="vw-doc"> element's HTML.
    async function exportHtml(kind) {
      const src = textNow(), d = Pad.doc(), title = d ? docTitle(d) : 'Untitled';
      if (Render.hasMath(src)) { try { await Render.loadKatex(); } catch {} }
      const k = window.katex;
      // KaTeX's HTML needs its stylesheet and fonts, which only this page
      // has; elsewhere it is MathML, which browsers draw by themselves.
      const math = !k ? null : kind === 'print' ? Render.katexMath : (tex, display) => {
        try { return k.renderToString(String(tex), { displayMode: !!display, throwOnError: false, strict: 'ignore', trust: false, output: 'mathml', maxSize: 50, maxExpand: 500 }); } catch { return null; }
      };
      const ctx = { selfId: d && d.id, selfText: src, need: new Set() };
      let html = '';
      for (let round = 0; round < 3; round++) {
        ctx.need.clear();
        html = Render.render(src, renderOpts(ctx, { interactive: false, marks: Pad.marks().highlights, idPrefix: kind === 'print' ? 'pr-' : '', math }));
        if (!ctx.need.size || !(await fetchNeeded(ctx.need))) break;
      }
      const tpl = make('template');
      tpl.innerHTML = '<main class="vw-doc">' + html + '</main>';
      const main = tpl.content.firstElementChild;
      // The title on top, unless the note already starts with it.
      const first = Core.scan(src).headings[0];
      const lead = first && src.split('\n').slice(0, first.line - 1).join('\n');
      const startsWithIt = first && !String(lead).replace(/^---\n[\s\S]*?\n---/, '').trim()
        && String(first.plain != null ? first.plain : first.text).trim().toLowerCase() === title.trim().toLowerCase();
      if (kind !== 'rich' && !startsWithIt && title !== 'Untitled') main.insertAdjacentHTML('afterbegin', '<h1 class="vw-doc-title">' + esc(title) + '</h1>');
      // Links to other notes and tags mean nothing outside the app: text.
      main.querySelectorAll('a.md-wikilink, a.md-tag').forEach((a) => {
        const s = make('span', a.className);
        s.innerHTML = a.innerHTML;
        a.replaceWith(s);
      });
      await inlineColours(main, lightTheme());
      await mermaidIn(main, false, () => true);
      if (kind !== 'print') {
        await Promise.all([...main.querySelectorAll('img[src^="/assets/"]')].map(async (img) => {
          try {
            const r = await fetch(img.getAttribute('src'));
            if (r.ok) { const u = await dataUrl(await r.blob()); if (u) img.setAttribute('src', u); }
          } catch {}
        }));
      }
      return { title, html: main.outerHTML };
    }
    const PAGE_CSS = 'html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--main);color:var(--side-text)}'
      + 'main.vw-doc{max-width:46rem;margin:0 auto;padding:56px 28px 96px}'
      + '@media print{body{background:#fff}main.vw-doc{max-width:none;padding:0}}';
    async function exportPage() {
      const [{ title, html }, css] = await Promise.all([exportHtml('html'), docCss()]);
      const { v } = lightVars();
      const vars = ':root{' + Object.keys(v).map((k) => k + ':' + v[k]).join(';') + '}';
      const page = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        + '<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + esc(title) + '</title>\n'
        + '<style>\n' + vars + '\n' + PAGE_CSS + '\n' + css + '\n</style>\n</head>\n<body>\n' + html + '\n</body>\n</html>\n';
      download(fileName() + '.html', 'text/html', page);
      return page;
    }
    function exportMarkdown() { const md = markedText(); download(fileName() + '.md', 'text/markdown', md); return md; }
    // Print or save as PDF: the note rendered into a container that only
    // print shows (see views.css), in the light theme.
    let printing = false;
    async function printNote() {
      if (printing) return;
      printing = true;
      try {
        const { html } = await exportHtml('print');
        let box = document.querySelector('.vw-print');
        if (!box) { box = make('div', 'vw-print'); box.setAttribute('aria-hidden', 'true'); document.body.appendChild(box); }
        const { v } = lightVars();
        Object.keys(v).forEach((k) => box.style.setProperty(k, v[k]));
        box.innerHTML = html;
        await Promise.race([
          Promise.all([...box.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })))),
          new Promise((r) => setTimeout(r, 4000)),
        ]);
        try { await document.fonts.ready; } catch {}
        const clear = () => { box.innerHTML = ''; };
        window.addEventListener('afterprint', clear, { once: true });
        (window.__vwPrint || window.print).call(window);
      } finally { printing = false; }
    }
    async function copyText(t) {
      try { await navigator.clipboard.writeText(t); return true; } catch {}
      return copyByEvent({ 'text/plain': t });
    }
    // The clipboard through a copy event, when navigator.clipboard is not
    // allowed: ours runs first, and nobody else's sees it.
    function copyByEvent(data) {
      let ok = false;
      const on = (e) => {
        e.preventDefault(); e.stopImmediatePropagation();
        Object.keys(data).forEach((k) => e.clipboardData.setData(k, data[k]));
        ok = true;
      };
      window.addEventListener('copy', on, true);
      try { document.execCommand('copy'); } catch {}
      window.removeEventListener('copy', on, true);
      if (!ok) Pad.toast('Could not reach the clipboard');
      return ok;
    }
    async function copyRich() {
      const { html } = await exportHtml('rich'), md = markedText();
      const doc = '<meta charset="utf-8">' + html;
      let ok = false;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([doc], { type: 'text/html' }), 'text/plain': new Blob([md], { type: 'text/plain' }) })]);
        ok = true;
      } catch { ok = copyByEvent({ 'text/html': doc, 'text/plain': md }); }
      if (ok) Pad.toast('Copied with its formatting — paste it into Mail, Docs or Slack');
    }
    async function copyMarkdown() { if (await copyText(markedText())) Pad.toast('Copied as Markdown'); }

    // --------------------------------------------------------------- import
    // A .md, .txt or .html file becomes a new note: picked from More, or
    // dropped on the page. (Dropped pictures are edit's.)
    const IMPORT_RE = /\.(md|markdown|mdown|txt|text|html?)$/i;
    let picker = null;
    function pickImport() {
      if (!picker) {
        picker = make('input');
        picker.type = 'file';
        picker.multiple = true;
        picker.accept = '.md,.markdown,.mdown,.txt,.text,.html,.htm,text/markdown,text/plain,text/html';
        picker.hidden = true;
        picker.onchange = () => { const files = [...picker.files]; picker.value = ''; importFiles(files); };
        document.body.appendChild(picker);
      }
      picker.click();
    }
    // HTML into Markdown: edit's converter when there is one, else its text.
    function htmlToMd(html) {
      const conv = window.EdHtmlToMd;
      try {
        if (typeof conv === 'function') return String(conv(html));
        if (conv && typeof conv.convert === 'function') return String(conv.convert(html));
      } catch {}
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('script, style, noscript, template, head').forEach((x) => x.remove());
      const out = [];
      const walk = (n) => {
        if (n.nodeType === 3) { out.push(n.nodeValue.replace(/\s+/g, ' ')); return; }
        if (n.nodeType !== 1) return;
        const tag = n.tagName, block = /^(P|DIV|H[1-6]|LI|TR|BR|PRE|BLOCKQUOTE|SECTION|ARTICLE|UL|OL|TABLE|HR)$/.test(tag);
        const wrap = /^(B|STRONG)$/.test(tag) ? '**' : /^(I|EM)$/.test(tag) ? '*' : tag === 'CODE' ? '`' : '';
        if (block) out.push('\n');
        if (/^H[1-6]$/.test(tag)) out.push('#'.repeat(+tag[1]) + ' ');
        if (tag === 'LI') out.push('- ');
        out.push(wrap);
        n.childNodes.forEach(walk);
        out.push(wrap);
        // A list item ends where the next begins, without a blank line.
        if (block && tag !== 'LI') out.push('\n');
      };
      walk(doc.body);
      return out.join('').split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
    }
    // opts.stay: bring them in without opening them; opts.pics: say that
    // pictures dropped with them were not added.
    async function importFiles(files, opts) {
      opts = opts || {};
      const ok = files.filter((f) => IMPORT_RE.test(f.name));
      if (!ok.length) { if (files.length) Pad.toast('Only .md, .txt and .html files can come in as notes'); return; }
      let last = null, n = 0;
      for (const f of ok) {
        if (f.size > 4 * 1024 * 1024) { Pad.toast('“' + f.name + '” is too big for a note (4 MB at most)'); continue; }
        let text = '';
        try { text = await f.text(); } catch { continue; }
        let title = f.name.replace(IMPORT_RE, '').trim() || 'Untitled';
        if (/\.html?$/i.test(f.name)) {
          const t = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(text);
          if (t && t[1].trim()) title = new DOMParser().parseFromString(t[1], 'text/html').body.textContent.trim() || title;
          text = htmlToMd(text);
        }
        try {
          last = await Pad.createDoc({ title, content: text.replace(/\r\n?/g, '\n'), folder: currentFolder(), language: 'markdown' });
          n++;
        } catch { Pad.toast('Could not import “' + f.name + '”'); }
      }
      if (!last) return;
      const said = n === 1 ? 'Imported “' + docTitle(last) + '”' : 'Imported ' + n + ' notes';
      if (opts.stay) { Pad.toast(said + (opts.pics ? ' — the pictures were not added (drop them on the text)' : ' into the notes list')); return; }
      goTo(last.id, () => { if (!read.on) editor.focus(); });
      Pad.toast(said);
    }
    // Files dragged in that are not pictures: ours, wherever they land.
    const fileDrag = (e) => {
      const dt = e.dataTransfer;
      if (!dt || ![...(dt.types || [])].includes('Files')) return false;
      const items = [...(dt.items || [])].filter((i) => i.kind === 'file');
      return items.length ? items.some((i) => !/^image\//.test(i.type)) : true;
    };
    let dropT = 0;
    window.addEventListener('dragover', (e) => {
      if (!fileDrag(e)) return;
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      document.body.classList.add('vw-dropping');
      clearTimeout(dropT);
      dropT = setTimeout(() => document.body.classList.remove('vw-dropping'), 180);
    }, true);
    window.addEventListener('drop', (e) => {
      document.body.classList.remove('vw-dropping');
      if (!fileDrag(e)) return;
      const files = [...e.dataTransfer.files], docs = files.filter((f) => !/^image\//.test(f.type));
      if (!docs.length) return;
      e.preventDefault();
      if (docs.length === files.length) { e.stopPropagation(); importFiles(docs); return; }
      // Pictures with them are edit's: the drop goes on to it, and it puts
      // them in this note where they land. So the notes come in without
      // opening (leaving this note would leave the pictures nowhere to go).
      const dom = editor.getDomNode();
      const taken = isMd() && dom && e.target instanceof Node && dom.contains(e.target);
      importFiles(docs, { stay: true, pics: !taken });
    }, true);

    // ------------------------------------------------------------- layers
    // The switcher and the shortcuts dialog: one at a time; Esc or a click
    // outside closes it, and focus goes back where it was.
    let layer = null;
    function openLayer(el) {
      closeLayer(true);
      closeWordCount();
      Pad.closeMenu();
      const back = make('div', 'vw-backdrop');
      document.body.append(back, el);
      layer = { el, back, ret: document.activeElement };
      back.addEventListener('mousedown', (e) => { e.preventDefault(); closeLayer(); });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLayer(); }
      });
      return layer;
    }
    function closeLayer(keepFocus) {
      if (!layer) return;
      const l = layer;
      layer = null;
      l.el.remove(); l.back.remove();
      if (keepFocus) return;
      if (read.on) read.root.focus({ preventScroll: true });
      else if (l.ret && l.ret.isConnected && l.ret !== document.body && !l.ret.closest('.monaco-editor')) l.ret.focus();
      else editor.focus();
    }

    // ---------------------------------------------------- shortcuts dialog
    // Every command with a key, and the pad's own, grouped, with a search.
    const PAD_KEYS = [
      ['Highlight', '⇧⌘H', 'Text'], ['Strike through', '⇧⌘X', 'Text'], ['Comment', '⌥⌘M', 'Text'],
      ['Undo', '⌘Z', 'Text'], ['Redo', '⇧⌘Z', 'Text'], ['Find', '⌘F', 'Text'], ['Replace', '⌥⌘F', 'Text'],
      ['Slash menu', '/', 'Insert'], ['Link to a note', '[[', 'Insert'],
      ['Full screen', '⌃⌘F', 'View'], ['Text size', '⌘= ⌘− ⌘0', 'View'], ['All commands', 'F1', 'View'], ['Go to heading', '⇧⌘O', 'View'],
      ['Save', '⌘S', 'Notes'], ['Notes list', '⌘\\', 'Notes'],
    ];
    const GROUPS = ['Text', 'Paragraph', 'Insert', 'View', 'Notes'];
    function shortcutRows() {
      const rows = [], keys = new Set(), names = new Set();
      const add = (label, kbd, group) => {
        const name = label.replace(/…$/, '').trim();
        // One row per thing: a module's Highlight (⇧⌘H) is the pad's.
        if (!kbd || keys.has(kbd) || names.has(name.toLowerCase())) return;
        keys.add(kbd); names.add(name.toLowerCase());
        rows.push({ label: name, kbd, group });
      };
      Pad.commands().forEach((c) => {
        if (!c.kbd) return;
        // Menu-less commands of other modules edit the text (move a line,
        // paste plain); the More menu's are about the view.
        const g = c.group || (c.menu === 'insert' ? 'Insert' : c.menu === 'format' ? (c.section === 'text' ? 'Text' : 'Paragraph')
          : c.menu ? 'View' : 'Text');
        add(c.label, c.kbd, GROUPS.includes(g) ? g : 'View');
      });
      PAD_KEYS.forEach(([l, k, g]) => add(l, k, g));
      return rows;
    }
    const kbdHtml = (k) => String(k).split(' ').filter(Boolean).map((x) => '<kbd>' + esc(x) + '</kbd>').join('');
    function openShortcuts() {
      if (layer && layer.el.classList.contains('vw-keys')) { closeLayer(); return; }
      const el = make('div', 'vw-dialog vw-keys');
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', 'Keyboard shortcuts');
      el.innerHTML = '<div class="vw-dialog-head"><h2>Keyboard shortcuts</h2><label class="vw-search">' + ICON.search
        + '<input type="search" placeholder="Search shortcuts" aria-label="Search shortcuts" spellcheck="false" autocomplete="off"></label>'
        + '<button type="button" class="vw-tbtn" data-act="close" title="Close (Esc)">' + ICON.close + '<span>Close</span></button></div>'
        + '<div class="vw-keys-body"></div>';
      openLayer(el);
      const body = el.querySelector('.vw-keys-body'), input = el.querySelector('input'), rows = shortcutRows();
      const paint = () => {
        const q = input.value.trim().toLowerCase();
        const hit = (r) => !q || r.label.toLowerCase().includes(q) || r.kbd.toLowerCase().includes(q) || r.group.toLowerCase().includes(q);
        const html = GROUPS.map((g) => {
          const list = rows.filter((r) => r.group === g && hit(r));
          return list.length ? '<section><h3>' + g + '</h3><dl>' + list.map((r) => '<div class="vw-krow"><dt>' + esc(r.label) + '</dt><dd>' + kbdHtml(r.kbd) + '</dd></div>').join('') + '</dl></section>' : '';
        }).join('');
        body.innerHTML = html || '<p class="vw-none">No shortcut matches “' + esc(input.value.trim()) + '”.</p>';
      };
      input.addEventListener('input', paint);
      el.querySelector('[data-act="close"]').onclick = () => closeLayer();
      paint();
      input.focus();
    }

    // -------------------------------------------------------- quick switcher
    // ⌘O: a few letters of a note's name (or its folder), ↑↓ and Enter.
    function fuzzy(q, s) {
      const t = s.toLowerCase();
      let qi = 0, score = 0, last = -2;
      const hits = [];
      for (let i = 0; i < t.length && qi < q.length; i++) {
        if (t[i] !== q[qi]) continue;
        let sc = 1;
        if (i === last + 1) sc += 4;
        if (i === 0 || /[\s\-_/.(]/.test(t[i - 1])) sc += 6;
        score += sc; hits.push(i); last = i; qi++;
      }
      if (qi < q.length) return null;
      score -= (hits[hits.length - 1] - hits[0] + 1 - q.length) * 0.2 + t.length * 0.02;
      if (t.startsWith(q)) score += 8;
      if (t === q) score += 16;
      return { score, hits };
    }
    function matchDoc(words, d) {
      const title = docTitle(d), folder = d.folder || '';
      let score = 0;
      const hits = new Set();
      for (const w of words) {
        const a = fuzzy(w, title), b = folder ? fuzzy(w, folder) : null;
        if (!a && !b) return null;
        if (a && (!b || a.score >= b.score * 0.6)) { score += a.score + 4; a.hits.forEach((h) => hits.add(h)); } else score += b.score * 0.6;
      }
      return { score, hits };
    }
    const marked = (s, hits) => [...s].map((ch, i) => (hits && hits.has(i) ? '<b>' + esc(ch) + '</b>' : esc(ch))).join('');
    const templateDocs = () => Pad.docs().filter((d) => /^templates(\/|$)/i.test(d.folder || ''));
    function openSwitcher(mode) {
      mode = mode === 'template' ? 'template' : 'open';
      const templates = mode === 'template';
      if (layer && layer.mode === mode) { closeLayer(); return; }
      const el = make('div', 'vw-dialog vw-qs');
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', templates ? 'New note from template' : 'Open a note');
      el.innerHTML = '<label class="vw-qs-in">' + (templates ? ICON.template : ICON.search)
        + '<input type="text" role="combobox" aria-expanded="true" aria-controls="vwQsList" aria-autocomplete="list" spellcheck="false" autocomplete="off" placeholder="'
        + (templates ? 'Pick a template…' : 'Open a note, or type a new name…') + '"></label>'
        + '<div class="vw-qs-list" id="vwQsList" role="listbox" aria-label="' + (templates ? 'Templates' : 'Notes') + '"></div>'
        + '<div class="vw-qs-foot"><span>' + kbdHtml('↑ ↓') + ' to move</span><span>' + kbdHtml('↵') + (templates ? ' to start a note from it' : ' to open')
        + '</span><span>' + kbdHtml('esc') + ' to close</span></div>';
      const l = openLayer(el);
      l.mode = mode;
      const input = el.querySelector('input'), listEl = el.querySelector('.vw-qs-list');
      const here = Pad.doc() && Pad.doc().id;
      let rows = [], sel = 0;
      const pool = () => (templates ? templateDocs() : Pad.docs());
      const mark = () => {
        listEl.querySelectorAll('.vw-qs-row').forEach((r) => r.setAttribute('aria-selected', String(+r.dataset.i === sel)));
        const cur = listEl.querySelector('[data-i="' + sel + '"]');
        if (cur) { cur.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', cur.id); }
        else input.removeAttribute('aria-activedescendant');
      };
      const paint = () => {
        const raw = input.value.trim(), q = raw.toLowerCase(), words = q.split(/\s+/).filter(Boolean), all = pool();
        if (!words.length) {
          // Nothing typed: the notes you opened last, then the rest.
          const rank = new Map(recentIds().map((id, i) => [id, i]));
          rows = all.filter((d) => templates || d.id !== here)
            .map((d, i) => ({ d, hits: null, r: rank.has(d.id) ? rank.get(d.id) : 1e3 + i }))
            .sort((a, b) => a.r - b.r).slice(0, 60);
        } else {
          rows = all.map((d) => { const m = matchDoc(words, d); return m && { d, hits: m.hits, score: m.score }; }).filter(Boolean)
            .sort((a, b) => b.score - a.score || (b.d.updatedAt || 0) - (a.d.updatedAt || 0)).slice(0, 60);
          if (!templates && !all.some((d) => docTitle(d).toLowerCase() === q)) rows.push({ create: raw });
        }
        sel = Math.min(sel, Math.max(0, rows.length - 1));
        listEl.innerHTML = rows.length ? rows.map((r, i) => (r.create
          ? '<div class="vw-qs-row vw-qs-create" role="option" id="vwQs' + i + '" data-i="' + i + '">' + ICON.plus + '<span class="vw-qs-t">Create note “' + esc(r.create) + '”</span></div>'
          : '<div class="vw-qs-row" role="option" id="vwQs' + i + '" data-i="' + i + '">' + (templates ? ICON.template : ICON.doc)
            + '<span class="vw-qs-t">' + marked(docTitle(r.d), r.hits) + '</span>'
            + (r.d.folder ? '<span class="vw-qs-f">' + esc(r.d.folder.split('/').join(' / ')) + '</span>' : '') + '</div>')).join('')
          : '<p class="vw-none">' + (templates ? 'No templates yet. Notes in a folder called “Templates” show here.' : 'No notes yet. Type a name to make one.') + '</p>';
        mark();
      };
      const choose = (i) => {
        const r = rows[i];
        if (!r) return;
        closeLayer(true);
        if (r.create) createAndOpen({ title: r.create });
        else if (templates) newFromTemplate(r.d);
        else goTo(r.d.id, () => { if (!read.on) editor.focus(); });
      };
      input.addEventListener('input', () => { sel = 0; paint(); });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) { e.preventDefault(); sel = Math.min(rows.length - 1, sel + 1); mark(); }
        else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
        else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
      });
      listEl.addEventListener('mousemove', (e) => {
        const r = e.target.closest('.vw-qs-row');
        if (r && +r.dataset.i !== sel) { sel = +r.dataset.i; mark(); }
      });
      listEl.addEventListener('mousedown', (e) => e.preventDefault());
      listEl.addEventListener('click', (e) => { const r = e.target.closest('.vw-qs-row'); if (r) choose(+r.dataset.i); });
      if (!Pad.docs().length) Pad.loadList().then(() => { if (layer && layer.el === el) paint(); });
      paint();
      input.focus();
    }

    // ------------------------------------------------- today and templates
    // {{date}}, {{time}} and {{title}}, and {{date:YYYY-MM-DD}} with a format
    // of your own, as Obsidian's templates have them.
    function fmtDate(d, f) {
      const two = (n) => String(n).padStart(2, '0');
      const M = d.toLocaleDateString('en-GB', { month: 'long' }), W = d.toLocaleDateString('en-GB', { weekday: 'long' });
      const T = { YYYY: d.getFullYear(), YY: two(d.getFullYear() % 100), MMMM: M, MMM: M.slice(0, 3), MM: two(d.getMonth() + 1), M: d.getMonth() + 1,
        DD: two(d.getDate()), D: d.getDate(), dddd: W, ddd: W.slice(0, 3), HH: two(d.getHours()), H: d.getHours(),
        hh: two(d.getHours() % 12 || 12), h: d.getHours() % 12 || 12, mm: two(d.getMinutes()), A: d.getHours() < 12 ? 'AM' : 'PM', a: d.getHours() < 12 ? 'am' : 'pm' };
      return f.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|A|a/g, (m, lit) => (lit != null ? lit : String(T[m])));
    }
    // The text with its variables filled in; also where the first {{title}}
    // landed, so it can be selected for you to type over.
    function fillTemplate(text, title, now) {
      let first = null, shift = 0;
      const out = String(text).replace(/\{\{\s*(date|time|title)(?::([^}]*))?\s*\}\}/gi, (m, k, f, at) => {
        k = k.toLowerCase();
        const v = k === 'title' ? title : fmtDate(now, f ? f.trim() : k === 'date' ? 'D MMM YYYY' : 'HH:mm');
        if (k === 'title' && first === null) first = [at + shift, at + shift + v.length];
        shift += v.length - m.length;
        return v;
      });
      return { text: out, title: first };
    }
    async function todayNote() {
      try { await Pad.loadList(); } catch {}
      const now = new Date(), title = fmtDate(now, 'YYYY-MM-DD');
      const have = Pad.docs().find((d) => docTitle(d) === title && /^daily$/i.test(d.folder || ''));
      if (have) { goTo(have.id, () => { if (read.on) return; editor.focus(); }); return; }
      const tpl = templateDocs().find((d) => docTitle(d).toLowerCase() === 'daily');
      const b = tpl ? await bodyOf(tpl.id, tpl.updatedAt) : null;
      const content = b ? fillTemplate(b.content, title, now).text : '# ' + fmtDate(now, 'dddd, D MMM YYYY') + '\n\n';
      await createAndOpen({ title, content, folder: 'Daily' });
    }
    async function newFromTemplate(d) {
      if (!d) {
        if (!templateDocs().length) { try { await Pad.loadList(); } catch {} }
        if (!templateDocs().length) { Pad.toast('No templates yet — put notes in a folder called “Templates”'); return; }
        openSwitcher('template');
        return;
      }
      const b = await bodyOf(d.id, d.updatedAt);
      if (!b) { Pad.toast('Could not read that template'); return; }
      const filled = fillTemplate(b.content, 'Untitled', new Date());
      const first = (filled.text.split('\n').find((x) => x.trim()) || '').replace(/^#+\s*/, '').trim().slice(0, 80);
      await createAndOpen({ title: first || 'Untitled', content: filled.text, select: filled.title });
    }

    // ------------------------------------------------------------ commands
    const cmd = (def) => Pad.command(def);
    cmd({ id: 'readingView', label: 'Reading view', title: () => (read.on ? 'Edit' : 'Reading view'), menu: 'more', section: 'view',
      kbd: '⌘E', keys: [K.CtrlCmd | C.KeyE], when: 'md', group: 'View', run: toggleReading });
    cmd({ id: 'outline', label: 'Outline beside the page', title: () => (Pad.setting('outline') === 'off' ? 'Show outline' : 'Hide outline'),
      menu: 'more', section: 'view', when: 'md', group: 'View', run: toggleOutline });
    cmd({ id: 'history', label: 'Version history', title: () => (hist.on ? 'Close version history' : 'Version history'), menu: 'more', section: 'view',
      kbd: '⌥⇧⌘H', keys: [K.CtrlCmd | K.Alt | K.Shift | C.KeyH], when: 'any', group: 'View', run: toggleHistory });
    cmd({ id: 'wordCount', label: 'Word count', kbd: '⇧⌘C', keys: [K.CtrlCmd | K.Shift | C.KeyC], when: 'prose', group: 'View', run: toggleWordCount });
    cmd({ id: 'quickOpen', label: 'Open a note…', menu: 'more', section: 'notes', kbd: '⌘O', keys: [K.CtrlCmd | C.KeyO], when: 'any', group: 'Notes',
      run: () => openSwitcher('open') });
    cmd({ id: 'back', label: 'Back to the previous note', kbd: '⌥⌘←', keys: [K.CtrlCmd | K.Alt | C.LeftArrow], when: 'any', group: 'Notes', run: () => step(-1) });
    cmd({ id: 'forward', label: 'Forward to the next note', kbd: '⌥⌘→', keys: [K.CtrlCmd | K.Alt | C.RightArrow], when: 'any', group: 'Notes', run: () => step(1) });
    cmd({ id: 'today', label: 'Today’s note', menu: 'more', section: 'notes', when: 'any', group: 'Notes', run: todayNote });
    cmd({ id: 'fromTemplate', label: 'New note from template…', menu: 'more', section: 'notes', when: 'any', group: 'Notes', run: () => newFromTemplate() });
    cmd({ id: 'exportMd', label: 'Download as Markdown (.md)', menu: 'more', section: 'export', when: 'md', run: exportMarkdown });
    cmd({ id: 'exportHtml', label: 'Download as web page (.html)', menu: 'more', section: 'export', when: 'md', run: exportPage });
    cmd({ id: 'print', label: 'Print or save as PDF…', menu: 'more', section: 'export', kbd: '⌘P', keys: [K.CtrlCmd | C.KeyP], when: 'md', group: 'Notes', run: printNote });
    cmd({ id: 'copyRich', label: 'Copy as rich text', menu: 'more', section: 'export', when: 'md', run: copyRich });
    cmd({ id: 'copyMd', label: 'Copy as Markdown', menu: 'more', section: 'export', when: 'md', run: copyMarkdown });
    cmd({ id: 'import', label: 'Import a file…', menu: 'more', section: 'file', when: 'any', run: pickImport });
    cmd({ id: 'shortcuts', label: 'Keyboard shortcuts', menu: 'more', section: 'help', kbd: '⌘/', keys: [K.CtrlCmd | C.Slash], when: 'md', group: 'View', run: openShortcuts });

    // The same keys when the editor does not have focus (the reading view,
    // the title, the notes list): Monaco only hears its own.
    let fsLeftAt = 0, fsWas = document.body.classList.contains('fs');
    new MutationObserver(() => {
      const fs = document.body.classList.contains('fs');
      if (fsWas && !fs) fsLeftAt = Date.now();
      fsWas = fs;
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented) return;
      const t = e.target;
      if (t && t.closest && t.closest('.monaco-editor')) return;
      const code = e.code, k = (e.key || '').toLowerCase();
      const is = (c, key) => code === c || k === key;
      if (e.key === 'Escape') {
        if (layer || (t && t.closest && t.closest('input, textarea, select, .menu'))) return;
        // Full screen went first, on this same press (the pad's own Esc).
        if (Date.now() - fsLeftAt < 80) return;
        if (wc.el && !wc.el.hidden) { e.preventDefault(); closeWordCount(); return; }
        if (hist.on) { e.preventDefault(); closeHistory(); return; }
        if (read.on && !document.body.classList.contains('side-open')) { e.preventDefault(); setReading(false); }
        return;
      }
      if (!e.metaKey || e.ctrlKey) return;
      const run = (fn) => { e.preventDefault(); e.stopPropagation(); fn(); };
      if (!e.altKey && !e.shiftKey) {
        if (is('KeyE', 'e') && isMd()) return run(toggleReading);
        if (is('KeyO', 'o')) return run(() => openSwitcher('open'));
        if (is('Slash', '/')) return run(openShortcuts);
        if (is('KeyP', 'p') && isMd()) return run(printNote);
      } else if (e.shiftKey && !e.altKey) {
        if (is('KeyC', 'c') && isProse() && !(t && t.closest && t.closest('input, textarea'))) return run(toggleWordCount);
      } else if (e.shiftKey && e.altKey) {
        if (code === 'KeyH') return run(toggleHistory);
      } else if (e.altKey) {
        if (e.key === 'ArrowLeft') return run(() => step(-1));
        if (e.key === 'ArrowRight') return run(() => step(1));
      }
    });
    // Esc for the word count while writing: it shows over the editor.
    window.addEventListener('keydown', (e) => {
      // Handled: the pad's own Esc (full screen) and ours below leave it be.
      if (e.key === 'Escape' && wc.el && !wc.el.hidden && !layer) { e.preventDefault(); closeWordCount(); }
    }, true);
    // Insert, Format, Highlight, Strike and Comment act on the text you are
    // writing: not while reading or looking through history.
    window.addEventListener('click', (e) => {
      if (!read.on && !hist.on) return;
      const b = e.target.closest && e.target.closest(TOOLS.map((x) => '#' + x).join(','));
      if (!b) return;
      e.preventDefault(); e.stopImmediatePropagation();
      Pad.toast(hist.on ? 'Close version history to edit' : 'Reading view — press ⌘E to edit');
    }, true);

    // --------------------------------------------------------------- events
    Pad.on('open', (d, keep) => {
      onOpenNav(d, keep);
      if (hist.on && (!d || d.id !== hist.docId)) closeHistory();
      if (read.on) {
        if (!d || !isMd()) setReading(false);
        else {
          renderReading(!!keep);
          if (!keep) read.root.scrollTop = 0;
          // The pad focuses the editor once a note is open; reading keeps it.
          setTimeout(() => { if (read.on && !layer) read.root.focus({ preventScroll: true }); }, 0);
        }
      }
      wc.total = null;
      readHeadings();
      placeOutline();
      maybeBacklinks();
      paintWordsSoon();
    });
    Pad.on('lang', () => {
      if (read.on && !isMd()) setReading(false);
      wc.total = null;
      readHeadings();
      placeOutline();
      paintWordsSoon();
    });
    Pad.on('list', () => {
      if (read.on && textNow().includes('[[')) renderReadingSoon();
      // A rename (by the first line, or by hand) changes what links here.
      maybeBacklinks();
    });
    Pad.on('theme', () => { colorCache.clear(); if (read.on) renderReadingSoon(); });
    Pad.on('size', () => {
      if (read.root) read.root.style.setProperty('--vw-size', Pad.fontSize() + 'px');
      if (hist.view) hist.view.style.setProperty('--vw-size', Pad.fontSize() + 'px');
    });
    Pad.on('setting', (name) => { if (name === 'outline') { placeOutline(); outlineCurrentSoon(); } });
    let histTimer = 0;
    editor.onDidChangeModelContent((e) => {
      if (read.on && !e.isFlush) renderReadingSoon();
      // Changed elsewhere while you look through history: compare with that.
      if (hist.on && hist.sel >= 0) { clearTimeout(histTimer); histTimer = setTimeout(() => { if (hist.on && hist.sel >= 0) showVersion(hist.sel, true); }, 200); }
      outlineTextChanged();
    });
    editor.onDidScrollChange(outlineCurrentSoon);
    editor.onDidChangeCursorPosition(outlineCurrentSoon);
    editor.onDidFocusEditorText(outlineCurrentSoon);
    editor.onDidLayoutChange(outlinePlaceSoon);
    new ResizeObserver(outlinePlaceSoon).observe($('editwrap'));
    window.addEventListener('resize', outlinePlaceSoon);

    // For other modules, and for checks.
    window.TNViews = {
      isReading: () => read.on, setReading, toggleReading,
      openHistory, closeHistory, isHistory: () => hist.on,
      toggleWordCount, openSwitcher, openShortcuts, back: () => step(-1), forward: () => step(1),
      todayNote, newFromTemplate, exportHtml, exportPage, exportMarkdown, markedText, printNote, copyRich, copyMarkdown,
      importFiles, diffLines, diffEdits, putText, fillTemplate, fmtDate, whenText, wordDelta, statsOf,
    };
  });
})();
