# コンテキスト残りを出すための設定（statusline の橋渡し）

session-panel の下の「AI」欄に、いま見ているセッションの **コンテキスト残り** を出すには、
Claude Code の statusline（画面下の1行）に、小さな橋渡しスクリプトを入れます。
入れなくても、セッション一覧は動きます（欄には `Context: needs statusline setup` と出ます）。

## しくみ

```
 Claude Code ──(statusline の JSON)──► statusline-bridge.mjs ──► ~/.claude/session-panel/<セッションID>.json
                                              │                              ▲
                                              │ 同じ JSON をそのまま渡す        │ 読むだけ
                                              ▼                              │
                                     いままでの statusline コマンド      session-panel モッド
                                     （表示はいままでどおり）
```

- Claude Code は、statusline のコマンドに、モデル名やコンテキストの使用量を JSON で渡します（公式の機能。
  <https://code.claude.com/docs/en/statusline>）。橋渡しは、その中の数値だけをファイルに書きます。
- **書くもの**: セッションID、モデルの表示名、コンテキストの数値（使用 %・残り %・窓の大きさ・トークン数）、
  5時間・週の使用 % とリセット時刻。
- **書かないもの**: フォルダ名、会話記録の場所と中身、費用、そのほかの項目。会話記録のファイルは開きません。
- 外部へは何も送りません。ファイルは自分だけが読める権限（0600）で、7日より古いものは自動で消します。
- 橋渡しがファイルを書けなくても、statusline の表示は止まりません。

## 入れる場所

Claude Code が動いているマシンに入れます（Herdr App が Windows で、Claude Code が別のマシンで動いているなら、
その別のマシン）。必要なのは Node.js だけです。

1. このリポジトリの `tools/statusline-bridge.mjs` を、`~/.claude/statusline-bridge.mjs` にコピーします。
2. `~/.claude/settings.json` を開く前に、控えを取ります（例: `settings.json` を `settings.json.bak` という名前でコピー）。
3. `~/.claude/settings.json` の `statusLine` を、下のどれかに書き換えます。

### A. statusline をまだ設定していない場合

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.claude/statusline-bridge.mjs"
  }
}
```

このとき橋渡しは、自分で短い1行（例: `Fable | context 60% left`）を表示します。

### B. すでに statusline を設定している場合（元のコマンドを残す）

いまの `command` の前に、`node ~/.claude/statusline-bridge.mjs -- ` を足すだけです。`--` の後ろが、元のコマンドです。

変更前（例）:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.claude/my-statusline.js",
    "padding": 2
  }
}
```

変更後:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node ~/.claude/statusline-bridge.mjs -- node ~/.claude/my-statusline.js",
    "padding": 2
  }
}
```

- 元がスクリプト1つのとき（例 `~/.claude/statusline.sh`）も同じです: `node ~/.claude/statusline-bridge.mjs -- ~/.claude/statusline.sh`
- `padding` など、ほかの項目はそのままにします。
- 元のコマンドは、同じ JSON を受け取り、その出力と終了コードがそのまま Claude Code に返ります。表示は変わりません。
- 元のコマンドが `|` や `&&`、引用符を含む長い1行のときは、その1行をスクリプトファイルに移してから、上の形で指定するのが安全です
  （`--` の後ろが引数1つだけのときは、シェルのコマンドとして実行しますが、JSON の中での引用符の書き方が難しくなります）。

### Windows で Claude Code を動かしている場合

Claude Code は、statusline のコマンドを Git Bash（無ければ PowerShell）で実行します（公式文書の記述）。
パスは `/` で書きます。Git Bash では `~` が使えます。PowerShell では `~` が効かないことがあるので、
そのときは `%USERPROFILE%` にあたる場所を `/` 区切りの絶対パスで書いてください。
（Windows での動作は、作者の環境では未確認です。）

## 確かめ方

1. 設定を保存したら、Claude Code で1回やり取りをします（statusline は、返事のたびに更新されます）。
2. `~/.claude/session-panel/` に、`<セッションID>.json` ができていれば成功です。
3. Herdr App の session-panel で、そのセッションを表示すると、AI 欄に `Context` の残りが出ます。

手で試すこともできます（架空の値。書き出し先を一時フォルダに変えています）:

```sh
echo '{"session_id":"test-1","model":{"display_name":"Fable"},"context_window":{"context_window_size":200000,"used_percentage":40,"remaining_percentage":60,"total_input_tokens":64000}}' \
  | SESSION_PANEL_DIR=/tmp/session-panel-test node ~/.claude/statusline-bridge.mjs
```

`Fable | context 60% left` と出て、`/tmp/session-panel-test/test-1.json` ができます。

## うまくいかないとき

| 症状 | 見るところ |
|---|---|
| statusline が空になった | 元のコマンドが失敗しています。`--` の後ろを、変更前の `command` と見比べます。`claude --debug` で、statusline のエラーが見られます。 |
| ファイルができない | `node` が入っているか。`~/.claude/statusline-bridge.mjs` があるか。セッションの最初の返事の前は、まだ書かれません。 |
| `Context` が出ない | セッションの序盤は、Claude Code が残り % をまだ渡しません（数値なしで書かれます）。1回やり取りすると出ます。 |

## 数値の意味

- 残り % は、公式の `remaining_percentage` です。自動圧縮が有効なら「自動圧縮が始まるまでの残り」、無効なら「窓全体の残り」です。
- 残りトークンは、その残り % に合わせた概算です。

## 戻し方

1. `~/.claude/settings.json` の `statusLine.command` を、変更前の内容に戻します（控えの `settings.json.bak` から写すか、
   `node ~/.claude/statusline-bridge.mjs -- ` の部分を消します）。A の場合は、`statusLine` の項目ごと消します。
2. 要らなければ、`~/.claude/statusline-bridge.mjs` と、フォルダ `~/.claude/session-panel/` を消します
   （どちらも、この橋渡しが使うだけのものです）。
