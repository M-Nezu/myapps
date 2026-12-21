/**
 * GPX編集 (gpxedit) - バックエンド
 *
 * Web アプリは「アクセスしたユーザー」として実行され、ドライブの読み書きはすべて利用者本人の権限で行う。
 * GPX の解析・編集・生成はフロントエンドで行い、ここではファイルの一覧・読み込み・書き込みだけを担う。
 */

const GPX_MIME_TYPE = 'application/gpx+xml';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SEARCH_LIMIT = 100;
const RECENT_LIMIT = 20;
const SCAN_LIMIT = 1000;
const MAX_PARENT_DEPTH = 50;

// ---------------------------------------------------------------- HTML / メニュー

function doGet(e) {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('GPX編集')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('GPX編集')
    .addItem('アプリを開く', 'showAppLink')
    .addToUi();
}

function showAppLink() {
  const url = ScriptApp.getService().getUrl();
  const body = url
    ? '<p style="font-family:sans-serif;font-size:14px">' +
      '<a href="' + escapeHtml_(url) + '" target="_blank" rel="noopener">GPX編集を開く</a></p>'
    : '<p style="font-family:sans-serif;font-size:14px">Web アプリがまだデプロイされていません。</p>';
  const html = HtmlService.createHtmlOutput(body).setWidth(320).setHeight(90);
  SpreadsheetApp.getUi().showModalDialog(html, 'GPX編集');
}

// ---------------------------------------------------------------- API

/** 指定フォルダ (省略時はマイドライブのルート) 直下のサブフォルダと GPX ファイルの一覧。 */
function listFolder(folderId) {
  return withDriveErrors_(function () {
    const folder = folderId ? DriveApp.getFolderById(folderId) : DriveApp.getRootFolder();
    const folders = [];
    const subs = folder.getFolders();
    while (subs.hasNext()) {
      const sub = subs.next();
      folders.push({ id: sub.getId(), name: sub.getName() });
    }
    const files = [];
    const it = folder.getFiles();
    while (it.hasNext()) {
      const file = it.next();
      if (isGpxName_(file.getName())) files.push(fileInfo_(file));
    }
    folders.sort(byName_);
    files.sort(byName_);
    return {
      folder: { id: folder.getId(), name: folderDisplayName_(folder) },
      parents: parentChain_(folder),
      folders: folders,
      files: files
    };
  });
}

/** 名前に query を含む GPX ファイルを検索する (最大100件、更新日時の新しい順)。 */
function searchGpxFiles(query) {
  return withDriveErrors_(function () {
    const q = String(query || '').trim();
    if (!q) return listRecentGpxFiles();
    const files = scanFiles_("trashed = false and title contains '" + escapeQuery_(q) + "'", SEARCH_LIMIT);
    return files.map(function (file) {
      const info = fileInfo_(file);
      info.folderName = firstParentName_(file);
      return info;
    });
  });
}

/** 最近更新された GPX ファイル (最大20件)。 */
function listRecentGpxFiles() {
  return withDriveErrors_(function () {
    const files = scanFiles_(
      "trashed = false and (title contains 'gpx' or mimeType = '" + GPX_MIME_TYPE + "')", SCAN_LIMIT);
    return files.slice(0, RECENT_LIMIT).map(function (file) {
      const info = fileInfo_(file);
      info.folderName = firstParentName_(file);
      return info;
    });
  });
}

/** GPX ファイルを UTF-8 の文字列として読み込む。 */
function loadGpx(fileId) {
  return withDriveErrors_(function () {
    const file = DriveApp.getFileById(fileId);
    if (file.getSize() > MAX_FILE_BYTES) {
      throw new Error('ファイルが大きすぎます（10MB まで）。');
    }
    const content = file.getBlob().getDataAsString('UTF-8').replace(/^\uFEFF/, '');
    const parent = firstParent_(file);
    const info = fileInfo_(file);
    info.content = content;
    info.folderId = parent ? parent.getId() : DriveApp.getRootFolder().getId();
    info.folderName = parent ? folderDisplayName_(parent) : 'マイドライブ';
    info.canEdit = canEdit_(file);
    return info;
  });
}

/**
 * 既存ファイルを上書きする。
 * 読み込み後に他で更新されていて force が偽なら保存せず { conflict: true } を返す。
 */
function saveGpx(fileId, content, expectedLastUpdated, force) {
  return withDriveErrors_(function () {
    const file = DriveApp.getFileById(fileId);
    const current = isoString_(file.getLastUpdated());
    if (!force && expectedLastUpdated && current !== expectedLastUpdated) {
      return { conflict: true, lastUpdated: current };
    }
    checkContentSize_(content);
    file.setContent(content);
    return fileInfo_(DriveApp.getFileById(fileId));
  });
}

/**
 * 指定フォルダ (空ならマイドライブのルート) に別名で保存する。
 * 同名ファイルがあり overwriteExisting が偽なら { exists: true }、
 * フォルダに書き込めなければ { error: 'noPermission' } を返す。
 */
