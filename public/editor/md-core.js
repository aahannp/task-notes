// md-core — plain functions over Markdown text: where a note's blocks are,
// what its inline syntax is, and the small text edits a writing app makes
// (lists, headings, bold, tables). No editor and no page: the pad's modules
// (live, edit, views) read it in the browser, and test/md-core.test.js reads
// it in Node.
//
// Lines are numbered from 1 (as Monaco does), columns from 0 within a line,
// offsets from 0 within the text. \r\n reads as \n.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MdCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ------------------------------------------------------------ characters
  const toText = (text) => String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const toLine = (line) => String(line == null ? '' : line).replace(/\r/g, '');

  const PUNCT = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
  const UNI_PUNCT = /[\p{P}\p{S}]/u;
  const UNI_SPACE = /\s/u;
  // The edges of a line count as space, as CommonMark has it.
  function isSpace(ch) {
    if (!ch) return true;
    if (ch < '\x80') return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v';
    return UNI_SPACE.test(ch);
  }
  function isPunct(ch) {
    if (!ch) return false;
    if (ch < '\x80') return PUNCT.indexOf(ch) >= 0;
    return UNI_PUNCT.test(ch);
  }
  // The whole character (an emoji is two UTF-16 units) just before i, and at i.
  function charBefore(s, i) {
    if (i <= 0) return '';
    const c = s.charCodeAt(i - 1);
    return c >= 0xdc00 && c <= 0xdfff && i >= 2 ? s.slice(i - 2, i) : s[i - 1];
  }
  function charAt(s, i) {
    if (i >= s.length) return '';
    const c = s.charCodeAt(i);
    return c >= 0xd800 && c <= 0xdbff && i + 1 < s.length ? s.slice(i, i + 2) : s[i];
  }
  const runOf = (s, i, ch) => { let k = i; while (s[k] === ch) k++; return k - i; };
  const runBack = (s, i, ch) => { let k = i; while (k > 0 && s[k - 1] === ch) k--; return i - k; };
  const unescape = (s) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');
  const indentOf = (t) => { let k = 0; while (t[k] === ' ' || t[k] === '\t') k++; return k; };
  // How wide leading whitespace looks: a tab reaches the next multiple of 4.
  function widthOf(ws) {
    let w = 0;
    for (let k = 0; k < ws.length; k++) w = ws[k] === '\t' ? w + 4 - (w % 4) : w + 1;
    return w;
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // How many columns a string takes in a monospaced font: CJK and emoji are
  // two, combining marks and joiners none. Used to line up table pipes.
  const ZERO_W = /[\p{M}\u200b-\u200f\u2060\ufe00-\ufe0f]/u;
  const EMOJI = /\p{Extended_Pictographic}/u;
  function isWide(c) {
    return (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0x303e) || (c >= 0x3041 && c <= 0x33ff)
      || (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x4e00 && c <= 0x9fff) || (c >= 0xa000 && c <= 0xa4cf)
      || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f)
      || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x20000 && c <= 0x3fffd);
  }
  function textWidth(s) {
    s = String(s == null ? '' : s);
    if (/^[\x20-\x7e]*$/.test(s)) return s.length;
    let w = 0;
    for (const ch of s) {
      const c = ch.codePointAt(0);
      if (c < 0x20) continue;
      if (ZERO_W.test(ch) || (c >= 0x1f3fb && c <= 0x1f3ff)) continue;
      w += isWide(c) || (c > 0x2000 && EMOJI.test(ch)) ? 2 : 1;
    }
    return w;
  }

  // ---------------------------------------------------------------- inline
  // One line's inline syntax as spans. The parser follows CommonMark where it
  // matters for a note: code spans, autolinks and tags bind tighter than
  // links, links tighter than emphasis, and emphasis is paired by the
  // delimiter-run rules (so snake_case and 2 * 3 * 4 stay plain). Spans nest
  // and never cross; the list is sorted by start, parents before children.
  const SPECIAL = /[\\`*_~=[\]!<$%#^:]/;
  const PAIRED = new Set(['u', 'sup', 'sub', 'kbd']);
  const LINKY = new Set(['autolink', 'tag', 'wikilink', 'embed']);
  const TAG_BEFORE = /[\s(*_~="'[]/;
  const URL_BEFORE = /[\s(*_~="'<[]/;
  const TAG_UNI = /[\p{L}\p{N}\p{M}]/u;
  const TAG_LETTER = /[\p{L}\p{M}]/u;
  const URL_RE = /https?:\/\/[^\s<>|`]+/iy;
  const AUTOLINK_RE = /<((?:https?|mailto):[^\s<>]*)>/iy;
  const EMAIL_RE = /<([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>/y;
  const HTML_COMMENT_RE = /<!--[\s\S]*?-->/y;
  const CLOSE_TAG_RE = /<\/([A-Za-z][A-Za-z0-9-]*)\s*>/y;
  const OPEN_TAG_RE = /<([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*)\s*(\/?)>/y;
  const FOOTREF_RE = /\[\^([^\]\s[^]+)\]/y;
  const BLOCKID_RE = /[A-Za-z0-9-]+[ \t]*$/y;
  const SIZE_RE = /^\s*(\d+)(?:\s*x\s*(\d+))?\s*$/;

  function mk(type, from, to, open, close, data) {
    return { type, from, to, open, close, inner: [open[1], close[0]], data: data || {} };
  }

  function inline(lineText) {
    const s = String(lineText == null ? '' : lineText).replace(/\r/g, '');
    const n = s.length;
    const spans = [];
    if (!n || !SPECIAL.test(s)) return spans;
    const delims = [];      // * _ ~~ == runs waiting to pair
    const brackets = [];    // [ ![ ^[ waiting for their ]
    const tags = [];        // <u> <sup> <sub> <kbd> waiting for their close
    // Searches that already failed from some point on: not repeated, so a
    // line of a thousand unclosed [[ or ` stays as quick as any other.
    const noTitleEnd = {}, noCodeEnd = {};
    let noWikiEnd = Infinity;
    const urls = s.indexOf('://') >= 0;
    let i = 0;

    while (i < n) {
      const c = s[i];
      if (c === '\\') {
        if (i + 1 < n && PUNCT.indexOf(s[i + 1]) >= 0) {
          spans.push(mk('escape', i, i + 2, [i, i + 1], [i + 2, i + 2], { char: s[i + 1] }));
          i += 2;
        } else i++;
      } else if (c === '`') i = codeSpan(i);
      else if (c === '*' || c === '_') {
        const k = runOf(s, i, c);
        delim(i, c, k);
        i += k;
      } else if (c === '~' || c === '=') {
        const k = runOf(s, i, c);
        if (k === 2) delim(i, c, 2);
        i += k;
      } else if (c === '!' && s[i + 1] === '[') {
        if (s[i + 2] === '[') { const e = wiki(i, true); if (e) { i = e; continue; } }
        openBracket(i, 'image');
        i += 2;
      } else if (c === '[') {
        let e = 0;
        if (s[i + 1] === '[') e = wiki(i, false);
        else if (s[i + 1] === '^') e = footref(i);
        if (e) { i = e; continue; }
        openBracket(i, 'link');
        i++;
      } else if (c === '^') {
        if (s[i + 1] === '[') { openBracket(i, 'foot'); i += 2; } else i = blockId(i) || i + 1;
      } else if (c === ']') i = closeBracket(i);
      else if (c === '<') i = angle(i) || i + 1;
      else if (c === '$') i = math(i);
      else if (c === '%' && s[i + 1] === '%') {
        const k = s.indexOf('%%', i + 2);
        if (k >= 0) { spans.push(mk('comment', i, k + 2, [i, i + 2], [k, k + 2])); i = k + 2; } else i += 2;
      } else if (c === '#') i = tag(i) || i + 1;
      else if ((c === 'h' || c === 'H') && urls) i = bareUrl(i) || i + 1;
      else i++;
    }
    emphasis(0);
    tags.forEach((t) => spans.push(t.span));
    const out = mergeStrongEm(spans);
    out.sort((a, b) => a.from - b.from || b.to - a.to);
    return out;

    // A run of backticks, closed by the next run of the same length; with
    // none, the run is plain text.
    function codeSpan(at) {
      const k = runOf(s, at, '`');
      if (at >= (noCodeEnd[k] == null ? Infinity : noCodeEnd[k])) return at + k;
      let j = s.indexOf('`', at + k);
      while (j >= 0) {
        const m = runOf(s, j, '`');
        if (m === k) {
          let code = s.slice(at + k, j);
          if (code.length > 1 && code[0] === ' ' && code[code.length - 1] === ' ' && code.trim()) code = code.slice(1, -1);
          spans.push(mk('code', at, j + k, [at, at + k], [j, j + k], { code }));
          return j + k;
        }
        j = s.indexOf('`', j + m);
      }
      noCodeEnd[k] = at;
      return at + k;
    }

    // Can this run open emphasis, close it, or both? (CommonMark's flanking.)
    function delim(at, ch, len) {
      const b = charBefore(s, at), a = charAt(s, at + len);
      const bs = isSpace(b), as = isSpace(a), bp = isPunct(b), ap = isPunct(a);
      const left = !as && (!ap || bs || bp);
      const right = !bs && (!bp || as || ap);
      let canOpen = left, canClose = right;
      // _ inside a word is just a character: snake_case_name.
      if (ch === '_') { canOpen = left && (!right || bp); canClose = right && (!left || ap); }
      delims.push({ ch, pos: at, len, orig: len, canOpen, canClose, prev: null, next: null });
    }

    function openBracket(at, kind) {
      brackets.push({ pos: at, kind, active: true, d: delims.length, sp: spans.length, t: tags.length });
    }

    // [[target#heading|alias]] and ![[target#heading|width]].
    function wiki(at, embed) {
      const a = at + (embed ? 3 : 2);
      if (a >= noWikiEnd) return 0;
      const k = s.indexOf(']]', a);
      if (k < 0) noWikiEnd = a;
      if (k <= a) return 0;
      const body = s.slice(a, k);
      if (/[[\]\n]/.test(body)) return 0;
      const pipe = body.indexOf('|');
      // In a table the pipe is written \| — the backslash is not the name's.
      const refEnd = pipe < 0 ? body.length : (pipe > 0 && body[pipe - 1] === '\\' ? pipe - 1 : pipe);
      const ref = body.slice(0, refEnd);
      const alias = pipe < 0 ? '' : body.slice(pipe + 1).trim();
      const hash = ref.indexOf('#');
      const target = (hash < 0 ? ref : ref.slice(0, hash)).trim();
      const sub = hash < 0 ? '' : ref.slice(hash + 1).trim();
      if (!target && !sub) return 0;
      const block = sub[0] === '^' ? sub.slice(1) : '';
      const data = { target, heading: block ? '' : sub, block, alias };
      let open = [at, a];
      if (embed) {
        const m = SIZE_RE.exec(alias);
        data.width = m ? +m[1] : null;
        data.height = m && m[2] ? +m[2] : null;
        if (m) data.alias = '';
      } else if (alias) open = [at, a + pipe + 1];
      spans.push(mk(embed ? 'embed' : 'wikilink', at, k + 2, open, [k, k + 2], data));
      return k + 2;
    }

    // [^id] — but not the label of a definition, "[^id]: …" at the line's start.
    function footref(at) {
      FOOTREF_RE.lastIndex = at;
      const m = FOOTREF_RE.exec(s);
      if (!m) return 0;
      const e = at + m[0].length;
      if (s[e] === ':' && !s.slice(0, at).trim()) return e;
      spans.push(mk('footref', at, e, [at, at + 2], [e - 1, e], { id: m[1] }));
      return e;
    }

    // ^block-id at the very end of the line.
    function blockId(at) {
      if (at > 0 && !isSpace(s[at - 1])) return 0;
      BLOCKID_RE.lastIndex = at + 1;
      const m = BLOCKID_RE.exec(s);
      if (!m) return 0;
      const e = at + 1 + m[0].trimEnd().length;
      spans.push(mk('blockid', at, e, [at, at], [e, e], { id: s.slice(at + 1, e) }));
      return n;
    }

    function closeBracket(at) {
      const b = brackets[brackets.length - 1];
      if (!b) return at + 1;
      if (!b.active) { brackets.pop(); return at + 1; }
      if (b.kind === 'foot') {
        settle(b);
        spans.push(mk('footinline', b.pos, at + 1, [b.pos, b.pos + 2], [at, at + 1]));
        brackets.pop();
        return at + 1;
      }
      const d = destination(at + 1);
      if (!d) { brackets.pop(); return at + 1; }
      const textFrom = b.pos + (b.kind === 'image' ? 2 : 1);
      settle(b);
      // A link's text is already a link: nothing inside it links elsewhere.
      for (let k = spans.length - 1; k >= Math.min(b.sp, spans.length); k--) {
        const x = spans[k];
        if (LINKY.has(x.type) && x.from >= textFrom && x.to <= at) spans.splice(k, 1);
      }
      if (b.kind === 'image') {
        const alt = s.slice(textFrom, at);
        const m = /\|\s*(\d+)(?:\s*x\s*(\d+))?\s*$/.exec(alt);
        spans.push(mk('image', b.pos, d.end, [b.pos, textFrom], [at, d.end], {
          url: d.url, alt: m ? alt.slice(0, m.index).trim() : alt, width: m ? +m[1] : null,
          height: m && m[2] ? +m[2] : null, title: d.title,
        }));
      } else {
        spans.push(mk('link', b.pos, d.end, [b.pos, textFrom], [at, d.end], { url: d.url, title: d.title }));
        // No links inside links: the brackets still open around this one are text.
        brackets.forEach((x) => { if (x.kind === 'link') x.active = false; });
      }
      brackets.pop();
      return d.end;
    }

    // (url "title") right after the ]. Parentheses in the url must balance,
    // or the url is written <like this>.
    function destination(j) {
      if (s[j] !== '(') return null;
      let k = j + 1;
      while (s[k] === ' ' || s[k] === '\t') k++;
      let url;
      if (s[k] === '<') {
        let e = k + 1;
        while (e < n && s[e] !== '>' && s[e] !== '<') e += s[e] === '\\' ? 2 : 1;
        if (s[e] !== '>') return null;
        url = s.slice(k + 1, e);
        k = e + 1;
      } else {
        // Nesting is capped (as cmark does) so a line of "[a](" repeated
        // cannot make every ] read to the end of the line.
        let depth = 0, e = k;
        while (e < n) {
          const ch = s[e];
          if (ch === '\\' && e + 1 < n && PUNCT.indexOf(s[e + 1]) >= 0) { e += 2; continue; }
          if (ch === '(') { if (++depth > 32) return null; } else if (ch === ')') { if (!depth) break; depth--; } else if (ch === ' ' || ch === '\t' || ch < ' ') break;
          e++;
        }
        if (depth) return null;
        url = s.slice(k, e);
        k = e;
      }
      const gap = k;
      while (s[k] === ' ' || s[k] === '\t') k++;
      let title = '';
      const q = s[k];
      if ((q === '"' || q === "'" || q === '(') && k > gap) {
        const endQ = q === '(' ? ')' : q;
        // A title that never closed from here never closes from further on.
        if (k >= (noTitleEnd[endQ] || Infinity)) return null;
        let e = k + 1;
        while (e < n && s[e] !== endQ) e += s[e] === '\\' ? 2 : 1;
        if (e >= n) { noTitleEnd[endQ] = k; return null; }
        title = s.slice(k + 1, e);
        k = e + 1;
        while (s[k] === ' ' || s[k] === '\t') k++;
      }
      if (s[k] !== ')') return null;
      return { end: k + 1, url: unescape(url), title: unescape(title) };
    }

    // Close what was opened inside a bracket: pair its emphasis, and turn
    // tags left open in it into plain tags.
    function settle(b) {
      emphasis(b.d);
      delims.length = b.d;
      for (let k = b.t; k < tags.length; k++) spans.push(tags[k].span);
      tags.length = b.t;
    }

    function angle(at) {
      AUTOLINK_RE.lastIndex = at;
      let m = AUTOLINK_RE.exec(s);
      if (m) {
        const e = at + m[0].length;
        spans.push(mk('autolink', at, e, [at, at + 1], [e - 1, e], { url: m[1] }));
        return e;
      }
      EMAIL_RE.lastIndex = at;
      m = EMAIL_RE.exec(s);
      if (m) {
        const e = at + m[0].length;
        spans.push(mk('autolink', at, e, [at, at + 1], [e - 1, e], { url: 'mailto:' + m[1] }));
        return e;
      }
      HTML_COMMENT_RE.lastIndex = at;
      m = HTML_COMMENT_RE.exec(s);
      if (m) return htmlTag(at, at + m[0].length, '!--', false);
      CLOSE_TAG_RE.lastIndex = at;
      m = CLOSE_TAG_RE.exec(s);
      if (m) return closeTag(at, at + m[0].length, m[1].toLowerCase());
      OPEN_TAG_RE.lastIndex = at;
      m = OPEN_TAG_RE.exec(s);
      if (m) {
        const e = at + m[0].length, name = m[1].toLowerCase();
        if (PAIRED.has(name) && !m[2] && !m[3]) {
          tags.push({ name, from: at, to: e, d: delims.length, b: brackets.length, span: htmlSpan(at, e, name, false) });
          return e;
        }
        return htmlTag(at, e, name, false);
      }
      return 0;
    }
    function htmlSpan(from, to, name, closing) { return mk('html', from, to, [from, to], [to, to], { name, closing }); }
    function htmlTag(from, to, name, closing) { spans.push(htmlSpan(from, to, name, closing)); return to; }
    function closeTag(from, to, name) {
      let k = tags.length - 1;
      while (k >= 0 && tags[k].name !== name) k--;
      if (k < 0) return htmlTag(from, to, name, true);
      const t = tags[k];
      // Brackets opened inside the pair can no longer close outside it.
      if (brackets.length > t.b) brackets.length = t.b;
      emphasis(t.d);
      delims.length = t.d;
      for (let q = k + 1; q < tags.length; q++) spans.push(tags[q].span);
      tags.length = k;
      spans.push(mk(name, t.from, to, [t.from, t.to], [from, to]));
      return to;
    }

    // $tex$: the opening $ is followed by a non-space; the next unescaped $
    // closes it (as in TeX), and only counts when it follows a non-space and
    // is not followed by a digit — so "$5 and $10" stays money.
    function math(at) {
      if (s[at + 1] === '$') return at + runOf(s, at, '$');
      if (isSpace(s[at + 1])) return at + 1;
      let j = s.indexOf('$', at + 1);
      while (j >= 0 && s[j - 1] === '\\') j = s.indexOf('$', j + 1);
      if (j < 0 || s[j + 1] === '$') return at + 1;
      const a = s[j + 1];
      if (isSpace(s[j - 1]) || (a >= '0' && a <= '9')) return at + 1;
      spans.push(mk('math', at, j + 1, [at, at + 1], [j, j + 1], { tex: s.slice(at + 1, j) }));
      return j + 1;
    }

    // #tag, #nested/tag — not in the middle of a word, not &#39;, and with
    // at least one letter (#123 is a number).
    function tag(at) {
      if (at > 0 && !TAG_BEFORE.test(s[at - 1])) return 0;
      let j = at + 1, letter = false;
      while (j < n) {
        const ch = s[j];
        if (ch < '\x80') {
          if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') letter = true;
          else if (!((ch >= '0' && ch <= '9') || ch === '-' || ch === '/')) break;
          j++;
        } else {
          const cp = charAt(s, j);
          if (!TAG_UNI.test(cp)) break;
          if (TAG_LETTER.test(cp)) letter = true;
          j += cp.length;
        }
      }
      while (j > at + 1 && s[j - 1] === '/') j--;
      if (!letter || s[at + 1] === '/' || j === at + 1) return 0;
      spans.push(mk('tag', at, j, [at, at], [j, j], { tag: s.slice(at + 1, j) }));
      return j;
    }

    // https://… in running text. Trailing punctuation is the sentence's, and
    // a closing ) only belongs to the url when it has an opening one.
    function bareUrl(at) {
      if (at > 0 && !URL_BEFORE.test(s[at - 1])) return 0;
      URL_RE.lastIndex = at;
      const m = URL_RE.exec(s);
      if (!m) return 0;
      let e = at + m[0].length;
      if (brackets.length) { const k = s.indexOf(']', at); if (k >= 0 && k < e) e = k; }
      const part = s.slice(at, e);
      let unopened = (part.match(/\)/g) || []).length - (part.match(/\(/g) || []).length;
      for (;;) {
        const ch = s[e - 1];
        if ('?!.,:;*_~\'"='.indexOf(ch) >= 0) { e--; continue; }
        if (ch === ')' && unopened > 0) { e--; unopened--; continue; }
        break;
      }
      const host = s.slice(at, e).replace(/^https?:\/\//i, '');
      if (!/^[\p{L}\p{N}]/u.test(host)) return 0;
      spans.push(mk('autolink', at, e, [at, at], [e, e], { url: s.slice(at, e) }));
      return e;
    }

    // Pair the delimiter runs from index `bottom` on (CommonMark's "process
    // emphasis", with its openers_bottom shortcut so long lines stay linear).
    function emphasis(bottom) {
      let head = null, last = null;
      for (let k = bottom; k < delims.length; k++) {
        const d = delims[k];
        d.prev = last; d.next = null;
        if (last) last.next = d; else head = d;
        last = d;
      }
      const unlink = (d) => {
        if (d.prev) d.prev.next = d.next; else head = d.next;
        if (d.next) d.next.prev = d.prev;
      };
      const floor = {};
      let closer = head;
      while (closer) {
        if (!closer.canClose) { closer = closer.next; continue; }
        const ch = closer.ch, star = ch === '*' || ch === '_';
        const key = star ? ch + (closer.canOpen ? 1 : 0) + (closer.orig % 3) : ch;
        const stop = floor[key];
        let opener = closer.prev, found = null;
        while (opener && opener !== stop) {
          if (opener.ch === ch && opener.canOpen) {
            // The "rule of 3": in *a**b* the ** must not pair with a lone *.
            const odd = star && (opener.canClose || closer.canOpen) && (opener.orig + closer.orig) % 3 === 0
              && !(opener.orig % 3 === 0 && closer.orig % 3 === 0);
            if (!odd) { found = opener; break; }
          }
          opener = opener.prev;
        }
        if (!found) {
          floor[key] = closer.prev;
          const next = closer.next;
          if (!closer.canOpen) unlink(closer);
          closer = next;
          continue;
        }
        const use = star ? (closer.len >= 2 && found.len >= 2 ? 2 : 1) : 2;
        const type = ch === '~' ? 'strike' : ch === '=' ? 'mark' : use === 2 ? 'strong' : 'em';
        found.len -= use;
        const of = found.pos + found.len, cf = closer.pos;
        closer.pos += use;
        closer.len -= use;
        spans.push(mk(type, of, cf + use, [of, of + use], [cf, cf + use]));
        for (let x = found.next; x && x !== closer; x = x.next) unlink(x);
        if (!found.len) unlink(found);
        if (!closer.len) { const next = closer.next; unlink(closer); closer = next; }
      }
    }
  }

  // ***both*** is one span, not emphasis wrapped round strong. data.outer
  // says which was outside, so wrap() can take off just one of them.
  function mergeStrongEm(spans) {
    const strong = new Map(), em = new Map();
    for (const x of spans) {
      if (x.type === 'strong') strong.set(x.from, x);
      else if (x.type === 'em') em.set(x.from, x);
    }
    if (!strong.size || !em.size) return spans;
    const gone = new Set(), made = [];
    const join = (outer, inner, kind) => {
      gone.add(outer); gone.add(inner);
      made.push({
        type: 'strongem', from: outer.from, to: outer.to,
        open: [outer.open[0], inner.open[1]], close: [inner.close[0], outer.close[1]],
        inner: inner.inner.slice(), data: { outer: kind },
      });
    };
    for (const e of em.values()) {
      const st = strong.get(e.open[1]);
      if (st && !gone.has(st) && st.close[1] === e.close[0]) join(e, st, 'em');
    }
    for (const st of strong.values()) {
      if (gone.has(st)) continue;
      const e = em.get(st.open[1]);
      if (e && !gone.has(e) && e.close[1] === st.close[0]) join(st, e, 'strong');
    }
    return gone.size ? spans.filter((x) => !gone.has(x)).concat(made) : spans;
  }

  // What a reader sees of a line: the syntax gone, links as their text,
  // comments, images and footnotes left out. "**Bold** [x](u)" → "Bold x".
  const DROP_ALL = new Set(['comment', 'image', 'embed', 'footref', 'footinline', 'blockid', 'html']);
  function plain(lineText) {
    const s = String(lineText == null ? '' : lineText).replace(/\r/g, '');
    const spans = inline(s);
    if (!spans.length) return s;
    const hide = new Uint8Array(s.length);
    const fill = (a, b) => { for (let k = a; k < b; k++) hide[k] = 1; };
    for (const x of spans) {
      if (DROP_ALL.has(x.type)) fill(x.from, x.to);
      else { fill(x.open[0], x.open[1]); fill(x.close[0], x.close[1]); }
    }
    let out = '', from = -1;
    for (let k = 0; k <= s.length; k++) {
      if (k < s.length && !hide[k]) { if (from < 0) from = k; } else if (from >= 0) { out += s.slice(from, k); from = -1; }
    }
    return out;
  }

  // ----------------------------------------------------------------- slugs
  // GitHub's: lower case, punctuation and symbols dropped, spaces to hyphens.
  // Letters of any script stay, so "Café ünd 日本" keeps its words.
  function slug(text) {
    return String(text == null ? '' : text).toLowerCase().trim()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
      .replace(/ /g, '-');
  }
  // The same heading twice gets -1, -2 (and never a slug already taken).
  function uniqueSlug(base, seen) {
    let s = base;
    if (seen.has(base)) {
      do { const n = seen.get(base) + 1; seen.set(base, n); s = base + '-' + n; } while (seen.has(s));
    }
    seen.set(s, 0);
    return s;
  }

  // ---------------------------------------------------------------- blocks
  const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
  const FRONT_OPEN = /^---[ \t]*$/;
  const FRONT_CLOSE = /^(?:---|\.\.\.)[ \t]*$/;
  const FOOTDEF = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]?/;
  const CALLOUT = /^\[!([A-Za-z0-9_-]+)\]([+-]?)[ \t]*(.*?)[ \t]*$/;
  const CALLOUT_HEAD = /^\[![A-Za-z0-9_-]+\][+-]?[ \t]*/;
  const HEADING_ID = /[ \t]\{#([\w:.-]+)\}[ \t]*$/;
  const BLOCK_ID_LINE = /(?:^|\s)\^([A-Za-z0-9-]+)[ \t]*$/;
  const ROW_BREAK = /^[ \t]*(?:#|>|```|~~~)/;

  // A line of YAML, roughly: enough to tell real frontmatter from a note
  // that merely starts with a --- divider.
  const yamlish = (t) => !t.trim() || /^[ \t]/.test(t) || /^- /.test(t) || t[0] === '#' || /^[^\s:#][^:]*:(?:[ \t]|$)/.test(t);

  // Obsidian's callout types and their other names.
  const CALLOUT_KINDS = {
    note: 'note', abstract: 'abstract', summary: 'abstract', tldr: 'abstract', info: 'info', todo: 'todo',
    tip: 'tip', hint: 'tip', important: 'tip', success: 'success', check: 'success', done: 'success',
    question: 'question', help: 'question', faq: 'question', warning: 'warning', caution: 'warning',
    attention: 'warning', failure: 'failure', fail: 'failure', missing: 'failure', danger: 'danger',
    error: 'danger', bug: 'bug', example: 'example', quote: 'quote', cite: 'quote',
  };
  const calloutType = (type) => {
    const k = String(type || '').toLowerCase();
    return Object.prototype.hasOwnProperty.call(CALLOUT_KINDS, k) ? CALLOUT_KINDS[k] : 'note';
  };

  // "> > text": how deep, and the column after the last "> ".
  function quotePrefix(t) {
    let p = 0, depth = 0;
    for (;;) {
      let q = p, sp = 0;
      while (t[q] === ' ' && sp < 3) { q++; sp++; }
      if (t[q] !== '>') break;
      depth++;
      p = q + 1;
      if (t[p] === ' ' || t[p] === '\t') p++;
    }
    return { end: p, depth };
  }

  // A list item starting at column `base` (after any quote marks).
  function listAt(t, base) {
    let k = base;
    while (t[k] === ' ' || t[k] === '\t') k++;
    const c = t[k];
    let ordered = false, number, marker, mEnd;
    if (c === '-' || c === '*' || c === '+') { marker = c; mEnd = k + 1; } else if (c >= '0' && c <= '9') {
      let q = k;
      while (t[q] >= '0' && t[q] <= '9') q++;
      if (q - k > 9 || (t[q] !== '.' && t[q] !== ')')) return null;
      ordered = true;
      number = parseInt(t.slice(k, q), 10);
      marker = '1' + t[q];
      mEnd = q + 1;
    } else return null;
    // "-" alone is not an item yet: one is only made once a space follows.
    if (mEnd >= t.length || (t[mEnd] !== ' ' && t[mEnd] !== '\t')) return null;
    let cs = mEnd;
    while (t[cs] === ' ' || t[cs] === '\t') cs++;
    const info = { indent: k - base, marker, ordered, task: false, checked: false, status: '', contentStart: cs, markerStart: k, markerEnd: mEnd, quoteEnd: base };
    if (ordered) info.number = number;
    if (t[cs] === '[' && t[cs + 2] === ']' && cs + 1 < t.length && t[cs + 1] !== '[' && t[cs + 1] !== ']'
      && (cs + 3 === t.length || t[cs + 3] === ' ' || t[cs + 3] === '\t')) {
      info.task = true;
      info.status = t[cs + 1];
      info.checked = info.status !== ' ';
      info.taskStart = cs;
      info.taskEnd = cs + 3;
      let e = cs + 3;
      while (t[e] === ' ' || t[e] === '\t') e++;
      info.contentStart = e;
    }
    return info;
  }

  // The cells of a table row as [from, to) between unescaped pipes; the
  // outer pipes are optional. null when the line has no pipe at all.
  function cellRanges(t) {
    const bounds = [];
    for (let k = 0; k < t.length; k++) {
      if (t[k] === '\\') { k++; continue; }
      if (t[k] === '|') bounds.push(k);
    }
    if (!bounds.length) return null;
    const lead = !t.slice(0, bounds[0]).trim();
    const trail = !t.slice(bounds[bounds.length - 1] + 1).trim();
    const out = [];
    let prev = lead ? bounds[0] + 1 : 0;
    for (let k = lead ? 1 : 0; k < bounds.length; k++) { out.push([prev, bounds[k]]); prev = bounds[k] + 1; }
    if (!trail) out.push([prev, t.length]);
    return out;
  }
  const alignOf = (cell) => {
    const v = cell.trim(), l = v[0] === ':', r = v[v.length - 1] === ':';
    return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
  };
  function isSepRow(t) {
    if (t.indexOf('|') < 0 || t.indexOf('-') < 0) return false;
    const r = cellRanges(t);
    return !!r && r.length > 0 && r.every(([a, b]) => /^:?-+:?$/.test(t.slice(a, b).trim()));
  }

  // The whole note, line by line, and its blocks.
  function scan(text) {
    const src = toText(text);
    const raw = src.split('\n');
    const N = raw.length;
    const res = {
      lines: new Array(N), headings: [], fences: [], mathBlocks: [], tables: [], callouts: [],
      frontmatter: null, footnotes: Object.create(null), blockIds: Object.create(null), comments: [],
    };
    const offs = new Array(N);
    for (let k = 0, o = 0; k < N; k++) { offs[k] = o; o += raw[k].length + 1; }
    const put = (k, kind, extra) => {
      const info = { kind, text: raw[k], offset: offs[k] };
      if (extra) Object.assign(info, extra);
      res.lines[k] = info;
      return info;
    };
    const seen = new Map();
    // A $$ or %% with no closer below it: none further down has one either,
    // so the search is not repeated (a note full of stray $$ stays fast).
    // For $$ the search stops at a blank line, so an opener above the line
    // it stopped at (mathDead) has no closer either.
    let mathDead = -1, commentDead = Infinity;
    let lists = [], qLists = [], openCallouts = [], prevDepth = 0, qFence = null;
    let i = 0;

    if (N > 1 && FRONT_OPEN.test(raw[0])) {
      let e = 1;
      while (e < N && !FRONT_CLOSE.test(raw[e])) { if (!yamlish(raw[e])) { e = N; break; } e++; }
      if (e < N) {
        res.frontmatter = { start: 1, end: e + 1 };
        for (let k = 0; k <= e; k++) put(k, 'front');
        i = e + 1;
      }
    }

    while (i < N) {
      const t = raw[i];
      const ind = indentOf(t);
      if (ind === t.length) { put(i, 'blank'); leaveQuote(); i++; continue; }
      const c = t[ind], small = ind < 4;
      if (c !== '>' || !small) leaveQuote();
      let e = 0;
      // Fences may be indented any amount: in a list item they usually are.
      if ((c === '`' || c === '~') && (e = fence(i, ind))) { if (!ind) lists = []; i = e; continue; }
      if (c === '$' && small && t[ind + 1] === '$' && (e = mathBlock(i, ind))) { if (!ind) lists = []; i = e; continue; }
      if (c === '%' && t[ind + 1] === '%' && (e = commentBlock(i, ind))) { i = e; continue; }
      if (c === '#' && small && heading(i, ind)) { lists = []; blockId(i); i++; continue; }
      if ((c === '-' || c === '*' || c === '_') && small && HR.test(t)) { put(i, 'hr'); lists = []; i++; continue; }
      if (c === '>' && small) { quote(i); blockId(i); i++; continue; }
      if (c === '-' || c === '*' || c === '+' || (c >= '0' && c <= '9')) {
        const li = listAt(t, 0);
        if (li) {
          li.depth = depthIn(lists, widthOf(t.slice(0, li.markerStart)));
          put(i, 'list', { list: li });
          blockId(i);
          i++;
          continue;
        }
      }
      if (c === '[' && small && t[ind + 1] === '^') {
        const m = FOOTDEF.exec(t);
        if (m) {
          if (!(m[1] in res.footnotes)) res.footnotes[m[1]] = i + 1;
          put(i, 'footdef', { id: m[1], markEnd: m[0].length });
          lists = [];
          blockId(i);
          i++;
          continue;
        }
      }
      if (i + 1 < N && t.indexOf('|') >= 0 && (e = table(i))) { lists = []; i = e; continue; }
      put(i, 'para');
      if (!ind) lists = [];
      blockId(i);
      i++;
    }
    return res;

    function leaveQuote() { prevDepth = 0; openCallouts = []; qLists = []; qFence = null; }

    // Depth of a list item from the indents of the items above it.
    function depthIn(stack, w) {
      while (stack.length && stack[stack.length - 1] >= w) stack.pop();
      stack.push(w);
      return stack.length;
    }

    function blockId(k) {
      const t = raw[k];
      if (t.indexOf('^') < 0) return;
      const m = BLOCK_ID_LINE.exec(t);
      if (m && !(m[1] in res.blockIds)) res.blockIds[m[1]] = k + 1;
    }

    function fence(k, ind) {
      const t = raw[k], ch = t[ind];
      const len = runOf(t, ind, ch);
      if (len < 3) return 0;
      const info = t.slice(ind + len).trim();
      // ```js``` on one line is inline code, not a fence.
      if (ch === '`' && info.indexOf('`') >= 0) return 0;
      const idx = res.fences.length;
      const f = { start: k + 1, end: N, lang: info.split(/\s+/)[0] || '', closed: false, marker: t.slice(ind, ind + len), info, indent: ind };
      res.fences.push(f);
      put(k, 'fence', { fence: idx, open: true });
      for (let j = k + 1; j < N; j++) {
        const u = raw[j], ui = indentOf(u);
        if (u[ui] === ch) {
          const m = runOf(u, ui, ch);
          if (m >= len && !u.slice(ui + m).trim()) {
            f.end = j + 1;
            f.closed = true;
            put(j, 'fence', { fence: idx, open: false });
            return j + 1;
          }
        }
        put(j, 'code', { fence: idx });
      }
      return N;
    }

    function mathBlock(k, ind) {
      const t = raw[k];
      const rest = t.slice(ind + 2).trimEnd();
      if (rest.endsWith('$$')) {
        const tex = rest.slice(0, -2).trim();
        if (!tex) return 0;
        res.mathBlocks.push({ start: k + 1, end: k + 1, tex });
        put(k, 'mathfence', { block: res.mathBlocks.length - 1 });
        return k + 1;
      }
      if (k < mathDead) return 0;
      // The closer must come before the next blank line: display math
      // cannot hold one, and a stray $$ (one just typed, or a formula's
      // opener deleted) must not pair with a formula paragraphs below.
      for (let j = k + 1; j < N; j++) {
        const u = raw[j].trimEnd();
        if (!u.trim()) { mathDead = j; return 0; }
        if (!u.endsWith('$$')) continue;
        const idx = res.mathBlocks.length;
        const tex = [rest].concat(raw.slice(k + 1, j), [u.slice(0, -2)]).join('\n').trim();
        res.mathBlocks.push({ start: k + 1, end: j + 1, tex });
        put(k, 'mathfence', { block: idx });
        for (let q = k + 1; q < j; q++) put(q, 'math', { block: idx });
        put(j, 'mathfence', { block: idx });
        return j + 1;
      }
      mathDead = N;
      return 0;
    }

    // %% … %% as whole lines. One that closes on its own line is a comment
    // line only when nothing follows it; text after makes it inline.
    function commentBlock(k, ind) {
      const t = raw[k];
      const close = t.indexOf('%%', ind + 2);
      if (close >= 0) {
        if (t.slice(close + 2).trim()) return 0;
        res.comments.push({ start: k + 1, end: k + 1, endCol: close + 2 });
        put(k, 'comment', { comment: res.comments.length - 1 });
        return k + 1;
      }
      if (k > commentDead) return 0;
      for (let j = k + 1; j < N; j++) {
        const at = raw[j].indexOf('%%');
        if (at < 0) continue;
        const idx = res.comments.length;
        res.comments.push({ start: k + 1, end: j + 1, endCol: at + 2 });
        for (let q = k; q <= j; q++) put(q, 'comment', { comment: idx });
        return j + 1;
      }
      commentDead = k;
      return 0;
    }

    // "# Title", "## Title ##", "### Title {#custom-id}". The #s must be
    // followed by a space: "#tag" is a tag, and a # just typed is not yet a
    // heading (so the line does not jump in size on the way to "#tag").
    function heading(k, ind) {
      const t = raw[k];
      const level = runOf(t, ind, '#'), h0 = ind + level;
      if (level > 6 || (t[h0] !== ' ' && t[h0] !== '\t')) return false;
      let m = h0;
      while (t[m] === ' ' || t[m] === '\t') m++;
      let end = t.length, id = '';
      const idm = HEADING_ID.exec(t);
      if (idm && idm.index >= m - 1) { id = idm[1]; end = idm.index; }
      while (end > m && (t[end - 1] === ' ' || t[end - 1] === '\t')) end--;
      const h = end - runBack(t, end, '#');
      if (h < end && (h === m || t[h - 1] === ' ' || t[h - 1] === '\t')) {
        end = h;
        while (end > m && (t[end - 1] === ' ' || t[end - 1] === '\t')) end--;
      }
      end = Math.max(m, end);
      const text = t.slice(m, end);
      const p = plain(text).trim();
      const entry = { line: k + 1, level, text, slug: uniqueSlug(id || slug(p) || 'section', seen), plain: p };
      if (id) entry.id = id;
      res.headings.push(entry);
      put(k, 'heading', { level, markEnd: m, textEnd: end });
      return true;
    }

    function quote(k) {
      const t = raw[k];
      const q = quotePrefix(t);
      const info = put(k, 'quote', { depth: q.depth, markEnd: q.end });
      const content = t.slice(q.end);
      // A ``` inside the quote: its lines are code, not prose.
      const fm = /^[ \t]*(`{3,}|~{3,})/.exec(content);
      if (qFence) {
        info.inCode = true;
        if (fm && fm[1][0] === qFence[0] && fm[1].length >= qFence.length && !content.slice(fm[0].length).trim()) qFence = null;
      } else if (fm && !(fm[1][0] === '`' && content.slice(fm[0].length).indexOf('`') >= 0)) {
        qFence = fm[1];
        info.inCode = true;
      }
      while (openCallouts.length && openCallouts[openCallouts.length - 1].depth > q.depth) openCallouts.pop();
      // A callout is the first line of a quote (at its depth): "> [!tip] Title".
      if (!info.inCode && prevDepth < q.depth) {
        const m = CALLOUT.exec(content);
        if (m) {
          const idx = res.callouts.length;
          res.callouts.push({
            start: k + 1, end: k + 1, type: m[1].toLowerCase(), kind: calloutType(m[1]), title: m[3],
            fold: m[2], depth: q.depth, titleStart: q.end + CALLOUT_HEAD.exec(content)[0].length,
          });
          openCallouts.push({ idx, depth: q.depth });
        }
      }
      if (openCallouts.length) {
        info.callout = openCallouts[openCallouts.length - 1].idx;
        for (const oc of openCallouts) res.callouts[oc.idx].end = k + 1;
      }
      if (!info.inCode) {
        const li = HR.test(content) ? null : listAt(t, q.end);
        if (li) {
          li.depth = depthIn(qLists, widthOf(t.slice(q.end, li.markerStart)));
          info.list = li;
        } else if (content.trim() && !/^[ \t]/.test(content)) qLists = [];
      }
      prevDepth = q.depth;
    }

    // A header row, then a | --- | :-: | row with as many cells; body rows
    // follow while they have a pipe.
    function table(k) {
      const t = raw[k], sep = raw[k + 1];
      if (!isSepRow(sep)) return 0;
      const hc = cellRanges(t), sc = cellRanges(sep);
      if (!hc || !hc.length || hc.length !== sc.length) return 0;
      const idx = res.tables.length;
      const tb = { start: k + 1, end: k + 2, align: sc.map(([a, b]) => alignOf(sep.slice(a, b))), header: k + 1, cols: hc.length };
      res.tables.push(tb);
      put(k, 'table', { table: idx, row: 'header' });
      put(k + 1, 'table', { table: idx, row: 'sep' });
      blockId(k);
      let j = k + 2;
      while (j < N && raw[j].trim() && !ROW_BREAK.test(raw[j]) && cellRanges(raw[j])) {
        put(j, 'table', { table: idx, row: 'body' });
        blockId(j);
        j++;
      }
      tb.end = j;
      return j;
    }
  }

  const outline = (text) => scan(text).headings;

  // ------------------------------------------------------------ list edits
  function listInfo(line) {
    const t = toLine(line);
    const q = quotePrefix(t);
    if (HR.test(t.slice(q.end))) return null;
    return listAt(t, q.end);
  }

  // Take one level of indent off: the caller's unit if it gave one, else a
  // tab or two spaces.
  function outdent(ws, unit) {
    if (typeof unit === 'string' && unit && ws.startsWith(unit)) return ws.slice(unit.length);
    if (typeof unit === 'number' && unit > 0) return ws.slice(Math.min(unit, ws.length));
    if (ws[0] === '\t') return ws.slice(1);
    return ws.slice(Math.min(2, ws.length));
  }

  // What Enter does at the end of this line: carry the list or quote on, or
  // (on an empty item) leave it — or step out one level when nested.
  // opts.unit: the list's indent unit (a string, or a number of spaces).
  function continueList(line, opts) {
    const t = toLine(line);
    const q = quotePrefix(t);
    const quote = t.slice(0, q.end);
    const li = HR.test(t.slice(q.end)) ? null : listAt(t, q.end);
    if (li) {
      const ws = t.slice(q.end, li.markerStart);
      const gap = t.slice(li.markerEnd, li.task ? li.taskStart : li.contentStart) || ' ';
      if (!t.slice(li.contentStart).trim()) {
        if (ws) {
          const marker = li.ordered ? li.number + li.marker[1] : li.marker;
          return { exit: true, replace: quote + outdent(ws, opts && opts.unit) + marker + gap + (li.task ? '[ ] ' : '') };
        }
        return { exit: true, replace: quote };
      }
      const marker = li.ordered ? (li.number + 1) + li.marker[1] : li.marker;
      return { insert: '\n' + quote + ws + marker + gap + (li.task ? '[ ] ' : '') };
    }
    if (q.depth) {
      if (!t.slice(q.end).trim()) return { exit: true, replace: q.depth > 1 ? quoteLevels(quote, q.depth - 1) : '' };
      return { insert: '\n' + (/[ \t]$/.test(quote) ? quote : quote + ' ') };
    }
    return null;
  }
  // The first `depth` levels of a quote prefix, as written.
  function quoteLevels(prefix, depth) {
    let seen = 0;
    for (let k = 0; k < prefix.length; k++) {
      if (prefix[k] === '>' && ++seen === depth) return prefix.slice(0, k + 1) + ' ';
    }
    return prefix;
  }

  // After an edit, put the 1. 2. 3. of the list around `fromLine` back in
  // order: each run of numbered items at one indent counts up from its first
  // number. Returns only the lines that change.
  function renumber(lines, fromLine) {
    const arr = (Array.isArray(lines) ? lines : toText(lines).split('\n')).map(toLine);
    const N = arr.length;
    if (!N) return [];
    const k = clamp((fromLine | 0) - 1, 0, N - 1);
    const pre = arr[k].slice(0, quotePrefix(arr[k]).end);
    const body = (j) => (arr[j].slice(0, quotePrefix(arr[j]).end) === pre ? arr[j].slice(pre.length) : null);
    const inList = (j) => {
      const b = body(j);
      return b !== null && (!b.trim() || /^[ \t]/.test(b) || (!HR.test(b) && !!listAt(b, 0)));
    };
    let s = k, e = k;
    while (s > 0 && inList(s - 1)) s--;
    while (e < N - 1 && inList(e + 1)) e++;
    const out = [];
    const runs = [];          // one per indent still open, outermost first
    let fenceMark = null;
    for (let j = s; j <= e; j++) {
      const b = body(j);
      if (b === null || !b.trim()) continue;
      const fm = /^[ \t]*(`{3,}|~{3,})/.exec(b);
      if (fenceMark) { if (fm && fm[1][0] === fenceMark[0] && fm[1].length >= fenceMark.length) fenceMark = null; continue; }
      if (fm) { fenceMark = fm[1]; continue; }
      const li = HR.test(b) ? null : listAt(b, 0);
      const w = widthOf(b.slice(0, indentOf(b)));
      if (!li) { while (runs.length && runs[runs.length - 1].w >= w) runs.pop(); continue; }
      while (runs.length && runs[runs.length - 1].w > w) runs.pop();
      let top = runs.length && runs[runs.length - 1].w === w ? runs[runs.length - 1] : null;
      if (!li.ordered) {
        if (top) top.ordered = false; else runs.push({ w, ordered: false });
        continue;
      }
      const delim = li.marker[1];
      if (!top || !top.ordered || top.delim !== delim) {
        if (top) runs.pop();
        top = { w, ordered: true, n: li.number, delim };
        runs.push(top);
      } else top.n++;
      if (top.n !== li.number) {
        out.push({ line: j + 1, text: arr[j].slice(0, pre.length + li.markerStart) + top.n + delim + arr[j].slice(pre.length + li.markerEnd) });
      }
    }
    return out;
  }

  // ⌘L: tick or untick a task; anything else becomes one.
  function toggleTask(line) {
    const t = toLine(line);
    const q = quotePrefix(t);
    const li = HR.test(t.slice(q.end)) ? null : listAt(t, q.end);
    if (li && li.task) return t.slice(0, li.taskStart + 1) + (li.checked ? ' ' : 'x') + t.slice(li.taskStart + 2);
    if (li) return t.slice(0, li.contentStart) + '[ ] ' + t.slice(li.contentStart);
    const rest = t.slice(q.end);
    const ws = rest.slice(0, indentOf(rest));
    return t.slice(0, q.end) + ws + '- [ ] ' + rest.slice(ws.length).replace(/^#{1,6}[ \t]+/, '');
  }

  // Heading 1–6, or 0 for normal text. A list or quote marker stays where it
  // is, in front: "> ## Title", "- ## Item".
  function setHeading(line, level) {
    const t = toLine(line);
    const lv = clamp(level | 0, 0, 6);
    const q = quotePrefix(t);
    const li = HR.test(t.slice(q.end)) ? null : listAt(t, q.end);
    const pre = li ? t.slice(0, li.contentStart) : t.slice(0, q.end);
    let body = t.slice(pre.length);
    const m = /^[ \t]{0,3}(#{1,6})[ \t]+/.exec(body);
    if (m) {
      body = body.slice(m[0].length);
      if (!lv) body = body.replace(/[ \t]+\{#[\w:.-]+\}[ \t]*$/, '');
      body = body.replace(/(^|[ \t]+)#+[ \t]*$/, '');
    } else body = body.replace(/^[ \t]+/, '');
    return pre + (lv ? '#'.repeat(lv) + ' ' : '') + body;
  }

  // Bulleted / numbered / checklist / none for a block of lines, like
  // Google Docs: toggled off when every line already is that kind. One
  // empty line (where a list starts) gets the bare marker to type after —
  // inside its quote and indent; numbered ones start at 1.
  function setListKind(lines, kind) {
    const asText = !Array.isArray(lines);
    const arr = (asText ? toText(lines).split('\n') : lines).map(toLine);
    const kindOf = (li) => (!li ? 'none' : li.task ? 'task' : li.ordered ? 'number' : 'bullet');
    const parsed = arr.map((t) => {
      const q = quotePrefix(t);
      const rest = t.slice(q.end);
      return { t, quote: t.slice(0, q.end), rest, li: HR.test(rest) ? null : listAt(t, q.end) };
    });
    if (parsed.length === 1 && !parsed[0].rest.trim() && (kind === 'bullet' || kind === 'number' || kind === 'task')) {
      const p = parsed[0], quote = p.quote && !/[ \t]$/.test(p.quote) ? p.quote + ' ' : p.quote;
      const line = quote + p.rest + (kind === 'number' ? '1. ' : kind === 'task' ? '- [ ] ' : '- ');
      return asText ? line : [line];
    }
    const filled = parsed.filter((p) => p.rest.trim());
    const want = filled.length && filled.every((p) => kindOf(p.li) === kind) ? 'none' : kind;
    const counters = [];
    const out = parsed.map((p) => {
      if (!p.rest.trim()) return p.t;
      const li = p.li;
      const ws = li ? p.t.slice(p.quote.length, li.markerStart) : '';
      const body = li ? p.t.slice(li.contentStart) : p.rest.replace(/^[ \t]+/, '');
      const bullet = li && !li.ordered ? li.marker : '-';
      if (want === 'bullet') return p.quote + ws + bullet + ' ' + body;
      if (want === 'task') return li && li.task ? p.t : p.quote + ws + bullet + ' [ ] ' + body;
      if (want !== 'number') return p.quote + body;
      const w = widthOf(ws);
      while (counters.length && counters[counters.length - 1].w > w) counters.pop();
      let top = counters[counters.length - 1];
      if (!top || top.w !== w) { top = { w, n: 0 }; counters.push(top); }
      top.n++;
      return p.quote + ws + top.n + (li && li.ordered ? li.marker[1] : '.') + ' ' + body;
    });
    return asText ? out.join('\n') : out;
  }

  // Quote a block of lines, or unquote it when every line is quoted already.
  // Blank lines between quoted ones become ">" so the quote stays one block.
  function toggleQuote(lines) {
    const asText = !Array.isArray(lines);
    const arr = (asText ? toText(lines).split('\n') : lines).map(toLine);
    const filled = [];
    arr.forEach((t, k) => { if (t.trim()) filled.push(k); });
    let out;
    if (filled.length && filled.every((k) => quotePrefix(arr[k]).depth > 0)) {
      out = arr.map((t) => t.replace(/^ {0,3}>[ \t]?/, ''));
    } else {
      const first = filled.length ? filled[0] : 0, last = filled.length ? filled[filled.length - 1] : -1;
      out = arr.map((t, k) => {
        if (k < first || k > last) return t;
        if (!t.trim()) return '>';
        return quotePrefix(t).depth ? t : '> ' + t;
      });
    }
    return asText ? out.join('\n') : out;
  }

  // ---------------------------------------------------------- inline edits
  // The markers wrap() knows the meaning of, so it toggles by meaning: ⌘I on
  // _text_ takes the underscores off, and ⌘B on a word inside bold unbolds it.
  const MARK_TYPES = {
    '**': 'strong', '__': 'strong', '*': 'em', '_': 'em', '~~': 'strike', '==': 'mark', '`': 'code',
    '<u>': 'u', '<sup>': 'sup', '<sub>': 'sub', '<kbd>': 'kbd',
  };
  const closerOf = (open) => (open[0] === '<' ? '</' + open.slice(1) : open);
  // What a selection must not cut through: markers inside these would break
  // them, so a selection reaching into one takes all of it.
  const OPAQUE = new Set(['code', 'math', 'comment', 'autolink', 'wikilink', 'embed', 'html', 'footref', 'tag', 'blockid', 'image', 'escape']);

  // Where the words of a line begin: after quote marks, a list marker and its
  // checkbox, a heading's #s, a footnote's label.
  function prefixEnd(t) {
    const q = quotePrefix(t);
    const rest = t.slice(q.end);
    const li = HR.test(rest) ? null : listAt(t, q.end);
    if (li) return li.contentStart;
    const h = /^ {0,3}#{1,6}[ \t]+/.exec(rest);
    if (h) return q.end + h[0].length;
    const f = FOOTDEF.exec(rest);
    if (f) return q.end + f[0].length;
    return q.end;
  }

  // The parts of [a, b) to format, one per line (and per table cell), each
  // without the line's block markers or the spaces at its ends.
  function segments(src, a, b) {
    const out = [];
    let ls = src.lastIndexOf('\n', a - 1) + 1;
    for (;;) {
      let le = src.indexOf('\n', ls);
      if (le < 0) le = src.length;
      const line = src.slice(ls, le);
      const start = Math.max(a, ls + prefixEnd(line)), end = Math.min(b, le);
      const cuts = [start];
      if (/^\s*\|/.test(line)) {
        (cellRanges(line) || []).forEach(([x, y]) => {
          if (ls + x > start && ls + x < end) cuts.push(ls + x);
          if (ls + y > start && ls + y < end) cuts.push(ls + y);
        });
      }
      cuts.push(end);
      cuts.sort((x, y) => x - y);
      for (let k = 0; k + 1 < cuts.length; k++) {
        let s = cuts[k], e = cuts[k + 1];
        while (s < e && (isSpace(src[s]) || src[s] === '|')) s++;
        while (e > s && (isSpace(src[e - 1]) || src[e - 1] === '|')) e--;
        if (e > s) out.push({ s, e, ls, le });
      }
      if (le >= b || le >= src.length) break;
      ls = le + 1;
    }
    return out;
  }

  // The spans on the line [ls, le) in text offsets, and those of `type`. A
  // ***x*** is taken apart again into its strong and its em, each with its
  // own markers, so either can come off alone.
  function typedSpans(src, ls, le, type) {
    const all = [];
    const part = (t, open, close) => ({ type: t, from: open[0], to: close[1], open, close, inner: [open[1], close[0]], data: {} });
    for (const x of inline(src.slice(ls, le))) {
      const y = shift(x, ls);
      if (y.type !== 'strongem') { all.push(y); continue; }
      const o = y.open, c = y.close;
      if (y.data.outer === 'em') all.push(part('em', [o[0], o[0] + 1], [c[1] - 1, c[1]]), part('strong', [o[0] + 1, o[1]], [c[0], c[1] - 1]));
      else all.push(part('strong', [o[0], o[0] + 2], [c[1] - 2, c[1]]), part('em', [o[0] + 2, o[1]], [c[0], c[0] + 1]));
    }
    return { all, mine: all.filter((x) => x.type === type) };
  }
  function shift(x, d) {
    return {
      type: x.type, from: x.from + d, to: x.to + d, open: [x.open[0] + d, x.open[1] + d],
      close: [x.close[0] + d, x.close[1] + d], inner: [x.inner[0] + d, x.inner[1] + d], data: x.data,
    };
  }

  // Grow a segment until it neither cuts through other syntax nor sits half
  // inside it: bold over "a [b" takes the whole link.
  function settleSegment(seg, all, type) {
    let s = seg.s, e = seg.e, moved = true;
    while (moved) {
      moved = false;
      for (const x of all) {
        if (x.type === type || x.to <= s || x.from >= e) continue;
        if (x.from >= s && x.to <= e) continue;
        if (!OPAQUE.has(x.type) && s >= x.inner[0] && e <= x.inner[1]) continue;
        if (x.from < s) { s = x.from; moved = true; }
        if (x.to > e) { e = x.to; moved = true; }
      }
    }
    return { s, e, ls: seg.ls, le: seg.le };
  }

  // Toggle inline markers round [from, to): unwrap when already wrapped,
  // else wrap; an empty selection gets an empty pair with the caret inside
  // (or, inside formatted words, takes that formatting off them). Returns
  // the new text, the new selection, and `change` — the one replacement that
  // turns the old text into the new ({ from, to, insert } in old offsets),
  // ready for a single undoable executeEdits.
  function wrap(text, from, to, open, close) {
    const src = String(text == null ? '' : text);
    open = String(open == null ? '' : open);
    close = close == null ? closerOf(open) : String(close);
    const a = clamp(Math.min(from | 0, to | 0), 0, src.length), b = clamp(Math.max(from | 0, to | 0), 0, src.length);
    const type = MARK_TYPES[open] && close === closerOf(open) ? MARK_TYPES[open] : null;
    const run = !!type && open === close && /^(.)\1*$/.test(open);
    const done = (out, s, e) => ({ text: out, from: s, to: e, change: diff(src, out) });
    const pair = (at) => done(src.slice(0, at) + open + close + src.slice(at), at + open.length, at + open.length);

    if (a === b) {
      // Right between an empty pair: take it away again.
      const emptyPair = run ? runBack(src, a, open[0]) === open.length && runOf(src, a, open[0]) === open.length
        : !!open && src.slice(a - open.length, a) === open && src.slice(a, a + close.length) === close;
      if (emptyPair) return done(src.slice(0, a - open.length) + src.slice(a + close.length), a - open.length, a - open.length);
      // Inside formatted words: take that formatting off them.
      if (type) {
        const ls = src.lastIndexOf('\n', a - 1) + 1;
        let le = src.indexOf('\n', a);
        if (le < 0) le = src.length;
        const around = typedSpans(src, ls, le, type).mine.filter((x) => a > x.inner[0] && a < x.inner[1]);
        if (around.length) {
          const x = around[around.length - 1];
          const caret = a - (x.open[1] - x.open[0]);
          return done(src.slice(0, x.open[0]) + src.slice(x.open[1], x.close[0]) + src.slice(x.close[1]), caret, caret);
        }
      }
      return pair(a);
    }

    const segs = segments(src, a, b);
    if (!segs.length) return pair(a);
    // Work out every segment's edit first, then make them last to first.
    const plans = segs.map((seg) => (type ? planTyped(src, seg, type, open, close) : planLiteral(src, seg, open, close)));
    const allOn = plans.every((p) => p.on);
    let out = src;
    const placed = [];
    for (let k = plans.length - 1; k >= 0; k--) {
      const p = allOn ? plans[k].off : plans[k].wrap;
      if (!p) { placed[k] = { s: plans[k].s, e: plans[k].e, delta: 0 }; continue; }
      out = out.slice(0, p.from) + p.insert + out.slice(p.to);
      placed[k] = { s: p.selS, e: p.selE, delta: p.insert.length - (p.to - p.from) };
    }
    // Each segment moved by the edits made before it in the text.
    let moved = 0;
    for (const p of placed) { p.s += moved; p.e += moved; moved += p.delta; }
    return done(out, placed[0].s, placed[placed.length - 1].e);
  }

  // A marker wrap() does not know the meaning of: exact text only.
  function planLiteral(src, seg, open, close) {
    const { s, e } = seg;
    const outside = src.slice(s - open.length, s) === open && src.slice(e, e + close.length) === close;
    const inside = e - s >= open.length + close.length && src.startsWith(open, s) && src.slice(e - close.length, e) === close;
    const plan = { s, e, on: outside || inside, wrap: null, off: null };
    if (outside) plan.off = { from: s - open.length, to: e + close.length, insert: src.slice(s, e), selS: s - open.length, selE: e - open.length };
    else if (inside) plan.off = { from: s, to: e, insert: src.slice(s + open.length, e - close.length), selS: s, selE: e - open.length - close.length };
    else plan.wrap = { from: s, to: e, insert: open + src.slice(s, e) + close, selS: s + open.length, selE: e + open.length };
    return plan;
  }

  function planTyped(src, rawSeg, type, open, close) {
    const { all, mine } = typedSpans(src, rawSeg.ls, rawSeg.le, type);
    const { s, e } = settleSegment(rawSeg, all, type);
    // Already on: the segment sits in such a span's words, or is exactly one.
    const host = mine.filter((x) => (x.inner[0] <= s && e <= x.inner[1]) || (x.from === s && x.to === e)).pop();
    const plan = { s, e, on: !!host, wrap: null, off: null };
    if (host) {
      // Take it off just this part: what is before and after stays formatted.
      // Other formatting round the part goes along whole (unbolding "def" in
      // **abc *def* ghi** gives **abc** *def* **ghi**).
      const o = src.slice(host.open[0], host.open[1]), c = src.slice(host.close[0], host.close[1]);
      let ms = Math.max(s, host.inner[0]), me = Math.min(e, host.inner[1]);
      for (const x of all) {
        if (x !== host && x.from >= host.inner[0] && x.to <= host.inner[1] && x.from <= ms && x.to >= me) {
          ms = Math.min(ms, x.from);
          me = Math.max(me, x.to);
        }
      }
      const left = keep(src.slice(host.inner[0], ms), o, c), right = keep(src.slice(me, host.inner[1]), o, c);
      const mid = src.slice(ms, me);
      // The selection stays on the words that were selected.
      const ss = Math.max(s, ms), se = Math.min(e, me);
      const selS = host.from + left.length + (ss - ms);
      plan.off = { from: host.from, to: host.to, insert: left + mid + right, selS, selE: selS + (se - ss) };
      return plan;
    }
    // Fold in any span of this kind it touches, without their own markers.
    let ws = s, we = e;
    for (const x of mine) if (x.from < we && x.to > ws) { ws = Math.min(ws, x.from); we = Math.max(we, x.to); }
    const cut = [];
    for (const x of mine) if (x.from >= ws && x.to <= we) cut.push(x.open, x.close);
    cut.sort((p, q) => p[0] - q[0]);
    let body = '', at = ws;
    for (const [p, q] of cut) { if (p >= at) { body += src.slice(at, p); at = q; } }
    body += src.slice(at, we);
    let o = open, c = close;
    if (type === 'code' && body.indexOf('`') >= 0) {
      // Backticks inside: fence with a longer run, padded so they do not touch.
      const longest = Math.max(...body.match(/`+/g).map((r) => r.length));
      o = c = '`'.repeat(longest + 1);
      if (body[0] === '`' || body[body.length - 1] === '`') { o += ' '; c = ' ' + c; }
    }
    plan.wrap = { from: ws, to: we, insert: o + body + c, selS: ws + o.length, selE: ws + o.length + body.length };
    return plan;
  }
  // A left-over piece of a split span, formatted again on its own; its
  // outer spaces stay outside the markers ("**abc** def", not "**abc **def").
  function keep(part, o, c) {
    if (!part.trim()) return part;
    const lead = part.slice(0, part.length - part.trimStart().length);
    const trail = part.slice(part.trimEnd().length);
    return lead + o + part.trim() + c + trail;
  }

  // The single replacement between two texts: what is left after their
  // common start and end.
  function diff(a, b) {
    const max = Math.min(a.length, b.length);
    let p = 0;
    while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++;
    let q = 0;
    while (q < max - p && a.charCodeAt(a.length - 1 - q) === b.charCodeAt(b.length - 1 - q)) q++;
    return { from: p, to: a.length - q, insert: b.slice(p, b.length - q) };
  }

  // Clear formatting: bold, italic, strike, highlight, code and the
  // <u> <sup> <sub> <kbd> tags come off; links, lists and headings stay.
  // Code blocks, math, frontmatter and comments are left as they are.
  const CLEARABLE = new Set(['strong', 'em', 'strongem', 'strike', 'mark', 'code', 'u', 'sup', 'sub', 'kbd']);
  const FORMAT_TAGS = new Set(['b', 'i', 'em', 'strong', 'mark', 's', 'del', 'strike', 'ins', 'u', 'sup', 'sub', 'kbd', 'span', 'font', 'small', 'big']);
  const NOT_PROSE = new Set(['code', 'fence', 'math', 'mathfence', 'front', 'comment']);
  function clearInline(text) {
    const src = toText(text);
    const info = scan(src);
    return src.split('\n').map((t, k) => {
      const L = info.lines[k];
      if (L && (NOT_PROSE.has(L.kind) || L.inCode)) return t;
      const cut = [];
      for (const x of inline(t)) {
        if (CLEARABLE.has(x.type)) cut.push(x.open, x.close);
        else if (x.type === 'html' && FORMAT_TAGS.has(x.data.name)) cut.push([x.from, x.to]);
      }
      if (!cut.length) return t;
      cut.sort((p, q) => p[0] - q[0]);
      let out = '', at = 0;
      for (const [p, q] of cut) { if (p >= at) { out += t.slice(at, p); at = q; } }
      return out + t.slice(at);
    }).join('\n');
  }

  // ---------------------------------------------------------------- tables
  function tableParse(lines) {
    const arr = (Array.isArray(lines) ? lines : toText(lines).split('\n')).map(toLine);
    const rows = [];
    let align = [];
    arr.forEach((t, k) => {
      const r = cellRanges(t) || [[0, t.length]];
      const cells = r.map(([a, b]) => t.slice(a, b).trim());
      if (k === 1 && isSepRow(t)) { align = cells.map(alignOf); return; }
      rows.push(cells);
    });
    const cols = Math.max(align.length, 0, ...rows.map((r) => r.length));
    rows.forEach((r) => { while (r.length < cols) r.push(''); });
    while (align.length < cols) align.push('');
    return { rows, align };
  }

  // One cell's text, safe inside a row: one line, and its pipes escaped.
  function cellText(v) {
    const s = String(v == null ? '' : v).replace(/\r?\n/g, ' ').trim();
    let out = '';
    for (let k = 0; k < s.length; k++) {
      if (s[k] === '\\' && k + 1 < s.length) { out += s[k] + s[k + 1]; k++; continue; }
      out += s[k] === '|' ? '\\|' : s[k];
    }
    return out;
  }

  // Rows back to text, the pipes lined up: | a   | b   |, | --- | :-: |.
  function tableFormat(rows, align) {
    if (!rows || !rows.length) return [];
    const cols = Math.max(1, (align || []).length, ...rows.map((r) => r.length));
    const al = [];
    for (let c = 0; c < cols; c++) al.push((align && align[c]) || '');
    const cells = rows.map((r) => { const o = []; for (let c = 0; c < cols; c++) o.push(cellText(r[c])); return o; });
    const widths = [];
    for (let c = 0; c < cols; c++) widths.push(Math.max(3, ...cells.map((r) => textWidth(r[c]))));
    const pad = (v, c) => {
      const room = widths[c] - textWidth(v);
      if (al[c] === 'right') return ' '.repeat(room) + v;
      if (al[c] === 'center') return ' '.repeat(Math.floor(room / 2)) + v + ' '.repeat(Math.ceil(room / 2));
      return v + ' '.repeat(room);
    };
    const row = (r) => '| ' + r.map(pad).join(' | ') + ' |';
    const sep = al.map((x, c) => {
      const w = widths[c];
      if (x === 'left') return ':' + '-'.repeat(w - 1);
      if (x === 'right') return '-'.repeat(w - 1) + ':';
      if (x === 'center') return ':' + '-'.repeat(w - 2) + ':';
      return '-'.repeat(w);
    });
    return [row(cells[0]), '| ' + sep.join(' | ') + ' |'].concat(cells.slice(1).map(row));
  }

  // Which cell of a row the caret is in, and where its words are (an empty
  // cell's words are the spot just after its pipe and a space).
  function tableCellAt(lineText, col) {
    const t = toLine(lineText);
    const r = cellRanges(t);
    if (!r || !r.length) return null;
    let index = r.length - 1;
    for (let k = 0; k < r.length; k++) if (col <= r[k][1]) { index = k; break; }
    const [a, b] = r[index];
    const cell = t.slice(a, b), body = cell.trim();
    let from = a + (cell.length - cell.trimStart().length), to = from + body.length;
    if (!body) { from = Math.min(a + 1, b); to = from; }
    return { index, from, to, start: a, end: b, count: r.length };
  }

  // Table edits on rows (row 0 is the header). Pure: new arrays come back.
  // Row edits return rows; column edits take (rows, align, at…) and return
  // { rows, align } — (rows, at…) works too, when there is no alignment.
  const copyRows = (rows) => (rows || []).map((r) => r.slice());
  const colCount = (rows) => Math.max(0, ...rows.map((r) => r.length));
  const padRows = (rows, cols) => rows.map((r) => { const o = r.slice(); while (o.length < cols) o.push(''); return o; });
  function colArgs(args) {
    const a = Array.prototype.slice.call(args);
    if (!Array.isArray(a[1])) a.splice(1, 0, []);
    a[0] = copyRows(a[0]);
    const cols = colCount(a[0]);
    a[0] = padRows(a[0], cols);
    a[1] = a[1].slice();
    while (a[1].length < cols) a[1].push('');
    return { rows: a[0], align: a[1], cols, x: a[2], y: a[3] };
  }
  const collator = typeof Intl !== 'undefined' ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) : null;
  const tableOps = {
    insertRow(rows, at) {
      const out = copyRows(rows);
      const cols = Math.max(1, colCount(out));
      const k = clamp(at == null ? out.length : at | 0, Math.min(1, out.length), out.length);
      out.splice(k, 0, new Array(cols).fill(''));
      return out;
    },
    deleteRow(rows, at) {
      const out = copyRows(rows);
      if (out.length <= 1 || at < 0 || at >= out.length) return out;
      out.splice(at, 1);
      return out;
    },
    moveRow(rows, from, to) {
      const out = copyRows(rows);
      if (out.length < 3 || from < 1 || from >= out.length) return out;
      const [r] = out.splice(from, 1);
      out.splice(clamp(to | 0, 1, out.length), 0, r);
      return out;
    },
    insertCol() {
      const { rows, align, cols, x } = colArgs(arguments);
      const k = clamp(x == null ? cols : x | 0, 0, cols);
      rows.forEach((r) => r.splice(k, 0, ''));
      align.splice(k, 0, '');
      return { rows, align };
    },
    deleteCol() {
      const { rows, align, cols, x } = colArgs(arguments);
      if (cols <= 1 || x < 0 || x >= cols) return { rows, align };
      rows.forEach((r) => r.splice(x, 1));
      align.splice(x, 1);
      return { rows, align };
    },
    moveCol() {
      const { rows, align, cols, x, y } = colArgs(arguments);
      if (x < 0 || x >= cols) return { rows, align };
      const k = clamp(y | 0, 0, cols - 1);
      rows.forEach((r) => { const [v] = r.splice(x, 1); r.splice(k, 0, v); });
      const [v] = align.splice(x, 1);
      align.splice(k, 0, v);
      return { rows, align };
    },
    // Sort the body by one column, as a person reads it: by its words,
    // numbers by value, empty cells last either way. The header stays on top.
    sortBy(rows, col, desc) {
      const out = copyRows(rows);
      if (out.length < 3) return out;
      const key = (r) => plain(r[col] == null ? '' : String(r[col])).trim();
      const cmp = collator ? collator.compare : (x, y) => (x < y ? -1 : x > y ? 1 : 0);
      const body = out.slice(1).map((r, k) => ({ r, k, v: key(r) }));
      body.sort((x, y) => {
        if (!x.v !== !y.v) return x.v ? -1 : 1;
        const d = cmp(x.v, y.v);
        return (desc ? -d : d) || x.k - y.k;
      });
      return [out[0]].concat(body.map((x) => x.r));
    },
    setAlign(align, col, value) {
      const al = (align || []).slice();
      while (al.length <= col) al.push('');
      al[col] = value === 'left' || value === 'center' || value === 'right' ? value : '';
      return al;
    },
  };

  // ------------------------------------------------------- reading the note
  // Google Docs' counts, of what a reader sees: no syntax, frontmatter or
  // %% comments. CJK characters count one word each.
  const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7a3]/g;
  const WORD = /\S*[\p{L}\p{N}]\S*/gu;
  const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  function graphemes(s) {
    if (/^[\x00-\x7f]*$/.test(s)) return s.length;
    if (!segmenter) return Array.from(s).length;
    let n = 0;
    for (const it = segmenter.segment(s)[Symbol.iterator](); !it.next().done;) n++;
    return n;
  }
  function stats(text, opts) {
    const skipCode = !!(opts && opts.skipCode);
    const info = scan(text);
    let words = 0, chars = 0, charsNoSpaces = 0, paragraphs = 0;
    const add = (v) => {
      if (!v) return;
      chars += graphemes(v);
      charsNoSpaces += graphemes(v.replace(/\s+/g, ''));
      let w = v;
      const cjk = w.match(CJK);
      if (cjk) { words += cjk.length; w = w.replace(CJK, ' '); }
      const m = w.match(WORD);
      if (m) words += m.length;
    };
    let prev = 'blank';
    info.lines.forEach((L, k) => {
      let kind = L.kind;
      switch (L.kind) {
        case 'fence': if (L.open && !skipCode) paragraphs++; break;
        case 'code': case 'math': if (!skipCode) add(L.text); break;
        case 'mathfence':
          if (skipCode) break;
          if (info.mathBlocks[L.block].start === k + 1) paragraphs++;
          add(L.text.replace(/\$\$/g, ''));
          break;
        case 'heading': paragraphs++; add(plain(L.text.slice(L.markEnd, L.textEnd))); break;
        case 'list': paragraphs++; add(plain(L.text.slice(L.list.contentStart))); break;
        case 'footdef': paragraphs++; add(plain(L.text.slice(L.markEnd))); break;
        case 'table':
          if (L.row === 'sep') break;
          if (L.row === 'header') paragraphs++;
          add((cellRanges(L.text) || []).map(([a, b]) => plain(L.text.slice(a, b)).trim()).join(' '));
          break;
        case 'quote': {
          const co = L.callout != null ? info.callouts[L.callout] : null;
          const v = co && co.start === k + 1 ? co.title : L.text.slice(L.markEnd);
          if (L.inCode) { if (!skipCode) add(v); break; }
          if (!v.trim()) { kind = 'blank'; break; }
          if (prev !== 'quote') paragraphs++;
          add(plain(L.list ? L.text.slice(L.list.contentStart) : v));
          break;
        }
        case 'para': if (prev !== 'para') paragraphs++; add(plain(L.text)); break;
        default: break;
      }
      prev = kind;
    });
    return { words, chars, charsNoSpaces, paragraphs, readingMinutes: words ? Math.max(1, Math.round(words / 225)) : 0 };
  }

  // Where Monaco can fold: a heading's section, code and math blocks,
  // callouts, list items with children, the frontmatter.
  function foldRanges(text) {
    const info = scan(text);
    const L = info.lines, N = L.length, out = [];
    const blank = (line) => L[line - 1].kind === 'blank';
    const hs = info.headings;
    hs.forEach((h, k) => {
      let end = N;
      for (let j = k + 1; j < hs.length; j++) if (hs[j].level <= h.level) { end = hs[j].line - 1; break; }
      while (end > h.line && blank(end)) end--;
      if (end > h.line) out.push({ start: h.line, end, kind: 'heading' });
    });
    info.fences.forEach((f) => { if (f.end > f.start) out.push({ start: f.start, end: f.end, kind: 'fence' }); });
    info.mathBlocks.forEach((m) => { if (m.end > m.start) out.push({ start: m.start, end: m.end, kind: 'math' }); });
    info.callouts.forEach((c) => { if (c.end > c.start) out.push({ start: c.start, end: c.end, kind: 'callout' }); });
    if (info.frontmatter && info.frontmatter.end > 1) out.push({ start: 1, end: info.frontmatter.end, kind: 'front' });
    // A list item runs over the lines indented deeper than it; one pass with
    // the items still open, so a deep list costs no more than a flat one.
    const open = [];
    let lastFilled = -1;
    const close = (it) => { if (lastFilled > it.k) out.push({ start: it.k + 1, end: lastFilled + 1, kind: 'list' }); };
    for (let k = 0; k < N; k++) {
      if (L[k].kind === 'blank') continue;
      const t = L[k].text, w = widthOf(t.slice(0, indentOf(t)));
      while (open.length && open[open.length - 1].w >= w) close(open.pop());
      if (L[k].kind === 'list') open.push({ k, w });
      lastFilled = k;
    }
    while (open.length) close(open.pop());
    return out.sort((x, y) => x.start - y.start || y.end - x.end);
  }

  // Heading text as it goes in a [[#link]]: Obsidian keeps # | ^ : % [ ] out.
  const linkText = (s) => String(s).replace(/[#|^:%[\]]+/g, ' ').replace(/\s+/g, ' ').trim();

  // A table of contents: [[#Heading]] links, nested by level. Takes the
  // headings (from outline/scan) or the note's text.
  function toc(headings, opts) {
    const hs = typeof headings === 'string' ? outline(headings) : headings || [];
    const min = (opts && opts.minLevel) || 1, max = (opts && opts.maxLevel) || 6;
    const stack = [], out = [];
    for (const h of hs) {
      if (h.level < min || h.level > max) continue;
      const name = linkText(h.plain != null ? h.plain : plain(h.text));
      if (!name) continue;
      while (stack.length && stack[stack.length - 1] >= h.level) stack.pop();
      out.push('  '.repeat(stack.length) + '- [[#' + name + ']]');
      stack.push(h.level);
    }
    return out.join('\n');
  }

  // The next free number for a [^n] footnote.
  function nextFootnoteId(text) {
    let max = 0, m;
    const re = /\[\^(\d{1,9})\]/g;
    const src = toText(text);
    while ((m = re.exec(src))) max = Math.max(max, +m[1]);
    return String(max + 1);
  }

  // The line of a heading named in a link ([[Note#Heading]], or #A#B for B
  // under A), matched loosely: case, markup and punctuation aside. Its slug
  // works too. 0 when there is none.
  const loose = (s) => linkText(String(s).normalize('NFC').toLowerCase());
  function findHeadingLine(text, heading) {
    const hs = outline(text);
    const parts = String(heading == null ? '' : heading).replace(/^#+/, '').split('#').map((x) => x.trim()).filter(Boolean);
    if (!parts.length || !hs.length) return 0;
    const hit = (h, want) => {
      const w = loose(want);
      return loose(h.text) === w || loose(h.plain) === w || h.slug === want || h.slug === slug(want);
    };
    let from = 0, line = 0;
    for (const p of parts) {
      const k = hs.findIndex((h, j) => j >= from && hit(h, p));
      if (k < 0) { line = 0; break; }
      line = hs[k].line;
      from = k + 1;
    }
    if (line) return line;
    const last = hs.find((h) => hit(h, parts[parts.length - 1]));
    return last ? last.line : 0;
  }
  function findBlockLine(text, id) {
    const key = String(id == null ? '' : id).replace(/^#?\^/, '');
    const ids = scan(text).blockIds;
    return key && key in ids ? ids[key] : 0;
  }

  return {
    scan, inline, plain, listInfo, continueList, renumber, toggleTask, setHeading, setListKind, toggleQuote,
    wrap, clearInline, tableParse, tableFormat, tableCellAt, tableOps, outline, slug, stats, foldRanges, toc,
    nextFootnoteId, findHeadingLine, findBlockLine, calloutType, textWidth,
  };
});
