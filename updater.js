// Keeps an installed Task Notes up to date by itself.
//
// The app is not signed, so the stock updaters (Squirrel, electron-updater)
// refuse it: they check that the new build is signed by the same developer.
// This does the same job the plain way:
//
//   1. look for a newer release (server.latestRelease, shared with the panel)
//   2. download its disk image in the background, into the app's own folder
//   3. check it: GitHub's SHA-256 for the file, then — once copied out of the
//      image — that the app inside is Task Notes and is the version promised
//   4. only then mark it ready (ready.json): a copy cut short by a full disk or
//      a shutdown is never mistaken for a finished one
//   5. once the app is certainly quitting, a small script waits for it to be
//      gone, swaps the new app in for the old one and, on a restart, opens it
//
// Nothing here touches the data folder: notes live outside the app, so an
// update can only ever change the program, never what is in it.
//
// The swap is two renames inside one disk, so the moment the app is missing
// from its folder is a few microseconds, and a failed second rename puts the
// old app straight back. It also leaves alone an app that is no longer the one
// that was running (someone installed another version by hand meanwhile).
//
// The folder is `updates.noindex` and the waiting copy is not called *.app, so
// neither Spotlight nor Finder offers it as a second Task Notes to open.
'use strict';
// Inside Electron, `fs` treats any *.asar file as a folder — so removing an
// app bundle, or asking how big its app.asar is, goes wrong. original-fs is
// Electron's untouched copy; plain Node (the tests) has no such thing and no
// such problem.
const fs = (() => { try { return require('original-fs'); } catch { return require('fs'); } })();
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const { execFile, execFileSync, spawn } = require('child_process');
const { EventEmitter } = require('events');

const FIRST_CHECK_MS = 30 * 1000;           // after launch; startup has enough to do
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;  // then a few times a day
const RELAUNCH_WINDOW_MS = 20 * 1000;       // "Restart now" reopens only a quit this soon after
const DIR = 'updates.noindex';
const STAGED = 'next.staged';               // the next version, unpacked, checked and ready
const MARK = 'ready.json';                  // written last: the staged copy is complete
const DMG = 'next.dmg';

// "/Applications/Task Notes.app/Contents/MacOS/Task Notes" → the .app around it.
function bundleOf(exePath) {
  const m = String(exePath || '').match(/^(\/.+?\.app)\/Contents\/MacOS\/[^/]+$/);
  return m ? m[1] : null;
}

