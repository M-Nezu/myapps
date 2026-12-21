const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCore } = require('./core-loader.cjs');

const core = loadCore();

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1" xmlns:ext="urn:example:ext">
  <metadata><name>サンプル</name></metadata>
  <wpt lat="35.1" lon="139.1"><ele>100</ele><name>山頂</name></wpt>
  <wpt lat="35.2" lon="139.2"/>
  <rte><rtept lat="1" lon="2"/></rte>
  <trk>
    <name>登り</name>
    <trkseg>
      <trkpt lat="35.0" lon="139.0"><ele>10</ele><time>2026-01-01T00:00:00Z</time></trkpt>
      <trkpt lat="35.01" lon="139.01"><ele>11</ele></trkpt>
      <trkpt lat="35.02" lon="139.02"><extensions><ext:hr>120</ext:hr></extensions></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="35.03" lon="139.03"/>
    </trkseg>
  </trk>
  <trk>
    <trkseg>
      <trkpt lat="36" lon="140"/>
    </trkseg>
  </trk>
  <extensions><ext:note>keep</ext:note></extensions>
</gpx>
`;

test('ウェイポイント・トラック・セグメントを読み込み、色と名前を割り当てる', () => {
  const m = core.parse(SAMPLE);
  assert.equal(m.waypoints.length, 2);
  assert.equal(m.waypoints[0].name, '山頂');
  assert.equal(m.tracks.length, 2);
  assert.equal(m.tracks[0].name, '登り');
  assert.equal(m.tracks[1].name, 'トラック2');
  assert.equal(m.tracks[0].color, core.TRACK_COLORS[0]);
  assert.equal(m.tracks[1].color, core.TRACK_COLORS[1]);
  assert.equal(m.tracks[0].segments.length, 2);
  assert.equal(m.trackPoints.length, 5);
  assert.equal(core.pointCount(m.tracks[0]), 4);
  assert.deepEqual({ ...core.computeBounds(m) }, { south: 35, west: 139, north: 36, east: 140 });
});

test('GPX 1.0 と名前空間なしの GPX も読み込める', () => {
  const v10 = core.parse('<gpx version="1.0" xmlns="http://www.topografix.com/GPX/1/0"><wpt lat="1" lon="2"/><trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk></gpx>');
  assert.equal(v10.waypoints.length, 1);
  assert.equal(v10.trackPoints.length, 1);
  const noNs = core.parse('<gpx><trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk></gpx>');
  assert.equal(noNs.trackPoints.length, 1);
});

test('拡張の中の同名要素や座標の不正な点は編集対象にしない', () => {
  const m = core.parse('<gpx xmlns="http://www.topografix.com/GPX/1/1" xmlns:x="urn:x"><x:wpt lat="1" lon="1"/><wpt lat="abc" lon="1"/><wpt lat="1" lon="1"/></gpx>');
  assert.equal(m.waypoints.length, 1);
});

test('XML として不正なファイルや gpx 以外は GpxError', () => {
  assert.throws(() => core.parse('<gpx><trk>'), core.GpxError);
  assert.throws(() => core.parse('not xml'), core.GpxError);
  assert.throws(() => core.parse('<kml/>'), /ルート要素が gpx/);
});

test('編集しなければ内容を保ったまま保存でき、XML 宣言を付ける', () => {
  const m = core.parse(SAMPLE);
  const out = core.serialize(m);
  assert.ok(out.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<gpx'));
  for (const keep of ['<metadata><name>サンプル</name></metadata>', '<rte><rtept lat="1" lon="2"/></rte>',
    '<ext:hr>120</ext:hr>', '<ext:note>keep</ext:note>', '<time>2026-01-01T00:00:00Z</time>', 'xmlns:ext="urn:example:ext"']) {
    assert.ok(out.includes(keep), keep);
  }
  // 保存した文字列を読み直しても同じ
  const again = core.parse(out);
  assert.equal(again.trackPoints.length, 5);
  assert.equal(core.serialize(again), out);
});

test('削除で空になったセグメント・トラックを取り除き、元に戻すと完全に戻る', () => {
  const m = core.parse(SAMPLE);
  const before = core.serialize(m);
  const seg2pt = m.tracks[0].segments[1].points[0];
  const trk2pt = m.tracks[1].segments[0].points[0];
  const first = m.trackPoints[0];
  const wpt = m.waypoints[1];
  const record = core.deletePoints(m, [seg2pt, trk2pt, first, wpt]);
  assert.equal(m.tracks.length, 1);
  assert.equal(m.tracks[0].segments.length, 1);
  assert.equal(m.trackPoints.length, 2);
  assert.equal(m.waypoints.length, 1);
  const out = core.serialize(m);
  assert.ok(!out.includes('lat="36"'));
  assert.ok(!out.includes('35.03'));
  assert.ok(!/\n\s*\n/.test(out), '空行が残らない');
  const restored = core.undoRecord(m, record);
  assert.equal(core.serialize(m), before);
  assert.equal(restored.length, 4);
  assert.ok(restored.includes(first) && m.trackPoints.includes(first), '同じ点のオブジェクトが戻る');
  assert.equal(m.tracks[1].color, core.TRACK_COLORS[1], 'トラックの色も戻る');
});

test('移動は lat/lon だけを書き換え、ele・time は変えない。元に戻すと元の文字列に戻る', () => {
  const m = core.parse(SAMPLE);
  const before = core.serialize(m);
  const pts = [m.trackPoints[0], m.waypoints[0]];
  const record = core.movePoints(m, pts, 0.123456789, -0.5);
  assert.equal(m.trackPoints[0].lat, 35.1234568);
  assert.equal(m.trackPoints[0].lon, 138.5);
  const out = core.serialize(m);
  assert.ok(out.includes('<trkpt lat="35.1234568" lon="138.5"><ele>10</ele><time>2026-01-01T00:00:00Z</time></trkpt>'));
  assert.ok(out.includes('<wpt lat="35.2234568" lon="138.6"><ele>100</ele>'));
  core.undoRecord(m, record);
  assert.equal(core.serialize(m), before);
});

test('座標の書式: 7桁に丸め、範囲外の経度は折り返し、緯度は制限する', () => {
  assert.equal(core.formatCoord(1), '1');
  assert.equal(core.formatCoord(-0.00000001), '0');
  assert.equal(core.formatCoord(135.12345675), '135.1234568');
  const m = core.parse('<gpx><wpt lat="89.9" lon="179.9"/></gpx>');
  core.movePoints(m, [m.waypoints[0]], 1, 0.2);
  assert.equal(m.waypoints[0].lat, 90);
  assert.equal(m.waypoints[0].lon, -179.9);
});

test('元に戻すの記録は100回まで、未保存の判定は保存時点との比較', () => {
  const h = core.createHistory(3);
  assert.equal(core.isDirty(h), false);
  for (let i = 0; i < 5; i++) core.pushHistory(h, { type: 'x', i });
  assert.equal(h.stack.length, 3);
  assert.equal(h.stack[0].i, 2);
  assert.equal(core.isDirty(h), true);
  core.markSaved(h);
  assert.equal(core.isDirty(h), false);
  core.popHistory(h);
  assert.equal(core.isDirty(h), true);
  core.pushHistory(h, { type: 'y' });
  assert.equal(core.isDirty(h), true);
  assert.equal(core.createHistory().limit, 100);
});
