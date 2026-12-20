// Simple local task/notes app — zero dependencies, Node built-ins only.
// Stores one JSON file per day in ./data/YYYY-MM-DD.json
// Run: node server.js   then open http://localhost:4321

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

// --- Spotify (local desktop app control via AppleScript; macOS only) ---
function runOsa(script, cb) {
  execFile('osascript', ['-e', script], { timeout: 4000 }, (err, stdout, stderr) => {
    cb(err, (stdout || '').trim(), (stderr || '').trim());
  });
}
const SPOTIFY_READ = [
  'tell application "Spotify"',
  '  if it is running then',
  '    set tn to ""',
  '    set ta to ""',
  '    set td to 0',
  '    set tp to 0',
  '    set aUrl to ""',
  '    set aAlbum to ""',
  '    set aId to ""',
  '    try',
  '      set tn to name of current track',
  '      set ta to artist of current track',
  '      set td to (duration of current track) / 1000',
  '      set tp to player position',
  '      set aUrl to artwork url of current track',
  '      set aAlbum to album of current track',
  '      set aId to id of current track',
  '    end try',
  '    return (player state as text) & "||" & tn & "||" & ta & "||" & td & "||" & tp & "||" & aUrl & "||" & aAlbum & "||" & aId & "||" & (sound volume as text) & "||" & (shuffling as text) & "||" & (repeating as text)',
  '  else',
  '    return "notrunning"',
  '  end if',
  'end tell',
].join('\n');
const SPOTIFY_ACTIONS = { playpause: 'playpause', next: 'next track', previous: 'previous track' };

// Spotify Web API search needs app credentials (client-credentials flow, no user login).
// Read from env or <DATA_DIR>/spotify.json = { "clientId": "...", "clientSecret": "..." }
function spotifyCreds() {
  if (process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET) {
    return { id: process.env.SPOTIFY_CLIENT_ID, secret: process.env.SPOTIFY_CLIENT_SECRET };
  }
  try {
    const c = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'spotify.json'), 'utf8'));
    if (c.clientId && c.clientSecret) return { id: c.clientId, secret: c.clientSecret };
  } catch {}
  return null;
}
let spTokenCache = { token: null, exp: 0 };
function spotifyToken(cb) {
  if (spTokenCache.token && Date.now() < spTokenCache.exp) return cb(null, spTokenCache.token);
  const creds = spotifyCreds();
  if (!creds) return cb(new Error('no-creds'));
  const body = 'grant_type=client_credentials';
  const req = https.request({
    hostname: 'accounts.spotify.com', path: '/api/token', method: 'POST',
    headers: {
      'Authorization': 'Basic ' + Buffer.from(creds.id + ':' + creds.secret).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body),
    },
  }, (r) => {
    let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => {
      try {
        const j = JSON.parse(d);
        if (j.access_token) { spTokenCache = { token: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 }; return cb(null, j.access_token); }
        cb(new Error('token-failed'));
      } catch { cb(new Error('token-parse')); }
    });
  });
  req.on('error', cb); req.end(body);
}
// --- Spotify user auth (to like/save tracks — needs the user to log in once) ---
const SPOTIFY_REDIRECT = 'http://127.0.0.1:4321/callback';
const SPOTIFY_SCOPE = 'user-library-modify user-library-read playlist-read-private playlist-read-collaborative';
function userTokenFile() { return path.join(DATA_DIR, 'spotify-user.json'); }
function readUserTok() { try { return JSON.parse(fs.readFileSync(userTokenFile(), 'utf8')); } catch { return null; } }
function writeUserTok(o) { try { writeAtomic(userTokenFile(), JSON.stringify(o, null, 2)); } catch {} }

function httpsJson(opts, body, cb) {
  const req = https.request(opts, (r) => {
    let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => {
      let j = null; try { j = d ? JSON.parse(d) : {}; } catch {}
      cb(null, r.statusCode, j, d);
    });
  });
  req.on('error', cb);
  if (body) req.write(body);
  req.end();
}
function tokenPost(form, cb) {
  const creds = spotifyCreds();
  if (!creds) return cb(new Error('no-creds'));
  const body = new URLSearchParams(form).toString();
  httpsJson({
    hostname: 'accounts.spotify.com', path: '/api/token', method: 'POST',
    headers: {
      'Authorization': 'Basic ' + Buffer.from(creds.id + ':' + creds.secret).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body),
    },
  }, body, (err, code, j) => cb(err, j));
}
// Return a valid user access token, refreshing if needed.
function spotifyUserToken(cb) {
  const t = readUserTok();
  if (!t || !t.refreshToken) return cb(new Error('no-auth'));
  if (t.accessToken && Date.now() < (t.exp || 0)) return cb(null, t.accessToken);
  tokenPost({ grant_type: 'refresh_token', refresh_token: t.refreshToken }, (err, j) => {
    if (err || !j || !j.access_token) return cb(err || new Error('refresh-failed'));
    const nt = { refreshToken: j.refresh_token || t.refreshToken, accessToken: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
    writeUserTok(nt);
    cb(null, nt.accessToken);
  });
}
function trackIdFromUri(uri) { const m = /spotify:track:([A-Za-z0-9]+)/.exec(uri || ''); return m ? m[1] : null; }

function spotifySearch(q, cb) {
  spotifyToken((err, token) => {
    if (err) return cb(err);
    const p = '/v1/search?type=track,album,playlist&limit=6&q=' + encodeURIComponent(q);
    https.get({ hostname: 'api.spotify.com', path: p, headers: { Authorization: 'Bearer ' + token } }, (r) => {
      let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => {
        try {
          const j = JSON.parse(d);
          const img = (arr) => (arr && arr[0] && arr[0].url) || '';
          const tracks = ((j.tracks && j.tracks.items) || []).map((t) => ({
            type: 'track', name: t.name, sub: (t.artists || []).map((a) => a.name).join(', '), uri: t.uri, image: img(t.album && t.album.images),
          }));
          const albums = ((j.albums && j.albums.items) || []).map((a) => ({
            type: 'album', name: a.name, sub: (a.artists || []).map((x) => x.name).join(', '), uri: a.uri, image: img(a.images),
          }));
          const playlists = ((j.playlists && j.playlists.items) || []).filter(Boolean).map((pl) => ({
            type: 'playlist', name: pl.name, sub: (pl.owner && pl.owner.display_name) || 'Playlist', uri: pl.uri, image: img(pl.images),
          }));
          cb(null, [...tracks.slice(0, 5), ...albums.slice(0, 3), ...playlists.slice(0, 3)]);
        } catch { cb(new Error('search-parse')); }
      });
    }).on('error', cb);
  });
}

const PORT = process.env.PORT || 4321;
// Data dir is overridable (the desktop app points this at a writable folder outside the app bundle).
const DATA_DIR = process.env.TASKNOTES_DATA || path.join(__dirname, 'data');
const sync = require('./sync/git');
const trust = require('./trust');
trust.install();
const APP_REPO = 'aahannp/task-notes';
let APP_VERSION = '0.0.0';
try { APP_VERSION = require('./package.json').version || '0.0.0'; } catch {}
let updateCache = { at: 0, value: null };
// "1.0.10" is newer than "1.0.9"; a string compare says otherwise.
function isNewer(a, b) {
  const pa = String(a).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}
// Release notes go to the Version panel. Long ones are cut at a line break,
// never mid-word or mid-markdown, and say that they were cut.
function trimNotes(body, max = 4000) {
  const s = String(body || '').replace(/\r\n?/g, '\n').trim();
  if (s.length <= max) return s;
  const cut = s.lastIndexOf('\n', max);
  return s.slice(0, cut > max / 2 ? cut : max).trimEnd() + '\n\n\u2026';
}
// The disk image for this Mac: one built for its chip when the release has
// several, otherwise the only one there is.
function pickDmg(assets, arch = process.arch) {
  const dmgs = (assets || []).filter((x) => x && /\.dmg$/i.test(x.name || ''));
  const arm = (x) => /arm64|aarch64/i.test(x.name);
  return (arch === 'arm64' ? dmgs.find(arm) : dmgs.find((x) => !arm(x))) || dmgs[0] || null;
}

// Where the latest release is read from. TN_UPDATE_FEED stands in for GitHub
// in the updater's end-to-end test; only a local address is taken.
function releaseFeed() {
  const f = process.env.TN_UPDATE_FEED;
  if (f && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(f)) return new URL(f);
  return new URL('https://api.github.com/repos/' + APP_REPO + '/releases/latest');
}

// The newest release, as the Version panel and the updater both see it.
// Cached for ten minutes: a version check is not worth a round trip every time
// a panel opens, and GitHub rate-limits anonymous callers. Never rejects; a
// failure comes back as { error }.
function latestRelease(force) {
  const current = APP_VERSION;
  if (!force && updateCache.at && Date.now() - updateCache.at < 10 * 60 * 1000) {
    return Promise.resolve(Object.assign({ current }, updateCache.value));
  }
  const feed = releaseFeed();
  const lib = feed.protocol === 'http:' ? require('http') : https;
  return new Promise((resolve) => {
    const req = lib.get(feed, {
      headers: { 'User-Agent': 'task-notes/' + current, Accept: 'application/vnd.github+json' },
      timeout: 15000,
    }, (r) => {
      let d = '';
      r.setEncoding('utf8');
      r.on('data', (c) => (d += c));
      r.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch {}
        if (r.statusCode === 404) {
          const val = { latest: null, newer: false, none: true };
          updateCache = { at: Date.now(), value: val };
          return resolve(Object.assign({ current }, val));
        }
        // A rate limit or an outage is an error, not "nothing released".
        if (r.statusCode >= 400 || !j || !j.tag_name) {
          return resolve({ current, error: (j && j.message) || ('HTTP ' + r.statusCode) });
        }
        const dmg = pickDmg(j.assets);
        const digest = dmg && /^sha256:[0-9a-f]{64}$/i.test(dmg.digest || '') ? dmg.digest.toLowerCase() : null;
        const val = {
          latest: j.tag_name,
          newer: isNewer(j.tag_name, current),
          notes: trimNotes(j.body),
          page: j.html_url,
          publishedAt: j.published_at,
          asset: dmg ? { name: dmg.name, url: dmg.browser_download_url, size: dmg.size, digest } : null,
        };
        updateCache = { at: Date.now(), value: val };
        resolve(Object.assign({ current }, val));
      });
      r.on('error', (e) => resolve({ current, error: String(e.message || e), trust: trust.status() }));
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', (e) => resolve({ current, error: String(e.message || e), trust: trust.status() }));
  });
}
const PUBLIC_DIR = path.join(__dirname, 'public');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// Only allow clean YYYY-MM-DD to avoid path traversal.
function safeDate(d) {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

function fileFor(date) {
  return path.join(DATA_DIR, `${date}.json`);
}

// The mtime is revision enough: it only has to answer "did this change since
// I last wrote it", which is what a second writer — the MCP server — makes
// possible for the first time.
function fileRev(f) {
  try { return fs.statSync(f).mtimeMs; } catch { return 0; }
}

// Where the app is listening. The Electron shell binds a random free port and
// held it only in memory, so nothing outside the app could find it.
function portFile() { return path.join(DATA_DIR, 'port.json'); }
function writePortFile(port) {
  try { writeAtomic(portFile(), JSON.stringify({ port: Number(port), pid: process.pid, at: Date.now() }, null, 2)); }
  catch {}
}
function clearPortFile() {
  try {
    const cur = JSON.parse(fs.readFileSync(portFile(), 'utf8'));
    if (cur && cur.pid === process.pid) fs.unlinkSync(portFile());
  } catch {}
}

function readTasks(date) {
  const f = fileFor(date);
  if (!fs.existsSync(f)) return [];
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return [];
  }
}

// Atomic write: write to a temp file then rename, so concurrent readers
// never observe a half-written (unparseable) file.
function writeAtomic(file, str) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, str);
  fs.renameSync(tmp, file);
}

// When did each record last actually change?
//
// Nothing recorded this, which means two copies of the same task from two
// laptops could not be told apart — there was no way to say which one was
// newer. Stamped here rather than at the hundred places in the UI that mutate
// something, so it holds for every writer: the app, the MCP server, and the
// sync when it merges.
//
// Key order differs between a record read from disk and one rebuilt in the
// browser, so the comparison is on sorted keys, not raw JSON.
function canon(o) {
  if (o === null || typeof o !== 'object') return JSON.stringify(o);
  if (Array.isArray(o)) return '[' + o.map(canon).join(',') + ']';
  return '{' + Object.keys(o).filter((k) => k !== 'updatedAt').sort()
    .map((k) => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}';
}
function stampUpdated(prev, next) {
  if (!Array.isArray(next)) return next;
  const before = new Map();
  (Array.isArray(prev) ? prev : []).forEach((r) => { if (r && r.id) before.set(r.id, r); });
  const now = Date.now();
  next.forEach((r) => {
    if (!r || typeof r !== 'object' || !r.id) return;
    const old = before.get(r.id);
    if (!old) { r.updatedAt = r.updatedAt || r.createdAt || now; return; }
    r.updatedAt = canon(old) === canon(r) ? (old.updatedAt || r.createdAt || now) : now;
  });
  return next;
}

function writeTasks(date, tasks) {
  writeAtomic(fileFor(date), JSON.stringify(stampUpdated(readTasks(date), tasks), null, 2));
}

function isoDate(d) {
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

function daysInRange(from, to) {
  const out = [];
  const d = new Date(from + 'T00:00:00');
  const end = new Date(to + 'T00:00:00');
  while (d <= end) { out.push(isoDate(d)); d.setDate(d.getDate() + 1); }
  return out;
}

// Active seconds of one focus session (supports pause/resume + legacy shapes).
function sessionSec(s) {
  if (s.end != null) {
    if (typeof s.seconds === 'number') return s.seconds;
    if (typeof s.accumulatedSec === 'number') return s.accumulatedSec;
    return s.start ? (s.end - s.start) / 1000 : 0;
  }
  if ('accumulatedSec' in s) {
    return (s.accumulatedSec || 0) + (s.runningSince ? (Date.now() - s.runningSince) / 1000 : 0);
  }
  return s.start ? (Date.now() - s.start) / 1000 : 0; // legacy open session
}

// Total focused seconds for a day, from the session log.
function metaFocusSeconds(meta) {
  if (Array.isArray(meta.sessions)) return meta.sessions.reduce((sum, s) => sum + sessionSec(s), 0);
  return meta.focusSeconds || 0;
}

function metaFileFor(date) {
  return path.join(DATA_DIR, `${date}.meta.json`);
}

function readMeta(date) {
  const f = metaFileFor(date);
  if (!fs.existsSync(f)) return {};
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return {};
  }
}