// Why this copy cannot replace itself, or null when it can. Each answer has
// its own line in the Version panel.
function whereProblem({ packaged, platform, bundle, writable, staged }) {
  if (!packaged) return 'source';            // npm start: updates come from git
  if (platform !== 'darwin') return 'platform';
  if (!bundle) return 'bundle';
  if (staged) return 'staged';               // a copy inside the updates folder itself
  if (/^\/Volumes\//.test(bundle)) return 'dmg';                  // opened straight from the disk image
  if (/\/AppTranslocation\//.test(bundle)) return 'translocated'; // macOS is running a read-only copy
  if (!writable) return 'readonly';
  return null;
}

// Moving a folder to another parent needs write access to it as well as to
// the parent it leaves.
function canReplace(bundle) {
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    fs.accessSync(bundle, fs.constants.W_OK);
    return true;
  } catch { return false; }
}

function real(p) { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }
function inside(child, parent) {
  const rel = path.relative(real(parent), real(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function plainVersion(v) { return String(v || '').trim().replace(/^v/i, ''); }

function isNewer(a, b) {
  const pa = plainVersion(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = plainVersion(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

function run(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, Object.assign({ maxBuffer: 4 * 1024 * 1024, timeout: 5 * 60 * 1000 }, opts), (err, out, errOut) => {
      if (err) { err.message = (String(errOut || '').trim() || err.message); return reject(err); }
      resolve(out);
    });
  });
}

async function readPlist(file) {
  return JSON.parse(await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file]));
}
function versionAt(bundle) {
  try {
    return plainVersion(execFileSync('/usr/bin/plutil',
      ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')],
      { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  } catch { return null; }
}

// Mount points of disk images attached from `image`, read from `hdiutil info`.
// A quit in the middle of staging can leave one attached; this finds it.
function mountsOf(infoText, image) {
  // The image itself may be gone by now; its folder is not.
  const want = path.join(real(path.dirname(image)), path.basename(image));
  const out = [];
  for (const block of String(infoText).split(/^=+$/m)) {
    const m = block.match(/^image-path\s*:\s*(.+)$/m);
    if (!m || (m[1].trim() !== want && m[1].trim() !== image)) continue;
    for (const line of block.split('\n')) {
      const cols = line.split('\t');
      if (/^\/dev\/disk/.test(cols[0]) && cols[2] && cols[2].trim()) out.push(cols[2].trim());
    }
  }
  return out;
}

// The devices an image is attached as, whether or not anything is mounted
// (the first /dev/diskN of each attachment).
function devicesOf(infoText, image) {
  const want = path.join(real(path.dirname(image)), path.basename(image));
  const out = [];
  for (const block of String(infoText).split(/^=+$/m)) {
    const m = block.match(/^image-path\s*:\s*(.+)$/m);
    if (!m || (m[1].trim() !== want && m[1].trim() !== image)) continue;
    const dev = block.split('\n').map((l) => l.split('\t')[0].trim()).find((c) => /^\/dev\/disk\d+$/.test(c));
    if (dev) out.push(dev);
  }
  return out;
}
// An attach that "failed" can still leave the image attached, with nothing
// mounted. Let go of those, or every retry leaves one more behind — and the
// more there are, the busier the disk image service gets.
async function letGoOf(dmg) {
  let info = '';
  try { info = await run('/usr/bin/hdiutil', ['info']); } catch { return; }
  for (const dev of devicesOf(info, dmg)) await run('/usr/bin/hdiutil', ['detach', dev, '-force', '-quiet']).catch(() => {});
}

// Only the app's own release files, and only over https. A local feed (the
// end-to-end test) may also hand out a local address.
function allowedUrl(url, repo, feed) {
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  if (feed && u.origin === feed.origin && feed.protocol === 'http:') return true;
  return u.protocol === 'https:' && u.hostname === 'github.com'
    && u.pathname.startsWith('/' + repo + '/releases/download/');
}

// Streams `url` to `dest`, hashing as it goes. Writes to dest.part first so a
// half-finished download is never mistaken for a whole one.
function download(url, dest, { userAgent, onProgress } = {}) {
  const part = dest + '.part';
  return new Promise((resolve, reject) => {
    let fail = reject;   // until there is a half file to clean up
    const get = (u, hops) => {
      if (hops > 5) return reject(new Error('too many redirects'));
      let target;
      try { target = new URL(u); } catch { return reject(new Error('bad address')); }
      if (target.protocol !== 'https:' && (hops > 0 || target.protocol !== 'http:')) {
        return reject(new Error('refusing a redirect off https'));
      }
      const lib = target.protocol === 'http:' ? http : https;
      const req = lib.get(target, { headers: { 'User-Agent': userAgent || 'task-notes' }, timeout: 60000 }, (r) => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
          r.resume();
          return get(new URL(r.headers.location, target).toString(), hops + 1);
        }
        if (r.statusCode !== 200) { r.resume(); return reject(new Error('HTTP ' + r.statusCode)); }
        const total = Number(r.headers['content-length'] || 0);
        const hash = crypto.createHash('sha256');
        let got = 0, last = 0, failed = false;
        const out = fs.createWriteStream(part);
        // However it fails, the half file goes: it is never finished later.
        fail = (e) => {
          if (failed) return;
          failed = true;
          r.unpipe(out);
          out.destroy();
          fs.rm(part, { force: true }, () => reject(e));
        };
        r.on('data', (c) => {
          hash.update(c);
          got += c.length;
          const now = Date.now();
          if (onProgress && now - last > 250) { last = now; onProgress(got, total); }
        });
        r.on('error', (e) => fail(e));
        r.on('aborted', () => fail(new Error('the connection dropped')));
        out.on('error', (e) => fail(e));
        out.on('finish', () => {
          if (failed) return;
          if (total && got !== total) return fail(new Error('download cut short'));
          if (onProgress) onProgress(got, total);
          fs.rename(part, dest, (e) => (e ? fail(e) : resolve({ size: got, sha256: hash.digest('hex') })));
        });
        r.pipe(out);
      });
      req.on('timeout', () => req.destroy(new Error('the download stalled')));
      req.on('error', (e) => fail(e));
    };
    get(url, 0);
  });
}

// Copies the app out of the disk image into `dst`, and checks it is what was
// promised. `verified` means the whole file already matched GitHub's checksum,
// which makes hdiutil's own check of the image (several seconds) redundant.
// `onMount` hears the mount point while it is attached, so a quit can let go.
async function stageFromDmg(dmg, dst, { bundleId, version, verified = false, tmp = os.tmpdir(), onMount } = {}) {
  const mnt = await fsp.mkdtemp(path.join(tmp, 'tn-update-'));
  await fsp.rm(dst, { recursive: true, force: true });
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  let attached = false;
  try {
    // macOS's disk image service can be briefly busy (just after an image
    // was made or let go of): "Resource temporarily unavailable". Try again.
    for (let tries = 1; ; tries++) {
      try {
        await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen',
          ...(verified ? ['-noverify'] : []), '-mountpoint', mnt, dmg]);
        break;
      } catch (e) {
        // A busy Mac can take a while to let go: about 17 s in all, in the
        // background, before giving up until the next check.
        await letGoOf(dmg);
        if (tries >= 10 || !/temporarily unavailable|resource busy/i.test(e.message)) throw e;
        await new Promise((r) => setTimeout(r, Math.min(2000, 500 * tries)));
      }
    }
    attached = true;
    if (onMount) onMount(mnt);
    const apps = (await fsp.readdir(mnt)).filter((n) => /\.app$/i.test(n));
    if (apps.length !== 1) throw new Error('the disk image does not hold exactly one app');
    await run('/usr/bin/ditto', [path.join(mnt, apps[0]), dst]);
    const info = await readPlist(path.join(dst, 'Contents', 'Info.plist'));
    if (bundleId && info.CFBundleIdentifier !== bundleId) {
      throw new Error('the download is not Task Notes (' + info.CFBundleIdentifier + ')');
    }
    if (plainVersion(info.CFBundleShortVersionString) !== plainVersion(version)) {
      throw new Error('the download is version ' + info.CFBundleShortVersionString + ', not ' + plainVersion(version));
    }
    const exe = path.join(dst, 'Contents', 'MacOS', info.CFBundleExecutable || '');
    if (!info.CFBundleExecutable || !fs.existsSync(exe) || !complete(dst)) {
      throw new Error('the downloaded app is incomplete');
    }
  } catch (e) {
    // The reason it failed matters more than any trouble tidying up after it.
    await fsp.rm(dst, { recursive: true, force: true }).catch(() => {});
    throw e;
  } finally {
    if (onMount) onMount(null);
    // Never attached as far as we know — but a failed attach can still turn
    // up a moment later: look once more.
    if (!attached) { await new Promise((r) => setTimeout(r, 300)); await letGoOf(dmg); }
    if (attached) {
      await run('/usr/bin/hdiutil', ['detach', mnt, '-quiet'])
        .catch(() => run('/usr/bin/hdiutil', ['detach', mnt, '-force', '-quiet']).catch(() => {}));
    }
    await fsp.rmdir(mnt).catch(() => {});
  }
  return dst;
}

// The part of the app ditto copies last; without it nothing would run.
function complete(bundle) {
  try { return fs.statSync(path.join(bundle, 'Contents', 'Resources', 'app.asar')).size > 0; } catch { return false; }
}

// Run detached by the quitting app, so it outlives it. It waits for the app to
// be gone (the quit pushes the notes first, which can take a few seconds),
// then swaps — unless the update is not marked ready, or the app on disk is no
// longer the version that was running. If a rename fails the old app is put
// back and the reason is left in `failed` for the next launch to show.
const SWAP_SCRIPT = `#!/bin/bash
pid="$1"; target="$2"; staged="$3"; relaunch="$4"; dir="$5"; was="$6"; shift 6
exec >>"$dir/swap.log" 2>&1
say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
fail() { say "failed: $1"; printf '%s' "$1" > "$dir/failed"; }
version() { /usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$1/Contents/Info.plist" 2>/dev/null; }
say "waiting for $pid to quit"
for _ in $(seq 1 1800); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
if kill -0 "$pid" 2>/dev/null; then say "it is still running; leaving the update for next time"; exit 0; fi
now="$(version "$target")"
if [ ! -f "$dir/ready.json" ] || [ ! -s "$staged/Contents/Resources/app.asar" ]; then
  say "nothing ready to install"
elif [ ! -d "$target/Contents" ]; then
  fail "the app was no longer where it had been"
elif [ "\${now#v}" != "\${was#v}" ]; then
  say "the app on disk is now $now, not $was; leaving it and dropping the update"
  rm -f "$dir/ready.json"; rm -rf "$staged"
else
  trap '' HUP INT TERM
  old="$dir/replaced.old"
  rm -rf "$old"
  if ! mv "$target" "$old"; then
    fail "macOS would not let the old app be moved"
  elif ! mv "$staged" "$target"; then
    mv "$old" "$target"
    fail "macOS would not let the new app be moved in"
  else
    say "updated $target from $was to $(version "$target")"
    rm -f "$dir/ready.json" "$dir/failed"
    rm -rf "$old"
  fi
  trap - HUP INT TERM
fi
if [ "$relaunch" = 1 ]; then open "$@" "$target" || say "could not reopen the app"; fi
`;

class Updater extends EventEmitter {
  // `fetchLatest` is server.latestRelease. `app` is Electron's app; it is only
  // asked for its paths, its version and whether it is packaged.
  constructor({ app, fetchLatest, repo, env = process.env, platform = process.platform, now = Date.now }) {
    super();
    this.app = app;
    this.fetchLatest = fetchLatest;
    this.repo = repo;
    this.env = env;
    this.platform = platform;
    this.now = now;
    this.bundle = bundleOf(app.getPath && app.getPath('exe'));
    this.dir = path.join(app.getPath('userData'), DIR);
    this.current = app.getVersion();
    this.state = { phase: 'idle' };
    this.ready = null;          // version of the staged copy, once it is marked ready
    this.mounted = null;        // a disk image attached right now
    this.busy = false;
    this.installing = false;
    this.relaunchUntil = 0;
    this.timer = null;
  }

  p(name) { return path.join(this.dir, name); }

  problem() {
    const bundle = this.bundle;
    return whereProblem({
      packaged: !!this.app.isPackaged, platform: this.platform, bundle,
      writable: !!bundle && canReplace(bundle),
      staged: !!bundle && inside(bundle, this.dir),
    });
  }

  snapshot() {
    return Object.assign({ current: this.current, problem: this.problem(), ready: this.ready }, this.state);
  }

  set(state) {
    this.state = state;
    this.emit('state', this.snapshot());
  }

  // Never delete the folder this copy is running from, whatever else is true.
  async remove(p) {
    if (this.bundle && inside(this.bundle, p)) return;
    await fsp.rm(p, { recursive: true, force: true });
  }

  async dropStaged() {
    this.ready = null;
    await fsp.rm(this.p(MARK), { force: true });
    await this.remove(this.p(STAGED));
  }

  // On launch: let go of anything an earlier run left attached or half done,
  // pick up an update that is still waiting, and say if the last attempt to
  // install one failed.
  async start() {
    if (this.problem()) { this.emit('state', this.snapshot()); return; }
    await fsp.mkdir(this.dir, { recursive: true }).catch(() => {});
    try {
      for (const m of mountsOf(await run('/usr/bin/hdiutil', ['info']), this.p(DMG))) {
        await run('/usr/bin/hdiutil', ['detach', m, '-force', '-quiet']).catch(() => {});
      }
    } catch {}
    // …and any attachment of it with nothing mounted (an attach that failed
    // half-way last time).
    await letGoOf(this.p(DMG));
    let failed = '';
    try { failed = (await fsp.readFile(this.p('failed'), 'utf8')).trim(); } catch {}
    await fsp.rm(this.p('failed'), { force: true });
    await this.remove(this.p('replaced.old'));
    await this.remove(this.p('staging'));
    await fsp.rm(this.p(DMG), { force: true });
    await fsp.rm(this.p(DMG + '.part'), { force: true });

    let mark = null;
    try { mark = JSON.parse(await fsp.readFile(this.p(MARK), 'utf8')); } catch {}
    const staged = versionAt(this.p(STAGED));
    if (mark && staged && plainVersion(mark.version) === staged && complete(this.p(STAGED)) && isNewer(staged, this.current)) {
      this.ready = staged;
      this.set({ phase: 'ready', version: staged, failed: failed || undefined });
    } else {
      await this.dropStaged();
      if (failed) this.set({ phase: 'error', message: 'The last update could not be installed: ' + failed + '.' });
    }
    const d = Number(this.env.TN_UPDATE_DELAY_MS);
    const first = this.env.TN_UPDATE_DELAY_MS != null && d >= 0 ? d : FIRST_CHECK_MS;
    this.timer = setTimeout(() => this.tick(), first);
    if (this.timer.unref) this.timer.unref();
  }

  tick() {
    this.check().catch(() => {});
    this.timer = setTimeout(() => this.tick(), CHECK_EVERY_MS);
    if (this.timer.unref) this.timer.unref();
  }

  stop() { clearTimeout(this.timer); this.timer = null; }

  // The state to fall back to when a check or a download fails: an update
  // that is ready stays ready.
  settle(extra) {
    if (this.ready) this.set({ phase: 'ready', version: this.ready });
    else this.set(Object.assign({ phase: 'idle' }, extra));
  }

  // Looks for a newer release and, if there is one, gets it ready. Runs even
  // when one is already waiting: a newer release replaces it, and one that was
  // withdrawn is dropped rather than installed.
  async check(force) {
    if (this.problem() || this.busy || this.installing) return this.snapshot();
    this.busy = true;
    try {
      const rel = await this.fetchLatest(!!force);
      if (!rel || rel.error) {
        // Not worth interrupting anyone for; the next check tries again.
        this.settle({ checkError: rel ? rel.error : 'no answer' });
        return this.snapshot();
      }
      const version = plainVersion(rel.latest);
      if (!rel.latest || !isNewer(version, this.current)) {
        if (this.ready) await this.dropStaged();
        this.set({ phase: 'idle', checkedAt: this.now() });
        return this.snapshot();
      }
      if (this.ready === version) { this.settle(); return this.snapshot(); }
      if (!rel.asset) {
        if (this.ready) this.settle();
        else this.set({ phase: 'error', version, message: 'Release ' + version + ' has no disk image for this Mac.' });
        return this.snapshot();
      }
      await this.fetchAndStage(version, rel.asset);
      return this.snapshot();
    } catch (e) {
      if (this.ready) this.settle();
      else this.set({ phase: 'error', message: String(e.message || e) });
      return this.snapshot();
    } finally {
      this.busy = false;
    }
  }

  async fetchAndStage(version, asset) {
    let feed = null;
    try { if (this.env.TN_UPDATE_FEED) feed = new URL(this.env.TN_UPDATE_FEED); } catch {}
    if (!allowedUrl(asset.url, this.repo, feed)) throw new Error('refusing to download from ' + asset.url);
    await fsp.mkdir(this.dir, { recursive: true });
    const dmg = this.p(DMG);
    const tmp = path.join(this.p('staging'), STAGED);
    this.set({ phase: 'downloading', version, received: 0, total: asset.size || 0 });
    try {
      const got = await download(asset.url, dmg, {
        userAgent: 'task-notes/' + this.current,
        onProgress: (received, total) => this.set({ phase: 'downloading', version, received, total: total || asset.size || 0 }),
      });
      if (asset.size && got.size !== asset.size) throw new Error('the download is the wrong size');
      const verified = !!asset.digest;
      if (verified && 'sha256:' + got.sha256 !== String(asset.digest).toLowerCase()) {
        throw new Error('the download does not match the release (checksum differs)');
      }
      this.set({ phase: 'preparing', version });
      const bundleId = await this.bundleId();
      await stageFromDmg(dmg, tmp, { bundleId, version, verified, onMount: (m) => { this.mounted = m; } });
      // Complete and checked: only now does it replace what was waiting, and
      // only after that is it marked ready.
      await this.dropStaged();
      await fsp.rename(tmp, this.p(STAGED));
      const fd = await fsp.open(this.p(MARK), 'w');
      try { await fd.writeFile(JSON.stringify({ version, bundleId })); await fd.sync(); } finally { await fd.close(); }
      this.ready = version;
    } finally {
      await fsp.rm(dmg, { force: true });
      await fsp.rm(dmg + '.part', { force: true });
      await this.remove(this.p('staging'));
    }
    this.set({ phase: 'ready', version });
  }

  async bundleId() {
    try { return (await readPlist(path.join(this.bundle, 'Contents', 'Info.plist'))).CFBundleIdentifier || null; }
    catch { return null; }
  }

  // "Restart now": the next quit (if it comes soon) reopens the app.
  wantRelaunch() { this.relaunchUntil = this.now() + RELAUNCH_WINDOW_MS; }

  // Called once the app is certainly quitting (will-quit, or just before the
  // sync handler's app.exit): let go of a disk image still attached, and hand
  // a ready update to the swap script, which outlives the app.
  onQuit() {
    if (this.mounted) {
      try { execFileSync('/usr/bin/hdiutil', ['detach', this.mounted, '-force', '-quiet'], { stdio: 'ignore', timeout: 5000 }); } catch {}
      this.mounted = null;
    }
    const relaunch = this.now() < this.relaunchUntil;
    if (this.handOff(relaunch)) return true;
    // "Restart now" was clicked but there turned out to be nothing to swap in
    // (see handOff): still keep the promise and reopen the app.
    if (relaunch && typeof this.app.relaunch === 'function') {
      try { this.app.relaunch(); } catch {}
    }
    return false;
  }

  handOff(relaunch) {
    if (this.installing || !this.ready || this.problem()) return false;
    const staged = this.p(STAGED);
    if (!fs.existsSync(this.p(MARK)) || !complete(staged)) { this.ready = null; return false; }
    // Someone put another version in place while this one ran: leave theirs,
    // and stop offering this update (the next launch clears it away).
    const onDisk = versionAt(this.bundle);
    if (onDisk && onDisk !== plainVersion(this.current)) {
      try { fs.rmSync(this.p(MARK), { force: true }); } catch {}
      this.ready = null;
      return false;
    }
    this.installing = true;
    const script = this.p('swap.sh');
    fs.writeFileSync(script, SWAP_SCRIPT, { mode: 0o700 });
    // What the app was started with, carried to the reopened one (the
    // end-to-end test points it at a scratch profile and data folder).
    const carry = [];
    for (const k of ['TASKNOTES_DATA', 'TN_PROFILE', 'TN_UPDATE_FEED', 'TN_UPDATE_DELAY_MS']) {
      if (this.env[k]) carry.push('--env', k + '=' + this.env[k]);
    }
    const child = spawn('/bin/bash', [script, String(process.pid), this.bundle, staged, relaunch ? '1' : '0',
      this.dir, plainVersion(this.current), ...carry], { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  }
}

module.exports = {
  devicesOf,
  Updater, bundleOf, whereProblem, allowedUrl, download, stageFromDmg, isNewer, mountsOf,
  SWAP_SCRIPT, STAGED, MARK, DIR,
};
