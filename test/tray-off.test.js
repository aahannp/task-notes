// Focus is gone from the app, so by default the shell makes no menu-bar timer
// and never opens the floating one — even when a session left running from
// before is reported. (tray.test.js sets TN_TRAY=1 to check that code; this
// file runs in its own process, without it.)
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');

delete process.env.TN_TRAY;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-tray-off-'));
process.env.TASKNOTES_DATA = DATA;

let trays = 0;
const windows = [];      // the options of every window made
const stubs = {
  app: { whenReady: () => Promise.resolve(), on() {}, getVersion: () => '0', getPath: () => '/tmp' },
  BrowserWindow: function (opts) {
    windows.push(opts || {});
    return {
      setAlwaysOnTop() {}, loadURL() {}, once() {}, showInactive() {}, on() {},
      destroy() {}, isDestroyed: () => false,
      getPosition: () => [0, 0], getSize: () => [0, 0],
      webContents: { send() {}, setWindowOpenHandler() {} },
    };
  },
  shell: {}, globalShortcut: { register: () => true, unregisterAll() {} },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  Notification: { isSupported: () => false }, dialog: {},
  ipcMain: { on(ch, fn) { (this._h || (this._h = {}))[ch] = fn; }, handle() {} },
  Tray: function () { trays++; return { setTitle() {}, setToolTip() {}, setIgnoreDoubleClickEvents() {}, on() {}, isDestroyed: () => false, destroy() {} }; },
  nativeImage: { createFromBuffer: () => ({ addRepresentation() {}, setTemplateImage() {} }) },
  nativeTheme: { shouldUseDarkColors: true, themeSource: 'system' },
};
stubs.BrowserWindow.getAllWindows = () => [];

const realSetInterval = global.setInterval;
global.setInterval = (...a) => { const t = realSetInterval(...a); if (t.unref) t.unref(); return t; };

const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return stubs;
  if (req === './trust') return { install() {} };
  if (req === './server') return {
    listen: (port, host, cb) => { setImmediate(cb); return { address: () => ({ port: 1 }) }; },
    writePortFile() {}, clearPortFile() {},
  };
  if (req === './sync/git') return { init() {}, pullFirst: async () => {}, status: () => ({}), syncNow: async () => {} };
  return origLoad(req, parent, isMain);
};
require(path.join(__dirname, '..', 'main.js'));
Module._load = origLoad;

test.before(async () => {
  for (let i = 0; i < 50 && !windows.length; i++) await new Promise((r) => setImmediate(r));
  await new Promise((r) => setTimeout(r, 30));
});
const minis = () => windows.filter((o) => ((o.webPreferences || {}).additionalArguments || []).includes('--tn-mini'));

test('the app window opens, and no menu-bar timer is made', () => {
  assert.strictEqual(windows.length, 1, 'just the main window');
  assert.strictEqual(trays, 0);
});

test('a running session reported by the page does not open the floating timer', () => {
  stubs.ipcMain._h['focus:state'](null, { active: true, accumulatedSec: 60, runningSince: Date.now(), sessionKey: 'old' });
  assert.strictEqual(minis().length, 0);
});

test('nor does asking for it outright', () => {
  stubs.ipcMain._h['mini:open']();
  assert.strictEqual(minis().length, 0);
});

test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
