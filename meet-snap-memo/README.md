# Meet Snap Memo

Google Meet の画面上に**移動・リサイズ可能なキャプチャ枠**と**メモパネル**を表示し、ワンボタンで枠内のスクリーンショットを撮影して、**メモと同じフォルダに撮影日時付きで画像保存**する Chrome 拡張機能（Manifest V3）です。

## 主な機能

- **Google Meet 上にキャプチャ枠を常時表示**
  - ドラッグで移動、8方向のハンドルで自由にサイズ変更が可能。
  - 枠の内側はクリック透過（`pointer-events: none`）のため、Meet の操作を邪魔しません。
  - 撮影時のみ枠とパネルを一時的に非表示にするため、撮った画像に枠線やパネルが映り込みません。
- **ワンボタンで時間付きスクショ＆メモ保存**
  - 「📸 ワンボタン スクショ＆保存」（または `Alt+Shift+S`）で撮影。
  - ファイル名に撮影日時（例: `2026-12-09_16-30-45_meet.png`）を自動付与。
  - オプションで画像の右下に撮影日時バッジ（`2026-12-09 16:30:45`）を焼き込み可能。
- **メモと同じ場所に画像保存**
  - **指定フォルダ直接保存（推奨）**: 「📁 メモ保存フォルダを指定」から普段メモを置いているフォルダを指定すると、メモファイル（例: `MeetMemo_2026-12-09.md`）と画像ファイルを**同じフォルダに直接保存**します。
  - **自動フォールバック**: フォルダ未指定でも `Downloads/MeetSnapMemo/YYYY-MM-DD/` 配下にメモと画像を同じフォルダへ保存します。
  - 撮影時にメモ末尾へタイムスタンプと画像リンク（`- [16:30:45] 📸 ![16:30:45](2026-12-09_16-30-45_meet.png)`）を自動追記できます。

## Chrome へのインストール手順（開発者モード）

### 方法1: Releases から ZIP をダウンロード（おすすめ・Git不要）
1. **[Releases ページ](https://github.com/Actoratect/com.actoratect.toolbox/releases/latest)** から **`meet-snap-memo.zip`** をダウンロードし、消さないフォルダへ解凍（すべて展開）します。
2. Chrome で `chrome://extensions/` を開きます。
3. 右上の **「デベロッパー モード」** をオンにします。
4. **「パッケージ化されていない拡張機能を読み込む」** をクリックし、解凍した中の **`meet-snap-memo`** フォルダを選択します。
5. `https://meet.google.com/` を開くと、画面上にキャプチャ枠とメモパネルが表示されます。

### 方法2: リポジトリをクローンして読み込む
1. `git clone https://github.com/Actoratect/com.actoratect.toolbox.git` で取得します。
2. `chrome://extensions/` で「デベロッパー モード」をオンにし、「パッケージ化されていない拡張機能を読み込む」からこの `meet-snap-memo` フォルダを選択します。

## ファイル構成

- `manifest.json` — 拡張機能マニフェスト（Manifest V3）
- `background.js` — `captureVisibleTab` / `downloads` / ショートカット処理
- `content.js` — Meet 画面上の Shadow DOM オーバーレイ、クロップ、File System Access API 保存処理
- `popup.html` / `popup.js` — 拡張アイコンのポップアップUI
- `icons/` — 拡張機能アイコン
