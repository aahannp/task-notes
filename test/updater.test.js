// The self-updater (updater.js), the release check it shares with the Version
// panel (/api/update), and the panel's release-notes renderer.
//
// Real files, real disk images and the real swap script, all inside a
// throwaway folder: the parts of an update that can go wrong are the parts
// that touch the disk, so they are the parts run for real here.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

const U = require('../updater');
const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-upd-'));
const mac = process.platform === 'darwin';
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
// Every disk image this file made is let go of before its folder goes: an
// attach the Mac reported as failed can still finish a moment later, and
// images left attached make the next run's attaches fail.
after(() => {
  if (process.platform === 'darwin') {
    try {
      const info = require('node:child_process').execFileSync('/usr/bin/hdiutil', ['info'], { encoding: 'utf8' });
      const real = fs.realpathSync(TMP);
      for (const f of fs.readdirSync(TMP).filter((n) => n.endsWith('.dmg'))) {
        for (const dev of U.devicesOf(info, path.join(TMP, f)).concat(U.devicesOf(info, path.join(real, f)))) {
          try { require('node:child_process').execFileSync('/usr/bin/hdiutil', ['detach', dev, '-force', '-quiet']); } catch {}
        }
      }
    } catch {}
  }
  fs.rmSync(TMP, { recursive: true, force: true });
});

// A local stand-in for GitHub: a release feed and the files it points at.
const files = {};
let feed = { status: 200, body: {} };
let feedServer, FEED;
before(async () => {
  feedServer = http.createServer((req, res) => {
    if (req.url === '/latest') { res.writeHead(feed.status, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(feed.body)); }
    if (req.url === '/hop') { res.writeHead(302, { Location: FEED + '/files/a.bin' }); return res.end(); }
    if (req.url === '/drops') {     // promises 1 MB, sends 64 KB, hangs up
      res.writeHead(200, { 'Content-Length': 1024 * 1024 });
      res.write(Buffer.alloc(64 * 1024));
      return setTimeout(() => res.socket.destroy(), 50);
    }
    const f = files[req.url];
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Length': f.length });
    res.end(f);
  });
  await new Promise((r) => feedServer.listen(0, '127.0.0.1', r));
  FEED = 'http://127.0.0.1:' + feedServer.address().port;
});
after(() => feedServer && feedServer.close());

