// src/index.html の <script id="gpx-core"> を取り出して Node で実行する
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');

const html = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
const match = html.match(/<script id="gpx-core">([\s\S]*?)<\/script>/);
if (!match) throw new Error('gpx-core が見つかりません');

const EXPORTS = ['TRACK_COLORS', 'HISTORY_LIMIT', 'GpxError', 'parseGpx', 'rebuildModel', 'allPoints', 'pointCount',
  'computeBounds', 'formatCoord', 'projectLatLon', 'deletePoints', 'movePoints', 'undoRecord', 'serializeGpx',
  'createHistory', 'pushHistory', 'popHistory', 'markSaved', 'isDirty',
  'selectionMode', 'pickPoint', 'pointsInRect', 'applySelection', 'clickSelection'];

function loadCore() {
  const context = vm.createContext({});
  const core = vm.runInContext(match[1] + '\n;({' + EXPORTS.join(',') + '});', context);
  // xmldom は警告を console に出すので抑える
  class QuietParser {
    parseFromString(text, type) {
      return new DOMParser({ onError: level => { if (level === 'fatalError') throw new Error('fatal'); } })
        .parseFromString(text, type);
    }
  }
  core.parse = text => core.parseGpx(text, QuietParser);
  core.serialize = model => core.serializeGpx(model, XMLSerializer);
  return core;
}

module.exports = { loadCore };
