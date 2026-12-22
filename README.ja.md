# session-panel

[English](README.md) | 日本語

> **このモッドの機能は [folders-status](https://github.com/kei-55/folders-status) に移りました。** Claude Code のセッションの一覧と AI の残りは、このサイドバー用モッドのオプションになっています。サイドバーの見出し（「Spaces」）を右クリックして、**Claude Code sessions** と **AI usage** をオンにしてください。表示される場所は左のサイドバーで、右パネルはありません。このリポジトリはアーカイブしました。読むことはできますが、今後の更新はありません。

[Herdr](https://herdr.dev) アプリの右パネル用モッドです。動いている Claude Code のセッションを、Files・Changes の隣に、1行ずつ小さく並べます。

- **Herdr に表示中のセッション**（ふつうの文字）: 行をクリックすると、その Space・タブ・端末に切り替わります。いま見ている端末の行には印が付きます。
- **Herdr に表示されていないセッション**（薄い文字。バックグラウンドのセッションなど）: 行をクリックして **Open** を押すと、新しい Space でそのセッションを開きます（`claude attach`）。
- **表示は2つ**（見出しの右で切り替え）: **Folders** は、[folders-status](https://herdr.dev/gallery/) モッドと同じフォルダの木で並べ、行ごとに状態の印を付けます。**Status** は、Needs input / Working / Completed に分け、動いている時間と、いま見ている行の1行の要約を出します。folders-status を使っていなければ、Folders は1列の一覧になります。
- **下の AI の欄**: Claude のプランの残り（5時間・週・モデル別の週）と、いま見ているセッションのコンテキストの残りを出します。
- 幅は約 250px の細い一覧です。

![session-panel](preview.png)

（画像の名前と数字は、すべて架空です。）

## 入っているもの

| 場所 | 中身 |
| --- | --- |
| `mods/session-panel` | 一覧の本体。 |
| `mods/session-panel-tabs` | Herdr のタブの帯（`sheet-tabs`）に **Sessions** ボタンを足したもの。 |
| `mods/session-panel-tabs-classic` | Herdr の旧いタブの帯（`tabs`）に、同じボタンを足したもの。 |
| `layouts/session-panel.json` | Herdr の main レイアウトに、Sessions のパネルを足したもの。 |
| `layouts/session-panel-folders.json` | folders-status のレイアウトに、Sessions のパネルを足したもの（folders-status モッドが必要）。 |
| `tools/statusline-bridge.mjs` | 任意。セッションのコンテキスト残りを出すための橋渡し（下を参照）。 |

Herdr のパネルのボタンは、タブの帯のモッドに書かれています。3つ目のボタンを足すために、その複製を同梱しています（Herdr 0.1.21 のもの。`NOTICE` を参照）。

## 入れ方

1. `mods/` の中のフォルダを、`~/.config/herdr-app/mods/`（Windows は `%USERPROFILE%\.config\herdr-app\mods`）へコピーします。
2. `layouts/` の中のファイルを、`~/.config/herdr-app/layouts/` へコピーします。
3. レイアウトを切り替えます（Ctrl+Shift+L）。folders-status を使っていれば `session-panel-folders`、使っていなければ `session-panel` を選びます。
4. タブの帯の右にある **Sessions** を押します。

戻すときは、元のレイアウトを選ぶだけです。既存のファイルは上書きしません。くわしい手順は `docs/INSTALL.ja.md` にあります。

## コンテキストの残り（任意）

Claude Code は、ステータスラインのコマンドに、コンテキストの数値を JSON で渡します。`tools/statusline-bridge.mjs` は、その数値を `~/.claude/session-panel/<セッションID>.json` に写してから、いままでのステータスラインのコマンドを実行します。表示は、いままでどおりです。スクリプトを設定の隣に置き、`~/.claude/settings.json` のコマンドを包みます。

```json
"statusLine": { "type": "command", "command": "node ~/.claude/statusline-bridge.mjs -- <いまのコマンド>" }
```

入れない場合、Context の行には「needs statusline setup」と出ます。ほかは動きます。手順は `docs/STATUSLINE.ja.md` にあります。`CLAUDE_CONFIG_DIR` を変えている環境には対応していません。

## 必要なもの

- Herdr 0.1.21 以降（それより前は未確認）。
- `claude agents --json` と `claude attach` が使える Claude Code。Space が動いているマシンに入っていること。

## 読むもの、読まないもの

- `claude agents --json` を、約5秒ごとに実行します。パネルが見えている間だけ、Space のあるマシンごとに行います。
- Herdr に表示中の端末について、`~/.claude/sessions/<pid>.json` の `parkedJobId` の1項目だけを読みます（どの端末がどのセッションを開いているかの判定用）。文書にない形式なので、変わることがあります。
- 上の項目で決まらないときのために、Herdr から端末の題名を読み、セッションの名前と照らし合わせます。名前のないセッションは、この方法では対応づけられません。
- Status の要約のために、`~/.claude/jobs/<id>/state.json` の `detail` を読みます。いま見ている行と、選んだ行の分だけです。文書にない形式です。
- プランの残りのために、`~/.claude.json` の `cachedUsageUtilization`（Claude Code 自身の控え）を読みます。取り出すのは、5時間・週・モデル別の週の数値とリセット時刻だけです。隣にあるアカウントの ID は使わず、保持もしません。文書にない形式で、変わった場合、その行は「unavailable」になります。値は、Claude Code が最後に取得した時点のものです。15分より古いときは、行が薄くなり、いつの値かを表示します。Claude Code で `/usage` を開くと新しくなります。
- コンテキストの行のために、上の橋渡しが書いたファイルを読みます。
- 認証情報と会話の中身は読みません。外部への通信はしません。テレメトリはありません。ファイルも書きません（任意の橋渡しスクリプトは、自分用の小さなファイルを書きます）。一覧は、選んだ表示と、動いているセッションごとに「最後に表示されていたフォルダ」を覚えます（抜けたセッションを、元のフォルダにとどめるためです）。Open を押すときは、folders-status 自身の予約（`folders-status.pending`）を使って、新しい Space を同じフォルダに入れてもらいます。タブの帯は、パネルの幅と、Space ごとのパネルを、Herdr 自身の保存領域に覚えます。

## 制限

- Herdr の外の端末で動いているセッションは、一覧には出ますが、ここからは開けません。
- 名前での対応づけは、外れることがあります。その場合、表示中のセッションが「No folder」に未表示として出ます。
- Herdr が知っているほかのエージェント（Codex など）は、AI の欄に行がありません。残りを取る手段がないためです。
- 複数のマシンのセッションは、マシンの見出しなしで、まとめて並びます。
- アプリは Windows、Claude Code は Linux のマシン、という組み合わせで確認しています。ほかの組み合わせは未確認です。

## テスト

```
npm test
```

依存はありません。Node 標準のテスト機能を使います。

## ライセンス

新しく書いたコードは MIT です（`LICENSE`）。タブの帯とレイアウトは、[Herdr](https://github.com/herdrdev/herdr-app) のファイルを複製して変更したもので、Apache-2.0 です（`LICENSE-APACHE`）。くわしくは `NOTICE` にあります。
