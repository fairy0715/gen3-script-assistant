# 変更履歴

## [1.0.0] - 2026-12-13

### 互換性のない変更 (設定・CSV の見直しが必要)

- 拡張機能の発行者を `fairy` から `fairy0715` にした。拡張機能の ID が `fairy0715.gen3-script-assistant` に変わり、以前のバージョンとは別の拡張機能として入るので、以前のバージョンをアンインストールしてから入れる (設定はそのまま使える)
- 設定 `gen3script.commandsCsvPath` (commands.csv のパス) をなくし、`gen3script.compilerPath` (gen3-script-compiler のフォルダ) にした。更新したら、新しい設定にコンパイラのフォルダ (例: `C:\Users\user\gen3-script-compiler`) を指定し直す。CSV はそのフォルダの `data` から読む
- CSV の `hover` 列の改行は `\n` と書く (以前は `\\n`)。自分で編集した commands.csv などは、`\\n` を `\n` に書き換える (新しい gen3-script-compiler の CSV は書き換え済み)

### 追加

- 整形 (ドキュメントのフォーマット・選択範囲のフォーマット)。整形の前後でコンパイルの結果は変わらない。書き方は設定 `gen3script.format.commandCase`・`gen3script.format.hexCase`・`gen3script.format.alignComments` で選べる
- `#Thumb` ブロックに対応。中をアセンブリとして色分けし、`#Thumb` の行で改行すると `#EndThumb` を補う
- コンパイラの新しい機能の `#Assert` と引数の式に対応 (診断・ラベルの機能・整形)
- シグネチャヘルプ: 命令の引数を書いている間、書き方と今書いている引数の型を表示する
- 折りたたみ: `#Text`・`#Braille`・`#Thumb` のブロックと、`#Org` ごとの区間
- ラベルの定義へ移動 (F12)・参照の検索 (Shift+F12)・名前の一括変更 (F2)・アウトライン (`Ctrl+Shift+O`)
- ラベルのホバー: 定義した行の番号と、その後の中身を表示する。`MsgBox @msg` の本文をその場で確かめられる
- 診断: commands.csv にない命令、ブロックの書き間違い、`#Static`・`#RamScript`・`#Dynamic` の誤り、引数の数・ラベル・値の誤り、ラベルの二重定義と使えない名前、16進の書き方の誤り、`#Text` / `#Braille` 内の行の途中の `//`、`#Thumb` 内の GBA の CPU にない命令。`CallAsm` などに書いたラベルの先が `#Thumb` でなく +1 されないときは情報で知らせる
- 説明に「（非推奨）」とある命令・文字・点字の警告 (設定 `gen3script.warnDeprecated` で切り替えられる)
- CSV を保存すると、自動で読み込み直す。読み込み結果とエラーは出力パネル「Gen3 Script」に記録する
- CSV の誤り (引用符が閉じない行、見出しの行の誤り、同じ名前の命令、書き誤りと思われる行) を、その行の診断として「問題」パネルに出す。以前は値の中で改行すると続きの行を別の命令として読んでいた
- 中身に合った名前 (`TextColor` など。gen3-script-compiler の `data/aliases_fix.csv`) を、今の名前と同じように扱う。補完に出すかは設定 `gen3script.fixNames` で選ぶ
- 別名の補完: 設定 `gen3script.aliases` で選んだ別名の表 (`xse` で XSE の命令名) の別名も補完に出し、選ぶと commands.csv の命令名が入る。コマンド「Gen3 Script: Select Alias Tables」で表を一覧から選べる。補完を使わずに書いた別名には命令名に書き換えるクイックフィックスを付ける
- フィールドエフェクト (gen3-script-compiler の `data/field_effects.csv`): `PlayAnimation` の番号の補完とホバー、`SetAnimation` の引数のホバー、コマンド「Gen3 Script: Open Field Effect List」で一覧を開く
- 引数の値 (gen3-script-compiler の `data/arg_values.csv`。今は `Trainer` の戦闘タイプ): 値の補完とホバー、値に合わせたシグネチャヘルプ

### 変更

- 設定画面で、設定をコンパイラ・補完・診断・整形の分類に分けて並べる (設定の名前は変えていない)
- commands.csv を起動時に直接読む。BOM 付きの CSV も読める
- コマンドの名前を「Gen3 Script: Reload CSV Commands (Force CSV → JSON)」から「Gen3 Script: Reload CSV Files」にした (コマンドの ID `gen3script.reloadCSV` は変えていない)
- 未定義のラベルの参照を、警告からエラーにした (コンパイラも止まるため)
- ラベルの大文字と小文字を区別しない (コンパイラと同じ)。大文字と小文字だけが違う定義は二重定義のエラーにする
- 命令の色は、行の先頭のトークンが命令名と一致するときだけ付ける
- `#Text` / `#Braille` ブロック内の色分けを、コンパイラの規則 (行頭の `//` だけがコメント) に合わせた
- ブロックの開始・終了は行末のコメントを除いて判定する (`#Text // メモ` も開始として扱う)
- ブロックの自動補完 (`#EndText` など) は、改行だけを入力したときに限る。複数行の貼り付けでは補わない
- ホバーで CSV の内容からコマンドのリンクを実行できないようにした
- 補完の候補を場所で切り替える。ブロックの外では命令だけ、`#Text` / `#Braille` の中ではそのブロック用の文字とブロックを閉じる命令だけ、`#Thumb` の中では `#EndThumb` だけ
- `#Text` / `#Braille` の中の文字の補完とホバーは、gen3-script-compiler の文字表・点字表から作る。これまで出なかった `[カーソル]`・`[濁点]` なども出る。表は gen3-script-compiler の新しい形式 (`name,opcode,detail,hover`) が必要

### 修正

- インストール直後など、補完・ホバー・色分けが何も出ないことがあった
- 字下げした行で、命令ではなく行頭の空白に色が付いていた
- `#Org @mainEnd` の `End` や `Nop01` の中の `Nop` など、単語の途中にも命令の色が付いていた
- `End`・`Face`・`Add` などの英単語が数値の色になっていた
- `#Thumb` の `@` コメントがラベルとして「未定義」の警告になっていた
- 2つの .g3s を続けて編集すると、先の文書の診断が取り消されていた
- 起動前に開いていた .g3s が、編集するまで診断されないことがあった
- 閉じた文書の診断 (問題パネルの表示) が残っていた

### 削除

- sample.g3s (古い書き方のままだったため。文法は gen3-script-compiler の sample.g3s を参照)

## [0.1.0] - 2026-01-27

- 最初のリリース
