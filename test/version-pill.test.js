// The version you are on is always in the header; the pill only changes its
// words when there is something to do. Runs the page's real renderVerPill.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const src = html.slice(html.indexOf('function updAuto()'), html.indexOf('// A download with no feedback'));

function pill(updState, updData) {
  const el = { hidden: true, textContent: 'Update available', className: '', title: '' };
  const updV = (v) => String(v || '').replace(/^v/i, '');
  new Function('$', 'updState', 'updData', 'updV', src + '\nrenderVerPill();')(() => el, updState, updData, updV);
  return el;
}

test('up to date, the pill shows the version you are on', () => {
  const p = pill({ phase: 'idle', current: '1.26.0' }, { current: '1.26.0', latest: 'v1.26.0', newer: false });
  assert.strictEqual(p.hidden, false);
  assert.strictEqual(p.textContent, 'v1.26.0');
  assert.strictEqual(p.className, 'mcp-pill');
});

test('a copy that cannot update itself still shows its version from the server', () => {
  const p = pill(null, { current: '1.26.0', latest: 'v1.26.0', newer: false });
  assert.strictEqual(p.textContent, 'v1.26.0');
});

test('with an update ready, it still says so', () => {
  const p = pill({ phase: 'ready', version: '1.27.0', current: '1.26.0' }, null);
  assert.strictEqual(p.textContent, 'Restart to update');
  assert.strictEqual(p.className, 'mcp-pill new');
});

test('before anything is known, there is nothing to show', () => {
  assert.strictEqual(pill(null, null).hidden, true);
});
