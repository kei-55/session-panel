# session-panel の入れ方（Windows）

作業はすべて、**Herdr アプリのウィンドウを表示している Windows PC** で行います（接続先の別のマシンではありません）。
既存のファイルは上書きしません。新しい名前のフォルダとファイルを足すだけです。

## 0. 用意するもの

```
session-panel\
├─ mods\
│   ├─ session-panel\                 ← (A) 右パネルの中身
│   ├─ session-panel-tabs\            ← (B) [Sessions] ボタン付きのタブの帯（新しい見た目用）
│   └─ session-panel-tabs-classic\    ← (C) 同じもの（旧い見た目・folders-status 用）
└─ layouts\
    ├─ session-panel.json             ← (D) 標準の見た目 + Sessions
    └─ session-panel-folders.json     ← (E) 左が folders-status + Sessions
```

(E) を使うには、folders-status モッドが入っている必要があります。

## 1. コピーする

1. エクスプローラーのアドレスバーに `%USERPROFILE%\.config\herdr-app` と入力して Enter。
2. その中の `mods` フォルダへ、(A)(B)(C) の3つのフォルダを、フォルダごとコピーします。
3. その中の `layouts` フォルダへ、(D)(E) の2つのファイルをコピーします。

同じ名前のものが既にある場合（入れ直すとき）は、上書きしてかまいません。`main` で始まるレイアウトや `keys.json` には触りません。

## 2. レイアウトを切り替える

1. Herdr アプリで `Ctrl+Shift+L` を押し、レイアウトの一覧を出します。
2. folders-status を使っている場合は `session-panel-folders`、使っていない場合は `session-panel` を選びます。
3. 一覧に出ないときは、アプリを再起動してからもう一度試します。

## 3. 使う

- 上の帯の右にある **[Sessions]** ボタンを押すと、右パネルにセッションの一覧が出ます。もう一度押すと閉じます。
- ふつうの文字の行: Herdr に表示中のセッション。クリックすると、その Space・タブ・端末に切り替わります。
- 薄い文字の行: Herdr に表示されていないセッション。クリックすると行の右に **Open** が出ます。押すと、新しい Space でそのセッションを開きます。
- folders-status でフォルダ分けしていれば、同じフォルダの木で分かれます。
- セッションを抜けても、行は元のフォルダにとどまります（薄い文字になります）。その行を Open で開くと、新しい Space は、左の folders-status でも同じフォルダに入ります。
- 見出しの右の **Folders / Status** で、フォルダ別と状態別を切り替えます。
- いちばん下の **AI** に、Claude の残り枠（5時間・週）と、いま見ているセッションのコンテキストの残りが出ます。コンテキストの残りを出すには、`docs/STATUSLINE.ja.md` の設定が要ります（しなくても、ほかは動きます）。

## 4. 元に戻す

- `Ctrl+Shift+L` で、元のレイアウト（`folders-status` や `main`）を選ぶだけです。
- 画面が崩れて操作できないときは、`Ctrl+Alt+Shift+Esc` で `main` に戻ります。
- 完全に外すときは、手順 1 でコピーした3つのフォルダと2つのファイルを削除します（先に、別のレイアウトへ切り替えておきます）。

## このモッドが読むもの

- `claude agents --json` の結果（動いているセッションの一覧）。約5秒ごと、パネルが見えている間だけ。
- `~/.claude/sessions/<pid>.json` の `parkedJobId` の項目だけ（どの端末がどのセッションを開いているかの判定用）。
- `~/.claude/jobs/<id>/state.json` の `detail`（選んだ行の要約）と、`~/.claude.json` の使用量の控え（5時間・週の数値とリセット時刻だけ）。
- 認証情報と会話の中身は読みません。外部への通信はしません。ファイルへの保存もしません（タブの帯が、パネルの幅と、Space ごとに開いていたパネルを、アプリ内の保存領域に覚えるだけです）。
