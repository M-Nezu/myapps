const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/コード.gs'), 'utf8');

function iterator(items) {
  let i = 0;
  return { hasNext: () => i < items.length, next: () => items[i++] };
}

/** DriveApp のモック。folders: {id: {name, parent}}、files: {id: {name, folder, content, updated, access}} */
function harness({ folders, files, user = 'me@example.com', denyWrite = [] }) {
  const queries = [];
  let clock = Date.UTC(2026, 0, 1);
  const folderObj = id => {
    const f = folders[id];
    if (!f) throw new Error('No item with the given ID could be found.');
    return {
      getId: () => id,
      getName: () => f.name,
      getParents: () => iterator(f.parent ? [folderObj(f.parent)] : []),
      getFolders: () => iterator(Object.keys(folders).filter(k => folders[k].parent === id).map(folderObj)),
      getFiles: () => iterator(Object.keys(files).filter(k => files[k].folder === id).map(fileObj)),
      getFilesByName: name => iterator(Object.keys(files).filter(k => files[k].folder === id && files[k].name === name).map(fileObj)),
      createFile(blob) {
        if (denyWrite.includes(id)) throw new Error('Access denied: DriveApp.');
        const newId = 'new' + Object.keys(files).length;
        files[newId] = { name: blob.name, folder: id, content: blob.data, mime: blob.type, updated: ++clock, access: 'OWNER' };
        return fileObj(newId);
      }
    };
  };
  const fileObj = id => {
    const f = files[id];
    if (!f) throw new Error('No item with the given ID could be found.');
    return {
      getId: () => id,
      getName: () => f.name,
      getSize: () => Buffer.byteLength(f.content),
      getLastUpdated: () => new Date(f.updated),
      getParents: () => iterator(f.folder ? [folderObj(f.folder)] : []),
      getBlob: () => ({ getDataAsString: () => f.content }),
      isTrashed: () => !!f.trashed,
      getAccess: email => { assert.equal(email, user); return f.access || 'OWNER'; },
      setContent(content) {
        if (f.access === 'VIEW') throw new Error('Access denied: DriveApp.');
        f.content = content;
        f.updated = ++clock;
      }
    };
  };
  const context = vm.createContext({
    DriveApp: {
      getRootFolder: () => folderObj('root'),
      getFolderById: folderObj,
      getFileById: fileObj,
      searchFiles(q) {
        queries.push(q);
        const m = q.match(/title contains '((?:[^'\\]|\\.)*)'/);
        const needle = m ? m[1].replace(/\\(.)/g, '$1') : '';
        return iterator(Object.keys(files).filter(k => !files[k].trashed && files[k].name.toLowerCase().includes(needle.toLowerCase())).map(fileObj));
      },
      Permission: { OWNER: 'OWNER', ORGANIZER: 'ORGANIZER', FILE_ORGANIZER: 'FILE_ORGANIZER', EDIT: 'EDIT', VIEW: 'VIEW' }
    },
    Session: { getActiveUser: () => ({ getEmail: () => user }) },
    Utilities: {
      newBlob(data, type, name) {
        const blob = {
          data, type, name,
          setDataFromString(text) { blob.data = text; return blob; },
          getBytes: () => Buffer.from(blob.data)
        };
        return blob;
      }
    }
  });
  vm.runInContext(source, context);
  return { api: context, files, queries };
}

const plain = value => JSON.parse(JSON.stringify(value));

function sample() {
  return {
    folders: { root: { name: 'root' }, f1: { name: '山行 2', parent: 'root' }, f2: { name: '山行 10', parent: 'root' }, sub: { name: 'sub', parent: 'f1' } },
    files: {
      a: { name: 'b.gpx', folder: 'f1', content: '\uFEFF<gpx/>', updated: Date.UTC(2026, 0, 1) },
      b: { name: 'A.GPX', folder: 'f1', content: '<gpx/>', updated: Date.UTC(2026, 0, 3), access: 'VIEW' },
      c: { name: 'memo.txt', folder: 'f1', content: 'x', updated: Date.UTC(2026, 0, 5) },
      d: { name: "it's.gpx", folder: 'sub', content: '<gpx/>', updated: Date.UTC(2026, 0, 2) }
    }
  };
}

