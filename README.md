# gen3-script-assistant

ポケモン第三世代 (RSEm/FRLG) 用のスクリプトを書くための VS Code 拡張機能です  
命令の補完、ホバーでの説明、シンタックスハイライトなどの機能があります  
[gen3-script-compiler](https://github.com/fairy0715/gen3-script-compiler) との併用を想定しています

## はじめかた

1. [gen3-script-compiler](https://github.com/fairy0715/gen3-script-compiler) を用意する (`data` フォルダの命令・文字表・点字表の CSV を読みます)
2. [Release](https://github.com/fairy0715/gen3-script-assistant/releases) から .vsix ファイルをダウンロードし、コマンドパレット (Ctrl+Shift+P) の `Extensions: Install from VSIX…` でインストールする
3. 設定 `gen3script.compilerPath` に gen3-script-compiler のフォルダを指定する  
   例: `C:\Users\user\gen3-script-compiler`  
   未設定のまま .g3s を開くと、設定を開くボタン付きの案内が出ます

## できること

- 補完: 命令を説明付きで出します。`#Text` の中では `[Player]`・`\n` などの文字、`#Braille` の中では点字を出します
- ホバー: 命令の説明、文字・点字のバイト列、ラベルの定義の中身を表示します
- シグネチャヘルプ: 命令の後ろで空白を打つと、書き方と今書いている引数の型を表示します
- ラベル: 定義へ移動 (F12)、参照の検索 (Shift+F12)、名前の一括変更 (F2)、アウトライン (Ctrl+Shift+O)
- 診断: ない命令、引数の誤り、閉じていないブロック、未定義のラベル、GBA で使えない Thumb 命令などを「問題」パネルに出します
- 整形: `Shift+Alt+F` で .g3s を整えます。整形の前後で、コンパイルの結果は変わりません
- 折りたたみ・ハイライト: `#Text`・`#Braille`・`#Thumb` のブロックと `#Org` ごとの区間を畳めます。`#Thumb` の中は Thumb アセンブリとして色を付けます

それぞれの細かい動き (補完の候補、整形の規則、診断の一覧など) は [docs/features.md](docs/features.md) にまとめています

## 設定

| 設定 | 既定 | 内容 |
| --- | --- | --- |
| `gen3script.compilerPath` | なし | gen3-script-compiler のフォルダ (`compiler.py` のファイルでも可、相対パスはワークスペースが基準) |
| `gen3script.warnDeprecated` | オン | 「（非推奨）」の命令・文字・点字に警告を出す |
| `gen3script.format.commandCase` | `csv` | 整形で命令名を commands.csv の書き方にそろえるか、小文字にするか |
| `gen3script.format.hexCase` | `upper` | 整形で16進を大文字・小文字・書いたままのどれにするか |
| `gen3script.format.alignComments` | オン | 整形で行末のコメントの位置を揃えるか |

保存時に整形するには、VS Code の設定 `editor.formatOnSave` をオンにします

## うまく動かないとき

- CSV を直したのに反映されない: CSV は保存すると自動で読み込み直します。手動ではコマンドパレットの「Gen3 Script: Reload CSV Files」を実行します
- すべての命令が「ない命令」になる: commands.csv の見出しの行が `name,opcode,args,detail,hover` になっているか確かめてください
- CSV の誤りは、CSV のその行の診断として「問題」パネルに出ます (出力パネル「Gen3 Script」にも記録します)。CSV の書き方は、gen3-script-compiler の README の [CSV の書き方](https://github.com/fairy0715/gen3-script-compiler/blob/main/README.md#csv-の書き方) を参照してください

## スクリプトの書き方

- 例: [sample.g3s](https://github.com/fairy0715/gen3-script-compiler/blob/main/sample.g3s)
- 文法: [スクリプトの書き方](https://github.com/fairy0715/gen3-script-compiler/blob/main/README.md#スクリプトの書き方)

## 実装予定

- 特になし

## ライセンス

このプロジェクトは MIT ライセンスのもとで公開されています
