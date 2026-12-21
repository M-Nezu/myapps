# gpxedit デプロイ手順書 (clasp)

Google ドライブ上の GPX ファイルを地図の上で編集する GAS Web アプリ。
Web アプリは「アクセスしたユーザー」として実行され、ファイルの読み書きは利用者本人の権限で行います。
地図タイルはテスト用に Google のタイルサーバへ直接リクエストします (API キー不要)。

## ファイル構成

```
gasapps/gpxedit/
├── DEPLOY.md           … この手順書
├── spec.md             … 要件定義書
├── package.json        … テスト用 (npm test)。GAS には push されない
├── .gitignore          … .clasp.json, node_modules などを除外
├── src/                … clasp の rootDir (この中だけが GAS に push される)
│   ├── appsscript.json … マニフェスト (V8 / Webアプリ設定 / OAuth スコープ)
│   ├── コード.gs        … バックエンド (doGet / onOpen / listFolder / searchGpxFiles / listRecentGpxFiles / loadGpx / saveGpx / saveGpxAs)
│   └── index.html      … フロントエンド (Leaflet + Tailwind CSS + Vanilla JS)
└── test/               … Node.js のテスト
```

## 0. 前提

- Node.js 20 以上
- clasp 3.x: `npm install -g @google/clasp`
- Apps Script API を有効化: <https://script.google.com/home/usersettings> で「Google Apps Script API」をオンにする

```bash
clasp login
```

## 1. GAS プロジェクトの作成

以降のコマンドはすべて `gasapps/gpxedit/` で実行します。

```bash
cd gasapps/gpxedit
```

### 方法A: clasp でスプレッドシートごと作成 (推奨)

`clasp create` は作成直後にリモートのファイルを rootDir に pull するため、`src/` を直接指定すると
`src/appsscript.json` が上書きされます。一時ディレクトリに作成してから rootDir を `src` に付け替えます。

```bash
clasp create --type sheets --title gpxedit --rootDir .clasp-init
rm -rf .clasp-init
sed -i 's/"rootDir": ".clasp-init"/"rootDir": "src"/' .clasp.json   # macOS は sed -i ''
```

出力された「Created new document」の URL がアプリを付属させるスプレッドシートです (データの保存には使いません)。

### 方法B: 既存スプレッドシートを使う

1. スプレッドシートを開き「拡張機能 > Apps Script」でスクリプトを作成
2. スクリプトエディタの「プロジェクトの設定」でスクリプト ID をコピー
3. `.clasp.json` を作成

```json
{
  "scriptId": "<スクリプトID>",
  "rootDir": "src"
}
```

## 2. コードの push

```bash
clasp push --force
```

`--force` はリモートのマニフェストを `src/appsscript.json` で上書きするために指定します。
`clasp show-file-status` で push 対象 (`appsscript.json`, `コード.gs`, `index.html`) を確認できます。

## 3. デプロイ

```bash
clasp deploy --description "v1"
```

出力された Deployment ID を控えます。Web アプリの URL は次の形式です。

```
https://script.google.com/macros/s/<DeploymentID>/exec
```

`clasp open-web-app <DeploymentID>` でブラウザを開けます。`clasp deployments` で一覧を確認できます。
スプレッドシートを開き直すと、メニュー「GPX編集 > アプリを開く」からも URL を開けます。

URL に `?fileId=<ドライブのファイルID>` を付けると、起動直後にそのファイルを開きます。

### 初回アクセス時の承認

各利用者は初回アクセス時に、Google ドライブへのアクセスを許可する画面で承認します。
未確認のアプリとして警告が出る場合は「詳細 > (安全ではないページ) に移動」で進みます (自分で作ったアプリの場合)。

### アクセス権限

`src/appsscript.json` の `webapp` で設定しています。

| 項目 | 値 | 意味 |
| --- | --- | --- |
| `executeAs` | `USER_ACCESSING` | アクセスしたユーザーの権限で動作 (自分が読み書きできるファイルだけを扱える) |
| `access` | `ANYONE` | Google アカウントでログインした全員が利用可 |

組織内に限定する場合は `access` を `DOMAIN` に、自分だけで使う場合は `MYSELF` に変更してください。
`USER_ACCESSING` では `ANYONE_ANONYMOUS` (ログイン不要) は選べません。

### OAuth スコープ

| スコープ | 用途 |
| --- | --- |
| `auth/drive` | 任意の GPX ファイルの一覧・読み込み・上書き・新規作成 |
| `auth/script.container.ui` | スプレッドシートのメニュー |
| `auth/userinfo.email` | ファイルの編集権限の判定 (`File.getAccess`) |

## 4. 更新時の再デプロイ

URL を変えずに更新するには、既存の Deployment ID を指定します。

```bash
clasp push --force
clasp deploy --deploymentId <DeploymentID> --description "v2"
```

`--deploymentId` を省略すると新しい URL のデプロイが作成されます。
動作確認だけなら、スクリプトエディタの「デプロイ > デプロイをテスト」で最新コードの `/dev` URL を利用できます。

## テスト

```bash
npm install
npm test
```

- `test/backend.test.cjs` … `コード.gs` の API (DriveApp をモック)
- `test/gpx.test.cjs` … GPX の解析・削除・移動・元に戻す・保存文字列の生成
- `test/selection.test.cjs` … クリック・四角形・Shift/Ctrl による選択

GPX・選択のテストは `src/index.html` の `<script id="gpx-core">` を取り出して実行します
(ブラウザの `DOMParser` の代わりに `@xmldom/xmldom` を使用)。

## ローカルでの UI 確認

`src/index.html` は `google.script.run` が無い環境では開発用のインメモリモックで動作します
(サンプルの GPX ファイル入り。保存内容はリロードで消え、ブラウザのコンソールに出力されます)。

```bash
cd src && python3 -m http.server 8000
# http://localhost:8000/index.html を開く
```

## 操作のまとめ

| 操作 | 内容 |
| --- | --- |
| 左クリック | 点を選択 |
| 右ボタンでドラッグ | 四角形の内側を選択 |
| Shift + 左クリック・右ドラッグ | 選択に追加 |
| Ctrl (Mac は ⌘) + 左クリック・右ドラッグ | 選択を解除 |
| 左・中ボタンでドラッグ | 地図のスクロール |
| マウスホイール | ズーム |
| Delete / Backspace | 選択した点を削除 |
| M → ドラッグ → Enter (確定) / Esc (キャンセル) | 選択した点を移動 |
| Ctrl+Z | 元に戻す |
| Ctrl+O / Ctrl+S / Ctrl+Shift+S | 開く / 上書き保存 / 名前を付けて保存 |

## トラブルシューティング

| 症状 | 対処 |
| --- | --- |
| `User has not enabled the Apps Script API` | 「0. 前提」の Apps Script API を有効化 |
| 「ファイルまたはフォルダが見つからないか、アクセス権がありません」 | ファイルが削除された、または自分に共有されていない |
| 上書き保存がメニューで選べない | 閲覧権限しかないファイル。「名前を付けて保存」で自分のドライブに保存 |
| 検索で見つからない | Drive の名前検索は単語の前方一致。ファイル名の先頭の語で検索するか、フォルダからたどる |
| 「別の場所で更新されています」 | 開いた後に他の人・端末がファイルを更新した。上書きするか、名前を付けて保存 |