function saveGpxAs(folderId, name, content, overwriteExisting) {
  return withDriveErrors_(function () {
    const fileName = normalizeFileName_(name);
    checkContentSize_(content);
    const folder = folderId ? DriveApp.getFolderById(folderId) : DriveApp.getRootFolder();
    let existing = null;
    const same = folder.getFilesByName(fileName);
    while (same.hasNext()) {
      const candidate = same.next();
      if (!candidate.isTrashed()) { existing = candidate; break; }
    }
    if (existing && !overwriteExisting) return { exists: true };
    let saved;
    try {
      if (existing) {
        existing.setContent(content);
        saved = DriveApp.getFileById(existing.getId());
      } else {
        const blob = Utilities.newBlob('', GPX_MIME_TYPE, fileName).setDataFromString(content, 'UTF-8');
        saved = folder.createFile(blob);
      }
    } catch (err) {
      if (isPermissionError_(err)) return { error: 'noPermission' };
      throw err;
    }
    const info = fileInfo_(saved);
    info.folderId = folder.getId();
    info.folderName = folderDisplayName_(folder);
    info.canEdit = true;
    return info;
  });
}

// ---------------------------------------------------------------- 内部

function fileInfo_(file) {
  return {
    id: file.getId(),
    name: file.getName(),
    size: file.getSize(),
    lastUpdated: isoString_(file.getLastUpdated())
  };
}

function isoString_(date) {
  return date ? new Date(date).toISOString() : '';
}

function isGpxName_(name) {
  return /\.gpx$/i.test(String(name || ''));
}

function byName_(a, b) {
  return String(a.name).localeCompare(String(b.name), 'ja', { numeric: true, sensitivity: 'base' });
}

/** DriveApp.searchFiles の結果から GPX ファイルを集め、更新日時の新しい順に返す。 */
function scanFiles_(query, limit) {
  const found = [];
  const it = DriveApp.searchFiles(query);
  let scanned = 0;
  while (it.hasNext() && scanned < SCAN_LIMIT && found.length < limit) {
    const file = it.next();
    scanned++;
    if (isGpxName_(file.getName())) found.push(file);
  }
  found.sort(function (a, b) { return b.getLastUpdated().getTime() - a.getLastUpdated().getTime(); });
  return found;
}

function escapeQuery_(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function firstParent_(item) {
  try {
    const parents = item.getParents();
    return parents.hasNext() ? parents.next() : null;
  } catch (err) {
    return null;
  }
}

function firstParentName_(file) {
  const parent = firstParent_(file);
  return parent ? folderDisplayName_(parent) : '';
}

function folderDisplayName_(folder) {
  try {
    if (folder.getId() === DriveApp.getRootFolder().getId()) return 'マイドライブ';
  } catch (err) { /* 共有ドライブ等ではルートと比較できないことがある */ }
  return folder.getName();
}

/** ルートから指定フォルダの親までのパンくず (指定フォルダ自身は含まない)。 */
function parentChain_(folder) {
  const chain = [];
  let current = firstParent_(folder);
  while (current && chain.length < MAX_PARENT_DEPTH) {
    chain.unshift({ id: current.getId(), name: folderDisplayName_(current) });
    current = firstParent_(current);
  }
  return chain;
}

function canEdit_(file) {
  try {
    const email = Session.getActiveUser().getEmail();
    if (!email) return true;
    const access = file.getAccess(email);
    const P = DriveApp.Permission;
    return [P.OWNER, P.ORGANIZER, P.FILE_ORGANIZER, P.EDIT].indexOf(access) >= 0;
  } catch (err) {
    // 判定できない場合は保存時のエラーに任せる
    return true;
  }
}

function normalizeFileName_(name) {
  let fileName = String(name || '').trim();
  if (!fileName) throw new Error('ファイル名を入力してください。');
  if (/[\/\u0000-\u001f]/.test(fileName)) throw new Error('ファイル名に使えない文字が含まれています。');
  if (!/\.gpx$/i.test(fileName)) fileName += '.gpx';
  return fileName;
}

function checkContentSize_(content) {
  if (typeof content !== 'string') throw new Error('保存する内容がありません。');
  if (Utilities.newBlob(content).getBytes().length > MAX_FILE_BYTES) {
    throw new Error('ファイルが大きすぎます（10MB まで）。');
  }
}

function isPermissionError_(err) {
  return /access denied|permission|権限|アクセスが拒否/i.test(String(err && err.message || err));
}

/** DriveApp の英語の例外を、利用者に表示できる日本語のメッセージに置き換える。 */
function withDriveErrors_(fn) {
  try {
    return fn();
  } catch (err) {
    const message = String(err && err.message || err);
    if (/No item with the given ID|not found|見つかりません/i.test(message)) {
      throw new Error('ファイルまたはフォルダが見つからないか、アクセス権がありません。');
    }
    if (isPermissionError_(err)) {
      throw new Error('アクセス権がありません。');
    }
    throw err;
  }
}

function escapeHtml_(text) {
  return String(text).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
