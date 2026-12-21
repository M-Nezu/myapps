const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore } = require('./core-loader.cjs');

const core = loadCore();
// 画面座標 = 経度・緯度をそのまま使う
const toScreen = pt => ({ x: pt.lon, y: pt.lat });

function model() {
  return core.parse(`<gpx>
    <wpt lat="10" lon="10"/>
    <trk><trkseg>
      <trkpt lat="10" lon="12"/><trkpt lat="20" lon="20"/><trkpt lat="30" lon="30"/>
    </trkseg></trk>
    <trk><trkseg><trkpt lat="25" lon="25"/></trkseg></trk>
  </gpx>`);
}

test('修飾キーから選択の方法を決める (Ctrl/Cmd を優先)', () => {
  assert.equal(core.selectionMode({}), 'replace');
  assert.equal(core.selectionMode({ shiftKey: true }), 'add');
  assert.equal(core.selectionMode({ ctrlKey: true }), 'remove');
  assert.equal(core.selectionMode({ metaKey: true }), 'remove');
  assert.equal(core.selectionMode({ shiftKey: true, ctrlKey: true }), 'remove');
});

test('クリック判定は許容範囲内で最も近い点、ウェイポイントを優先する', () => {
  const m = model();
  assert.equal(core.pickPoint(m, toScreen, 11, 10, 8), m.waypoints[0]);
  assert.equal(core.pickPoint(m, toScreen, 21, 21, 8), m.trackPoints[1]);
  assert.equal(core.pickPoint(m, toScreen, 24, 24, 8), m.trackPoints[3]);
  assert.equal(core.pickPoint(m, toScreen, 100, 100, 8), null);
  const onlyTrack = core.pickPoint(m, toScreen, 11, 10, 8, pt => pt.kind === 'trkpt');
  assert.equal(onlyTrack, m.trackPoints[0]);
});

test('四角形の内側の点を、トラックをまたいで選ぶ', () => {
  const m = model();
  const inside = core.pointsInRect(m, toScreen, 26, 26, 9, 9);
  assert.deepEqual(Array.from(inside, p => [p.lat, p.lon]), [[10, 10], [10, 12], [20, 20], [25, 25]]);
});

test('クリック: 置き換え・追加・解除と、点のない所のクリック', () => {
  const m = model();
  const [w, a, b] = [m.waypoints[0], m.trackPoints[0], m.trackPoints[1]];
  let sel = core.clickSelection(new Set(), a, 'replace');
  assert.deepEqual([...sel], [a]);
  sel = core.clickSelection(sel, w, 'add');
  assert.deepEqual([...sel], [a, w]);
  sel = core.clickSelection(sel, b, 'replace');
  assert.deepEqual([...sel], [b]);
  sel = core.clickSelection(new Set([a, b]), a, 'remove');
  assert.deepEqual([...sel], [b]);
  assert.equal(core.clickSelection(sel, null, 'add'), sel);
  assert.equal(core.clickSelection(sel, null, 'remove'), sel);
  assert.equal(core.clickSelection(sel, null, 'replace').size, 0);
});

test('四角形: 置き換え・追加・解除', () => {
  const m = model();
  const all = core.allPoints(m);
  const rect = core.pointsInRect(m, toScreen, 0, 0, 15, 15);
  assert.equal(core.applySelection(new Set(all), rect, 'replace').size, 2);
  assert.equal(core.applySelection(new Set([all[4]]), rect, 'add').size, 3);
  const left = core.applySelection(new Set(all), rect, 'remove');
  assert.deepEqual([...left], Array.from(all.slice(2)));
});
