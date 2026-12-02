const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');

function functionSource(name, nextName) {
  const start = source.indexOf('    function ' + name + '(');
  const end = source.indexOf('    function ' + nextName + '(', start);
  assert.ok(start >= 0 && end > start);
  return source.slice(start, end);
}

function harness() {
  const layers = new Set();
  const elements = {
    'filter-title': { disabled: true },
    'btn-filter': { title: '', classList: { toggle() {} } }
  };
  const state = {
    marks: new Map(),
    selectedMarkKey: null,
    mapFilter: 'all',
    map: { hasLayer: marker => layers.has(marker) }
  };
  const context = vm.createContext({
    state,
    $: id => elements[id],
    removeMarkerFromMap: mark => layers.delete(mark.marker),
    renderList() {},
    setChoice() {},
    toast() {}
  });
  vm.runInContext(
    functionSource('syncMapMarkers', 'selectMark') +
    functionSource('selectMark', 'forgetSelectedMark') +
    functionSource('forgetSelectedMark', 'setMapFilter') +
    functionSource('setMapFilter', 'refreshMarker'), context);
  function add(key, title, shape) {
    const marker = { addTo() { layers.add(marker); } };
    const mark = { key, title, shape, marker, removed: false };
    state.marks.set(key, mark);
    return mark;
  }
  return { context, state, layers, elements, add };
}

test('地図フィルタは種類と選択中のナンバーに追従し、一覧のデータを減らさない', () => {
  const h = harness();
  const first = h.add('a', '12', 'house');
  const same = h.add('b', '12', 'small-circle');
  const other = h.add('c', '13', 'house');
  h.context.syncMapMarkers();
  assert.equal(h.layers.size, 3);
  assert.equal(h.elements['filter-title'].disabled, true);
  h.context.setMapFilter('house');
  assert.deepEqual([...h.layers], [first.marker, other.marker]);
  assert.equal(h.state.marks.size, 3);
  h.context.selectMark(same);
  h.context.setMapFilter('title');
  assert.equal(h.elements['filter-title'].disabled, false);
  assert.deepEqual(new Set(h.layers), new Set([first.marker, same.marker]));
  same.title = '13';
  h.context.syncMapMarkers();
  assert.deepEqual(new Set(h.layers), new Set([same.marker, other.marker]));
  h.context.selectMark(first);
  assert.deepEqual([...h.layers], [first.marker]);
});

test('選択中のマークが削除されたら同じナンバーのフィルタを解除する', () => {
  const h = harness();
  const selected = h.add('a', '', 'house');
  const same = h.add('b', '', 'small-circle');
  const other = h.add('c', '1', 'house');
  h.context.selectMark(selected);
  h.context.setMapFilter('title');
  assert.deepEqual(new Set(h.layers), new Set([selected.marker, same.marker]));
  selected.removed = true;
  h.context.syncMapMarkers();
  assert.equal(h.layers.size, 0);
  selected.removed = false;
  h.context.syncMapMarkers();
  assert.deepEqual(new Set(h.layers), new Set([selected.marker, same.marker]));
  h.layers.delete(selected.marker);
  h.state.marks.delete(selected.key);
  h.context.forgetSelectedMark(selected);
  h.context.syncMapMarkers();
  assert.equal(h.state.selectedMarkKey, null);
  assert.equal(h.state.mapFilter, 'all');
  assert.equal(h.elements['filter-title'].disabled, true);
  assert.deepEqual(new Set(h.layers), new Set([same.marker, other.marker]));
});