// A minimal Task Notes.app, as a folder or inside a disk image.
function fakeApp(dir, { id = 'com.aahan.tasknotes', version = '9.0.1', marker = 'new', name = 'Task Notes.app' } = {}) {
  const app = path.join(dir, name);
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(app, 'Contents', 'Resources'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'Resources', 'app.asar'), 'asar');
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleExecutable</key><string>Task Notes</string>
</dict></plist>`);
  fs.writeFileSync(path.join(app, 'Contents', 'MacOS', 'Task Notes'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(app, 'marker'), marker);
  return app;
}
// Making a disk image takes hdiutil a few seconds whatever is in it, so the
// ones the tests need are made once, side by side.
const DMG = {};
function makeDmg(name, opts) {
  const src = fs.mkdtempSync(path.join(TMP, 'src-'));
  fakeApp(src, opts);
  fs.symlinkSync('/Applications', path.join(src, 'Applications'));
  const out = path.join(TMP, name);
  return new Promise((resolve, reject) => spawn('/usr/bin/hdiutil',
    ['create', '-quiet', '-srcfolder', src, '-format', 'UDZO', '-volname', 'TN', '-ov', out], { stdio: 'ignore' })
    .on('exit', (code) => (code === 0 ? resolve((DMG[name] = out)) : reject(new Error('hdiutil create ' + code)))));
}
before(async () => {
  if (!mac) return;
  await Promise.all([
    makeDmg('9.0.1.dmg', { version: '9.0.1' }),
    makeDmg('other.dmg', { id: 'com.someone.else', version: '9.0.1' }),
    makeDmg('9.0.0.dmg', { version: '9.0.0' }),
    makeDmg('9.0.2.dmg', { version: '9.0.2', marker: 'newer' }),
  ]);
});
const fakeDmg = (name) => DMG[name];

// ---- small rules ------------------------------------------------------------

test('the app bundle is found from the executable path', () => {
  assert.strictEqual(U.bundleOf('/Applications/Task Notes.app/Contents/MacOS/Task Notes'), '/Applications/Task Notes.app');
  assert.strictEqual(U.bundleOf('/Users/a/Applications/Task Notes.app/Contents/MacOS/Task Notes'), '/Users/a/Applications/Task Notes.app');
  assert.strictEqual(U.bundleOf('/Users/a/task-notes/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
    '/Users/a/task-notes/node_modules/electron/dist/Electron.app');
  assert.strictEqual(U.bundleOf('/usr/local/bin/node'), null);
  assert.strictEqual(U.bundleOf(''), null);
});

test('a copy that cannot replace itself says why', () => {
  const ok = { packaged: true, platform: 'darwin', bundle: '/Applications/Task Notes.app', writable: true };
  assert.strictEqual(U.whereProblem(ok), null);
  assert.strictEqual(U.whereProblem({ ...ok, packaged: false }), 'source');
  assert.strictEqual(U.whereProblem({ ...ok, platform: 'win32' }), 'platform');
  assert.strictEqual(U.whereProblem({ ...ok, bundle: null }), 'bundle');
  assert.strictEqual(U.whereProblem({ ...ok, bundle: '/Volumes/Task Notes 1.22.0/Task Notes.app' }), 'dmg');
  assert.strictEqual(U.whereProblem({ ...ok, bundle: '/private/var/folders/x/T/AppTranslocation/ABC/d/Task Notes.app' }), 'translocated');
  assert.strictEqual(U.whereProblem({ ...ok, writable: false }), 'readonly');
  assert.strictEqual(U.whereProblem({ ...ok, staged: true }), 'staged');
});

test('updates only come from the app\'s own releases, over https', () => {
  const repo = 'aahannp/task-notes';
  assert.ok(U.allowedUrl('https://github.com/aahannp/task-notes/releases/download/v1.23.0/Task.Notes-1.23.0-arm64.dmg', repo));
  assert.ok(!U.allowedUrl('http://github.com/aahannp/task-notes/releases/download/v1.23.0/x.dmg', repo));
  assert.ok(!U.allowedUrl('https://github.com/someone/else/releases/download/v1/x.dmg', repo));
  assert.ok(!U.allowedUrl('https://github.com.evil.example/aahannp/task-notes/releases/download/v1/x.dmg', repo));
  assert.ok(!U.allowedUrl('https://objects.githubusercontent.com/x.dmg', repo));
  assert.ok(!U.allowedUrl('not a url', repo));
  // The end-to-end test's local feed, and only it.
  const local = new URL('http://127.0.0.1:5555/latest');
  assert.ok(U.allowedUrl('http://127.0.0.1:5555/files/x.dmg', repo, local));
  assert.ok(!U.allowedUrl('http://127.0.0.1:5556/files/x.dmg', repo, local));
});

test('versions compare by number, with or without a v', () => {
  assert.ok(U.isNewer('v1.23.0', '1.22.0'));
  assert.ok(U.isNewer('1.10.0', '1.9.9'));
  assert.ok(U.isNewer('2.0.0', '1.99.99'));
  assert.ok(!U.isNewer('v1.22.0', '1.22.0'));
  assert.ok(!U.isNewer('1.21.9', '1.22.0'));
});

// ---- download -----------------------------------------------------------------

test('a download lands whole, with its checksum, and never as a half file', async () => {
  const body = crypto.randomBytes(300 * 1024);
  files['/files/a.bin'] = body;
  const dest = path.join(TMP, 'a.bin');
  const seen = [];
  const r = await U.download(FEED + '/files/a.bin', dest, { onProgress: (g) => seen.push(g) });
  assert.strictEqual(r.size, body.length);
  assert.strictEqual(r.sha256, sha(body));
  assert.ok(fs.readFileSync(dest).equals(body));
  assert.ok(!fs.existsSync(dest + '.part'));
});

test('a download that drops partway leaves no half file behind', async () => {
  const dest = path.join(TMP, 'drops.bin');
  await assert.rejects(U.download(FEED + '/drops', dest));
  assert.ok(!fs.existsSync(dest + '.part'), 'the .part file was left');
  assert.ok(!fs.existsSync(dest));
});

test('a download refuses to be redirected off https, and reports a missing file', async () => {
  await assert.rejects(U.download(FEED + '/hop', path.join(TMP, 'hop.bin')), /off https/);
  await assert.rejects(U.download(FEED + '/files/missing', path.join(TMP, 'm.bin')), /HTTP 404/);
  assert.ok(!fs.existsSync(path.join(TMP, 'm.bin')));
});

// ---- staging from a disk image --------------------------------------------------

test('the app is copied out of the disk image and checked before it is kept', { skip: !mac }, async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'stage-'));
  const dst = await U.stageFromDmg(fakeDmg('9.0.1.dmg'), path.join(dir, U.STAGED), { bundleId: 'com.aahan.tasknotes', version: 'v9.0.1' });
  assert.strictEqual(fs.readFileSync(path.join(dst, 'marker'), 'utf8'), 'new');
  // Nothing left mounted.
  assert.ok(!execFileSync('/usr/bin/hdiutil', ['info']).toString().includes('tn-update-'));
});

test('a disk image holding the wrong app or the wrong version is thrown away', { skip: !mac }, async () => {
  const dst = path.join(fs.mkdtempSync(path.join(TMP, 'stage-')), U.STAGED);
  await assert.rejects(
    U.stageFromDmg(fakeDmg('other.dmg'), dst, { bundleId: 'com.aahan.tasknotes', version: '9.0.1', verified: true }),
    /not Task Notes/);
  assert.ok(!fs.existsSync(dst));
  await assert.rejects(
    U.stageFromDmg(fakeDmg('9.0.0.dmg'), dst, { bundleId: 'com.aahan.tasknotes', version: '9.0.1', verified: true }),
    /version 9\.0\.0, not 9\.0\.1/);
  assert.ok(!fs.existsSync(dst));
});

test('a disk image left attached by a quit mid-update is found again', () => {
  const info = [
    'framework       : 690',
    '================================================',
    'image-path      : /Users/a/Downloads/Other.dmg',
    '/dev/disk5s1\t41504653-0000-11AA-AA11-00306543ECAC\t/Volumes/Other',
    '================================================',
    'image-path      : ' + path.join(fs.realpathSync(TMP), 'next.dmg'),
    'shadow-path     : <none>',
    '/dev/disk7\tGUID_partition_scheme\t',
    '/dev/disk7s1\t48465300-0000-11AA-AA11-00306543ECAC\t/private/var/folders/x/T/tn-update-AbC',
  ].join('\n');
  assert.deepStrictEqual(U.mountsOf(info, path.join(TMP, 'next.dmg')), ['/private/var/folders/x/T/tn-update-AbC']);
  assert.deepStrictEqual(U.mountsOf(info, path.join(TMP, 'other.dmg')), []);
});

test('an attach that failed but left the image attached is found, mounted or not', () => {
  const info = [
    'framework       : 690',
    '================================================',
    'image-path      : /Users/a/Downloads/Other.dmg',
    '/dev/disk5\tGUID_partition_scheme\t',
    '/dev/disk5s1\t41504653-0000-11AA-AA11-00306543ECAC\t/Volumes/Other',
    '================================================',
    'image-path      : ' + path.join(fs.realpathSync(TMP), 'next.dmg'),
    '/dev/disk7\tGUID_partition_scheme\t',
    '/dev/disk7s1\t7C3457EF-0000-11AA-AA11-00306543ECAC\t',
    '================================================',
    'image-path      : ' + path.join(TMP, 'next.dmg'),
    '/dev/disk9\tGUID_partition_scheme\t',
  ].join('\n');
  assert.deepStrictEqual(U.devicesOf(info, path.join(TMP, 'next.dmg')), ['/dev/disk7', '/dev/disk9']);
  assert.deepStrictEqual(U.devicesOf(info, path.join(TMP, 'other.dmg')), []);
});

// ---- the swap ---------------------------------------------------------------------

function runSwap(args) {
  const script = path.join(TMP, 'swap-' + Math.random().toString(36).slice(2) + '.sh');
  fs.writeFileSync(script, U.SWAP_SCRIPT, { mode: 0o700 });
  return new Promise((resolve) => spawn('/bin/bash', [script, ...args], { stdio: 'ignore' }).on('exit', resolve));
}
// An installed 9.0.0 and a ready 9.0.1, the way the updater leaves them.
function swapScene({ ready = true } = {}) {
  const apps = fs.mkdtempSync(path.join(TMP, 'apps-'));
  const dir = fs.mkdtempSync(path.join(TMP, 'updates-'));
  const target = fakeApp(apps, { version: '9.0.0', marker: 'old' });
  const staged = fakeApp(dir, { version: '9.0.1', marker: 'new', name: U.STAGED });
  if (ready) fs.writeFileSync(path.join(dir, U.MARK), '{"version":"9.0.1"}');
  return { apps, dir, target, staged };
}
const markerOf = (app) => fs.readFileSync(path.join(app, 'marker'), 'utf8');
const logOf = (dir) => fs.readFileSync(path.join(dir, 'swap.log'), 'utf8');

test('the swap waits for the app to quit, then puts the new one in its place', { skip: !mac }, async () => {
  const { dir, target, staged } = swapScene();
  const app = spawn('/bin/sleep', ['0.6']);
  const t0 = Date.now();
  await runSwap([String(app.pid), target, staged, '0', dir, '9.0.0']);
  assert.ok(Date.now() - t0 >= 450, 'swapped before the app had quit');
  assert.strictEqual(markerOf(target), 'new');
  assert.ok(!fs.existsSync(staged));
  assert.ok(!fs.existsSync(path.join(dir, 'replaced.old')));
  assert.ok(!fs.existsSync(path.join(dir, U.MARK)));
  assert.ok(!fs.existsSync(path.join(dir, 'failed')));
  assert.match(logOf(dir), /updated .* from 9\.0\.0 to 9\.0\.1/);
});

test('if the new app cannot go in, the old one is put back and the reason kept', { skip: !mac }, async () => {
  const { dir, target, staged } = swapScene();
  // A folder without write access to itself cannot be moved to another one,
  // so the old app goes out and the new one then refuses to go in.
  fs.chmodSync(staged, 0o555);
  try {
    await runSwap(['999999', target, staged, '0', dir, '9.0.0']);
  } finally { fs.chmodSync(staged, 0o755); }
  assert.strictEqual(markerOf(target), 'old');
  assert.strictEqual(markerOf(staged), 'new');
  assert.ok(!fs.existsSync(path.join(dir, 'replaced.old')));
  assert.match(fs.readFileSync(path.join(dir, 'failed'), 'utf8'), /new app/);
});

test('if the old app cannot be moved, nothing changes and the reason is kept', { skip: !mac }, async () => {
  const { apps, dir, target, staged } = swapScene();
  fs.chmodSync(apps, 0o555);
  try {
    await runSwap(['999999', target, staged, '0', dir, '9.0.0']);
  } finally { fs.chmodSync(apps, 0o755); }
  assert.strictEqual(markerOf(target), 'old');
  assert.strictEqual(markerOf(staged), 'new');
  assert.match(fs.readFileSync(path.join(dir, 'failed'), 'utf8'), /old app/);
});

test('a copy that was never marked ready, or was cut short, is never swapped in', { skip: !mac }, async () => {
  let s = swapScene({ ready: false });
  await runSwap(['999999', s.target, s.staged, '0', s.dir, '9.0.0']);
  assert.strictEqual(markerOf(s.target), 'old');
  assert.match(logOf(s.dir), /nothing ready/);

  // Marked ready, but the last thing ditto copies is missing.
  s = swapScene();
  fs.rmSync(path.join(s.staged, 'Contents', 'Resources', 'app.asar'));
  await runSwap(['999999', s.target, s.staged, '0', s.dir, '9.0.0']);
  assert.strictEqual(markerOf(s.target), 'old');
  assert.match(logOf(s.dir), /nothing ready/);
});

test('an app replaced by hand while the old one ran is left alone', { skip: !mac }, async () => {
  const { apps, dir, target, staged } = swapScene();
  fs.rmSync(target, { recursive: true });
  fakeApp(apps, { version: '9.0.2', marker: 'by hand' });
  await runSwap(['999999', target, staged, '0', dir, '9.0.0']);
  assert.strictEqual(markerOf(target), 'by hand');
  assert.ok(!fs.existsSync(staged), 'the older update is dropped');
  assert.ok(!fs.existsSync(path.join(dir, U.MARK)));
  assert.ok(!fs.existsSync(path.join(dir, 'failed')));
  assert.match(logOf(dir), /now 9\.0\.2, not 9\.0\.0/);
});

// ---- the updater as a whole --------------------------------------------------------

function fakeElectron(base, version = '9.0.0') {
  const apps = path.join(base, 'Applications');
  fs.mkdirSync(apps, { recursive: true });
  const bundle = fakeApp(apps, { version, marker: 'old' });
  return {
    isPackaged: true,
    getVersion: () => version,
    getPath: (k) => (k === 'exe' ? path.join(bundle, 'Contents', 'MacOS', 'Task Notes') : path.join(base, 'profile')),
  };
}
const updatesOf = (base) => path.join(base, 'profile', U.DIR);
function releaseOf(name, version) {
  const dmg = fs.readFileSync(fakeDmg(name));
  files['/files/' + name] = dmg;
  return { latest: 'v' + version, asset: { url: FEED + '/files/' + name, size: dmg.length, digest: 'sha256:' + sha(dmg) } };
}
const feedEnv = () => ({ TN_UPDATE_FEED: FEED + '/latest', TN_UPDATE_DELAY_MS: '99999999' });

test('a newer release is downloaded, checked and made ready', { skip: !mac }, async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'u-'));
  let rel = releaseOf('9.0.1.dmg', '9.0.1');
  const u = new U.Updater({ app: fakeElectron(base), fetchLatest: async () => rel, repo: 'aahannp/task-notes', env: feedEnv() });
  const phases = [];
  u.on('state', (s) => phases.push(s.phase));
  const st = await u.check(true);
  assert.strictEqual(st.phase, 'ready', JSON.stringify(st));
  assert.strictEqual(st.version, '9.0.1');
  assert.ok(phases.includes('downloading') && phases.includes('preparing'));
  assert.strictEqual(fs.readFileSync(path.join(updatesOf(base), U.STAGED, 'marker'), 'utf8'), 'new');
  assert.deepStrictEqual(fs.readdirSync(updatesOf(base)).sort(), [U.MARK, U.STAGED].sort(), 'only the update and its mark are kept');
  // Looking again does not fetch it again.
  rel = Object.assign({}, rel, { asset: Object.assign({}, rel.asset, { url: FEED + '/files/gone.dmg' }) });
  assert.strictEqual((await u.check()).phase, 'ready');

  // A fresh launch finds it waiting.
  const again = new U.Updater({ app: fakeElectron(base), fetchLatest: async () => rel, repo: 'aahannp/task-notes', env: feedEnv() });
  await again.start();
  again.stop();
  assert.strictEqual(again.snapshot().phase, 'ready');
  assert.strictEqual(again.snapshot().version, '9.0.1');
});

test('a newer release replaces the one waiting; a failed one leaves it ready', { skip: !mac }, async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'u-'));
  let rel = releaseOf('9.0.1.dmg', '9.0.1');
  const u = new U.Updater({ app: fakeElectron(base), fetchLatest: async () => rel, repo: 'r', env: feedEnv() });
  assert.strictEqual((await u.check()).version, '9.0.1');

  // 9.0.2 is announced but its image holds 9.0.1: refused, and 9.0.1 stays ready.
  rel = Object.assign({}, releaseOf('9.0.1.dmg', '9.0.1'), { latest: 'v9.0.2' });
  let st = await u.check();
  assert.strictEqual(st.phase, 'ready');
  assert.strictEqual(st.version, '9.0.1');
  assert.strictEqual(fs.readFileSync(path.join(updatesOf(base), U.MARK), 'utf8').includes('9.0.1'), true);

  // The real 9.0.2 takes its place.
  rel = releaseOf('9.0.2.dmg', '9.0.2');
  st = await u.check();
  assert.strictEqual(st.phase, 'ready');
  assert.strictEqual(st.version, '9.0.2');
  assert.match(fs.readFileSync(path.join(updatesOf(base), U.MARK), 'utf8'), /9\.0\.2/);
  assert.deepStrictEqual(fs.readdirSync(updatesOf(base)).sort(), [U.MARK, U.STAGED].sort());
});

test('a release withdrawn after it was fetched is dropped, not installed', { skip: !mac }, async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'u-'));
  let rel = releaseOf('9.0.1.dmg', '9.0.1');
  const u = new U.Updater({ app: fakeElectron(base), fetchLatest: async () => rel, repo: 'r', env: feedEnv() });
  assert.strictEqual((await u.check()).phase, 'ready');
  rel = { latest: 'v9.0.0', asset: null };       // the latest is what is installed again
  const st = await u.check();
  assert.strictEqual(st.phase, 'idle');
  assert.strictEqual(st.ready, null);
  assert.deepStrictEqual(fs.readdirSync(updatesOf(base)), []);
  assert.strictEqual(u.handOff(false), false);
});

test('a download that does not match GitHub\'s checksum is never kept', { skip: !mac }, async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'u-'));
  const rel = releaseOf('9.0.1.dmg', '9.0.1');
  rel.asset.digest = 'sha256:' + '0'.repeat(64);
  const u = new U.Updater({ app: fakeElectron(base), fetchLatest: async () => rel, repo: 'r', env: feedEnv() });
  const st = await u.check(true);
  assert.strictEqual(st.phase, 'error');
  assert.match(st.message, /checksum/);
  const left = fs.readdirSync(updatesOf(base));
  assert.deepStrictEqual(left, [], 'left behind: ' + left.join(', '));
});

test('nothing is fetched from anywhere but the app\'s releases', async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'u-'));
  const rel = { latest: 'v9.0.1', asset: { url: 'https://example.com/x.dmg', size: 1 } };
  const u = new U.Updater({ app: fakeElectron(base), fetchLatest: async () => rel, repo: 'aahannp/task-notes', env: {}, platform: 'darwin' });
  const st = await u.check(true);
  assert.strictEqual(st.phase, 'error');
  assert.match(st.message, /refusing/);
});

test('an up-to-date app, or a failed check, stays quiet', async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'u-'));
  let rel = { latest: 'v9.0.0', asset: null };
  const u = new U.Updater({ app: fakeElectron(base), fetchLatest: async () => rel, repo: 'r', env: {}, platform: 'darwin' });
  assert.strictEqual((await u.check(true)).phase, 'idle');
  rel = { error: 'API rate limit exceeded' };
  const st = await u.check(true);
  assert.strictEqual(st.phase, 'idle');
  assert.strictEqual(st.checkError, 'API rate limit exceeded');
});

test('a copy run from source never tries to update itself', async () => {
  let asked = 0;
  const u = new U.Updater({
    app: { isPackaged: false, getVersion: () => '1.0.0', getPath: (k) => (k === 'exe' ? '/x/Electron.app/Contents/MacOS/Electron' : TMP) },
    fetchLatest: async () => { asked++; return { latest: 'v9.9.9' }; }, repo: 'r', env: {},
  });
  assert.strictEqual(u.snapshot().problem, 'source');
  await u.check(true);
  assert.strictEqual(asked, 0);
  assert.strictEqual(u.handOff(true), false);
});

test('a copy opened from inside the updates folder leaves it alone', { skip: !mac }, async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'u-'));
  const dir = updatesOf(base);
  const odd = fakeApp(path.join(dir, 'odd'), { version: '9.0.1' });
  fs.mkdirSync(path.join(dir, 'replaced.old'));
  const u = new U.Updater({
    app: { isPackaged: true, getVersion: () => '9.0.1', getPath: (k) => (k === 'exe' ? path.join(odd, 'Contents', 'MacOS', 'Task Notes') : path.join(base, 'profile')) },
    fetchLatest: async () => ({ latest: 'v9.9.9' }), repo: 'r', env: feedEnv(),
  });
  assert.strictEqual(u.problem(), 'staged');
  await u.start();
  u.stop();
  assert.ok(fs.existsSync(odd) && fs.existsSync(path.join(dir, 'replaced.old')));
});

test('nothing is handed off unless an update is ready and the app is still the one that ran', { skip: !mac }, async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'u-'));
  const app = fakeElectron(base);
  const u = new U.Updater({ app, fetchLatest: async () => ({}), repo: 'r', env: feedEnv() });
  assert.strictEqual(u.handOff(true), false);
  assert.ok(!fs.existsSync(path.join(updatesOf(base), 'swap.sh')));

  // Ready, but someone has put 9.0.2 in place meanwhile.
  fakeApp(updatesOf(base), { version: '9.0.1', name: U.STAGED });
  fs.writeFileSync(path.join(updatesOf(base), U.MARK), '{"version":"9.0.1"}');
  await u.start();
  u.stop();
  assert.strictEqual(u.snapshot().phase, 'ready');
  const bundle = path.dirname(path.dirname(path.dirname(app.getPath('exe'))));
  fs.rmSync(bundle, { recursive: true });
  fakeApp(path.dirname(bundle), { version: '9.0.2' });
  // "Restart now" was clicked: nothing is swapped, the update is no longer
  // offered, and the app is still reopened as promised.
  let relaunched = 0;
  app.relaunch = () => { relaunched++; };
  u.wantRelaunch();
  assert.strictEqual(u.onQuit(), false);
  assert.strictEqual(relaunched, 1);
  assert.strictEqual(u.ready, null);
  assert.ok(!fs.existsSync(path.join(updatesOf(base), 'swap.sh')));
  assert.ok(!fs.existsSync(path.join(updatesOf(base), U.MARK)));
  // A plain quit does not reopen anything.
  u.relaunchUntil = 0;
  u.onQuit();
  assert.strictEqual(relaunched, 1);
});

test('a launch tidies up, drops a copy never marked ready, and reports one that failed', { skip: !mac }, async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'u-'));
  const dir = updatesOf(base);
  fs.mkdirSync(dir, { recursive: true });
  // Already installed (staged == current), leftovers of all kinds, and a failure note.
  fakeApp(dir, { version: '9.0.0', name: U.STAGED });
  fs.writeFileSync(path.join(dir, U.MARK), '{"version":"9.0.0"}');
  fs.writeFileSync(path.join(dir, 'next.dmg.part'), 'x');
  fs.writeFileSync(path.join(dir, 'next.dmg'), 'x');
  fs.writeFileSync(path.join(dir, 'failed'), 'macOS would not let the new app be moved in');
  fs.mkdirSync(path.join(dir, 'replaced.old'));
  fakeApp(path.join(dir, 'staging'), { name: U.STAGED });
  const u = new U.Updater({ app: fakeElectron(base, '9.0.0'), fetchLatest: async () => ({}), repo: 'r', env: feedEnv() });
  await u.start();
  u.stop();
  assert.deepStrictEqual(fs.readdirSync(dir), []);
  assert.strictEqual(u.snapshot().phase, 'error');
  assert.match(u.snapshot().message, /could not be installed: macOS would not let/);

  // A newer copy that was cut short: no mark, or a mark but no app.asar.
  for (const cut of ['no mark', 'no asar']) {
    fakeApp(dir, { version: '9.0.1', name: U.STAGED });
    if (cut === 'no asar') {
      fs.writeFileSync(path.join(dir, U.MARK), '{"version":"9.0.1"}');
      fs.rmSync(path.join(dir, U.STAGED, 'Contents', 'Resources', 'app.asar'));
    }
    const v = new U.Updater({ app: fakeElectron(base, '9.0.0'), fetchLatest: async () => ({}), repo: 'r', env: feedEnv() });
    await v.start();
    v.stop();
    assert.notStrictEqual(v.snapshot().phase, 'ready', cut);
    assert.deepStrictEqual(fs.readdirSync(dir), [], cut);
  }
});

// ---- /api/update, against a local feed ----------------------------------------------

test('the release check reads the feed, and tells a rate limit from "nothing released"', async () => {
  const DATA = fs.mkdtempSync(path.join(TMP, 'data-'));
  const PORT = 6200 + Math.floor(Math.random() * 40);
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT), TASKNOTES_DATA: DATA, TN_UPDATE_FEED: FEED + '/latest' }), stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 50; i++) {
      try { await fetch('http://127.0.0.1:' + PORT + '/api/rev'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    const ask = async () => (await fetch('http://127.0.0.1:' + PORT + '/api/update?force=1')).json();
    const digest = 'sha256:' + 'a'.repeat(64);
    feed = { status: 200, body: {
      tag_name: 'v99.0.0', html_url: 'https://github.com/x', body: '**New**\n- one\n',
      assets: [
        { name: 'Task.Notes-99.0.0.dmg', browser_download_url: 'https://github.com/x/intel.dmg', size: 1, digest: 'sha256:' + 'b'.repeat(64) },
        { name: 'Task.Notes-99.0.0-arm64.dmg', browser_download_url: 'https://github.com/x/arm.dmg', size: 2, digest },
        { name: 'Task.Notes-99.0.0-arm64.dmg.blockmap', browser_download_url: 'https://github.com/x/b', size: 3 },
      ],
    } };
    let r = await ask();
    assert.strictEqual(r.latest, 'v99.0.0');
    assert.strictEqual(r.newer, true);
    assert.strictEqual(r.notes, '**New**\n- one');
    const want = process.arch === 'arm64' ? { url: 'https://github.com/x/arm.dmg', digest } : { url: 'https://github.com/x/intel.dmg', digest: 'sha256:' + 'b'.repeat(64) };
    assert.strictEqual(r.asset.url, want.url);
    assert.strictEqual(r.asset.digest, want.digest);

    feed = { status: 403, body: { message: 'API rate limit exceeded' } };
    r = await ask();
    assert.strictEqual(r.error, 'API rate limit exceeded');
    assert.ok(!r.none);

    feed = { status: 404, body: { message: 'Not Found' } };
    r = await ask();
    assert.strictEqual(r.none, true);
  } finally { srv.kill(); }
});

test('long release notes are cut at a line, and say so', () => {
  process.env.TASKNOTES_DATA = fs.mkdtempSync(path.join(TMP, 'data-'));
  const { trimNotes } = require('../server');
  assert.strictEqual(trimNotes('a\r\nb\r\n'), 'a\nb');
  const long = Array.from({ length: 400 }, (_, i) => '- line number ' + i).join('\n');
  const t = trimNotes(long, 1000);
  assert.ok(t.length <= 1003);
  assert.ok(t.endsWith('\n\n\u2026'));
  assert.ok(/- line number \d+\n\n\u2026$/.test(t), 'cut mid-line');
  assert.strictEqual(trimNotes(null), '');
});

// ---- the panel's release-notes renderer ------------------------------------------------

function notesRenderer() {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const pick = (name) => {
    const i = html.indexOf('function ' + name + '(');
    assert.ok(i >= 0, name + ' not found');
    let depth = 0, j = html.indexOf('{', i);
    for (let k = j; k < html.length; k++) {
      if (html[k] === '{') depth++;
      else if (html[k] === '}' && --depth === 0) return html.slice(i, k + 1);
    }
    throw new Error('unbalanced ' + name);
  };
  const ctx = {};
  vm.runInNewContext([pick('escapeHtml'), pick('updInline'), pick('updNotesHtml'), 'this.render = updNotesHtml;'].join('\n'), ctx);
  return ctx.render;
}

test('release notes are drawn as headings, lists and paragraphs, not raw markdown', () => {
  const render = notesRenderer();
  const out = render([
    'A calmer, cosier look.', '', '**Strawberry Milk, redone**', '- Cream **surfaces**', '- One `accent`', '',
    '## Notes', '1. First', '2. Second', '  continued', '', '---', 'Bye *now*.',
  ].join('\n'));
  assert.strictEqual(out, [
    '<p>A calmer, cosier look.</p>',
    '<h4>Strawberry Milk, redone</h4>',
    '<ul><li>Cream <strong>surfaces</strong></li><li>One <code>accent</code></li></ul>',
    '<h4>Notes</h4>',
    '<ol><li>First</li><li>Second continued</li></ol>',
    '<p>Bye <em>now</em>.</p>',
  ].join(''));
  assert.ok(!/\*\*|^- /m.test(out));
});

test('release notes cannot inject markup', () => {
  const render = notesRenderer();
  const out = render('<img src=x onerror=alert(1)>\n- **<script>x</script>**\n- `<b>` and [link](javascript:alert(1))\n## <i>hi</i>');
  assert.ok(!/<img|<script|<b>|<i>|javascript:/.test(out), out);
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(out, /<code>&lt;b&gt;<\/code> and link/);
});

test('the real 1.22.0 notes come out clean', () => {
  const render = notesRenderer();
  const notes = 'A calmer, cosier look across the whole app.\n\n**Strawberry Milk, redone**\n- Cream surfaces, warm cocoa-grey text and one raspberry accent, instead of mauve on everything.\n- Blocked tasks get their own colour: caramel in Strawberry Milk, orchid in Cocoa Night.\n\n**One look everywhere**\n- Today, the Doc page, the task window, Settings, the capture bar and ⌘K now share one set of sizes.\n\nEvery theme still meets the app\'s readability checks.';
  const out = render(notes);
  assert.strictEqual((out.match(/<h4>/g) || []).length, 2);
  assert.strictEqual((out.match(/<li>/g) || []).length, 3);
  assert.ok(!out.includes('**'));
  assert.match(out, /app&#39;s readability/);
});

// ---- inside Electron ------------------------------------------------------------------

// Electron's own `fs` treats app.asar as a folder (empty, size 0) and cannot
// delete a bundle that holds a real one, which broke staging in the packaged
// app while every test above, in plain Node, passed. So the same steps run
// again here under Electron's Node, against a bundle with a real asar.
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron');
test('under Electron, a real app.asar is handled as the file it is', { skip: !mac || !fs.existsSync(ELECTRON) }, async () => {
  const base = fs.mkdtempSync(path.join(TMP, 'el-'));
  const dir = path.join(base, 'profile', U.DIR);
  const staged = fakeApp(dir, { version: '9.0.1', name: U.STAGED });
  const src = fs.mkdtempSync(path.join(TMP, 'asar-src-'));
  fs.writeFileSync(path.join(src, 'package.json'), '{"name":"x"}');
  const asar = path.join(staged, 'Contents', 'Resources', 'app.asar');
  fs.rmSync(asar);
  await require('@electron/asar').createPackage(src, asar);
  fs.writeFileSync(path.join(dir, U.MARK), '{"version":"9.0.1"}');
  fakeApp(path.join(base, 'Applications'), { version: '9.0.0' });

  const script = path.join(base, 'run.js');
  fs.writeFileSync(script, `
    const U = require(${JSON.stringify(path.join(ROOT, 'updater.js'))});
    const base = ${JSON.stringify(base)};
    const exe = base + '/Applications/Task Notes.app/Contents/MacOS/Task Notes';
    let latest = 'v9.0.0';
    const u = new U.Updater({
      app: { isPackaged: true, getVersion: () => '9.0.0', getPath: (k) => (k === 'exe' ? exe : base + '/profile') },
      fetchLatest: async () => ({ latest, asset: null }), repo: 'r', env: { TN_UPDATE_DELAY_MS: '99999999' },
    });
    (async () => {
      const out = { plainFsSeesFolder: require('fs').statSync(${JSON.stringify(asar)}).isDirectory() };
      await u.start(); u.stop();
      out.afterStart = u.snapshot().phase;
      await u.check(true);                       // 9.0.0 is the latest: the staged copy goes
      out.afterCheck = u.snapshot().phase;
      out.left = require('original-fs').readdirSync(${JSON.stringify(dir)});
      process.stdout.write(JSON.stringify(out));
    })().catch((e) => { process.stdout.write(JSON.stringify({ error: e.message })); });
  `);
  const out = execFileSync(ELECTRON, [script], { env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }), stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  const r = JSON.parse(out);
  assert.strictEqual(r.error, undefined, r.error);
  assert.strictEqual(r.plainFsSeesFolder, true, 'Electron no longer treats .asar as a folder; this test can go');
  assert.strictEqual(r.afterStart, 'ready');
  assert.strictEqual(r.afterCheck, 'idle');
  assert.deepStrictEqual(r.left, []);
});