function writeMeta(date, meta) {
  writeAtomic(metaFileFor(date), JSON.stringify(meta, null, 2));
}

// ---------------------------------------------------------------------------
// Collections: long-lived stores that aren't tied to a single day.
// projects / learning / ideas / activity / reviews each live in their own file.
// ---------------------------------------------------------------------------
const COLLECTIONS = {
  projects: 'projects.json',
  learning: 'learning.json',
  ideas: 'ideas.json',
  activity: 'activity.json',
  reviews: 'reviews.json',
  captures: 'captures.json',
  reminders: 'reminders.json',
  backlog: 'backlog.json',
  todos: 'todos.json',
  settings: 'settings.json',
  graph: 'graph.json',
  checklist: 'checklist.json',
  // Nutrition's long-lived stores. Each day's food log is a per-day sidecar
  // instead (see NUTRITION below), like a day's meta.
  nutrition: 'nutrition.json',
  'nutrition-foods': 'nutrition-foods.json',
  'nutrition-weights': 'nutrition-weights.json',
};
// reviews is an object keyed by week-start; everything else is an array.
// `graph` is a workspace, not a list: a set of references to real tasks plus
// where they sit on the canvas. It owns no task data of its own.
const OBJECT_COLLECTIONS = new Set(['reviews', 'settings', 'graph', 'nutrition']);

function collectionFile(name) { return path.join(DATA_DIR, COLLECTIONS[name]); }
function readCollection(name) {
  const empty = OBJECT_COLLECTIONS.has(name) ? {} : [];
  try {
    const v = JSON.parse(fs.readFileSync(collectionFile(name), 'utf8'));
    if (OBJECT_COLLECTIONS.has(name)) return (v && typeof v === 'object' && !Array.isArray(v)) ? v : empty;
    return Array.isArray(v) ? v : empty;
  } catch { return empty; }
}
function writeCollection(name, value) {
  const next = OBJECT_COLLECTIONS.has(name) ? value : stampUpdated(readCollection(name), value);
  writeAtomic(collectionFile(name), JSON.stringify(next, null, 2));
}

// One-time migration: the old projects.json held projects, learning items and
// ideas together (distinguished by `type`). Split them into their own stores,
// preserving every field, and leave a marker so this only ever runs once.
function migrateStores() {
  const marker = path.join(DATA_DIR, '.migrated-v2');
  if (fs.existsSync(marker)) return;
  const all = readCollection('projects');
  // The marker alone is not enough to decide this. A data directory can easily
  // arrive without it — restored from a backup, copied by hand, or pointed at
  // by TASKNOTES_DATA — and rewriting an already-migrated store through the v1
  // mapping below reads `desc` out of `note` and `due` out of `deadline`, which
  // for a v2 record means blanking the real ones. So the shape decides, and a
  // store with nothing legacy in it is only marked, never rewritten.
  const isLegacy = (p) => p && (p.type !== undefined || p.note !== undefined || p.deadline !== undefined)
    && p.desc === undefined && p.learningIds === undefined;
  const legacy = all.filter(isLegacy).length ? all : [];
  if (legacy.length) {
    const projects = [], learning = [], ideas = [];
    legacy.forEach((p) => {
      if (p.type === 'learning') {
        learning.push({
          id: p.id, name: p.title || '', desc: p.note || '', want: '', why: '', context: '',
          source: '', priority: 'normal', status: p.status === 'done' ? 'learned' : p.status === 'active' ? 'learning' : p.status === 'hold' ? 'paused' : 'bag',
          tags: [], notes: p.note || '', createdAt: p.createdAt || Date.now(), lastStudied: null,
          totalSeconds: p.focusSeconds || 0, projectId: null, deadline: p.deadline || '',
          expectedMin: p.expectedMin || null, parts: Array.isArray(p.subs) ? p.subs : [], sessions: [],
        });
      } else if (p.type === 'idea') {
        ideas.push({
          id: p.id, title: p.title || '', desc: p.note || '', notes: '', tags: [],
          status: p.status === 'done' ? 'archived' : 'captured',
          createdAt: p.createdAt || Date.now(), updatedAt: p.createdAt || Date.now(),
          convertedProjectId: null, sparks: Array.isArray(p.subs) ? p.subs : [],
        });
      } else {
        // A mixed store can hold records that are already v2; those keep what
        // they have rather than being mapped through the v1 field names.
        projects.push({
          id: p.id, title: p.title || '', desc: p.desc || p.note || '',
          status: p.status === 'backlog' ? 'planned' : (p.status || 'planned'),
          start: p.start || '', due: p.due || p.deadline || '', notes: p.notes || p.note || '',
          learningIds: Array.isArray(p.learningIds) ? p.learningIds : [],
          createdAt: p.createdAt || Date.now(), updatedAt: p.updatedAt || Date.now(),
          focusSeconds: p.focusSeconds || 0, subs: Array.isArray(p.subs) ? p.subs : [],
        });
      }
    });
    writeCollection('projects', projects);
    if (learning.length) writeCollection('learning', learning);
    if (ideas.length) writeCollection('ideas', ideas);
  }
  try { fs.writeFileSync(marker, new Date().toISOString()); } catch {}
}
migrateStores();

// ---------------------------------------------------------------------------
// DOCUMENTS — a markdown knowledge store.
//
// Adapted from central-dashboard's document handler: metadata and body are
// stored apart so listing never has to read document bodies (their
// `defer(Document.content)`), edits carry a `baseVersion` for optimistic
// concurrency (their 409-on-mismatch), and every save snapshots a version.
// Bodies live one-file-per-document as plain .md you can read outside the app.
// ---------------------------------------------------------------------------
const DOCS_DIR = () => path.join(DATA_DIR, 'docs');
const ASSETS_DIR = () => path.join(DATA_DIR, 'assets');
const MAX_DOC_BYTES = 4 * 1024 * 1024;      // matches the reference's content cap
const MAX_ASSET_BYTES = 10 * 1024 * 1024;

function ensureDir(d) { try { fs.mkdirSync(d, { recursive: true }); } catch {} }
function docIdOk(id) { return /^[A-Za-z0-9_-]{1,64}$/.test(id || ''); }
function docBodyFile(id) { return path.join(DOCS_DIR(), id + '.md'); }
function docVersionsFile(id) { return path.join(DOCS_DIR(), id + '.versions.json'); }

function readDocBody(id) {
  try { return fs.readFileSync(docBodyFile(id), 'utf8'); } catch { return ''; }
}
function writeDocBody(id, content) {
  ensureDir(DOCS_DIR());
  writeAtomic(docBodyFile(id), content == null ? '' : String(content));
}
function readDocVersions(id) {
  try { const v = JSON.parse(fs.readFileSync(docVersionsFile(id), 'utf8')); return Array.isArray(v) ? v : []; }
  catch { return []; }
}
// Snapshot the state we are leaving behind, newest first, capped so a long-
// lived document cannot grow its history without bound.
//
// While you type, the pad saves every second or so; keeping each of those
// would fill the history in minutes. So the pad marks those saves (autosave)
// and one of them keeps the text it replaces only when the newest version
// kept is at least ten minutes old — one version per stretch of writing, and
// a history that reaches back days. Every other change always keeps what it
// replaces: Claude's writes, "Keep mine" after a conflict, a restore from the
// history, the app's own editors, the first save after any of those (the text
// it replaces was someone else's). Text that is already in the history is
// never kept twice.
const VERSION_GAP_MS = 10 * 60 * 1000;
const VERSIONS_KEPT = 60;
function snapshotDocVersion(id, meta, content, opts) {
  const o = opts || {};
  const versions = readDocVersions(id);
  const now = Date.now(), newest = versions[0];
  content = content || '';
  const title = meta.title || '';
  // Nothing to keep: an empty note.
  if (!content.trim()) return;
  // Already kept (a restore undone, a rename back): nothing new to keep.
  if (versions.some((v) => v && v.content === content && (v.title || '') === title)) return;
  // Ten minutes since the newest version kept — or, with none kept yet,
  // since this stretch of writing began.
  const since = newest ? (+newest.keptAt || +newest.at || 0) : (+meta.stretchAt || +meta.createdAt || 0);
  const due = !(now - since < VERSION_GAP_MS);
  // Most of the words going at once (select all, type) is kept whatever the
  // clock says: that is the text you would want back.
  const wiped = typeof o.nextLength === 'number' && content.length - o.nextLength > 200 && o.nextLength < content.length * 0.7;
  const sameStretch = o.autosave && meta.lastWriter === 'pad';
  if (sameStretch && !due && !wiped) return;
  versions.unshift({
    version: meta.version || 1, title, content,
    tags: Array.isArray(meta.tags) ? meta.tags.slice() : [],
    // When these words were written (their last save), and when they were kept.
    at: +meta.contentAt || +meta.updatedAt || now, keptAt: now,
  });
  if (versions.length > VERSIONS_KEPT) versions.length = VERSIONS_KEPT;
  try { ensureDir(DOCS_DIR()); writeAtomic(docVersionsFile(id), JSON.stringify(versions)); } catch {}
}
function deleteDocFiles(id) {
  [docBodyFile(id), docVersionsFile(id)].forEach((f) => { try { fs.unlinkSync(f); } catch {} });
  try { fs.rmSync(path.join(ASSETS_DIR(), id), { recursive: true, force: true }); } catch {}
}

// Everything a list view needs — deliberately without the body.
// A document's folder is a path of names joined by "/", "Engineering/Kafka".
// Spaces around a name and empty steps ("a//b", "/a/") mean nothing, so they
// are dropped rather than making a second folder that looks the same.
function cleanFolder(s) {
  return typeof s === 'string'
    ? s.replace(/[\u0000-\u001f\u007f]/g, '').split('/').map((x) => x.trim()).filter(Boolean).join('/')
    : '';
}
function folderOk(f) {
  const segs = f.split('/');
  return f.length > 0 && f.length <= 400 && segs.length <= 12 && segs.every((x) => x.length <= 80);
}

// A doc's comments, as the pad sends them: where each one sits (character
// offsets, plus the words it was on, so the pad can find them again after an
// edit made elsewhere), what it says, and whether it is done. Bounded, and
// only these fields — nothing else rides along into documents.json.
function cleanComments(list) {
  const off = (n) => (Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0);
  return list.slice(0, 300)
    .filter((c) => c && typeof c === 'object' && typeof c.body === 'string' && c.body.trim())
    .map((c) => ({
      id: String(c.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 24) || Math.random().toString(36).slice(2, 12),
      body: c.body.slice(0, 4000),
      quote: typeof c.quote === 'string' ? c.quote.slice(0, 1000) : '',
      start: off(c.start),
      end: Math.max(off(c.start), off(c.end)),
      at: Number.isFinite(c.at) ? c.at : Date.now(),
      done: !!c.done,
    }));
}

// A doc's highlights: spans of its text, kept beside it rather than as marks
// in it, so the words stay exactly as they were typed.
function cleanHighlights(list) {
  const off = (n) => (Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0);
  return list.slice(0, 2000)
    .filter((h) => h && typeof h === 'object' && off(h.end) > off(h.start))
    .map((h) => ({
      id: String(h.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 24) || Math.random().toString(36).slice(2, 12),
      start: off(h.start), end: off(h.end),
      quote: typeof h.quote === 'string' ? h.quote.slice(0, 1000) : '',
      kind: h.kind === 'strike' ? 'strike' : 'hl',     // a highlight, or words struck through
    }));
}

// The text changed and nobody said where its marks went — Claude editing
// through MCP, say, which knows nothing of them. So each highlight and comment
// looks for the words it was on (its quote, or failing that what the old text
// had there; quotes stop at 1000 characters, so only that much is compared),
// and takes the place they appear nearest to where they would have been: the
// old start, carried past whatever was added or removed before it. It keeps
// its length. A highlight whose words are gone goes with them; a comment
// stays, empty (start = end), and the pad says its words were deleted.
function reanchorMarks(list, oldBody, newBody, keepLost) {
  if (!Array.isArray(list) || !list.length) return list;
  // The edit as one changed stretch: what both texts start and end with is
  // untouched, and only the part between moved.
  let pre = 0;
  const most = Math.min(oldBody.length, newBody.length);
  while (pre < most && oldBody.charCodeAt(pre) === newBody.charCodeAt(pre)) pre++;
  let suf = 0;
  while (suf < most - pre && oldBody.charCodeAt(oldBody.length - 1 - suf) === newBody.charCodeAt(newBody.length - 1 - suf)) suf++;
  const delta = newBody.length - oldBody.length;
  const tail = oldBody.length - suf;
  // Words only added, with text after them: where exactly they went is not
  // always certain — "cow " added in front of "cat" in "a cat" gives the same
  // text as "ow c" added after its "c", and "cat and another cat." added to
  // "I like cat." could have gone in front of its cat. A mark starting
  // anywhere they could have gone stays where it was if its words are still
  // there (the usual edit: something added after it), and otherwise takes them
  // to be in front of it, so it keeps its own words rather than jumping to an
  // earlier copy. (Added at the very end, which is an append, nothing before
  // it moves.)
  let lo = -1;
  if (pre === tail && suf > 0) {
    lo = tail;
    while (lo > 0 && oldBody.charCodeAt(lo - 1) === newBody.charCodeAt(lo - 1 + delta)) lo--;
  }
  const carry = (x, quote) => {
    if (lo < 0) return x <= pre ? x : x >= tail ? x + delta : pre;
    if (x < lo) return x;
    if (x < pre && quote && newBody.startsWith(quote, x)) return x;
    return x + delta;
  };
  const out = [];
  const moved = [];
  list.forEach((m) => {
    if (!m || typeof m !== 'object') return;
    const start = Number.isFinite(m.start) ? m.start : 0;
    const end = Number.isFinite(m.end) ? m.end : start;
    const len = end - start;
    // Already empty (a comment whose words went earlier): nothing to look for.
    if (len <= 0) { if (keepLost) { const at = carry(start, ''); out.push(Object.assign({}, m, { start: at, end: at })); } return; }
    const quote = ((typeof m.quote === 'string' && m.quote) || oldBody.slice(start, end)).slice(0, 1000);
    let near = carry(start, quote);
    // Inside the stretch that changed (an edit in more than one place — a
    // heading renamed and a line added, say — makes that stretch the whole
    // middle of the note). Its own line usually came through untouched, so
    // the words with what stood beside them on that line say where they went,
    // when that appears exactly once. Otherwise take the same proportion of
    // the way through the new stretch, rather than its start: repeated lines
    // ("Mon: review PR", "Tue: review PR") then keep their own marks instead
    // of all landing on the first.
    if (lo < 0 && start > pre && start < tail) {
      const ls = oldBody.lastIndexOf('\n', start - 1) + 1;
      const le0 = oldBody.indexOf('\n', end), le = le0 < 0 ? oldBody.length : le0;
      const b4 = oldBody.slice(Math.max(ls, start - 80), start);
      const af = oldBody.slice(end, Math.max(end, Math.min(le, end + 80)));
      const words = oldBody.slice(start, end);
      let found = -1;
      for (const [x, y] of [[b4, af], [b4, ''], ['', af]]) {
        if (!x && !y) continue;
        const f = x + words + y, i = newBody.indexOf(f);
        if (i >= 0 && newBody.indexOf(f, i + 1) < 0) { found = i + x.length; break; }
      }
      const span = tail - pre, newSpan = Math.max(0, span + delta);
      near = found >= 0 ? found : pre + Math.round((start - pre) * newSpan / span);
    }
    // The nearest copy on either side of where it should be. Looking outward
    // from there, rather than at every copy, keeps a one-letter quote in a
    // long note cheap.
    const after = quote ? newBody.indexOf(quote, near) : -1;
    const before = quote && near > 0 ? newBody.lastIndexOf(quote, near - 1) : -1;
    const at = after < 0 ? before : before < 0 ? after : (near - before <= after - near ? before : after);
    if (at >= 0) { out.push(Object.assign({}, m, { start: at, end: at + len })); moved.push(Math.abs(at - near)); }
    else if (keepLost) { out.push(Object.assign({}, m, { start: near, end: near })); moved.push(0); }
  });
  if (keepLost) return out;
  // Two highlights of one kind that found the very same words: one of them
  // lost its own ("cat cat" → "dog cat") and fell onto its neighbour's. The
  // one that had to move least keeps the place; the other's words are gone.
  const best = new Map();
  const key = (m) => m.kind + ':' + m.start + ':' + m.end;
  out.forEach((m, i) => { const b = best.get(key(m)); if (b == null || moved[i] < moved[b]) best.set(key(m), i); });
  return out.filter((m, i) => best.get(key(m)) === i);
}

