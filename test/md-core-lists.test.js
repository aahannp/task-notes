// md-core: starting a list on an empty line. Bulleted list, Numbered list
// and Checklist (⇧⌘8/⇧⌘7/⇧⌘9, the Format menu, /bul /num /check) on the
// empty line where a list begins put its bare marker there to type after.
const test = require('node:test');
const assert = require('node:assert');
const M = require('../public/editor/md-core.js');

test('setListKind: one empty line gets the bare marker of each kind', () => {
  const k = M.setListKind;
  assert.deepStrictEqual(k([''], 'bullet'), ['- ']);
  assert.deepStrictEqual(k([''], 'number'), ['1. ']);
  assert.deepStrictEqual(k([''], 'task'), ['- [ ] ']);
  assert.deepStrictEqual(k([''], 'none'), [''], 'nothing to take off');
  assert.strictEqual(k('', 'bullet'), '- ', 'as text too');
});

test('setListKind: the empty line keeps its indent and its quote', () => {
  const k = M.setListKind;
  assert.deepStrictEqual(k(['  '], 'bullet'), ['  - ']);
  assert.deepStrictEqual(k(['> '], 'task'), ['> - [ ] ']);
  assert.deepStrictEqual(k(['>'], 'number'), ['> 1. '], 'a space after a bare >');
  assert.deepStrictEqual(k(['> > '], 'bullet'), ['> > - ']);
});

test('setListKind: the marker it puts in is a list item of that kind, and toggles off again', () => {
  const k = M.setListKind;
  for (const kind of ['bullet', 'number', 'task']) {
    const [line] = k([''], kind);
    const li = M.listInfo(line);
    assert.ok(li, kind + ' is an item');
    assert.strictEqual(li.contentStart, line.length, kind + ': the caret goes after the marker');
    assert.strictEqual(li.task ? 'task' : li.ordered ? 'number' : 'bullet', kind);
    assert.deepStrictEqual(k([line], kind), [''], kind + ' off again');
  }
});

test('setListKind: blank lines in a longer block are left as they are', () => {
  const k = M.setListKind;
  assert.deepStrictEqual(k(['', ''], 'bullet'), ['', '']);
  assert.deepStrictEqual(k(['a', '', 'b'], 'number'), ['1. a', '', '2. b']);
  assert.deepStrictEqual(k(['a'], 'bullet'), ['- a'], 'a line with words is as before');
});

test('setListKind: a numbered item started under a list is renumbered on from it', () => {
  const lines = ['1. a', '2. b'].concat(M.setListKind([''], 'number'));
  assert.deepStrictEqual(M.renumber(lines, 3), [{ line: 3, text: '3. ' }]);
});
