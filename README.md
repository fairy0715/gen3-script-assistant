# gen3-script-assistant

ポケモン第三世代 (RSEm/FRLG) 用のスクリプトを書くための VS Code 拡張機能です  
命令の補完、ホバーでの説明、シンタックスハイライトなどの機能があります  
[gen3-script-compiler](https://github.com/fairy0715/gen3-script-compiler) との併用を想定しています

## 特徴・機能

- 補完: 命令を説明付きで出します。`#Text` の中では `[Player]`・`\n` などの文字、`#Braille` の中では点字を出します。XSE の命令名でも探せます (設定 `gen3script.aliases`)
- ホバー: 命令の説明、文字・点字のバイト列、ラベルの定義の中身を表示します
- フィールドエフェクト: `PlayAnimation` の番号を名前で補完し、ホバーで説明と `SetAnimation` の引数を表示します。一覧をタブに開けます
- 引数の値: `Trainer` の戦闘タイプなど、値の決まった引数を説明付きで補完し、ホバーとシグネチャヘルプで、その値のときの書き方と説明を表示します
- シグネチャヘルプ: 命令の後ろで空白を打つと、書き方と今書いている引数の型を表示します
- ラベル: 定義へ移動 (F12)、参照の検索 (Shift+F12)、名前の一括変更 (F2)、アウトライン (Ctrl+Shift+O)
- 診断: commands.csv にない命令、引数の誤り、閉じていないブロック、未定義のラベル、GBA で使えない Thumb 命令などを「問題」パネルに出します
- 整形: `Shift+Alt+F` で .g3s を整えます。整形の前後で、コンパイルの結果は変わりません
- 折りたたみ・ハイライト: `#Text`・`#Braille`・`#Thumb` のブロックと `#Org` ごとの区間を畳めます。`#Thumb` の中は Thumb アセンブリとして色を付けます

<details>
<summary>機能の詳細</summary>

### 補完

- 命令名・説明・ホバーの内容はすべて CSV から読み込みます。自由に命令を追加・編集できます
- `text` と入力しても `#Text` を補完します
- `#Text` の中では文字と `#EndText` だけ、`#Braille` の中では点字と `#EndBraille` だけ、`#Thumb` の中では `#EndThumb` だけを出します。ブロックの外では命令だけを出します  
  (文字・点字は、gen3-script-compiler の文字表・点字表のうち、説明 (`detail`) のある行です。説明書にない点字には「（非推奨）」が付きます)
- 設定 `gen3script.aliases` に `xse` と書くと、XSE の命令名 (`compare`・`pause` など) も候補に出し、選ぶと commands.csv の命令名 (`CmpVar`・`Wait`) が入ります。`aliases_<名前>.csv` を作れば、`<名前>` で自分の別名も使えます。コマンド「Gen3 Script: Select Alias Tables」で、`data` フォルダにある表を一覧から選べます
- 補完を使わずに書いた別名は、コンパイラが読めないのでエラーになります。クイックフィックス (`Ctrl+.`) で commands.csv の命令名に書き換えられます
- 中身と合わない命令名 (`SetFont` など) には、中身に合った名前 (`TextColor` など。gen3-script-compiler の `data/aliases_fix.csv`) があり、今の名前と同じように使えます。補完に出すかは設定 `gen3script.fixNames` で選びます
  - `off`: 出さない
  - `insertCurrent` (既定): 出し、選ぶと今の名前 (`SetFont`) を入れる
  - `insertFix`: 出し、選ぶと中身に合った名前 (`TextColor`) を入れる
- `PlayAnimation` の番号と、`Trainer` の戦闘タイプのように値の一覧のある引数の所では、その値だけを出します。名前や説明でも探せ、選ぶと値 (`0x19` など) が入ります。命令の後ろで空白を打つと出ます  
  (gen3-script-compiler の `data/field_effects.csv`・`data/arg_values.csv` から読みます。命令は命令番号で見分けるので、別名でも出ます)

### ホバー表示

- 命令の詳細な説明を表示
- `#Text` / `#Braille` の中では、`[Player]`・`\n`・`[数符]` などの説明とバイト列を表示
- 命令の引数のラベル (式の中のラベルも) に、定義した行の番号と、その後の中身を書いたまま表示  
  (`#Text` / `#Braille` / `#Thumb` ならブロックの最後まで、中身は10行まで。スクリプトなら次の `#Org` かブロックの前までの命令を5行まで)
- `PlayAnimation` の番号に、フィールドエフェクトの名前・説明と、`SetAnimation` で設定する引数を表示。`SetAnimation` の引数の番号には、その下で最初に出てくる `PlayAnimation` での、その引数の意味を表示
- 値の一覧のある引数 (`Trainer` の戦闘タイプなど) の値に、その値のときの書き方と説明を表示
- ゲームによって中身が違う番号や値は、すべての行を表示

### フィールドエフェクトの一覧

- コマンド「Gen3 Script: Open Field Effect List」で、フィールドエフェクトの番号・名前・説明・`SetAnimation` の引数の表を、Markdown のプレビューのタブに開きます

### ラベルの移動・検索・名前の変更

- 定義へ移動 (F12・Ctrl+クリック): `@msg` から `#Org @msg` へ
- 参照の検索 (Shift+F12): `@msg` を使っている所の一覧
- 名前の一括変更 (F2): 定義と参照をまとめて書き換える。使えない名前や、ほかのラベルと同じ名前にはできません
- アウトライン・パンくずリスト・`Ctrl+Shift+O`: ファイルの中のラベルの一覧。ラベルの先 (`#Text`・`#Thumb`・スクリプトなど) をアイコンと説明で見分けます
- どれも同じファイルの中だけが対象で、大文字と小文字は区別しません

### シグネチャヘルプ

- 命令の後ろで空白を打つと、書き方 (commands.csv の hover の1行目) と今書いている引数の型を表示します (`Ctrl+Shift+Space` でも出せます)
- 値の一覧のある引数 (`Trainer` の戦闘タイプなど) を書いた後は、その値のときの書き方 (`Trainer 05 [TT TT] …`) で、今書いている引数を表示します

### 整形

- 「ドキュメントのフォーマット」(`Shift+Alt+F`)・「選択範囲のフォーマット」で .g3s を整えます。保存時に整形するには、VS Code の設定 `editor.formatOnSave` をオンにします
- 整形の前後で、コンパイルの結果は変わりません
- 字下げは `#Thumb` の中だけで、エディターの字下げの設定に合わせます。ほかの行の先頭の空白と、行末の空白は消します
- 命令名と `#` の命令は commands.csv の書き方に、ラベルの参照は定義 (`#Org @name`) の書き方にそろえます
- 引数の間は空白1つにし、`( )` の式と `#Assert` の条件の中は、演算子の前後に空白を1つ入れます (`(@f+4)` → `(@f + 4)`)
- 16進の数字は大文字にします。`#Raw` は1バイトずつ空白で区切ります
- 行末のコメントは空行で区切った段落ごとに位置を揃えます
- 空行は足しも消しもしません。`#Text`・`#Braille` の中は変えません

### 診断

- commands.csv にない命令、ブロックの書き間違い (閉じていない `#Text` / `#Braille` / `#Thumb` など)
- `#Static`・`#RamScript`・`#Dynamic` がないスクリプト、2回以上書いたもの、命令より後に書いたもの  
  (別の場所に書くときは、2回目の `#Static` ではなく `#Org <アドレス>` で書き込み位置を移します)
- 命令の引数 (commands.csv の `args` 列の型で調べます): 引数の数、ラベルを書けない引数のラベル、数値の書き方の誤り・大きすぎる値、`#RamScript` でのラベルの絶対アドレス (`Goto @label` など) など。引数の式 (書き方はコンパイラの [README の「引数の式」](https://github.com/fairy0715/gen3-script-compiler/blob/main/README.md#引数の式)) と `#Assert` の条件の誤りも調べます
- `CallAsm` などの関数のアドレスの引数に書いたラベルの先が `#Thumb` でないとき、+1 されずにそのままのアドレスになることを情報で知らせます
- 未定義のラベル・使われていないラベル・ラベルの二重定義・使えないラベル名 (英数字と `_` 以外、数字始まり)
- `#Text` / `#Braille` ブロック内の行の途中の `//`、16進の書き方の誤り (`{ABC}`・`\xZZ`・`#Raw GG` など)
- `#Thumb` ブロック内の、GBA の CPU (ARMv4T) にない命令 (`cbz`・`rev`・`.w` の付いた命令など)。アセンブラ (binutils) のバージョンによらず誤りになるものだけを出し、ほかはコンパイル時に確かめます
- 説明 (`detail`) に「（非推奨）」とある命令・文字・点字の警告 (設定 `gen3script.warnDeprecated` で切り替えられます)
- 区分は、コンパイラがエラーで止まるものはエラー、コンパイルは通るが意図と違う結果になりやすいものは警告、使われていないラベルと、`#Thumb` の先でない `CallAsm` などのラベルは情報です
- 規則は gen3-script-compiler と同じです

### CSV の誤り

commands.csv・文字表・点字表・別名の表・フィールドエフェクトの表・引数の値の表の誤りは、CSV のその行の診断として「問題」パネルに出します (出力パネル「Gen3 Script」にも記録します)

- 引用符 `"` が閉じないまま行が終わる行、見出しの行の誤り、同じ名前の命令が2つある行はエラーで、通知もします。見出しの行が決まった形でないと命令を読まないので、スクリプトのすべての命令が「ない命令」になります
- 書き誤りと思われる行 (名前の空白、`"` の囲み忘れで多くなった列、読めない `args` 列、16進でない値など) は警告です。別名・フィールドエフェクト・引数の値の表では警告の行を使いません
- CSV の書き方は gen3-script-compiler の README の [CSV の書き方](https://github.com/fairy0715/gen3-script-compiler/blob/main/README.md#csv-の書き方) を参照してください

</details>

## 要件

VS Code 1.107 以降と [gen3-script-compiler](https://github.com/fairy0715/gen3-script-compiler) 1.0.0 以降が必要です  
拡張機能は、gen3-script-compiler の `data` フォルダの命令・文字表・点字表の CSV を読みます

## 使い方

1. [gen3-script-compiler](https://github.com/fairy0715/gen3-script-compiler) を用意する
2. [Release](https://github.com/fairy0715/gen3-script-assistant/releases) から .vsix ファイルをダウンロードし、コマンドパレット (Ctrl+Shift+P) の `Extensions: Install from VSIX…` でインストールする
3. 設定 `gen3script.compilerPath` に gen3-script-compiler のフォルダを指定する  
   例: `C:\Users\user\gen3-script-compiler`  
   未設定のまま .g3s を開くと、設定を開くボタン付きの案内が出ます

### 設定

| 設定 | 既定 | 内容 |
| --- | --- | --- |
| `gen3script.compilerPath` | なし | gen3-script-compiler のフォルダ (`compiler.py` のファイルでも可、相対パスはワークスペースが基準) |
| `gen3script.aliases` | なし | 補完に出す別名の表 (`xse` で XSE の命令名)。「Gen3 Script: Select Alias Tables」で一覧から選べる |
| `gen3script.fixNames` | `insertCurrent` | 中身に合った名前 (`TextColor` など) を補完に出すか。出すときは、選ぶと今の名前を入れるか、その名前を入れるか |
| `gen3script.warnDeprecated` | オン | 「（非推奨）」の命令・文字・点字に警告を出す |
| `gen3script.format.commandCase` | `csv` | 整形で命令名を commands.csv の書き方・すべて小文字・先頭だけ小文字・書いたままのどれにするか |
| `gen3script.format.hexCase` | `upper` | 整形で16進を大文字・小文字・書いたままのどれにするか |
| `gen3script.format.alignComments` | オン | 整形で行末のコメントの位置を揃えるか |

保存時に整形するには、VS Code の設定 `editor.formatOnSave` をオンにします

## スクリプトの書き方

- 例: [sample.g3s](https://github.com/fairy0715/gen3-script-compiler/blob/main/sample.g3s)
- 文法: [スクリプトの書き方](https://github.com/fairy0715/gen3-script-compiler/blob/main/README.md#スクリプトの書き方)

## うまく動かないとき

- CSV を直したのに反映されない: CSV は保存すると自動で読み込み直します。手動ではコマンドパレットの「Gen3 Script: Reload CSV Files」を実行します
- すべての命令が「ない命令」になる: commands.csv の見出しの行が `name,opcode,args,detail,hover` になっているか確かめてください
- CSV の誤りは、CSV のその行の診断として「問題」パネルに出ます (出力パネル「Gen3 Script」にも記録します)。CSV の書き方は gen3-script-compiler の README の [CSV の書き方](https://github.com/fairy0715/gen3-script-compiler/blob/main/README.md#csv-の書き方) を参照してください

## 実装予定

- 特になし

## ライセンス

このプロジェクトは MIT ライセンスのもとで公開されています