// Marks sent by a page that had not yet seen the latest text (Claude changed
// it a moment before, say) carry offsets into the text that page had. Each
// one whose words are not where it says is looked for by its words, the copy
// nearest where it was; a highlight whose words are nowhere goes, a comment
// stays (clampMarks keeps it in range). Marks that match — every normal save
// — are left exactly as sent.
function refindSent(list, text, keepLost) {
  return list.map((m) => {
    if (!m.quote || text.slice(m.start, m.end).slice(0, 1000) === m.quote) return m;
    let best = -1;
    for (let i = text.indexOf(m.quote); i >= 0; i = text.indexOf(m.quote, i + 1)) {
      if (best < 0 || Math.abs(i - m.start) < Math.abs(best - m.start)) best = i;
      if (i > m.start && best >= 0 && i - m.start > Math.abs(best - m.start)) break;   // only further from here
    }
    if (best < 0) return keepLost ? m : null;
    const len = m.end > m.start ? m.end - m.start : m.quote.length;
    return Object.assign({}, m, { start: best, end: best + len });
  }).filter(Boolean);
}

// Offsets past the end of the text point at nothing. A highlight left with no
// words goes; a comment stays, at the end.
function clampMarks(list, max, keepEmpty) {
  if (!Array.isArray(list)) return list;
  const at = (n) => Math.min(Math.max(0, Number.isFinite(n) ? n : 0), max);
  return list
    .map((m) => (m && typeof m === 'object' ? Object.assign({}, m, { start: at(m.start), end: Math.max(at(m.start), at(m.end)) }) : null))
    .filter((m) => m && (keepEmpty || m.end > m.start));
}

// Where q (already lower-cased) first appears in text, case aside, as an
// offset into text itself. A few letters lower-case to two characters
// (İ → i̇), which pushes every later offset in the lowered copy along, so
// then the place is walked back to where it is in the original.
function foldedIndexOf(text, q) {
  const low = text.toLowerCase();
  const at = low.indexOf(q);
  if (at < 0 || low.length === text.length) return at;
  let li = 0;
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i));
    const n = ch.toLowerCase().length;
    if (li + n > at) return i;
    li += n; i += ch.length;
  }
  return text.length;
}

// About 80 characters of a note, on one line, with … where it was cut:
// around offset at (the words a search found), or how it begins when at is
// -1. Near the end there is less to show after the words, so more is shown
// before them; an emoji is never cut in half.
function snippetAround(text, at, len) {
  const SIZE = 80;
  let from = at >= 0 ? Math.max(0, at - 30) : 0;
  let to = Math.min(text.length, Math.max(from + SIZE, at >= 0 ? at + len + 10 : 0));
  if (to === text.length) from = Math.max(0, Math.min(from, to - SIZE));
  const low = (i) => { const c = text.charCodeAt(i); return c >= 0xdc00 && c <= 0xdfff; };
  if (from > 0 && low(from)) from--;
  if (to < text.length && low(to)) to++;
  return (from > 0 ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ').trim() + (to < text.length ? '…' : '');
}

function docSummary(d) {
  return {
    id: d.id, title: d.title || 'Untitled', tags: d.tags || [], folder: d.folder || '',
    status: d.status || 'active', pinned: !!d.pinned,
    projectId: d.projectId || null, learningId: d.learningId || null,
    taskId: d.taskId || null, ideaId: d.ideaId || null,
    version: d.version || 1, createdAt: d.createdAt, updatedAt: d.updatedAt,
    archivedAt: d.archivedAt || null,
    // For the pad's syntax colouring. Empty means markdown, which is what
    // every document written before the pad existed is.
    language: d.language || '',
  };
}

const ASSET_TYPES = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
  'image/webp': '.webp', 'image/svg+xml': '.svg', 'image/avif': '.avif',
};
const ASSET_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif' };

function readBody(req, cb, limit) {
  let body = '';
  let over = false;
  req.on('data', (c) => {
    if (over) return;
    body += c;
    if (body.length > (limit || MAX_DOC_BYTES) * 1.4) { over = true; cb(new Error('too large')); }
  });
  req.on('end', () => { if (!over) cb(null, body); });
}

// ---------------------------------------------------------------------------
// CALENDAR — read-only view of the user's real calendars via EventKit.
//
// Driving Calendar.app over Apple events takes ~11s for one week even when it
// returns nothing, so a small compiled helper (helpers/tn-calendar) answers the
// same query in milliseconds and works whether or not Calendar.app is running.
// Nothing here writes to a calendar, and no event data leaves the machine.
// ---------------------------------------------------------------------------
function calendarHelperPath() {
  // Packaged, the binary sits in the app bundle's Resources; in development it
  // is next to the source.
  const candidates = [
    process.env.TASKNOTES_CAL_HELPER,
    process.resourcesPath ? path.join(process.resourcesPath, 'helpers', 'tn-calendar') : null,
    path.join(__dirname, 'helpers', 'tn-calendar'),
  ].filter(Boolean);
  return candidates.find((p) => { try { return fs.existsSync(p); } catch { return false; } }) || null;
}

const CAL_TIMEOUT_MS = 25000;
function runCalendarHelper(args, cb) {
  const bin = calendarHelperPath();
  if (!bin) return cb(null, { error: 'helper-missing' });
  execFile(bin, args, { timeout: CAL_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
    let parsed = null;
    try { parsed = JSON.parse(String(stdout || '').trim()); } catch {}
    if (parsed) {
      // Normalise the helper's message into a stable code the UI can branch on.
      if (parsed.error && /not granted/i.test(parsed.error)) parsed.error = 'not-granted';
      return cb(null, parsed);
    }
    // Exit code 2 is our "not granted" signal; anything else is unexpected.
    if (err && err.killed) return cb(null, { error: 'timeout' });
    return cb(null, { error: (err && err.code === 2) ? 'not-granted' : 'helper-failed' });
  });
}

// Short-lived cache: the agenda is polled, and a fresh EventKit query per poll
// is wasteful when meetings change on the order of minutes.
const calCache = new Map();
const CAL_CACHE_MS = 60 * 1000;
function calCacheGet(key) {
  const hit = calCache.get(key);
  if (hit && Date.now() - hit.at < CAL_CACHE_MS) return hit.value;
  return null;
}
function calCacheSet(key, value) {
  calCache.set(key, { at: Date.now(), value });
  if (calCache.size > 60) calCache.delete(calCache.keys().next().value);
}

function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  // The logo, and any other picture the pages carry.
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function serveStatic(req, res) {
  // Strip the query BEFORE testing for the root, so "/?x=1" still serves the app.
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';
  // A document opened on its own, in a browser tab: /pad#<id>.
  if (urlPath === '/pad' || urlPath === '/pad/') urlPath = '/pad.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'text/plain' });
    res.end(data);
  });
}

// ---------------------------------------------------------------------------
// NUTRITION — calories, protein and bodyweight.
//
// Stored the way the rest of the app is. The long-lived stores — settings,
// the food library, weigh-ins — are ordinary collections, so they get atomic
// writes, server-side updatedAt and the /api/rev refresh like everything else.
// Each day's food log is a sidecar next to that day's tasks, so two laptops
// editing different days never touch the same file.
//
// Every rule about the numbers lives in public/nutrition-core.js, which the
// page loads too. This is only the storage and the HTTP around it.
//
// Nothing here removes data. "Deleting" a logged food or a weigh-in stamps
// deletedAt and keeps the record, so the page can offer Undo and a slip of the
// trackpad never costs a day's history; a saved food is archived, never
// dropped, because old entries may still point at it.
// ---------------------------------------------------------------------------
const Nutrition = require('./public/nutrition-core.js');
const nid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function nutritionFileFor(date) { return path.join(DATA_DIR, `${date}.nutrition.json`); }
function readNutritionDay(date) {
  try {
    const v = JSON.parse(fs.readFileSync(nutritionFileFor(date), 'utf8'));
    return Array.isArray(v && v.entries) ? v.entries : [];
  } catch { return []; }
}
function writeNutritionDay(date, entries) {
  const next = stampUpdated(readNutritionDay(date), entries);
  writeAtomic(nutritionFileFor(date), JSON.stringify({ date, entries: next }, null, 2));
}
// { date: entries } for the days in a window that have anything in them.
function nutritionDays(from, to) {
  const out = {};
  Nutrition.dayRange(from, to).forEach((d) => {
    const es = readNutritionDay(d);
    if (es.length) out[d] = es;
  });
  return out;
}
function nutritionSettings() { return Nutrition.normSettings(readCollection('nutrition')); }
// The starter foods go in once, when there has never been a library at all.
// Not when it is merely empty: archiving every food is a choice, and quietly
// re-seeding would undo it.
function nutritionFoods() {
  if (!fs.existsSync(collectionFile('nutrition-foods'))) {
    const now = Date.now();
    writeCollection('nutrition-foods', Nutrition.SEED_FOODS.map((f, i) =>
      Object.assign(Nutrition.normFood(f), { id: nid() + i, createdAt: now, updatedAt: now })));
  }
  return readCollection('nutrition-foods').map(Nutrition.normFood);
}
function nutritionWeights() { return readCollection('nutrition-weights'); }

// Everything the day screen needs, in one read. The page renders this; it does
// not re-add anything itself.
function nutritionDayView(date) {
  const settings = nutritionSettings();
  const entries = Nutrition.live(readNutritionDay(date));
  const totals = Nutrition.totals(entries);
  const targets = Nutrition.targetsFor(settings, date);
  return {
    date, goal: settings.goal, targets, totals,
    remaining: Nutrition.remaining(totals, targets),
    meals: Nutrition.byMeal(entries),
    weight: Nutrition.weightStats(nutritionWeights(), date),
  };
}

// A target is a positive number; fat and carbs may also be switched off (null).
function checkTarget(k, v) {
  if (v === null && (k === 'fat' || k === 'carbs')) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 20000) throw new Error(k + ' target must be a positive number');
  return n;
}
function checkKg(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 20 || n > 400) throw new Error('weight must be in kilograms, between 20 and 400');
  // To the hundredth: scales read 77.65, and rounding that to 77.7 loses it.
  return Math.round(n * 100) / 100;
}
const FOOD_FIELDS = ['name', 'brand', 'servingSize', 'servingUnit', 'calories', 'protein', 'carbs', 'fat', 'notes', 'estimate', 'archived'];

