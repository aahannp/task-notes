/*
 * edit — writing a Markdown note: the Format and Insert commands, what
 * Enter, Tab and Backspace do in lists and tables, the slash menu and the
 * other suggestions ([[notes, @dates, :emoji, ```languages), links, and
 * paste / drop / copy.
 *
 * Everything here is for Markdown notes only. Keys are bound through
 * Pad.command (scoped to the tnMd context key) or with their own when-clause,
 * so a code doc keeps Monaco exactly as it is. Every change to the text is a
 * normal Monaco edit — one undo step each — and is made as small as it can
 * be, so the pad's highlights and comments stay on their words.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ emoji
  // A small set, the ones people reach for, with names and a few keywords.
  const EMOJI = (
    '😀 grinning happy|😃 smiley happy|😄 smile happy joy|😁 grin|😆 laughing lol|😅 sweat_smile phew|🤣 rofl laugh|😂 joy laugh tears|'
    + '🙂 slightly_smiling|🙃 upside_down|😉 wink|😊 blush happy|😇 innocent halo|🥰 smiling_hearts love|😍 heart_eyes love|🤩 star_struck wow|'
    + '😘 kissing_heart|😋 yum tasty|😛 tongue|😜 winking_tongue|🤪 zany crazy|🤑 money_mouth|🤗 hugs hug|🤭 hand_over_mouth oops|'
    + '🤫 shush quiet|🤔 thinking hmm|🤐 zipper_mouth|🤨 raised_eyebrow|😐 neutral meh|😑 expressionless|😶 no_mouth|😏 smirk|'
    + '😒 unamused|🙄 eye_roll|😬 grimacing|😌 relieved|😔 pensive sad|😪 sleepy|😴 sleeping zzz|😷 mask sick|🤒 thermometer sick ill|'
    + '🤢 nauseated|🤮 vomiting|🤧 sneezing|🥵 hot|🥶 cold freezing|🥴 woozy|😵 dizzy_face|🤯 exploding_head mind_blown|🤠 cowboy|'
    + '🥳 partying party celebrate|😎 sunglasses cool|🤓 nerd|🧐 monocle|😕 confused|😟 worried|🙁 frowning sad|😮 open_mouth surprised|'
    + '😯 hushed|😲 astonished|😳 flushed|🥺 pleading please|😦 frowning_open|😧 anguished|😨 fearful scared|😰 anxious|😥 disappointed_relieved|'
    + '😢 cry sad|😭 sob crying|😱 scream|😖 confounded|😣 persevere|😞 disappointed|😓 sweat|😩 weary|😫 tired|🥱 yawning bored|'
    + '😤 triumph huff|😡 rage angry|😠 angry mad|🤬 cursing|😈 smiling_imp devil|💀 skull dead|💩 poop|🤡 clown|👻 ghost|👽 alien|'
    + '🤖 robot bot|🙈 see_no_evil monkey|🙉 hear_no_evil|🙊 speak_no_evil|'
    + '👋 wave hello bye|🤚 raised_back_of_hand|✋ raised_hand stop|🖐️ hand|👌 ok_hand okay|🤏 pinch small|✌️ v peace victory|🤞 crossed_fingers luck|'
    + '🤟 love_you|🤘 metal rock|🤙 call_me|👈 point_left|👉 point_right|👆 point_up|👇 point_down|☝️ index_up|👍 thumbsup yes like +1|'
    + '👎 thumbsdown no dislike -1|✊ fist|👊 punch|👏 clap applause|🙌 raised_hands hooray|👐 open_hands|🤲 palms_up|🤝 handshake deal|'
    + '🙏 pray please thanks|✍️ writing_hand write|💪 muscle strong|👀 eyes look|👁️ eye|🧠 brain think|🫶 heart_hands love|'
    + '🧑 person|👶 baby|👨 man|👩 woman|🧓 older|🤷 shrug idk|🤦 facepalm|🙋 raising_hand|🙇 bow|🏃 runner run|🚶 walking walk|💃 dancer dance|'
    + '🧘 yoga calm meditate|🏊 swimmer swim|🚴 cyclist bike|🏋️ weight_lifting gym|'
    + '❤️ heart love red|🧡 orange_heart|💛 yellow_heart|💚 green_heart|💙 blue_heart|💜 purple_heart|🖤 black_heart|🤍 white_heart|🤎 brown_heart|'
    + '💔 broken_heart|💕 two_hearts|💖 sparkling_heart|💗 heartpulse|💞 revolving_hearts|❣️ heart_exclamation|'
    + '💯 100 hundred perfect|🔥 fire hot lit|✨ sparkles shiny new|⭐ star|🌟 star2 glowing|💫 dizzy|💥 boom|⚡ zap lightning|💦 sweat_drops|'
    + '💧 droplet water|💤 zzz sleep|✅ check done yes tick|✔️ heavy_check_mark tick|❌ x no cross wrong|❎ cross_mark|⚠️ warning careful|'
    + '⛔ no_entry|🛑 stop_sign stop|❓ question|❗ exclamation important|‼️ bangbang|💡 bulb idea|📝 memo note write|✏️ pencil edit|'
    + '📌 pushpin pin|📍 round_pushpin location|📎 paperclip attach|🔗 link chain|🔒 lock locked private|🔓 unlock|🔑 key|🔔 bell notification|'
    + '🔍 mag search find|📅 date calendar|🗓️ spiral_calendar schedule|⏰ alarm_clock|⏳ hourglass wait|⏱️ stopwatch timer|📚 books study|'
    + '📖 book read|🔖 bookmark|🏷️ label tag|📥 inbox|📤 outbox|📦 package box ship|📧 email mail|✉️ envelope letter|📱 phone mobile|'
    + '💻 computer laptop|⌨️ keyboard|🖥️ desktop|🖨️ printer|📷 camera photo|🎥 movie_camera video|📺 tv|🎧 headphones music|🎵 music note|'
    + '🎤 microphone sing|📈 chart_up growth|📉 chart_down|📊 bar_chart stats|📋 clipboard|📁 file_folder folder|🗂️ card_index|🗑️ wastebasket trash|'
    + '⚙️ gear settings|🔧 wrench fix|🔨 hammer build|🛠️ tools|✂️ scissors cut|🧲 magnet|🧪 test_tube experiment|🔬 microscope science|🔭 telescope|'
    + '🔋 battery|🔌 electric_plug|💰 moneybag money|💵 dollar cash|💳 credit_card pay|💎 gem diamond|🏆 trophy win|🏅 medal|🥇 first_place gold|'
    + '👑 crown king|🎁 gift present|🎉 tada party celebrate|🎊 confetti|🎈 balloon|🎂 birthday cake|🎨 art paint|🎮 video_game game|🎯 dart target goal|'
    + '🎲 game_die dice|🧩 puzzle|🚀 rocket launch ship|✈️ airplane flight travel|🚗 car|🚲 bike bicycle|🚆 train|🚢 ship boat|🏠 house home|'
    + '🏢 office work|🏫 school|🏥 hospital|🌍 earth world globe|🌐 globe_meridians web|🗺️ map|⛰️ mountain|🏖️ beach holiday|🏕️ camping|'
    + '☀️ sunny sun|⛅ partly_sunny|☁️ cloud|🌧️ rain|⛈️ storm|❄️ snowflake snow cold|🌈 rainbow|🌙 moon night|🌊 ocean wave|☂️ umbrella|'
    + '🌱 seedling grow plant|🌿 herb|🍃 leaves|🍀 four_leaf_clover luck|🌳 tree|🌲 evergreen|🌴 palm_tree|🌵 cactus|🌷 tulip|🌹 rose|'
    + '🌻 sunflower|🌼 blossom flower|🌸 cherry_blossom|💐 bouquet flowers|🍁 maple_leaf autumn|🍂 fallen_leaf|🍄 mushroom|'
    + '🐶 dog puppy|🐱 cat kitten|🐭 mouse|🐰 rabbit bunny|🦊 fox|🐻 bear|🐼 panda|🐨 koala|🐯 tiger|🦁 lion|🐮 cow|🐷 pig|🐸 frog|'
    + '🐵 monkey|🐔 chicken|🐧 penguin|🐦 bird|🦉 owl|🦆 duck|🦋 butterfly|🐝 bee|🐞 ladybug|🐌 snail slow|🐢 turtle|🐍 snake|🐙 octopus|'
    + '🐟 fish|🐳 whale|🐬 dolphin|🦄 unicorn|🐉 dragon|'
    + '🍎 apple|🍌 banana|🍇 grapes|🍓 strawberry|🍉 watermelon|🍑 peach|🍒 cherries|🍋 lemon|🥑 avocado|🥕 carrot|🥦 broccoli|🍞 bread|'
    + '🧀 cheese|🥚 egg|🍕 pizza|🍔 hamburger burger|🍟 fries|🌮 taco|🍣 sushi|🍜 ramen noodles|🍚 rice|🍛 curry|🥗 salad|🍿 popcorn|'
    + '🍪 cookie|🍰 cake|🍩 doughnut|🍫 chocolate|🍨 ice_cream|☕ coffee|🍵 tea|🍺 beer|🍷 wine|🍹 tropical_drink cocktail|🥛 milk|'
    + '⚽ soccer football|🏀 basketball|🎾 tennis|🚩 flag|🏁 checkered_flag finish|⬆️ arrow_up|⬇️ arrow_down|⬅️ arrow_left|➡️ arrow_right|'
    + '🔄 arrows_counterclockwise refresh|➕ plus add|➖ minus|♾️ infinity|♻️ recycle|🆕 new|🆗 ok|🆘 sos help|'
    + '🔴 red_circle|🟠 orange_circle|🟡 yellow_circle|🟢 green_circle|🔵 blue_circle|🟣 purple_circle|⚫ black_circle|⚪ white_circle'
  ).split('|').map((s) => { const p = s.split(' '); return [p[0], p[1], p.slice(2).join(' ')]; });

  // ------------------------------------------------------- HTML → Markdown
  // Pasted web pages, Google Docs, Mail, Slack: their HTML as Markdown. Also
  // window.EdHtmlToMd, for the views' "Import a file…". DOMParser runs no
  // scripts and loads no images, so the pasted page cannot do anything.
  const HtmlToMd = (function () {
    const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'details', 'dialog', 'dir',
      'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'header', 'hgroup', 'hr', 'html', 'li', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table',
      'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul', 'caption']);
    const BLOCK_SEL = [...BLOCK].join(',');
    const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link', 'iframe', 'object',
      'embed', 'svg', 'canvas', 'button', 'select', 'option', 'textarea', 'video', 'audio', 'map', 'area']);
    const MONO = /monospace|courier|consolas|menlo|monaco|sf mono|source code|roboto mono|fira code|jetbrains/i;
    const tag = (n) => (n && n.nodeType === 1 ? n.tagName.toLowerCase() : '');
    const isBlock = (n) => BLOCK.has(tag(n));
    const css = (el, prop) => ((el.style && el.style.getPropertyValue(prop)) || '').toLowerCase();

    // Only the links and pictures a note may hold (md-render's rule).
    const safeHref = (u) => (/^(https?:|mailto:)/i.test(u) ? u : '');
    const safeSrc = (u) => (/^https?:/i.test(u) || /^\/assets\/[\w-]+\/[\w.-]+$/.test(u) ? u : '');
    // A url as a link's destination: spaces escaped, and brackets only when
    // they do not pair up (a_(b) is fine as it is).
    const mdUrl = (u) => {
      const x = String(u).replace(/ /g, '%20').replace(/</g, '%3C').replace(/>/g, '%3E');
      return (x.match(/\(/g) || []).length === (x.match(/\)/g) || []).length ? x : x.replace(/\(/g, '%28').replace(/\)/g, '%29');
    };

    // The formatting an element adds to (or takes off) what it holds.
    function flagsOf(el, f) {
      const t = tag(el), g = Object.assign({}, f);
      if (t === 'b' || t === 'strong') g.b = true;
      if (t === 'i' || t === 'em' || t === 'cite' || t === 'var' || t === 'dfn') g.i = true;
      if (t === 'u' || t === 'ins') g.u = true;
      if (t === 's' || t === 'del' || t === 'strike') g.s = true;
      if (t === 'code' || t === 'kbd' || t === 'samp' || t === 'tt') g.code = true;
      if (t === 'sup') g.sup = true;
      if (t === 'sub') g.sub = true;
      if (t === 'mark') g.mark = true;
      const w = css(el, 'font-weight');
      if (/^(bold|bolder|[6-9]00)$/.test(w)) g.b = true; else if (/^(normal|lighter|[1-5]00)$/.test(w)) g.b = false;
      const st = css(el, 'font-style');
      if (/italic|oblique/.test(st)) g.i = true; else if (st === 'normal') g.i = false;
      const dec = css(el, 'text-decoration') + ' ' + css(el, 'text-decoration-line');
      if (/line-through/.test(dec)) g.s = true;
      if (/underline/.test(dec) && !g.link && t !== 'a') g.u = true;
      const va = css(el, 'vertical-align');
      if (va === 'super') g.sup = true; else if (va === 'sub') g.sub = true;
      if (MONO.test(css(el, 'font-family'))) g.code = true;
      if (t === 'a') {
        const href = safeHref((el.getAttribute('href') || '').trim());
        g.link = href ? mdUrl(href) : null;
        g.u = false;
      }
      if (g.nob) g.b = false;           // a heading is bold already
      return g;
    }

    // Inline content as segments: { text, f } | { br } | { raw, f }.
    function segmentsOf(nodes, f, out, st) {
      for (const n of nodes) {
        if (n.nodeType === 3) {
          const v = n.nodeValue.replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/[\r\n\t ]+/g, ' ');
          if (v) out.push({ text: v, f });
          continue;
        }
        if (n.nodeType !== 1) continue;
        const t = tag(n);
        if (SKIP.has(t)) continue;
        if (t === 'br') { if (!/apple-interchange-newline/i.test(n.className || '')) out.push({ br: true }); continue; }
        if (t === 'img') {
          const src = safeSrc((n.getAttribute('src') || '').trim());
          if (!src) continue;
          const alt = (n.getAttribute('alt') || '').replace(/[[\]\n|]/g, ' ').trim();
          const w = parseInt(n.getAttribute('width'), 10);
          out.push({ raw: '![' + alt + (w > 0 && w < 4000 ? '|' + w : '') + '](' + mdUrl(src) + ')', f });
          st.rich = true;
          continue;
        }
        if (t === 'input') {
          if ((n.getAttribute('type') || '').toLowerCase() === 'checkbox') out.push({ raw: n.hasAttribute('checked') ? '[x] ' : '[ ] ', f: {} });
          continue;
        }
        // Copied from a note's reading view: its [[links]] and math go back
        // to what they were written as.
        if (t === 'a' && n.classList.contains('md-wikilink') && n.getAttribute('data-target') != null) {
          const target = n.getAttribute('data-target').replace(/[[\]|\n]/g, ' ').trim(), head = n.getAttribute('data-heading');
          const words = n.textContent.replace(/\s+/g, ' ').trim();
          const plainTarget = target + (head ? '#' + head : '');
          out.push({ raw: '[[' + plainTarget + (words && words !== target && words !== plainTarget ? '|' + words.replace(/[[\]|]/g, ' ') : '') + ']]', f: {} });
          st.rich = true;
          continue;
        }
        // Its footnote refs, as [^1]; their ↩︎ back links are not words.
        if (t === 'sup' && n.classList.contains('md-fn')) {
          const a = n.querySelector('a[href*="fn-"]'), id = a && /fn-([^#\s\]]+)$/.exec(a.getAttribute('href') || '');
          if (id) { out.push({ raw: '[^' + id[1] + ']', f: {} }); st.rich = true; continue; }
        }
        if (t === 'a' && n.classList.contains('md-fn-back')) continue;
        if (n.classList && (n.classList.contains('katex') || (t === 'code' && n.classList.contains('md-math')))) {
          const ann = n.querySelector('annotation[encoding="application/x-tex"]');
          const tex = (ann ? ann.textContent : t === 'code' ? n.textContent : '').trim();
          if (tex) { out.push({ raw: '$' + tex + '$', f: {} }); st.rich = true; }
          continue;
        }
        if (isBlock(n)) { out.push({ br: true }); segmentsOf(n.childNodes, flagsOf(n, f), out, st); out.push({ br: true }); continue; }
        segmentsOf(n.childNodes, flagsOf(n, f), out, st);
      }
      return out;
    }

    // Text that Markdown would read as something it is not gets a backslash
    // before the character that starts it — md-core says what it would see.
    const LITERAL = new Set(['em', 'strong', 'strongem', 'strike', 'mark', 'code', 'link', 'wikilink', 'embed', 'image',
      'math', 'comment', 'html', 'footref', 'footinline', 'autolink', 'u', 'sup', 'sub', 'kbd']);
    // Every round escapes the outermost ones, last first, and looks again
    // (escaping one can make another): each adds a backslash, so it ends.
    // $$ is math to the reading view though md-core sees none: every $ of
    // a run of them gets its backslash first.
    function escapeText(s) {
      if (!/[*_`[\]<>=~$%!^\\]/.test(s) || !window.MdCore) return s;
      s = s.replace(/\${2,}/g, (r) => r.replace(/\$/g, '\\$'));
      for (let round = 0, max = s.length + 1; round < max; round++) {
        const hits = MdCore.inline(s).filter((x) => LITERAL.has(x.type) && !(x.type === 'autolink' && x.open[0] === x.open[1]));
        if (!hits.length) break;
        const tops = [];
        let reach = -1;
        for (const h of hits) if (h.from >= reach) { tops.push(h); reach = h.to; }
        for (const h of tops.reverse()) {
          const at = h.open[1] > h.open[0] ? h.open[0] : h.from;
          s = s.slice(0, at) + '\\' + s.slice(at);
        }
      }
      return s;
    }
    const codeSpan = (s) => {
      const runs = s.match(/`+/g) || [];
      const fence = '`'.repeat(Math.max(0, ...runs.map((r) => r.length)) + 1);
      const pad = /^`|`$/.test(s) ? ' ' : '';
      return fence + pad + s + pad + fence;
    };

    // Segments to Markdown: markers opened and closed in nesting order,
    // spaces kept outside them ("**a** b", never "**a **b").
    const ORDER = ['link', 'b', 'i', 's', 'u', 'mark', 'sup', 'sub'];
    const OPEN = { b: '**', i: '*', s: '~~', u: '<u>', mark: '==', sup: '<sup>', sub: '<sub>' };
    const CLOSE = { b: '**', i: '*', s: '~~', u: '</u>', mark: '==', sup: '</sup>', sub: '</sub>' };
    const KEYS = ['b', 'i', 's', 'u', 'code', 'sup', 'sub', 'mark', 'link'];
    const sameFlags = (a, b) => KEYS.every((k) => ((a && a[k]) || null) === ((b && b[k]) || null));
    function serialize(segs, st) {
      const merged = [];
      for (const s of segs) {
        const last = merged[merged.length - 1];
        if (last && s.text != null && last.text != null && sameFlags(last.f, s.f)) last.text = (last.text + s.text).replace(/ {2,}/g, ' ');
        else merged.push(Object.assign({}, s));
      }
      let out = '', pend = '';
      const stack = [];
      const closeTo = (keep, link) => {
        let j = 0;
        while (j < stack.length && keep.includes(stack[j].k) && (stack[j].k !== 'link' || stack[j].v === link)) j++;
        while (stack.length > j) { const top = stack.pop(); out += top.k === 'link' ? '](' + top.v + ')' : CLOSE[top.k]; }
      };
      for (const s of merged) {
        if (s.br) { closeTo([]); pend = ''; out += '\n'; continue; }
        let core, lead = '', trail = '';
        if (s.raw != null) core = s.raw;
        else {
          const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s.text);
          lead = m[1]; core = m[2]; trail = m[3];
          if (!core) { pend += lead; continue; }
          if (s.f && s.f.code) { core = codeSpan(core); st.rich = true; } else {
            core = escapeText(core);
            // A link's words may not hold a bare [ or ]: "[1]" would end
            // the words early, or make a [[link]] of them.
            if (s.f && s.f.link) core = core.replace(/\\[\s\S]|[[\]]/g, (x) => (x.length === 2 ? x : '\\' + x));
          }
        }
        const f = s.f || {};
        const keep = ORDER.filter((k) => (k === 'link' ? !!f.link : !!f[k]));
        closeTo(keep, f.link);
        if (pend || lead) out += out && !out.endsWith('\n') && !out.endsWith(' ') ? ' ' : '';
        pend = '';
        for (const k of keep) {
          if (stack.some((x) => x.k === k)) continue;
          stack.push({ k, v: k === 'link' ? f.link : null });
          out += k === 'link' ? '[' : OPEN[k];
          st.rich = true;
        }
        out += core;
        pend = trail;
      }
      closeTo([]);
      return out.split('\n').map((l) => l.trim()).join('\n').replace(/\n{2,}/g, '\n').trim();
    }

    // A paragraph: each line safe at the start of a block, hard breaks kept.
    // "1. " keeps its number as it is: the backslash goes before the dot
    // (one before a digit would show). A table cell needs none of this.
    function paraText(segs, st, cell) {
      const text = serialize(segs, st);
      if (!text || cell) return text ? text.split('\n').join('  \n') : '';
      return text.split('\n').map((l) => (/^\d{1,9}[.)](\s|$)/.test(l) ? l.replace(/^(\d{1,9})([.)])/, '$1\\$2')
        : l.replace(/^(#{1,6}\s|[-+*]\s|>|\||(?:-{3,}|\*{3,}|_{3,})\s*$|`{3}|~{3}|\[\^)/, (m) => '\\' + m))).join('  \n');
    }
    const inlineText = (el, f, st) => serialize(segmentsOf(el.childNodes, f, [], st), st).replace(/\n/g, ' ');

    // The blocks inside a container, as Markdown strings.
    function blocksOf(parent, f, st) {
      const res = [];
      let run = [];
      const flush = () => {
        if (!run.length) return;
        const t = paraText(segmentsOf(run, f, [], st), st, f && f.cell);
        run = [];
        if (t) res.push(t);
      };
      const kids = [...parent.childNodes];
      for (let k = 0; k < kids.length; k++) {
        const n = kids[k];
        if (n.nodeType === 3) { run.push(n); continue; }
        if (n.nodeType !== 1) continue;
        const t = tag(n);
        if (SKIP.has(t)) continue;
        if (!isBlock(n)) {
          if (n.querySelector && n.querySelector(BLOCK_SEL)) { flush(); res.push(...blocksOf(n, flagsOf(n, f), st)); } else run.push(n);
          continue;
        }
        flush();
        if (t === 'ul' || t === 'ol' || t === 'menu' || t === 'dir') {
          // Lists side by side are one list: Google Docs splits them, and
          // says how deep each item is with aria-level.
          const group = [n];
          while (k + 1 < kids.length) {
            const nx = kids[k + 1];
            if (nx.nodeType === 3 && !nx.nodeValue.trim()) { k++; continue; }
            if (/^(ul|ol)$/.test(tag(nx))) { group.push(nx); k++; continue; }
            break;
          }
          const items = [];
          group.forEach((l) => flatten(l, 0, items));
          const md = listItems(items, f, st);
          if (md) res.push(md);
          continue;
        }
        res.push(...blockOf(n, f, st));
      }
      flush();
      return res.filter((b) => b !== '');
    }

    function blockOf(el, f, st) {
      const t = tag(el), g = flagsOf(el, f);
      if (/^h[1-6]$/.test(t)) {
        const text = inlineText(el, Object.assign({}, g, { b: false, nob: true }), st).trim();
        if (!text) return [];
        st.rich = true;
        return ['#'.repeat(+t[1]) + ' ' + text];
      }
      if (t === 'hr') { st.rich = true; return ['---']; }
      if (t === 'pre') return [codeBlock(el, st)];
      if (t === 'blockquote') {
        const inner = blocksOf(el, g, st).join('\n\n');
        if (!inner.trim()) return [];
        st.rich = true;
        return [inner.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n')];
      }
      if (t === 'table') return tableOf(el, g, st);
      // A note's own reading view: callouts and math blocks as written.
      if ((t === 'div' || t === 'details') && el.classList.contains('md-callout')) {
        const kind = (el.getAttribute('data-callout') || 'note').toLowerCase().replace(/[^\w-]/g, '') || 'note';
        const head = el.querySelector(':scope > .md-callout-title'), body = el.querySelector(':scope > .md-callout-body');
        const title = head ? inlineText(head, g, st).trim() : '';
        const fold = t === 'details' ? (el.hasAttribute('open') ? '+' : '-') : '';
        const inner = body ? blocksOf(body, g, st).join('\n\n') : '';
        st.rich = true;
        return ['> [!' + kind + ']' + fold + (title && title.toLowerCase() !== kind ? ' ' + title : '')
          + (inner ? '\n' + inner.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n') : '')];
      }
      // …and its footnotes, as [^1]: definitions (more paragraphs indented).
      if (t === 'section' && el.classList.contains('md-footnotes')) {
        const defs = [];
        for (const li of el.querySelectorAll(':scope > ol > li')) {
          const id = /fn-([^#\s\]]+)$/.exec(li.id || '');
          const body = blocksOf(li, g, st);
          if (!id) { defs.push(...body); continue; }
          defs.push('[^' + id[1] + ']: ' + body.map((b, k) => b.split('\n').map((l, j) => (!k && !j) || !l ? l : '    ' + l).join('\n')).join('\n\n'));
        }
        st.rich = true;
        return defs.length ? [defs.join('\n')] : [];
      }
      if (t === 'div' && el.classList.contains('md-math-block')) {
        const ann = el.querySelector('annotation[encoding="application/x-tex"]'), code = el.querySelector('code.md-math');
        const tex = ann ? ann.textContent : code ? code.textContent : '';
        if (tex.trim()) { st.rich = true; return ['$$\n' + tex.trim() + '\n$$']; }
      }
      if (t === 'li') return [listItems([{ li: el, ordered: false, depth: 0 }], g, st)];
      if (t === 'dt') { const x = inlineText(el, Object.assign({}, g, { b: true }), st).trim(); return x ? [x] : []; }
      return blocksOf(el, g, st);
    }

    function codeBlock(el, st) {
      const langOf = (n) => {
        if (!n || n.nodeType !== 1) return '';
        const c = (n.getAttribute('class') || '') + ' ' + ((n.parentElement && n.parentElement.getAttribute('class')) || '');
        const m = /(?:^|\s)(?:language|lang|highlight-source|brush:?)-?([\w+#.-]+)/i.exec(c);
        return (n.getAttribute('data-lang') || n.getAttribute('data-language') || (m ? m[1] : '')).toLowerCase().replace(/[^\w+#.-]/g, '');
      };
      const lang = langOf(el.querySelector('code')) || langOf(el);
      let text = '';
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 3) text += c.nodeValue;
          else if (tag(c) === 'br') text += '\n';
          else if (c.nodeType === 1 && !SKIP.has(tag(c))) {
            const blk = /^(div|p|li|tr)$/.test(tag(c));
            if (blk && text && !text.endsWith('\n')) text += '\n';
            walk(c);
            if (blk && !text.endsWith('\n')) text += '\n';
          }
        }
      };
      walk(el);
      text = text.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n').replace(/\n$/, '');
      const runs = text.match(/^\s*`{3,}/gm) || [];
      const fence = '`'.repeat(Math.max(3, ...runs.map((r) => r.trim().length + 1)));
      st.rich = true;
      return fence + lang + '\n' + text + '\n' + fence;
    }

    // A list's items in order, each with its depth: by nesting, or by
    // Google Docs' aria-level when it is there. Anything else in the list
    // (words, a <div>, a wrapper round items) is kept: items in a wrapper
    // are items, the rest goes with the item before it ({ extra }).
    function flatten(list, depth, out, ordered) {
      if (ordered == null) ordered = tag(list) === 'ol';
      const start = parseInt(list.getAttribute('start'), 10);
      let first = true;
      for (const c of list.childNodes) {
        const t = tag(c);
        if (t === 'li') {
          const aria = parseInt(c.getAttribute('aria-level'), 10);
          out.push({ li: c, ordered, depth: aria > 0 ? aria - 1 : depth, start: first && start > 0 ? start : null });
          first = false;
        } else if (/^(ul|ol)$/.test(t)) flatten(c, depth + 1, out);
        else if (c.nodeType === 1 && !SKIP.has(t) && c.querySelector('li')) flatten(c, depth, out, ordered);
        else if ((c.nodeType === 3 && c.nodeValue.trim()) || (c.nodeType === 1 && !SKIP.has(t))) out.push({ extra: c, depth });
      }
      return out;
    }
    // A stray node in a list, as blocks.
    function extraBlocks(n, f, st) {
      if (n.nodeType === 1 && isBlock(n)) return blockOf(n, f, st);
      if (n.nodeType === 1 && n.querySelector(BLOCK_SEL)) return blocksOf(n, flagsOf(n, f), st);
      const t = paraText(segmentsOf([n], f, [], st), st);
      return t ? [t] : [];
    }
    function listItems(items, f, st) {
      const lines = [], counters = [], widths = [], kinds = [], lead = [];
      let lastCont = null;
      for (const it of items) {
        if (it.extra) {
          // Before the first item: a paragraph of its own; after one: a
          // paragraph inside that item.
          const blocks = extraBlocks(it.extra, f, st);
          if (lastCont == null) { lead.push(...blocks); continue; }
          for (const b of blocks) { lines.push(''); for (const x of b.split('\n')) lines.push(x ? lastCont + x : ''); }
          continue;
        }
        const li = it.li, d = it.depth;
        // Bullets then numbers (or back) at the top: two lists, a blank line apart.
        if (d === 0 && kinds[0] != null && kinds[0] !== it.ordered) lines.push('');
        counters.length = Math.min(counters.length, d + 1);
        kinds.length = Math.min(kinds.length, d + 1);
        if (counters[d] == null || it.start || kinds[d] !== it.ordered) counters[d] = (it.start || 1) - 1;
        kinds[d] = it.ordered;
        counters[d]++;
        let indent = '';
        for (let k = 0; k < d; k++) indent += ' '.repeat(widths[k] || 2);
        const marker = it.ordered ? counters[d] + '. ' : '- ';
        widths[d] = marker.length;
        widths.length = d + 1;
        const cont = indent + ' '.repeat(marker.length);
        // A checkbox: an <input> first, or Google Docs' role="checkbox".
        let box = '';
        const checked = li.getAttribute('aria-checked');
        if (li.getAttribute('role') === 'checkbox' || checked === 'true' || checked === 'false') box = checked === 'true' ? '[x] ' : '[ ] ';
        const input = li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"], :scope > label > input[type="checkbox"], :scope > span > input[type="checkbox"]');
        if (input) { box = input.hasAttribute('checked') ? '[x] ' : '[ ] '; input.remove(); }
        const blocks = blocksOf(li, flagsOf(li, f), st);
        const body = [];
        blocks.forEach((b, k) => {
          if (k > 0 && !/^\s*([-+*]|\d+[.)]) /.test(b)) body.push('');
          body.push(b);
        });
        const text = body.join('\n').split('\n');
        lines.push(indent + marker + box + (text[0] || '').trimStart());
        for (const x of text.slice(1)) lines.push(x ? cont + x : '');
        lastCont = cont;
        st.rich = true;
      }
      const list = lines.join('\n');
      return lead.length ? lead.join('\n\n') + (list ? '\n\n' + list : '') : list;
    }

    function tableOf(el, f, st) {
      // A table of tables lays a page out: its text only.
      if (el.querySelector('table')) return blocksOf(el, f, st);
      const rows = [], align = [];
      // Its caption: a line of its own above it.
      const capEl = el.querySelector(':scope > caption');
      const cap = capEl ? paraText(segmentsOf(capEl.childNodes, flagsOf(capEl, f), [], st), st).replace(/ {2}\n/g, ' ') : '';
      const trs = [...el.querySelectorAll('tr')].filter((tr) => tr.closest('table') === el);
      // A cell spanning rows leaves an empty cell in each row below it, so
      // the cells after it stay under their own headings.
      const carry = [];
      trs.forEach((tr, ri) => {
        const row = [];
        const fill = () => { while (carry[row.length] > 0) { carry[row.length]--; row.push(''); } };
        for (const c of tr.children) {
          if (!/^t[dh]$/.test(tag(c))) continue;
          fill();
          const col = row.length;
          row.push(blocksOf(c, Object.assign(flagsOf(c, f), { cell: true }), st).join(' ').replace(/\s*\n\s*/g, ' ').trim());
          if (ri === 0) {
            const a = (css(c, 'text-align') || c.getAttribute('align') || '').toLowerCase();
            align.push(a === 'center' ? 'center' : a === 'right' ? 'right' : '');
          }
          const span = Math.min(20, parseInt(c.getAttribute('colspan'), 10) || 1);
          for (let k = 1; k < span; k++) { row.push(''); if (ri === 0) align.push(''); }
          const down = Math.min(100, parseInt(c.getAttribute('rowspan'), 10) || 1);
          if (down > 1) for (let k = 0; k < span; k++) carry[col + k] = down - 1;
        }
        for (let k = row.length; k < carry.length; k++) if (carry[k] > 0) { while (row.length < k) row.push(''); carry[k]--; row.push(''); }
        if (row.length) rows.push(row);
      });
      if (!rows.length || rows.every((r) => r.every((c) => !c))) return cap ? [cap] : [];
      if (!window.MdCore) return (cap ? [cap] : []).concat(rows.map((r) => r.join(' ')));
      st.rich = true;
      return (cap ? [cap] : []).concat([MdCore.tableFormat(rows, align).join('\n')]);
    }

    // opts.cell: for a table cell — the blocks run together, as tableOf
    // makes a cell's words.
    function convert(html, opts) {
      const st = { rich: false }, cell = !!(opts && opts.cell);
      let doc;
      try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) { return { md: '', rich: false }; }
      if (!doc.body) return { md: '', rich: false };
      const blocks = blocksOf(doc.body, cell ? { cell: true } : {}, st);
      const md = cell ? blocks.join(' ').replace(/\s*\n\s*/g, ' ').trim() : blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
      return { md, rich: st.rich };
    }
    convert.url = mdUrl;
    return convert;
  })();
  window.EdHtmlToMd = (html) => HtmlToMd(html).md;

  if (!window.Pad) return;
  Pad.ready((Pad) => {
    if (!window.MdCore) { console.error('[edit] md-core is missing'); return; }
    const monaco = Pad.monaco, ed = Pad.editor, Core = window.MdCore;
    const K = monaco.KeyMod, C = monaco.KeyCode;
    const M = () => ed.getModel();
    const isMd = () => Pad.isMarkdown();
    const posAt = (o) => M().getPositionAt(o);
    const offAt = (p) => M().getOffsetAt(p);
    const rangeOf = (a, b) => { const s = posAt(a), e = posAt(b); return new monaco.Range(s.lineNumber, s.column, e.lineNumber, e.column); };
    const selOf = (a, b) => { const s = posAt(a), e = posAt(b); return new monaco.Selection(s.lineNumber, s.column, e.lineNumber, e.column); };
    const toast = (t) => Pad.toast(t);
    const dom = ed.getDomNode();
    const RUN = 'ed.run', AFTER = 'ed.after';

    // --------------------------------------------------------------- edits
    // The few small replacements that turn one text into another: the
    // common start and end are left alone and the middle is diffed by
    // character (Myers), so markers put round highlighted words leave the
    // highlight on them. A middle too big for that goes by line (lineEdits):
    // Monaco keeps the marks inside one big replacement at the same
    // offsets, so they would slide onto other words. opts.byLine: by line
    // at once (lines that moved); opts.base: where `a` starts in the note,
    // so lines holding the pad's marks are the ones kept in place.
    function diffEdits(a, b, opts) {
      const n = Math.min(a.length, b.length);
      let p = 0;
      while (p < n && a.charCodeAt(p) === b.charCodeAt(p)) p++;
      let q = 0;
      while (q < n - p && a.charCodeAt(a.length - 1 - q) === b.charCodeAt(b.length - 1 - q)) q++;
      const x = a.slice(p, a.length - q), y = b.slice(p, b.length - q);
      if (!x && !y) return [];
      if (!x || !y) return [{ from: p, to: p + x.length, insert: y }];
      if (!(opts && opts.byLine)) {
        const fine = x.length + y.length <= 6000 ? myers(x, y, 240) : null;
        if (fine) return fine.map((e) => ({ from: e.from + p, to: e.to + p, insert: e.insert }));
        // Within one line, one replacement is fine.
        if (!x.includes('\n') && !y.includes('\n')) return [{ from: p, to: p + x.length, insert: y }];
      }
      return lineEdits(a, b, p, q, opts && opts.base);
    }
    // One line (or a few) by character, at offset `at`: one replacement
    // when that is too much.
    function charEdits(x, y, at) {
      const n = Math.min(x.length, y.length);
      let p = 0;
      while (p < n && x.charCodeAt(p) === y.charCodeAt(p)) p++;
      let q = 0;
      while (q < n - p && x.charCodeAt(x.length - 1 - q) === y.charCodeAt(y.length - 1 - q)) q++;
      const xm = x.slice(p, x.length - q), ym = y.slice(p, y.length - q);
      if (!xm && !ym) return [];
      const fine = xm && ym && xm.length + ym.length <= 6000 ? myers(xm, ym, 240) : null;
      return (fine || [{ from: 0, to: xm.length, insert: ym }]).map((e) => ({ from: e.from + p + at, to: e.to + p + at, insert: e.insert }));
    }
    // The changed lines: lines that match (the same words, whatever their
    // list marker, number or spacing) are diffed by character; lines with no
    // match are deleted and the new ones inserted, so marks on deleted words
    // go with them instead of landing on others. Between two matches, as
    // many lines on each side are paired up in order (a reformatted table).
    const lineKey = (t) => t.replace(/^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?(?:\[.\][ \t]+)?(?:#{1,6}[ \t]+)?/, '')
      .replace(/-{2,}/g, '-').replace(/\s+/g, ' ').trim();
    const segLines = (t) => t.match(/[^\n]*\n|[^\n]+$/g) || [];
    function lineEdits(a, b, p, q, base) {
      // Whole lines round the middle: back to a line's start, on to the
      // next line break inside the common end (the end starts a line in
      // both texts, or the lines would not pair up).
      const start = a.lastIndexOf('\n', p - 1) + 1, sa = a.length - q;
      let ea = sa;
      if (a[sa - 1] !== '\n' || b[b.length - q - 1] !== '\n') { const k = a.indexOf('\n', sa); ea = k < 0 ? a.length : k + 1; }
      const eb = b.length - (a.length - ea);
      const A = segLines(a.slice(start, ea)), B = segLines(b.slice(start, eb));
      // A line holding a highlight or comment weighs more: it is the one
      // kept. Then the lines the caret is on (moved up, the line passed over
      // goes round them, as Monaco's own move does).
      const w = A.map(() => 1);
      if (base != null) {
        let o = start + base;
        const marks = markRanges(), s0 = ed.getSelection(), ca = offAt(s0.getStartPosition()), cb = offAt(s0.getEndPosition());
        A.forEach((s, i) => {
          const e = o + s.length;
          w[i] += 1000 * marks.filter((m) => m[0] < e && m[1] > o).length + (ca < e && cb >= o ? 1 : 0);
          o = e;
        });
      }
      const ops = alignLines(A.map(lineKey), B.map(lineKey), w) || [];
      const out = [];
      let o = start, i = 0, j = 0, dels = [], ins = [];
      const flush = () => {
        if (dels.length === ins.length) {
          dels.forEach((d, k) => out.push(...charEdits(A[d.i], B[ins[k]], d.o)));
        } else {
          const from = dels.length ? dels[0].o : o, to = dels.length ? dels[dels.length - 1].o + A[dels[dels.length - 1].i].length : o;
          if (to > from) out.push({ from, to, insert: '' });
          if (ins.length) out.push({ from: to, to, insert: ins.map((k) => B[k]).join('') });
        }
        dels = []; ins = [];
      };
      for (const op of ops) {
        if (op === 0) { flush(); out.push(...charEdits(A[i], B[j], o)); o += A[i].length; i++; j++; }
        else if (op < 0) { dels.push({ i, o }); o += A[i].length; i++; }
        else ins.push(j++);
      }
      while (i < A.length) { dels.push({ i, o }); o += A[i].length; i++; }
      while (j < B.length) ins.push(j++);
      flush();
      return out;
    }
    // Which lines match: the most weight kept in order (a table of sums,
    // for a few hundred lines), else Myers on the lines; null when neither
    // finds it. Ops: 0 same, -1 only in a, 1 only in b.
    function alignLines(ka, kb, w) {
      const n = ka.length, m = kb.length;
      if (n * m > 250000) return myersOps(n, m, (x, y) => ka[x] === kb[y], 600);
      const W = new Int32Array((n + 1) * (m + 1)), at = (x, y) => x * (m + 1) + y;
      for (let x = 1; x <= n; x++) {
        for (let y = 1; y <= m; y++) {
          let v = Math.max(W[at(x - 1, y)], W[at(x, y - 1)]);
          if (ka[x - 1] === kb[y - 1]) v = Math.max(v, W[at(x - 1, y - 1)] + w[x - 1]);
          W[at(x, y)] = v;
        }
      }
      const ops = [];
      let x = n, y = m;
      while (x > 0 || y > 0) {
        if (x > 0 && y > 0 && ka[x - 1] === kb[y - 1] && W[at(x, y)] === W[at(x - 1, y - 1)] + w[x - 1]) { ops.push(0); x--; y--; }
        else if (x > 0 && W[at(x, y)] === W[at(x - 1, y)]) { ops.push(-1); x--; }
        else { ops.push(1); y--; }
      }
      return ops.reverse();
    }
    function myersOps(N, Mn, eq, maxD) {
      const max = Math.min(N + Mn, maxD), off = max + 1;
      const v = new Int32Array(2 * max + 3);
      const trace = [];
      for (let d = 0; d <= max; d++) {
        trace.push(v.slice());
        for (let k = -d; k <= d; k += 2) {
          let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
          let y = x - k;
          while (x < N && y < Mn && eq(x, y)) { x++; y++; }
          v[off + k] = x;
          if (x >= N && y >= Mn) {
            const ops = [];
            let X = N, Y = Mn;
            for (let dd = d; dd >= 0; dd--) {
              const t = trace[dd], kk = X - Y;
              const pk = kk === -dd || (kk !== dd && t[off + kk - 1] < t[off + kk + 1]) ? kk + 1 : kk - 1;
              const px = t[off + pk], py = px - pk;
              while (X > px && Y > py) { ops.push(0); X--; Y--; }
              if (dd > 0) ops.push(X === px ? 1 : -1);
              X = px; Y = py;
            }
            return ops.reverse();
          }
        }
      }
      return null;
    }
    // The pad's highlights, strikes and comments: [start, end) in the note.
    function markRanges() {
      try {
        const m = Pad.marks();
        return [].concat(m.highlights || [], m.comments || []).map((x) => [x.start, x.end]);
      } catch (e) { return []; }
    }
    function myers(a, b, maxD) {
      const N = a.length, Mn = b.length, max = Math.min(N + Mn, maxD), off = max + 1;
      const v = new Int32Array(2 * max + 3);
      const trace = [];
      for (let d = 0; d <= max; d++) {
        trace.push(v.slice());
        for (let k = -d; k <= d; k += 2) {
          let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
          let y = x - k;
          while (x < N && y < Mn && a.charCodeAt(x) === b.charCodeAt(y)) { x++; y++; }
          v[off + k] = x;
          if (x >= N && y >= Mn) return script(trace, a, b, off, d);
        }
      }
      return null;
    }
    function script(trace, a, b, off, D) {
      const ops = [];
      let x = a.length, y = b.length;
      for (let d = D; d >= 0; d--) {
        const v = trace[d], k = x - y;
        const pk = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? k + 1 : k - 1;
        const px = v[off + pk], py = px - pk;
        while (x > px && y > py) { ops.push(0); x--; y--; }
        if (d > 0) ops.push(x === px ? b[py] : -1);
        x = px; y = py;
      }
      ops.reverse();
      const out = [];
      let ai = 0, cur = null;
      for (const op of ops) {
        if (op === 0) { if (cur) { out.push(cur); cur = null; } ai++; continue; }
        if (!cur) cur = { from: ai, to: ai, insert: '' };
        if (op === -1) { cur.to++; ai++; } else cur.insert += op;
      }
      if (cur) out.push(cur);
      return out;
    }
    // Where an old offset lands after edits. side > 0: text inserted exactly
    // there goes before it (the caret ends up after what was put in).
    function mapOffset(o, edits, side) {
      let d = 0;
      for (const e of edits) {
        if (o < e.from) break;
        if (o === e.from && (e.to > e.from || side <= 0)) break;
        if (o >= e.to) { d += e.insert.length - (e.to - e.from); continue; }
        return e.from + d + Math.min(o - e.from, e.insert.length);
      }
      return o + d;
    }
    // Apply edits ({from, to, insert} in today's offsets) as one undo step,
    // then select [anchor, active] — offsets in the new text (or a list of
    // those, one per cursor).
    function commit(edits, sel, source) {
      const list = coalesce(edits.filter((e) => e.to > e.from || e.insert).map((e) => Object.assign({}, e)).sort((x, y) => x.from - y.from));
      const sels = !sel ? null : Array.isArray(sel[0]) ? sel : [sel];
      const pick = sels ? () => sels.map((x) => selOf(x[0], x[1])) : undefined;
      if (!list.length) { if (sels) ed.setSelections(pick()); return false; }
      // Monaco joins edits that touch into one replacement — and makes one
      // of a thousand edits or more — and marks inside a replacement keep
      // their offsets, onto other words. So an edit touching the one before
      // it waits for a later pass, and a pass takes at most 900.
      const passes = [];
      for (const e of list) {
        let k = passes.findIndex((P) => P.length < 900 && P[P.length - 1].to < e.from);
        if (k < 0) { k = passes.length; passes.push([]); }
        e.pass = k;
        passes[k].push(e);
      }
      ed.pushUndoStop();
      passes.forEach((P, k) => {
        // Offsets moved by the passes already made, before each edit.
        let d = 0;
        const ops = [];
        for (const f of list) {
          if (f.pass === k) ops.push({ range: rangeOf(f.from + d, f.to + d), text: f.insert, forceMoveMarkers: false });
          else if (f.pass < k) d += f.insert.length - (f.to - f.from);
        }
        ed.executeEdits(source || 'edit', ops, k === passes.length - 1 ? pick : undefined);
      });
      ed.pushUndoStop();
      return true;
    }
    // Very many edits (a long list renumbered): Monaco makes one
    // replacement of a thousand or more — on undo too, which takes the whole
    // step at once — so edits with no mark between them are joined into one
    // (the marks are all that must not slide).
    function coalesce(list) {
      if (list.length < 900) return list;
      const text = M().getValue(), marks = markRanges(), out = [];
      for (const e of list) {
        const cur = out[out.length - 1];
        if (cur && e.from >= cur.to && !marks.some((m) => m[0] < e.to && m[1] > cur.from)) {
          cur.insert += text.slice(cur.to, e.from) + e.insert;
          cur.to = e.to;
        } else out.push(e);
      }
      return out;
    }
    // Turn the whole text into `next` and select `sel` (offsets in next).
    // renumber: lines (1-based, in next) whose list gets its 1. 2. 3. fixed;
    // a [line, n] pair first gives the item on that line the number n (so a
    // list goes on from the number it started at).
    // byLine: lines moved about (a sort, a line moved up): diffed by line.
    function rewrite(prev, next, sel, renumber, byLine) {
      const t2 = renumbered(next, renumber);
      if (t2 !== next) {
        const moved = diffEdits(next, t2), mv = (x) => [mapOffset(x[0], moved, 1), mapOffset(x[1], moved, 1)];
        if (sel) sel = Array.isArray(sel[0]) ? sel.map(mv) : mv(sel);
        next = t2;
      }
      return commit(diffEdits(prev, next, { base: 0, byLine: !!byLine }), sel);
    }
    function renumbered(next, renumber) {
      if (!renumber || !renumber.length) return next;
      const lines = next.split('\n');
      let touched = false;
      for (const r of renumber) {
        const ln = Array.isArray(r) ? r[0] : r;
        if (ln < 1 || ln > lines.length) continue;
        const t = lines[ln - 1], li = Array.isArray(r) && t.trim() ? Core.listInfo(t) : null;
        if (li && li.ordered && li.number !== r[1]) { lines[ln - 1] = t.slice(0, li.markerStart) + r[1] + li.marker[1] + t.slice(li.markerEnd); touched = true; }
        for (const ch of Core.renumber(lines, ln)) { lines[ch.line - 1] = ch.text; touched = true; }
      }
      return touched ? lines.join('\n') : next;
    }
    // Offsets where each line starts.
    const startsOf = (lines) => { const o = []; let at = 0; for (const t of lines) { o.push(at); at += t.length + 1; } return o; };
    // The line (1-based) an offset is on, by those starts.
    const lineAtOff = (S, o) => { let lo = 0, hi = S.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (S[mid] <= o) lo = mid; else hi = mid - 1; } return lo + 1; };
    // A column of line a, in line b: the same words, with what changed
    // between the two (a list's number) before them.
    function mapCol(a, b, col) {
      if (a === b) return col;
      const n = Math.min(a.length, b.length);
      let p = 0;
      while (p < n && a[p] === b[p]) p++;
      let q = 0;
      while (q < n - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
      if (col <= p) return col;
      if (col >= a.length - q) return col + b.length - a.length;
      return Math.min(col, b.length - q);
    }
    // An edit that moves text, its marks going along (map: old offsets →
    // new, or null) — when the pad can do that.
    const moveMarks = (map, apply) => (Pad.moveMarks ? Pad.moveMarks(map, apply) : apply());
    // Lines moved about (lines → fin, whole texts): where a mark goes, for
    // moveMarks. to(n): the line that line n is now (1-based), 0 when it
    // did not move — then the editor keeps the mark as usual.
    function lineMover(lines, fin, to) {
      const A = startsOf(lines), B = startsOf(fin);
      const at = (o) => {
        const n = lineAtOff(A, o), k = to(n);
        return k ? { n, k, o: B[k - 1] + mapCol(lines[n - 1], fin[k - 1], o - A[n - 1]) } : null;
      };
      return (a, b) => {
        const x = at(a), y = at(b);
        // Over lines that went their own ways: left to the editor.
        if (!x || !y || y.k - x.k !== y.n - x.n || y.o <= x.o) return null;
        return [x.o, y.o];
      };
    }
    // The selection now, carried through a change from prev to next — with
    // several cursors, every one of them.
    function carry(prev, next) {
      const sels = ed.getSelections(), edits = diffEdits(prev, next, { base: 0 });
      const one = (s) => {
        const anchor = offAt({ lineNumber: s.selectionStartLineNumber, column: s.selectionStartColumn }), active = offAt(s.getPosition());
        return [mapOffset(anchor, edits, 1), mapOffset(active, edits, 1)];
      };
      return sels.length > 1 ? sels.map(one) : one(sels[0]);
    }

    // ---------------------------------------------------------- the note
    let scanned = { v: -1, info: null };
    function scan() {
      const v = M().getVersionId();
      if (scanned.v !== v || !scanned.info) scanned = { v, info: Core.scan(M().getValue()) };
      return scanned.info;
    }
    const CODEISH = new Set(['code', 'fence', 'math', 'mathfence', 'front', 'comment']);
    const lineInfo = (n) => scan().lines[n - 1] || null;
    const inCode = (n) => { const L = lineInfo(n); return !L || CODEISH.has(L.kind) || !!L.inCode; };
    const spansAt = (line, col, types) => Core.inline(line).filter((x) => x.from < col && col < x.to && (!types || types.includes(x.type)));
    // The selected lines: a selection ending at the start of a line leaves it out.
    function selLines(sel) {
      const s = sel || ed.getSelection();
      let a = s.startLineNumber, b = s.endLineNumber;
      if (b > a && s.endColumn === 1) b--;
      return [a, b];
    }
    // Every cursor's lines, top first; cursors on the same lines are one.
    function selRanges() {
      const out = [];
      for (const r of ed.getSelections().map((s) => selLines(s)).sort((x, y) => x[0] - y[0])) {
        const last = out[out.length - 1];
        if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push(r);
      }
      return out;
    }
    const lineStart = (lines, n) => { let o = 0; for (let k = 0; k < n - 1; k++) o += lines[k].length + 1; return o; };
    function quoteEnd(t) {
      let p = 0;
      for (;;) {
        let q = p, sp = 0;
        while (t[q] === ' ' && sp < 3) { q++; sp++; }
        if (t[q] !== '>') break;
        p = q + 1;
        if (t[p] === ' ' || t[p] === '\t') p++;
      }
      return p;
    }
    const widthOf = (ws) => { let w = 0; for (const c of ws) w = c === '\t' ? w + 4 - (w % 4) : w + 1; return w; };
    const leadWs = (t, from) => { let k = from; while (t[k] === ' ' || t[k] === '\t') k++; return t.slice(from, k); };
    const indentAfterQuote = (t) => widthOf(leadWs(t, quoteEnd(t)));
    const quoteMarks = (t) => t.slice(0, quoteEnd(t)).replace(/\s/g, '');
    // Words on a line, past its quote marks.
    const filled = (t) => t != null && !!t.slice(quoteEnd(t)).trim();

    // Numbered lists. A numbered item: its quote, indent and 1. or 1) — the
    // list it is in — and its number.
    function numbered(t) {
      const li = filled(t) ? Core.listInfo(t) : null;
      return li && li.ordered ? { q: quoteMarks(t), w: indentAfterQuote(t), d: li.marker[1], n: li.number } : null;
    }
    const sameList = (a, b) => !!a && !!b && a.q === b.q && a.w === b.w && a.d === b.d;
    // The line its list starts on (1-based), for a numbered item on line n; 0 for none.
    function listHead(lines, n) {
      const h = numbered(lines[n - 1]);
      if (!h) return 0;
      let first = n;
      for (let k = n - 1; k >= 1; k--) {
        const t = lines[k - 1];
        if (!filled(t)) continue;
        if (quoteMarks(t) !== h.q) break;
        if (indentAfterQuote(t) > h.w) continue;
        if (!sameList(numbered(t), h)) break;
        first = k;
      }
      return first;
    }
    // The next item of list h after line n; 0 for none.
    function nextItem(lines, n, h) {
      for (let k = n + 1; k <= lines.length; k++) {
        const t = lines[k - 1];
        if (!filled(t)) continue;
        if (quoteMarks(t) !== h.q) return 0;
        if (indentAfterQuote(t) > h.w) continue;
        return sameList(numbered(t), h) ? k : 0;
      }
      return 0;
    }
    // Numbered items that stop being items (⇧⌘7 off, Backspace at one's
    // words): the next item of their list takes the first one's number, so
    // the list starts — or goes on — where it did, not from 2 under a
    // paragraph (which Markdown then reads as more of that paragraph).
    // lines: before; s..e: the lines changed; out: those lines now. A
    // [line in the new text, number] for rewrite, or null.
    function keepNumber(lines, s, e, out) {
      let h = null;
      for (let k = s; k <= e && !h; k++) h = numbered(lines[k - 1]);
      if (!h || out.some((t) => sameList(numbered(t), h))) return null;
      const k = nextItem(lines, e, h);
      return k ? [k + out.length - (e - s + 1), h.n] : null;
    }

    // A change to the selected lines: fn(lines, first) → new lines. With
    // several cursors, each one's lines (in one step, every cursor kept).
    function changeLines(fn, opts) {
      if (!isMd()) return;
      ed.focus();
      const prev = M().getValue(), lines = prev.split('\n');
      const done = [];                  // [s, e, out] for each block changed
      for (const [s, e] of selRanges()) {
        const out = fn(lines.slice(s - 1, e), s);
        if (out) done.push([s, e, out]);
      }
      if (!done.length) return;
      // A line of the old text, in the new one.
      const lineNow = (k) => k + done.filter((d) => d[1] < k).reduce((n, d) => n + d[2].length - (d[1] - d[0] + 1), 0);
      let next = [], from = 1, renum = null;
      for (const [s, e, out] of done) { next = next.concat(lines.slice(from - 1, s - 1), out); from = e + 1; }
      next = next.concat(lines.slice(from - 1)).join('\n');
      if (opts && opts.renumber) {
        renum = [];
        for (const [s, e, out] of done) {
          const k = keepNumber(lines, s, e, out);
          if (k) renum.push([lineNow(k[0] - out.length + (e - s + 1)), k[1]]);
          renum.push(lineNow(s));
        }
        // A list that goes on from a number first, then the rest.
        renum.sort((x, y) => (Array.isArray(y) ? 1 : 0) - (Array.isArray(x) ? 1 : 0));
      }
      rewrite(prev, next, carry(prev, next), renum);
    }
    // Block commands leave code, math, frontmatter and tables as they are.
    const proseOnly = (fn) => (block, s) => {
      const idx = [];
      let table = false;
      block.forEach((t, k) => {
        const L = lineInfo(s + k);
        if (L && L.kind === 'table') table = true; else if (!inCode(s + k)) idx.push(k);
      });
      if (!idx.length) { toast(table ? 'That is inside a table' : 'That is inside a code block'); return null; }
      const res = fn(idx.map((k) => block[k]));
      const out = block.slice();
      idx.forEach((k, j) => { out[k] = res[j]; });
      return out;
    };

    // ---------------------------------------------------- inline formatting
    const closerOf = (open) => (open[0] === '<' ? '</' + open.slice(1) : open);
    let pairAt = null;             // an empty pair a command just put in: Backspace takes both
    const WORD = /[\p{L}\p{N}]/u;
    function wordAround(text, at) {
      if (!WORD.test(text[at - 1] || '') || !WORD.test(text[at] || '')) return null;
      const inWord = (k) => WORD.test(text[k] || '') || (/['’]/.test(text[k] || '') && WORD.test(text[k - 1] || '') && WORD.test(text[k + 1] || ''));
      let a = at, b = at;
      while (a > 0 && inWord(a - 1)) a--;
      while (b < text.length && inWord(b)) b++;
      return [a, b];
    }
    // Bold, italic and the rest: on, or off when already on (md-core's
    // wrap). With nothing selected, the word the caret is in — as Google
    // Docs does — or, between words, an empty pair to type into.
    function format(open, close) {
      if (!isMd()) return;
      ed.focus();
      close = close == null ? closerOf(open) : close;
      if (ed.getSelections().length > 1) return formatEach(open, close);
      const text = M().getValue(), s = ed.getSelection();
      const a = offAt(s.getStartPosition()), b = offAt(s.getEndPosition());
      if (open !== '`' && inCode(s.startLineNumber) && inCode(s.endLineNumber)) { toast('That is inside a code block'); return; }
      // The caret right at the inner edge of a run of this kind (just typed
      // into after ⌘B, say): the second press turns it off for what comes
      // next, as Google Docs does — step out past the marks, change nothing.
      if (a === b) {
        const out = stepOut(a, open, close);
        if (out != null) { pairAt = null; ed.setPosition(M().getPositionAt(out)); return; }
      }
      let r = Core.wrap(text, a, b, open, close);
      let caret = null;
      if (a === b && r.change.from === a && r.change.to === a && r.change.insert === open + close) {
        const w = wordAround(text, a);
        if (w) { r = Core.wrap(text, w[0], w[1], open, close); caret = a + (r.from - w[0]); } else pairAt = { at: a + open.length, open, close };
      }
      const edits = diffEdits(text.slice(r.change.from, r.change.to), r.change.insert)
        .map((e) => ({ from: e.from + r.change.from, to: e.to + r.change.from, insert: e.insert }));
      const back = s.getDirection() === monaco.SelectionDirection.RTL;
      commit(edits, caret != null ? [caret, caret] : back ? [r.to, r.from] : [r.from, r.to]);
    }
    // Where the caret goes to leave a run with these marks it sits at the
    // inner edge of — after the closing marks, or before the opening ones —
    // or null when it is not at such an edge (an empty pair is not a run).
    function stepOut(at, open, close) {
      const pos = M().getPositionAt(at), line = M().getLineContent(pos.lineNumber);
      const col = pos.column - 1, base = at - col;
      for (const x of Core.inline(line)) {
        if (!x.inner || x.inner[1] <= x.inner[0]) continue;
        if (x.close && col === x.inner[1] && col === x.close[0] && line.startsWith(close, col)) return base + col + close.length;
        if (x.open && col === x.inner[0] && col === x.open[1] && line.slice(col - open.length, col) === open) return base + col - open.length;
      }
      return null;
    }
    // With several cursors, each selection (or the word at each caret) is
    // done on its own, all in one step, and every cursor stays.
    function formatEach(open, close) {
      const text = M().getValue(), edits = [], picks = [];
      const sels = ed.getSelections().map((s) => ({ s, a: offAt(s.getStartPosition()), b: offAt(s.getEndPosition()) })).sort((x, y) => x.a - y.a);
      let shift = 0, reach = -1;
      for (const { s, a, b } of sels) {
        let r = null, caret = null;
        if (open === '`' || !(inCode(s.startLineNumber) && inCode(s.endLineNumber))) {
          r = Core.wrap(text, a, b, open, close);
          if (a === b && r.change.from === a && r.change.to === a && r.change.insert === open + close) {
            const w = wordAround(text, a);
            if (w) { r = Core.wrap(text, w[0], w[1], open, close); caret = a + (r.from - w[0]); }
          }
          if (r.change.from < reach) r = null;          // runs into the one before: left alone
        }
        const back = s.getDirection() === monaco.SelectionDirection.RTL;
        // Left alone (in the words of the one before, perhaps): carried
        // through the edits so far, so it stays on its letter.
        if (!r) { const x = mapOffset(a, edits, 1), y = mapOffset(b, edits, 1); picks.push(back ? [y, x] : [x, y]); continue; }
        diffEdits(text.slice(r.change.from, r.change.to), r.change.insert)
          .forEach((e) => edits.push({ from: e.from + r.change.from, to: e.to + r.change.from, insert: e.insert }));
        const ns = caret != null ? [caret, caret] : back ? [r.to, r.from] : [r.from, r.to];
        picks.push([ns[0] + shift, ns[1] + shift]);
        shift += r.change.insert.length - (r.change.to - r.change.from);
        reach = r.change.to;
      }
      commit(edits, picks);
    }

    // Clear formatting: the markers of bold, italic, strike, ==, code and
    // <u> <sup> <sub> <kbd> (and other formatting tags) round the selected
    // words come off; links, lists and headings stay. The pad's highlights
    // and strikes are marks beside the text, not in it, and stay as well.
    const CLEARABLE = new Set(['strong', 'em', 'strongem', 'strike', 'mark', 'code', 'u', 'sup', 'sub', 'kbd']);
    const FORMAT_TAGS = /^(b|i|em|strong|mark|s|del|strike|ins|u|sup|sub|kbd|span|font|small|big)$/;
    function clearFormatting() {
      if (!isMd()) return;
      ed.focus();
      const m = M(), edits = [], sels = ed.getSelections();
      // Every selection (with several cursors, each of them).
      for (const s of sels) for (let n = s.startLineNumber; n <= s.endLineNumber; n++) {
        if (inCode(n)) continue;
        const line = m.getLineContent(n), base = offAt({ lineNumber: n, column: 1 });
        const sa = n === s.startLineNumber ? s.startColumn - 1 : 0;
        const sb = n === s.endLineNumber ? s.endColumn - 1 : line.length;
        const hit = (from, to) => (sa === sb ? from < sa && sa < to : from < sb && to > sa);
        const spans = Core.inline(line);
        for (const x of spans) {
          if (CLEARABLE.has(x.type) && hit(x.from, x.to)) {
            edits.push({ from: base + x.open[0], to: base + x.open[1], insert: '' }, { from: base + x.close[0], to: base + x.close[1], insert: '' });
          }
        }
        // Other tags (<b>, <span>…) come off in pairs: the opening one and
        // the closing one after it, when the words between are touched.
        const tags = spans.filter((x) => x.type === 'html' && FORMAT_TAGS.test(x.data.name || ''));
        tags.forEach((o, k) => {
          if (o.data.closing) return;
          const c = tags.slice(k + 1).find((x) => x.data.closing && x.data.name === o.data.name);
          if (hit(o.from, c ? c.to : o.to)) {
            edits.push({ from: base + o.from, to: base + o.to, insert: '' });
            if (c) edits.push({ from: base + c.from, to: base + c.to, insert: '' });
          }
        });
      }
      edits.sort((x, y) => x.from - y.from);
      const cuts = [];
      for (const e of edits) {
        if (e.to <= e.from) continue;
        const last = cuts[cuts.length - 1];
        if (last && e.from <= last.to) last.to = Math.max(last.to, e.to); else cuts.push(Object.assign({}, e));
      }
      if (!cuts.length) return;
      commit(cuts, sels.map((s) => {
        const anchor = offAt({ lineNumber: s.selectionStartLineNumber, column: s.selectionStartColumn }), active = offAt(s.getPosition());
        return [mapOffset(anchor, cuts, 1), mapOffset(active, cuts, -1)];
      }));
    }

    // ---------------------------------------------------- paragraph styles
    function setHeading(level) {
      changeLines(proseOnly((block) => {
        const filled = block.filter((t) => t.trim());
        const all = level > 0 && filled.length && filled.every((t) => Core.setHeading(t, level) === t);
        return block.map((t) => (block.length > 1 && !t.trim() ? t : Core.setHeading(t, all ? 0 : level)));
      }));
    }
    function setList(kind) { changeLines(proseOnly((block) => Core.setListKind(block, kind)), { renumber: true }); }
    // (An empty line on its own — one of several cursors' — starts a quote.)
    function toggleQuote() { changeLines(proseOnly((block) => (block.length === 1 && !block[0].trim() ? [block[0] + '> '] : Core.toggleQuote(block)))); }
    function toggleTasks() {
      changeLines(proseOnly((block) => {
        if (block.length === 1) return [Core.toggleTask(block[0])];
        const infos = block.map((t) => (t.trim() ? Core.listInfo(t) : null));
        const filled = block.map((t, k) => k).filter((k) => block[k].trim());
        if (!filled.every((k) => infos[k] && infos[k].task)) return block.map((t, k) => (t.trim() && !(infos[k] && infos[k].task) ? Core.toggleTask(t) : t));
        const check = !filled.every((k) => infos[k].checked);
        return block.map((t, k) => (infos[k] && infos[k].task && infos[k].checked !== check ? Core.toggleTask(t) : t));
      }));
    }

    // Code: `inline` within a line; a fenced block round several lines, or
    // a new one on an empty line.
    function codeCmd() {
      if (!isMd()) return;
      if (ed.getSelections().length > 1) return format('`');
      const s = ed.getSelection();
      const [a, b] = selLines();
      if (b > a) return fenceLines(a, b);
      if (s.isEmpty() && !M().getLineContent(a).trim()) return insertCodeBlock();
      format('`');
    }
    function fenceLines(a, b) {
      ed.focus();
      const prev = M().getValue(), lines = prev.split('\n');
      // Already one code block: the fences come off.
      if (b > a && /^\s*(`{3,}|~{3,})/.test(lines[a - 1]) && /^\s*(`{3,}|~{3,})\s*$/.test(lines[b - 1])) {
        const inner = lines.slice(a, b - 1);
        const at = lineStart(lines, a);
        return rewrite(prev, lines.slice(0, a - 1).concat(inner, lines.slice(b)).join('\n'), [at, at + inner.join('\n').length]);
      }
      const body = lines.slice(a - 1, b);
      const runs = body.join('\n').match(/^\s*`{3,}/gm) || [];
      const fence = '`'.repeat(Math.max(3, ...runs.map((r) => r.trim().length + 1)));
      const at = lineStart(lines, a) + fence.length;
      rewrite(prev, lines.slice(0, a - 1).concat([fence], body, [fence], lines.slice(b)).join('\n'), [at, at]);
      suggestSoon();
    }

    // ---------------------------------------------------------- insertions
    // A block of lines at the caret: on the caret's line when it is empty,
    // else after it, with a blank line between it and text round it. In a
    // table, after the table (a row is no place for a block). With several
    // cursors, one at each. block: the lines, or n → the lines for line n.
    // caret: [line in the block, column(, end column)].
    function insertBlock(block, caret) {
      if (!isMd()) return;
      ed.focus();
      const prev = M().getValue(), out = prev.split('\n');
      const ns = [...new Set(ed.getSelections().map((s) => {
        const n = s.getPosition().lineNumber, T = tableAt(n);
        return T ? T.end : n;
      }))].sort((x, y) => x - y);
      const spots = [];
      let shift = 0;
      for (const n0 of ns) {
        const n = n0 + shift, here = !out[n - 1].trim();
        const add = (typeof block === 'function' ? block(n0) : block).slice();
        let at = here ? n : n + 1;                     // the block's first line, in the new text
        const above = out[at - 2];
        if (above !== undefined && above.trim()) { add.unshift(''); at++; }
        const below = out[n];
        if (below !== undefined && below.trim() && add[add.length - 1].trim()) add.push('');
        out.splice(here ? n - 1 : n, here ? 1 : 0, ...add);
        spots.push(at);
        shift += add.length - (here ? 1 : 0);
      }
      const sel = spots.map((at) => {
        const ls = lineStart(out, at + caret[0]);
        return [ls + caret[1], ls + (caret.length > 2 ? caret[2] : caret[1])];
      });
      rewrite(prev, out.join('\n'), sel.length > 1 ? sel : sel[0]);
    }
    // Text in place of the selection; caret: where it goes, in the text.
    // With several cursors, at each one: then text and caret may be
    // functions of the selection.
    function insertText(text, caret, sel) {
      if (!isMd()) return;
      ed.focus();
      const sels = (sel ? [sel] : ed.getSelections()).map((s) => ({ s, a: offAt(s.getStartPosition()), b: offAt(s.getEndPosition()) }))
        .sort((x, y) => x.a - y.a);
      const edits = [], picks = [];
      let shift = 0;
      for (const { s, a, b } of sels) {
        const t = typeof text === 'function' ? text(s) : text, k = typeof caret === 'function' ? caret(s) : caret;
        edits.push({ from: a, to: b, insert: t });
        const c = a + shift + (k == null ? t.length : k);
        picks.push([c, c]);
        shift += t.length - (b - a);
      }
      commit(edits, picks.length > 1 ? picks : picks[0]);
    }
    // The suggestion list, opened by us: quietly, as when typing — with
    // nothing to offer it simply does not show ("No suggestions" is noise).
    const suggestSoon = () => setTimeout(() => { ed.focus(); ed.trigger('edit', 'editor.action.triggerSuggest', { auto: true }); }, 0);
    const refocus = { focus: () => ed.focus() };
    function caretXY() {
      const p = ed.getPosition(), v = p && ed.getScrolledVisiblePosition(p), r = ed.getDomNode().getBoundingClientRect();
      return v ? { x: r.left + v.left, y: r.top + v.top + v.height + 6 } : { x: r.left + 40, y: r.top + 40 };
    }

    // At the end of the note, a line after it too, for ↓ to go to.
    function insertTable() {
      const t = Core.tableFormat([['', '', ''], ['', '', ''], ['', '', '']], ['', '', '']);
      insertBlock((n) => (n >= M().getLineCount() ? t.concat(['']) : t), [0, 2]);
    }
    // Several cursors, some with words selected: a job for one at a time.
    const oneAtATime = () => {
      if (ed.getSelections().length < 2 || ed.getSelections().every((s) => s.isEmpty())) return false;
      toast('That works on one selection at a time');
      ed.focus();
      return true;
    };
    function insertCodeBlock() {
      if (oneAtATime()) return;
      if (!ed.getSelection().isEmpty()) { const [a, b] = selLines(); return fenceLines(a, b); }
      insertBlock(['```', '', '```'], [0, 3]);
      suggestSoon();
    }
    function insertDivider() {
      insertBlock((n) => {
        const below = M().getLineCount() > n ? M().getLineContent(n + 1) : null;
        return below !== null && !below.trim() ? ['---'] : ['---', ''];
      }, [1, 0]);
    }
    function insertMath() { insertBlock(['$$', '', '$$'], [1, 0]); }
    function insertDiagram() { insertBlock(['```mermaid', 'graph TD', '  A --> B', '```'], [2, 9]); }
    function insertQuote() {
      if (ed.getSelections().every((s) => s.isEmpty() && !M().getLineContent(s.startLineNumber).trim())) return insertText('> ');
      toggleQuote();
    }
    // Callout: its kind picked from a short list, then the caret inside.
    const CALLOUTS = [['note', 'Note', ''], ['tip', 'Tip', 'hint important'], ['info', 'Info', ''], ['todo', 'Todo', ''],
      ['success', 'Success', 'check done'], ['question', 'Question', 'help faq'], ['warning', 'Warning', 'caution attention'],
      ['danger', 'Danger', 'error'], ['failure', 'Failure', 'fail missing'], ['bug', 'Bug', ''], ['example', 'Example', ''],
      ['quote', 'Quote', 'cite'], ['abstract', 'Abstract', 'summary tldr']];
    function insertCallout() {
      if (!isMd()) return;
      const sels = ed.getSelections(), xy = caretXY();
      Pad.menu(CALLOUTS.map(([id, name]) => [name, () => {
        ed.setSelections(sels);
        // Selected lines go inside it.
        if (sels.some((s) => !s.isEmpty())) changeLines((block) => ['> [!' + id + ']'].concat(block.map((t) => (t.trim() ? '> ' + t : '>'))));
        else insertBlock(['> [!' + id + ']', '> '], [1, 2]);
      }]), xy.x, xy.y, refocus, 'Callout', 'Callout');
    }
    function insertNoteLink(embed) {
      if (!isMd()) return;
      const open = (embed ? '!' : '') + '[[';
      // Words selected on one line are the link's name; else the list of notes.
      const words = (s) => (!s.isEmpty() && s.startLineNumber === s.endLineNumber ? M().getValueInRange(s) : null);
      const pick = ed.getSelections().some((s) => words(s) == null);
      insertText((s) => open + (words(s) || '') + ']]', (s) => (words(s) == null ? open.length : null));
      if (pick) suggestSoon();
    }
    function insertFootnote() {
      if (!isMd()) return;
      ed.focus();
      if (ed.getSelections().length > 1) { toast('Footnotes go in one at a time'); return; }
      const text = M().getValue(), id = Core.nextFootnoteId(text);
      const at = offAt(ed.getSelection().getEndPosition());
      let end = text.length;
      while (end > 0 && /\s/.test(text[end - 1])) end--;
      const lastLine = text.slice(0, end).split('\n').pop();
      const ref = '[^' + id + ']';
      if (at >= end) {
        const def = '\n\n[^' + id + ']: ';
        const c = at + ref.length + def.length;
        return commit([{ from: at, to: text.length, insert: ref + def }], [c, c]);
      }
      const def = (/^\s{0,3}\[\^[^\]]+\]:/.test(lastLine) ? '\n' : '\n\n') + '[^' + id + ']: ';
      const c = end + ref.length + def.length;
      commit([{ from: at, to: at, insert: ref }, { from: end, to: text.length, insert: def }], [c, c]);
    }
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const fmtDate = (d) => d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear();
    const fmtTime = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const dayFrom = (k) => { const d = new Date(); d.setDate(d.getDate() + k); return d; };
    function insertToc() {
      const hs = Core.outline(M().getValue());
      if (!hs.length) { toast('Add a heading or two first'); ed.focus(); return; }
      const toc = Core.toc(hs).split('\n');
      insertBlock(toc, [toc.length - 1, toc[toc.length - 1].length]);
    }
    function insertComment() {
      if (!isMd()) return;
      insertText((s) => {
        if (s.isEmpty()) return '%%  %%';
        const t = M().getValueInRange(s);
        return t.includes('\n') ? '%%\n' + t + '\n%%' : '%% ' + t + ' %%';
      }, (s) => (s.isEmpty() ? 3 : null));
    }
    // Templates: the notes in the folder called Templates.
    function insertTemplate() {
      if (!isMd()) return;
      const cur = Pad.doc();
      const list = Pad.docs().filter((d) => /^templates(\/|$)/i.test(d.folder || '') && (!cur || d.id !== cur.id));
      if (!list.length) { toast('No templates yet: put notes in a folder called Templates'); ed.focus(); return; }
      const sels = ed.getSelections(), xy = caretXY();
      Pad.menu(list.slice(0, 40).map((d) => [d.title || 'Untitled', async () => {
        const r = await Pad.api('GET', '/api/documents/' + encodeURIComponent(d.id));
        if (r.code !== 200 || !r.body.document) { toast('Could not read that template'); return; }
        const now = new Date(), doc = Pad.doc();
        const text = String(r.body.document.content || '').replace(/\{\{\s*(title|date|time)\s*\}\}/gi, (m, k) => {
          k = k.toLowerCase();
          return k === 'title' ? (doc && doc.title) || 'Untitled' : k === 'date' ? fmtDate(now) : fmtTime(now);
        }).replace(/\r\n?/g, '\n');
        ed.setSelections(sels);
        if (text.includes('\n') && sels.every((x) => x.isEmpty())) {
          const lines = text.replace(/\n+$/, '').split('\n');
          insertBlock(lines, [lines.length - 1, lines[lines.length - 1].length]);
        } else insertText(text);
      }]), xy.x, xy.y, refocus, 'Templates', 'Template');
    }

    // ---------------------------------------------------------------- links
    const URL_RE = /^(?:https?:\/\/|mailto:)[^\s<>]+$/i;
    const snipEsc = (s) => s.replace(/[\\$}]/g, '\\$&');
    function snippet(tpl) {
      const sc = ed.getContribution('snippetController2');
      if (sc) sc.insert(tpl); else insertText(tpl.replace(/\$\{\d+:?([^}]*)\}|\$\d+/g, '$1'));
    }
    // The clipboard, if the page may read it; a refusal (or a prompt that
    // never answers) counts as empty.
    function readClip(ms) {
      try {
        if (!navigator.clipboard || !navigator.clipboard.readText) return Promise.resolve('');
        return Promise.race([navigator.clipboard.readText().catch(() => ''), new Promise((r) => setTimeout(() => r(''), ms || 400))]);
      } catch (e) { return Promise.resolve(''); }
    }
    // ⌘K: nothing selected → [|](url); words selected → [words](|); a URL on
    // the clipboard goes straight in; the caret in a link → the link comes
    // off, its words stay.
    async function linkCmd() {
      if (!isMd()) return;
      ed.focus();
      const s = ed.getSelection(), m = M(), sels = ed.getSelections();
      // Several selections: each one's own words in its link (the snippet's
      // TM_SELECTED_TEXT is worked out for each), never the first one's.
      if (sels.length > 1 && sels.some((x) => !x.isEmpty())) {
        const clip = String(await readClip(350)).trim();
        return snippet('[${TM_SELECTED_TEXT}](' + (URL_RE.test(clip) ? snipEsc(clip) + ')$0' : '$1)$0'));
      }
      if (sels.length === 1 && s.startLineNumber === s.endLineNumber) {
        const line = m.getLineContent(s.startLineNumber), a = s.startColumn - 1, b = s.endColumn - 1;
        const hit = Core.inline(line).filter((x) => (x.type === 'link' || x.type === 'wikilink')
          && (a === b ? x.from < a && a < x.to : x.from <= a && b <= x.to)).pop();
        if (hit) return unlink(s.startLineNumber, line, hit);
      }
      const clip = String(await readClip(350)).trim();
      const url = URL_RE.test(clip) ? clip : '';
      if (s.isEmpty()) return snippet(url ? '[$1](' + snipEsc(url) + ')$0' : '[$1](${2:url})$0');
      const t = m.getValueInRange(s);
      if (URL_RE.test(t.trim())) return snippet('[$1](' + snipEsc(t.trim()) + ')$0');
      if (url) return snippet('[' + snipEsc(t) + '](' + snipEsc(url) + ')$0');
      snippet('[' + snipEsc(t) + ']($1)$0');
    }
    function unlink(n, line, x) {
      const base = offAt({ lineNumber: n, column: 1 });
      const keep = x.type === 'link' ? line.slice(x.inner[0], x.inner[1])
        : x.data.alias || (x.data.target + (x.data.heading ? ' › ' + x.data.heading : ''));
      const edits = diffEdits(line.slice(x.from, x.to), keep).map((e) => ({ from: e.from + base + x.from, to: e.to + base + x.from, insert: e.insert }));
      const s = ed.getSelection();
      const anchor = offAt({ lineNumber: s.selectionStartLineNumber, column: s.selectionStartColumn }), active = offAt(s.getPosition());
      commit(edits, [mapOffset(anchor, edits, -1), mapOffset(active, edits, -1)]);
    }
    // ⌥↵: open what the caret is on — a link, a note, a footnote, a tag.
    const OPENABLE = ['link', 'autolink', 'image', 'wikilink', 'embed', 'footref', 'tag'];
    function openLink() {
      if (!isMd()) return;
      const p = ed.getPosition(), line = M().getLineContent(p.lineNumber), col = p.column - 1;
      const x = Core.inline(line).filter((y) => y.from <= col && col <= y.to && OPENABLE.includes(y.type)).pop();
      if (!x) { toast('Put the caret on a link to open it'); return; }
      const d = x.data || {};
      if (x.type === 'footref') {
        const ln = scan().footnotes[d.id];
        return ln ? reveal(ln) : toast('No footnote [^' + d.id + '] in this note');
      }
      if (x.type === 'tag') {
        Pad.setSide(true);
        setTimeout(() => {
          const f = document.getElementById('filter');
          if (f) { f.value = '#' + d.tag; f.dispatchEvent(new Event('input', { bubbles: true })); }
        }, 100);
        return;
      }
      if (x.type === 'wikilink' || x.type === 'embed') return openNote(d.target, d.heading, d.block);
      const url = String(d.url || '');
      if (url[0] === '#') {
        let h = url.slice(1);
        try { h = decodeURIComponent(h); } catch (e) { /* as written */ }
        return reveal(Core.findHeadingLine(M().getValue(), h), url);
      }
      const safe = window.MdRender ? MdRender.safeUrl(url, x.type === 'image') : (/^(https?:|mailto:)/i.test(url) ? url : '');
      if (!safe || /^data:/i.test(safe)) { toast('That link cannot be opened from here'); return; }
      window.open(safe, '_blank', 'noopener');
    }
    function reveal(ln, what) {
      if (!ln) { toast('Nothing called ' + (what || 'that') + ' in this note'); return; }
      ed.setPosition({ lineNumber: ln, column: 1 });
      ed.revealLineNearTop(ln);
      ed.focus();
    }
    // A note's title as a [[link]] can hold it: # | [ ] would split the
    // link (into a heading, or other words), so they become spaces, and a
    // link is found by that name too.
    const linkName = (s) => String(s || '').replace(/[#|[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
    const sameName = (a, b) => linkName(a).toLowerCase() === linkName(b).toLowerCase();
    const findDoc = (title) => {
      const t = String(title || '').trim().toLowerCase();
      if (!t) return null;
      const all = Pad.docs();
      return all.find((d) => (d.title || '').trim().toLowerCase() === t) || all.find((d) => d.title && sameName(d.title, t)) || null;
    };
    // [[the note]]: its title, or its link name with the title shown.
    const linkTo = (title) => {
      const t = title || 'Untitled', n = linkName(t);
      return n === t.trim() || !n ? t : n + '|' + t.replace(/[[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
    };
    async function openNote(target, heading, block) {
      const cur = Pad.doc();
      if (!target || (cur && sameName(cur.title || '', target))) {
        const text = M().getValue();
        return reveal(block ? Core.findBlockLine(text, block) : Core.findHeadingLine(text, heading || ''), heading || block);
      }
      let doc = findDoc(target);
      if (!doc) {
        try { doc = await Pad.createDoc({ title: target, content: '', folder: (cur && cur.folder) || '' }); } catch (e) { toast('Could not make a note called “' + target + '”'); return; }
        toast('Made a new note, “' + target + '”');
      }
      // The pad may open the note more than once (its own hash listener
      // follows), each time putting the caret back: the heading is shown
      // after every one of those, for a moment.
      landing = heading || block ? { id: doc.id, heading, block, until: Date.now() + 3000 } : null;
      await Pad.openDoc(doc.id);
      land();
    }
    let landing = null;
    function land() {
      const L = landing, cur = Pad.doc();
      if (!L || !cur || cur.id !== L.id || Date.now() > L.until) return;
      const text = M().getValue();
      const ln = L.block ? Core.findBlockLine(text, L.block) : Core.findHeadingLine(text, L.heading);
      if (ln) reveal(ln);
    }
    Pad.on('open', () => setTimeout(land, 30));

    // ----------------------------------------------------------------- lists
    function itemOn(lines, n) {
      const t = lines[n - 1];
      if (t == null || !t.trim() || inCode(n)) return null;
      return Core.listInfo(t);
    }
    // Indent (or outdent) the list items on the selected lines, children and
    // all, and renumber. false when there is no list item there.
    // With several cursors, the items at each.
    function listIndent(back) {
      const prev = M().getValue(), lines = prev.split('\n'), out = lines.slice();
      const done = new Set(), firsts = [];
      let found = false;
      for (const [s, e] of selRanges()) {
        const take = new Set();
        let first = 0;
        for (let n = s; n <= e; n++) {
          if (done.has(n)) continue;
          const li = itemOn(lines, n);
          if (!li) { if (lines[n - 1].trim() && !inCode(n)) take.add(n); continue; }
          if (!first) first = n;
          take.add(n);
          const q = quoteMarks(lines[n - 1]), w = indentAfterQuote(lines[n - 1]);
          let last = n;
          for (let k = n + 1; k <= lines.length; k++) {
            const t = lines[k - 1];
            if (!t.trim()) continue;
            if (quoteMarks(t) !== q || indentAfterQuote(t) <= w) break;
            last = k;
          }
          for (let k = n + 1; k <= last; k++) if (!done.has(k)) take.add(k);
        }
        if (!first) continue;
        found = true;
        const hw = indentAfterQuote(lines[first - 1]);
        let change;
        if (!back) {
          const unit = listUnit(lines, first);
          change = (t) => t.slice(0, quoteEnd(t)) + unit + t.slice(quoteEnd(t));
        } else {
          // Out to the indent of the item it sits under.
          const cut = hw - parentWidth(lines, first);
          if (cut <= 0) continue;
          change = (t) => {
            const q = quoteEnd(t), ws = leadWs(t, q);
            let k = 0, w = 0;
            while (k < ws.length && w < cut) { w = ws[k] === '\t' ? w + 4 - (w % 4) : w + 1; k++; }
            return t.slice(0, q) + ws.slice(k) + t.slice(q + ws.length);
          };
        }
        take.forEach((n) => { done.add(n); if (out[n - 1].trim()) out[n - 1] = change(out[n - 1]); });
        firsts.push(first);
      }
      if (!found) return false;
      if (!firsts.length) return true;
      // A numbered item that starts a new level counts from 1.
      if (!back) {
        for (const first of firsts) {
          const li = Core.listInfo(out[first - 1]);
          if (li && li.ordered && !hasSiblingAbove(out, first)) {
            const t = out[first - 1];
            out[first - 1] = t.slice(0, li.markerStart) + '1' + li.marker[1] + t.slice(li.markerEnd);
          }
        }
      }
      const next = out.join('\n');
      rewrite(prev, next, carry(prev, next), firsts);
      return true;
    }
    // How far in the item a nested item (on line n) sits under starts: 0
    // when there is none.
    function parentWidth(lines, n) {
      const head = lines[n - 1], hq = quoteMarks(head), hw = indentAfterQuote(head);
      for (let k = n - 1; k >= 1; k--) {
        const t = lines[k - 1];
        if (!t.trim()) continue;
        if (quoteMarks(t) !== hq) break;
        const w = indentAfterQuote(t);
        if (w < hw) return Core.listInfo(t) ? w : 0;
      }
      return 0;
    }
    function hasSiblingAbove(lines, n) {
      const w0 = indentAfterQuote(lines[n - 1]);
      for (let k = n - 1; k >= 1; k--) {
        const t = lines[k - 1];
        if (!t.trim()) continue;
        const w = indentAfterQuote(t), li = Core.listInfo(t);
        if (w < w0) return false;
        if (w === w0) return !!(li && li.ordered);
      }
      return false;
    }
    // How far one level of a list goes in: a tab if the list uses tabs;
    // else the width of the marker of the item above at the same level
    // ("1. " is 3, "- " is 2), so the item nests under it.
    function listUnit(lines, n) {
      const t0 = lines[n - 1], w0 = indentAfterQuote(t0);
      if (/^\t/.test(t0.slice(quoteEnd(t0)))) return '\t';
      for (let k = n - 1; k >= 1; k--) {
        const t = lines[k - 1];
        if (!t.trim()) continue;
        const li = Core.listInfo(t), w = indentAfterQuote(t);
        if (!li) { if (w <= w0) break; continue; }
        if (w > 0 && /^\t/.test(t.slice(quoteEnd(t)))) return '\t';
        if (w === w0) return ' '.repeat(Math.max(2, li.markerEnd - li.markerStart + 1));
        if (w < w0) break;
      }
      return '  ';
    }

    // ------------------------------------------------------- typing: Enter
    const typeNewline = () => ed.trigger('keyboard', 'type', { text: '\n' });
    const LISTISH = /^\s*(?:>|[-*+][ \t]|\d{1,9}[.)][ \t]|`{3}|~{3})|\|/;
    function onEnter() {
      const sels = ed.getSelections();
      if (!isMd() || sels.length !== 1) return typeNewline();
      const s = sels[0], m = M(), n = s.startLineNumber, line = m.getLineContent(n);
      if (!LISTISH.test(line)) return typeNewline();
      const L = lineInfo(n);
      if (!L) return typeNewline();
      if (L.kind === 'fence' && L.open && s.isEmpty() && s.startColumn > line.length) {
        const f = scan().fences[L.fence];
        return f && !f.closed ? closeFence(n, line, f) : typeNewline();
      }
      // Code inside a quote or callout: the new line keeps the quote marks
      // (and the code's indent), so it stays in the callout; an opening
      // fence typed there gets its closing one, as at the top level.
      const qe = quoteEnd(line);
      if (qe > 0 && s.isEmpty() && (L.inCode || /^\s*(`{3,}|~{3,})/.test(line.slice(qe)))) {
        const fm = /^\s*(`{3,}|~{3,})[^`]*$/.exec(line.slice(qe));
        if (fm && s.startColumn > line.length && quotedFenceOpensUnclosed(n, qe, fm[1])) return closeFence(n, line, { marker: fm[1] });
        const at = offAt(s.getStartPosition()), ins = '\n' + line.slice(0, qe) + (fm ? '' : leadWs(line, qe));
        return commit([{ from: at, to: at, insert: ins }], [at + ins.length, at + ins.length]);
      }
      if (CODEISH.has(L.kind) || L.inCode) return typeNewline();
      if (L.kind === 'table') return tableEnter(s, n, line);
      if (L.kind !== 'list' && L.kind !== 'quote') return typeNewline();
      const prev = m.getValue();
      const before = line.slice(0, s.startColumn - 1);
      const tail = m.getLineContent(s.endLineNumber).slice(s.endColumn - 1);
      const a = offAt(s.getStartPosition()), b = offAt(s.getEndPosition());
      let c = Core.continueList(before);
      if (!c) return typeNewline();
      if (c.exit) {
        if (!tail.trim()) {
          // An empty item: out of the list — or, when nested, out to the
          // indent of the item it sits under (as ⇧Tab and Backspace do:
          // under "1. " that is 3 spaces, not 2).
          const li0 = Core.listInfo(line);
          if (li0 && li0.markerStart > li0.quoteEnd && !/\t/.test(leadWs(line, quoteEnd(line)))) {
            const unit = indentAfterQuote(line) - parentWidth(prev.split('\n'), n);
            if (unit > 0) c = Core.continueList(before, { unit }) || c;
          }
          const ls = offAt({ lineNumber: n, column: 1 }), le = b + tail.length;
          let put = c.replace, at = ls + put.length, ln = n, end = le;
          // Out of the list (or a quote) altogether: what comes next is a
          // paragraph of its own, a blank line before it — else Markdown
          // reads it as more of the item above (a lazy line), as the
          // reading view and other apps show it — and after it when the
          // list goes on below. (An empty line below, with nothing after
          // it, is the paragraph's line.)
          if (!Core.listInfo(put + 'x')) {
            const lines = prev.split('\n'), sep = put.replace(/\s+$/, ''), e1 = s.endLineNumber;
            if (filled(lines[n - 2])) {
              put = sep + '\n' + put; at += sep.length + 1; ln++;
              if (lines[e1] != null && !filled(lines[e1]) && !filled(lines[e1 + 1])) end = le + 1 + lines[e1].length;
            }
            if (filled(lines[e1])) put += '\n' + sep;
          }
          return rewrite(prev, prev.slice(0, ls) + put + prev.slice(end), [at, at], [ln]);
        }
        c = Core.continueList(before + 'x');
        if (!c || !c.insert) return typeNewline();
      }
      // Split here; spaces either side of the split go.
      const li = Core.listInfo(before);
      const floor = li ? li.contentStart : quoteEnd(before);
      const cut = Math.max(0, Math.min(before.length - before.replace(/[ \t]+$/, '').length, before.length - floor));
      const from = a - cut, ws = tail.length - tail.trimStart().length;
      const at = from + c.insert.length;
      rewrite(prev, prev.slice(0, from) + c.insert + prev.slice(b + ws), [at, at], [n + 1]);
    }
    // Enter at the end of ```lang with no closing fence: the fence is
    // closed, and the caret goes in between.
    // Is the fence on line n, inside a quote, an opening one with no closing
    // one after it in the same quote?
    function quotedFenceOpensUnclosed(n, qe, marker) {
      const m = M(), q = quoteMarks(m.getLineContent(n));
      const fenceAt = (t) => /^\s*(`{3,}|~{3,})/.exec(t.slice(quoteEnd(t)));
      // Fences above it in this quote: an even number means this one opens.
      let k = n - 1, before = 0;
      while (k >= 1 && quoteMarks(m.getLineContent(k)) === q && quoteEnd(m.getLineContent(k)) > 0) { if (fenceAt(m.getLineContent(k))) before++; k--; }
      if (before % 2) return false;
      for (let j = n + 1; j <= m.getLineCount(); j++) {
        const t = m.getLineContent(j);
        if (quoteEnd(t) === 0 || quoteMarks(t) !== q) break;
        const f = fenceAt(t);
        if (f && f[1][0] === marker[0] && f[1].length >= marker.length) return false;
      }
      return true;
    }
    function closeFence(n, line, f) {
      // Lined up under the opening fence: quote marks kept, a list marker as spaces.
      const k = line.search(/`{3,}|~{3,}/);
      const ind = line.slice(0, Math.max(0, k)).replace(/^((?:\s*>\s?)*)(.*)$/, (m, q, rest) => q + rest.replace(/[^\t]/g, ' '));
      const end = offAt({ lineNumber: n, column: line.length + 1 });
      commit([{ from: end, to: end, insert: '\n' + ind + '\n' + ind + (f.marker || '```') }], [end + 1 + ind.length, end + 1 + ind.length]);
    }

    // ------------------------------------------------------------- tables
    function tableAt(n) {
      if (!isMd()) return null;
      const info = scan(), L = info.lines[n - 1];
      if (!L || L.kind !== 'table') return null;
      const t = info.tables[L.table];
      const p = Core.tableParse(M().getLinesContent().slice(t.start - 1, t.end));
      const row = n === t.start ? 0 : n === t.start + 1 ? -1 : n - t.start - 1;
      return { start: t.start, end: t.end, rows: p.rows, align: p.align, row };
    }
    const colCount = (T) => Math.max(1, T.align.length, ...T.rows.map((r) => r.length));
    const cellIndex = (n, col) => { const c = Core.tableCellAt(M().getLineContent(n), col); return c ? c.index : 0; };
    // The [from, to) of the words in cell c of a formatted row.
    function cellSpan(text, c) {
      const pipes = [];
      for (let k = 0; k < text.length; k++) { if (text[k] === '\\') { k++; continue; } if (text[k] === '|') pipes.push(k); }
      const starts = pipes.length && !text.slice(0, pipes[0]).trim() ? pipes : [-1].concat(pipes);
      const cell = Core.tableCellAt(text, starts[Math.min(c, starts.length - 1)] + 1);
      return cell ? [cell.from, cell.to] : [text.length, text.length];
    }
    // A table indented under a list item: that indent, kept on its lines.
    function tableIndent(T, lines) {
      let ind = leadWs(lines[T.start - 1], 0);
      for (let k = T.start; k < T.end && ind; k++) while (ind && !lines[k].startsWith(ind)) ind = ind.slice(0, -1);
      return ind;
    }
    // The table back, formatted, the caret in row r, cell c (its words
    // selected when `whole`). A table indented under a list item keeps its
    // indent, so it stays in the item. Rows may have moved (a sort): diffed
    // by line, so a row's marks never land on another — and with `moved`
    // ({ rows, cols }: for each row, 0 the header, and column now, the one
    // it was, -1 for a new one) they go along with their words.
    function writeTable(T, rows, align, r, c, whole, moved) {
      const prev = M().getValue(), lines = prev.split('\n');
      const ind = tableIndent(T, lines);
      const out = lines.slice(0, T.start - 1).concat(Core.tableFormat(rows, align).map((l) => ind + l), lines.slice(T.end));
      const ln = T.start + (r <= 0 ? 0 : r + 1);
      const span = cellSpan(out[ln - 1], c), base = lineStart(out, ln);
      const go = () => rewrite(prev, out.join('\n'), [base + (whole ? span[0] : span[1]), base + span[1]], null, true);
      return moved ? moveMarks(cellMover(T, lines, out, moved), go) : go();
    }
    // For Pad.moveMarks: a mark in a cell goes to that cell's words in their
    // new row and column, at the same place in them. Over more than one row,
    // or not on a cell's words: left to the editor.
    function cellMover(T, lines, out, moved) {
      const A = startsOf(lines), B = startsOf(out), cols = colCount(T);
      const lineOf = (k) => T.start + (k ? k + 1 : 0);
      const rowTo = new Map(), colTo = [];
      moved.rows.forEach((o, k) => { if (o >= 0) rowTo.set(lineOf(o), lineOf(k)); });
      moved.cols.forEach((o, j) => { if (o >= 0) colTo[o] = j; });
      const at = (o) => {
        const n = lineAtOff(A, o), k = rowTo.get(n);
        if (!k) return null;
        const t = lines[n - 1], u = out[k - 1], col = o - A[n - 1];
        for (let i = 0; i < cols; i++) {
          const sp = cellSpan(t, i);
          if (col < sp[0] || col > sp[1]) continue;
          const j = colTo[i], to = j == null ? null : cellSpan(u, j);
          if (!to || t.slice(sp[0], sp[1]) !== u.slice(to[0], to[1])) return null;
          return { n, o: B[k - 1] + to[0] + col - sp[0] };
        }
        return null;
      };
      return (a, b) => {
        const x = at(a), y = at(b);
        return x && y && x.n === y.n && y.o > x.o ? [x.o, y.o] : null;
      };
    }
    // Tab / ⇧Tab: the next or previous cell; past the last, a new row.
    function tableTab(back) {
      const p = ed.getPosition(), T = tableAt(p.lineNumber);
      if (!T) return false;
      let rows = T.rows, r = Math.max(0, T.row), c = cellIndex(p.lineNumber, p.column - 1);
      const cols = colCount(T);
      if (!back) {
        c++;
        if (c >= cols) { c = 0; r++; if (r >= rows.length) rows = Core.tableOps.insertRow(rows, rows.length); }
      } else {
        c--;
        if (c < 0) { if (r > 0) { r--; c = cols - 1; } else c = 0; }
      }
      writeTable(T, rows, T.align, r, c, true);
      return true;
    }
    function tableRow(n) {
      const T = tableAt(n);
      if (!T) return typeNewline();
      const r = Math.max(0, T.row) + 1;
      writeTable(T, Core.tableOps.insertRow(T.rows, r), T.align, r, 0, false);
    }
    // Enter in a table never breaks a row in two: the caret goes to the
    // empty row below (a new table's), or a new row goes in below, the caret
    // in its first cell — or, on an empty row with only empty rows under it,
    // out of the table. Only before the table's first line is it a plain new
    // line (one above).
    function tableEnter(s, n, line) {
      const T = s.startLineNumber === s.endLineNumber ? tableAt(n) : null;
      if (!T || (n === T.start && !line.slice(0, s.startColumn - 1).trim())) return typeNewline();
      const empty = (row) => (row || []).every((x) => !String(x).trim());
      if (T.row > 0 && T.rows.slice(T.row).every(empty)) return leaveTable(T, n);
      const r = Math.max(0, T.row) + 1;
      if (r < T.rows.length && empty(T.rows[r])) return writeTable(T, T.rows, T.align, r, 0, false);
      tableRow(n);
    }
    // The empty rows at the end (from line `from` on, the last one when not
    // given) go, and the caret goes to a paragraph after the table, a blank
    // line between (else Markdown reads it as one more row); and after it
    // too, when there are words below. An empty line already there, with
    // none below it, is that paragraph's.
    function leaveTable(T, from) {
      from = from || T.end;
      const prev = M().getValue(), lines = prev.split('\n'), ind = tableIndent(T, lines);
      const reuse = lines[T.end] != null && !filled(lines[T.end]) && !filled(lines[T.end + 1]);
      const add = ['', ind].concat(filled(lines[T.end]) ? [''] : []);
      const out = lines.slice(0, from - 1).concat(add, lines.slice(T.end + (reuse ? 1 : 0)));
      const at = lineStart(out, from + 1) + ind.length;
      rewrite(prev, out.join('\n'), [at, at]);
    }
    // The right-click helpers, for the cell the caret is in.
    function tableOp(op) {
      if (!isMd()) return;
      ed.focus();
      const p = ed.getPosition(), T = tableAt(p.lineNumber);
      if (!T) { toast('Put the caret in a table first'); return; }
      const O = Core.tableOps, cols = colCount(T);
      let rows = T.rows, align = T.align, r = Math.max(0, T.row), c = cellIndex(p.lineNumber, p.column - 1);
      const setCols = (res) => { rows = res.rows; align = res.align; };
      // Which row and column each one now was: the marks go along.
      const ids = (n) => Array.from({ length: n }, (x, k) => k);
      const add = (m, k) => m.slice(0, k).concat([-1], m.slice(k)), drop = (m, k) => m.slice(0, k).concat(m.slice(k + 1));
      let rowMap = ids(rows.length), colMap = ids(cols);
      switch (op) {
        case 'rowAbove': r = Math.max(1, r); rows = O.insertRow(rows, r); rowMap = add(rowMap, r); break;
        case 'rowBelow': r++; rows = O.insertRow(rows, r); rowMap = add(rowMap, r); break;
        case 'colLeft': setCols(O.insertCol(rows, align, c)); colMap = add(colMap, Math.min(c, cols)); break;
        case 'colRight': c++; setCols(O.insertCol(rows, align, c)); colMap = add(colMap, Math.min(c, cols)); break;
        case 'delRow':
          // The | --- | line is no row: never take the header for it.
          if (T.row < 0) { toast('Put the caret in the row to delete'); return; }
          if (rows.length <= 1) return deleteTable(T);
          rows = O.deleteRow(rows, r); rowMap = drop(rowMap, r); r = Math.min(r, rows.length - 1); break;
        case 'delCol':
          if (cols <= 1) return deleteTable(T);
          setCols(O.deleteCol(rows, align, c)); colMap = drop(colMap, c); c = Math.min(c, cols - 2); break;
        case 'left': case 'center': case 'right': align = O.setAlign(align, c, op); break;
        case 'sortAsc': case 'sortDesc': rows = O.sortBy(rows, c, op === 'sortDesc'); rowMap = sortedFrom(T.rows, rows, cols); break;
        default: break;
      }
      writeTable(T, rows, align, r, c, false, { rows: rowMap, cols: colMap });
    }
    // Rows after a sort: the one each was (the sort keeps equal rows in order).
    function sortedFrom(was, now, cols) {
      const key = (row) => JSON.stringify(Array.from({ length: cols }, (x, k) => String(row[k] == null ? '' : row[k])));
      const keys = was.map(key), used = new Set();
      return now.map((row, k) => {
        if (k === 0) return 0;
        const want = key(row);
        for (let o = 1; o < keys.length; o++) if (!used.has(o) && keys[o] === want) { used.add(o); return o; }
        return -1;
      });
    }
    function deleteTable(T) {
      const prev = M().getValue(), lines = prev.split('\n');
      const out = lines.slice(0, T.start - 1).concat(lines.slice(T.end));
      const at = lineStart(out, Math.min(T.start, out.length));
      rewrite(prev, out.join('\n'), [at, at]);
    }

    // ----------------------------------------------- typing: Tab, Backspace
    function onTab(back) {
      const s = ed.getSelection();
      if (isMd() && ed.getSelections().length === 1) {
        if (s.startLineNumber === s.endLineNumber && tableAt(s.startLineNumber) && tableTab(back)) return;
        if (listIndent(back)) return;
      }
      ed.trigger('keyboard', back ? 'outdent' : 'tab', null);
    }
    function indentCmd(back) {
      if (!isMd()) return;
      ed.focus();
      if (!listIndent(back)) ed.trigger('keyboard', back ? 'editor.action.outdentLines' : 'editor.action.indentLines', null);
    }
    // Backspace: an empty pair goes in one; at the start of an item's
    // words the marker goes (a nested item steps out first); at the start
    // of a quote's words, one level of > goes.
    const PAIRS = [['%% ', ' %%'], ['**', '**'], ['__', '__'], ['~~', '~~'], ['==', '=='], ['%%', '%%'], ['$$', '$$'], ['[[', ']]'],
      ['<u>', '</u>'], ['<sup>', '</sup>'], ['<sub>', '</sub>'], ['<kbd>', '</kbd>']];
    const deleteLeft = () => ed.trigger('keyboard', 'deleteLeft', null);
    function emptyPairAt(line, col, at) {
      const before = line.slice(0, col), after = line.slice(col);
      if (pairAt && pairAt.at === at && before.endsWith(pairAt.open) && after.startsWith(pairAt.close)) return [pairAt.open, pairAt.close];
      const pair = PAIRS.find(([o, c]) => before.endsWith(o) && after.startsWith(c));
      if (!pair) return null;
      // Not inside a longer run of one character — a ===== underline, a
      // **** or ____ divider — where Backspace takes one.
      const ch = pair[0][0];
      if (pair[0] === pair[1] && /^(.)\1+$/.test(pair[0]) && (before[before.length - pair[0].length - 1] === ch
        || after[pair[1].length] === ch || !line.slice(quoteEnd(line)).split(ch).join('').trim())) return null;
      // Not when those are the end of one span and the start of the next.
      if (Core.inline(line).some((x) => x.close[1] === col || x.open[0] === col)) return null;
      return pair;
    }
    function onBackspace() {
      const sels = ed.getSelections();
      if (!isMd() || sels.length !== 1 || !sels[0].isEmpty()) return deleteLeft();
      const p = sels[0].getPosition(), n = p.lineNumber, col = p.column - 1;
      if (col === 0) return deleteLeft();
      const line = M().getLineContent(n), at = offAt(p);
      const pair = emptyPairAt(line, col, at);
      if (pair && !inCode(n)) {
        pairAt = null;
        const a = at - pair[0].length;
        return commit([{ from: a, to: at + pair[1].length, insert: '' }], [a, a]);
      }
      if (!/^\s*(?:>|[-*+][ \t]|\d{1,9}[.)][ \t])/.test(line) || inCode(n)) return deleteLeft();
      const li = Core.listInfo(line);
      if (li && col === li.contentStart) {
        if (li.markerStart > li.quoteEnd && listIndent(true)) return;
        return unlistItem(n, line, li);
      }
      const q = quoteEnd(line);
      if (!li && q > 0 && col === q) {
        const k = line.lastIndexOf('>', q - 1), ls = offAt({ lineNumber: n, column: 1 });
        return commit([{ from: ls + k, to: ls + q, insert: '' }], [ls + k, ls + k]);
      }
      deleteLeft();
    }
    // The marker of the item on line n goes: its words are a paragraph of
    // their own, with a blank line between them and words above (else
    // Markdown reads them as more of the item above: a lazy line) and the
    // list below (whose 2. would read as more of the paragraph). A numbered
    // list below goes on from the item's number.
    function unlistItem(n, line, li) {
      const prev = M().getValue(), lines = prev.split('\n'), ls = offAt({ lineNumber: n, column: 1 });
      const sep = line.slice(0, li.quoteEnd).replace(/\s+$/, '');
      const up = filled(lines[n - 2]) ? 1 : 0, down = filled(lines[n]) && Core.listInfo(lines[n]) ? 1 : 0;
      const out = (up ? [sep] : []).concat([line.slice(0, li.quoteEnd) + line.slice(li.contentStart)], down ? [sep] : []);
      const at = ls + (up ? sep.length + 1 : 0) + li.quoteEnd, renum = [n + up];
      const k = keepNumber(lines, n, n, out);
      if (k) renum.unshift(k);
      rewrite(prev, lines.slice(0, n - 1).concat(out, lines.slice(n)).join('\n'), [at, at], renum);
    }

    // ⌃⇧↑ / ⌃⇧↓: the selected lines move, and the list is renumbered.
    // Diffed by line: the lines that stay put are the ones holding marks
    // (the line passed over moves round them, when it has none); the marks
    // on the lines that do move go with them (Pad.moveMarks).
    function moveLines(down) {
      if (!isMd()) return;
      ed.focus();
      // Several cursors: the editor's own move, every cursor's lines.
      if (ed.getSelections().length > 1) { ed.trigger('keyboard', down ? 'editor.action.moveLinesDownAction' : 'editor.action.moveLinesUpAction', null); return; }
      const prev = M().getValue(), lines = prev.split('\n');
      const [s, e] = selLines();
      if (down ? e >= lines.length : s <= 1) return;
      const block = lines.slice(s - 1, e);
      const out = down ? lines.slice(0, s - 1).concat([lines[e]], block, lines.slice(e + 1))
        : lines.slice(0, s - 2).concat(block, [lines[s - 2]], lines.slice(e));
      const d = down ? 1 : -1, sel = ed.getSelection();
      // lo..hi: the lines that change places. A numbered list that starts
      // in them keeps its first number: the item first now takes it.
      const lo = down ? s : s - 1, hi = down ? e + 1 : e, renum = [];
      const heads = new Set();
      for (let k = lo; k <= hi; k++) { const f = listHead(lines, k); if (f >= lo) heads.add(f); }
      heads.forEach((f) => {
        const h = numbered(lines[f - 1]);
        for (let j = lo; j <= hi; j++) if (sameList(numbered(out[j - 1]), h)) { renum.push([j, h.n]); break; }
      });
      renum.push(s + d, down ? s : e);
      const o = (ln, col) => lineStart(out, ln) + Math.min(col - 1, out[ln - 1].length);
      const passed = down ? e + 1 : s - 1;
      const to = (n) => (n >= s && n <= e ? n + d : n === passed ? (down ? s : e) : 0);
      moveMarks(lineMover(lines, renumbered(out.join('\n'), renum).split('\n'), to), () => rewrite(prev, out.join('\n'),
        [o(sel.selectionStartLineNumber + d, sel.selectionStartColumn), o(sel.positionLineNumber + d, sel.positionColumn)], renum, true));
      ed.revealLine(sel.positionLineNumber + d);
    }

    // Typing ``` : the third backtick is not paired again (that would make
    // ````), and the list of languages comes up. And the backtick that
    // closes `code`, typed after its last word: one, not a pair (Monaco
    // pairs it, as it does not after a word only for quotes, and the second
    // would open another span over the rest of the line).
    dom.addEventListener('keydown', (e) => {
      if (e.key !== '`' || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || !isMd() || !ed.hasTextFocus()) return;
      const sels = ed.getSelections();
      if (sels.length !== 1 || !sels[0].isEmpty()) return;
      const p = sels[0].getPosition(), line = M().getLineContent(p.lineNumber);
      const before = line.slice(0, p.column - 1), after = line.slice(p.column - 1);
      const fence = /^\s*(?:>\s?)*\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)?``$/.test(before) && !after.trim();
      if (!fence && !(/\S$/.test(before) && after[0] !== '`' && !inCode(p.lineNumber) && openTick(before))) return;
      e.preventDefault(); e.stopPropagation();
      const at = offAt(p);
      ed.executeEdits('keyboard', [{ range: rangeOf(at, at), text: '`' }], () => [selOf(at + 1, at + 1)]);
      const L = fence && lineInfo(p.lineNumber);
      if (L && L.kind === 'fence' && L.open) suggestSoon();
    }, true);

    // ------------------------------------------------- suggestions & slash
    const KIND = monaco.languages.CompletionItemKind;
    const kindOf = (d) => {
      const id = d.id || '';
      if (d.menu === 'more') return KIND.Event;
      if (/table|toc/i.test(id)) return KIND.Struct;
      if (/image/.test(id)) return KIND.File;
      if (/noteLink|embed|link|footnote/i.test(id)) return KIND.Reference;
      if (/date|time/.test(id)) return KIND.Value;
      if (/\.h\d|normal/.test(id)) return KIND.Text;
      if (/bullet|number|task|indent|outdent/i.test(id)) return KIND.Enum;
      if (d.menu === 'format') return KIND.Keyword;
      return KIND.Snippet;
    };
    // What the slash menu offers first, before anything is typed.
    const FIRST = ['ed.h1', 'ed.h2', 'ed.h3', 'ed.bullet', 'ed.number', 'ed.task', 'ed.table', 'ed.codeBlock', 'ed.quote', 'ed.callout',
      'ed.divider', 'ed.image', 'ed.noteLink', 'ed.linkIns', 'ed.date', 'ed.math', 'ed.diagram', 'ed.footnote', 'ed.toc', 'ed.template',
      'ed.embed', 'ed.time', 'ed.comment'];
    const usable = (d) => (d.when === 'md' ? Pad.isMarkdown() : d.when === 'prose' ? Pad.isProse() : true);
    const titleOf = (d) => { try { return typeof d.title === 'function' ? d.title() : d.label; } catch (e) { return d.label; } };
    const shown = (d) => { if (d.edHidden || !d.visible) return true; try { return !!d.visible(); } catch (e) { return false; } };
    // Commands that do something away from the words (a dialog, a
    // download, the clipboard, another note) are not in the slash menu,
    // where Enter after a short word could run one.
    const NOT_SLASH = new Set(['print', 'copyRich', 'copyMd', 'exportMd', 'exportHtml', 'import', 'history', 'quickOpen', 'today', 'fromTemplate']);
    // Small words, and numbers: in a command's name they only join (Print
    // or save, Table of contents); typed after a slash they are prose
    // ("and /or", "1 /2"), so they start no command.
    const STOP = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'if', 'in', 'is', 'it', 'me', 'of', 'on', 'or', 'so', 'the', 'to', 'vs']);
    const weak = (w) => STOP.has(w) || /^\d+$/.test(w);
    let slashHeld = null;          // a /word held back as prose: { n, at } — its slash
    // Commands that make or change whole blocks (a heading, a list, a code
    // block…), not words in a line.
    const BLOCK_CMDS = new Set(['ed.toc', 'ed.template', 'ed.embed']);
    const blockCmd = (d) => (d.menu === 'format' && (d.section === 'para' || d.section === 'lists'))
      || (d.menu === 'insert' && (d.section === 'blocks' || BLOCK_CMDS.has(d.id)));
    // range: what the pick takes away (the /word). wide: { range, ws } —
    // that and the spaces before it (ws), taken away by a block command
    // (they would be left at the end of the line) and put back by the
    // others; one range for all, so they sort as they would without.
    // inTable: in a table's row, where blocks do not go.
    function slashItems(range, wide, inTable) {
      const seen = new Set();
      return Pad.commands().filter((d) => ['insert', 'format', 'more'].includes(d.menu) && d.slash !== false && !NOT_SLASH.has(d.id) && usable(d) && shown(d))
        .filter((d) => !(inTable && blockCmd(d)))
        .filter((d) => { const t = titleOf(d); if (seen.has(t)) return false; seen.add(t); return true; })
        .map((d, i) => {
          const f = FIRST.indexOf(d.id), t = titleOf(d);
          const group = f >= 0 ? 0 : d.menu === 'insert' ? 1 : d.menu === 'format' ? 2 : 3;
          return {
            label: t, kind: kindOf(d), detail: d.kbd || '', insertText: wide && !blockCmd(d) ? wide.ws : '', range: wide ? wide.range : range,
            words: t + ' ' + (d.alias || ''), title: t,
            filterText: '/' + (t + ' ' + (d.alias || '')).toLowerCase(),
            sortText: group + String(f >= 0 ? f : i).padStart(3, '0'),
            command: { id: RUN, title: t, arguments: [d.id] },
          };
        });
    }
    const LANGS = [['', 'no language', 'none plain'], ['js', 'JavaScript', 'javascript'], ['ts', 'TypeScript', 'typescript'],
      ['python', 'Python', 'py'], ['bash', 'Shell', 'sh zsh shell console'], ['json', 'JSON', ''], ['go', 'Go', 'golang'], ['sql', 'SQL', ''],
      ['html', 'HTML', ''], ['css', 'CSS', 'scss'], ['yaml', 'YAML', 'yml'], ['java', 'Java', ''], ['kotlin', 'Kotlin', 'kt'],
      ['swift', 'Swift', ''], ['rust', 'Rust', 'rs'], ['c', 'C', ''], ['cpp', 'C++', 'c++ cplusplus'], ['csharp', 'C#', 'cs dotnet'],
      ['php', 'PHP', ''], ['ruby', 'Ruby', 'rb'], ['jsx', 'JSX', 'react'], ['tsx', 'TSX', 'react'], ['dockerfile', 'Dockerfile', 'docker'],
      ['graphql', 'GraphQL', 'gql'], ['xml', 'XML', 'svg'], ['markdown', 'Markdown', 'md'], ['diff', 'Diff', 'patch'], ['toml', 'TOML', ''],
      ['ini', 'INI', 'conf'], ['proto', 'Protocol Buffers', 'protobuf'], ['mermaid', 'Mermaid diagram', 'diagram chart flow'],
      ['math', 'Math (TeX)', 'latex tex katex'], ['text', 'Plain text', 'plaintext txt']];
    const noteList = () => {
      const cur = Pad.doc();
      return Pad.docs().filter((d) => !cur || d.id !== cur.id).slice()
        .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    };
    const outlines = new Map();       // doc id → { at, hs }: another note's headings, fetched once
    async function headingsOf(doc) {
      const got = outlines.get(doc.id);
      if (got && got.at === doc.updatedAt) return got.hs;
      const r = await Pad.api('GET', '/api/documents/' + encodeURIComponent(doc.id));
      const hs = r.code === 200 && r.body.document ? Core.outline(String(r.body.document.content || '')) : [];
      outlines.set(doc.id, { at: doc.updatedAt, hs });
      return hs;
    }
    const linkText = (s) => String(s).replace(/[#|^:%[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
    // Typing in `code` not closed yet: a backtick before the caret that no
    // code span (or backslash) accounts for.
    const openTick = (before) => {
      let s = before;
      for (const x of Core.inline(before).filter((y) => y.type === 'code' || y.type === 'escape')) s = s.slice(0, x.from) + ' '.repeat(x.to - x.from) + s.slice(x.to);
      return s.includes('`');
    };
    // Words, not code, math, a link's url or an HTML tag.
    const proseHere = (n, col, line) => !inCode(n) && !spansAt(line, col, ['code', 'math', 'autolink', 'link', 'image', 'html', 'comment', 'wikilink', 'embed']).length;
    async function provide(model, position) {
      if (model !== M() || !isMd()) return null;
      const n = position.lineNumber, col = position.column - 1;
      const line = model.getLineContent(n), before = line.slice(0, col);
      const R = (from) => new monaco.Range(n, from + 1, n, position.column);
      let m;
      // ```lang — only where a fence opens.
      if ((m = /^(\s*(?:>\s?)*\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)?)(`{3,}|~{3,})([\w+#.-]*)$/.exec(before))) {
        const L = lineInfo(n);
        if (!L || L.kind !== 'fence' || !L.open) return null;
        return {
          suggestions: LANGS.map(([id, name, alias], i) => ({
            label: id || name, detail: id ? name : '', kind: id ? KIND.Module : KIND.Text, insertText: id,
            range: R(m[1].length + m[2].length), filterText: id ? id + ' ' + alias : alias, sortText: String(i).padStart(3, '0'),
            command: { id: AFTER, title: '', arguments: ['fence'] },
          })),
        };
      }
      if (inCode(n)) return null;
      // > [!type
      if ((m = /^\s*(?:>\s*)+\[!([\w-]*)$/.exec(before))) {
        return {
          suggestions: CALLOUTS.map(([id, name, alias], i) => ({
            label: id, detail: name + (alias ? ' · ' + alias.split(' ').join(', ') : ''), kind: KIND.EnumMember, insertText: id,
            range: R(col - m[1].length), filterText: id + ' ' + alias, sortText: String(i).padStart(3, '0'),
            command: { id: AFTER, title: '', arguments: ['callout'] },
          })),
        };
      }
      // [[Note#heading (or [[#heading in this note)
      if ((m = /(!?)\[\[([^[\]|#\n]*)#([^[\]|#\n]*)$/.exec(before))) {
        const target = m[2].trim(), d = target ? findDoc(target) : null;
        const hs = !target ? Core.outline(model.getValue()) : d ? await headingsOf(d) : [];
        return {
          suggestions: hs.map((h, i) => ({
            label: h.plain || h.text, detail: 'H' + h.level, kind: KIND.Field, insertText: linkText(h.plain || h.text),
            range: R(col - m[3].length), filterText: h.plain || h.text, sortText: String(i).padStart(4, '0'),
            command: { id: AFTER, title: '', arguments: ['link'] },
          })),
        };
      }
      // [[Note / ![[Note — a link already closed further on keeps its own
      // |words; a new one gets the title as its words when the name cannot
      // hold it.
      if ((m = /(!?)\[\[([^[\]|#^\n]*)$/.exec(before))) {
        const rest = line.slice(col), closed = !rest.startsWith(']]') && /^[^[\]\n]*\]\]/.test(rest);
        return {
          suggestions: noteList().map((d, i) => ({
            label: d.title || 'Untitled', detail: d.folder ? d.folder.split('/').join(' › ') : '', kind: m[1] ? KIND.Module : KIND.File,
            insertText: closed || m[1] ? linkName(d.title || 'Untitled') || 'Untitled' : linkTo(d.title), range: R(col - m[2].length), filterText: d.title || 'Untitled',
            sortText: String(i).padStart(5, '0'), command: { id: AFTER, title: '', arguments: ['link'] },
          })),
        };
      }
      if (!proseHere(n, col, line) || openTick(before)) return null;
      // /slash, at a line's start or after a space (not in a path or a
      // URL) — and on over spaces while it still names a command
      // ("/heading 2", "/code block").
      if ((m = SLASH.exec(before))) {
        const q = m[2].toLowerCase(), words = q.split(/\s+/).filter(Boolean);
        if (words.length && weak(words[0])) { if (words.length === 1 && !/\s$/.test(q)) slashHeld = { n, at: col - m[2].length - 1 }; return null; }
        const from = col - m[2].length - 1, sp = from - before.slice(0, from).replace(/[ \t]+$/, '').length;
        // The spaces before a block command's /word go with it — when it
        // ends the line and words come before them.
        const wide = sp && !line.slice(col).trim() && before.slice(0, from - sp).trim() ? { range: R(from - sp), ws: before.slice(from - sp, from) } : null;
        const items = slashItems(R(from), wide, lineInfo(n) && lineInfo(n).kind === 'table');
        if (!/\s/.test(m[2])) return wordMatches(items, m[2], weak);
        const keep = items.filter((it) => inOrder(wordsOf(it.title), words));
        keep.forEach((it) => { delete it.words; delete it.title; });
        return { suggestions: keep, incomplete: true };
      }
      // @today, @tomorrow, @a note. The days only once what is typed can
      // be nothing else ("@tom" may be Tom; "@tomo" is tomorrow).
      if ((m = /(^|\s)@([^\s@]*)$/.exec(before))) {
        const r = R(col - m[2].length - 1), now = new Date(), q = m[2].toLowerCase();
        const days = [['today', fmtDate(now)], ['tomorrow', fmtDate(dayFrom(1))], ['yesterday', fmtDate(dayFrom(-1))], ['now', fmtDate(now) + ', ' + fmtTime(now)]]
          .filter(([k]) => dayFits(q, k));
        const out = days.map(([k, v], i) => ({ label: k, detail: v, kind: KIND.Value, insertText: v, range: r, filterText: '@' + k, sortText: '0' + i }));
        noteList().forEach((d, i) => out.push({
          label: d.title || 'Untitled', detail: 'link to note', kind: KIND.File, insertText: '[[' + linkTo(d.title) + ']]',
          range: r, filterText: '@' + (d.title || 'Untitled'), sortText: '1' + String(i).padStart(5, '0'), words: d.title || '',
        }));
        return wordMatches(out, m[2]);
      }
      // :emoji, once two letters follow the colon
      if ((m = /(^|\s):([a-z0-9_+-]{2,})$/i.exec(before))) {
        const r = R(col - m[2].length - 1);
        return wordMatches(EMOJI.map(([e, name, kw], i) => ({
          label: e + '  ' + name.replace(/_/g, ' '), kind: KIND.Text, insertText: e, range: r,
          filterText: ':' + name + ' ' + kw, sortText: String(i).padStart(4, '0'),
          words: [name].concat(name.split('_'), kw.split(' ')),
        })), m[2]);
      }
      return null;
    }
    // Only what the typed letters start a word of. Monaco's own match is
    // looser (/ta would keep Italic, Date and Callout, and Enter would take
    // the first); these lists are asked for again at each letter
    // (incomplete), so with nothing left they close and Enter is a new line.
    const wordsOf = (w) => (Array.isArray(w) ? w.map((x) => String(x).toLowerCase()) : String(w || '').toLowerCase().split(/[^\p{L}\p{N}_+#]+/u)).filter(Boolean);
    function wordMatches(items, query, skip) {
      const q = String(query || '').toLowerCase();
      const keep = items.filter((it) => !q || wordsOf(it.words != null ? it.words : it.label).some((w) => w.startsWith(q) && !(skip && skip(w))));
      keep.forEach((it) => { delete it.words; delete it.title; });
      return { suggestions: keep, incomplete: true };
    }
    // Each typed word starts one of a name's words, in order ("head 2" →
    // Heading 2); the first not a small one.
    function inOrder(names, typed) {
      let j = 0;
      for (let i = 0; i < typed.length; i++) {
        while (j < names.length && !(names[j].startsWith(typed[i]) && !(i === 0 && weak(names[j])))) j++;
        if (j >= names.length) return false;
        j++;
      }
      return true;
    }
    // The @ menu's days, for what is typed after the @.
    const DAYS = ['today', 'tomorrow', 'yesterday', 'now'];
    const dayFits = (q, k) => !q || q === k || (k !== 'now' && q.length >= 4 && k.startsWith(q));
    // A /query at the end of what is before the caret; it may go on over
    // spaces (at most 40 letters).
    const SLASH = /(^|\s)\/((?:[^\s/][^/\n]{0,39})?)$/;
    monaco.languages.registerCompletionItemProvider('markdown', {
      triggerCharacters: ['/', '[', '@', '`', '~', '!', '#'],
      provideCompletionItems: async (model, position) => {
        try { return (await provide(model, position)) || { suggestions: [] }; } catch (e) { console.error('[edit] suggest', e); return { suggestions: [] }; }
      },
    });
    // A command picked from the slash menu runs once its /word is gone.
    monaco.editor.registerCommand(RUN, (acc, id) => {
      const d = Pad.commands().find((x) => x.id === id);
      if (d) setTimeout(() => { try { d.run(); } catch (e) { console.error('[edit] ' + id, e); } }, 0);
    });
    // After a pick: past the ]] of a link, out of a callout's [!type], into
    // the code block.
    monaco.editor.registerCommand(AFTER, (acc, what) => {
      const p = ed.getPosition(), m = M(), line = m.getLineContent(p.lineNumber), at = offAt(p), rest = line.slice(p.column - 1);
      if (what === 'link' || what === 'callout') {
        const close = what === 'link' ? ']]' : ']';
        if (rest.startsWith(close)) ed.setPosition(posAt(at + close.length));
        // A link that has its ]] already, after a #heading or |words: as it is.
        else if (what === 'link' && /^[^[\]\n]*\]\]/.test(rest)) return;
        else commit([{ from: at, to: at, insert: close }], [at + close.length, at + close.length]);
      } else if (what === 'fence') {
        const L = lineInfo(p.lineNumber), f = L && L.kind === 'fence' ? scan().fences[L.fence] : null;
        if (f && !f.closed) closeFence(p.lineNumber, line, f);
        else if (f && f.end > p.lineNumber) ed.setPosition({ lineNumber: p.lineNumber + 1, column: m.getLineMaxColumn(p.lineNumber + 1) });
      }
    });
    // The emoji list comes up by itself once two letters follow a colon.
    const suggestOpen = () => !!dom.querySelector('.suggest-widget.visible');
    ed.onDidChangeModelContent((e) => {
      if (pairAt && !(ed.getPosition() && offAt(ed.getPosition()) === pairAt.at)) pairAt = null;
      if (!isMd() || e.isUndoing || e.isRedoing || e.isFlush || e.changes.length !== 1) return;
      const ch = e.changes[0];
      if (ch.text.length !== 1 || ch.rangeLength || !/[a-z0-9_+-]/i.test(ch.text)) return;
      setTimeout(() => {
        const p = ed.getPosition();
        if (!p) return;
        const line = M().getLineContent(p.lineNumber), before = line.slice(0, p.column - 1);
        const go = () => ed.trigger('edit', 'editor.action.triggerSuggest', { auto: true });
        // A word begun after a space in a /query ("/heading 2"): the editor
        // keeps the list it had for "/heading" (or is still asking for it) —
        // it is asked for again (its own trigger does nothing while the list
        // shows). With nothing that fits, no list.
        const q = SLASH.exec(before);
        if (q && /\s/.test(q[2])) {
          const sc = ed.getContribution('editor.contrib.suggestController');
          if (sc && sc.model && sc.model.trigger) sc.model.trigger({ auto: true, retrigger: true });
          else if (sc && sc.triggerSuggest) { ed.trigger('edit', 'hideSuggestWidget'); sc.triggerSuggest(undefined, true); }
          return;
        }
        if (suggestOpen()) return;
        if (/(^|\s):[a-z0-9_+-]{2}$/i.test(before) && proseHere(p.lineNumber, p.column - 1, line)) go();
        // @tomo, @toda, @now: the list again (it shut at "@to", which may
        // be a name), now that a day is what is meant.
        const d = /(^|\s)@([a-z]+)$/i.exec(before);
        if (d && DAYS.some((k) => dayFits(d[2].toLowerCase(), k)) && proseHere(p.lineNumber, p.column - 1, line)) go();
        // A /word held back (/to) that goes on into a command's name (/toc):
        // the menu again.
        const m = slashHeld && slashHeld.n === p.lineNumber && /(^|\s)\/([^\s/]*)$/.exec(before);
        if (m && before.length - m[2].length - 1 === slashHeld.at && !weak(m[2].toLowerCase())) { slashHeld = null; go(); }
      }, 0);
    });

    // ----------------------------------------------------- paste and drop
    const MAX_IMAGE = 10 * 1024 * 1024;
    const OK_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/avif']);
    const imageFiles = (dt) => [...((dt && dt.files) || [])].filter((f) => /^image\//.test(f.type));
    const b64 = (blob) => new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
      r.onerror = () => rej(r.error);
      r.readAsDataURL(blob);
    });
    // A picture the server does not take (BMP, TIFF…) goes up as a PNG.
    async function asPng(file) {
      try {
        const bmp = await createImageBitmap(file);
        const cv = document.createElement('canvas');
        cv.width = bmp.width; cv.height = bmp.height;
        cv.getContext('2d').drawImage(bmp, 0, 0);
        return await new Promise((r) => cv.toBlob(r, 'image/png'));
      } catch (e) { return null; }
    }
    // A picture's words: its file's name — not a clipboard's "image.png".
    const altOf = (f) => {
      const n = String((f && f.name) || '').replace(/\.[^.]*$/, '').replace(/[[\]|\\\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
      return !n || /^(image|img|pasted|clipboard|untitled|blob|file)([ _-]?\d+)?$/i.test(n) ? 'image' : n.slice(0, 80);
    };
    // Upload pictures and put ![](url) where the caret was. That spot is
    // tracked (with a quiet "Uploading image…" there), so typing meanwhile
    // does not move it.
    async function uploadImages(files, at) {
      const big = files.filter((f) => f.size > MAX_IMAGE);
      if (big.length) toast(big.length === 1 ? 'That image is over 10 MB, too big to add' : big.length + ' images are over 10 MB, too big to add');
      const ok = files.filter((f) => f.size <= MAX_IMAGE);
      if (!ok.length) return;
      const model = M(), p = posAt(at);
      const label = ok.length > 1 ? 'Uploading ' + ok.length + ' images…' : 'Uploading image…';
      const [mark] = model.deltaDecorations([], [{
        range: new monaco.Range(p.lineNumber, p.column, p.lineNumber, p.column),
        // What you type meanwhile goes after the picture's spot, and the
        // marker stays at the front of it, where the picture will be.
        options: { description: 'ed-upload', stickiness: monaco.editor.TrackedRangeStickiness.GrowsOnlyWhenTypingBefore,
          beforeContentClassName: 'ed-uploading' + (ok.length > 1 ? ' ed-uploading-many' : '') },
      }]);
      const statusEl = document.getElementById('statusText'), was = statusEl ? statusEl.textContent : '';
      Pad.status(label, 'saving');
      const urls = [];
      let doc = null;
      try { doc = await Pad.ensureDoc(); } catch (e) { doc = null; }
      if (doc) {
        for (const f of ok) {
          let blob = f, type = f.type;
          if (!OK_TYPES.has(type)) {
            blob = await asPng(f); type = 'image/png';
            if (!blob) { toast('That kind of picture cannot be added: try PNG, JPEG, GIF or WebP'); continue; }
          }
          try {
            const r = await Pad.api('POST', '/api/assets?doc=' + encodeURIComponent(doc.id), { type, data: await b64(blob) });
            if (r.code === 201 && r.body && r.body.url) urls.push({ url: r.body.url, alt: altOf(f) });
            else toast(r.code === 413 ? 'That image is too big to add' : 'Could not add the image' + (r.body && r.body.error ? ': ' + r.body.error : ''));
          } catch (e) { toast('Could not add the image — is Task Notes running?'); }
        }
      } else toast('Could not save the note, so the image has nowhere to go');
      const range = model.isDisposed() ? null : model.getDecorationRange(mark);
      if (!model.isDisposed()) model.deltaDecorations([mark], []);
      const still = doc && Pad.doc() && Pad.doc().id === doc.id && M() === model && range;
      if (urls.length && still) {
        // On a line of its own, the caret on the line after it (in a list
        // item or a quote, still in it); in a table cell, in the cell.
        const pos = range.getStartPosition(), o = offAt(pos), line = model.getLineContent(pos.lineNumber), col = pos.column - 1;
        const pics = urls.map((u) => '![' + u.alt + '](' + u.url + ')');
        let from = o, to = o, text;
        if (tableAt(pos.lineNumber)) text = pics.join(' ');
        else {
          const k = contOf(line, col), cont = k ? k.cont : '', before = line.slice(k ? k.head : 0, col), after = line.slice(col);
          if (before.trim()) from -= before.length - before.replace(/[ \t]+$/, '').length;
          to += after.length - after.replace(/^[ \t]+/, '').length;
          text = (before.trim() ? '\n' + cont : '') + pics.join('\n' + cont);
          // (An empty line after it already: the caret goes there.)
          const next = pos.lineNumber < model.getLineCount() ? model.getLineContent(pos.lineNumber + 1) : null;
          if (!k && !after.trim() && next !== null && !next.trim()) {
            commit([{ from, to, insert: text }], [from + text.length + 1, from + text.length + 1]);
            return;
          }
          text += '\n' + cont;
        }
        commit([{ from, to, insert: text }], [from + text.length, from + text.length]);
      } else if (urls.length) toast('The image was saved, but the note changed meanwhile');
      if (!urls.length) Pad.status(was && was !== label ? was : 'Saved on this Mac');
    }

    // Does a paste carry words of its own, beside its pictures? A file
    // copied in Finder brings just its name (or a file:// address).
    const IMG_NAME = /\.(png|jpe?g|gif|webp|avif|heic|heif|tiff?|bmp|svg|ico)$/i;
    function pastedWords(text, html, imgs) {
      const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.some((l) => !/^file:\/\//i.test(l) && !imgs.some((f) => f.name === l) && !(IMG_NAME.test(l) && l.length < 260))) return true;
      if (!html) return false;
      try {
        const d = new DOMParser().parseFromString(html, 'text/html');
        d.querySelectorAll('script, style, title, head').forEach((x) => x.remove());
        return !!(d.body && d.body.textContent.trim());
      } catch (err) { return false; }
    }
    // Paste in a Markdown note: pictures are uploaded; a URL over selected
    // words links them; formatted text (not Monaco's own) becomes Markdown.
    // Code blocks get the plain text, always. Several cursors: Monaco's own
    // paste, a line to each.
    // (Only into the text: the find box sits inside the editor too.)
    function onPaste(e) {
      if (!isMd() || !e.clipboardData || !ed.hasTextFocus()) return;
      const dt = e.clipboardData, types = [...dt.types];
      const s = ed.getSelection(), code = inCode(s.startLineNumber) || inCode(s.endLineNumber);
      const html = types.includes('text/html') ? dt.getData('text/html') : '';
      const text = dt.getData('text/plain');
      const imgs = imageFiles(dt);
      if (ed.getSelections().length > 1 && !imgs.length) return;
      // Pictures, when that is all there is. Spreadsheet cells and Word or
      // Pages paragraphs come with a picture of themselves: their words win.
      if (imgs.length && !pastedWords(text, html, imgs)) {
        e.preventDefault(); e.stopPropagation();
        uploadImages(imgs, offAt(s.getStartPosition()));
        return;
      }
      if (code) return;
      if (!s.isEmpty() && s.startLineNumber === s.endLineNumber && URL_RE.test(text.trim())) {
        const n = s.startLineNumber, line = M().getLineContent(n), a0 = s.startColumn - 1, b0 = s.endColumn - 1;
        const words = line.slice(a0, b0), url = HtmlToMd.url(text.trim()), ls = offAt({ lineNumber: n, column: 1 });
        // Over a link's own words: the link goes to the new address (as in
        // Google Docs), words and marks as they are.
        const link = Core.inline(line).find((x) => x.type === 'link' && x.inner[0] === a0 && x.inner[1] === b0);
        const u = link && link.data.url ? line.indexOf(link.data.url, link.close[0] + 2) : -1;
        if (link && u >= 0 && u < link.close[1]) {
          e.preventDefault(); e.stopPropagation();
          commit([{ from: ls + u, to: ls + u + link.data.url.length, insert: url }], [ls + a0, ls + b0]);
          return;
        }
        // Words in a sentence only: not inside a link, its address, code or math.
        if (!/[[\]]/.test(words) && !URL_RE.test(words.trim()) && proseHere(n, a0, line) && proseHere(n, b0, line)) {
          e.preventDefault(); e.stopPropagation();
          const a = ls + a0, b = ls + b0;
          commit([{ from: a, to: a, insert: '[' }, { from: b, to: b, insert: '](' + url + ')' }], [b + 3 + url.length, b + 3 + url.length]);
          return;
        }
      }
      if (!html || types.includes('vscode-editor-data') || types.includes('application/vnd.code.copymetadata')) return;
      // Into a table cell: the words on one line, as a cell holds them, a |
      // in them escaped (else it makes a column).
      const cell = s.startLineNumber === s.endLineNumber && !!tableAt(s.startLineNumber);
      let res;
      try { res = HtmlToMd(html, cell ? { cell: true } : null); } catch (err) { console.error('[edit] paste', err); return; }
      if (!res.rich || !res.md) return;
      e.preventDefault(); e.stopPropagation();
      let md = res.md;
      if (cell) {
        md = md.replace(/\s*\n\s*/g, ' ').replace(/\\[\s\S]|\|/g, (x) => (x === '|' ? '\\|' : x));
        ed.trigger('keyboard', 'paste', { text: md, pasteOnNewLine: false, multicursorText: null, mode: null });
        return;
      }
      const p = s.getStartPosition(), line = M().getLineContent(p.lineNumber), before = line.slice(0, p.column - 1);
      const blocky = /^(#{1,6} |[-+*] |\d+[.)] |> |\||```|---)/.test(md);
      // Into an empty item or quote line ("- |", "> |"): the blocks take
      // the marker's place, each line keeping its quote and indent.
      if (blocky && s.isEmpty() && !line.slice(p.column - 1).trim()) {
        const li = Core.listInfo(before + 'x'), q = quoteEnd(before);
        if (li ? li.contentStart === before.length : q > 0 && q === before.length) {
          e.preventDefault(); e.stopPropagation();
          const keep = before.slice(0, li ? li.markerStart : q), bare = keep.replace(/\s+$/, '');
          const from = offAt({ lineNumber: p.lineNumber, column: 1 }) + keep.length;
          const text = md.split('\n').map((l, k) => (!k ? l : l ? keep + l : bare)).join('\n');
          commit([{ from, to: from - keep.length + line.length, insert: text }], [from + text.length, from + text.length]);
          return;
        }
      }
      // Blocks go on lines of their own: a blank line between them and words
      // before the caret, and between them (or more than one line) and words
      // after it — else those words join the last line (a code block that
      // never closes, a heading that takes the rest of the sentence). In a
      // list item or a quote, the lines after the first keep its indent or
      // its > marks, so they stay in it.
      const end = s.getEndPosition(), after = M().getLineContent(end.lineNumber).slice(end.column - 1);
      const k0 = contOf(line, p.column - 1);
      const words = before.slice(k0 ? k0.head : 0).trim();
      // A list pasted into an item, after its words with none after them
      // or before its words: its items are that item's neighbours.
      const list = k0 && k0.item != null && /^([-+*]|\d+[.)]) /.test(md);
      const items = list && words && !after.trim(), lead = list && !words && after.trim() && s.isEmpty();
      const cont = !k0 ? null : items || lead ? k0.item : k0.cont, bare = cont == null ? '' : cont.replace(/\s+$/, '');
      let a = offAt(p), b = offAt(end), pre = '', post = '';
      if (words && blocky) { pre = items ? '\n' : '\n\n'; a -= before.length - before.replace(/[ \t]+$/, '').length; }
      if (after.trim() && (blocky || md.includes('\n'))) { post = '\n\n'; b += after.length - after.replace(/^[ \t]+/, '').length; }
      const lines = (pre + md).split('\n');
      let body = cont == null ? lines.join('\n') : lines.map((l, k) => (!k ? l : l ? cont + l : bare)).join('\n');
      let tail = !post ? '' : cont == null ? '\n\n' : '\n' + bare + '\n' + cont;
      // (Before its words: the list takes the marker's place, and the words
      // go on in an item of their own after it.)
      if (lead) { a -= before.length; body = k0.item + body; tail = '\n' + k0.item + k0.mark; }
      if (body === md && !tail) {
        ed.trigger('keyboard', 'paste', { text: md, pasteOnNewLine: false, multicursorText: null, mode: null });
        return;
      }
      if (!items && !lead) { commit([{ from: a, to: b, insert: body + tail }], [a + body.length, a + body.length]); return; }
      const prev = M().getValue();
      rewrite(prev, prev.slice(0, a) + body + tail + prev.slice(b), [a + body.length, a + body.length], [p.lineNumber, p.lineNumber + 1]);
    }
    // The caret at col of a list item's words, or a quote's: { head: where
    // its words start, cont: what a line in it starts with after a break,
    // item: what the item's own line starts with, before its marker; mark:
    // its marker (and box) }.
    function contOf(line, col) {
      const li = Core.listInfo(line);
      if (li) {
        if (col < li.contentStart) return null;
        const gap = (/^[ \t]{1,4}/.exec(line.slice(li.markerEnd)) || [' '])[0];
        return { head: li.contentStart, cont: line.slice(0, li.quoteEnd) + line.slice(li.quoteEnd, li.markerEnd).replace(/[^\t]/g, ' ') + gap,
          item: line.slice(0, li.markerStart), mark: line.slice(li.markerStart, li.contentStart) };
      }
      const q = quoteEnd(line);
      return q > 0 && col >= q ? { head: q, cont: line.slice(0, q) } : null;
    }
    dom.addEventListener('paste', onPaste, true);
    // ⇧⌘V: the clipboard's plain text, whatever else it holds.
    async function pastePlain() {
      if (!isMd()) return;
      ed.focus();
      let text;
      try { text = await navigator.clipboard.readText(); } catch (e) { text = null; }
      if (text == null) { toast('The clipboard could not be read here — try ⌥⇧⌘V'); return; }
      if (text) ed.trigger('keyboard', 'paste', { text, pasteOnNewLine: false, multicursorText: null, mode: null });
    }
    // Pictures dropped on the page go where they land.
    const hasImages = (dt) => !!dt && [...(dt.items || [])].some((it) => it.kind === 'file' && /^image\//.test(it.type));
    dom.addEventListener('dragover', (e) => {
      if (!isMd() || !hasImages(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }, true);
    dom.addEventListener('drop', (e) => {
      if (!isMd()) return;
      const imgs = imageFiles(e.dataTransfer);
      if (!imgs.length) return;
      e.preventDefault(); e.stopPropagation();
      const t = ed.getTargetAtClientPoint(e.clientX, e.clientY);
      const pos = (t && t.position) || ed.getPosition();
      ed.setPosition(pos); ed.focus();
      uploadImages(imgs, offAt(pos));
    }, true);
    // Insert → Image…: the system's file picker.
    let picker = null;
    function pickImage() {
      if (!isMd()) return;
      if (!picker) {
        picker = document.createElement('input');
        Object.assign(picker, { type: 'file', accept: 'image/*', multiple: true, hidden: true, className: 'ed-picker' });
        picker.addEventListener('change', () => {
          const files = [...picker.files];
          picker.value = '';
          ed.focus();
          if (files.length) uploadImages(files, offAt(ed.getSelection().getStartPosition()));
        });
        document.body.appendChild(picker);
      }
      picker.click();
    }

    // A copy that starts or ends inside a code block, math or the
    // frontmatter is closed round with that block's own fence, so it
    // renders as what it is, not as Markdown.
    function blockEnds(s) {
      const info = scan(), a = s.startLineNumber;
      let b = s.endLineNumber;
      if (b > a && s.endColumn === 1) b--;
      const fenceOf = (L) => info.fences[L.fence] || {};
      const inBlock = (list, n) => (list || []).find((x) => x.start < n && n <= x.end) || null;
      let pre = '', post = '';
      const A = info.lines[a - 1], B = info.lines[b - 1];
      if (A) {
        // (From a closing fence on, that is an empty block, then the rest.)
        if (A.kind === 'code' || (A.kind === 'fence' && (!A.open || s.startColumn > 1))) { const f = fenceOf(A); pre = (f.marker || '```') + (f.info || f.lang || '') + '\n'; }
        else if (A.kind === 'math' || (A.kind === 'mathfence' && inBlock(info.mathBlocks, a))) pre = '$$\n';
        else if (A.kind === 'front' && a > 1) pre = '---\n';
        else if (A.kind === 'comment' && inBlock(info.comments, a)) pre = '%%\n';
      }
      if (B) {
        if (B.kind === 'code' || (B.kind === 'fence' && B.open)) post = '\n' + (fenceOf(B).marker || '```');
        else if (B.kind === 'math' || (B.kind === 'mathfence' && !inBlock(info.mathBlocks, b))) post = '\n$$';
        else if (B.kind === 'front' && info.frontmatter && b < info.frontmatter.end) post = '\n---';
        else if (B.kind === 'comment' && (info.comments || []).some((x) => x.start <= b && b < x.end)) post = '\n%%';
      }
      return { pre, post };
    }
    // Copy and cut: the Markdown, rendered, beside the plain text — so it
    // pastes formatted into Mail, Google Docs or Slack.
    function onCopy(e) {
      if (!isMd() || !window.MdRender || !e.clipboardData || !ed.hasTextFocus()) return;
      const dt = e.clipboardData, s = ed.getSelection(), m = M();
      let text = '';
      try { text = dt.getData('text/plain'); } catch (err) { text = ''; }
      if (!text && e.type === 'copy') text = s.isEmpty() ? m.getLineContent(s.startLineNumber) + '\n' : m.getValueInRange(s);
      if (!text || !text.trim()) return;
      // Several cursors: plain text only when any of them is in code.
      const sels = ed.getSelections();
      if (sels.length > 1 && sels.some((x) => inCode(x.startLineNumber) || inCode(x.endLineNumber))) return;
      const ends = sels.length > 1 ? { pre: '', post: '' } : blockEnds(s);
      let marks;
      if (e.type === 'copy' && !s.isEmpty() && m.getValueInRange(s) === text) {
        const a = offAt(s.getStartPosition()), b = offAt(s.getEndPosition()), at = ends.pre.length;
        marks = (Pad.marks().highlights || []).filter((h) => h.end > a && h.start < b)
          .map((h) => ({ start: Math.max(a, h.start) - a + at, end: Math.min(b, h.end) - a + at, kind: h.kind }));
      }
      try {
        const html = MdRender.render(ends.pre + text.replace(/\n$/, ends.post ? '' : '\n') + ends.post, {
          marks, checkboxes: 'disabled',
          resolve: (name) => { const d = findDoc(name); return d ? { id: d.id, title: d.title } : null; },
        });
        if (html) dt.setData('text/html', '<meta charset="utf-8">' + html);
      } catch (err) { console.error('[edit] copy', err); }
    }
    dom.addEventListener('copy', onCopy);
    dom.addEventListener('cut', onCopy);

    // ----------------------------------------------- language and options
    // Markdown's settings with these pairs: ( [ ` close themselves, and
    // * _ ` ~ = " ( [ $ wrap selected words. Monaco loads its own Markdown
    // settings late, which would win, so ours go back on top whenever that
    // happens.
    const langConfig = () => ({
      comments: { blockComment: ['<!--', '-->'] },
      brackets: [['{', '}'], ['[', ']'], ['(', ')']],
      autoClosingPairs: [{ open: '[', close: ']' }, { open: '(', close: ')' }, { open: '`', close: '`' }],
      surroundingPairs: ['*', '_', '`', '~', '=', '"', '$'].map((c) => ({ open: c, close: c }))
        .concat([{ open: '(', close: ')' }, { open: '[', close: ']' }]),
      folding: { markers: { start: /^\s*<!--\s*#?region\b.*-->/, end: /^\s*<!--\s*#?endregion\b.*-->/ } },
    });
    let cfg = null, cfgMine = false, cfgTimes = 0;
    function setConfig() {
      cfgMine = true;
      try { if (cfg) cfg.dispose(); cfg = monaco.languages.setLanguageConfiguration('markdown', langConfig()); } catch (e) { console.error('[edit] config', e); } finally { cfgMine = false; }
    }
    setConfig();
    ed.onDidChangeModelLanguageConfiguration(() => {
      if (cfgMine || cfgTimes > 40 || !M() || M().getLanguageId() !== 'markdown') return;
      cfgTimes++;
      setTimeout(setConfig, 0);
    });
    Pad.options((o, { md }) => {
      o.suggestOnTriggerCharacters = md;
      o.autoClosingBrackets = 'languageDefined';
      o.autoClosingQuotes = 'languageDefined';
      o.autoSurround = 'languageDefined';
      o.copyWithSyntaxHighlighting = !md;
      o.suggestFontSize = md ? 14 : 0;
      o.suggestLineHeight = md ? 30 : 0;
    });

    // The caret in a table: the right-click menu gets the table helpers.
    const inTable = ed.createContextKey('edTable', false);
    const paintTableKey = () => {
      const p = ed.getPosition();
      inTable.set(!!(p && isMd() && M().getLineContent(p.lineNumber).includes('|') && tableAt(p.lineNumber)));
    };
    ed.onDidChangeCursorPosition(paintTableKey);
    Pad.on('open', () => { pairAt = null; paintTableKey(); });
    Pad.on('lang', paintTableKey);
    [['rowAbove', 'Insert row above'], ['rowBelow', 'Insert row below'], ['colLeft', 'Insert column left'], ['colRight', 'Insert column right'],
      ['delRow', 'Delete row'], ['delCol', 'Delete column']].forEach(([op, label], i) => {
      ed.addAction({ id: 'ed.table.' + op, label, precondition: 'tnMd && edTable', contextMenuGroupId: '2_table', contextMenuOrder: i + 1, run: () => tableOp(op) });
    });
    [['left', 'Align column left'], ['center', 'Align column center'], ['right', 'Align column right'],
      ['sortAsc', 'Sort by this column, A → Z'], ['sortDesc', 'Sort by this column, Z → A'], ['format', 'Format table']].forEach(([op, label], i) => {
      ed.addAction({ id: 'ed.table.' + op, label, precondition: 'tnMd && edTable', contextMenuGroupId: '2_table~', contextMenuOrder: i + 1, run: () => tableOp(op) });
    });

    // Enter, Tab, ⇧Tab and Backspace: only in a Markdown note, and never
    // while a suggestion list or a snippet has them.
    const QUIET = 'tnMd && editorTextFocus && !editorReadonly && !suggestWidgetVisible && !inSnippetMode && !editorHasMultipleSelections';
    ed.addCommand(C.Enter, onEnter, QUIET);
    // Enter while a ⌘K link is filled in: from its [words] on to its (url),
    // from there out past its ")" — as in a link box, and as Tab does. A
    // new line in there would break the link.
    ed.addCommand(C.Enter, () => {
      const sc = ed.getContribution('snippetController2'), p = ed.getPosition();
      const line = M().getLineContent(p.lineNumber), col = p.column - 1;
      if (sc && /\[[^\n]*$/.test(line.slice(0, col)) && /^[^\n]*\)/.test(line.slice(col))) return sc.next();
      if (sc) sc.cancel();
      onEnter();
    }, QUIET.replace('!inSnippetMode', 'inSnippetMode'));
    ed.addCommand(C.Tab, () => onTab(false), QUIET + ' && !editorTabMovesFocus');
    ed.addCommand(K.Shift | C.Tab, () => onTab(true), QUIET + ' && !editorTabMovesFocus');
    ed.addCommand(C.Backspace, onBackspace, QUIET);

    // ------------------------------------------------------------ commands
    const cmd = (def) => Pad.command(Object.assign({ when: 'md' }, def, { id: 'ed.' + def.id }));
    const hidden = () => false;
    // A second menu where the first one was (Smaller headings, Change case).
    const submenu = (items, heading) => {
      const el = document.getElementById('menu');
      const x = el ? parseFloat(el.style.left) || 0 : 0, y = el ? parseFloat(el.style.top) || 0 : 0;
      Pad.menu(items.map(([label, fn, kbd]) => [label, fn, kbd ? Pad.esc(kbd) : '']), x, y, refocus, heading, heading);
    };
    const caseAct = (id) => () => { ed.focus(); const a = ed.getAction(id); if (a) a.run(); };

    // Format: text
    cmd({ id: 'bold', label: 'Bold', menu: 'format', section: 'text', kbd: '⌘B', keys: [K.CtrlCmd | C.KeyB], context: '1_format', order: 1, alias: 'strong', run: () => format('**') });
    cmd({ id: 'italic', label: 'Italic', menu: 'format', section: 'text', kbd: '⌘I', keys: [K.CtrlCmd | C.KeyI], context: '1_format', order: 2, alias: 'emphasis', run: () => format('*') });
    cmd({ id: 'underline', label: 'Underline', menu: 'format', section: 'text', kbd: '⌘U', keys: [K.CtrlCmd | C.KeyU], run: () => format('<u>') });
    // The pad's own ⇧⌘X and ⇧⌘H are in F1 already: these two are for the menus.
    cmd({ id: 'strike', label: 'Strikethrough', menu: 'format', section: 'text', kbd: '⇧⌘X', alias: 'cross out', palette: false, run: () => Pad.toggleStrike() });
    cmd({ id: 'highlight', label: 'Highlight', menu: 'format', section: 'text', kbd: '⇧⌘H', alias: 'marker', palette: false, run: () => Pad.toggleHighlight() });
    cmd({ id: 'code', label: 'Code', menu: 'format', section: 'text', kbd: '⌥⌘C', keys: [K.CtrlCmd | K.Alt | C.KeyC], context: '1_format', order: 4, alias: 'monospace inline', run: codeCmd });
    cmd({ id: 'link', label: 'Link…', menu: 'format', section: 'text', kbd: '⌘K', keys: [K.CtrlCmd | C.KeyK], context: '1_format', order: 3, slash: false, run: linkCmd });
    cmd({ id: 'sup', label: 'Superscript', menu: 'format', section: 'text', kbd: '⌘.', keys: [K.CtrlCmd | C.Period], run: () => format('<sup>') });
    cmd({ id: 'sub', label: 'Subscript', menu: 'format', section: 'text', kbd: '⌘,', keys: [K.CtrlCmd | C.Comma], run: () => format('<sub>') });
    // Format: paragraph. Headings 4–6 are in the menu under "Smaller headings…".
    cmd({ id: 'normal', label: 'Normal text', menu: 'format', section: 'para', kbd: '⌥⌘0', keys: [K.CtrlCmd | K.Alt | C.Digit0], alias: 'paragraph plain', run: () => setHeading(0) });
    const DIG = [C.Digit1, C.Digit2, C.Digit3, C.Digit4, C.Digit5, C.Digit6];
    for (let h = 1; h <= 6; h++) {
      cmd({ id: 'h' + h, label: 'Heading ' + h, menu: 'format', section: 'para', kbd: '⌥⌘' + h, keys: [K.CtrlCmd | K.Alt | DIG[h - 1]],
        alias: 'h' + h + (h === 1 ? ' title' : ''), visible: h > 3 ? hidden : undefined, edHidden: h > 3, run: () => setHeading(h) });
    }
    cmd({ id: 'moreHeadings', label: 'Smaller headings…', menu: 'format', section: 'para', palette: false, slash: false,
      run: () => submenu([4, 5, 6].map((h) => ['Heading ' + h, () => setHeading(h), '⌥⌘' + h]), 'Smaller headings') });
    cmd({ id: 'quoteFmt', label: 'Quote', menu: 'format', section: 'para', slash: false, run: insertQuote });
    // Format: lists
    cmd({ id: 'bullet', label: 'Bulleted list', menu: 'format', section: 'lists', kbd: '⇧⌘8', keys: [K.CtrlCmd | K.Shift | C.Digit8], alias: 'ul unordered list', run: () => setList('bullet') });
    cmd({ id: 'number', label: 'Numbered list', menu: 'format', section: 'lists', kbd: '⇧⌘7', keys: [K.CtrlCmd | K.Shift | C.Digit7], alias: 'ol ordered list', run: () => setList('number') });
    cmd({ id: 'task', label: 'Checklist', menu: 'format', section: 'lists', kbd: '⇧⌘9', keys: [K.CtrlCmd | K.Shift | C.Digit9], alias: 'todo task checkbox', run: () => setList('task') });
    cmd({ id: 'toggleTask', label: 'Toggle checkbox', menu: 'format', section: 'lists', kbd: '⌘L', keys: [K.CtrlCmd | C.KeyL, K.CtrlCmd | K.Alt | C.Enter], alias: 'tick done check', run: toggleTasks });
    cmd({ id: 'indent', label: 'Indent', menu: 'format', section: 'lists', kbd: 'Tab', alias: 'nest', run: () => indentCmd(false) });
    cmd({ id: 'outdent', label: 'Outdent', menu: 'format', section: 'lists', kbd: '⇧Tab', alias: 'unnest', run: () => indentCmd(true) });
    // Format: case, clear
    cmd({ id: 'lower', label: 'lowercase', menu: 'format', section: 'case', visible: hidden, edHidden: true, alias: 'case', run: caseAct('editor.action.transformToLowercase') });
    cmd({ id: 'upper', label: 'UPPERCASE', menu: 'format', section: 'case', visible: hidden, edHidden: true, alias: 'case capitals', run: caseAct('editor.action.transformToUppercase') });
    cmd({ id: 'titleCase', label: 'Title Case', menu: 'format', section: 'case', visible: hidden, edHidden: true, alias: 'case capitalize', run: caseAct('editor.action.transformToTitlecase') });
    cmd({ id: 'caseMenu', label: 'Change case…', menu: 'format', section: 'case', palette: false, slash: false,
      run: () => submenu([['lowercase', caseAct('editor.action.transformToLowercase')], ['UPPERCASE', caseAct('editor.action.transformToUppercase')],
        ['Title Case', caseAct('editor.action.transformToTitlecase')]], 'Change case') });
    cmd({ id: 'clear', label: 'Clear formatting', menu: 'format', section: 'clear', context: '1_format', order: 5, alias: 'remove plain', run: clearFormatting });
    // In no menu: their keys, F1 and the list of shortcuts.
    cmd({ id: 'moveUp', label: 'Move line up', kbd: '⌃⇧↑', keys: [K.WinCtrl | K.Shift | C.UpArrow], run: () => moveLines(false) });
    cmd({ id: 'moveDown', label: 'Move line down', kbd: '⌃⇧↓', keys: [K.WinCtrl | K.Shift | C.DownArrow], run: () => moveLines(true) });
    cmd({ id: 'pastePlain', label: 'Paste as plain text', kbd: '⇧⌘V', keys: [K.CtrlCmd | K.Shift | C.KeyV], context: '9_cutcopypaste', order: 4, run: pastePlain });
    cmd({ id: 'openLink', label: 'Open link', kbd: '⌥↵', keys: [K.Alt | C.Enter], run: openLink });

    // Insert
    cmd({ id: 'table', label: 'Table', menu: 'insert', section: 'blocks', alias: 'grid', run: insertTable });
    cmd({ id: 'codeBlock', label: 'Code block', menu: 'insert', section: 'blocks', alias: 'fence snippet', run: insertCodeBlock });
    cmd({ id: 'callout', label: 'Callout', menu: 'insert', section: 'blocks', alias: 'admonition note tip warning box', run: insertCallout });
    cmd({ id: 'quote', label: 'Quote', menu: 'insert', section: 'blocks', alias: 'blockquote', run: insertQuote });
    cmd({ id: 'divider', label: 'Divider', menu: 'insert', section: 'blocks', alias: 'hr horizontal rule line', run: insertDivider });
    cmd({ id: 'math', label: 'Math block', menu: 'insert', section: 'blocks', alias: 'latex tex equation formula', run: insertMath });
    cmd({ id: 'diagram', label: 'Diagram', menu: 'insert', section: 'blocks', alias: 'mermaid chart flow graph', run: insertDiagram });
    cmd({ id: 'image', label: 'Image…', menu: 'insert', section: 'media', alias: 'picture photo upload', run: pickImage });
    cmd({ id: 'linkIns', label: 'Link…', menu: 'insert', section: 'links', kbd: '⌘K', alias: 'url', run: linkCmd });
    cmd({ id: 'noteLink', label: 'Link to a note', menu: 'insert', section: 'links', kbd: '[[', alias: 'wikilink note', run: () => insertNoteLink(false) });
    cmd({ id: 'embed', label: 'Embed a note', menu: 'insert', section: 'links', kbd: '![[', alias: 'transclude', run: () => insertNoteLink(true) });
    cmd({ id: 'footnote', label: 'Footnote', menu: 'insert', section: 'links', alias: 'reference', run: insertFootnote });
    cmd({ id: 'date', label: 'Date', menu: 'insert', section: 'smart', alias: 'today', run: () => insertText(fmtDate(new Date())) });
    cmd({ id: 'time', label: 'Time', menu: 'insert', section: 'smart', alias: 'now clock', run: () => insertText(fmtTime(new Date())) });
    cmd({ id: 'toc', label: 'Table of contents', menu: 'insert', section: 'smart', alias: 'toc contents outline', run: insertToc });
    cmd({ id: 'template', label: 'Template…', menu: 'insert', section: 'smart', alias: 'snippet', run: insertTemplate });
    cmd({ id: 'comment', label: 'Hidden comment', menu: 'insert', section: 'smart', alias: 'private %%', run: insertComment });

    paintTableKey();
    // For the harness: pieces not reachable from keys and menus.
    window.EdTest = { diffEdits, lineEdits, alignLines, lineKey, mapOffset, scan, tableAt, HtmlToMd, onEnter, onTab, onBackspace, format };
  });
})();
