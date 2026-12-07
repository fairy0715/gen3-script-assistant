# gen3-script-assistant

ポケモン第三世代 (RSEm/FRLG) 用のスクリプトを快適に作成するための VS Code 拡張機能です  
命令補完、ホバー説明、シンタックスハイライトなど、スクリプト制作を効率化する機能をまとめて提供します  
[gen3-script-compiler](https://github.com/fairy0715/gen3-script-compiler) との併用を想定しています

## 機能

### 🔹 CSV ベースの命令管理

- 命令名・説明・ホバー内容をすべてCSVから読み込む  
- ユーザー側で自由に命令を追加・編集可能

### 🔹 補完機能

- 命令の簡単な説明を補完候補に表示
- `text` と入力しても `#Text` を補完
- `#Text` の中では `[Player]`・`\n` などの文字と `#EndText` だけ、`#Braille` の中では `[数符]` などの点字と `#EndBraille` だけ、`#Thumb` の中では `#EndThumb` だけを出します。ブロックの外では命令だけを出します  
  (文字・点字は、gen3-script-compiler の文字表 `character_j.csv`・点字表 `braille_j.csv` のうち、説明 (`detail`) のある行です。説明書にない点字には「（非推奨）」が付きます)

### 🔹 ホバー表示

- 命令の詳細な説明を表示
- `#Text` / `#Braille` の中では、`[Player]`・`\n`・`[数符]` などの説明とバイト列を表示

### 🔹 ハイライト

- 命令、引数、コメントをそれぞれハイライト
- `#Thumb` ブロックの中は Thumb アセンブリとして、命令・疑似命令 (`.word` など)・レジスタ・数値・ラベルの定義・コメント (`@` と `//`)・文字列に色を付けます

### 🔹 診断

- commands.csv にない命令 (打ち間違いなど)
- ブロックの書き間違い: 閉じていない `#Text` / `#Braille` / `#Thumb`、対応する開始のない `#EndText` など、引数のある `#Text` / `#Braille`
- `#Static`・`#RamScript`・`#Dynamic` がないスクリプト、2回以上書いたもの、命令 (`Wait` など `#` で始まらないもの) より後に書いたもの  
  (別の場所に書くときは、2回目の `#Static` ではなく `#Org <アドレス>` で書き込み位置を移します)
- 命令の引数 (commands.csv の `args` 列の型で調べます): 引数の数、ラベルを書けない引数のラベル、数値の書き方の誤り・大きすぎる値、`#RamScript` でのラベルの絶対アドレス (`Goto @label` など)、`SetVirtualAddress` より前の Virtual 系の命令のラベル、`args` 列を読めない命令  
  引数の式 (`(0x02000061 + @resume - @main)` など。書き方はコンパイラの README の「引数の式」) は、書き方の誤り・閉じていない `(`・ラベルの使い方の誤り・ラベルを含まない式の値の範囲を調べます
- 未定義のラベル・使われていないラベル・ラベルの二重定義・使えないラベル名 (英数字と `_` 以外、数字始まり)
- 区分は、コンパイラがエラーで止まるものはエラー、コンパイルは通るが意図と違う結果になりやすいものは警告、使われていないラベルは情報です
- `#Text` / `#Braille` ブロック内の行の途中の `//`、16進の書き方の誤り (`{ABC}`・`\xZZ`・`#Raw GG` など)
- `#Thumb` ブロック内の、GBA の CPU (ARMv4T) にない命令 (`cbz`・`rev`・`.w` の付いた命令など)  
  `.syntax unified` の有無で判定を変えます (unified で `s` のない `and r0, r1`・`mov r0, #1`、旧来の文法で `s` の付いた `adds r0, r1` なども対象)  
  アセンブラ (binutils) の版によらず誤りになるものだけを出します。版によって結果が変わるもの (`nop.n`・`udf` など) や即値の範囲は、コンパイル時に確かめます
- 説明 (`detail`) に「（非推奨）」とある命令 (commands.csv)・文字 (`#Text` の中、文字表)・点字 (`#Braille` の中、点字表) の警告  
  設定 `gen3script.warnDeprecated` で切り替えられます (既定はオン)
- 規則は gen3-script-compiler と同じです (ラベルは大文字と小文字を区別します)

## 開発

`npm run test:unit` で、行の解析とラベルの診断 (`src/core.ts`) の単体テストを実行します  
`npm test` で、テスト用の VS Code を起動して補完・ホバー・色分け・診断・CSV の読み込みを確かめます (初回は VS Code をダウンロードします)

## 要件

[gen3-script-compiler](https://github.com/fairy0715/gen3-script-compiler) が必要です (`data` フォルダの命令・文字表・点字表の CSV を読みます)  

## 使い方

### インストール

[Release](https://github.com/fairy0715/gen3-script-assistant/releases) から .vsix ファイルをダウンロードする  
その後、VS Code のコマンドパレット (Ctrl+Shift+P) で `Extensions: Install from VSIX…` を選択してインストールする

### 設定

使用前に拡張機能の設定 `gen3script.compilerPath` で、gen3-script-compiler のフォルダを指定してください  
未設定のまま .g3s を開くと、設定を開くボタン付きの案内が出ます

例: `C:\Users\user\gen3-script-compiler`

- フォルダの中の `data` から、命令 (`commands.csv`)・文字表 (`character_j.csv`)・点字表 (`braille_j.csv`) を読みます
- `compiler.py` のファイルを指定したときは、そのファイルのあるフォルダを使います
- 相対パスは、開いているワークスペースのフォルダが基準になります (ワークスペースの設定にも書けます)
- CSV を保存すると自動で読み込み直します。手動で読み込み直すときは、コマンドパレットから `gen3script.reloadCSV` を実行してください
- CSV はテキストエディタ (VS Code など) で編集し、1行に1件 (命令・文字) を書きます。値の中で改行しないでください (改行は `\n` と書きます)
- CSV の `hover` (ホバーの説明) は Markdown で書きます。改行は `\n`、段落を空けるときは `\n\n` と書きます。`\` そのものは Markdown と同じく `\\` と書きます (`\\n` は `\n` という文字になります)
- commands.csv の誤りは、CSV のその行の診断として「問題」パネルに出します (出力パネル「Gen3 Script」にも記録します)
  - 引用符 `"` が閉じないまま行が終わる (値の中で改行した、値の中の `"` を `""` と書いていない) ときは、その行のエラーで、通知もします。コンパイラも止まるので、命令 (文字表・点字表なら文字) を読みません
  - 見出しの行 (コメントを除いた最初の行) が決まった形でない (`name`・`opcode`・`args` の列がない) ときはエラーで、通知もします。コンパイラと同じく命令を読まないので、スクリプトのすべての命令が「ない命令」になります。`name,opcode,args,detail,hover` に戻してください。文字表・点字表も同じです (`name`・`opcode` の列が必要)
  - 同じ名前の命令が2つある行はエラーで、通知もします。その命令を使った行もエラーになります (コンパイラが止まるため)。補完とホバーは先の行を使います
  - 同じ opcode で `args` が違う行と、書き誤りと思われる行 (名前の空白、`"` の囲み忘れで多くなった列、読めない `args` 列) は警告です。読めない `args` 列の命令を使った行はエラーになります

### スクリプトの書き方

文法は gen3-script-compiler の [sample.g3s](https://github.com/fairy0715/gen3-script-compiler/blob/main/sample.g3s) を確認してください

## 実装予定

- 特になし

## ライセンス

このプロジェクトは MIT ライセンスのもとで公開されています