function handleNutrition(req, res, u) {
  const route = u.pathname.slice('/api/nutrition'.length) || '/';
  const M = req.method;
  const today = isoDate(new Date());
  const fail = (code, msg) => sendJSON(res, code, { error: msg });
  // A date in the query string, or a default. A malformed one is an error,
  // not silently today: logging lunch onto the wrong day is worse than a 400.
  const dateArg = (v, dflt) => {
    if (v == null || v === '') return dflt;
    const d = safeDate(String(v));
    if (!d) throw new Error('date must be YYYY-MM-DD');
    return d;
  };
  const withBody = (fn) => readBody(req, (err, raw) => {
    if (err) return fail(413, 'too large');
    let b;
    try { b = raw ? JSON.parse(raw) : {}; } catch { return fail(400, 'body is not JSON'); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(400, 'body must be an object');
    try { fn(b); } catch (e) { fail(400, String(e.message || e)); }
  }, 256 * 1024);
  const foodsById = () => new Map(nutritionFoods().map((f) => [f.id, f]));

  try {
    // ---------------------------------------------------------- settings
    if (route === '/settings') {
      if (M === 'GET') {
        const settings = nutritionSettings();
        return sendJSON(res, 200, { settings, today, targets: Nutrition.targetsFor(settings, today) });
      }
      if (M === 'PATCH') return withBody((b) => {
        let s = nutritionSettings();
        const from = dateArg(b.effectiveFrom, today);
        const t = {};
        ['calories', 'protein', 'fat', 'carbs'].forEach((k) => { if (b[k] !== undefined) t[k] = checkTarget(k, b[k]); });
        if (Object.keys(t).length) s = Nutrition.withTargets(s, t, from);
        if (b.goal !== undefined) {
          if (!Nutrition.GOALS.includes(b.goal)) throw new Error('goal must be one of ' + Nutrition.GOALS.join(', '));
          s.goal = b.goal;
        }
        if (b.weightKg !== undefined) s.weightKg = checkKg(b.weightKg);
        if (b.heightCm !== undefined) {
          const h = Number(b.heightCm);
          if (!Number.isFinite(h) || h < 100 || h > 250) throw new Error('height must be in centimetres');
          s.heightCm = Math.round(h);
        }
        if (b.age !== undefined) {
          const a = Number(b.age);
          if (!Number.isInteger(a) || a < 10 || a > 120) throw new Error('age must be a whole number of years');
          s.age = a;
        }
        s = Nutrition.normSettings(s);
        writeCollection('nutrition', s);
        sendJSON(res, 200, { ok: true, settings: s, effectiveFrom: from, targets: Nutrition.targetsFor(s, from) });
      });
    }

    // -------------------------------------------------------------- foods
    if (route === '/foods') {
      if (M === 'GET') {
        const all = nutritionFoods();
        const list = u.searchParams.get('include_archived') === 'true' ? all : all.filter((f) => !f.archived);
        const q = u.searchParams.get('q');
        return sendJSON(res, 200, {
          foods: q ? Nutrition.searchFoods(list, q) : list.slice().sort((a, b) => a.name.localeCompare(b.name)),
        });
      }
      if (M === 'POST') return withBody((b) => {
        const f = Nutrition.checkFood(Nutrition.normFood(b));
        const all = nutritionFoods();
        const clash = all.find((x) => !x.archived && x.name.toLowerCase() === f.name.toLowerCase()
          && (x.brand || '').toLowerCase() === (f.brand || '').toLowerCase());
        if (clash) return sendJSON(res, 409, { error: 'there is already a food called ' + f.name, food: clash });
        const now = Date.now();
        Object.assign(f, { id: nid(), archived: false, createdAt: now, updatedAt: now });
        writeCollection('nutrition-foods', all.concat(f));
        sendJSON(res, 201, { ok: true, food: f });
      });
      if (M === 'PATCH') return withBody((b) => {
        const id = u.searchParams.get('id');
        const all = nutritionFoods();
        const i = all.findIndex((x) => x.id === id);
        if (i < 0) return fail(404, 'no food with id ' + id);
        const patch = {};
        FOOD_FIELDS.forEach((k) => { if (b[k] !== undefined) patch[k] = b[k]; });
        all[i] = Nutrition.checkFood(Nutrition.normFood(Object.assign({}, all[i], patch,
          { id: all[i].id, createdAt: all[i].createdAt })));
        writeCollection('nutrition-foods', all);
        // Deliberately touches no day files: past entries keep what they logged.
        sendJSON(res, 200, { ok: true, food: nutritionFoods().find((x) => x.id === id) });
      });
    }

    // ---------------------------------------------------------------- day
    if (route === '/day' && M === 'GET') {
      return sendJSON(res, 200, nutritionDayView(dateArg(u.searchParams.get('date'), today)));
    }

    // ---------------------------------------------------------------- log
    if (route === '/log') {
      if (M === 'POST') return withBody((b) => {
        const date = dateArg(b.date, today);
        const meal = b.meal ? Nutrition.theMeal(b.meal) : Nutrition.mealForHour(new Date().getHours());
        let food;
        if (b.foodId) {
          food = nutritionFoods().find((f) => f.id === b.foodId);
          if (!food) return fail(404, 'no food with id ' + b.foodId);
          if (food.archived) throw new Error(food.name + ' is archived — restore it first');
        } else if (b.custom) {
          food = Nutrition.customFood(b.custom);
          // Saved to the library as well if asked, so the second time is quick.
          if (b.save) {
            const all = nutritionFoods();
            const now = Date.now();
            Object.assign(food, { id: nid(), createdAt: now, updatedAt: now });
            writeCollection('nutrition-foods', all.concat(food));
          }
        } else {
          throw new Error('say which food: foodId, or custom with its numbers');
        }
        const quantity = b.quantity == null && b.custom ? 1 : b.quantity;
        const entry = Nutrition.makeEntry(food, { meal, quantity, unit: b.unit, notes: b.notes });
        const now = Date.now();
        Object.assign(entry, { id: nid(), createdAt: now, updatedAt: now });
        writeNutritionDay(date, readNutritionDay(date).concat(entry));
        sendJSON(res, 201, { ok: true, entry, day: nutritionDayView(date) });
      });
      if (M === 'PATCH' || M === 'DELETE') {
        const date = dateArg(u.searchParams.get('date'), null);
        const id = u.searchParams.get('id');
        if (!date || !id) return fail(400, 'date and id are required');
        const entries = readNutritionDay(date);
        const i = entries.findIndex((e) => e.id === id);
        if (i < 0) return fail(404, 'no entry ' + id + ' on ' + date);
        if (M === 'DELETE') {
          entries[i] = Object.assign({}, entries[i], { deletedAt: entries[i].deletedAt || Date.now() });
          writeNutritionDay(date, entries);
          return sendJSON(res, 200, { ok: true, entry: entries[i], day: nutritionDayView(date) });
        }
        return withBody((b) => {
          let e = Object.assign({}, entries[i]);
          if (b.restore) delete e.deletedAt;
          if (b.quantity !== undefined || b.unit !== undefined) {
            e = Nutrition.requantify(e, b.quantity !== undefined ? b.quantity : e.quantity, b.unit);
          }
          if (b.meal !== undefined) e.meal = Nutrition.theMeal(b.meal);
          if (b.notes !== undefined) e.notes = String(b.notes || '').trim();
          if (b.name !== undefined) {
            const n = String(b.name || '').trim();
            if (!n) throw new Error('name cannot be empty');
            e.name = n;
          }
          entries[i] = e;
          writeNutritionDay(date, entries);
          sendJSON(res, 200, { ok: true, entry: e, day: nutritionDayView(date) });
        });
      }
    }

    // The same thing again, in the same meal.
    if (route === '/duplicate' && M === 'POST') return withBody((b) => {
      const date = dateArg(b.date, null);
      if (!date || !b.id) throw new Error('date and id are required');
      const entries = readNutritionDay(date);
      const src = Nutrition.live(entries).find((e) => e.id === b.id);
      if (!src) return fail(404, 'no entry ' + b.id + ' on ' + date);
      const [copy] = Nutrition.copyEntries([src], src.meal, foodsById());
      const now = Date.now();
      Object.assign(copy, { id: nid(), createdAt: now, updatedAt: now });
      writeNutritionDay(date, entries.concat(copy));
      sendJSON(res, 201, { ok: true, entry: copy, day: nutritionDayView(date) });
    });

    // Copy a meal from another day, or — with no fromDate — repeat the most
    // recent earlier one. That second form is "log my usual breakfast".
    if (route === '/copy' && M === 'POST') return withBody((b) => {
      const toDate = dateArg(b.toDate, today);
      const toMeal = Nutrition.theMeal(b.toMeal || b.meal);
      const fromMeal = Nutrition.theMeal(b.fromMeal || toMeal);
      let source;
      if (b.fromDate) {
        const fromDate = dateArg(b.fromDate, null);
        const es = Nutrition.live(readNutritionDay(fromDate)).filter((e) => e.meal === fromMeal);
        source = es.length ? { date: fromDate, entries: es } : null;
        if (!source) return fail(404, 'nothing in ' + Nutrition.MEAL_LABEL[fromMeal].toLowerCase() + ' on ' + fromDate);
      } else {
        const window = nutritionDays(Nutrition.shiftDay(toDate, -30), Nutrition.shiftDay(toDate, -1));
        source = Nutrition.lastMealBefore(window, toDate, fromMeal);
        if (!source) return fail(404, 'no earlier ' + Nutrition.MEAL_LABEL[fromMeal].toLowerCase() + ' in the last 30 days');
      }
      const now = Date.now();
      const copies = Nutrition.copyEntries(source.entries, toMeal, foodsById())
        .map((e, i) => Object.assign(e, { id: nid() + i, createdAt: now + i, updatedAt: now + i }));
      writeNutritionDay(toDate, readNutritionDay(toDate).concat(copies));
      sendJSON(res, 201, { ok: true, from: source.date, count: copies.length, entries: copies, day: nutritionDayView(toDate) });
    });

    // -------------------------------------------------------------- lists
    if (route === '/history' && M === 'GET') {
      const to = dateArg(u.searchParams.get('to'), today);
      const from = dateArg(u.searchParams.get('from'), Nutrition.shiftDay(to, -13));
      const settings = nutritionSettings();
      const w = Nutrition.weightByDay(nutritionWeights());
      const days = Nutrition.dayRange(from, to).map((d) => {
        const t = Nutrition.totals(readNutritionDay(d));
        return { date: d, logged: t.count > 0, totals: t, targets: Nutrition.targetsFor(settings, d),
          weight: w.has(d) ? w.get(d) : null };
      });
      return sendJSON(res, 200, { from, to, days });
    }
    if (route === '/summary' && M === 'GET') {
      const to = dateArg(u.searchParams.get('to'), today);
      const from = dateArg(u.searchParams.get('from'), Nutrition.shiftDay(to, -6));
      return sendJSON(res, 200, Nutrition.summary({
        days: nutritionDays(from, to), weights: nutritionWeights(), settings: nutritionSettings(), from, to,
      }));
    }
    if (route === '/quick' && M === 'GET') {
      const date = dateArg(u.searchParams.get('date'), today);
      const q = Nutrition.quickPicks(nutritionDays(Nutrition.shiftDay(date, -29), date), nutritionFoods());
      return sendJSON(res, 200, q);
    }

    // ------------------------------------------------------------ weights
    if (route === '/weights') {
      if (M === 'GET') {
        const to = dateArg(u.searchParams.get('to'), today);
        const from = dateArg(u.searchParams.get('from'), Nutrition.shiftDay(to, -89));
        const all = nutritionWeights();
        return sendJSON(res, 200, {
          from, to,
          weights: Nutrition.live(all).filter((w) => w.date >= from && w.date <= to)
            .sort((a, b) => (a.date < b.date ? 1 : -1)),
          trend: Nutrition.weightTrend(all, from, to),
          stats: Nutrition.weightStats(all, to),
        });
      }
      // One reading per day: logging again for a day corrects that day.
      if (M === 'POST') return withBody((b) => {
        const date = dateArg(b.date, today);
        const kg = checkKg(b.kg);
        const all = nutritionWeights();
        const now = Date.now();
        let w = all.find((x) => x && !x.deletedAt && x.date === date);
        const updated = !!w;
        if (w) w.kg = kg;
        else { w = { id: nid(), date, kg, createdAt: now, updatedAt: now }; all.push(w); }
        writeCollection('nutrition-weights', all);
        sendJSON(res, updated ? 200 : 201, { ok: true, updated, weight: w,
          stats: Nutrition.weightStats(nutritionWeights(), date) });
      });
      if (M === 'PATCH' || M === 'DELETE') {
        const id = u.searchParams.get('id');
        const all = nutritionWeights();
        const w = all.find((x) => x && x.id === id);
        if (!w) return fail(404, 'no weigh-in with id ' + id);
        if (M === 'DELETE') {
          w.deletedAt = w.deletedAt || Date.now();
          writeCollection('nutrition-weights', all);
          return sendJSON(res, 200, { ok: true, weight: w });
        }
        return withBody((b) => {
          if (b.restore) delete w.deletedAt;
          if (b.kg !== undefined) w.kg = checkKg(b.kg);
          if (b.date !== undefined) {
            const d = dateArg(b.date, null);
            if (all.some((x) => x !== w && !x.deletedAt && x.date === d)) throw new Error('there is already a weigh-in on ' + d);
            w.date = d;
          }
          writeCollection('nutrition-weights', all);
          sendJSON(res, 200, { ok: true, weight: w });
        });
      }
    }
  } catch (e) {
    return fail(400, String(e.message || e));
  }
  return fail(404, 'no such nutrition endpoint: ' + M + ' ' + u.pathname);
}

// ---------------------------------------------------------------------------
// GYM — workouts imported from a Hevy CSV export.
//
// Hevy has no API without Pro, so the file its phone app exports is the way
// in. Everything about that file and the numbers lives in gym.js; this is only
// the HTTP around it. gym.json is rewritten whole, atomically, on an import
// and read on each request: a few hundred KB, a few milliseconds. A workout
// goes only when asked: DELETE /api/gym/workout, or an import with replace.
// Workouts typed in by hand (POST /api/gym/workout) live in the same file.
// ---------------------------------------------------------------------------
const Gym = require('./gym');
const GYM_MAX_CSV = 20 * 1024 * 1024;
const GYM_MAX_WORKOUT = 1024 * 1024;
const GYM_NOT_MANUAL = 'Imported from Hevy — change it in Hevy and import again.';
// Every workout as the page and Claude get it: one never typed in is Hevy's.
const gymOut = (w) => (w.source ? w : Object.assign({}, w, { source: 'hevy' }));
const GYM_UNREADABLE = 'The saved workouts could not be read (gym.json is damaged). Importing the Hevy export again restores them.';

// Hevy titles are full of emoji. Sent as \u escapes the answer is plain ASCII
// on the wire, so a reader that joins chunks as strings — the MCP server does
// — can never cut a character in half.
function sendGymJSON(res, code, obj) {
  const s = JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(s);
}

// The body as bytes, decoded once at the end. readBody joins chunks as
// strings, which mangles any emoji that straddles two of them — and a title is
// half of a workout's id, so a mangled one would come back as a duplicate.
function readBytes(req, limit, cb) {
  const chunks = [];
  let size = 0, over = false;
  req.on('data', (c) => {
    if (over) return;
    size += c.length;
    if (size > limit) { over = true; chunks.length = 0; return cb(new Error('too large')); }
    chunks.push(c);
  });
  req.on('end', () => { if (!over) cb(null, Buffer.concat(chunks).toString('utf8')); });
  req.on('error', (e) => { if (!over) { over = true; cb(e); } });
}

function handleGym(req, res, u) {
  const route = u.pathname.slice('/api/gym'.length) || '/';
  const M = req.method;
  const fail = (code, msg, extra) => sendGymJSON(res, code, Object.assign({ error: msg }, extra || {}));
  const q = (k) => { const v = u.searchParams.get(k); return v == null || v === '' ? null : v; };
  const dayArg = (k) => {
    const v = q(k);
    if (v != null && !safeDate(v)) throw new Error(k + ' must be YYYY-MM-DD');
    return v;
  };
  const TOO_BIG = 'That file is too big for a Hevy export (over 20 MB).';

  try {
    // POST { csv, name, replace? } — or the CSV itself, sent as text/csv
    // (?replace=1). replace: the file is the whole export, so a workout it
    // lacks (deleted in Hevy) goes too; otherwise nothing is removed.
    if (route === '/import' && M === 'POST') {
      const rawCsv = /^text\/(csv|plain)/i.test(String(req.headers['content-type'] || ''));
      let replace = /^(1|true)$/i.test(q('replace') || '');
      return readBytes(req, rawCsv ? GYM_MAX_CSV : Math.ceil(GYM_MAX_CSV * 1.4), (err, raw) => {
        if (err) return fail(413, TOO_BIG);
        let csv = raw;
        if (!rawCsv) {
          let b;
          try { b = raw ? JSON.parse(raw) : {}; } catch { return fail(400, 'body is not JSON'); }
          csv = b && typeof b === 'object' ? b.csv : null;
          if (typeof csv !== 'string') return fail(400, 'Send the file\'s text as csv.');
          if (csv.length > GYM_MAX_CSV) return fail(413, TOO_BIG);
          if (b.replace === true) replace = true;
        }
        let parsed;
        try { parsed = Gym.parseHevyCsv(csv); } catch (e) { return fail(400, String(e.message || e)); }
        if (!parsed.workouts.length) {
          const s = parsed.skipped[0];
          return fail(400, parsed.rows
            ? 'No workouts could be read from that file' + (s ? ' (line ' + s.line + ': ' + s.reason + ')' : '') + '.'
            : 'That Hevy export has no workouts in it yet.', { skipped: parsed.skipped.length });
        }
        try {
          const cur = Gym.readGym(DATA_DIR);
          const m = Gym.mergeWorkouts(cur.workouts, parsed.workouts, { replace });
          const dates = parsed.workouts.map((w) => w.start.slice(0, 10)).sort();
          const out = {
            ok: true, added: m.added, updated: m.updated, unchanged: m.unchanged, removed: m.removed,
            total: m.workouts.length, skipped: parsed.skipped.length,
            skippedRows: parsed.skipped.slice(0, 20), rows: parsed.rows,
            from: dates[0], to: dates[dates.length - 1],
            // Workouts added by hand left beside one this import brought in
            // that looks like the same session — the page can offer to remove
            // the typed-in copy. (One whose time overlaps is taken over.)
            possibleDuplicates: m.possibleDuplicates,
          };
          // Nothing new, edited or gone: gym.json stays as it is. Rewriting it
          // only to move importedAt would be a sync commit, and a reload in
          // every other window, about nothing.
          if (!m.added && !m.updated && !m.removed && !cur.corrupt) {
            return sendGymJSON(res, 200, Object.assign(out, {
              upToDate: true, importedAt: cur.importedAt, rev: fileRev(Gym.file(DATA_DIR)),
            }));
          }
          const saved = Gym.writeGym(DATA_DIR, { importedAt: Date.now(), workouts: m.workouts });
          return sendGymJSON(res, 200, Object.assign(out, {
            total: saved.workouts.length, importedAt: saved.importedAt, rev: fileRev(Gym.file(DATA_DIR)),
          }));
        } catch (e) {
          return fail(500, 'Could not save the workouts: ' + String(e.message || e));
        }
      });
    }
    // One workout typed in by hand — the Gym page's Add workout, or Claude's
    // log_workout:
    //   POST /api/gym/workout         a new one → 201 { workout, rev }. An id
    //                                 (m_…) not already there is kept, so Undo
    //                                 after a delete brings back the same one.
    //   PUT /api/gym/workout/:id      changed → 200 { workout, rev }
    //   DELETE /api/gym/workout/:id   gone → 200 { removed: workout, rev }
    // Only one added by hand can be changed or removed this way: an imported
    // workout is Hevy's, and the next import would only put it back.
    const byHand = /^\/workout\/([^/]+)$/.exec(route);
    if ((route === '/workout' && M === 'POST') || (byHand && (M === 'PUT' || M === 'DELETE'))) {
      let id = null;
      if (byHand) {
        try { id = decodeURIComponent(byHand[1]); } catch { return fail(400, 'That workout id is not readable.'); }
      }
      // The one being changed or removed, once gym.json has been read — or the
      // answer that says why not.
      const target = (cur) => {
        if (cur.corrupt) return { no: [409, GYM_UNREADABLE] };
        const w = cur.workouts.find((x) => x.id === id);
        if (!w) return { no: [404, 'No workout ' + id + '.'] };
        if (!Gym.isManual(w)) return { no: [403, GYM_NOT_MANUAL] };
        return { w };
      };
      const save = (cur, workouts) => Gym.writeGym(DATA_DIR, { importedAt: cur.importedAt, workouts });
      if (M === 'DELETE') {
        const cur = Gym.readGym(DATA_DIR);
        const t = target(cur);
        if (t.no) return fail(t.no[0], t.no[1]);
        let saved;
        try { saved = save(cur, cur.workouts.filter((x) => x !== t.w)); } catch (e) {
          return fail(500, 'Could not save the workouts: ' + String(e.message || e));
        }
        return sendGymJSON(res, 200, { ok: true, removed: t.w, total: saved.workouts.length, rev: fileRev(Gym.file(DATA_DIR)) });
      }
      return readBytes(req, GYM_MAX_WORKOUT, (err, raw) => {
        if (err) return fail(413, 'That workout is too big to save.');
        let b;
        try { b = raw ? JSON.parse(raw) : null; } catch { return fail(400, 'body is not JSON'); }
        try {
          const cur = Gym.readGym(DATA_DIR);
          let keep;
          if (M === 'PUT') {
            const t = target(cur);
            if (t.no) return fail(t.no[0], t.no[1]);
            keep = t.w;
          } else if (cur.corrupt) return fail(409, GYM_UNREADABLE);
          let w;
          try { w = Gym.manualWorkout(b); } catch (e) { return fail(400, String(e.message || e)); }
          if (keep) {
            w = Object.assign({ id: keep.id }, w);
            const saved = save(cur, cur.workouts.map((x) => (x === keep ? w : x)));
            return sendGymJSON(res, 200, { ok: true, workout: w, total: saved.workouts.length, rev: fileRev(Gym.file(DATA_DIR)) });
          }
          const have = new Set(cur.workouts.map((x) => x.id));
          let newId = b.id == null || b.id === '' ? null : String(b.id);
          if (newId != null) {
            if (!Gym.MANUAL_ID.test(newId)) return fail(400, 'An id has to look like m_ and 12 hex digits — or leave it out.');
            if (have.has(newId)) return fail(409, 'That workout is already there.');
          } else {
            do newId = Gym.newManualId(); while (have.has(newId));
          }
          w = Object.assign({ id: newId }, w);
          const saved = save(cur, cur.workouts.concat([w]));
          return sendGymJSON(res, 201, { ok: true, workout: w, total: saved.workouts.length, rev: fileRev(Gym.file(DATA_DIR)) });
        } catch (e) {
          return fail(500, 'Could not save the workout: ' + String(e.message || e));
        }
      });
    }
    // DELETE /api/gym/workout?id= — one workout out, say a stray copy. The
    // Hevy file is the source, so importing it again brings back anything
    // still there.
    if (route === '/workout' && M === 'DELETE') {
      const id = q('id');
      if (!id) return fail(400, 'id is required');
      const cur = Gym.readGym(DATA_DIR);
      if (cur.corrupt) return fail(409, GYM_UNREADABLE);
      const w = cur.workouts.find((x) => x.id === id);
      if (!w) return fail(404, 'No workout ' + id + '.');
      const saved = Gym.writeGym(DATA_DIR, { importedAt: cur.importedAt, workouts: cur.workouts.filter((x) => x !== w) });
      return sendGymJSON(res, 200, {
        ok: true, removed: Gym.summarizeWorkout(w), total: saved.workouts.length,
        importedAt: saved.importedAt, rev: fileRev(Gym.file(DATA_DIR)),
      });
    }
    if (M !== 'GET') return fail(404, 'no such gym endpoint: ' + M + ' ' + u.pathname);
    const data = Gym.readGym(DATA_DIR);
    const corrupt = data.corrupt ? { corrupt: true } : {};

    // Every workout, newest first — or some of them, with from / to /
    // exercise / limit (what Claude asks for).
    if (route === '/') {
      const out = { workouts: data.workouts, importedAt: data.importedAt, total: data.workouts.length };
      const from = dayArg('from'), to = dayArg('to');
      if (from || to || q('exercise') || q('limit')) {
        const f = Gym.filterWorkouts(data.workouts, { from, to, exercise: q('exercise'), limit: q('limit') });
        out.workouts = f.workouts;
        out.matched = f.matched;
        if (f.exercises) out.exercises = f.exercises;
      }
      out.workouts = out.workouts.map(gymOut);
      return sendGymJSON(res, 200, Object.assign(out, corrupt));
    }
    if (route === '/exercises') return sendGymJSON(res, 200, Gym.exerciseList(data.workouts));
    if (route === '/exercise') {
      const name = q('name');
      if (!name) return fail(400, 'name is required');
      const h = Gym.exerciseHistory(data.workouts, name);
      if (!h) return fail(404, data.corrupt ? GYM_UNREADABLE : data.workouts.length ? 'No exercise matches "' + name + '".' : 'No workouts imported yet.');
      return sendGymJSON(res, 200, h);
    }
    if (route === '/summary') {
      const s = Gym.summary(data.workouts, { weeks: q('weeks') || 4, today: dayArg('today') || isoDate(new Date()) });
      return sendGymJSON(res, 200, Object.assign(s, { importedAt: data.importedAt }, corrupt));
    }
  } catch (e) {
    return fail(400, String(e.message || e));
  }
  return fail(404, 'no such gym endpoint: ' + M + ' ' + u.pathname);
}

// This server is for this Mac alone, and "listening on localhost" is not
// enough to make that true. A page on any website can send requests to
// localhost from your browser: CORS stops it reading the answers, but not
// writing — and DNS rebinding gets around the reading too, by pointing a
// hostname it controls at 127.0.0.1. So two checks, on every request:
//   - Host must name this machine. A rebinding page arrives with its own
//     hostname in Host, and is turned away before anything is read.
//   - A write carrying an Origin must come from one of this machine's own
//     pages. The app's windows, the pad in a browser tab and the MCP server
//     all pass; the MCP server sends no Origin at all.
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
function notLocal(req) {
  if (!LOCAL_HOST.test(String(req.headers.host || ''))) return 'host';
  const origin = req.headers.origin;
  if (origin && req.method !== 'GET' && req.method !== 'HEAD' && !LOCAL_ORIGIN.test(origin)) return 'origin';
  return null;
}

const server = http.createServer((req, res) => {
  const refused = notLocal(req);
  if (refused) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('Task Notes only answers this Mac (' + refused + ').');
  }
  const u = new URL(req.url, `http://localhost:${PORT}`);

  if (u.pathname === '/api/nutrition' || u.pathname.startsWith('/api/nutrition/')) return handleNutrition(req, res, u);
  if (u.pathname === '/api/gym' || u.pathname.startsWith('/api/gym/')) return handleGym(req, res, u);

  // API: /api/tasks?date=YYYY-MM-DD
  if (u.pathname === '/api/tasks') {
    const date = safeDate(u.searchParams.get('date'));
    if (!date) return sendJSON(res, 400, { error: 'bad date' });

    if (req.method === 'GET') {
      return sendJSON(res, 200, { date, tasks: readTasks(date) });
    }

    if (req.method === 'PUT') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const tasks = JSON.parse(body);
          if (!Array.isArray(tasks)) throw new Error('not array');
          writeTasks(date, tasks);
          sendJSON(res, 200, { ok: true, rev: fileRev(fileFor(date)) });
        } catch {
          sendJSON(res, 400, { error: 'bad body' });
        }
      });
      return;
    }

    // Append a single task. The whole-array PUT above is right for the app,
    // which holds the day in memory — but wrong for anyone else, who would be
    // reading an array and writing it back a moment later, quietly discarding
    // whatever the app did in between. The read and the write happen here.
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const t = JSON.parse(body);
          if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('not an object');
          if (!String(t.text || '').trim()) throw new Error('no text');
          const task = Object.assign({
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            status: 'todo', createdAt: Date.now(),
          }, t);
          const arr = readTasks(date);
          arr.push(task);
          writeTasks(date, arr);
          sendJSON(res, 200, { ok: true, task, rev: fileRev(fileFor(date)) });
        } catch (e) {
          sendJSON(res, 400, { error: String(e.message || 'bad body') });
        }
      });
      return;
    }

    // Change fields on one task without rewriting the day around it.
    if (req.method === 'PATCH') {
      const id = u.searchParams.get('id');
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const patch = JSON.parse(body);
          if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('not an object');
          const arr = readTasks(date);
          const t = arr.find((x) => x.id === id);
          if (!t) return sendJSON(res, 404, { error: 'no such task on ' + date });
          // Identity and lineage are not editable content.
          ['id', 'srcId', 'carriedAs', 'carriedNote', 'carried'].forEach((k) => delete patch[k]);
          if (patch.status === 'done' && t.status !== 'done' && patch.doneAt == null) patch.doneAt = Date.now();
          if (patch.status && patch.status !== 'done') patch.doneAt = null;
          Object.assign(t, patch);
          writeTasks(date, arr);
          sendJSON(res, 200, { ok: true, task: t, rev: fileRev(fileFor(date)) });
        } catch (e) { sendJSON(res, 400, { error: String(e.message || 'bad body') }); }
      });
      return;
    }

    res.writeHead(405);
    return res.end('Method not allowed');
  }

  // API: POST /api/tasks/park?date=&id=  — off the board, into the backlog.
  // One operation on purpose: the two halves must not be able to happen
  // separately, because a task removed but not parked is simply gone, and
  // nothing here deletes.
  if (u.pathname === '/api/tasks/park' && req.method === 'POST') {
    const date = safeDate(u.searchParams.get('date'));
    const id = u.searchParams.get('id');
    if (!date) return sendJSON(res, 400, { error: 'bad date' });
    readBody(req, (err, body) => {
      if (err) return sendJSON(res, 413, { error: 'too large' });
      let p = {};
      try { p = body ? JSON.parse(body) : {}; } catch { return sendJSON(res, 400, { error: 'bad body' }); }
      const arr = readTasks(date);
      const t = arr.find((x) => x.id === id);
      if (!t) return sendJSON(res, 404, { error: 'no such task on ' + date });
      const item = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        createdAt: Date.now(),
        text: t.text, note: t.note || '', estimateMin: t.estimateMin || null,
        projectId: t.projectId || null,
        pickupDate: p.pickupDate !== undefined ? p.pickupDate : (t.pickupDate || null),
        fromTaskId: t.id, promotedTo: null, promotedOn: null, notifiedOn: null,
      };
      const bl = readCollection('backlog');
      bl.unshift(item);
      writeCollection('backlog', bl);
      // A carried task walks back onto tomorrow's board unless the day it left
      // remembers letting it go.
      const meta = readMeta(date) || {};
      if (t.srcId) {
        if (!Array.isArray(meta.carryDropped)) meta.carryDropped = [];
        if (!meta.carryDropped.includes(t.srcId)) meta.carryDropped.push(t.srcId);
      }
      const left = arr.filter((x) => x.id !== id);
      if (!left.length) meta.noCarry = true;
      writeMeta(date, meta);
      writeTasks(date, left);
      sendJSON(res, 200, { ok: true, item, rev: fileRev(fileFor(date)) });
    });
    return;
  }

  // API: /api/meta?date=YYYY-MM-DD  — per-day info (login/logout/location/focus)
  if (u.pathname === '/api/meta') {
    const date = safeDate(u.searchParams.get('date'));
    if (!date) return sendJSON(res, 400, { error: 'bad date' });

    if (req.method === 'GET') {
      return sendJSON(res, 200, { date, meta: readMeta(date) });
    }

    if (req.method === 'PUT') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const meta = JSON.parse(body);
          if (typeof meta !== 'object' || Array.isArray(meta)) throw new Error('not object');
          writeMeta(date, meta);
          sendJSON(res, 200, { ok: true });
        } catch {
          sendJSON(res, 400, { error: 'bad body' });
        }
      });
      return;
    }

    // Merge a few fields without sending the whole day back. `appendSession`
    // is spelled out rather than done by patching `sessions`, because a second
    // writer reading the array and putting it back would drop whatever the app
    // added to it meanwhile — and the app adds to it every time you focus.
    if (req.method === 'PATCH') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const patch = JSON.parse(body);
          if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('not an object');
          const meta = readMeta(date) || {};
          const add = patch.appendSession;
          delete patch.appendSession;
          delete patch.sessions;                  // only ever appended, never replaced here
          Object.assign(meta, patch);
          if (add && typeof add === 'object' && !Array.isArray(add)) {
            if (!Array.isArray(meta.sessions)) meta.sessions = [];
            meta.sessions.push(add);
          }
          writeMeta(date, meta);
          sendJSON(res, 200, { ok: true, meta });
        } catch (e) { sendJSON(res, 400, { error: String(e.message || 'bad body') }); }
      });
      return;
    }

    res.writeHead(405);
    return res.end('Method not allowed');
  }

  // API: /api/summary?from=YYYY-MM-DD&to=YYYY-MM-DD — aggregate stats over a range
  if (u.pathname === '/api/summary' && req.method === 'GET') {
    const from = safeDate(u.searchParams.get('from'));
    const to = safeDate(u.searchParams.get('to'));
    if (!from || !to) return sendJSON(res, 400, { error: 'bad range' });

    let totalFocus = 0, office = 0, home = 0, finished = 0, total = 0, workedMins = 0;
    let estMin = 0, actualFocusSec = 0, estCount = 0;
    const perDay = daysInRange(from, to).map((date) => {
      const tasks = readTasks(date);
      const m = readMeta(date);
      const f = metaFocusSeconds(m);
      const fin = tasks.filter((t) => (t.status || (t.done ? 'done' : 'todo')) === 'done').length;
      totalFocus += f; total += tasks.length; finished += fin;

      // Estimate accuracy: for finished tasks that had an estimate, compare to focused time
      const sessions = Array.isArray(m.sessions) ? m.sessions : [];
      tasks.forEach((t) => {
        const status = t.status || (t.done ? 'done' : 'todo');
        if (status === 'done' && t.estimateMin) {
          estMin += t.estimateMin;
          actualFocusSec += sessions.filter((s) => s.taskId === t.id).reduce((a, s) => a + sessionSec(s), 0);
          estCount++;
        }
      });
      if (m.location === 'office') office++;
      if (m.location === 'home') home++;
      let wm = 0;
      if (m.login && m.logout) {
        const [lh, lm] = m.login.split(':').map(Number);
        const [oh, om] = m.logout.split(':').map(Number);
        wm = Math.max(0, (oh * 60 + om) - (lh * 60 + lm));
        workedMins += wm;
      }
      const dow = new Date(date + 'T00:00:00').getDay();
      const effType = (m.dayType === 'work' || m.dayType === 'off') ? m.dayType : ((dow === 0 || dow === 6) ? 'off' : 'work');
      return { date, dow, dayType: effType, offLabel: m.offLabel || '',
               focusSeconds: f, finished: fin, total: tasks.length,
               location: m.location || '', login: m.login || '', logout: m.logout || '', workedMins: wm };
    });
    return sendJSON(res, 200, {
      from, to, totalFocusSeconds: totalFocus, workedMins,
      officeDays: office, homeDays: home, finished, total, perDay,
      estimatedMin: estMin, actualFocusedSec: actualFocusSec, estimatedCount: estCount,
    });
  }

  // API: /api/spotify/search?q=…  → catalog search (needs app credentials)
  if (u.pathname === '/api/spotify/search' && req.method === 'GET') {
    const q = (u.searchParams.get('q') || '').trim();
    if (!spotifyCreds()) return sendJSON(res, 200, { needsSetup: true, results: [] });
    if (!q) return sendJSON(res, 200, { results: [] });
    return spotifySearch(q, (err, results) => {
      if (err) return sendJSON(res, 200, { error: err.message, results: [] });
      sendJSON(res, 200, { results });
    });
  }

  // API: /api/spotify/play?uri=spotify:track:…  → play a specific track in the desktop app
  if (u.pathname === '/api/spotify/play' && req.method === 'POST') {
    if (process.platform !== 'darwin') return sendJSON(res, 200, { ok: false, supported: false });
    const uri = u.searchParams.get('uri') || '';
    if (!/^spotify:(track|album|playlist|artist):[A-Za-z0-9]+$/.test(uri)) return sendJSON(res, 400, { error: 'bad uri' });
    // Play the track but keep the user where they are — capture the frontmost app,
    // play in Spotify, then restore focus so we don't yank them into Spotify.
    const playScript = [
      'set prevApp to (path to frontmost application as text)',
      `tell application "Spotify" to play track "${uri}"`,
      'try',
      '  tell application prevApp to activate',
      'end try',
    ].join('\n');
    return runOsa(playScript, (err, out, serr) => {
      if (err) {
        const denied = /-1743|not authoriz/i.test(serr + ' ' + (err.message || ''));
        return sendJSON(res, 200, { ok: false, needsPermission: denied });
      }
      sendJSON(res, 200, { ok: true });
    });
  }

  // The user's own playlists
  if (u.pathname === '/api/spotify/myplaylists' && req.method === 'GET') {
    return spotifyUserToken((err, token) => {
      if (err) return sendJSON(res, 200, { needsAuth: true, playlists: [] });
      httpsJson({ hostname: 'api.spotify.com', path: '/v1/me/playlists?limit=50', headers: { Authorization: 'Bearer ' + token } },
        null, (e, code, j) => {
          if (code === 403) return sendJSON(res, 200, { restricted: true, playlists: [] });
          const playlists = ((j && j.items) || []).filter(Boolean).map((pl) => ({
            type: 'playlist', name: pl.name, uri: pl.uri,
            sub: 'Playlist · ' + ((pl.owner && pl.owner.display_name) || ''),
            image: (pl.images && pl.images[0] && pl.images[0].url) || '',
          }));
          sendJSON(res, 200, { playlists });
        });
    });
  }

  // Spotify user login: redirect to the consent screen
  if (u.pathname === '/api/spotify/auth' && req.method === 'GET') {
    const creds = spotifyCreds();
    if (!creds) return sendJSON(res, 200, { needsSetup: true });
    const authUrl = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
      client_id: creds.id, response_type: 'code', redirect_uri: SPOTIFY_REDIRECT, scope: SPOTIFY_SCOPE, show_dialog: 'true',
    }).toString();
    res.writeHead(302, { Location: authUrl });
    return res.end();
  }

  // OAuth callback: exchange the code for tokens and store them
  if (u.pathname === '/callback' && req.method === 'GET') {
    const code = u.searchParams.get('code');
    if (!code) { res.writeHead(400); return res.end('Missing code'); }
    return tokenPost({ grant_type: 'authorization_code', code, redirect_uri: SPOTIFY_REDIRECT }, (err, j) => {
      const ok = !err && j && j.refresh_token;
      if (ok) writeUserTok({ refreshToken: j.refresh_token, accessToken: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 });
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html><meta charset=utf8><body style="background:#0b0c11;color:#eef0f7;font-family:-apple-system,sans-serif;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:44px">${ok ? '💚' : '⚠️'}</div><h2>${ok ? 'Connected to Spotify!' : 'Could not connect'}</h2><p style="color:#a6adbf">${ok ? 'You can close this tab and go back to Task Notes.' : 'Please try again.'}</p></div>`);
    });
  }

  // Like / unlike the current (or given) track
  if (u.pathname === '/api/spotify/like' && (req.method === 'POST' || req.method === 'DELETE')) {
    const id = trackIdFromUri(u.searchParams.get('uri'));
    if (!id) return sendJSON(res, 400, { error: 'bad uri' });
    return spotifyUserToken((err, token) => {
      if (err) return sendJSON(res, 200, { needsAuth: true });
      httpsJson({
        hostname: 'api.spotify.com', path: '/v1/me/tracks?ids=' + id, method: req.method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Length': 0 },
      }, null, (e, code) => sendJSON(res, 200, {
        ok: code >= 200 && code < 300, liked: req.method === 'POST',
        status: code, restricted: code === 403,
      }));
    });
  }

  // Is the current (or given) track already liked?
  if (u.pathname === '/api/spotify/liked' && req.method === 'GET') {
    const id = trackIdFromUri(u.searchParams.get('uri'));
    if (!id) return sendJSON(res, 200, { liked: false, authed: !!readUserTok() });
    return spotifyUserToken((err, token) => {
      if (err) return sendJSON(res, 200, { liked: false, authed: false });
      httpsJson({ hostname: 'api.spotify.com', path: '/v1/me/tracks/contains?ids=' + id, headers: { Authorization: 'Bearer ' + token } },
        null, (e, code, j) => sendJSON(res, 200, { liked: Array.isArray(j) && j[0] === true, authed: true }));
    });
  }

  // API: /api/spotify — GET current track; POST ?action=playpause|next|previous
  if (u.pathname === '/api/spotify') {
    if (process.platform !== 'darwin') return sendJSON(res, 200, { running: false, supported: false });

    const readAndSend = () => runOsa(SPOTIFY_READ, (err, out, serr) => {
      if (err) {
        const denied = /-1743|not authoriz/i.test(serr + ' ' + (err.message || ''));
        return sendJSON(res, 200, { running: false, needsPermission: denied });
      }
      if (!out || out === 'notrunning') return sendJSON(res, 200, { running: false });
      const [state, name, artist, dur, pos, art, album, uri, vol, shuf, rep] = out.split('||');
      sendJSON(res, 200, {
        running: true, state, name, artist, durationSec: +dur, positionSec: +pos,
        artworkUrl: art || '', album: album || '', uri: uri || '',
        volume: +vol, shuffling: shuf === 'true', repeating: rep === 'true',
      });
    });

    if (req.method === 'GET') return readAndSend();

    if (req.method === 'POST') {
      const a = u.searchParams.get('action');
      let cmd = null;
      if (SPOTIFY_ACTIONS[a]) cmd = `tell application "Spotify" to ${SPOTIFY_ACTIONS[a]}`;
      else if (a === 'shuffle') cmd = 'tell application "Spotify" to set shuffling to not shuffling';
      else if (a === 'repeat') cmd = 'tell application "Spotify" to set repeating to not repeating';
      else if (a === 'volume') {
        const v = Math.max(0, Math.min(100, parseInt(u.searchParams.get('value'), 10) || 0));
        cmd = `tell application "Spotify" to set sound volume to ${v}`;
      } else if (a === 'seek') {
        const p = Math.max(0, parseInt(u.searchParams.get('value'), 10) || 0);
        cmd = `tell application "Spotify" to set player position to ${p}`;
      }
      if (!cmd) return sendJSON(res, 400, { error: 'bad action' });
      return runOsa(cmd, (err, out, serr) => {
        if (err) {
          const denied = /-1743|not authoriz/i.test(serr + ' ' + (err.message || ''));
          return sendJSON(res, 200, { ok: false, needsPermission: denied });
        }
        setTimeout(readAndSend, 150);
      });
    }

    res.writeHead(405);
    return res.end('Method not allowed');
  }

  // API: /api/projects — the long-lived projects/goals/learning store
  if (u.pathname === '/api/projects') {
    const f = path.join(DATA_DIR, 'projects.json');
    if (req.method === 'GET') {
      let projects = [];
      try { projects = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
      return sendJSON(res, 200, { projects: Array.isArray(projects) ? projects : [] });
    }
    if (req.method === 'PUT') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const projects = JSON.parse(body);
          if (!Array.isArray(projects)) throw new Error('not array');
          writeAtomic(f, JSON.stringify(projects, null, 2));
          sendJSON(res, 200, { ok: true });
        } catch { sendJSON(res, 400, { error: 'bad body' }); }
      });
      return;
    }
    res.writeHead(405);
    return res.end('Method not allowed');
  }

  // API: /api/store?name=projects|learning|ideas|activity|reviews
  // Generic persistence for the long-lived stores. GET returns the whole
  // collection; PUT replaces it (the client owns the merge, same as projects).
  if (u.pathname === '/api/store') {
    const name = u.searchParams.get('name');
    if (!Object.prototype.hasOwnProperty.call(COLLECTIONS, name)) {
      return sendJSON(res, 400, { error: 'unknown collection' });
    }
    if (req.method === 'GET') {
      return sendJSON(res, 200, { name, value: readCollection(name) });
    }
    if (req.method === 'PUT') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const value = JSON.parse(body);
          const wantObject = OBJECT_COLLECTIONS.has(name);
          const ok = wantObject
            ? (value && typeof value === 'object' && !Array.isArray(value))
            : Array.isArray(value);
          if (!ok) throw new Error('shape');
          writeCollection(name, value);
          sendJSON(res, 200, { ok: true, rev: fileRev(collectionFile(name)) });
        } catch { sendJSON(res, 400, { error: 'bad body' }); }
      });
      return;
    }
    // Prepend one item, read and write in the same place — see the note on
    // POST /api/tasks. Only for the array stores; `reviews` is a map.
    if (req.method === 'POST') {
      if (OBJECT_COLLECTIONS.has(name)) return sendJSON(res, 400, { error: 'not a list' });
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const item = JSON.parse(body);
          if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('not an object');
          const rec = Object.assign({
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            createdAt: Date.now(),
          }, item);
          const arr = readCollection(name);
          arr.unshift(rec);
          writeCollection(name, arr);
          sendJSON(res, 200, { ok: true, item: rec, rev: fileRev(collectionFile(name)) });
        } catch (e) { sendJSON(res, 400, { error: String(e.message || 'bad body') }); }
      });
      return;
    }
    // Change one item in place. The alternative — read the whole collection,
    // edit it, PUT it back — loses whatever the app wrote in between, and the
    // app is usually open while this runs.
    if (req.method === 'PATCH') {
      const id = u.searchParams.get('id');
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const patch = JSON.parse(body);
          if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('not an object');
          // `reviews` and `settings` are maps, not lists. With an id the patch
          // merges into that key (a week-start, for a review); without one it
          // merges at the top, one level deep, so changing a single setting
          // does not wipe its neighbours.
          if (OBJECT_COLLECTIONS.has(name)) {
            const cur = readCollection(name);
            if (id) cur[id] = Object.assign({}, cur[id] || {}, patch);
            else Object.keys(patch).forEach((k) => {
              const a = cur[k], b = patch[k];
              const bothPlain = a && b && typeof a === 'object' && typeof b === 'object'
                && !Array.isArray(a) && !Array.isArray(b);
              cur[k] = bothPlain ? Object.assign({}, a, b) : b;
            });
            writeCollection(name, cur);
            return sendJSON(res, 200, { ok: true, value: id ? cur[id] : cur, rev: fileRev(collectionFile(name)) });
          }
          const arr = readCollection(name);
          const item = arr.find((x) => x && x.id === id);
          if (!item) return sendJSON(res, 404, { error: 'no such item in ' + name });
          delete patch.id; delete patch.createdAt;           // identity is not content
          Object.assign(item, patch);
          writeCollection(name, arr);
          sendJSON(res, 200, { ok: true, item, rev: fileRev(collectionFile(name)) });
        } catch (e) { sendJSON(res, 400, { error: String(e.message || 'bad body') }); }
      });
      return;
    }
    res.writeHead(405);
    return res.end('Method not allowed');
  }

  // API: /api/alldays[?from=&to=] — every day's tasks + meta in one shot.
  // Powers the global Tasks view, project progress and the Weekly Review, so
  // that all of those read the *same* underlying per-day task records.
  if (u.pathname === '/api/alldays' && req.method === 'GET') {
    const from = safeDate(u.searchParams.get('from'));
    const to = safeDate(u.searchParams.get('to'));
    let dates = fs.readdirSync(DATA_DIR)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .map((f) => f.replace('.json', ''))
      .sort();
    if (from) dates = dates.filter((d) => d >= from);
    if (to) dates = dates.filter((d) => d <= to);
    const days = dates.map((date) => {
      const m = readMeta(date);
      return {
        date,
        tasks: readTasks(date),
        sessions: Array.isArray(m.sessions) ? m.sessions : [],
        focusSeconds: metaFocusSeconds(m),
        dayType: m.dayType || '',
        offLabel: m.offLabel || '',
        location: m.location || '',
        learning: m.learning || null,
      };
    });
    return sendJSON(res, 200, { days });
  }

  // ---- Assets: images embedded in documents -------------------------------
  // Stored under data/assets/<docId>/ and served back from the same origin, so
  // an image survives reload and packaging (never a blob: URL).
  if (u.pathname === '/api/assets' && req.method === 'POST') {
    const docId = u.searchParams.get('doc');
    if (!docIdOk(docId)) return sendJSON(res, 400, { error: 'bad doc id' });
    readBody(req, (err, body) => {
      if (err) return sendJSON(res, 413, { error: 'file too large' });
      let payload;
      try { payload = JSON.parse(body); } catch { return sendJSON(res, 400, { error: 'bad body' }); }
      const ext = ASSET_TYPES[payload.type];
      if (!ext) return sendJSON(res, 415, { error: 'unsupported image type' });
      let buf;
      try { buf = Buffer.from(String(payload.data || ''), 'base64'); }
      catch { return sendJSON(res, 400, { error: 'bad data' }); }
      if (!buf.length) return sendJSON(res, 400, { error: 'empty file' });
      if (buf.length > MAX_ASSET_BYTES) return sendJSON(res, 413, { error: 'file too large' });
      const dir = path.join(ASSETS_DIR(), docId);
      ensureDir(dir);
      const name = Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + ext;
      try { fs.writeFileSync(path.join(dir, name), buf); }
      catch { return sendJSON(res, 500, { error: 'write failed' }); }
      return sendJSON(res, 201, { url: `/assets/${docId}/${name}`, name, bytes: buf.length });
    }, MAX_ASSET_BYTES);
    return;
  }
  if (u.pathname.startsWith('/assets/') && req.method === 'GET') {
    const parts = u.pathname.split('/').filter(Boolean); // assets, docId, file
    if (parts.length !== 3 || !docIdOk(parts[1]) || !/^[A-Za-z0-9_.-]+$/.test(parts[2]) || parts[2].includes('..')) {
      res.writeHead(404); return res.end('Not found');
    }
    const file = path.join(ASSETS_DIR(), parts[1], parts[2]);
    if (!file.startsWith(ASSETS_DIR())) { res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(file, (e, data) => {
      if (e) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, {
        'Content-Type': ASSET_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=31536000, immutable',
        // Served content is user-supplied; never let an SVG script run inline.
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(data);
    });
    return;
  }

  // ---- Document folders ---------------------------------------------------
  // A folder is a path, "Engineering/Kafka", and only exists as the `folder`
  // on each document — so one with nothing in it would vanish.
  // doc-folders.json keeps the ones made by hand; the list is those, every
  // folder a live document is filed in, and every folder above either.
  // Renaming, moving and removing carry the whole subtree with them, archived
  // documents included, so a restored document goes back to where it was.
  if (u.pathname === '/api/doc-folders') {
    const docsFile = path.join(DATA_DIR, 'documents.json');
    const keptFile = path.join(DATA_DIR, 'doc-folders.json');
    const readDocs = () => { try { const v = JSON.parse(fs.readFileSync(docsFile, 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } };
    const writeDocs = (arr) => writeAtomic(docsFile, JSON.stringify(arr, null, 2));
    const readKept = () => { try { const v = JSON.parse(fs.readFileSync(keptFile, 'utf8')); return Array.isArray(v) ? v.map(cleanFolder).filter(Boolean) : []; } catch { return []; } };
    const writeKept = (arr) => writeAtomic(keptFile, JSON.stringify([...new Set(arr)].sort((a, b) => a.localeCompare(b)), null, 2));
    const allFolders = () => {
      const out = new Set();
      readKept().concat(readDocs().filter((d) => d.status !== 'archived').map((d) => cleanFolder(d.folder)))
        .filter(Boolean).forEach((f) => {
          const segs = f.split('/');
          for (let i = 1; i <= segs.length; i++) out.add(segs.slice(0, i).join('/'));
        });
      return [...out].sort((a, b) => a.localeCompare(b));
    };
    const within = (f, top) => f === top || f.startsWith(top + '/');
    const parentOf = (f) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '');

    if (req.method === 'GET') return sendJSON(res, 200, { folders: allFolders() });

    readBody(req, (err, body) => {
      if (err) return sendJSON(res, 413, { error: 'too large' });
      let p; try { p = JSON.parse(body || '{}'); } catch { return sendJSON(res, 400, { error: 'bad body' }); }

      // Remove one, { name, remove: true }. Nothing in it is lost: every
      // document anywhere under it goes up to its parent (or the top level),
      // and what moved comes back so the pad can offer Undo. A POST, not a
      // DELETE — the pad never sends one of those.
      if (req.method === 'POST' && p.remove === true) {
        const name = cleanFolder(p.name);
        if (!folderOk(name)) return sendJSON(res, 400, { error: 'bad name' });
        const up = parentOf(name);
        const docs = readDocs();
        const moved = [];
        docs.forEach((d) => {
          const f = cleanFolder(d.folder);
          if (f && within(f, name)) { moved.push({ id: d.id, folder: f }); d.folder = up; }
        });
        if (moved.length) writeDocs(docs);
        const kept = readKept();
        const removed = kept.filter((f) => within(f, name));
        // The parent stays, even if this was all that was holding it up.
        writeKept(kept.filter((f) => !within(f, name)).concat(up ? [up] : []));
        return sendJSON(res, 200, { moved, removed, folders: allFolders() });
      }

      // Make one — "A/B" makes B inside A. Asking again for one that exists
      // is not an error: the pad does it to keep a folder around when its
      // last document moves out.
      if (req.method === 'POST') {
        const name = cleanFolder(p.name);
        if (!folderOk(name)) return sendJSON(res, 400, { error: 'bad name' });
        const existed = allFolders().includes(name);
        const kept = readKept();
        if (!kept.includes(name)) writeKept(kept.concat(name));
        return sendJSON(res, existed ? 200 : 201, { folder: name, folders: allFolders() });
      }

      // Rename or move, { from, to }: "A/B" → "A/C" renames, → "D/B" moves it
      // into D. Everything under it comes along. Onto a folder that already
      // exists is refused unless `merge` says to pour one into the other.
      if (req.method === 'PUT') {
        const from = cleanFolder(p.from), to = cleanFolder(p.to);
        if (!folderOk(from) || !folderOk(to)) return sendJSON(res, 400, { error: 'bad name' });
        const before = allFolders();
        if (!before.includes(from)) return sendJSON(res, 404, { error: 'no such folder' });
        if (from === to) return sendJSON(res, 200, { folder: to, moved: [], folders: before });
        if (within(to, from)) return sendJSON(res, 400, { error: 'a folder cannot go inside itself' });
        if (before.includes(to) && !p.merge) return sendJSON(res, 409, { error: 'exists' });
        const re = (f) => to + f.slice(from.length);
        const docs = readDocs();
        const moved = [];
        docs.forEach((d) => {
          const f = cleanFolder(d.folder);
          if (f && within(f, from)) { d.folder = re(f); moved.push(d.id); }
        });
        if (moved.length) writeDocs(docs);
        // Where it came from stays, like the parent on a remove.
        const up = parentOf(from);
        writeKept(readKept().map((f) => (within(f, from) ? re(f) : f)).concat(to, up ? [up] : []));
        return sendJSON(res, 200, { folder: to, moved, folders: allFolders() });
      }
      res.writeHead(405); res.end('Method not allowed');
    });
    return;
  }

  // ---- Documents ----------------------------------------------------------
  if (u.pathname === '/api/documents') {
    const docsFile = path.join(DATA_DIR, 'documents.json');
    const readDocs = () => { try { const v = JSON.parse(fs.readFileSync(docsFile, 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } };
    const writeDocs = (arr) => writeAtomic(docsFile, JSON.stringify(arr, null, 2));

    if (req.method === 'GET') {
      const docs = readDocs();
      const q = (u.searchParams.get('q') || '').trim().toLowerCase();
      const tag = (u.searchParams.get('tag') || '').trim().toLowerCase();
      const includeArchived = u.searchParams.get('include_archived') === 'true';
      let list = docs.filter((d) => includeArchived || d.status !== 'archived');
      if (tag) list = list.filter((d) => (d.tags || []).some((t) => String(t).toLowerCase() === tag));
      ['projectId', 'learningId', 'taskId', 'ideaId'].forEach((k) => {
        const v = u.searchParams.get(k);
        if (v) list = list.filter((d) => d[k] === v);
      });
      // Free-text runs over title, tags and the body — the body is only read
      // when a query is actually present, so plain listing stays cheap.
      let out = list.map(docSummary);
      if (q) {
        out = [];
        list.forEach((d) => {
          const inTitle = (d.title || '').toLowerCase().includes(q);
          const inTags = (d.tags || []).some((t) => String(t).toLowerCase().includes(q));
          const body = readDocBody(d.id);
          const at = foldedIndexOf(body, q);
          if (!inTitle && !inTags && at < 0) return;
          const s = docSummary(d);
          // A little of the note, so a result says why it is one: around the
          // first place the words appear, or — when only the title or a tag
          // matched — how the note begins.
          s.snippet = snippetAround(body, at, q.length);
          s.matchedTitle = inTitle; s.matchedTags = inTags;
          out.push(s);
        });
      }
      out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return sendJSON(res, 200, { documents: out });
    }

    if (req.method === 'POST') {
      readBody(req, (err, body) => {
        if (err) return sendJSON(res, 413, { error: 'too large' });
        let p; try { p = JSON.parse(body); } catch { return sendJSON(res, 400, { error: 'bad body' }); }
        const docs = readDocs();
        const id = (p.id && docIdOk(p.id)) ? p.id
          : Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        if (docs.some((d) => d.id === id)) return sendJSON(res, 409, { error: 'exists' });
        const now = Date.now();
        const d = {
          id, title: (p.title || 'Untitled').slice(0, 300),
          tags: Array.isArray(p.tags) ? p.tags.slice(0, 30) : [],
          folder: cleanFolder(p.folder), status: 'active', pinned: false,
          projectId: p.projectId || null, learningId: p.learningId || null,
          taskId: p.taskId || null, ideaId: p.ideaId || null,
          version: 1, createdAt: now, updatedAt: now, archivedAt: null,
          language: typeof p.language === 'string' && /^[a-z0-9+#-]{0,32}$/.test(p.language) ? p.language : '',
        };
        // Made by the pad as you start typing: its first words are the start
        // of that stretch of writing, not someone else's text to keep apart.
        if (p.autosave === true) { d.lastWriter = 'pad'; d.contentAt = now; d.stretchAt = now; }
        docs.unshift(d);
        writeDocs(docs);
        const content = typeof p.content === 'string' ? p.content : '';
        writeDocBody(id, content);
        // The same shape a read gives, so whoever made it can treat it as one.
        return sendJSON(res, 201, { document: Object.assign(docSummary(d), { content, comments: [], highlights: [] }) });
      });
      return;
    }
    res.writeHead(405); return res.end('Method not allowed');
  }

  if (u.pathname.startsWith('/api/documents/')) {
    const rest = u.pathname.slice('/api/documents/'.length).split('/');
    const id = rest[0];
    const sub = rest[1] || '';
    if (!docIdOk(id)) return sendJSON(res, 400, { error: 'bad id' });
    const docsFile = path.join(DATA_DIR, 'documents.json');
    const readDocs = () => { try { const v = JSON.parse(fs.readFileSync(docsFile, 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } };
    const writeDocs = (arr) => writeAtomic(docsFile, JSON.stringify(arr, null, 2));
    const docs = readDocs();
    const idx = docs.findIndex((d) => d.id === id);
    if (idx < 0) return sendJSON(res, 404, { error: 'not found' });
    const doc = docs[idx];

    if (!sub && req.method === 'GET') {
      return sendJSON(res, 200, { document: Object.assign(docSummary(doc), { content: readDocBody(id), comments: doc.comments || [], highlights: doc.highlights || [] }) });
    }

    if (!sub && req.method === 'PUT') {
      readBody(req, (err, body) => {
        if (err) return sendJSON(res, 413, { error: 'too large' });
        let p; try { p = JSON.parse(body); } catch { return sendJSON(res, 400, { error: 'bad body' }); }
        // Read everything again now that the body is here. The copy read above
        // is from before it arrived, and the pad sends its text and its marks
        // as two saves that can land together: writing the older copy back
        // would undo the other save, and could even move the version backwards.
        // From here to the write is synchronous, so nothing can slip between.
        const docs = readDocs();
        const idx = docs.findIndex((d) => d.id === id);
        if (idx < 0) return sendJSON(res, 404, { error: 'not found' });
        const doc = docs[idx];
        const oldBody = readDocBody(id);
        const contentChanged = typeof p.content === 'string' && p.content !== oldBody;
        const titleChanged = typeof p.title === 'string' && p.title !== doc.title;
        // Optimistic concurrency, as in the reference: an edit that started
        // from an older version loses rather than silently overwriting.
        if ((contentChanged || titleChanged) && p.baseVersion != null && p.baseVersion !== doc.version) {
          return sendJSON(res, 409, {
            error: 'conflict', serverVersion: doc.version,
            detail: 'This document changed elsewhere while you were editing.',
          });
        }
        if (typeof p.content === 'string' && p.content.length > MAX_DOC_BYTES) {
          return sendJSON(res, 413, { error: 'document too large' });
        }
        if (contentChanged || titleChanged) snapshotDocVersion(id, doc, oldBody, { autosave: p.autosave === true, nextLength: contentChanged ? p.content.length : undefined });
        // Who wrote the words now on disk: the pad's own typing, or anyone
        // else; and when the pad's stretch of writing began.
        if (contentChanged) {
          const pad = p.autosave === true;
          if (pad && doc.lastWriter !== 'pad') doc.stretchAt = Date.now();
          doc.lastWriter = pad ? 'pad' : 'other';
          doc.contentAt = Date.now();
        }
        if (typeof p.title === 'string') doc.title = p.title.slice(0, 300) || 'Untitled';
        if (Array.isArray(p.tags)) doc.tags = p.tags.slice(0, 30);
        if (typeof p.folder === 'string') doc.folder = cleanFolder(p.folder);
        if (typeof p.pinned === 'boolean') doc.pinned = p.pinned;
        // Not a content change: it moves no version and snapshots nothing.
        if (typeof p.language === 'string' && /^[a-z0-9+#-]{0,32}$/.test(p.language)) doc.language = p.language;
        // Comments are not a content change either: no version, no snapshot.
        const newBody = typeof p.content === 'string' ? p.content : oldBody;
        if (Array.isArray(p.comments)) doc.comments = refindSent(cleanComments(p.comments), newBody, true);
        else if (contentChanged && doc.comments) doc.comments = reanchorMarks(doc.comments, oldBody, newBody, true);
        if (Array.isArray(p.highlights)) doc.highlights = refindSent(cleanHighlights(p.highlights), newBody, false);
        else if (contentChanged && doc.highlights) doc.highlights = reanchorMarks(doc.highlights, oldBody, newBody, false);
        // Whoever sent them, offsets past the end of the text point at nothing.
        if (doc.comments) doc.comments = clampMarks(doc.comments, newBody.length, true);
        if (doc.highlights) doc.highlights = clampMarks(doc.highlights, newBody.length, false);
        ['projectId', 'learningId', 'taskId', 'ideaId'].forEach((k) => {
          if (k in p) doc[k] = p[k] || null;
        });
        if (typeof p.content === 'string') writeDocBody(id, p.content);
        if (contentChanged || titleChanged) doc.version = (doc.version || 1) + 1;
        doc.updatedAt = Date.now();
        docs[idx] = doc; writeDocs(docs);
        return sendJSON(res, 200, { document: Object.assign(docSummary(doc), { content: readDocBody(id), comments: doc.comments || [], highlights: doc.highlights || [] }) });
      });
      return;
    }

    if (sub === 'archive' && req.method === 'POST') {
      doc.status = 'archived'; doc.archivedAt = Date.now(); doc.updatedAt = Date.now();
      docs[idx] = doc; writeDocs(docs);
      return sendJSON(res, 200, { document: docSummary(doc) });
    }
    if (sub === 'restore' && req.method === 'POST') {
      doc.status = 'active'; doc.archivedAt = null; doc.updatedAt = Date.now();
      docs[idx] = doc; writeDocs(docs);
      return sendJSON(res, 200, { document: docSummary(doc) });
    }
    if (sub === 'versions' && req.method === 'GET') {
      return sendJSON(res, 200, { versions: readDocVersions(id) });
    }
    if (!sub && req.method === 'DELETE') {
      docs.splice(idx, 1); writeDocs(docs);
      deleteDocFiles(id);
      return sendJSON(res, 200, { ok: true });
    }
    res.writeHead(405); return res.end('Method not allowed');
  }

  // API: /api/calendar/status  — authorisation state, without prompting
  if (u.pathname === '/api/calendar/status' && req.method === 'GET') {
    runCalendarHelper(['--status'], (_e, r) => {
      const status = r && r.status ? r.status : (r && r.error) || 'unknown';
      sendJSON(res, 200, { status, available: status === 'authorized', helper: !!calendarHelperPath() });
    });
    return;
  }

  // API: /api/calendar/calendars — which calendars exist (for the picker)
  if (u.pathname === '/api/calendar/calendars' && req.method === 'GET') {
    runCalendarHelper(['--list'], (_e, r) => {
      if (!r || r.error) return sendJSON(res, 200, { calendars: [], error: (r && r.error) || 'unknown' });
      sendJSON(res, 200, { calendars: r.calendars || [] });
    });
    return;
  }

  // API: /api/calendar/events?from=&to=&ids=
  if (u.pathname === '/api/calendar/events' && req.method === 'GET') {
    const from = safeDate(u.searchParams.get('from'));
    const to = safeDate(u.searchParams.get('to'));
    if (!from || !to) return sendJSON(res, 400, { error: 'bad range' });
    const ids = (u.searchParams.get('ids') || '').split(',').filter((x) => /^[A-Za-z0-9-]+$/.test(x));
    const key = from + '..' + to + '#' + ids.sort().join(',');
    const cached = calCacheGet(key);
    if (cached) return sendJSON(res, 200, Object.assign({ cached: true }, cached));
    const args = ['--from', from, '--to', to];
    if (ids.length) { args.push('--ids', ids.join(',')); }
    runCalendarHelper(args, (_e, r) => {
      if (!r || r.error) return sendJSON(res, 200, { events: [], error: (r && r.error) || 'unknown' });
      const payload = { events: r.events || [] };
      calCacheSet(key, payload);
      sendJSON(res, 200, payload);
    });
    return;
  }

  // Managing events. Writes go to the calendar macOS already syncs, so an event
  // created here reaches Google without this app holding any credentials.
  if (u.pathname === '/api/calendar/event') {
    const finish = (r) => {
      calCache.clear();                    // the agenda must not serve a stale copy
      if (!r || r.error) {
        const code = r && r.error === 'not-granted' ? 403 : 400;
        return sendJSON(res, code, { error: (r && r.error) || 'unknown' });
      }
      sendJSON(res, 200, r);
    };

    if (req.method === 'POST' || req.method === 'PUT') {
      readBody(req, (err, body) => {
        if (err) return sendJSON(res, 413, { error: 'too large' });
        let p; try { p = JSON.parse(body); } catch { return sendJSON(res, 400, { error: 'bad body' }); }
        const args = [req.method === 'POST' ? '--create' : '--update'];
        if (req.method === 'PUT') {
          if (!p.id) return sendJSON(res, 400, { error: 'id required' });
          args.push('--event', String(p.id));
          // Which occurrence of a recurring series is meant. Without it the
          // helper can only find the first one, and editing Wednesday's
          // meeting would change Monday's.
          if (p.occurrence) args.push('--occurrence', String(p.occurrence));
        }
        if (p.title != null) args.push('--title', String(p.title).slice(0, 300));
        if (p.start) args.push('--start', String(p.start));
        if (p.end) args.push('--end', String(p.end));
        if (p.location != null) args.push('--location', String(p.location).slice(0, 300));
        if (p.notes != null) args.push('--notes', String(p.notes).slice(0, 2000));
        if (p.calendarId) args.push('--calendar', String(p.calendarId));
        if (p.allDay) args.push('--all-day');
        runCalendarHelper(args, (_e, r) => finish(r));
      });
      return;
    }

    if (req.method === 'DELETE') {
      const id = u.searchParams.get('id');
      if (!id) return sendJSON(res, 400, { error: 'id required' });
      const occ = u.searchParams.get('occurrence');
      const del = ['--delete', '--event', id];
      if (occ) del.push('--occurrence', occ);
      runCalendarHelper(del, (_e, r) => finish(r));
      return;
    }

    res.writeHead(405);
    return res.end('Method not allowed');
  }

  // Is there a newer build? Checked against the releases on the app's own repo
  // (see latestRelease, which the app's updater shares).
  if (u.pathname === '/api/update' && req.method === 'GET') {
    return latestRelease(!!u.searchParams.get('force'))
      .then((val) => sendJSON(res, 200, val));
  }

  // Data sync state, and a way to ask for one now.
  if (u.pathname === '/api/sync') {
    if (req.method === 'GET') {
      return sync.refresh().then(() => sendJSON(res, 200, {
        sync: sync.status(), setup: sync.setupHint(DATA_DIR),
      })).catch(() => sendJSON(res, 200, { sync: sync.status(), setup: sync.setupHint(DATA_DIR) }));
    }
    if (req.method === 'POST') {
      const act = u.searchParams.get('do');
      const run = act === 'ack' ? sync.ackConflict() : sync.syncNow('manual');
      return run.then((st) => sendJSON(res, 200, { sync: st }))
        .catch((e) => sendJSON(res, 500, { error: String(e.message || e) }));
    }
    res.writeHead(405);
    return res.end('Method not allowed');
  }

  // MCP health. The log is written by the MCP server, one JSON line per call;
  // the aggregation happens here so the panel stays a renderer.
  if (u.pathname === '/api/mcp' && req.method === 'GET') {
    const f = path.join(DATA_DIR, 'mcp-log.jsonl');
    let all = [];
    try {
      all = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter(Boolean);
    } catch {}

    const now = Date.now();
    const startOfToday = new Date(new Date().toDateString()).getTime();
    const weekAgo = now - 7 * 86400000;
    const calls = all.filter((e) => e.kind === 'call');
    const pct = (arr, p) => {
      if (!arr.length) return 0;
      const a = arr.slice().sort((x, y) => x - y);
      return a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];
    };

    const byTool = {};
    calls.forEach((e) => {
      const t = (byTool[e.tool] = byTool[e.tool] || { tool: e.tool, n: 0, err: 0, ms: [], write: !!e.write });
      t.n++;
      if (!e.ok) t.err++;
      if (typeof e.ms === 'number') t.ms.push(e.ms);
    });

    const daily = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(startOfToday - i * 86400000);
      const from = d.getTime(), to = from + 86400000;
      daily.push({
        date: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
        n: calls.filter((e) => e.ts >= from && e.ts < to).length,
      });
    }

    let port = null;
    try { port = JSON.parse(fs.readFileSync(portFile(), 'utf8')); } catch {}

    return sendJSON(res, 200, {
      port: { present: !!port, current: !!(port && port.pid === process.pid), port: port && port.port },
      stats: {
        total: calls.length,
        today: calls.filter((e) => e.ts >= startOfToday).length,
        week: calls.filter((e) => e.ts >= weekAgo).length,
        ok: calls.filter((e) => e.ok).length,
        err: calls.filter((e) => !e.ok).length,
        lastTs: calls.length ? Math.max(...calls.map((e) => e.ts)) : 0,
        sessions: new Set(all.map((e) => e.session)).size,
        sessionsToday: new Set(all.filter((e) => e.ts >= startOfToday).map((e) => e.session)).size,
        connects: all.filter((e) => e.kind === 'connect').length,
        lastClient: (all.filter((e) => e.kind === 'connect').pop() || {}).client || null,
        p50: pct(calls.map((e) => e.ms).filter((n) => typeof n === 'number'), 50),
        p95: pct(calls.map((e) => e.ms).filter((n) => typeof n === 'number'), 95),
        byTool: Object.values(byTool).map((t) => ({
          tool: t.tool, n: t.n, err: t.err, write: t.write, p50: pct(t.ms, 50), p95: pct(t.ms, 95),
        })).sort((a, b) => b.n - a.n),
        daily,
      },
      events: all.slice(-80).reverse(),
      errors: calls.filter((e) => !e.ok).slice(-10).reverse(),
      changes: calls.filter((e) => e.ok && e.write).slice(-40).reverse(),
    });
  }

  // What has changed on disk, so the app can notice a write it did not make.
  if (u.pathname === '/api/rev' && req.method === 'GET') {
    const date = safeDate(u.searchParams.get('date'));
    const stores = {};
    Object.keys(COLLECTIONS).forEach((k) => { stores[k] = fileRev(collectionFile(k)); });
    // Not a collection (no /api/store for it), but a store all the same: an
    // import in another window, or one synced from the other Mac, shows up.
    stores.gym = fileRev(Gym.file(DATA_DIR));
    return sendJSON(res, 200, {
      tasks: date ? fileRev(fileFor(date)) : 0,
      meta: date ? fileRev(metaFileFor(date)) : 0,
      nutrition: date ? fileRev(nutritionFileFor(date)) : 0,
      stores,
    });
  }

  // List which dates have task data (exclude .meta.json sidecar files)
  if (u.pathname === '/api/days' && req.method === 'GET') {
    const days = fs
      .readdirSync(DATA_DIR)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)) // only day files (not meta / projects / spotify)
      .map((f) => f.replace('.json', ''));
    return sendJSON(res, 200, { days });
  }

  serveStatic(req, res);
});

// Run directly (node server.js / LaunchAgent): listen on the fixed port.
// Required as a module (the Electron desktop app): just export the server so
// the caller can listen on any free port.
if (require.main === module) {
  sync.init(DATA_DIR);
  // 127.0.0.1, not every interface. Without a host, listen() binds all of
  // them, and anyone on the same Wi-Fi could read and edit everything.
  server.listen(PORT, '127.0.0.1', () => {
    writePortFile(PORT);
    console.log(`\n  ✅ Task Notes running at  http://localhost:${PORT}`);
    console.log(`  📁 Data stored in         ${DATA_DIR}\n`);
  });
  process.on('exit', clearPortFile);
  ['SIGINT', 'SIGTERM'].forEach((sig) => process.on(sig, () => { clearPortFile(); process.exit(0); }));
}

module.exports = server;
module.exports.writePortFile = writePortFile;
module.exports.clearPortFile = clearPortFile;
module.exports.trimNotes = trimNotes;
module.exports.latestRelease = latestRelease;
module.exports.pickDmg = pickDmg;
module.exports.isNewer = isNewer;
module.exports.APP_REPO = APP_REPO;