test('listFolder: GPX ファイルだけを自然順で返し、パンくずとマイドライブの表示名を付ける', () => {
  const { api } = harness(sample());
  const root = plain(api.listFolder(''));
  assert.deepEqual(root.folder, { id: 'root', name: 'マイドライブ' });
  assert.deepEqual(root.folders.map(f => f.name), ['山行 2', '山行 10']);
  const f1 = plain(api.listFolder('f1'));
  assert.deepEqual(f1.files.map(f => f.name), ['A.GPX', 'b.gpx']);
  assert.deepEqual(f1.parents, [{ id: 'root', name: 'マイドライブ' }]);
  assert.equal(f1.files[1].lastUpdated, '2026-01-01T00:00:00.000Z');
  const sub = plain(api.listFolder('sub'));
  assert.deepEqual(sub.parents.map(p => p.id), ['root', 'f1']);
});

test('search / recent: GPX だけを新しい順に返し、検索語をエスケープする', () => {
  const { api, queries } = harness(sample());
  const recent = plain(api.listRecentGpxFiles());
  assert.deepEqual(recent.map(f => f.name), ['A.GPX', "it's.gpx", 'b.gpx']);
  assert.equal(recent[0].folderName, '山行 2');
  const found = plain(api.searchGpxFiles("it's"));
  assert.deepEqual(found.map(f => f.name), ["it's.gpx"]);
  assert.ok(queries[queries.length - 1].includes("title contains 'it\\'s'"));
  assert.ok(queries.every(q => q.includes('trashed = false')));
});

test('loadGpx: BOM を除いて読み込み、フォルダと編集可否を返す', () => {
  const { api } = harness(sample());
  const a = plain(api.loadGpx('a'));
  assert.equal(a.content, '<gpx/>');
  assert.equal(a.folderId, 'f1');
  assert.equal(a.folderName, '山行 2');
  assert.equal(a.canEdit, true);
  assert.equal(api.loadGpx('b').canEdit, false);
  assert.throws(() => api.loadGpx('none'), /見つからないか、アクセス権がありません/);
});

test('loadGpx: 10MB を超えるファイルはエラー', () => {
  const s = sample();
  s.files.a.content = 'x'.repeat(10 * 1024 * 1024 + 1);
  const { api } = harness(s);
  assert.throws(() => api.loadGpx('a'), /大きすぎます/);
});

test('saveGpx: 更新日時が違えば競合を返し、force で上書きする', () => {
  const { api, files } = harness(sample());
  const loaded = api.loadGpx('a');
  const ok = plain(api.saveGpx('a', '<gpx>1</gpx>', loaded.lastUpdated, false));
  assert.equal(files.a.content, '<gpx>1</gpx>');
  assert.notEqual(ok.lastUpdated, loaded.lastUpdated);
  const conflict = plain(api.saveGpx('a', '<gpx>2</gpx>', loaded.lastUpdated, false));
  assert.deepEqual(conflict, { conflict: true, lastUpdated: ok.lastUpdated });
  assert.equal(files.a.content, '<gpx>1</gpx>');
  api.saveGpx('a', '<gpx>2</gpx>', loaded.lastUpdated, true);
  assert.equal(files.a.content, '<gpx>2</gpx>');
  assert.throws(() => api.saveGpx('b', '<gpx/>', null, true), /アクセス権がありません/);
});

test('saveGpxAs: 拡張子を補い、同名は確認、上書き指定で既存を更新、書き込めなければ noPermission', () => {
  const { api, files } = harness({ ...sample(), denyWrite: ['f2'] });
  const created = plain(api.saveGpxAs('f1', ' new ', '<gpx/>', false));
  assert.equal(created.name, 'new.gpx');
  assert.equal(created.folderId, 'f1');
  assert.equal(files[created.id].mime, 'application/gpx+xml');
  assert.deepEqual(plain(api.saveGpxAs('f1', 'b.gpx', '<gpx>x</gpx>', false)), { exists: true });
  assert.equal(files.a.content, '\uFEFF<gpx/>');
  const over = plain(api.saveGpxAs('f1', 'b.gpx', '<gpx>x</gpx>', true));
  assert.equal(over.id, 'a');
  assert.equal(files.a.content, '<gpx>x</gpx>');
  assert.deepEqual(plain(api.saveGpxAs('f2', 'x.gpx', '<gpx/>', false)), { error: 'noPermission' });
  assert.equal(plain(api.saveGpxAs('', 'x.gpx', '<gpx/>', false)).folderName, 'マイドライブ');
  assert.throws(() => api.saveGpxAs('f1', 'a/b', '<gpx/>', false), /使えない文字/);
  assert.throws(() => api.saveGpxAs('f1', '  ', '<gpx/>', false), /ファイル名を入力/);
});
