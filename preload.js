// Preload bridge — the ONLY channel between the web UI and the native shell.
// contextIsolation stays on; we expose a tiny, explicit API surface.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

// Spelling, for the Doc editor (public/editor/spell.js). Monaco draws its own
// text, so the browser's red underlines never show there: the page asks the
// same dictionary instead, a batch of words at a time. Each word is a short
// string; anything else is passed over rather than trusted.
const SPELL_MAX_LEN = 64, SPELL_MAX_BATCH = 500;
const spellWord = (w) => typeof w === 'string' && w.length > 0 && w.length <= SPELL_MAX_LEN;
const spell = {
  // The words of the batch the dictionary does not know.
  misspelled: (words) => {
    if (!Array.isArray(words)) return [];
    try { return words.slice(0, SPELL_MAX_BATCH).filter((w) => spellWord(w) && webFrame.isWordMisspelled(w)); } catch { return []; }
  },
  suggest: (word) => {
    try { return spellWord(word) ? webFrame.getWordSuggestions(word).slice(0, 10) : []; } catch { return []; }
  },
  // Into the dictionary for good (main.js checks the word again).
  add: (word) => (spellWord(word) ? ipcRenderer.invoke('spell:add', word) : Promise.resolve(false)),
};

contextBridge.exposeInMainWorld('tn', {
  isDesktop: true,
  // The mini window is launched with this extra argument (see main.js).
  isMini: process.argv.includes('--tn-mini'),
  isCapture: process.argv.includes('--tn-capture'),

  // main window → native shell
  openMini: () => ipcRenderer.send('mini:open'),
  closeMini: () => ipcRenderer.send('mini:close'),
  // Dismiss = hide the companion but keep the session running.
  // The session key travels with the dismissal so the shell knows which
  // session it applies to, and a later one still pops out.
  dismissMini: (sessionKey) => ipcRenderer.send('mini:dismiss', sessionKey),
  miniIsOpen: () => ipcRenderer.invoke('mini:isOpen'),
  // The address a pad should open at in a browser (see main.js).
  webBase: (docId) => ipcRenderer.invoke('web:base', docId),
  // Which way the theme leans, and its ground, so the window frame matches.
  setTheme: (mode, bg) => ipcRenderer.send('theme:set', mode, bg),
  pushState: (state) => ipcRenderer.send('focus:state', state),

  // native shell → any window
  onState: (cb) => ipcRenderer.on('focus:state', (_e, s) => cb(s)),

  // mini window → main window (control actions run in the MAIN window only,
  // so there is exactly one timer and one music player)
  control: (action) => ipcRenderer.send('focus:control', action),
  onControl: (cb) => ipcRenderer.on('focus:control', (_e, a) => cb(a)),

  // mini asks the main window to re-broadcast current state (on open/reload)
  requestState: () => ipcRenderer.send('focus:request'),
  onRequest: (cb) => ipcRenderer.on('focus:request', () => cb()),

  // Native notifications (new meetings, for now)
  notify: (payload) => ipcRenderer.send('notify', payload),
  onNotifyOpen: (cb) => ipcRenderer.on('notify:open', (_e, p) => cb(p)),

  // Updates. An installed copy updates itself (see updater.js): these read
  // where that has got to and act on it.
  updateState: () => ipcRenderer.invoke('update:get'),
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  moveToApplications: () => ipcRenderer.invoke('update:move'),
  // Returns an unsubscribe, like onUpdateProgress.
  onUpdateState: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('update:state', h);
    return () => ipcRenderer.removeListener('update:state', h);
  },
  // The fallback for a copy that cannot replace itself: fetch the disk image
  // into Downloads and reveal it.
  downloadUpdate: (payload) => ipcRenderer.invoke('update:download', payload),
  // Byte counts while that download runs. Returns an unsubscribe — the panel
  // is opened and closed repeatedly and listeners must not pile up.
  onUpdateProgress: (cb) => {
    const h = (_e, p) => cb(p);
    ipcRenderer.on('update:progress', h);
    return () => ipcRenderer.removeListener('update:progress', h);
  },

  // Undo / Redo from the app menu (see buildMenu in main.js)
  onEdit: (cb) => ipcRenderer.on('edit:do', (_e, action) => cb(action)),

  // Quick Capture window
  closeCapture: () => ipcRenderer.send('capture:close'),
  captureSaved: (payload) => ipcRenderer.send('capture:saved', payload),
  onCapture: (cb) => ipcRenderer.on('capture:new', (_e, p) => cb(p)),

  // Spelling in the Doc editor: misspelled(words), suggest(word), add(word).
  spell,

  // The window's full screen (the Doc page's Full screen), and word of it
  // changing. onFullScreen returns an unsubscribe.
  setFullScreen: (on) => ipcRenderer.send('win:fullscreen', !!on),
  isFullScreen: () => ipcRenderer.invoke('win:isFullScreen'),
  onFullScreen: (cb) => {
    const h = (_e, on) => cb(!!on);
    ipcRenderer.on('win:fullscreen', h);
    return () => ipcRenderer.removeListener('win:fullscreen', h);
  },
});
