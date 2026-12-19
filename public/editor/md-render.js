/*
 * md-render — a note's Markdown as HTML that is safe to put in innerHTML.
 *
 * Used by the reading view, export and rich copy (views, edit) and by note
 * embeds (live). Pure: no DOM and no editor, so the Node tests can load it.
 * The one exception is loadKatex(), which needs a page to put KaTeX in.
 *
 * Safety is the point of this file. Every piece of the note reaches the
 * output either escaped, or as one of the few tags written here; a url only
 * ever comes out of safeUrl(). HTML handed back by the caller's own hooks
 * (highlight, math, embed) is trusted as it is, so those must escape.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MdRender = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const G = typeof globalThis !== 'undefined' ? globalThis : {};
  // md-core's slug when it is there, so heading ids match the outline's.
  // In Node it is required; on the page it is the MdCore global.
  let nodeCore = null;
  if (typeof module === 'object' && module.exports && typeof require === 'function') {
    try { nodeCore = require('./md-core.js'); } catch (e) { nodeCore = null; }
  }
  const core = () => G.MdCore || nodeCore;

  const KATEX_VERSION = '0.16.47';
  const MAX_NEST = 40;          // quotes and lists deeper than this are shown as text
  const MAX_INLINE_DEPTH = 20;  // links and tags inside each other

  // ------------------------------------------------------------ escaping, urls
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function escapeHtml(s) { return s == null ? '' : String(s).replace(/[&<>"']/g, (c) => ESC[c]); }

  // Only http(s), mailto, #anchors and this app's own uploads may become an
  // href or src (and base64 pictures, for images). Everything else —
  // javascript:, data:text/html, vbscript:, relative paths — stays text.
  // The same rule as the app's renderer in public/index.html.
  function safeUrl(raw, forImage) {
    const url = String(raw == null ? '' : raw).trim();
    if (!url) return '';
    if (/^(https?:|mailto:)/i.test(url)) return url;
    if (/^\/assets\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(url)) return url;
    if (forImage && /^data:image\/(png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i.test(url)) return url;
    if (/^#/.test(url)) return url;
    return '';
  }

  // Heading ids are md-core's (slug of what a reader sees of the heading),
  // so the outline, [[#Heading]] links and the reading view agree. These
  // stand-ins only run if md-core is missing.
  function slugOf(text) {
    const c = core();
    if (c && typeof c.slug === 'function') {
      try { const s = c.slug(text); if (typeof s === 'string') return s; } catch (e) { /* use ours */ }
    }
    return String(text).toLowerCase().trim().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
  }
  const UNESC = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
  function plainOf(text) {
    const c = core();
    if (c && typeof c.plain === 'function') {
      try { const p = c.plain(text); if (typeof p === 'string') return p.trim(); } catch (e) { /* use ours */ }
    }
    return renderInline(text).replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (m, e) => UNESC[e]).trim();
  }

  // ------------------------------------------------------------------- marks
  // The pad keeps highlights and strikes beside the text, as offsets. They
  // go into each piece of inline text as private-use characters just before
  // it is parsed, and come out as <mark>/<del> around every run of text they
  // cover — never around a tag, so the HTML stays well formed however a mark
  // crosses bold, links or lines.
  const HL_A = '\uE010', HL_B = '\uE011', ST_A = '\uE012', ST_B = '\uE013';
  const OP_A = '\uE014', OP_B = '\uE015';   // around a hook's HTML: leave it alone
  const SENT = /[\uE010-\uE015]/g;
  const isSent = (c) => c >= '\uE010' && c <= '\uE015';
  // Characters that are markup when they sit next to each other: a mark
  // edge is moved out of such a run so `**` or `[[` is never split.
  const SYNTAX = '*_~=`$[]()!\\<>%#^|';

  function normMarks(marks, len) {
    if (!Array.isArray(marks) || !marks.length) return null;
    const out = [];
    marks.forEach((m) => {
      if (!m) return;
      const s = Math.max(0, +m.start), e = Math.min(len, +m.end);
      if (!(e > s)) return;
      out.push({ start: s, end: e, st: m.kind === 'strike' });
    });
    return out.length ? out : null;
  }
  function lowerBound(map, x) {
    let lo = 0, hi = map.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (map[mid] < x) lo = mid + 1; else hi = mid; }
    return lo;
  }
  function withMarks(chunk, ctx) {
    const t = chunk.t, map = chunk.map;
    if (!map || !t.length || !ctx.marks) return t;
    const lo = map[0], hi = map[map.length - 1] + 1;
    const ins = [];
    ctx.marks.forEach((m) => {
      if (m.end <= lo || m.start >= hi) return;
      let a = lowerBound(map, m.start), b = lowerBound(map, m.end);
      while (a > 0 && a < t.length && SYNTAX.includes(t[a - 1]) && SYNTAX.includes(t[a])) a--;
      while (b > 0 && b < t.length && SYNTAX.includes(t[b - 1]) && SYNTAX.includes(t[b])) b++;
      if (a >= b) return;
      ins.push([a, 1, m.st ? ST_A : HL_A], [b, 0, m.st ? ST_B : HL_B]);
    });
    if (!ins.length) return t;
    ins.sort((x, y) => x[0] - y[0] || x[1] - y[1]);   // closes before opens at one spot
    let out = '', last = 0;
    ins.forEach(([i, , ch]) => { out += t.slice(last, i) + ch; last = i; });
    return out + t.slice(last);
  }
  function applyMarks(html) {
    if (!/[\uE010-\uE013]/.test(html)) return html.indexOf(OP_A) < 0 ? html : html.replace(SENT, '');
    let out = '', buf = '', hl = 0, st = 0, i = 0;
    const flush = () => {
      if (!buf) return;
      let s = buf;
      if (st > 0) s = '<del class="md-strike">' + s + '</del>';
      if (hl > 0) s = '<mark class="md-hl">' + s + '</mark>';
      out += s; buf = '';
    };
    while (i < html.length) {
      const c = html[i];
      if (c === '<') {
        flush();
        const j = html.indexOf('>', i);
        const end = j < 0 ? html.length : j + 1;
        out += html.slice(i, end); i = end; continue;
      }
      if (c === OP_A) {
        flush();
        const j = html.indexOf(OP_B, i + 1);
        const end = j < 0 ? html.length : j;
        out += html.slice(i + 1, end); i = end + 1; continue;
      }
      if (c === HL_A) { flush(); hl++; } else if (c === HL_B) { flush(); hl = Math.max(0, hl - 1); }
      else if (c === ST_A) { flush(); st++; } else if (c === ST_B) { flush(); st = Math.max(0, st - 1); }
      else if (c !== OP_B) buf += c;
      i++;
    }
    flush();
    return out;
  }

  // ------------------------------------------------------------------- lines
  // A line is { t: text, off: where t starts in the source, n: line number }.
  // Every line the parser handles is a slice of one source line, so the
  // offset of any character is known — that is what lets marks find it.
  function splitLines(src) {
    const out = [], re = /\r\n|\r|\n/g;
    let last = 0, n = 1, m;
    while ((m = re.exec(src))) { out.push({ t: src.slice(last, m.index), off: last, n: n++ }); last = m.index + m[0].length; }
    out.push({ t: src.slice(last), off: last, n });
    return out;
  }
  const sub = (l, a, b) => ({ t: b === undefined ? l.t.slice(a) : l.t.slice(a, b), off: l.off + a, n: l.n });
  const blankOf = (l) => ({ t: '', off: l.off + l.t.length, n: l.n });
  const leadWs = (t) => /^[ \t]*/.exec(t)[0].length;
  function colsOf(ws, from) {
    let col = from || 0;
    for (const c of ws) col = c === '\t' ? col + 4 - (col % 4) : col + 1;
    return col - (from || 0);
  }
  const indentCols = (t) => colsOf(/^[ \t]*/.exec(t)[0], 0);
  // Remove up to `cols` columns of indentation.
  function dedent(l, cols) {
    let col = 0, i = 0;
    while (i < l.t.length && col < cols) {
      const c = l.t[i];
      if (c === ' ') col++; else if (c === '\t') col += 4 - (col % 4); else break;
      i++;
    }
    return sub(l, i);
  }
  // Lines joined into one piece of inline text, with each character's
  // source offset when there are marks to place.
  function chunkOf(parts, ctx) {
    const t = parts.map((p) => p.t).join('\n');
    if (!ctx.marks) return { t, map: null };
    const map = new Array(t.length);
    let k = 0;
    parts.forEach((p, idx) => {
      for (let i = 0; i < p.t.length; i++) map[k++] = p.off + i;
      if (idx < parts.length - 1) map[k++] = p.off + p.t.length;
    });
    return { t, map };
  }

  // ------------------------------------------------------------------ inline
  const PUNCT = /[!-/:-@[-`{-~]/;          // ASCII punctuation: what a backslash escapes
  const UPUNCT = /[\p{P}\p{S}]/u;
  const WS = /\s/;
  const isSpace = (c) => c === undefined || WS.test(c);
  const isPunct = (c) => c !== undefined && UPUNCT.test(c);
  function prevCh(s, i) { let j = i - 1; while (j >= 0 && isSent(s[j])) j--; return j >= 0 ? s[j] : undefined; }
  function nextCh(s, i) { let j = i; while (j < s.length && isSent(s[j])) j++; return j < s.length ? s[j] : undefined; }
  const unescape = (s) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');
  // Where the spaces at the end of t start and stop, looking past mark
  // characters at the very end.
  function tailSpaces(t) {
    let j = t.length;
    while (j > 0 && isSent(t[j - 1])) j--;
    let k = j;
    while (k > 0 && (t[k - 1] === ' ' || t[k - 1] === '\t')) k--;
    return [k, j];
  }
  const sentsIn = (s) => { const m = s.match(SENT); return m ? m.join('') : ''; };

  const SPECIAL = /[\\`$<!\[^*_~=#%&\nhH]/g;
  const RX_AUTO = /<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/y;
  const RX_EMAIL = /<([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/y;
  const RX_BR = /<br[ \t]*\/?>/iy;
  const RX_TAG = /<(u|sup|sub|kbd|mark|s)>/iy;
  const RX_WIKI = /\[\[([^[\]\n]+)\]\]/y;
  const RX_FOOTREF = /\[\^([^[\]\s]{1,200})\]/y;
  const RX_BLOCKID = /\^[A-Za-z0-9-]+(?=[ \t\uE010-\uE015]*(?:\n|$))/y;
  const RX_TAGNAME = /[\p{L}\p{N}\p{M}_/-]+/uy;
  const RX_BARE = /https?:\/\/[^\s<>"`\uE010-\uE015]+/iy;
  const RX_HTTP = /https?:\/\//iy;
  const RX_ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|[A-Za-z][A-Za-z0-9]{1,31});/y;
  const CLOSE_TAG = {};
  const at = (rx, s, i) => { rx.lastIndex = i; return rx.exec(s); };

  // Bracket pairs, so a link's text is found in one pass however many
  // brackets a paragraph has.
  function matchBrackets(s) {
    const m = new Int32Array(s.length).fill(-1), st = [];
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === '[') st.push(i);
      else if (c === ']' && st.length) m[st.pop()] = i;
    }
    return m;
  }
  // The searches below remember where they last failed: a closer that was
  // not there after position p is not there after any later position
  // either, which keeps a paragraph full of stray $ or ` linear.
  function findTicks(s, from, len, memo) {
    const key = 't' + len;
    if (memo[key] !== undefined && from >= memo[key]) return -1;
    let k = s.indexOf('`', from);
    while (k >= 0) {
      let e = k;
      while (s[e] === '`') e++;
      if (e - k === len) return k;
      k = s.indexOf('`', e);
    }
    memo[key] = from;
    return -1;
  }
  function findDollar(s, from, memo) {
    if (memo.d !== undefined && from >= memo.d) return -1;
    let k = s.indexOf('$', from);
    while (k >= 0) {
      const p = s[k - 1], q = s[k + 1];
      if (k > from && !WS.test(p) && p !== '\\' && !(q >= '0' && q <= '9')) return k;
      k = s.indexOf('$', k + 1);
    }
    memo.d = from;
    return -1;
  }
  function findStr(s, str, from, memo, key) {
    if (memo[key] !== undefined && from >= memo[key]) return -1;
    const k = s.indexOf(str, from);
    if (k < 0) memo[key] = from;
    return k;
  }
  function findCloseTag(s, from, name, memo) {
    const key = 'c' + name;
    if (memo[key] !== undefined && from >= memo[key]) return -1;
    const rx = CLOSE_TAG[name] || (CLOSE_TAG[name] = new RegExp('</' + name + '>', 'gi'));
    rx.lastIndex = from;
    const m = rx.exec(s);
    if (!m) { memo[key] = from; return -1; }
    return m.index;
  }
  function trimUrl(u) {
    let open = 0, close = 0, ob = 0, cb = 0;
    for (const c of u) { if (c === '(') open++; else if (c === ')') close++; else if (c === '[') ob++; else if (c === ']') cb++; }
    let end = u.length;
    while (end > 0) {
      const c = u[end - 1];
      if ('?!.,:;*_~\''.includes(c)) { end--; continue; }
      if (c === ')' && close > open) { close--; end--; continue; }
      if (c === ']' && cb > ob) { cb--; end--; continue; }
      break;
    }
    return u.slice(0, end);
  }
  // [text](url "title"): the destination, with balanced parentheses.
  function parseDest(s, p, memo) {
    const n = s.length;
    let i = p;
    while (i < n && (s[i] === ' ' || s[i] === '\t' || s[i] === '\n')) i++;
    let url;
    if (s[i] === '<') {
      const j = findStr(s, '>', i + 1, memo, 'ga');
      if (j < 0) return null;
      url = s.slice(i + 1, j);
      if (/[\n<]/.test(url)) return null;
      url = url.replace(/ /g, '%20');
      i = j + 1;
    } else {
      const st = i;
      let depth = 0;
      while (i < n) {
        const c = s[i];
        if (c === '\\' && i + 1 < n && PUNCT.test(s[i + 1])) { i += 2; continue; }
        if (c === '(') { if (++depth > 32) return null; } else if (c === ')') { if (depth === 0) break; depth--; } else if (WS.test(c)) break;
        i++;
      }
      if (depth !== 0) return null;
      url = s.slice(st, i);
    }
    let j = i;
    while (j < n && (s[j] === ' ' || s[j] === '\t' || s[j] === '\n')) j++;
    let title = '';
    if (j > i && (s[j] === '"' || s[j] === "'" || s[j] === '(')) {
      const q = s[j] === '(' ? ')' : s[j], key = 'q' + q;
      if (memo[key] !== undefined && j >= memo[key]) return null;
      let k = j + 1;
      while (k < n && s[k] !== q) { if (s[k] === '\\') k++; k++; }
      if (k >= n) { memo[key] = j; return null; }
      title = s.slice(j + 1, k);
      j = k + 1;
      while (j < n && (s[j] === ' ' || s[j] === '\t' || s[j] === '\n')) j++;
    }
    if (s[j] !== ')') return null;
    return { url: unescape(url), title: unescape(title), end: j + 1 };
  }
  const normLabel = (s) => s.replace(SENT, '').trim().replace(/\s+/g, ' ').toLowerCase();

  function linkOpen(u, title, cls) {
    const ext = /^https?:/i.test(u) || /^\/assets\//.test(u);
    return '<a' + (cls ? ' class="' + cls + '"' : '') + ' href="' + escapeHtml(u) + '"'
      + (title ? ' title="' + escapeHtml(title) + '"' : '')
      + (ext ? ' target="_blank" rel="noopener noreferrer"' : '') + '>';
  }
  // ![alt|300](url), ![alt|300x200](url), ![alt|center](url): the size (and
  // the app's alignment) read off the end, so an alt may keep a pipe.
  function imgSize(alt) {
    const bits = alt.split('|');
    let w = 0, h = 0, align = '';
    while (bits.length > 1) {
      const last = bits[bits.length - 1].trim();
      const m = /^(\d{1,4})(?:x(\d{1,4}))?$/i.exec(last);
      if (!w && m) { w = +m[1]; h = m[2] ? +m[2] : 0; bits.pop(); continue; }
      if (!align && /^(left|center|right)$/i.test(last)) { align = last.toLowerCase(); bits.pop(); continue; }
      break;
    }
    return { alt: bits.join('|').trim(), w, h, align };
  }
  function imgTag(u, alt, title, w, h, align) {
    const style = (w ? 'width:' + w + 'px;' : '') + (h ? 'height:' + h + 'px;' : '');
    return '<img class="md-img" src="' + escapeHtml(u) + '" alt="' + escapeHtml(alt) + '"'
      + (title ? ' title="' + escapeHtml(title) + '"' : '') + ' loading="lazy"'
      + (style ? ' style="' + style.slice(0, -1) + '"' : '')
      + (align ? ' data-align="' + align + '"' : '') + '>';
  }
  const isImageName = (t) => /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(t);

  // [[target#heading|alias]] taken apart. `shown` keeps any mark characters
  // so a highlight over a link's words still shows; `rest` carries the ones
  // that sat in the hidden parts.
  function wikiParts(raw) {
    const bar = raw.search(/\\?\|/);
    const rt = bar >= 0 ? raw.slice(0, bar) : raw;
    const ra = bar >= 0 ? raw.slice(bar + (raw[bar] === '\\' ? 2 : 1)) : '';
    const hash = rt.indexOf('#');
    const rtarget = hash >= 0 ? rt.slice(0, hash) : rt;
    const rhead = hash >= 0 ? rt.slice(hash + 1) : '';
    const clean = (x) => x.replace(SENT, '').trim();
    const target = clean(rtarget), head = clean(rhead), alias = clean(ra);
    const block = head[0] === '^' ? head.slice(1) : '';
    const heading = block ? '' : head;
    let shown, rest = '';
    if (alias) { shown = ra.trim(); rest = sentsIn(rt); }
    else if (!target) shown = rhead.trim();
    else if (heading) shown = rtarget.trim() + ' > ' + rhead.trim();
    else { shown = rtarget.trim(); rest = sentsIn(rhead); }
    return { target, heading, block, alias, shown, rest };
  }
  function resolve(ctx, name) {
    if (typeof ctx.opts.resolve !== 'function' || !name) return null;
    try {
      const hit = ctx.opts.resolve(name.replace(/\.md$/i, ''));
      return hit && hit.id != null ? hit : null;
    } catch (e) { return null; }
  }
  function wikiHtml(w, ctx, extra) {
    let cls = 'md-wikilink' + (extra || ''), attrs = '';
    if (w.target) {
      const hit = resolve(ctx, w.target);
      if (hit) attrs += ' data-doc="' + escapeHtml(hit.id) + '"';
      else if (typeof ctx.opts.resolve === 'function') { cls += ' missing'; attrs += ' data-new="' + escapeHtml(w.target) + '"'; }
      attrs += ' data-target="' + escapeHtml(w.target) + '"';
    }
    if (w.heading) attrs += ' data-heading="' + escapeHtml(w.heading) + '"';
    if (w.block) attrs += ' data-block="' + escapeHtml(w.block) + '"';
    return '<a class="' + cls + '"' + attrs + '>' + escapeHtml(w.shown || w.target) + '</a>' + w.rest;
  }
  function callMath(ctx, tex, display) {
    if (typeof ctx.opts.math !== 'function') return null;
    try { const h = ctx.opts.math(tex, display); return typeof h === 'string' ? h : null; } catch (e) { return null; }
  }
  // Inside a link's text the number is not a link of its own: a link
  // inside a link would end the outer one early. It is still counted, and
  // the footnote is still listed at the end.
  function refHtml(ctx, num, k, inLink) {
    const P = ctx.idp;
    return '<sup class="md-fn" id="' + P + 'fnref-' + num + (k > 1 ? '-' + k : '') + '">'
      + (inLink ? num : '<a href="#' + P + 'fn-' + num + '">' + num + '</a>') + '</sup>';
  }

  // One piece of inline text to HTML. fl: { link: inside a link's text,
  // table: inside a table cell, depth }.
  function inline(s, ctx, fl) {
    fl = fl || {};
    const depth = fl.depth || 0;
    const nodes = [], memo = {};
    let text = '', br = null;
    const flush = () => { if (text) { nodes.push({ k: 't', s: text }); text = ''; } };
    const html = (h) => { flush(); nodes.push({ k: 'h', s: h }); };
    const brackets = () => br || (br = matchBrackets(s));
    const deeper = (extra) => Object.assign({}, fl, extra, { depth: depth + 1 });
    // Drop the spaces before a line end; say how many there were. Done on
    // the last text node after a flush, never by reading the growing text
    // buffer — that would make V8 copy the whole paragraph on every line.
    function trimEnd() {
      flush();
      const last = nodes[nodes.length - 1];
      if (!last || last.k !== 't') return 0;
      const [k, j] = tailSpaces(last.s);
      if (k < j) last.s = last.s.slice(0, k) + last.s.slice(j);
      return j - k;
    }

    function lineBreak(at, hard) {
      const spaces = trimEnd();
      if (hard || spaces >= 2 || ctx.opts.breaks) html('<br>');
      text += '\n';
      let k = at + 1;
      while (s[k] === ' ' || s[k] === '\t') k++;
      return k;
    }
    function escape(i) {
      const d = s[i + 1];
      if (d === '\n') return lineBreak(i + 1, true);
      if (d !== undefined && PUNCT.test(d)) { text += d; return i + 2; }
      return -1;
    }
    function codeSpan(i) {
      let e = i;
      while (s[e] === '`') e++;
      const len = e - i, close = findTicks(s, e, len, memo);
      if (close < 0) { text += s.slice(i, e); return e; }
      let code = s.slice(e, close).replace(/\n/g, ' ');
      if (fl.table) code = code.replace(/\\\|/g, '|');
      if (code[0] === ' ' && code[code.length - 1] === ' ' && /[^ ]/.test(code)) code = code.slice(1, -1);
      html('<code>' + escapeHtml(code) + '</code>');
      return close + len;
    }
    function pushMath(raw, display) {
      const tex = raw.replace(SENT, '');
      const out = callMath(ctx, tex, display);
      html(out !== null ? OP_A + out + OP_B : '<code class="md-math">' + escapeHtml(tex) + '</code>');
      text += sentsIn(raw);
    }
    function math(i) {
      if (s[i + 1] === '$') {
        const close = s.indexOf('$$', i + 2);
        if (close > i + 2) { pushMath(s.slice(i + 2, close), true); return close + 2; }
        text += '$$';
        return i + 2;
      }
      if (isSpace(s[i + 1])) return -1;
      const close = findDollar(s, i + 1, memo);
      if (close < 0) return -1;
      pushMath(s.slice(i + 1, close), false);
      return close + 1;
    }
    function angle(i) {
      let m;
      if ((m = at(RX_AUTO, s, i))) {
        const u = fl.link ? '' : safeUrl(m[1].replace(SENT, ''));
        if (!u) return -1;
        html(linkOpen(u, '', 'md-autolink') + escapeHtml(m[1]) + '</a>');
        return i + m[0].length;
      }
      if ((m = at(RX_EMAIL, s, i))) {
        if (fl.link) return -1;
        html(linkOpen('mailto:' + m[1].replace(SENT, ''), '', 'md-autolink') + escapeHtml(m[1]) + '</a>');
        return i + m[0].length;
      }
      if (s.startsWith('<!--', i)) {
        const close = findStr(s, '-->', i + 4, memo, 'hc');
        if (close < 0) return -1;
        const body = s.slice(i, close + 3);
        if (ctx.opts.stripComments === false) html('<span class="md-comment">' + escapeHtml(body) + '</span>');
        else text += sentsIn(body);
        return close + 3;
      }
      if ((m = at(RX_BR, s, i))) { html('<br>'); return i + m[0].length; }
      if ((m = at(RX_TAG, s, i))) {
        const name = m[1].toLowerCase(), start = i + m[0].length;
        const close = depth < MAX_INLINE_DEPTH ? findCloseTag(s, start, name, memo) : -1;
        if (close < 0) return -1;
        html('<' + name + '>' + inline(s.slice(start, close), ctx, deeper()) + '</' + name + '>');
        return close + name.length + 3;
      }
      return -1;
    }
    function embedInline(raw) {
      const w = wikiParts(raw);
      const u = isImageName(w.target) ? safeUrl(w.target, true) : '';
      if (!u) return wikiHtml(w, ctx, ' md-embed-link');
      const size = imgSize(/^\d{1,4}(x\d{1,4})?$/i.test(w.alias) ? '|' + w.alias : w.alias);
      const name = w.target.split('/').pop();
      return imgTag(u, size.alt || name, '', size.w, size.h, size.align) + sentsIn(raw);
    }
    function linkLike(i, img) {
      if (depth >= MAX_INLINE_DEPTH) return -1;
      const close = brackets()[i];
      if (close < 0) return -1;
      const start = img ? i - 1 : i;
      const label = s.slice(i + 1, close);
      let dest = null;
      if (s[close + 1] === '(') dest = parseDest(s, close + 2, memo);
      if (!dest && ctx.refs.size && label.length < 1000) {
        // [text][ref], [ref][] and [ref]
        let key = label, end = close + 1;
        if (s[close + 1] === '[') {
          const c2 = brackets()[close + 1];
          if (c2 >= 0) { const lab = s.slice(close + 2, c2); if (lab.trim()) key = lab; end = c2 + 1; }
        }
        const def = ctx.refs.get(normLabel(key));
        if (def) dest = { url: def.url, title: def.title, end };
      }
      if (!dest) return -1;
      const end = dest.end;
      const u = safeUrl(dest.url.replace(SENT, ''), img);
      if (!u) { text += s.slice(start, end); return end; }
      const title = dest.title.replace(SENT, '');
      if (img) {
        const size = imgSize(unescape(label.replace(SENT, '')));
        html(imgTag(u, size.alt, title, size.w, size.h, size.align));
        text += sentsIn(label) + sentsIn(dest.url) + sentsIn(dest.title);
        return end;
      }
      html(linkOpen(u, title, '') + inline(label, ctx, deeper({ link: true })) + '</a>');
      text += sentsIn(dest.url) + sentsIn(dest.title);
      return end;
    }
    function bang(i) {
      if (s[i + 1] !== '[') return -1;
      if (s[i + 2] === '[') {
        const m = at(RX_WIKI, s, i + 1);
        if (!m || fl.link) return -1;
        html(embedInline(m[1]));
        return i + 1 + m[0].length;
      }
      return linkLike(i + 1, true);
    }
    function bracket(i) {
      if (s[i + 1] === '[') {
        const m = at(RX_WIKI, s, i);
        if (!m || fl.link) return -1;
        html(wikiHtml(wikiParts(m[1]), ctx));
        return i + m[0].length;
      }
      if (s[i + 1] === '^') {
        const m = at(RX_FOOTREF, s, i);
        const id = m ? m[1].replace(SENT, '') : '';
        if (!m || !ctx.foot || !ctx.foot.defs.has(id)) return -1;
        const F = ctx.foot;
        let e = F.byId.get(id);
        if (!e) { e = { kind: 'def', id, num: F.order.length + 1, refs: 0 }; F.order.push(e); F.byId.set(id, e); }
        e.refs++;
        html(refHtml(ctx, e.num, e.refs, fl.link));
        text += sentsIn(m[1]);
        return i + m[0].length;
      }
      if (fl.link) return -1;
      return linkLike(i, false);
    }
    function caret(i) {
      if (s[i + 1] === '[') {
        // ^[an inline footnote]
        const close = ctx.foot ? brackets()[i + 1] : -1;
        if (close < 0) return -1;
        const raw = s.slice(i + 2, close), F = ctx.foot;
        const e = { kind: 'inline', text: raw.replace(SENT, ''), num: F.order.length + 1, refs: 1 };
        F.order.push(e);
        html(refHtml(ctx, e.num, 1, fl.link));
        text += sentsIn(raw);
        return close + 1;
      }
      // ^block-id at the end of a line: an anchor, not text
      const p = prevCh(s, i);
      if (p !== undefined && !WS.test(p)) return -1;
      const m = at(RX_BLOCKID, s, i);
      if (!m) return -1;
      trimEnd();
      return i + m[0].length;
    }
    function delim(i, c, exact) {
      let e = i;
      while (s[e] === c) e++;
      const len = e - i;
      if (exact && len !== exact) { text += s.slice(i, e); return e; }
      const before = prevCh(s, i), after = nextCh(s, e);
      const lf = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
      const rf = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
      let open = lf, close = rf;
      if (c === '_') { open = lf && (!rf || isPunct(before)); close = rf && (!lf || isPunct(after)); }
      if (!open && !close) { text += s.slice(i, e); return e; }
      flush();
      nodes.push({ k: 'd', ch: c, n: len, orig: len, open, close, before: [], after: [] });
      return e;
    }
    function tag(i) {
      if (fl.link) return -1;
      const p = prevCh(s, i);
      if (p !== undefined && !WS.test(p) && !(UPUNCT.test(p) && !'&#/\\`'.includes(p))) return -1;
      const m = at(RX_TAGNAME, s, i + 1);
      if (!m || !/[^\p{N}]/u.test(m[0])) return -1;
      html('<a class="md-tag" data-tag="' + escapeHtml(m[0]) + '">#' + escapeHtml(m[0]) + '</a>');
      return i + 1 + m[0].length;
    }
    function comment(i) {
      if (s[i + 1] !== '%') return -1;
      const close = findStr(s, '%%', i + 2, memo, 'pc');
      if (close < 0) return -1;
      const body = s.slice(i + 2, close);
      if (ctx.opts.stripComments === false) html('<span class="md-comment">' + escapeHtml('%%' + body + '%%') + '</span>');
      else text += sentsIn(body);
      return close + 2;
    }
    function entity(i) {
      const m = at(RX_ENTITY, s, i);
      if (!m) return -1;
      if (m[1] || m[2]) {
        const cp = m[1] ? parseInt(m[1], 10) : parseInt(m[2], 16);
        if (!cp || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) { html('\uFFFD'); return i + m[0].length; }
      }
      html(m[0]);
      return i + m[0].length;
    }
    function bare(i) {
      if (fl.link || !at(RX_HTTP, s, i)) return -1;
      const p = prevCh(s, i);
      if (p !== undefined && !WS.test(p) && !'(*_~<[{"\''.includes(p)) return -1;
      const m = at(RX_BARE, s, i);
      if (!m) return -1;
      const url = trimUrl(m[0]);
      if (url.length <= url.indexOf('//') + 2) return -1;
      html(linkOpen(url, '', 'md-autolink') + escapeHtml(url) + '</a>');
      return i + url.length;
    }
    function step(c, i) {
      switch (c) {
        case '\\': return escape(i);
        case '`': return codeSpan(i);
        case '$': return math(i);
        case '<': return angle(i);
        case '!': return bang(i);
        case '[': return bracket(i);
        case '^': return caret(i);
        case '*': case '_': return delim(i, c, 0);
        case '~': case '=': return delim(i, c, 2);
        case '#': return tag(i);
        case '%': return comment(i);
        case '&': return entity(i);
        case '\n': return lineBreak(i, false);
        default: return bare(i);   // h / H
      }
    }

    let i = 0;
    while (i < s.length) {
      SPECIAL.lastIndex = i;
      const m = SPECIAL.exec(s);
      if (!m) { text += s.slice(i); break; }
      if (m.index > i) { text += s.slice(i, m.index); i = m.index; }
      const j = step(s[i], i);
      if (j > i) i = j;
      else { text += s[i]; i++; }
    }
    trimEnd();
    emphasis(nodes);
    let out = '';
    nodes.forEach((nd) => {
      if (nd.k === 't') out += escapeHtml(nd.s);
      else if (nd.k === 'h') out += nd.s;
      else out += nd.before.join('') + nd.ch.repeat(nd.n) + nd.after.join('');
    });
    return out;
  }

  // Emphasis, strike and highlight by CommonMark's delimiter rules: runs are
  // paired from the inside out, so tags always nest properly. A linked list
  // keeps it linear on paragraphs full of stray asterisks.
  function fits(o, c) {
    if (o.ch !== '*' && o.ch !== '_') return true;
    return !((o.close || c.open) && (o.orig + c.orig) % 3 === 0 && !(o.orig % 3 === 0 && c.orig % 3 === 0));
  }
  function emphasis(nodes) {
    let head = null, tail = null, seq = 0;
    nodes.forEach((nd) => {
      if (nd.k !== 'd') return;
      nd.seq = seq++; nd.prev = tail; nd.next = null;
      if (tail) tail.next = nd; else head = nd;
      tail = nd;
    });
    if (seq < 2) return;
    const remove = (d) => {
      if (d.prev) d.prev.next = d.next; else head = d.next;
      if (d.next) d.next.prev = d.prev; else tail = d.prev;
    };
    const bottom = {};
    let c = head;
    while (c) {
      if (!c.close) { c = c.next; continue; }
      const key = c.ch + (c.open ? '1' : '0') + (c.orig % 3);
      const floor = bottom[key] === undefined ? -1 : bottom[key];
      let o = c.prev;
      while (o && o.seq > floor && !(o.ch === c.ch && o.open && fits(o, c))) o = o.prev;
      if (!o || o.seq <= floor) {
        bottom[key] = c.prev ? c.prev.seq : -1;
        const nx = c.next;
        if (!c.open) remove(c);
        c = nx;
        continue;
      }
      const use = c.ch === '~' || c.ch === '=' ? 2 : (o.n >= 2 && c.n >= 2 ? 2 : 1);
      const tag = c.ch === '~' ? 'del' : c.ch === '=' ? 'mark' : use === 2 ? 'strong' : 'em';
      o.n -= use; c.n -= use;
      o.after.unshift('<' + tag + '>');
      c.before.push('</' + tag + '>');
      o.next = c; c.prev = o;            // runs in between are plain text now
      if (o.n === 0) remove(o);
      if (c.n === 0) { const nx = c.next; remove(c); c = nx; }
    }
  }

  const inlineChunk = (chunk, ctx, fl) => applyMarks(inline(withMarks(chunk, ctx), ctx, fl));

  // ------------------------------------------------------------------ blocks
  const RX = {
    fence: /^( {0,3})(`{3,}|~{3,})(.*)$/,
    heading: /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/,
    hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
    quote: /^ {0,3}>/,
    item: /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)/,
    bulletStart: /^ {0,3}[-*+][ \t]+\S/,
    orderedOne: /^ {0,3}0*1[.)][ \t]+\S/,
    math: /^ {0,3}\$\$/,
    comment: /^ {0,3}%%/,
    embed: /^[ \t]*!\[\[([^[\]\n]+)\]\][ \t]*$/,
    sep: /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/,
    blockId: /^[ \t]*\^[A-Za-z0-9-]+[ \t]*$/,
    callout: /^\[!([^\]\s]+)\]([+-]?)[ \t]*(.*?)[ \t]*$/,
    yaml: /^([A-Za-z0-9_"'][^:]*:([ \t]|$)|[ \t]+\S|-([ \t]|$)|#)/,
  };
  // Obsidian's callout names, each to the family it is styled as.
  const CALLOUTS = {
    note: 'note', abstract: 'abstract', summary: 'abstract', tldr: 'abstract', info: 'info', todo: 'todo',
    tip: 'tip', hint: 'tip', important: 'tip', success: 'success', check: 'success', done: 'success',
    question: 'question', help: 'question', faq: 'question', warning: 'warning', caution: 'warning',
    attention: 'warning', failure: 'failure', fail: 'failure', missing: 'failure', danger: 'danger',
    error: 'danger', bug: 'bug', example: 'example', quote: 'quote', cite: 'quote',
  };

  const fenceAt = (t) => { const m = RX.fence.exec(t); return m && !(m[2][0] === '`' && m[3].includes('`')) ? m : null; };
  function mathEnd(L, i) {
    const m = /^ {0,3}\$\$(.*)$/.exec(L[i].t);
    if (!m) return -1;
    if (/^.*?\S.*?\$\$[ \t]*$/.test(m[1])) return i + 1;           // $$ x $$ on one line
    if (m[1].includes('$$') || (L.noMath && i >= L.noMath[0] && i < L.noMath[1])) return -1;
    // Closed before the next blank line, or it is not a block: just text.
    let j = i + 1;
    for (; j < L.length && L[j].t.trim(); j++) if (/\$\$[ \t]*$/.test(L[j].t)) return j + 1;
    L.noMath = [i, j];   // and so is every later $$ up to that blank line
    return -1;
  }
  function commentIsBlock(t) {
    const m = /^ {0,3}%%(.*)$/.exec(t);
    if (!m) return false;
    const k = m[1].indexOf('%%');
    return k < 0 || !m[1].slice(k + 2).trim();
  }
  function splitCells(l) {
    const t = l.t, n = t.length, cells = [], memo = {};
    let i = leadWs(t), start = 0, piped = false;
    if (t[i] === '|') { i++; piped = true; }
    start = i;
    while (i < n) {
      const c = t[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '`') {
        let e = i;
        while (t[e] === '`') e++;
        const close = findTicks(t, e, e - i, memo);
        i = close >= 0 ? close + (e - i) : e;
        continue;
      }
      if (c === '[' && t[i + 1] === '[') { const close = findStr(t, ']]', i + 2, memo, 'w'); if (close >= 0) { i = close + 2; continue; } }
      if (c === '|') { cells.push([start, i]); start = i + 1; piped = true; }
      i++;
    }
    if (t.slice(start).trim() || !piped) cells.push([start, n]);
    return cells.map(([a, b]) => {
      const seg = t.slice(a, b), lead = leadWs(seg), body = seg.trim();
      return sub(l, a + lead, a + lead + body.length);
    });
  }
  function isTableStart(L, i) {
    if (i + 1 >= L.length) return false;
    const h = L[i].t, sep = L[i + 1].t;
    if (h.indexOf('|') < 0 || sep.indexOf('|') < 0 || !RX.sep.test(sep)) return false;
    return splitCells(L[i]).length === splitCells(L[i + 1]).length;
  }
  // Does line j start a new block, ending the paragraph above it?
  function interrupts(L, j) {
    const t = L[j].t;
    return !!fenceAt(t) || RX.heading.test(t) || RX.hr.test(t) || RX.quote.test(t) || RX.bulletStart.test(t)
      || RX.orderedOne.test(t) || (RX.math.test(t) && mathEnd(L, j) > 0) || isTableStart(L, j)
      || (RX.comment.test(t) && commentIsBlock(t)) || (RX.embed.test(t) && !imageEmbedLine(t));
  }
  function imageEmbedLine(t) {
    const m = RX.embed.exec(t);
    if (!m) return false;
    const w = wikiParts(m[1]);
    return isImageName(w.target) && !!safeUrl(w.target, true);
  }

  function blocks(L, ctx, o) {
    const out = [], top = !!o.top, nest = o.nest || 0;
    const dl = (ln) => (top && ctx.opts.sourceLines ? ' data-line="' + ln.n + '"' : '');
    let i = 0;
    while (i < L.length) {
      if (!L[i].t.trim()) { i++; continue; }
      if (nest > MAX_NEST) {
        out.push('<p>' + escapeHtml(L.slice(i).map((l) => l.t).join('\n').trim()) + '</p>');
        break;
      }
      const r = fenceBlock(L, i, ctx, dl) || mathBlock(L, i, ctx, dl) || headingBlock(L, i, ctx, dl)
        || hrBlock(L, i, dl) || commentBlock(L, i, ctx, dl) || quoteBlock(L, i, ctx, dl, nest)
        || tableBlock(L, i, ctx, dl) || listBlock(L, i, ctx, dl, nest) || embedBlock(L, i, ctx, dl)
        || paraBlock(L, i, ctx, dl, o.tight);
      if (r.html) out.push(r.html);
      i = Math.max(r.next, i + 1);
    }
    return out.join('\n');
  }

  function fenceBlock(L, i, ctx, dl) {
    const m = fenceAt(L[i].t);
    if (!m) return null;
    const marker = m[2], ind = m[1].length;
    const lang = (m[3].trim().split(/\s+/)[0] || '');
    const close = new RegExp('^ {0,3}' + (marker[0] === '`' ? '`' : '~') + '{' + marker.length + ',}[ \\t]*$');
    const body = [];
    let j = i + 1;
    while (j < L.length && !close.test(L[j].t)) { body.push(dedent(L[j], ind)); j++; }
    return { html: codeHtml(body, lang, ctx, dl(L[i])), next: j < L.length ? j + 1 : j };
  }
  function codeHtml(body, lang, ctx, dlAttr) {
    const low = lang.toLowerCase();
    const code = body.map((l) => l.t).join('\n');
    if (low === 'mermaid') return '<div class="md-mermaid"' + dlAttr + ' data-code="' + escapeHtml(code) + '"></div>';
    if (low === 'math') return mathHtml(code, ctx, dlAttr);
    const chunk = chunkOf(body, ctx), marked = withMarks(chunk, ctx);
    let inner = null;
    // A highlight hook's HTML cannot carry the pad's marks, so a block with
    // marks in it is shown plain, marks and all.
    if (marked === code && typeof ctx.opts.highlight === 'function') {
      try { const h = ctx.opts.highlight(code, lang); if (typeof h === 'string') inner = h; } catch (e) { inner = null; }
    }
    if (inner === null) inner = applyMarks(escapeHtml(marked));
    const cls = /^[\w+#.-]+$/.test(lang) ? ' class="language-' + escapeHtml(lang) + '"' : '';
    return '<pre class="md-code"' + (lang ? ' data-lang="' + escapeHtml(lang) + '"' : '') + dlAttr + '><code' + cls + '>' + inner + '</code></pre>';
  }
  function mathHtml(tex, ctx, dlAttr) {
    const out = callMath(ctx, tex, true);
    return '<div class="md-math-block"' + dlAttr + '>' + (out !== null ? out : '<code class="md-math">' + escapeHtml(tex) + '</code>') + '</div>';
  }
  function mathBlock(L, i, ctx, dl) {
    if (!RX.math.test(L[i].t)) return null;
    const end = mathEnd(L, i);
    if (end < 0) return null;
    const parts = L.slice(i, end).map((l) => l.t);
    parts[0] = parts[0].replace(/^ {0,3}\$\$/, '');
    parts[parts.length - 1] = parts[parts.length - 1].replace(/\$\$[ \t]*$/, '');
    return { html: mathHtml(parts.join('\n').trim(), ctx, dl(L[i])), next: end };
  }
  // The same heading twice gets -1, -2, and never a slug already taken
  // (md-core's rule, kept identical).
  function uniqueSlug(ctx, base) {
    const seen = ctx.seen;
    let s = base;
    if (seen.has(base)) {
      do { const n = seen.get(base) + 1; seen.set(base, n); s = base + '-' + n; } while (seen.has(s));
    }
    seen.set(s, 0);
    return s;
  }
  function headingBlock(L, i, ctx, dl) {
    const ln = L[i], m = RX.heading.exec(ln.t);
    if (!m) return null;
    const level = m[1].length;
    let a = ln.t.length - m[2].length, t = m[2];
    const lead = leadWs(t);
    a += lead;
    t = t.slice(lead).replace(/[ \t]+$/, '');
    let custom = '';
    const cm = /(?:^|[ \t])\{#([\w:.-]+)\}$/.exec(t);
    if (cm) { custom = cm[1]; t = t.slice(0, cm.index); }
    t = t.replace(/[ \t]+$/, '').replace(/(?:^|[ \t]+)#+$/, '').replace(/[ \t]+\^[A-Za-z0-9-]+$/, '').replace(/[ \t]+$/, '');
    const id = ctx.opts.headingIds ? ' id="' + escapeHtml(ctx.idp + uniqueSlug(ctx, custom || slugOf(plainOf(t)) || 'section')) + '"' : '';
    const inner = inlineChunk(chunkOf([sub(ln, a, a + t.length)], ctx), ctx, {});
    return { html: '<h' + level + id + dl(ln) + '>' + inner + '</h' + level + '>', next: i + 1 };
  }
  function hrBlock(L, i, dl) {
    return RX.hr.test(L[i].t) ? { html: '<hr' + dl(L[i]) + '>', next: i + 1 } : null;
  }
  function commentBlock(L, i, ctx, dl) {
    const ln = L[i], m = /^ {0,3}%%(.*)$/.exec(ln.t);
    if (!m || !commentIsBlock(ln.t)) return null;
    const rest = m[1], k = rest.indexOf('%%');
    let body, next;
    if (k >= 0) { body = [rest.slice(0, k)]; next = i + 1; }
    else {
      body = [rest]; next = L.length;
      for (let j = i + 1; j < L.length; j++) {
        const q = L[j].t.indexOf('%%');
        if (q < 0) { body.push(L[j].t); continue; }
        body.push(L[j].t.slice(0, q));
        // words after the closing %% are part of the note again
        if (L[j].t.slice(q + 2).trim()) { L[j] = sub(L[j], q + 2); next = j; } else next = j + 1;
        break;
      }
    }
    if (ctx.opts.stripComments !== false) return { html: '', next };
    return { html: '<div class="md-comment"' + dl(ln) + '>' + escapeHtml(body.join('\n').trim()).replace(/\n/g, '<br>') + '</div>', next };
  }
  function quoteBlock(L, i, ctx, dl, nest) {
    if (!RX.quote.test(L[i].t)) return null;
    const inner = [];
    let j = i;
    while (j < L.length && RX.quote.test(L[j].t)) {
      const t = L[j].t;
      let s0 = t.indexOf('>') + 1;
      if (t[s0] === ' ' || t[s0] === '\t') s0++;
      inner.push(sub(L[j], s0));
      j++;
    }
    const body = (lines) => blocks(lines, ctx, { nest: nest + 1 });
    const cm = RX.callout.exec(inner[0].t);
    if (!cm) return { html: '<blockquote' + dl(L[i]) + '>' + body(inner) + '</blockquote>', next: j };
    const raw = cm[1], type = raw.toLowerCase(), fold = cm[2];
    const canon = CALLOUTS[type] || type.replace(/[^a-z0-9-]/g, '') || 'note';
    let title;
    if (cm[3]) {
      let a = 3 + raw.length + fold.length;
      while (inner[0].t[a] === ' ' || inner[0].t[a] === '\t') a++;
      title = inlineChunk(chunkOf([sub(inner[0], a, a + cm[3].length)], ctx), ctx, {});
    } else title = escapeHtml(raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase());
    const content = body(inner.slice(1));
    const bodyHtml = content ? '<div class="md-callout-body">' + content + '</div>' : '';
    const attrs = ' class="md-callout" data-callout="' + canon + '"' + (fold ? ' data-fold="' + fold + '"' : '') + dl(L[i]);
    const html = fold
      ? '<details' + attrs + (fold === '+' ? ' open' : '') + '><summary class="md-callout-title">' + title + '</summary>' + bodyHtml + '</details>'
      : '<div' + attrs + '><div class="md-callout-title">' + title + '</div>' + bodyHtml + '</div>';
    return { html, next: j };
  }
  function tableBlock(L, i, ctx, dl) {
    if (!isTableStart(L, i)) return null;
    const head = splitCells(L[i]);
    const align = splitCells(L[i + 1]).map((c) => {
      const x = c.t, l = x[0] === ':', r = x[x.length - 1] === ':';
      return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
    });
    const rows = [];
    let j = i + 2;
    while (j < L.length) {
      const t = L[j].t;
      if (!t.trim() || t.indexOf('|') < 0 || RX.quote.test(t) || RX.heading.test(t) || fenceAt(t)) break;
      rows.push(splitCells(L[j]));
      j++;
    }
    const cell = (tag, c, k) => '<' + tag + (align[k] ? ' style="text-align:' + align[k] + '"' : '') + '>'
      + (c ? inlineChunk(chunkOf([c], ctx), ctx, { table: true }) : '') + '</' + tag + '>';
    let html = '<div class="md-table"' + dl(L[i]) + '><table><thead><tr>' + head.map((c, k) => cell('th', c, k)).join('') + '</tr></thead>';
    if (rows.length) html += '<tbody>' + rows.map((r) => '<tr>' + head.map((_, k) => cell('td', r[k], k)).join('') + '</tr>').join('') + '</tbody>';
    return { html: html + '</table></div>', next: j };
  }

  function itemAt(t) {
    const m = RX.item.exec(t);
    if (!m || RX.hr.test(t)) return null;   // "- - -" is a rule, not a list
    const ind = colsOf(m[1], 0), marker = m[2], ordered = /\d/.test(marker);
    let gap = colsOf(m[3], ind + marker.length), textStart = m[0].length;
    if (!t.slice(m[0].length).trim()) { gap = 1; textStart = t.length; }
    else if (gap > 4) { gap = 1; textStart = m[1].length + marker.length + 1; }
    return { ind, ordered, num: ordered ? parseInt(marker, 10) : 0, kind: ordered ? marker.slice(-1) : marker, contentCol: ind + marker.length + gap, textStart };
  }
  const sameList = (a, b) => b && a.ordered === b.ordered && a.kind === b.kind;
  function listBlock(L, i, ctx, dl, nest) {
    const first = itemAt(L[i].t);
    if (!first) return null;
    const items = [];
    let j = i, loose = false;
    while (j < L.length) {
      const it = itemAt(L[j].t);
      if (!sameList(first, it)) break;
      const lines = [sub(L[j], Math.min(it.textStart, L[j].t.length))];
      let k = j + 1, fence = !!fenceAt(lines[0].t);
      while (k < L.length) {
        const t = L[k].t;
        if (!t.trim()) {
          // a blank line stays in the item only if the item goes on after it
          let q = k + 1;
          while (q < L.length && !L[q].t.trim()) q++;
          if (q < L.length && indentCols(L[q].t) >= it.contentCol) {
            for (; k < q; k++) lines.push(blankOf(L[k]));
            loose = loose || !fence;
            continue;
          }
          break;
        }
        if (indentCols(t) >= it.contentCol) {
          const d = dedent(L[k], it.contentCol);
          if (fenceAt(d.t)) fence = !fence;
          lines.push(d); k++;
          continue;
        }
        // a lazy line: more of the item's paragraph, not indented
        const prev = lines[lines.length - 1].t;
        if (!fence && prev.trim() && !interrupts(L, k) && !RX.item.test(t)) { lines.push(sub(L[k], leadWs(t))); k++; continue; }
        break;
      }
      items.push({ lines, ln: L[j] });
      j = k;
      if (j < L.length && !L[j].t.trim()) {
        let q = j;
        while (q < L.length && !L[q].t.trim()) q++;
        const nx = q < L.length ? itemAt(L[q].t) : null;
        if (sameList(first, nx) && nx.ind < it.contentCol) { loose = true; j = q; continue; }
        break;
      }
    }
    const interactive = ctx.opts.checkboxes === 'interactive';
    let anyTask = false;
    const lis = items.map(({ lines, ln }) => {
      let attrs = '', box = '';
      const tm = /^\[([^\]])\](?=[ \t]|$)[ \t]?/.exec(lines[0].t);
      if (tm) {
        anyTask = true;
        const st = tm[1], done = st === 'x' || st === 'X';
        attrs = ' class="md-task' + (done ? ' md-done' : '') + '" data-task="' + escapeHtml(st) + '"';
        box = '<input type="checkbox" class="md-check"' + (done ? ' checked' : '') + (interactive ? ' data-line="' + ln.n + '"' : ' disabled') + '>';
        lines[0] = sub(lines[0], tm[0].length);
      }
      let body = blocks(lines, ctx, { tight: !loose, nest: nest + 1 });
      if (box) body = body.startsWith('<p>') ? '<p>' + box + ' ' + body.slice(3) : body ? box + ' ' + body : box;
      return '<li' + attrs + '>' + body + '</li>';
    });
    const tag = first.ordered ? 'ol' : 'ul';
    const start = first.ordered && first.num !== 1 ? ' start="' + first.num + '"' : '';
    return { html: '<' + tag + (anyTask ? ' class="md-tasks"' : '') + start + dl(L[i]) + '>' + lis.join('') + '</' + tag + '>', next: j };
  }
  function embedBlock(L, i, ctx, dl) {
    const m = RX.embed.exec(L[i].t);
    if (!m || imageEmbedLine(L[i].t)) return null;
    const w = wikiParts(m[1]);
    let out = null;
    if (typeof ctx.opts.embed === 'function') {
      const width = /^\d{1,4}$/.test(w.alias) ? +w.alias : 0;
      try {
        out = ctx.opts.embed(w.target, w.heading || (w.block ? '^' + w.block : ''), (ctx.opts.depth || 0) + 1,
          { block: w.block, alias: w.alias, width });
      } catch (e) { out = null; }
    }
    if (typeof out === 'string') {
      return {
        html: '<div class="md-embed"' + dl(L[i]) + (w.target ? ' data-target="' + escapeHtml(w.target) + '"' : '')
          + (w.heading ? ' data-heading="' + escapeHtml(w.heading) + '"' : '')
          + (w.block ? ' data-block="' + escapeHtml(w.block) + '"' : '') + '>' + out + '</div>',
        next: i + 1,
      };
    }
    return { html: '<p' + dl(L[i]) + '>' + wikiHtml(w, ctx, ' md-embed-link') + '</p>', next: i + 1 };
  }
  function paraBlock(L, i, ctx, dl, tight) {
    const parts = [];
    let j = i;
    while (j < L.length) {
      const ln = L[j];
      if (!ln.t.trim() || (j > i && interrupts(L, j))) break;
      j++;
      if (RX.blockId.test(ln.t)) continue;   // a lone ^id names the block above
      parts.push(sub(ln, leadWs(ln.t)));
    }
    if (!parts.length) return { html: '', next: j };
    const last = parts.length - 1;
    parts[last] = sub(parts[last], 0, parts[last].t.replace(/[ \t]+$/, '').length);
    const h = inlineChunk(chunkOf(parts, ctx), ctx, {});
    if (!h.replace(SENT, '').trim()) return { html: '', next: j };
    return { html: tight ? h : '<p' + dl(L[i]) + '>' + h + '</p>', next: j };
  }

  // ------------------------------------------- front matter, definitions
  // Before the blocks: front matter, footnote definitions and [label]: url
  // lines are taken out (their lines left blank, so numbering holds).
  function prepass(L, ctx) {
    if (L.length > 1 && /^---[ \t]*$/.test(L[0].t)) {
      let j = 1;
      while (j < L.length && !/^(---|\.\.\.)[ \t]*$/.test(L[j].t)) j++;
      const body = L.slice(1, j);
      // Only real YAML: a note that opens with a rule and a paragraph keeps them.
      if (j < L.length && body.every((l) => !l.t.trim() || RX.yaml.test(l.t))) {
        ctx.front = body;
        for (let k = 0; k <= j; k++) L[k] = blankOf(L[k]);
      }
    }
    let fence = '';
    for (let i = 0; i < L.length; i++) {
      const t = L[i].t;
      const f = /^[ \t]*(`{3,}|~{3,})/.exec(t);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length && /^[ \t]*[`~]+[ \t]*$/.test(t)) fence = '';
        continue;
      }
      if (f) { fence = f[1]; continue; }
      if (!/^ {0,3}\[/.test(t)) continue;
      const fm = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]?/.exec(t);
      if (fm) {
        const lines = [sub(L[i], fm[0].length)];
        let k = i + 1;
        while (k < L.length) {
          const u = L[k].t;
          if (!u.trim()) {
            let q = k + 1;
            while (q < L.length && !L[q].t.trim()) q++;
            if (q < L.length && /^( {2,}|\t)/.test(L[q].t)) { for (; k < q; k++) lines.push(blankOf(L[k])); continue; }
            break;
          }
          if (/^( {2,}|\t)/.test(u)) { lines.push(dedent(L[k], 4)); k++; continue; }
          if (/^ {0,3}\[\^[^\]\s]+\]:/.test(u) || interrupts(L, k) || RX.item.test(u)) break;
          lines.push(sub(L[k], leadWs(u))); k++;
        }
        if (!ctx.foot.defs.has(fm[1])) ctx.foot.defs.set(fm[1], lines);
        for (let q = i; q < k; q++) L[q] = blankOf(L[q]);
        i = k - 1;
        continue;
      }
      const rm = /^ {0,3}\[([^\]]+)\]:[ \t]*(<[^>\n]*>|\S+)(?:[ \t]+("[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/.exec(t);
      // Only when it points somewhere: "[TODO]: call Sam" stays a sentence.
      if (rm && /^(<.*>|[A-Za-z][A-Za-z0-9+.-]*:\S*|\/\S*|#\S*)$/.test(rm[2])) {
        const key = normLabel(rm[1]);
        if (!ctx.refs.has(key)) ctx.refs.set(key, { url: unescape(rm[2].replace(/^<|>$/g, '')), title: rm[3] ? unescape(rm[3].slice(1, -1)) : '' });
        L[i] = blankOf(L[i]);
      }
    }
  }
  const unquote = (v) => (/^"[^"]*"$|^'[^']*'$/.test(v) ? v.slice(1, -1) : v);
  function flowList(v) {
    if (!/^\[.*\]$/.test(v)) return [unquote(v)];
    return (v.slice(1, -1).match(/"[^"]*"|'[^']*'|[^,]+/g) || []).map((x) => unquote(x.trim())).filter(Boolean);
  }
  function propsHtml(ctx) {
    const rows = [];
    let cur = null, block = false;
    ctx.front.forEach((l) => {
      const t = l.t;
      if (!t.trim() || /^\s*#/.test(t)) return;
      const km = /^("[^"]*"|'[^']*'|[^\s:#-][^:]*?):(?:[ \t]+(.*?))?[ \t]*$/.exec(t);
      if (km && !/^\s/.test(t)) {
        cur = { key: unquote(km[1].trim()), vals: [] };
        rows.push(cur);
        const v = (km[2] || '').trim();
        block = /^[|>][-+]?$/.test(v);
        if (v && !block) cur.vals.push(...flowList(v));
        return;
      }
      if (!cur) return;
      const li = /^\s*-[ \t]+(.*)$/.exec(t);
      if (li && !block) cur.vals.push(unquote(li[1].trim()));
      else if (block && cur.vals.length) cur.vals[cur.vals.length - 1] += ' ' + t.trim();
      else cur.vals.push(t.trim());
    });
    if (!rows.length) return '';
    const value = (r) => {
      if (/^tags?$/i.test(r.key)) {
        return r.vals.join(' ').split(/[\s,]+/).map((x) => x.replace(/^#/, '')).filter(Boolean)
          .map((x) => '<a class="md-tag" data-tag="' + escapeHtml(x) + '">#' + escapeHtml(x) + '</a>').join(' ');
      }
      return r.vals.map((v) => inlineChunk({ t: v, map: null }, ctx, {})).join(', ');
    };
    return '<table class="md-props"' + (ctx.opts.sourceLines ? ' data-line="1"' : '') + '><tbody>'
      + rows.map((r) => '<tr><th>' + escapeHtml(r.key) + '</th><td>' + value(r) + '</td></tr>').join('')
      + '</tbody></table>';
  }
  function footSection(ctx) {
    const F = ctx.foot;
    // Definitions nothing points at still show, after the rest.
    F.defs.forEach((_, id) => {
      if (!F.byId.has(id)) { const e = { kind: 'def', id, num: F.order.length + 1, refs: 0 }; F.order.push(e); F.byId.set(id, e); }
    });
    if (!F.order.length) return '';
    const items = [];
    for (let k = 0; k < F.order.length; k++) {   // may grow: a footnote can cite another
      const e = F.order[k];
      let body;
      if (e.kind === 'inline') body = inlineChunk({ t: e.text, map: null }, ctx, {});
      else {
        const lines = F.defs.get(e.id);
        const loose = lines.some((l, q) => !l.t.trim() && lines.slice(q + 1).some((x) => x.t.trim()));
        body = blocks(lines, ctx, { tight: !loose, nest: 1 });
      }
      if (e.refs) {
        const back = '<a href="#' + ctx.idp + 'fnref-' + e.num + '" class="md-fn-back" aria-label="Back to text">\u21A9\uFE0E</a>';
        body = /<\/p>$/.test(body) ? body.slice(0, -4) + ' ' + back + '</p>' : body ? body + ' ' + back : back;
      }
      items.push('<li id="' + ctx.idp + 'fn-' + e.num + '">' + body + '</li>');
    }
    return '<section class="md-footnotes"><ol>' + items.join('') + '</ol></section>';
  }

  // --------------------------------------------------------------------- api
  // NUL and the characters used for marks cannot come in from the note.
  const cleanSrc = (src) => String(src == null ? '' : src).replace(/[\u0000\uE010-\uE015]/g, '\uFFFD');
  function makeCtx(opts, len, withFoot) {
    return {
      opts,
      marks: normMarks(opts.marks, len),
      idp: String(opts.idPrefix || '').replace(/[^A-Za-z0-9_-]/g, ''),
      seen: new Map(),
      refs: new Map(),
      foot: withFoot ? { defs: new Map(), byId: new Map(), order: [] } : null,
      front: null,
    };
  }
  /*
   * render(src, opts) → HTML. opts (all optional):
   *   resolve(name) → {id, title} | null      wikilink targets
   *   highlight(code, lang) → html | null     escaped HTML for a code block
   *   math(tex, display) → html | null        e.g. MdRender.katexMath
   *   embed(target, heading, depth, {block, alias, width}) → html | null
   *                                           heading is '^id' for a block
   *   depth                                   how deep this render is in embeds
   *   marks: [{start, end, kind: 'hl'|'strike'}]   offsets into src
   *   checkboxes: 'disabled' (default) | 'interactive'
   *   headingIds, idPrefix (for heading and footnote ids), sourceLines,
   *   stripComments (default true), breaks (single newlines as <br>)
   */
  function render(src, opts) {
    opts = opts || {};
    const text = cleanSrc(src);
    const ctx = makeCtx(opts, text.length, true);
    const L = splitLines(text);
    prepass(L, ctx);
    let out = ctx.front ? propsHtml(ctx) : '';
    const body = blocks(L, ctx, { top: true, nest: 0 });
    if (body) out += (out ? '\n' : '') + body;
    const foot = footSection(ctx);
    if (foot) out += (out ? '\n' : '') + foot;
    return out.replace(SENT, '');
  }
  // One line's worth of Markdown, without a paragraph around it.
  function renderInline(text, opts) {
    opts = opts || {};
    const t = cleanSrc(text);
    const ctx = makeCtx(opts, t.length, false);
    return inlineChunk(chunkOf(splitLines(t), ctx), ctx, {}).replace(SENT, '');
  }
  // Is there math worth loading KaTeX for? Prices ($5 and $6) are not.
  function hasMath(src) {
    const s = String(src || '');
    return /\$\$/.test(s) || /^[ \t]*(`{3,}|~{3,})[ \t]*math\b/im.test(s)
      || /(^|[^\\$])\$[^\s$](?:[^$\n]*[^\s\\$])?\$(?!\d)/m.test(s);
  }

  // ------------------------------------------------------------------ katex
  let katexP = null;
  const api = {
    render, renderInline, escapeHtml, safeUrl, hasMath, loadKatex, katexMath,
    KATEX_VERSION, katexBase: '/vendor/katex/',
  };
  // Load the vendored KaTeX once, with its stylesheet. The pad has Monaco's
  // AMD loader on the page, and KaTeX's bundle registers itself with an AMD
  // loader when it sees one (so window.katex would never appear) — there it
  // is asked for through that loader instead of a plain script tag.
  function loadKatex() {
    const w = typeof window !== 'undefined' ? window : null;
    if (!w || !w.document) return Promise.reject(new Error('KaTeX needs a page'));
    const d = w.document;
    if (!d.getElementById('md-katex-css')) {
      const link = d.createElement('link');
      link.id = 'md-katex-css'; link.rel = 'stylesheet'; link.href = api.katexBase + 'katex.min.css';
      d.head.appendChild(link);
    }
    if (w.katex && typeof w.katex.renderToString === 'function') return Promise.resolve(w.katex);
    if (katexP) return katexP;
    katexP = new Promise((resolve, reject) => {
      const done = (k) => {
        k = k || w.katex;
        if (k && typeof k.renderToString === 'function') { w.katex = k; resolve(k); } else reject(new Error('KaTeX did not load'));
      };
      const src = api.katexBase + 'katex.min.js';
      if (typeof w.define === 'function' && w.define.amd && typeof w.require === 'function') {
        try { w.require([src], done, reject); return; } catch (e) { /* fall back to a script tag */ }
      }
      const s = d.createElement('script');
      s.src = src; s.async = true;
      s.onload = () => done();
      s.onerror = () => reject(new Error('Could not load KaTeX'));
      d.head.appendChild(s);
    }).catch((e) => { katexP = null; throw e; });
    return katexP;
  }
  // A math hook for render(): KaTeX's HTML once it is loaded, else null
  // (render then shows the TeX as code). trust stays off, so \href and
  // friends cannot make links; errors show in red instead of throwing.
  function katexMath(tex, display) {
    const k = G.katex;
    if (!k || typeof k.renderToString !== 'function') return null;
    try {
      return k.renderToString(String(tex), {
        displayMode: !!display, throwOnError: false, strict: 'ignore', trust: false,
        output: 'htmlAndMathml', maxSize: 50, maxExpand: 500,
      });
    } catch (e) { return null; }
  }

  return api;
});
