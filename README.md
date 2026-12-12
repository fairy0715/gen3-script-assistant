# gen3-script-assistant

ポケモン第三世代 (RSEm/FRLG) 用のスクリプトを書くための VS Code 拡張機能です  
命令の補完、ホバーでの説明、シンタックスハイライトなどの機能があります  
[gen3-script-compiler](https://github.com/fairy0715/gen3-script-compiler) との併用を想定しています

## はじめかた

1. [gen3-script-compiler](https://github.com/fairy0715/gen3-script-compiler) を用意する (拡張機能は、その `data` フォルダの命令・文字表・点字表の CSV を読みます)
2. [Release](https://github.com/fairy0715/gen3-script-assistant/releases) から .vsix ファイルをダウンロードし、コマンドパレット (Ctrl+Shift+P) の `Extensions: Install from VSIX…` でインストールする
3. 設定 `gen3script.compilerPath` に gen3-script-compiler のフォルダを指定する  
   例: `C:\Users\user\gen3-script-compiler`  
   未設定のまま .g3s を開くと、設定を開くボタン付きの案内が出ます

## できること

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

### CSV ベースの命令管理

- 命令名・説明・ホバー内容をすべてCSVから読み込む  
- 利用者が自由に命令を追加・編集できる

### 補完機能

- 命令の簡単な説明を補完候補に表示
- `text` と入力しても `#Text` を補完
- `#Text` の中では `[Player]`・`\n` などの文字と `#EndText` だけ、`#Braille` の中では `[数符]` などの点字と `#EndBraille` だけ、`#Thumb` の中では `#EndThumb` だけを出します。ブロックの外では命令だけを出します  
  (文字・点字は、gen3-script-compiler の文字表 `character_j.csv`・点字表 `braille_j.csv` のうち、説明 (`detail`) のある行です。説明書にない点字には「（非推奨）」が付きます)
- 設定 `gen3script.aliases` に `xse` と書くと、XSE の命令名 (`compare`・`pause` など) も候補に出します。候補の右に入る命令名が出て、選ぶと commands.csv の命令名 (`CmpVar`・`Wait`) が入ります。別名は gen3-script-compiler の `data` フォルダの `aliases_xse.csv` から読みます (`aliases_<名前>.csv` を作れば、`<名前>` で自分の別名も使えます)。コマンド「Gen3 Script: Select Alias Tables」(設定の説明のリンクからも開けます) で、`data` フォルダにある表を一覧から選び、ユーザー設定かワークスペース設定に保存できます
- 補完を使わずに書いた別名は、コンパイラが読めないのでエラーになります。クイックフィックス (`Ctrl+.`) で commands.csv の命令名に書き換えられます。ホバーには元の命令の説明を出します
- 中身と合わない命令名 (`SetFont` など) には、中身に合った名前 (`TextColor` など。gen3-script-compiler の `data/aliases_fix.csv`) があります。コンパイラも読むので、設定によらず今の名前と同じように使えます (診断・ホバー・シグネチャヘルプ・整形)。ホバーとシグネチャヘルプの1行目には書いた名前を出し、整形では書いた名前のままにします。補完に出すかは設定 `gen3script.fixNames` で選びます
  - `off`: 出さない
  - `insertCurrent` (既定): 出し、選ぶと今の名前 (`SetFont`) を入れる
  - `insertFix`: 出し、選ぶと中身に合った名前 (`TextColor`) を入れる
- `PlayAnimation` の番号の所では、フィールドエフェクトの番号だけを出します。名前 (`PokecenterHeal` など) でも探せ、選ぶと番号と名前のコメント (`0x19 // PokecenterHeal`) が入ります。後ろに何か書いてあれば、番号だけが入ります。命令の後ろで空白を打つと出ます  
  (gen3-script-compiler の `data/field_effects.csv` から読みます。命令は commands.csv の命令番号 0x9C で見分けるので、別名でも出ます)
- `Trainer` の戦闘タイプのように、値の一覧のある引数の所では、その値だけを出します。説明でも探せ、選ぶと値と説明のコメント (`0x05 // 通常トレーナー再戦シングル`) が入ります。後ろに何か書いてあれば、値だけが入ります。命令の後ろで空白を打つと出ます  
  (gen3-script-compiler の `data/arg_values.csv` から読みます。命令は commands.csv の命令番号で見分けるので、別名でも出ます)

### ホバー表示

- 命令の詳細な説明を表示
- `#Text` / `#Braille` の中では、`[Player]`・`\n`・`[数符]` などの説明とバイト列を表示
- 命令の引数のラベル (`Msg @msg` の `@msg`。式の中のラベルも) に、定義した行の番号と、その後の中身を書いたまま表示  
  (`#Text` / `#Braille` / `#Thumb` ならブロックの最後まで、中身は10行まで。スクリプトなら次の `#Org` かブロックの前までの命令を5行まで)
- `PlayAnimation` の番号に、フィールドエフェクトの名前・説明と、`SetAnimation` で設定する引数を表示。ゲームによって中身が違う番号は、すべての行を表示
- `SetAnimation` の引数の番号に、その下で最初に出てくる `PlayAnimation` (次の `#Org` かブロックの前まで) のフィールドエフェクトでの、その引数の意味を表示
- 値の一覧のある引数 (`Trainer` の戦闘タイプなど) の値に、その値のときの書き方と説明を表示。ゲームによって中身が違う値は、すべての行を表示

### フィールドエフェクトの一覧

- コマンド「Gen3 Script: Open Field Effect List」で、フィールドエフェクトの番号・名前・説明・`SetAnimation` の引数の表を、Markdown のプレビューのタブに開きます。`field_effects.csv` を変えると表も変わります

### ラベルの移動・検索・名前の変更

- 定義へ移動 (F12・Ctrl+クリック): `@msg` から `#Org @msg` へ
- 参照の検索 (Shift+F12): `@msg` を使っている所の一覧
- 名前の一括変更 (F2): 定義と参照をまとめて書き換える。使えない名前や、ほかのラベルと同じ名前にはできません
- アウトライン・パンくずリスト・`Ctrl+Shift+O`: ファイルの中のラベルの一覧。範囲は次の `#Org` の前までで、ラベルの先 (`#Text`・`#Thumb`・スクリプトなど) をアイコンと説明で見分けます
- どれも同じファイルの中だけが対象で、大文字と小文字は区別しません。コメント・`#Text` の本文・`#Thumb` の中は対象外です

### シグネチャヘルプ

- 命令の後ろで空白を打つと、書き方 (commands.csv の hover の1行目) と今書いている引数の型を表示します (`Ctrl+Shift+Space` でも出せます)
- 値の一覧のある引数 (`Trainer` の戦闘タイプなど) を書いた後は、その値のときの書き方 (`Trainer 05 [TT TT] …`) で、今書いている引数を表示します

### 折りたたみ

- `#Text`・`#Braille`・`#Thumb` のブロックと、`#Org` ごとの区間 (次の `#Org` の前まで) を畳めます

### 整形

- 「ドキュメントのフォーマット」(`Shift+Alt+F`)・「選択範囲のフォーマット」で .g3s を整えます。保存時に整形するには、VS Code の設定 `editor.formatOnSave` をオンにします
- 整形の前後で、コンパイルの結果は変わりません
- 字下げは `#Thumb` の中だけで、エディターの字下げの設定 (タブの幅、空白かタブか) に合わせます。ほかの行の先頭の空白と、行末の空白は消します
- 命令名と `#` の命令は commands.csv の書き方に、ラベルの参照は定義 (`#Org @name`) の書き方にそろえます
- 引数の間は空白1つにし、`( )` の式の中は演算子の前後に空白を1つ入れます (`(@f+4)` → `(@f + 4)`)。`#Assert` の条件は行全体が1つの式なので、括弧の外も比較と演算子の前後に空白を1つ入れます (`#Assert @end-@main<=995` → `#Assert @end - @main <= 995`)
- 16進の数字は大文字にします。`#Raw` は1バイトずつ空白で区切ります
- 行末のコメントは空行で区切った段落ごとに位置を揃えます。`#Thumb` の中は命令名の後ろの位置も揃えます
- 空行は足しも消しもしません。ファイルの最後は改行1つにします
- `#Text`・`#Braille` の中は行の前後の空白も文字になるので変えません
- 設定 `gen3script.format.commandCase` で命令名をすべて小文字・先頭だけ小文字 (`msgBox`)・書いたままに、`gen3script.format.hexCase` で16進を小文字・書いたままにできます。`gen3script.format.alignComments` をオフにすると、行末のコメントを揃えず、コメントの前の空白を書いたままにします (`#Thumb` の中も)

### ハイライト

- 命令、引数、コメントをそれぞれハイライト
- `#Thumb` ブロックの中は Thumb アセンブリとして、命令・疑似命令 (`.word` など)・レジスタ・数値・ラベルの定義・コメント (`@` と `//`)・文字列に色を付けます

### 診断

- commands.csv にない命令 (打ち間違いなど)
- ブロックの書き間違い: 閉じていない `#Text` / `#Braille` / `#Thumb`、対応する開始のない `#EndText` など、引数のある `#Text` / `#Braille`
- `#Static`・`#RamScript`・`#Dynamic` がないスクリプト、2回以上書いたもの、命令 (`Wait` など `#` で始まらないもの) より後に書いたもの  
  (別の場所に書くときは、2回目の `#Static` ではなく `#Org <アドレス>` で書き込み位置を移します)
- 命令の引数 (commands.csv の `args` 列の型で調べます): 引数の数、ラベルを書けない引数のラベル、数値の書き方の誤り・大きすぎる値、`#RamScript` でのラベルの絶対アドレス (`Goto @label` など)、`SetVirtualAddress` より前の Virtual 系の命令のラベル、`args` 列を読めない命令  
  引数の式 (`(0x02000061 + @resume - @main)` など。書き方はコンパイラの [README の「引数の式」](https://github.com/fairy0715/gen3-script-compiler/blob/main/README.md#引数の式)) は、書き方の誤り・閉じていない `(`・ラベルの使い方の誤り・ラベルを含まない式の値の範囲・`CallAsm` などの式で `#Thumb` の先のラベルに +1 を書いたもの (+1 は自動で付く) を調べます  
  `CallAsm` などの関数のアドレスの引数に書いたラベルの先が `#Thumb` でないとき、+1 されずにそのままのアドレスになることを情報で知らせます (式は、`(@f)` のように値が偶数になって ARM として実行されるときだけ)。そのラベルを呼ぶ行より前で定義していて、4バイト境界にあると分からないときは、境界にないとコンパイルエラーになることを別の情報で知らせます
- `#Assert` の条件: 書き方の誤り (比較がない・2つ以上ある・`=` と書いた・式の誤り)、`#RamScript` での置かれる位置による比較 (`@end <= 995` など)、ラベルを含まない条件が成り立たないもの (ラベルを含む条件はコンパイル時に確かめます)
- 未定義のラベル・使われていないラベル・ラベルの二重定義・使えないラベル名 (英数字と `_` 以外、数字始まり)
- 区分は、コンパイラがエラーで止まるものはエラー、コンパイルは通るが意図と違う結果になりやすいものは警告、使われていないラベルと、`#Thumb` の先でない `CallAsm` などのラベルは情報です
- `#Text` / `#Braille` ブロック内の行の途中の `//`、16進の書き方の誤り (`{ABC}`・`\xZZ`・`#Raw GG` など)
- `#Thumb` ブロック内の、GBA の CPU (ARMv4T) にない命令 (`cbz`・`rev`・`.w` の付いた命令など)  
  `.syntax unified` の有無で判定を変えます (unified で `s` のない `and r0, r1`・`mov r0, #1`、旧来の文法で `s` の付いた `adds r0, r1` なども対象)  
  アセンブラ (binutils) のバージョンによらず誤りになるものだけを出します。バージョンによって結果が変わるもの (`nop.n`・`udf` など) や即値の範囲は、コンパイル時に確かめます
- 説明 (`detail`) に「（非推奨）」とある命令 (commands.csv)・文字 (`#Text` の中、文字表)・点字 (`#Braille` の中、点字表) の警告  
  設定 `gen3script.warnDeprecated` で切り替えられます (既定はオン)
- 規則は gen3-script-compiler と同じです (ラベルは大文字と小文字を区別しません)

### CSV の誤り

commands.csv の誤りは、CSV のその行の診断として「問題」パネルに出します (出力パネル「Gen3 Script」にも記録します)

- 引用符 `"` が閉じないまま行が終わる (値の中で改行した、値の中の `"` を `""` と書いていない) ときは、その行のエラーで、通知もします。コンパイラも止まるので、命令 (文字表・点字表なら文字) を読みません
- 見出しの行 (コメントを除いた最初の行) が決まった形でない (`name`・`opcode`・`args` の列がない) ときはエラーで、通知もします。コンパイラと同じく命令を読まないので、スクリプトのすべての命令が「ない命令」になります。`name,opcode,args,detail,hover` に戻してください。文字表・点字表も同じです (`name`・`opcode` の列が必要)
- 同じ名前の命令が2つある行はエラーで、通知もします。その命令を使った行もエラーになります (コンパイラが止まるため)。補完とホバーは先の行を使います
- 同じ opcode で `args` が違う行 (両方の行の `detail` の先頭にゲームの印があり、そのゲームが重ならないものを除く) と、書き誤りと思われる行 (名前の空白、`"` の囲み忘れで多くなった列、読めない `args` 列) は警告です。読めない `args` 列の命令を使った行はエラーになります
- 別名の表 (`aliases_<名前>.csv`) も同じように出します。見出しの行は `command,alias` です (commands.csv の命令名、別名の順)。別名に空白がある行、commands.csv の命令や先の行の別名と同じ名前の行、`command` の命令が commands.csv にない行は警告で、その行は使いません。`aliases_fix.csv` を先に読むので、それと同じ名前の別名も警告です
- フィールドエフェクトの表 (`field_effects.csv`) も同じように出します。見出しの行は `name,value,args,detail,hover` です (`name`・`value` の列が必要)。`value` 列が16進でない行と、`args` 列が「番号=意味」を `;` で区切った形 (番号は 0～7) でない行は警告で、その行は使いません。表がなくても、ほかの機能は使えます
- 引数の値の表 (`arg_values.csv`) も同じように出します。見出しの行は `command,arg,value,detail,usage,hover` です (`command`・`arg`・`value` の列が必要)。`arg` 列が 1 からの番号でない行、`value` 列が16進でない行は警告で、その行は使いません。`command` の命令が commands.csv にない行も警告です

</details>

## 設定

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

## うまく動かないとき

- CSV を直したのに反映されない: CSV は保存すると自動で読み込み直します。手動ではコマンドパレットの「Gen3 Script: Reload CSV Files」を実行します
- すべての命令が「ない命令」になる: commands.csv の見出しの行が `name,opcode,args,detail,hover` になっているか確かめてください
- CSV の誤りは、CSV のその行の診断として「問題」パネルに出ます (出力パネル「Gen3 Script」にも記録します)。CSV の書き方は gen3-script-compiler の README の [CSV の書き方](https://github.com/fairy0715/gen3-script-compiler/blob/main/README.md#csv-の書き方) を参照してください

## スクリプトの書き方

- 例: [sample.g3s](https://github.com/fairy0715/gen3-script-compiler/blob/main/sample.g3s)
- 文法: [スクリプトの書き方](https://github.com/fairy0715/gen3-script-compiler/blob/main/README.md#スクリプトの書き方)

## 実装予定

- 特になし

## ライセンス

このプロジェクトは MIT ライセンスのもとで公開されています
