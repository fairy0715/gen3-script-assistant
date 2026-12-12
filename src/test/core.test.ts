// core.ts (vscode に依存しない解析) の単体テスト
// 実行: npm run test:unit
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import {
    parseLines, checkLabels, checkThumb, checkUnknownCommands, checkBlocks, checkInlineSlashes, checkHexNotation, findCommandSpans, parseCommandsCsv, debounceByKey, Problem,
    hoverToMarkdown,
    completionPlace, completionCommands, CommandDef, parseCharTableCsv, checkCharTableCsv, tableEntryAt, CharTables,
    checkDeprecated,
    checkArgs, checkAsserts, parseArgsSpec, assignArgTypes, checkCommandsCsv, formatCsvProblem,
    parseAliasCsv, commandsByName, aliasCommands, aliasTableNames,
    labelHoverAt, labelAt, labelLocations, labelSymbols, renameLabelEdits, foldingRanges, signatureAt,
    formatLines, trimTrailingBlankLines, FormatOptions,
    parseFieldEffectCsv, checkFieldEffectCsv, fieldEffectHoverAt, fieldEffectCompletionAt, fieldEffectInsertText,
    fieldEffectTable, FieldEffect,
    parseArgValueCsv, checkArgValueCsv, argValueHoverAt, argValueCompletionAt, argValueInsertText,
} from '../core';

const COMMANDS = new Set(["#org", "#static", "#text", "#endtext", "#braille", "#endbraille",
    "#thumb", "#endthumb", "wait", "end", "goto", "if", "nop", "nop01", "callasm"]);

function kinds(lines: string[]): string[] {
    return parseLines(lines).map(info => info.block ? `${info.kind}:${info.block}` : info.kind);
}

/** 色を付ける範囲を「行:列+長さ」で返す */
function spans(lines: string[]): string[] {
    return findCommandSpans(parseLines(lines), COMMANDS).map(s => `${s.line}:${s.start}+${s.length}`);
}

function labels(lines: string[]): Problem[] {
    return checkLabels(parseLines(lines));
}

suite('parseLines (行の種類)', () => {
    test('ブロックの開始・終了は行末のコメントを除いて判定する', () => {
        assert.deepStrictEqual(kinds(["#Text // 開始", "あ", "#EndText // 終了", "End"]),
            ["blockStart:text", "blockContent:text", "blockEnd:text", "code"]);
    });

    test('ブロック内では対応する終了命令だけが閉じる', () => {
        assert.deepStrictEqual(kinds(["#Text", "#Braille", "#EndBraille", "#EndText"]),
            ["blockStart:text", "blockContent:text", "blockContent:text", "blockEnd:text"]);
    });

    test('#Text / #Braille 内は行頭の // だけがコメント', () => {
        assert.deepStrictEqual(kinds(["#Braille", "  // メモ", "あ // い", "#EndBraille"]),
            ["blockStart:braille", "blockComment:braille", "blockContent:braille", "blockEnd:braille"]);
    });

    test('#Thumb はオプション付きでも開始し、中はすべて中身', () => {
        assert.deepStrictEqual(kinds(["#Thumb NoFF", "// c", "  bx lr @ c", "#EndThumb"]),
            ["blockStart:thumb", "blockContent:thumb", "blockContent:thumb", "blockEnd:thumb"]);
    });

    test('空行とコメントだけの行', () => {
        assert.deepStrictEqual(kinds(["", "   ", "// c", "  // c"]), ["blank", "blank", "blank", "blank"]);
    });
});

suite('findCommandSpans (2-1・2-2: 命令の色)', () => {
    test('字下げした行でも命令の位置に色を付ける (2-1)', () => {
        assert.deepStrictEqual(spans(["    Wait 60", "\tEnd"]), ["0:4+4", "1:1+3"]);
    });

    test('ラベル名の中の命令名には色を付けない (2-2)', () => {
        assert.deepStrictEqual(spans(["#Org @mainEnd", "Goto @Diff", "Goto @WaitLabel"]),
            ["0:0+4", "1:0+4", "2:0+4"]);
    });

    test('長い命令名の一部に短い命令名が重ならない (2-2)', () => {
        assert.deepStrictEqual(spans(["Nop01", "Nop"]), ["0:0+5", "1:0+3"]);
    });

    test('命令名の途中や、命令でない先頭のトークンには付けない', () => {
        assert.deepStrictEqual(spans(["Waiting 1", "Foo End"]), []);
    });

    test('コメントの中の命令名には付けない', () => {
        assert.deepStrictEqual(spans(["Wait 1 // End", "// Goto @a"]), ["0:0+4"]);
    });

    test('ブロックの開始・終了は命令とオプション、中身には付けない', () => {
        assert.deepStrictEqual(spans(["  #Thumb NoFF // c", "  wait r0", "#EndThumb", "#Text", "End", "#EndText"]),
            ["0:2+11", "2:0+9", "3:0+5", "5:0+8"]);
    });
});

suite('checkBlocks (ブロックと出力先の命令の書き間違い)', () => {
    const check = (doc: string[]) =>
        checkBlocks(parseLines(doc)).map(p => [p.line, p.start, p.end, p.message]);

    test('正しく書けていれば何も出さない (開始・終了の行の // コメント、#Thumb のオプションはよい)', () => {
        assert.deepStrictEqual(check([
            "#Static 0x08800000", "#Text // c", "あ", "#EndText // c", "#Thumb NoFF", "bx lr", "#EndThumb",
        ]), []);
        assert.deepStrictEqual(check(["// コメントだけ", ""]), []);   // 命令のない文書
    });

    test('ブロックの外の終了の命令と、引数のある #Text / #Braille', () => {
        assert.deepStrictEqual(check(["#RamScript", "End", "  #endtext", "#Braille foo bar", "#EndThumb"]), [
            [2, 2, 10, "#endtext に対応する #Text がありません"],
            [3, 9, 16, "#Braille の行には何も書けません (// のコメントは書けます)"],
            [4, 0, 9, "#EndThumb に対応する #Thumb がありません"],
        ]);
    });

    test('ブロックの中の、ほかのブロックの終了の命令は文字 (エラーにしない)', () => {
        assert.deepStrictEqual(check(["#Dynamic 0x08800000", "#Text", "#EndBraille", "#EndText"]), []);
    });

    test('閉じていないブロックは開始の行に出す', () => {
        assert.deepStrictEqual(check(["#Static 0x08800000", "#Thumb NoFF", "bx lr"]),
            [[1, 0, 6, "#Thumb が閉じられていません (#EndThumb がありません)"]]);
    });

    test('#Static・#RamScript・#Dynamic が普通の命令より後にあればエラー (#Org・#Raw・ブロックの後はよい)', () => {
        assert.deepStrictEqual(check(["#Org @a", "#Raw 00", "#Text", "あ", "#EndText", "#Static 0x08800000", "End"]), []);
        assert.deepStrictEqual(check(["#Org @a", "  wait 1", "End", "  #RamScript"]), [[3, 2, 12,
            "#RamScript は命令より前に書いてください (2 行目の wait より後には書けません。#Org・#Raw・ブロックの後には書けます)"]]);
    });

    test('#Static・#RamScript・#Dynamic の2回目はエラー。#Static のあとなら #Org <アドレス> を案内する', () => {
        assert.deepStrictEqual(check(["#Static 0x08800000", "End", "#static 0x08900000", "#Org 0x08A00000", "End"]), [[2, 0, 7,
            "#Static・#RamScript・#Dynamic は1回だけ書けます (1 行目に #Static があります)。" +
            "別の場所に書くときは #Org <アドレス> で書き込み位置を移してください"]]);
        // 命令より後でも、2回目のエラーだけを出す (コンパイラも先にこちらで止まる)
        assert.deepStrictEqual(check(["#RamScript", "End", "#Dynamic 0x08800000"]), [[2, 0, 8,
            "#Static・#RamScript・#Dynamic は1回だけ書けます (1 行目に #RamScript があります)"]]);
    });

    test('#Static・#RamScript・#Dynamic がなければ、最初の命令の行に出す', () => {
        assert.deepStrictEqual(check(["// c", "  Lock", "End"]),
            [[1, 2, 6, "#Static・#RamScript・#Dynamic のどれかが必要です (出力先を決める命令。スクリプトの最初に書きます)"]]);
    });
});

suite('checkInlineSlashes・checkHexNotation (#Text / #Braille の中の // と、16進の書き方)', () => {
    /** [重さ, 開始の行, 開始の列, 終わりの行, 終わりの列, メッセージ] */
    const check = (fn: typeof checkInlineSlashes, doc: string[]) =>
        fn(doc, parseLines(doc)).map(p => [p.severity, p.line, p.start, p.endLine ?? p.line, p.end, p.message]);
    const slashMessage = (block: string) => `#${block} ブロック内では、行の途中の // はコメントになりません。` +
        `文字 "/" として出力されます (コメントにするには行頭に // を書いてください)`;

    test('#Text / #Braille の中の行の途中の // は警告。行頭の // と \\/\\/、#Thumb の中はよい', () => {
        assert.deepStrictEqual(check(checkInlineSlashes, [
            "#Text", "あ//い", "// c", "a\\/\\/b", "#EndText", "#Braille", "x//", "#EndBraille", "#Thumb", "bx lr // c", "#EndThumb",
        ]), [
            ["warning", 1, 1, 1, 4, slashMessage("Text")],
            ["warning", 6, 1, 6, 3, slashMessage("Braille")],
        ]);
    });

    test('16進の誤り: {ABC}・\\xZZ・行をまたぐ { }・#Raw・閉じていないブロック。#Thumb の中は調べない', () => {
        const odd = "{ } の中の16進が正しくありません: 16進の桁数が奇数です (3桁)。1バイトは2桁で書いてください";
        assert.deepStrictEqual(check(checkHexNotation, [
            "#Static 0x08000000", "#Text", "{0A}\\x0A", "{ABC}", "\\xZZ", "{0", "AB}", "#EndText",
            "#Raw 01 02", "#Raw GG", "#Raw 0x12", "#Raw // c", "#Thumb", "{ABC}", "#EndThumb", "#Braille", "{0",
        ]), [
            ["error", 3, 0, 3, 5, odd],
            ["error", 4, 0, 4, 4, "\\x のあとには2桁の16進を書いてください (例: \\x0A)"],
            ["error", 5, 0, 6, 3, odd],   // { } は行をまたいでもよいので、つなげて調べる
            ["error", 9, 5, 9, 7, "#Raw の16進が正しくありません: \"G\" は16進の数字ではありません"],
            ["error", 10, 5, 10, 9, "#Raw の16進が正しくありません: \"x\" は16進の数字ではありません (#Raw では 0x を付けずに書きます)"],
            ["error", 11, 0, 11, 4, "#Raw の16進が正しくありません: 16進が書かれていません"],
            ["error", 16, 0, 16, 1, "{ が閉じていません (} がありません)"],
        ]);
    });
});

suite('checkUnknownCommands (commands.csv にない命令)', () => {
    const names = new Set(["wait", "#org", "#text", "#endtext"]);
    const check = (doc: string[], set = names) =>
        checkUnknownCommands(parseLines(doc), set).map(p => [p.severity, p.line, p.start, p.end, p.message]);

    test('行の先頭の語が命令になければ error。大文字と小文字は区別しない。引数・コメント・ブロックの中は見ない', () => {
        assert.deepStrictEqual(check(["  FooBar 1 // c", "WAIT Foo", "// Bar", "#Text", "Baz", "#EndText", "Wait // Qux"]),
            [["error", 0, 2, 8, "FooBar は commands.csv にない命令です"]]);
    });

    test('命令を読み込めていないとき (空) は何も出さない', () => {
        assert.deepStrictEqual(check(["FooBar 1"], new Set()), []);
    });

    test('別名なら、エラーのまま元の命令名を出す (大文字と小文字は区別しない)', () => {
        const aliases = new Map([["pause", { name: "Wait" } as CommandDef]]);
        assert.deepStrictEqual(
            checkUnknownCommands(parseLines(["PAUSE 1", "Foo"]), names, aliases).map(p => [p.line, p.message]),
            [[0, "PAUSE は commands.csv にない命令です (Wait の別名)"], [1, "Foo は commands.csv にない命令です"]]);
    });
});

suite('parseAliasCsv (別名の表)', () => {
    const commands = commandsByName(parseCommandsCsv("name,opcode,args,detail,hover\nWait,28,2,待つ,\nCmpVar,21,22,比較,\n"));
    const read = (text: string, taken?: Set<string>) => {
        const result = parseAliasCsv(text, commands, taken);
        return {
            aliases: result.aliases.map(a => [a.name, a.command.name]),
            problems: result.problems.map(p => [p.line, p.severity, p.message]),
        };
    };

    test('別名を commands.csv の命令に結ぶ。命令名の大文字と小文字は区別しない。コメントと空行は飛ばす', () => {
        assert.deepStrictEqual(read("command,alias\n# コメント\n\nwait,pause\nCmpVar,compare\n"), {
            aliases: [["pause", "Wait"], ["compare", "CmpVar"]], problems: [],
        });
    });

    test('使えない行は warning にして飛ばす (空白・commands.csv の命令と同じ名前・先の別名と同じ名前・ない命令)', () => {
        assert.deepStrictEqual(read("command,alias\nWait,\"pa use\"\nCmpVar,WAIT\nWait,pause\nCmpVar,Pause\nBar,foo\n"), {
            aliases: [["pause", "Wait"]],
            problems: [
                [2, "warning", "別名「pa use」に空白があります。この行は使いません"],
                [3, "warning", "別名 WAIT は commands.csv の命令 Wait と同じ名前です。この行は使いません"],
                [5, "warning", "別名 Pause は先に読んだ別名と同じ名前です (大文字と小文字は区別しません)。この行は使いません"],
                [6, "warning", "foo が指す命令 Bar は commands.csv にありません。この行は使いません"],
            ],
        });
        // 先に読んだ表の別名と同じ名前も
        assert.deepStrictEqual(read("command,alias\nWait,pause\n", new Set(["pause"])).aliases, []);
    });

    test('見出しの行の誤りと値の中の改行は error にして、表をすべて使わない', () => {
        assert.deepStrictEqual(read("alias,target\npause,Wait\n"), {
            aliases: [],
            problems: [[1, "error", "見出しの行が決まった形ではありません (command 列がありません)。command,alias に戻してください"]],
        });
        assert.deepStrictEqual(read("command,alias\nWait,\"pause\n").problems.map(p => p.slice(0, 2)), [[2, "error"]]);
    });

    test('compiler の aliases_xse.csv には書き誤りがなく、すべて使える (隣のフォルダにあるとき)', function () {
        const dataDir = path.join(__dirname, "..", "..", "..", "gen3-script-compiler", "data");
        if (!fs.existsSync(path.join(dataDir, "aliases_xse.csv"))) {
            this.skip();
        }
        const all = commandsByName(parseCommandsCsv(fs.readFileSync(path.join(dataDir, "commands.csv"), "utf8")));
        // aliases_fix.csv の名前は aliases_xse.csv に書かない (拡張機能は fix の表を先に読む)
        const fix = parseAliasCsv(fs.readFileSync(path.join(dataDir, "aliases_fix.csv"), "utf8"), all);
        assert.deepStrictEqual(fix.problems, []);
        assert.deepStrictEqual(fix.aliases.find(a => a.name === "TextColor")?.command.name, "SetFont");
        const result = parseAliasCsv(fs.readFileSync(path.join(dataDir, "aliases_xse.csv"), "utf8"), all,
            new Set(fix.aliases.map(a => a.name.toLowerCase())));
        assert.deepStrictEqual(result.problems, []);
        assert.ok(result.aliases.length >= 100);
        assert.deepStrictEqual(result.aliases.find(a => a.name === "compare")?.command.name, "CmpVar");
    });
});

suite('aliasTableNames (設定で選べる別名の表)', () => {
    test('aliases_<名前>.csv の名前を名前順に返す。fix の表とほかのファイルは除く', () => {
        assert.deepStrictEqual(
            aliasTableNames(["commands.csv", "aliases_xse.csv", "aliases_fix.csv", "Aliases_My.CSV", "aliases_.csv", "aliases_a.txt"]),
            ["My", "xse"]);
    });
});

suite('aliasCommands (中身に合った名前の命令)', () => {
    const commands = parseCommandsCsv("name,opcode,args,detail,hover\n" +
        "SetFont,C7,(1),文字の色,\"**SetFont** (nn)\\n文字の色を変える\"\n" +
        "TestDecoration,4D,2,持っているか,\"[va va]\\nSetFont とは別\"\n");
    const [textColor, hasDecoration] = aliasCommands([
        { name: "TextColor", command: commands[0] }, { name: "CheckHasDecoration", command: commands[1] }]);

    test('name だけを替え、hover の1行目の命令名も替える (2行目からと、名前で始まらない hover は替えない)', () => {
        assert.deepStrictEqual(textColor, { ...commands[0], name: "TextColor", hover: "**TextColor** (nn)\\n文字の色を変える" });
        assert.deepStrictEqual(hasDecoration, { ...commands[1], name: "CheckHasDecoration" });
    });

    test('シグネチャヘルプは書いた名前の書き方を出す', () => {
        const all = commandsByName([...commands, textColor]);
        const info = signatureAt(["TextColor "], 0, 10, name => all.get(name.toLowerCase()));
        assert.strictEqual(info?.label, "TextColor (nn)");
        assert.strictEqual(info?.activeParameter, 0);
    });

    test('引数の検査は元の命令と同じ。整形は書いた名前のまま (大文字と小文字だけをそろえる)', () => {
        const all = [...commands, textColor, hasDecoration];
        const infos = parseLines(["checkhasdecoration", "TextColor 1 2"]);
        assert.deepStrictEqual(checkArgs(infos, all).map(p => p.line), [0, 1]);
        assert.deepStrictEqual(formatLines(["textcolor 1", "setfont 1"], all, { commandCase: "csv", hexCase: "upper", alignComments: true }),
            ["TextColor 1", "SetFont 1"]);
    });
});

suite('labelHoverAt (ラベルのホバー: 定義とその後の中身)', () => {
    const doc = [
        "#Static 0x08800000",             // 0
        "MsgBox @msg 2",                  // 1
        "CallAsm (@asm + 1)",             // 2
        "Goto @main // c",                // 3
        "Goto @none",                     // 4
        "",
        "#Org @main",                     // 6
        "#Org @start",                    // 7  (続けて書いた #Org は飛ばす)
        "// メモ",                        // 8
        "Wait 1",                         // 9
        "",
        "End  ",                          // 11 (行末の空白は消す)
        "#Org @msg",                      // 12
        "#Text",
        "こんにちは\\n[Player]さん",
        "#EndText",
        "#Org @asm",                      // 16
        "#Raw 7047",
        "#Thumb",
        "bx lr",
        "#EndThumb",
    ];

    test('#Text の本文 (書いたまま)', () => {
        assert.deepStrictEqual(labelHoverAt(doc, 1, 8),
            { name: "msg", line: 12, lines: ["#Text", "こんにちは\\n[Player]さん", "#EndText"], truncated: false });
    });

    test('スクリプトは次の #Org・ブロックの前までの命令の行 (空行・コメントの行は飛ばす)', () => {
        assert.deepStrictEqual(labelHoverAt(doc, 3, 6),
            { name: "main", line: 6, lines: ["Wait 1", "End"], truncated: false });
        // #Raw も命令の行。後ろのブロックの前で止める
        assert.deepStrictEqual(labelHoverAt(doc, 2, 10),
            { name: "asm", line: 16, lines: ["#Raw 7047"], truncated: false });
    });

    test('ラベルの参照の上だけ (式の中も)。命令名・定義・未定義のラベルは null', () => {
        assert.strictEqual(labelHoverAt(doc, 2, 9)!.name, "asm");     // @ の上
        assert.strictEqual(labelHoverAt(doc, 2, 13)!.name, "asm");    // 名前の直後
        assert.strictEqual(labelHoverAt(doc, 2, 16), null);           // + 1 の上
        assert.strictEqual(labelHoverAt(doc, 1, 2), null);            // 命令名
        assert.strictEqual(labelHoverAt(doc, 6, 7), null);            // 定義
        assert.strictEqual(labelHoverAt(doc, 4, 7), null);            // 未定義
        assert.strictEqual(labelHoverAt(doc, 3, 13), null);           // コメント
    });

    test('大文字と小文字は区別しない', () => {
        assert.deepStrictEqual(labelHoverAt(["Goto @MAIN", "#Org @Main", "End"], 0, 6),
            { name: "MAIN", line: 1, lines: ["End"], truncated: false });
    });

    test('上限を超えたら打ち切る (ブロックは中身 10 行、スクリプトは 5 行)', () => {
        const block = ["Goto @t", "#Org @t", "#Text", ...Array.from({ length: 12 }, (_, i) => `${i}`), "#EndText"];
        assert.deepStrictEqual(labelHoverAt(block, 0, 6),
            { name: "t", line: 1, lines: ["#Text", ...Array.from({ length: 10 }, (_, i) => `${i}`)], truncated: true });
        const code = ["Goto @s", "#Org @s", ...Array.from({ length: 6 }, (_, i) => `Wait ${i}`)];
        assert.deepStrictEqual(labelHoverAt(code, 0, 6),
            { name: "s", line: 1, lines: Array.from({ length: 5 }, (_, i) => `Wait ${i}`), truncated: true });
    });
});

suite('ラベルの定義へ移動・参照の検索・アウトライン・名前の一括変更', () => {
    const doc = [
        "#Static 0x08800000",             // 0
        "#Org @Main",                     // 1
        "MsgBox @msg 2 // @msg",          // 2 (コメントの中は対象外)
        "CallAsm (@asm + 1)",             // 3
        "Goto @MAIN",                     // 4
        "",                               // 5
        "#Org @msg",                      // 6
        "#Text",                          // 7
        "@msg",                           // 8 (#Text の本文は対象外)
        "#EndText",                       // 9
        "#Org @a",                        // 10
        "#Org @asm",                      // 11
        "#Thumb",                         // 12
        "@asm: bx lr",                    // 13 (#Thumb の中は対象外)
        "#EndThumb",                      // 14
        "#Org @data",                     // 15
        "#Raw 01",                        // 16
        "",                               // 17
    ];

    test('カーソル位置のラベル (定義・参照・式の中)', () => {
        assert.strictEqual(labelAt(doc, 1, 6)!.name, "Main");
        assert.strictEqual(labelAt(doc, 1, 6)!.definition, true);
        assert.strictEqual(labelAt(doc, 3, 10)!.name, "asm");
        assert.strictEqual(labelAt(doc, 2, 1), null);     // 命令名
        assert.strictEqual(labelAt(doc, 2, 18), null);    // コメント
        assert.strictEqual(labelAt(doc, 8, 1), null);     // #Text の本文
    });

    test('定義と参照 (大文字と小文字は区別しない。コメント・ブロックの中は含まない)', () => {
        const main = labelLocations(doc, "main");
        assert.deepStrictEqual([main.definition!.line, main.definition!.start], [1, 5]);
        assert.deepStrictEqual(main.occurrences.map(t => [t.line, t.start, t.end, t.definition]),
            [[1, 5, 10, true], [4, 5, 10, false]]);
        assert.deepStrictEqual(labelLocations(doc, "msg").occurrences.map(t => t.line), [2, 6]);
        assert.strictEqual(labelLocations(doc, "none").definition, null);
    });

    test('アウトライン: ラベルの範囲は次の #Org の前まで (後ろの空行は除く)。種類はラベルの先で決める', () => {
        assert.deepStrictEqual(labelSymbols(doc).map(s => [s.name, s.line, s.endLine, s.kind]), [
            ["Main", 1, 4, "script"],
            ["msg", 6, 9, "text"],
            ["a", 10, 10, "thumb"],     // 続けて書いた #Org @asm の先
            ["asm", 11, 14, "thumb"],
            ["data", 15, 16, "raw"],
        ]);
        // 2回目の定義は出さない。中身のないラベル
        assert.deepStrictEqual(labelSymbols(["#Org @x", "#Org @X", "#Org @y"]).map(s => [s.name, s.kind]),
            [["x", "empty"], ["y", "empty"]]);
    });

    test('名前の一括変更: 定義と参照の @ の後ろを書き換える', () => {
        assert.deepStrictEqual(renameLabelEdits(doc, 4, 6, "start"), [
            { line: 1, start: 6, end: 10 }, { line: 4, start: 6, end: 10 }]);
        // 先頭の @ はあってもよい。大文字と小文字だけを変えるのはよい
        assert.ok(Array.isArray(renameLabelEdits(doc, 6, 6, "@Message")));
        assert.ok(Array.isArray(renameLabelEdits(doc, 6, 6, "MSG")));
    });

    test('名前の一括変更ができないとき (理由を返す)', () => {
        assert.strictEqual(renameLabelEdits(doc, 2, 1, "x"), "ラベルの上で名前を変更してください");
        assert.strictEqual(renameLabelEdits(doc, 6, 6, "1st"),
            "ラベル名 @1st は使えません。英数字と _ で書いてください (数字からは始められません)");
        assert.strictEqual(renameLabelEdits(doc, 6, 6, "ASM"),
            "ラベル @asm は 12 行目ですでに定義されています (大文字と小文字は区別しません)");
    });
});

suite('signatureAt (シグネチャヘルプ)', () => {
    const defs: CommandDef[] = [
        { name: "SetVar", opcode: "16", args: "22", hover: "**SetVar** [VA VA] [nn nn]\\nイベント変数VA VAに\\nnn nnを代入する" },
        { name: "HideMoney", opcode: "96", args: "(11)", hover: "**HideMoney** (xx) (yy)" },
        { name: "Trainer", opcode: "5C", args: "122A(A)", hover: "**Trainer** [n1] [n2 n2] …" },
        { name: "Mine", opcode: "F0", args: "1A", hover: "" },
        { name: "End", opcode: "02", args: "", hover: "**End**" },
    ];
    const find = (name: string) => defs.find(d => d.name.toLowerCase() === name.toLowerCase());
    const at = (line: string, character = line.length) => signatureAt(["#Static 0x08000000", line], 1, character, find);
    const params = (info: ReturnType<typeof signatureAt>) =>
        info!.parameters.map(p => info!.label.slice(p.start, p.end));

    test('書き方は hover の1行目。今書いている引数を強調する', () => {
        const info = at("SetVar ");
        assert.strictEqual(info!.label, "SetVar [VA VA] [nn nn]");
        assert.deepStrictEqual(params(info), ["[VA VA]", "[nn nn]"]);
        assert.deepStrictEqual(info!.parameters.map(p => p.documentation), ["2バイトの数値", "2バイトの数値"]);
        assert.strictEqual(info!.documentation, "イベント変数VA VAに\\\nnn nnを代入する");
        assert.strictEqual(info!.activeParameter, 0);
        assert.strictEqual(at("setvar 0x800D")!.activeParameter, 0);    // 引数の途中。大文字と小文字は区別しない
        assert.strictEqual(at("SetVar 0x800D ")!.activeParameter, 1);
        assert.strictEqual(at("SetVar 0x800D (1 + ")!.activeParameter, 1);   // 式の括弧の中
        assert.strictEqual(at("SetVar 0x800D 1 ")!.activeParameter, -1);     // 引数が余る
    });

    test('(..) も引数。省略できる引数の説明', () => {
        const info = at("HideMoney 0 ");
        assert.deepStrictEqual(params(info), ["(xx)", "(yy)"]);
        assert.strictEqual(info!.parameters[1].documentation, "1バイトの数値。省略できる");
        assert.strictEqual(info!.activeParameter, 1);
    });

    test('[..] の数が引数の数と違えば、書き方だけを出して強調しない', () => {
        const info = at("Trainer 0 ");
        assert.strictEqual(info!.label, "Trainer [n1] [n2 n2] …");
        assert.strictEqual(info!.activeParameter, -1);
        assert.deepStrictEqual(info!.parameters.map(p => p.documentation), ["", ""]);
    });

    test('hover に書き方がなければ args 列から作る', () => {
        const info = at("Mine 1 ");
        assert.strictEqual(info!.label, "Mine [1] [A]");
        assert.deepStrictEqual(params(info), ["[1]", "[A]"]);
        assert.strictEqual(info!.activeParameter, 1);
    });

    test('出さないとき: 命令名の上・引数のない命令・知らない命令・コメント・ブロックの中', () => {
        assert.strictEqual(at("SetVar"), null);
        assert.strictEqual(at("SetVar 1", 3), null);
        assert.strictEqual(at("End "), null);
        assert.strictEqual(at("Unknown 1 "), null);
        assert.strictEqual(at("SetVar 1 // "), null);
        assert.strictEqual(signatureAt(["#Text", "SetVar "], 1, 7, find), null);
    });
});

suite('foldingRanges (折りたたみ)', () => {
    test('ブロックと #Org ごとの区間 (区間の後ろの空行・コメントは除く。ブロックは区間の中に入れ子になる)', () => {
        const doc = [
            "#Static 0x08000000",  // 0
            "#Org @main",          // 1
            "    Wait 60",         // 2
            "End",                 // 3
            "",                    // 4
            "// メッセージ",        // 5
            "#Org @msg",           // 6
            "#Text",               // 7
            "あ",                   // 8
            "#Org @x",             // 9  (#Text の本文なので区間を区切らない)
            "#EndText",            // 10
            "#Org @a",             // 11 (1行だけの区間は畳まない)
            "#Org 0x08001000",     // 12
            "#Thumb",              // 13
            "    bx lr",           // 14
            "#EndThumb",           // 15
        ];
        assert.deepStrictEqual(foldingRanges(doc).map(r => [r.start, r.end]),
            [[1, 3], [6, 10], [7, 10], [12, 15], [13, 15]]);
    });

    test('閉じていないブロックは畳まない', () => {
        assert.deepStrictEqual(foldingRanges(["#Braille", "あ"]), []);
        assert.deepStrictEqual(foldingRanges(["#Org @x", "#Text", "あ"]).map(r => [r.start, r.end]), [[0, 2]]);
    });
});

suite('checkLabels (2-3: ラベルの診断)', () => {
    test('定義と参照がそろっていれば何も出さない', () => {
        assert.deepStrictEqual(labels(["Goto @main", "#Org @main", "End"]), []);
    });

    test('大文字と小文字は区別しない (コンパイラと同じ)。大文字と小文字だけが違う定義は二重定義', () => {
        assert.deepStrictEqual(labels(["#Org @Main", "Goto @main", "Goto @MAIN", "Wait (@Main - @main)"]), []);
        assert.deepStrictEqual(labels(["#Org @Main", "Goto @Main", "#Org @MAIN"]).map(p => [p.severity, p.line, p.message]),
            [["error", 2, "ラベル @MAIN は 1 行目ですでに定義されています (@Main。大文字と小文字は区別しません)"]]);
    });

    test('未定義の参照は error (コンパイラも止まる)、範囲は @ から名前の終わりまで', () => {
        assert.deepStrictEqual(labels(["  Goto @nowhere // c"]).map(p => [p.severity, p.line, p.start, p.end]),
            [["error", 0, 7, 15]]);
    });

    test('二重定義は2回目の定義を error にする', () => {
        const problems = labels(["#Org @a", "End", "#Org @a", "Goto @a"]);
        assert.deepStrictEqual(problems.map(p => [p.severity, p.line]), [["error", 2]]);
        assert.match(problems[0].message, /1 行目ですでに定義されています/);
    });

    test('使われていない定義は information', () => {
        assert.deepStrictEqual(labels(["#Org @unused", "End"]).map(p => [p.severity, p.line, p.start]),
            [["information", 0, 5]]);
    });

    test('英数字と _ 以外・数字から始まるラベル名は error', () => {
        assert.deepStrictEqual(labels(["#Org @ラベル", "Goto @1a", "Goto @a.b"]).map(p => [p.severity, p.line]),
            [["error", 0], ["error", 1], ["error", 2]]);
    });

    test('式の中のラベルも参照として調べる (範囲は @ から名前の終わりまで)', () => {
        assert.deepStrictEqual(labels(["#Org @a", "Wait (@b - @a)", "#Org @b"]), []);
        assert.deepStrictEqual(labels(["Wait (@a - @x)", "#Org @a"]).map(p => [p.severity, p.line, p.start, p.end]),
            [["error", 0, 11, 13]]);
        assert.deepStrictEqual(labels(["Goto (@1a+4)", "Goto @a-@b", "#Org @a", "#Org @b"])
            .map(p => [p.severity, p.line, p.start, p.end]), [["error", 0, 6, 9]]);
    });

    test('#Thumb の @ コメントと #Text の @ はラベルとして扱わない', () => {
        assert.deepStrictEqual(labels(["#Thumb", "  bx lr @ 戻る", "#EndThumb",
            "#Text", "メール@アドレス", "#EndText"]), []);
    });

    test('コメントの中の @ は対象外', () => {
        assert.deepStrictEqual(labels(["End // Goto @nowhere"]), []);
    });
});

suite('checkArgs (命令の引数を commands.csv の args 列の型で調べる)', () => {
    const cmds: CommandDef[] = [
        { name: "#Org", args: "" }, { name: "#RamScript", args: "" },
        { name: "Wait", args: "2" }, { name: "End", args: "" }, { name: "Goto", args: "A" },
        { name: "GotoStd", args: "1" }, { name: "CallAsm", args: "F" }, { name: "SetVirtualAddress", args: "B" },
        { name: "VirtualGoto", args: "V" }, { name: "Trainer", args: "122A(A)(A)(A)" },
        { name: "'Message", args: "{0F00}A{09}1" }, { name: "Pair", args: "1(12)" }, { name: "Broken", args: "1X" },
        { name: "BadFixed", args: "{0G}1" },
    ].map(c => ({ detail: "", ...c }));
    const check = (doc: string[]) =>
        checkArgs(parseLines(doc), cmds).map(p => [p.line, p.start, p.end, p.message]);

    test('args 列を読む (固定のバイト列は引数にしない)。書き方の誤りは null', () => {
        assert.deepStrictEqual(parseArgsSpec("{0F00}A{09}1"),
            [{ optional: false, types: ["A"] }, { optional: false, types: ["1"] }]);
        assert.deepStrictEqual(parseArgsSpec("1(12)"),
            [{ optional: false, types: ["1"] }, { optional: true, types: ["1", "2"] }]);
        assert.strictEqual(parseArgsSpec("1X"), null);
        assert.strictEqual(parseArgsSpec("(12"), null);
        // 空白 (全角スペースを含む) は、どこにあっても無視する
        assert.deepStrictEqual(parseArgsSpec(" 1 ( 2　A ) {0F 01} "), parseArgsSpec("1(2A){0F01}"));
    });

    test('同じ名前の命令が複数あれば、引数は調べずに命令をエラーにする (大文字と小文字は区別しない)', () => {
        const dup = [{ name: "Wait", args: "2" }, { name: "WAIT", args: "1" }].map(c => ({ detail: "", ...c }));
        assert.deepStrictEqual(checkArgs(parseLines(["#RamScript", "wait 70000"]), dup)
            .map(p => [p.line, p.start, p.end, p.message]),
            [[1, 0, 4, "commands.csv に Wait の行が複数あるため、コンパイルできません"]]);
    });

    test('省略できるまとまりは、残りの引数が足りるときだけ前から使う (コンパイラと同じ)', () => {
        const items = parseArgsSpec("1(12)(1)")!;
        assert.deepStrictEqual(assignArgTypes(items, 2), { types: ["1", "1"], error: null });
        assert.deepStrictEqual(assignArgTypes(items, 3), { types: ["1", "1", "2"], error: null });
        assert.deepStrictEqual(assignArgTypes(items, 0), { types: [], error: "few" });
        assert.deepStrictEqual(assignArgTypes(items, 6), { types: ["1", "1", "2", "1"], error: "many" });
    });

    test('正しく書けていれば何も出さない (複合命令・省略・コメント・全角の数字・# の命令・ない命令)', () => {
        assert.deepStrictEqual(check([
            "#Org @main", "Wait 60 // 1秒", "Wait 0xFFFF", "Goto @main", "Goto 0x08800000", "CallAsm @f",
            "Trainer 0 1 0 0x08000010", "Trainer 0 1 0 0x08000010 @main", "'Message @main 4", "Pair 1", "Pair 1 2 3",
            "Wait ６０", "FooBar 1 2", "SetVirtualAddress 0x02000061", "VirtualGoto @main",
        ]), []);
    });

    test('同じ名前の行が複数ある命令は、使った行をエラーにする (# の命令も。コンパイラが止まるため)', () => {
        const commands = parseCommandsCsv(
            "name,opcode,args,detail,hover\nWait,28,2,,\nwait,29,1,,\n\"#Org\",,,,\n\"#ORG\",,,,\nEnd,02,,,\n");
        assert.deepStrictEqual(checkArgs(parseLines(["WAIT 1", "End", "  #org @a"]), commands)
            .map(p => [p.line, p.start, p.end, p.message]), [
            [0, 0, 4, "commands.csv に Wait の行が複数あるため、コンパイルできません"],
            [2, 2, 6, "commands.csv に #Org の行が複数あるため、コンパイルできません"],
        ]);
    });

    test('args 列を読めない命令 (固定のバイト列の誤りも含む) は、使った行をエラーにする (コンパイラが止まるため)', () => {
        assert.deepStrictEqual(check(["Broken", "  broken 1 2", "BadFixed 1"]), [
            [0, 0, 6, "commands.csv の Broken の args 列 (1X) を読めないため、コンパイルできません"],
            [1, 2, 8, "commands.csv の Broken の args 列 (1X) を読めないため、コンパイルできません"],
            [2, 0, 8, "commands.csv の BadFixed の args 列 ({0G}1) を読めないため、コンパイルできません"],
        ]);
    });

    test('引数の数が合わない: 足りないときは命令に、余るときは余った引数に出す', () => {
        assert.deepStrictEqual(check(["Wait", "  End 1 2", "Pair 1 2", "Trainer 0 1 0"]), [
            [0, 0, 4, "Wait の引数は 1 個です (0 個書かれています)"],
            [1, 6, 9, "End の引数は 0 個です (2 個書かれています)"],
            [2, 7, 8, "Pair の引数は 1・3 個です (2 個書かれています)"],
            [3, 0, 7, "Trainer の引数は 4〜7 個です (3 個書かれています)"],
        ]);
    });

    test('ラベルを書けない引数のラベル、数値の書き方の誤り、大きすぎる値', () => {
        assert.deepStrictEqual(check(["Wait @a", "Wait 0x", "Goto main", "Wait -1", "Wait 70000", "GotoStd 0x100",
            "SetVirtualAddress @a"]).map(p => p[3]), [
            "この引数にはラベルを書けません (数値で書きます)",
            "数値 (10進か 0x で始まる16進) で書いてください",
            "数値 (10進か 0x で始まる16進) かラベル (@名前) で書いてください",
            "式の値 -0x1 は、2 バイトの引数の範囲 (0〜0xFFFF) の外です",     // -1 は式 (コンパイラと同じ)
            "値が大きすぎます (2 バイトの引数は 0〜0xFFFF です)",
            "値が大きすぎます (1 バイトの引数は 0〜0xFF です)",
            "この引数にはラベルを書けません (数値で書きます)",
        ]);
    });

    test('#RamScript では A・T のラベルはエラー (V はよい)', () => {
        assert.deepStrictEqual(check(["#RamScript", "SetVirtualAddress 0x02000061", "Goto @a", "CallAsm @a",
            "VirtualGoto @a", "Goto 0x08000000"]).map(p => p[0]), [2, 3]);
    });

    test('式: 引数は ( ) の中の空白では区切らない', () => {
        assert.deepStrictEqual(parseLines(["Wait (1 + (2)) 3 // c"])[0].tokens,
            [{ text: "Wait", start: 0 }, { text: "(1 + (2))", start: 5 }, { text: "3", start: 15 }]);
        // # の命令は区切り方を変えない (コンパイラと同じ)
        assert.deepStrictEqual(parseLines(["#Org (@a b)"])[0].tokens.map(t => t.text), ["#Org", "(@a", "b)"]);
    });

    test('式: 正しく書いたものは何も出さない', () => {
        assert.deepStrictEqual(check([
            "Wait (2 * (3 + 4) - 1)", "Wait 2*3+0x10", "Wait (10 + -2)", "Goto (@x + 4)", "#Org @x",
            "Wait (@b - @x)", "Wait (2 * @b - @x * 2)", "#Org @b", "CallAsm (@y + 1)", "CallAsm (@y + 3)",
            "CallAsm (0x08001000 + 1)", "GotoStd (0xFF)",
            "SetVirtualAddress (0x02000061 + @b - @x)", "VirtualGoto (@b - @x)", "VirtualGoto @x",
            "Pair 1 (2 + 3) (4)", "#Org @y",
        ]), []);
    });

    test('式: 書き方の誤り', () => {
        assert.deepStrictEqual(check([
            "Wait (2 * )", "Wait (2 +)", "Wait 2*3)", "Wait (0xZZ + 1)", "Goto (@a * @a)", "Wait ((1)",
            "Pair 1 (2 + 3", "#Org @a",
        ]), [
            [0, 5, 11, "式を読めません: ) の前に値がありません"],
            [1, 5, 10, "式を読めません: ) の前に値がありません"],
            [2, 5, 9, "式を読めません: ) は余分です"],
            [3, 5, 15, "式を読めません: 数値 0xZZ の書き方が誤っています (10進か 0x で始まる16進で書きます)"],
            [4, 5, 14, "式を読めません: ラベル同士は掛け算できません"],
            [5, 5, 9, "( が閉じていません (空白を含む式は ( ) で囲みます)"],
            [6, 7, 13, "( が閉じていません (空白を含む式は ( ) で囲みます)"],
        ]);
    });

    test('式: ラベルの使い方と値の範囲', () => {
        assert.deepStrictEqual(check([
            "Wait (@a + 1)", "SetVirtualAddress (@a)", "VirtualGoto (@a + 1)", "Wait (1 - 2)", "GotoStd (0xFF + 1)",
            "Wait (@a - @a - 1)", "#Org @a",
        ]), [
            [0, 5, 13, "この引数にはラベルのアドレスを書けません。式に書けるのは、ラベル同士の差 (@a - @b) だけです"],
            [1, 18, 22, "この引数にはラベルのアドレスを書けません。式に書けるのは、ラベル同士の差 (@a - @b) だけです"],
            [2, 12, 20, "仮想アドレスの引数の式に書けるのは、ラベル同士の差 (@a - @b) だけです。ラベルの仮想アドレスは、ラベル1つで書きます"],
            [3, 5, 12, "式の値 -0x1 は、2 バイトの引数の範囲 (0〜0xFFFF) の外です"],
            [4, 8, 18, "式の値 0x100 は、1 バイトの引数の範囲 (0〜0xFF) の外です"],
        ]);
    });

    test('式: F はラベル1つ ± 数値だけで、#Thumb の先に +1 を書くとエラー', () => {
        const even = "式の値が偶数になります。#Thumb の先のラベルには自動で +1 するので、+1 は書きません";
        const many = "関数のアドレスの式に書けるラベルは1つだけです (例: (@f + 4))";
        assert.deepStrictEqual(check([
            "CallAsm (@f + 1)", "CallAsm (@r + 1)", "CallAsm (0x08001000 + 0x10)", "CallAsm (@f + @b - @a)",
            "CallAsm (2 * @f)", "CallAsm (@b - @a)", "#Org @a", "#Org @b", "#Org @r", "#Raw 7047",
            "#Org @f", "#Thumb", "bx lr", "#EndThumb",
        ]).map(p => [p[0], p[3]]), [
            [0, even],
            [3, many],
            [4, many],
        ]);
    });

    test('F のラベルの先が #Thumb でなければ、+1 しないことを情報で知らせる', () => {
        const info = (name: string) => `@${name} の先は #Thumb ではないため、+1 せずにそのままのアドレスにします ` +
            `(Thumb の関数なら #Thumb で書くか、(@${name} + 1) と書きます)`;
        const even = "式の値が偶数になるため、ARM として実行されます (@r の先は #Thumb ではないため、" +
            "+1 しません。Thumb の関数なら #Thumb で書くか、+1 を書きます)";
        const problems = checkArgs(parseLines([
            "CallAsm @r", "CallAsm @f", "CallAsm @g", "CallAsm @none", "CallAsm (@r + 1)",
            "#Org @r", "#Raw 7047",
            // 空行・コメントの行と、続けて書いた #Org は飛ばして #Thumb を探す
            "#Org @f", "", "// メモ", "#Org @g", "#Thumb", "bx lr", "#EndThumb",
            // 式でも、先が #Thumb でなく値が偶数なら知らせる (+1 を書いた奇数は知らせない)
            "CallAsm (@r)", "CallAsm (@r + 4)", "CallAsm (@f + 2)", "CallAsm (@none)",
        ]), cmds);
        // 14・15 行目は後方参照なので、4バイト境界の情報も別に出る
        assert.deepStrictEqual(problems.map(p => [p.severity, p.line, p.start, p.end, p.message]), [
            ["information", 0, 8, 10, info("r")],
            ["information", 14, 8, 12, even],
            ["information", 14, 8, 12, backward("r")],
            ["information", 15, 8, 16, even],
            ["information", 15, 8, 16, backward("r")],
        ]);
    });

    const backward = (name: string) => `@${name} は呼ぶ行より前で定義されているため、4バイト境界にないとコンパイルエラーになります ` +
        `(#Thumb で書くか、#Org @${name} を呼ぶ行より後ろに置くと自動で揃います)`;

    test('F のラベルを前で定義していて、4バイト境界にあると分からなければ、別の情報で知らせる', () => {
        const problems = checkArgs(parseLines([
            "#Org @r", "#Raw 7047", "#Org @t", "#Thumb", "bx lr", "#EndThumb", "#Org @n", "#Thumb NoAlign", "bx lr", "#EndThumb",
            "#Org 0x08000100", "// メモ", "#Org @a", "#Raw 7047", "#Org 0x08000102", "#Org @u", "#Raw 7047",
            "CallAsm (@r + 1)",                     // 17: 境界の情報だけ (+1 を書いた奇数)
            "CallAsm @t", "CallAsm @n",             // 18・19: #Thumb・#Thumb NoAlign の先は出さない
            "CallAsm @a",                           // 20: 4 の倍数のアドレスの直後は、+1 しない情報だけ
            "CallAsm (@u + 1)",                     // 21: 4 の倍数でないアドレスの直後は出す
            "CallAsm (0x02028B2C + @r - @t + 1)",   // 22: 差の式は足しているラベル (@r)
            "CallAsm @later", "#Org @later", "#Raw 7047",   // 23: 後ろで定義するラベルは出さない
        ]), cmds);
        assert.deepStrictEqual(problems.map(p => [p.severity, p.line, p.message]), [
            ["information", 17, backward("r")],
            ["information", 20, "@a の先は #Thumb ではないため、+1 せずにそのままのアドレスにします (Thumb の関数なら #Thumb で書くか、(@a + 1) と書きます)"],
            ["information", 21, backward("u")],
            ["information", 22, backward("r")],
            ["information", 23, "@later の先は #Thumb ではないため、+1 せずにそのままのアドレスにします (Thumb の関数なら #Thumb で書くか、(@later + 1) と書きます)"],
        ]);
        // ラベル名は大文字と小文字を区別しない (#Thumb の先・前で定義したかも同じ)
        assert.deepStrictEqual(checkArgs(parseLines(["#Org @T", "#Thumb", "bx lr", "#EndThumb",
            "CallAsm @t", "CallAsm (@T + 2)"]), cmds), []);
        // #RamScript の先頭の直後は 4 バイト境界にある
        assert.deepStrictEqual(checkArgs(parseLines(["#RamScript", "#Org @r", "#Raw 7047", "#Org @m",
            "CallAsm (0x02028B2C + @r - @m + 1)"]), cmds), []);
    });

    test('式: #RamScript ではラベル同士の差だけ使える', () => {
        assert.deepStrictEqual(check([
            "#RamScript", "#Org @main", "SetVirtualAddress (0x02000061 + @resume - @main)", "#Org @resume",
            "CallAsm (0x02028B2C + @resume - @main + 1)", "Goto (@main + 4)", "CallAsm (@main + 1)",
        ]).map(p => [p[0], p[3]]), [
            [4, backward("resume")],
            [5, "#RamScript では、式に書けるのはラベル同士の差 (@a - @b) だけです (置かれる位置が決まらないため)"],
            [6, "#RamScript では、式に書けるのはラベル同士の差 (@a - @b) だけです (置かれる位置が決まらないため)"],
        ]);
    });

    test('V のラベルは、B を持つ命令 (SetVirtualAddress) より後でだけ使える', () => {
        assert.deepStrictEqual(check(["VirtualGoto @a", "VirtualGoto 0x02000061", "SetVirtualAddress 0x02000061",
            "VirtualGoto @a"]), [[0, 12, 14, "仮想アドレスのラベルを使う前に、SetVirtualAddress で基準を決めてください"]]);
    });
});

/** #Thumb ブロックの中身を調べ、問題のある行 (ブロックの中身の何行目か、0 始まり) を返す */
function thumbLines(body: string[]): number[] {
    const lines = ["#Thumb", ...body, "#EndThumb"];
    return checkThumb(lines, parseLines(lines)).map(p => p.line - 1);
}

suite('checkThumb (#Thumb の GBA の CPU にない命令)', () => {
    test('GBA の CPU にない命令は、どちらの文法でも error', () => {
        const body = ["cbz r0, f", "rev r0, r1", "blx r0", "bkpt 0", "yield", "movw r0, #1", "nop.w", "b.w f",
            "moveq r0, r1", "cpy r0, r1", "stmdb r0!, {r1}"];
        assert.deepStrictEqual(thumbLines(body), body.map((_, i) => i));
        assert.deepStrictEqual(thumbLines([".syntax unified", ...body]), body.map((_, i) => i + 1));
    });

    test('ARMv4T の命令は error にしない', () => {
        assert.deepStrictEqual(thumbLines([
            "f:  push {r4-r7, lr}", "mov r0, r1", "mov r8, r0", "add r0, r1", "add r0, r8", "lsl r0, r1, #2",
            "ldr r0, =0x020375D8", "ldr r1, [r0, #4]", "ldrsb r0, [r1, r2]", "ldr r0, [sp, #8]",
            "add r0, sp, #4", "add sp, #8", "sub sp, #8", "cmp r0, r8", "ldmia r0!, {r1-r3}",
            "beq f", "bls f", "bl f", "bx r0", "swi 6", "nop", "pop {r4-r7, pc}",
            ".word 0xF000F800", ".hword 0xBF00",
        ]), []);
    });

    test('旧来の文法で s を付けると error (unified の書き方)', () => {
        const problems = checkThumb(["#Thumb", "  adds r0, r1", "  movs r0, #1", "#EndThumb"],
            parseLines(["#Thumb", "  adds r0, r1", "  movs r0, #1", "#EndThumb"]));
        assert.deepStrictEqual(problems.map(p => [p.line, p.start, p.end]), [[1, 2, 13]]);
        assert.match(problems[0].message, /旧来の文法では add と書きます/);
    });

    test('unified では s のない 32 ビットの形と、下位レジスタ同士の mov を error', () => {
        const body = [".syntax unified", "and r0, r1", "mov r0, #1", "add r0, r1, r2", "sub r0, #1",
            "mov r0, r1", "add.w r0, r1, r2", "ldmia r0, {r1, r2}", "ldr r8, [r1]", "push {r8}",
            "ands r0, r1, r2", "lsls r8, r0, #1"];
        assert.deepStrictEqual(thumbLines(body), body.slice(1).map((_, i) => i + 1));
    });

    test('unified の 16 ビットの形は error にしない', () => {
        assert.deepStrictEqual(thumbLines([".syntax unified",
            "ands r0, r1", "ands r0, r1, r0", "movs r0, r1", "movs r0, #255", "mov r0, r8", "mov pc, lr",
            "adds r0, r1, #7", "subs r0, #1", "add r0, r0, r8", "add r0, pc, #8", "lsls r0, r1, #2",
            "muls r0, r1, r0", "rsbs r0, r1, #0", "ldmia r0, {r0, r2}", "stmia r0!, {r1}", "nop",
        ]), []);
    });

    test('.syntax divided で旧来の文法に戻り、ブロックごとに旧来から始まる', () => {
        assert.deepStrictEqual(thumbLines([".syntax unified", "and r0, r1", ".syntax divided", "and r0, r1"]),
            [1]);
        const lines = ["#Thumb", ".syntax unified", "#EndThumb", "#Thumb", "and r0, r1", "#EndThumb"];
        assert.deepStrictEqual(checkThumb(lines, parseLines(lines)), []);
    });

    test('ラベル・; で区切った文・コメントを読み、範囲は命令から文の終わりまで', () => {
        const lines = ["#Thumb", "  L1: movs r0, #1; rev r0, r0 @ cbz", "  bx lr // blx r0", "#EndThumb"];
        assert.deepStrictEqual(checkThumb(lines, parseLines(lines)).map(p => [p.line, p.start, p.end]),
            [[1, 19, 29]]);
    });

    test('アセンブラのバージョンで結果が変わるものと、知らない語は error にしない (コンパイル時の as に任せる)', () => {
        assert.deepStrictEqual(thumbLines([".syntax unified", "nop.n", "udf 0", "foo r0", "bl.w f", "adds.n r0, r1"]),
            []);
        assert.deepStrictEqual(thumbLines(["udf 0", "nop.n"]), []);
    });

    test('ARM の命令として知られていて ARMv4T の Thumb にないものは、s や条件が付いていても error', () => {
        assert.deepStrictEqual(thumbLines(["ite eq", "mlas r0, r1, r2, r3", "reveq r0, r1", "ldrexb r0, [r1]",
            "mrs r0, cpsr"]), [0, 1, 2, 3, 4]);
    });

    test('unified の add は、Rd がどちらのソースと同じでも高位レジスタがあれば error にしない', () => {
        assert.deepStrictEqual(thumbLines([".syntax unified",
            "add r8, r8, r0", "add r8, r0, r8", "add r0, r8, r0", "add r0, r1, r0", "add r0, r1, r8"]), [4, 5]);
    });

    test('unified の ldmia / stmia: as が同じ動作の 16 ビット命令にできる形は error にしない', () => {
        // レジスタ1つで ! なし (ldr / str になる)、ldmia sp! (pop になる)
        assert.deepStrictEqual(thumbLines([".syntax unified",
            "ldmia r0, {r1}", "stmia r0, {r1}", "ldmia sp, {r1}", "stmia sp, {r1}",
            "ldmia sp!, {r4-r7}", "ldmia sp!, {r4, pc}", "ldmfd sp!, {r0}"]), []);
        // 2つ以上で ! なし、ldmia sp! の lr、旧来の文法の sp
        assert.deepStrictEqual(thumbLines([".syntax unified", "stmia r0, {r1, r2}", "ldmia sp, {r1, r2}",
            "ldmia sp!, {r4, lr}", ".syntax divided", "ldmia sp!, {r4}"]), [1, 2, 3, 5]);
    });

    test('stmia sp! は push と動作が違うので error (as のバージョンによっては push になる)', () => {
        const lines = ["#Thumb", ".syntax unified", "stmia sp!, {r4}", "#EndThumb"];
        const problems = checkThumb(lines, parseLines(lines));
        assert.deepStrictEqual(problems.map(p => p.line), [2]);
        assert.match(problems[0].message, /push と動作が違います/);
    });

    test('マクロの中身と、.arm の間は調べない', () => {
        assert.deepStrictEqual(thumbLines([".macro m", "  rev r0, r0", ".endm", "m",
            ".arm", "mla r0, r1, r2, r3", ".thumb", "mla r0, r1, r2, r3"]), [7]);
    });

    test('#Thumb の外は調べない', () => {
        const lines = ["Wait 1", "#Text", "rev r0, r1", "#EndText"];
        assert.deepStrictEqual(checkThumb(lines, parseLines(lines)), []);
    });
});

suite('parseCommandsCsv (A1: commands.csv を直接読む)', () => {
    test('ヘッダーの列名で読み、コメント行と空行を飛ばす', () => {
        const csv = [
            "name,detail,hover,opcode,args",
            "",
            "#コメント",
            "\"#Static\",先頭アドレス指定,\"**#Static** [アドレス]\\nGBA 上のアドレス\",,",
            "Wait,ウェイト,\"**Wait**, \"\"引用\"\"\",28,2",
        ].join("\r\n");
        const rows = parseCommandsCsv(csv);
        assert.deepStrictEqual(rows.map(r => r.name), ["#Static", "Wait"]);
        assert.strictEqual(rows[0].hover, "**#Static** [アドレス]\\nGBA 上のアドレス");
        assert.strictEqual(rows[1].hover, "**Wait**, \"引用\"");
        assert.strictEqual(rows[1].opcode, "28");
        assert.strictEqual(rows[1].args, "2");
    });

    test('BOM 付きでもヘッダーを読める', () => {
        const rows = parseCommandsCsv("\uFEFFname,opcode,args,detail\nEnd,02,,終了\n");
        assert.deepStrictEqual(rows.map(r => [r.name, r.detail]), [["End", "終了"]]);
    });

    test('空の引用符 "" は空文字', () => {
        assert.strictEqual(parseCommandsCsv("name,opcode,args,detail\nEnd,02,,\"\"\n")[0].detail, "");
    });

    test('detail・hover の列がなければ空とする', () => {
        assert.deepStrictEqual(parseCommandsCsv("args,opcode,name\n2,28,Wait\n"),
            [{ name: "Wait", opcode: "28", args: "2", detail: "", hover: "" }]);
    });

    // コンパイラの tests/test_api.py と同じ組み合わせ
    const badHeaders: [string, number, string][] = [
        ["Name,opcode,args,detail,hover\nWait,28,2,,\n", 1, "name"],
        ["name, opcode, args, detail, hover\nWait,28,2,,\n", 1, "opcode・args"],
        ["name,opcode,detail,hover\nWait,28,,\n", 1, "args"],
        ["# コメント\nWait,28,2,,\nEnd,02,,,\n", 2, "name・opcode・args"],            // 見出しの行を消した
        ["#name,opcode,args,detail,hover\nWait,28,2,,\n", 2, "name・opcode・args"],    // # を付けた
        ["Wait,28,2,,\nname,opcode,args,detail,hover\n", 1, "name・opcode・args"],    // 並べ替えた
        ["命令一覧\nname,opcode,args,detail,hover\n", 1, "name・opcode・args"],         // 題名の行を足した
    ];
    for (const [text, line, missing] of badHeaders) {
        test(`見出しの行が決まった形でなければ、見出しの行のエラーだけを出し、命令はなし: ${JSON.stringify(text)}`, () => {
            assert.deepStrictEqual(parseCommandsCsv(text), []);
            assert.deepStrictEqual(checkCommandsCsv(text), [{
                line, severity: "error",
                message: `見出しの行が決まった形ではありません (${missing} 列がありません)。` +
                    `name,opcode,args,detail,hover に戻してください`,
            }]);
        });
    }

    const QUOTE_ERROR = '引用符 " が閉じないまま行が終わっています。1行に1件を書き、値の中で改行しないでください ' +
        '(改行は \\n、値の中の " は "" と書きます)';
    // コンパイラの tests/test_api.py と同じ組み合わせ。続きの行も、引用符の数が奇数なら同じエラーになる
    const unclosedQuotes: [string, string, number[]][] = [
        ["値の中で改行した", 'Wait,28,2,ウェイト,"**Wait**\n待つ"\nEnd,02,,終了,\n', [2, 3]],
        ["続きの行が # で始まる", 'Wait,28,2,ウェイト,"**Wait**\n# 注意"\nEnd,02,,終了,\nGoto,05,A,,\n', [2]],
        ["続きの行が空行", 'Wait,28,2,ウェイト,"**Wait**\n\n待つ"\nEnd,02,,終了,\n', [2, 4]],
        ["続きの行が , を含む", 'Wait,28,2,ウェイト,"**Wait**\nnn,フレーム"\nEnd,02,,終了,\n', [2, 3]],
        ["値の中の \" を \"\" と書いていない", '# コメント\nEnd,02,,終了,\nWait,28,2,"ウェ"イト",\n', [4]],
    ];
    for (const [title, body, lines] of unclosedQuotes) {
        test(`引用符が閉じないまま終わる行はエラーで、命令はなし: ${title}`, () => {
            const text = "name,opcode,args,detail,hover\n" + body;
            assert.deepStrictEqual(parseCommandsCsv(text), []);
            assert.deepStrictEqual(checkCommandsCsv(text),
                lines.map(line => ({ line, severity: "error", message: QUOTE_ERROR })));
        });
    }

    test('値の中の改行は、見出しの行の誤りより先に調べる。"" とコメントの中の " は閉じていなくてよい', () => {
        assert.deepStrictEqual(checkCommandsCsv('Name,opcode,args,detail,hover\nEnd,02,,,\nWait,28,2,,"a\n')
            .map(p => [p.line, p.message === QUOTE_ERROR]), [[3, true]]);
        const text = 'name,opcode,args,detail,hover\n# "コメント\nWait,28,2,"""待つ""","**Wait**, ""a"""\n';
        assert.deepStrictEqual(checkCommandsCsv(text), []);
        assert.deepStrictEqual(parseCommandsCsv(text).map(r => [r.detail, r.hover]), [['"待つ"', '**Wait**, "a"']]);
    });

    test('見出しの行がなければ 1 行目のエラー', () => {
        assert.deepStrictEqual(checkCommandsCsv("# コメントだけ\n\n"), [{
            line: 1, severity: "error",
            message: "見出しの行がありません。最初の行に name,opcode,args,detail,hover を書いてください",
        }]);
    });

    test('compiler の commands.csv をすべて読める (隣のフォルダにあるとき)', function () {
        const csvPath = path.join(__dirname, "..", "..", "..", "gen3-script-compiler", "data", "commands.csv");
        if (!fs.existsSync(csvPath)) {
            this.skip();
        }
        const rows = parseCommandsCsv(fs.readFileSync(csvPath, "utf8"));
        const names = rows.map(r => r.name);
        assert.ok(rows.length > 200);
        for (const name of ["#Static", "#Org", "#Text", "#Thumb", "Wait", "End"]) {
            assert.ok(names.includes(name), name);
        }
        assert.ok(rows.every(r => r.hover !== undefined && r.detail !== undefined));
        // hover の改行は \n (前の書き方 \\n は \n という文字の表示になる)
        assert.deepStrictEqual(rows.filter(r => r.hover.includes("\\\\n")).map(r => r.name), []);
    });
});

suite('checkCommandsCsv (commands.csv の書き誤り)', () => {
    /** エラーと警告を、出力パネルに出す形 (行番号付き) で分ける */
    const split = (text: string) => {
        const problems = checkCommandsCsv(text);
        return {
            errors: problems.filter(p => p.severity === "error").map(p => formatCsvProblem(p)),
            warnings: problems.filter(p => p.severity === "warning").map(p => formatCsvProblem(p)),
        };
    };
    const check = (body: string) => split("name,opcode,args,detail,hover\r\n" + body);
    /** 同じ opcode の警告だけ (解析できない args の行には、args の警告も出るため) */
    const sameOpcode = (warnings: string[]) => warnings.filter(w => w.includes("opcode ("));

    // [先の行, 後の行] (name,opcode,args)。コンパイラの tests/test_api.py と同じ組み合わせ
    const sameArgs: [string, string][] = [
        ["Wait,28,2", "Delay,28,2"],                  // 同じ書き方
        ["Wait,28,2", "Delay,0x28,2"],                // opcode の書き方だけが違う
        ["Msg,0F,{00}A", "Msg2,0f,{00}A"],
        ["Cmd,30,{0f}1", "Cmd2,30,{0F}1"],            // 固定バイトの大文字小文字
        ["Cmd,30,{0F}{01}A", "Cmd2,30,{0F01}A"],      // 固定バイトの区切り方
        ["Cmd,30,{0F 01}A", "Cmd2,30,{0F}{01}A"],     // 固定バイトの中の空白
        ["Cmd,30,", "Cmd2,30,"],                       // 引数なし
        ["Cmd,30,1(2A)", "Cmd2,30, 1 ( 2　A ) "],      // 空白 (全角スペースを含む) は無視する
        ["Cmd,30,Q", "Cmd2,30, Q "],                   // 解析できない仕様は空白を除いた文字列で比べる
        ["Cmd,30,QR", "Cmd2,30,Q R"],
    ];
    for (const [first, alias] of sameArgs) {
        test(`同じ opcode で args の意味が同じなら何も出さない: ${first} / ${alias}`, () => {
            const result = check(`${first},,\n${alias},,\n`);
            assert.deepStrictEqual([result.errors, sameOpcode(result.warnings)], [[], []]);
        });
    }

    const differentArgs: [string, string][] = [
        ["AAAA", "AAA"],        // 数
        ["1", "2"],             // 大きさ
        ["A", "V"],             // 型 (大きさは同じ)
        ["A", "F"],
        ["(1)(1)", "(11)"],     // 省略できる単位
        ["1(1)", "11"],         // 省略できるかどうか
        ["", "1"],              // 引数のあるなし
        ["{00}1", "{01}1"],     // 固定バイト
        ["{00}1", "1{00}"],     // 固定バイトの位置
        ["1", "Q"],             // 片方が解析できない
    ];
    for (const [firstArgs, aliasArgs] of differentArgs) {
        test(`同じ opcode で args が違えば警告する: ${firstArgs || "(なし)"} / ${aliasArgs}`, () => {
            const result = check(`Cmd,74,${firstArgs},,\nAlias,74,${aliasArgs},,\n`);
            assert.deepStrictEqual({ errors: result.errors, warnings: sameOpcode(result.warnings) }, {
                errors: [],
                warnings: [`commands.csv の 3 行目: Alias は 2 行目の Cmd と opcode (0x74) が同じで、` +
                    `args が違います (${aliasArgs} と ${firstArgs})。逆コンパイルでは Cmd を使います`],
            });
        });
    }

    // [先の行の detail, 後の行の detail]。コンパイラの tests/test_api.py と同じ組み合わせ
    const differentGames: [string, string][] = [
        ["[Em]回転床", "[海外版FRLG]点字"],      // ゲームによって別の命令
        ["[RS]", "[EmFRLG][ふしぎなおくりもの]"],  // 先頭の [ ] だけを見る
        ["[RSEm]", "[FRLG?]"],
    ];
    for (const [firstDetail, aliasDetail] of differentGames) {
        test(`同じ opcode で args が違っても、印のゲームが重ならなければ何も出さない: ${firstDetail} / ${aliasDetail}`, () => {
            const result = check(`Cmd,D3,2,${firstDetail},\nAlias,D3,A,${aliasDetail},\n`);
            assert.deepStrictEqual([result.errors, sameOpcode(result.warnings)], [[], []]);
        });
    }

    const sameOrUnknownGames: [string, string][] = [
        ["[Em]", "[RSEm]"],               // ゲームが重なる
        ["[Em]", "点字"],                 // 片方に印がない
        ["[Em]", "[ふしぎなおくりもの]"],  // 印にゲームの名前がない
        ["説明[Em]", "[FRLG]"],            // 先頭にない
    ];
    for (const [firstDetail, aliasDetail] of sameOrUnknownGames) {
        test(`同じ opcode で args が違い、印のゲームが重なるか分からなければ警告する: ${firstDetail} / ${aliasDetail}`, () => {
            const result = check(`Cmd,D3,2,${firstDetail},\nAlias,D3,A,${aliasDetail},\n`);
            assert.strictEqual(sameOpcode(result.warnings).length, 1);
        });
    }

    test('行番号はファイルの行 (コメント・空行も数える)。3つ以上でも先の行と比べる', () => {
        const result = check([
            "# コメント",
            "",
            "\"#Org\",,,,",
            "Cmd,74,AAAA,,",        // 5 行目
            "Same,74,AAAA,,",       // 6 行目 (同じ引数なので警告しない)
            "# コメント",
            "Other,75,1,,",
            "Alias,74,AAA,,",       // 9 行目
            "Alias2,74,1,,",        // 10 行目
        ].join("\r\n"));
        assert.deepStrictEqual(result.errors, []);
        assert.deepStrictEqual(result.warnings.map(w => /(\d+) 行目: .* (\d+) 行目の (\w+)/.exec(w)!.slice(1)),
            [["9", "5", "Cmd"], ["10", "5", "Cmd"]]);
    });

    test('opcode のない行 (# の命令・複合命令) は名前が違えば何も出さない', () => {
        assert.deepStrictEqual(check("\"#Org\",,,,\n\"#Raw\",,,,\n'A,,{0F00}A,,\n'B,,{0F00}A{09}1,,\n"),
            { errors: [], warnings: [] });
    });

    const sameNames: [string, string][] = [
        ["Wait,28,2,,\nWait,28,2,,\n",
            "commands.csv の 3 行目: 命令名 Wait は 2 行目の Wait と同じです"],
        // 大文字小文字だけが違う
        ["Wait,28,2,,\n# x\nWAIT,29,1,,\n",
            "commands.csv の 4 行目: 命令名 WAIT は 2 行目の Wait と同じです (大文字と小文字は区別しません)"],
        // opcode も引数も違う
        ["Wait,28,2,,\nOther,30,,,\nWait,31,4,,\n",
            "commands.csv の 4 行目: 命令名 Wait は 2 行目の Wait と同じです"],
        // # の命令・opcode のない複合命令
        ["\"#Org\",,,,\n\"#org\",,,,\n",
            "commands.csv の 3 行目: 命令名 #org は 2 行目の #Org と同じです (大文字と小文字は区別しません)"],
        ["'Msg,,{0F00}A,,\n'Msg,,{0F00}A{09}1,,\n",
            "commands.csv の 3 行目: 命令名 'Msg は 2 行目の 'Msg と同じです"],
    ];
    for (const [body, message] of sameNames) {
        test(`同じ名前の行はエラー: ${message}`, () => {
            assert.deepStrictEqual(check(body),
                { errors: [message + "。この命令を使うとコンパイラはエラーで止まります"], warnings: [] });
        });
    }

    test('行番号と重大度を「問題」パネル用に返す (同じ名前の行の書き誤りも警告する)', () => {
        assert.deepStrictEqual(checkCommandsCsv(
            "name,opcode,args,detail,hover\nWait,28,2,,\n# x\nW ait,28,2,,\nwait,29,1X,,\n"), [
            { line: 4, severity: "warning", message: "命令名「W ait」に空白があります。スクリプトでは使えません" },
            { line: 5, severity: "warning",
                message: "wait の args 列 (1X) を読めません。この命令を使うとコンパイラはエラーで止まります" },
            { line: 5, severity: "error", message: "命令名 wait は 2 行目の Wait と同じです (大文字と小文字は区別しません)。" +
                "この命令を使うとコンパイラはエラーで止まります" },
        ]);
    });

    test('同じ名前の行は opcode の比較に使わない。3つ目もエラー', () => {
        // 2 行目の Wait (28) と 3 行目の Wait (28, 引数違い) は名前のエラーだけ。4 行目は 3 行目ではなく 2 行目と比べる
        const result = check("Wait,28,2,,\nWait,28,1,,\nwait,28,4,,\nDelay,28,2,,\n");
        assert.deepStrictEqual(result.errors.map(e => /(\d+) 行目/.exec(e)![1]), ["3", "4"]);
        assert.deepStrictEqual(result.warnings, []);
    });

    // コンパイラの tests/test_api.py と同じ組み合わせ
    for (const args of ["1X", "a", "(12", "(1X)", "{0F", "{0G}1", "{ABC}1", "{}1"]) {
        test(`args 列を読めない行を警告する: ${args}`, () => {
            assert.deepStrictEqual(check(`# コメント\nWait,28,2,,\nBad,F1,${args},,\n`), {
                errors: [],
                warnings: [`commands.csv の 4 行目: Bad の args 列 (${args}) を読めません。` +
                    `この命令を使うとコンパイラはエラーで止まります`],
            });
        });
    }

    test('# の命令の args 列は調べない', () => {
        assert.deepStrictEqual(check('"#Org",,XYZ,,\n'), { errors: [], warnings: [] });
    });

    for (const name of ["Foo ", " Foo", "Foo Bar", "Foo　Bar", "Foo\tBar"]) {
        test(`命令名の空白を警告する: ${JSON.stringify(name)}`, () => {
            assert.deepStrictEqual(check(`"${name}",F0,,,\n`), {
                errors: [],
                warnings: [`commands.csv の 2 行目: 命令名「${name}」に空白があります。スクリプトでは使えません`],
            });
        });
    }

    const extraColumns: [string, boolean][] = [
        ["Hv,F4,1,説明,**Hv** a, b", true],           // , を " で囲み忘れた
        ["Hv,F4,1,説明,\"**Hv** a, b\"", false],
        ["Hv,F4,1,説明,**Hv**,,", false],             // 余った列が空なら警告しない
        ["Hv,F4,1,説明,**Hv**,  ", false],
        ["Hv,F4", false],                             // 列が足りないのはよい
    ];
    for (const [row, warned] of extraColumns) {
        test(`見出しより多い列 (値があるもの) を警告する: ${row}`, () => {
            assert.deepStrictEqual(check(row + "\n").warnings, warned
                ? ["commands.csv の 2 行目: Hv は見出しより列が多く、余った値は使われません (, を含む値は \" で囲みます)"]
                : []);
        });
    }

    test('1行に複数の誤りがあれば、すべて出す。同じ opcode の警告とも並ぶ', () => {
        const result = check("Wait,28,2,,\nW ait,28,1X,説明,a,b\n");
        assert.ok(result.warnings.every(w => w.startsWith("commands.csv の 3 行目: ")), result.warnings.join("\n"));
        const kinds = ["空白", "列が多く", "読めません", "opcode ("];
        assert.deepStrictEqual(result.warnings.map(w => kinds.find(k => w.includes(k))), kinds);
    });

    test('compiler の commands.csv には重複も書き誤りもない (隣のフォルダにあるとき)', function () {
        const csvPath = path.join(__dirname, "..", "..", "..", "gen3-script-compiler", "data", "commands.csv");
        if (!fs.existsSync(csvPath)) {
            this.skip();
        }
        assert.deepStrictEqual(checkCommandsCsv(fs.readFileSync(csvPath, "utf8")), []);
    });
});

suite('hoverToMarkdown (CSV の hover 列の改行)', () => {
    // 左が CSV に書いた値 (TypeScript の文字列なので \ は \\ と書いている)
    const cases: [string, string, string][] = [
        ["改行1つは行末の \\ (Markdown の強制改行)", "**Wait** [nn]\\n待つ", "**Wait** [nn]\\\n待つ"],
        ["続けた改行は段落の区切り", "上\\n\\n下", "上\n\n下"],
        ["3つ以上でも段落の区切り1つ", "上\\n\\n\\n下", "上\n\n下"],
        ["\\\\ は Markdown の \\ の表示のまま残し、\\\\n は改行にしない", "a\\\\nb", "a\\\\nb"],
        ["\\\\ の後ろの \\n は改行", "a\\\\\\nb", "a\\\\\\\nb"],
        ["Markdown のエスケープはそのまま", "\\*強調しない\\*", "\\*強調しない\\*"],
        ["コードの中でも改行にする", "`a\\nb`", "`a\\\nb`"],
        ["\\n 以外の \\ はそのまま", "`\\/\\/` と書く", "`\\/\\/` と書く"],
        ["末尾の改行は捨てる。末尾の \\ は残す", "a\\n", "a"],
        ["末尾の \\ は残す", "a\\", "a\\"],
        ["改行なし", "**End**", "**End**"],
    ];
    for (const [title, hover, markdown] of cases) {
        test(title, () => {
            assert.strictEqual(hoverToMarkdown(hover), markdown);
        });
    }
});

suite('parseCharTableCsv / tableEntryAt (文字表・点字表)', () => {
    test('name,opcode,detail,hover の形式を読む。列は見出しの名前で探す。文字のスペースは残す', () => {
        const rows = parseCharTableCsv([
            "﻿opcode,name,detail,hover",
            "#コメント",
            "01,あ,,",
            "FD 01,[Player],プレイヤー名,\"**[Player]**\\\\nプレイヤー名を表示する\"",
            "00,\" \",,",
        ].join("\r\n"))!;
        assert.deepStrictEqual(rows.map(r => [r.name, r.opcode]), [["あ", "01"], ["[Player]", "FD 01"], [" ", "00"]]);
        assert.strictEqual(rows[1].detail, "プレイヤー名");
    });

    test('前の形式 (16進,文字) は null で、見出しの誤りにはしない', () => {
        for (const text of ["#code,character\n01,あ\nFD 01,[Player]\n", "FD 01,[Player]\n"]) {
            assert.strictEqual(parseCharTableCsv(text), null);
            assert.deepStrictEqual(checkCharTableCsv(text), []);
        }
    });

    test('detail・hover の列がなければ空とする。正しい見出しは誤りにしない', () => {
        const text = "name,opcode\nあ,01\n";
        assert.deepStrictEqual(parseCharTableCsv(text), [{ name: "あ", opcode: "01", detail: "", hover: "" }]);
        assert.deepStrictEqual(checkCharTableCsv(text), []);
        assert.deepStrictEqual(checkCharTableCsv(" name , opcode \nあ,01\n"), []);   // コンパイラと同じく空白は除く
    });

    // コンパイラの tests/test_api.py と同じ組み合わせ
    const badTableHeaders: [string, string][] = [
        ["name,detail,hover", "opcode"],
        ["Name,opcode,detail,hover", "name"],        // 前の形式として読まない
        ["文字表,,,", "name・opcode"],                // 上に題名の行を足した
        ["あ,01,,", "name・opcode"],                  // 見出しの行を消した
    ];
    for (const [header, missing] of badTableHeaders) {
        test(`見出しの行が決まった形でなければエラーで、表は null: ${header}`, () => {
            const text = `# コメント\n\n${header}\nい,02,,\n`;
            assert.strictEqual(parseCharTableCsv(text), null);
            const [problem] = checkCharTableCsv(text);
            assert.deepStrictEqual(checkCharTableCsv(text), [{
                line: 3, severity: "error",
                message: `見出しの行が決まった形ではありません (${missing} 列がありません)。name,opcode,detail,hover に戻してください`,
            }]);
            assert.ok(formatCsvProblem(problem, "character_j.csv").startsWith("character_j.csv の 3 行目: "));
        });
    }

    test('見出しの行がない表はエラー', () => {
        assert.strictEqual(parseCharTableCsv("#コメントだけ\n"), null);
        assert.strictEqual(checkCharTableCsv("#コメントだけ\n")[0].message,
            "見出しの行がありません。最初の行に name,opcode,detail,hover を書いてください");
    });

    test('値の中で改行した表はエラーで、表は null (見出しの誤りより先に、すべての行を出す)', () => {
        const text = 'Name,opcode,detail,hover\n# "コメント\nあ,01,,"**あ**\n説明"\n"""",02,,\n';
        assert.strictEqual(parseCharTableCsv(text), null);
        assert.deepStrictEqual(checkCharTableCsv(text).map(p => [p.line, p.severity]), [[3, "error"], [4, "error"]]);
    });

    test('カーソルの位置にある、hover のある文字を返す (重なるときは長いほう)', () => {
        const entries: CommandDef[] = [
            { name: "\\n", hover: "改行" }, { name: "[Player]", hover: "プレイヤー名" },
            { name: "あ", hover: "" }, { name: "[", hover: "かっこ" },
        ];
        const line = "あ[Player]\\n";
        assert.strictEqual(tableEntryAt(line, 0, entries), undefined);          // hover のない文字
        assert.strictEqual(tableEntryAt(line, 1, entries)?.name, "[Player]");   // [ より長い [Player]
        assert.strictEqual(tableEntryAt(line, 8, entries)?.name, "[Player]");
        assert.strictEqual(tableEntryAt(line, 9, entries)?.name, "\\n");
        assert.strictEqual(tableEntryAt(line, 11, entries), undefined);         // 行末
    });

    test('compiler の文字表・点字表をすべて読める (隣のフォルダにあるとき)', function () {
        const dataDir = path.join(__dirname, "..", "..", "..", "gen3-script-compiler", "data");
        if (!fs.existsSync(path.join(dataDir, "braille_j.csv"))) {
            this.skip();
        }
        const read = (file: string) => parseCharTableCsv(fs.readFileSync(path.join(dataDir, file), "utf8"))!;
        const detailOf = (rows: CommandDef[], name: string) => rows.find(r => r.name === name)?.detail;
        const text = read("character_j.csv");
        const braille = read("braille_j.csv");
        assert.ok(text.length > 300 && braille.length > 300);
        for (const name of ["[Player]", "[Rival]", "[Text00]", "[カーソル]", "\\l", "\\p", "\\n"]) {
            assert.ok(detailOf(text, name), name);
        }
        for (const name of ["[数符]", "[つなぎ符]", "[外字符]", "[大文字符]", "[二重大文字符]", "[外国語引用符(開)]"]) {
            assert.ok(detailOf(braille, name), name);
        }
        for (const name of ["[濁点]", "[半濁点]", "[小数点(.)]", "[位取り点(,)]", "、", "!"]) {
            assert.ok(detailOf(braille, name)?.startsWith("（非推奨）"), name);
        }
        assert.strictEqual(detailOf(text, "あ"), "");   // 普通の文字は補完に出さない
        assert.ok(braille.some(r => r.name === " " && r.opcode === "00"));
    });
});

suite('checkDeprecated (説明に（非推奨）とある命令・文字・点字)', () => {
    const def = (name: string, detail = ""): CommandDef => ({ name, detail });
    const commands = [def("Wait", "ウェイト"), def("OldCmd", "（非推奨）古い命令"), def("#Text"), def("#EndText")];
    const tables: CharTables = {
        text: [def("あ"), def("[Old]", "（非推奨）"), def("[Old]x", "長い名前"), def("/")],
        braille: [def("あ"), def("、", "（非推奨）読点"), def("[濁点]", "（非推奨）濁点"), def("[数符]", "数符")],
    };
    const check = (doc: string[]) =>
        checkDeprecated(doc, parseLines(doc), commands, tables).map(p => `${p.line}:${p.start}-${p.end} ${p.message}`);

    test('命令の行の先頭の命令 (大文字と小文字を区別しない)。引数やコメントは見ない', () => {
        assert.deepStrictEqual(check(["  oldcmd 1", "Wait OldCmd", "Wait // OldCmd"]),
            ["0:2-8 OldCmd は非推奨の命令です (古い命令)"]);
    });

    test('#Text / #Braille の中の文字と点字。ブロックごとの表で、最長一致で区切る', () => {
        assert.deepStrictEqual(check(["#Text", "あ[Old][Old]x、", "#EndText", "#Braille", "[数符]、[濁点]", "#EndBraille"]), [
            "1:1-6 \"[Old]\" は非推奨の文字です",
            "4:4-5 \"、\" は非推奨の点字です (読点)",
            "4:5-9 \"[濁点]\" は非推奨の点字です (濁点)",
        ]);
    });

    test('\\xAB・{ABCD}・\\/ の中と、行頭が // の行、#Thumb の中は見ない', () => {
        assert.deepStrictEqual(check([
            "#Text", "{5B 4F}\\x5B\\/[Old]", "// [Old]", "#EndText", "#Thumb", "    OldCmd", "#EndThumb",
        ]), ["1:13-18 \"[Old]\" は非推奨の文字です"]);
    });
});

suite('debounceByKey (A2: 文書ごとの debounce)', () => {
    test('別のキーの呼び出しで取り消されない', async () => {
        const called: string[] = [];
        const run = debounceByKey((doc: string) => called.push(doc), 20, doc => doc);
        run("a.g3s");
        run("b.g3s");
        await new Promise(resolve => setTimeout(resolve, 60));
        assert.deepStrictEqual(called.sort(), ["a.g3s", "b.g3s"]);
    });

    test('同じキーは最後の1回だけ', async () => {
        const called: number[] = [];
        const run = debounceByKey((n: number) => called.push(n), 20, () => "a.g3s");
        run(1);
        run(2);
        run(3);
        await new Promise(resolve => setTimeout(resolve, 60));
        assert.deepStrictEqual(called, [3]);
    });
});

suite('completionPlace / completionCommands (2-7: ブロック内の補完)', () => {
    const doc = [
        "Wait 60 // c",        // 0
        "#Text // c",          // 1
        "あい // う",          // 2
        "  // メモ",           // 3
        "#EndText",            // 4
        "#Braille",            // 5
        "",                    // 6
        "#EndBraille",         // 7
        "#Thumb NoFF",         // 8
        "    bx lr",           // 9
        "#EndThumb",           // 10
    ];
    const cmd = (name: string, detail = ""): CommandDef => ({ name, detail });
    const commands = [
        cmd("#Text"), cmd("#EndText"), cmd("#EndBraille"), cmd("#EndThumb"), cmd("Wait", "ウェイト"),
    ];
    // detail が空の行 (あ・ろ) は補完に出さない
    const tables: CharTables = {
        text: [cmd("あ"), cmd("[Player]", "プレイヤー名"), cmd("\\n", "改行")],
        braille: [cmd("ろ"), cmd("[数符]", "数符"), cmd("[濁点]", "（非推奨）濁点")],
    };
    const names = (line: number, character = 0) =>
        completionCommands(commands, completionPlace(doc, line, character), tables).map(c => c.name);

    test('命令の行は命令だけ (文字表・点字表の文字は出さない)。// より後ろは出さない', () => {
        assert.deepStrictEqual(names(0, 3), ["#Text", "#EndText", "#EndBraille", "#EndThumb", "Wait"]);
        assert.deepStrictEqual(names(0, 10), []);
        assert.deepStrictEqual(names(1, 3), names(0, 3));     // ブロックの開始の行も命令の行
        assert.deepStrictEqual(names(1, 8), []);
        assert.deepStrictEqual(names(4, 3), names(0, 3));     // 終了の行も
    });

    test('#Text の中は #EndText と、文字表の detail のある文字だけ。行の途中の // は文字なので出す', () => {
        assert.deepStrictEqual(names(2, 0), ["#EndText", "[Player]", "\\n"]);
        assert.deepStrictEqual(names(2, 7), ["#EndText", "[Player]", "\\n"]);
    });

    test('#Text の中の、行頭が // の行 (コメント) では出さない', () => {
        assert.deepStrictEqual(names(3, 5), []);
    });

    test('#Braille の中は #EndBraille と、点字表の detail のある文字だけ (非推奨も出す)', () => {
        assert.deepStrictEqual(names(6), ["#EndBraille", "[数符]", "[濁点]"]);
    });

    test('#Thumb の中は #EndThumb だけ', () => {
        assert.deepStrictEqual(names(9, 4), ["#EndThumb"]);
    });

    test('同じ名前の命令は先の行だけを出す (大文字と小文字は区別しない。ブロックを閉じる命令も)', () => {
        const dup = [...commands, cmd("WAIT", "重複"), cmd("#endtext", "重複"), cmd("Wait", "重複")];
        const items = (line: number, character = 0) =>
            completionCommands(dup, completionPlace(doc, line, character), tables).map(c => `${c.name}:${c.detail}`);
        assert.deepStrictEqual(items(0, 3), ["#Text:", "#EndText:", "#EndBraille:", "#EndThumb:", "Wait:ウェイト"]);
        assert.deepStrictEqual(items(2, 0), ["#EndText:", "[Player]:プレイヤー名", "\\n:改行"]);
    });

    test('終了の命令は大文字と小文字を区別しない', () => {
        assert.deepStrictEqual(
            completionCommands([cmd("#ENDTEXT"), cmd("Wait")], completionPlace(["#Text", ""], 1, 0)).map(c => c.name),
            ["#ENDTEXT"]);
    });
});

suite('構文定義 (A3: 数値の色・2-7: #Thumb の色)', () => {
    const grammar = JSON.parse(fs.readFileSync(
        path.join(__dirname, "..", "..", "syntaxes", "gen3script.tmLanguage.json"), "utf8"));
    // tmLanguage (Oniguruma) の (?i) を JavaScript の i フラグに置き換えて試す
    const toRegExp = (source: string) =>
        source.startsWith("(?i)") ? new RegExp(source.slice(4), "gi") : new RegExp(source, "g");
    const numberPattern = grammar.patterns.find((p: any) => p.name === "constant.numeric.hex.gen3script");
    const rawPattern = grammar.patterns.find((p: any) => p.captures?.["2"]);

    const numbers = (line: string) => [...line.matchAll(toRegExp(numberPattern.match))].map(m => m[0]);

    test('英単語 (End・Face・Add・BEEF) は数値にしない', () => {
        assert.deepStrictEqual(numbers("End Face Add BEEF"), []);
    });

    test('0x 付きの16進と10進は数値', () => {
        assert.deepStrictEqual(numbers("Wait 60 // x"), ["60"]);
        assert.deepStrictEqual(numbers("SetVar 0x4001 0xFF"), ["0x4001", "0xFF"]);
    });

    test('ラベル名の中の数字は数値にしない', () => {
        assert.deepStrictEqual(numbers("Goto @label1"), []);
    });

    test('#Raw の引数は 0x なしでも数値', () => {
        const m = toRegExp(rawPattern.match).exec("  #Raw 12AB34 cd // c");
        assert.ok(m);
        assert.strictEqual(m![2].trim(), "12AB34 cd");
    });

    const repo = grammar.repository;

    test('#Thumb 〜 #EndThumb: オプションと行末の // を除いて判定する (コンパイラと同じ)', () => {
        const begin = toRegExp(repo.thumbBlock.begin);
        const end = toRegExp(repo.thumbBlock.end);
        const beginMatch = (line: string) => { begin.lastIndex = 0; return begin.exec(line)?.[0] ?? null; };
        const isEnd = (line: string) => { end.lastIndex = 0; return end.test(line); };
        assert.strictEqual(beginMatch("#Thumb"), "#Thumb");
        assert.strictEqual(beginMatch("  #thumb NoFF // c"), "  #thumb NoFF ");   // // からは外側のコメント
        assert.strictEqual(beginMatch("#ThumbX"), null);
        assert.ok(isEnd("#EndThumb") && isEnd("  #endthumb // c"));
        assert.ok(!isEnd("#EndThumbX") && !isEnd("#EndThumb x"));
    });

    test('#Text / #Braille: 開始は命令だけの行。中の #Thumb は命令として扱わない', () => {
        const begin = toRegExp(repo.textBlock.begin);
        const isBegin = (line: string) => { begin.lastIndex = 0; return begin.test(line); };
        assert.ok(isBegin("#Text") && isBegin("#braille // c"));
        assert.ok(!isBegin("#Text x") && !isBegin("#TextX"));
        // 終了は開始と同じ種類 (\1) だけ
        assert.strictEqual(repo.textBlock.end, "(?i)^\\s*#end\\1\\s*(?=//|$)");
        assert.deepStrictEqual(grammar.patterns.slice(0, 2), [{ include: "#textBlock" }, { include: "#thumbBlock" }]);
    });

    test('#Thumb の中: コメントは @ と //、レジスタ、数値 (r0 の 0 や英単語の中は数値にしない)', () => {
        const pattern = (name: string) => repo.thumbStatement.patterns.find((p: any) => p.name === name);
        const all = (name: string, line: string) =>
            [...line.matchAll(toRegExp(pattern(name).match))].map(m => m[0]);
        assert.deepStrictEqual(all("comment.line.thumb.gen3script", "bx lr @ c"), ["@ c"]);
        assert.deepStrictEqual(all("comment.line.thumb.gen3script", "bx lr // c"), ["// c"]);
        assert.deepStrictEqual(all("variable.language.register.thumb.gen3script", "add r12, SP, r16"), ["r12", "SP"]);
        assert.deepStrictEqual(all("constant.numeric.thumb.gen3script", "movs r0, #1 ; ldr r1, =0x0200 ; b x2"),
            ["1", "0x0200"]);
        assert.deepStrictEqual(all("constant.numeric.thumb.gen3script", "adds r1, #-2"), ["-2"]);
    });

    test('#Thumb の中: 文の先頭の命令・疑似命令と、ラベルの定義', () => {
        const [label, statement] = repo.thumbStatement.patterns
            .filter((p: any) => p.captures && (p.captures["1"].name.includes("label") || p.captures["2"]));
        const firstWords = (line: string) => [...line.matchAll(toRegExp(statement.match))].map(m => m[1] ?? m[2]);
        assert.deepStrictEqual(firstWords("    movs r1, #1 ; adds r1, r1, r2"), ["movs", "adds"]);
        assert.deepStrictEqual(firstWords(".word 0x1234"), [".word"]);
        assert.deepStrictEqual(firstWords("loop: push {lr}"), ["loop", "push"]);   // ラベルの規則が先に一致する
        assert.deepStrictEqual([...("loop: push {lr}").matchAll(toRegExp(label.match))].map(m => m[1]), ["loop"]);
    });
});

suite('formatLines (整形)', () => {
    const DEFS: CommandDef[] = ["#Static", "#Org", "#Raw", "#Text", "#EndText", "#Braille", "#EndBraille", "#Thumb", "#EndThumb",
        "Lock", "FacePlayer", "MsgBox", "CheckFlag", "If", "CallAsm", "Release", "End", "Wait", "SetVirtualAddress"]
        .map(name => ({ name }));
    const fmt = (lines: string[], options: Partial<FormatOptions> = {}) =>
        formatLines(lines, DEFS, { commandCase: "csv", hexCase: "upper", alignComments: true, ...options });

    test('行頭・行末の空白を消し、命令名と # の命令を CSV の書き方にする', () => {
        assert.deepStrictEqual(fmt(["  #static 0x08800000  ", "\t#org @main", "  msgbox   @main   0x06 ", "   // メモ  "]),
            ["#Static 0x08800000", "#Org @main", "MsgBox @main 0x06", "// メモ"]);
    });

    test('commandCase: lower はすべて小文字 (#Thumb のオプションも)', () => {
        assert.deepStrictEqual(fmt(["#Org @a", "MsgBox @a 0x06", "#Thumb NOFF", "#EndThumb"], { commandCase: "lower" }),
            ["#org @a", "msgbox @a 0x06", "#thumb noff", "#endthumb"]);
        assert.deepStrictEqual(fmt(["#thumb noff noalign", "#endthumb"]), ["#Thumb NoFF NoAlign", "#EndThumb"]);
    });

    test('commandCase: lowerCamel は先頭だけ小文字 (# の命令と #Thumb のオプションも)', () => {
        assert.deepStrictEqual(
            fmt(["#ORG @a", "msgbox @a 0x06", "SETVIRTUALADDRESS 0x02000000", "#thumb noff noalign", "#endthumb"], { commandCase: "lowerCamel" }),
            ["#org @a", "msgBox @a 0x06", "setVirtualAddress 0x02000000", "#thumb noFF noAlign", "#endThumb"]);
    });

    test('commandCase: preserve は書いたまま (空白などはほかと同じく直す)', () => {
        assert.deepStrictEqual(
            fmt(["  #ORG   @a", "msgBox  @a   0x06", "MSGBOX @a 0x06", "#thumb NOFF", "#EndThumb"], { commandCase: "preserve" }),
            ["#ORG @a", "msgBox @a 0x06", "MSGBOX @a 0x06", "#thumb NOFF", "#EndThumb"]);
    });

    test('CSV にない命令は名前を書いたままにし、空白だけ直す', () => {
        assert.deepStrictEqual(fmt(["  unknownCmd   0x3c  "]), ["unknownCmd   0x3c"]);
    });

    test('ラベルの参照を定義の書き方にそろえる (定義のないラベルはそのまま)', () => {
        assert.deepStrictEqual(fmt(["#Org @Main", "If 0x01 @MAIN", "CallAsm (@main + 4)", "If 0x01 @Nowhere", "#Org @MAIN"]),
            ["#Org @Main", "If 0x01 @Main", "CallAsm (@Main + 4)", "If 0x01 @Nowhere", "#Org @MAIN"]);
    });

    test('式: ( ) の中の演算子の前後に空白1つ。括弧の外・単項・書き誤りは詰めたまま', () => {
        assert.deepStrictEqual(fmt([
            "CallAsm ( @f+4 )",
            "SetVirtualAddress (0x02000061+@r-@m)",
            "Wait 2*30",
            "Wait (1+2)*3",
            "Wait (-1 - -2)",
            "Wait (1+",
            "Wait (1+))",
        ]), [
            "CallAsm (@f + 4)",
            "SetVirtualAddress (0x02000061 + @r - @m)",
            "Wait 2*30",
            "Wait (1 + 2)*3",
            "Wait (-1 - -2)",
            "Wait (1+",
            "Wait (1+))",
        ]);
    });

    test('# の命令の引数の式は書いたまま', () => {
        assert.deepStrictEqual(fmt(["#org 0x08000000+4"]), ["#Org 0x08000000+4"]);
    });

    test('hexCase: upper / lower / preserve と #Raw', () => {
        const lines = ["#Org 0x0800abcd", "MsgBox @a 0X3c", "Wait (0xff + 10)", "#raw 0aff 1", "#raw 0a ff12"];
        assert.deepStrictEqual(fmt(lines), ["#Org 0x0800ABCD", "MsgBox @a 0x3C", "Wait (0xFF + 10)", "#Raw 0aff 1", "#Raw 0A FF 12"]);
        assert.deepStrictEqual(fmt(lines, { hexCase: "lower" }),
            ["#Org 0x0800abcd", "MsgBox @a 0x3c", "Wait (0xff + 10)", "#Raw 0aff 1", "#Raw 0a ff 12"]);
        assert.deepStrictEqual(fmt(lines, { hexCase: "preserve" }),
            ["#Org 0x0800abcd", "MsgBox @a 0X3c", "Wait (0xff + 10)", "#Raw 0aff 1", "#Raw 0a ff 12"]);
    });

    test('行末のコメントを、空行で区切った段落ごとに揃える', () => {
        assert.deepStrictEqual(fmt([
            "Lock // a",
            "// コメントだけ",
            "FacePlayer   // b",
            "Release",
            "",
            "End // c",
        ]), [
            "Lock       // a",
            "// コメントだけ",
            "FacePlayer // b",
            "Release",
            "",
            "End // c",
        ]);
    });

    test('alignComments: false はコメントの前の空白を書いたまま (#Thumb の中も)', () => {
        assert.deepStrictEqual(fmt([
            "  lock   // a",
            "faceplayer // b",
            "release//c",
            "#Thumb",
            "push {lr}     @ d",
            "  bx lr @ e",
            "#EndThumb",
        ], { alignComments: false }), [
            "Lock   // a",
            "FacePlayer // b",
            "Release//c",
            "#Thumb",
            "    push {lr}     @ d",
            "    bx   lr @ e",
            "#EndThumb",
        ]);
    });

    test('#Text・#Braille の中身は触らず、段落の区切りにする', () => {
        const lines = [
            "#org @t // ラベル",
            "  #text   // 開始",
            "  前後の空白  ",
            "   // コメント  ",
            "#endtext // 終わり",
            "#Braille",
            " a ",
            "#EndBraille",
        ];
        assert.deepStrictEqual(fmt(lines), [
            "#Org @t // ラベル",
            "#Text   // 開始",
            "  前後の空白  ",
            "   // コメント  ",
            "#EndText // 終わり",
            "#Braille",
            " a ",
            "#EndBraille",
        ]);
    });

    test('#Thumb の中: 4文字下げ、命令名の後ろとコメントを揃える。ラベルは行頭', () => {
        assert.deepStrictEqual(fmt([
            "#Thumb",
            ".syntax unified @ 文法",
            "push {lr}",
            "  ldr r0, =0x020375d8 @ 変数",
            "movs r1, #1 // 1",
            "loop:",
            "  lits:   .word 0x1234",
            "",
            "@ コメントだけ",
            "pop {r0} ; bx r0",
            "bx r0",
            "#EndThumb",
        ]), [
            "#Thumb",
            "    .syntax unified      @ 文法",
            "    push {lr}",
            "    ldr  r0, =0x020375d8 @ 変数",
            "    movs r1, #1          // 1",
            "loop:",
            "lits: .word 0x1234",
            "",
            "    @ コメントだけ",
            "    pop {r0} ; bx r0",
            "    bx   r0",
            "#EndThumb",
        ]);
    });

    test('#Thumb の中の字下げはエディターの設定 (tabSize・insertSpaces)。タブはタブの位置までの幅で数えてコメントを揃える', () => {
        const lines = ["#Thumb", "push {lr} @ a", "lits: .word 1 @ b", "bx lr @ c", "#EndThumb"];
        assert.deepStrictEqual(fmt(lines, { tabSize: 4, insertSpaces: false }),
            ["#Thumb", "\tpush {lr} @ a", "lits: .word 1 @ b", "\tbx   lr   @ c", "#EndThumb"]);
        assert.deepStrictEqual(fmt(lines, { tabSize: 2, insertSpaces: true }),
            ["#Thumb", "  push {lr}   @ a", "lits: .word 1 @ b", "  bx   lr     @ c", "#EndThumb"]);
        // 2回整形しても同じ
        const tabbed = fmt(lines, { tabSize: 4, insertSpaces: false });
        assert.deepStrictEqual(fmt(tabbed, { tabSize: 4, insertSpaces: false }), tabbed);
    });

    test('空行は増減しない。2回整形しても同じ', () => {
        const lines = ["", "#Org @a", "", "", "  msgbox @a 0x6  // x", "end", ""];
        const once = fmt(lines);
        assert.strictEqual(once.length, lines.length);
        assert.deepStrictEqual(fmt(once), once);
    });

    test('trimTrailingBlankLines: 末尾の空行を除き、最後を改行1つにする', () => {
        assert.deepStrictEqual(trimTrailingBlankLines(["End", "", ""]), ["End", ""]);
        assert.deepStrictEqual(trimTrailingBlankLines(["End"]), ["End", ""]);
        assert.deepStrictEqual(trimTrailingBlankLines(["", ""]), [""]);
    });
});

suite('#Assert (配置の確認)', () => {
    const check = (doc: string[]) =>
        checkAsserts(parseLines(doc)).map(p => [p.line, p.start, p.end, p.message]);

    test('正しく書けていれば何も出さない (ラベルを含む条件はコンパイル時に確かめる)', () => {
        assert.deepStrictEqual(check([
            "#Static 0x08000000", "#Org @main",
            "#Assert @end - @main <= 995", "#Assert @end-@main!=0 // メモ", "#Assert (@end - @main) * 2 > 5",
            "#Assert @end >= 0x08000003", "#Assert @main < @end", "#Assert 3 == 3", "#assert 1 + 2 * 3 >= 7",
            "#Org @end",
        ]), []);
    });

    test('書き方の誤り', () => {
        assert.deepStrictEqual(check([
            "#Assert",
            "#Assert @a - @b",
            "#Assert @a = 1",
            "#Assert 1 < 2 < 3",
            "#Assert (1 + 2 == 3",
            "#Assert == 3",
            "#Assert   1 +  == 3",
        ]), [
            [0, 0, 7, "#Assert には条件を書きます (例: #Assert @end - @main <= 995)"],
            [1, 8, 15, "比較 (==・!=・<・<=・>・>=) がありません"],
            [2, 11, 12, "比べるときは == と書きます"],
            [3, 14, 15, "比較は1つだけ書けます"],
            [4, 8, 14, "式を読めません: ) がありません"],
            [5, 8, 10, "式を読めません: 値がありません"],
            [6, 10, 13, "式を読めません: 値がありません"],
        ]);
    });

    test('ラベルを含まない条件は、成り立たなければ error', () => {
        assert.deepStrictEqual(check(["#Assert 2 * 3 > 0x10", "#Assert 1 - 2 == 0"]), [
            [0, 8, 20, "条件が成り立ちません (左辺 6 (0x6)、右辺 16 (0x10))"],
            [1, 8, 18, "条件が成り立ちません (左辺 -1 (-0x1)、右辺 0 (0x0))"],
        ]);
    });

    test('#RamScript では、置かれる位置によらない比較だけ書ける (#RamScript の位置は問わない)', () => {
        const message = "#RamScript では、置かれる位置によらない比較 (@end - @main <= 995 のようなラベル同士の差や、" +
            "ラベル同士の比較) だけ書けます";
        assert.deepStrictEqual(check([
            "#Assert @end <= 995", "#RamScript", "#Assert @end - @main <= 995", "#Assert @main < @end",
            "#Assert @end - @main + @main > 0", "#Org @main", "#Org @end",
        ]), [
            [0, 8, 19, message],
            [4, 8, 32, message],
        ]);
    });

    test('条件の中のラベルは参照 (未定義・名前の誤り・定義へ移動・名前の一括変更)', () => {
        const doc = ["#Static 0x08000000", "#Org @Main", "#Assert @end-@main<=@nope", "#Assert @1a > 0", "#Org @end"];
        assert.deepStrictEqual(labels(doc).map(p => [p.line, p.start, p.end, p.severity]), [
            [3, 8, 11, "error"],    // 名前の誤り
            [2, 20, 25, "error"],   // 未定義
        ]);
        assert.deepStrictEqual(labelLocations(doc, "main").occurrences.map(t => [t.line, t.start, t.end]),
            [[1, 5, 10], [2, 13, 18]]);
        assert.deepStrictEqual(renameLabelEdits(doc, 2, 9, "fin"), [{ line: 2, start: 9, end: 12 }, { line: 4, start: 6, end: 9 }]);
    });

    test('#Assert は何も配置しないので、ラベルの先を決めるときは飛ばす', () => {
        const doc = ["#Static 0x08000000", "CallAsm @f", "#Org @f", "#Assert @f - @g == 0", "#Org @g", "#Assert 1 == 1",
            "#Thumb NoAlign", "bx lr", "#EndThumb"];
        // #Thumb の先なので、+1 しないという情報は出さない
        assert.deepStrictEqual(checkArgs(parseLines(doc), [{ name: "CallAsm", args: "F", detail: "" }]), []);
        assert.deepStrictEqual(labelSymbols(doc).map(s => [s.name, s.kind]), [["f", "thumb"], ["g", "thumb"]]);
        assert.deepStrictEqual(labelHoverAt(doc, 1, 9)!.lines, ["#Thumb NoAlign", "bx lr", "#EndThumb"]);
    });

    test('整形: 比較と演算子の前後に空白1つ (括弧の外も)。書き誤りがあれば空白だけ直す', () => {
        const defs: CommandDef[] = [{ name: "#Org" }, { name: "#Assert" }];
        const fmt = (lines: string[], options: Partial<FormatOptions> = {}) =>
            formatLines(lines, defs, { commandCase: "csv", hexCase: "upper", alignComments: true, ...options });
        assert.deepStrictEqual(fmt([
            "#Org @Main", "#assert @end-@MAIN<=0x3e3", "#Assert (@end-@main)*2>-4", "#Assert   @a  =  1",
            "#Assert 1<2<3", "#Assert", "#Org @end",
        ]), [
            "#Org @Main", "#Assert @end - @Main <= 0x3E3", "#Assert (@end - @Main) * 2 > -4", "#Assert @a = 1",
            "#Assert 1<2<3", "#Assert", "#Org @end",
        ]);
        assert.deepStrictEqual(fmt(["#Assert @a-@b==0x3e3"], { commandCase: "lower", hexCase: "lower" }),
            ["#assert @a - @b == 0x3e3"]);
    });
});

suite('フィールドエフェクトの表 (field_effects.csv)', () => {
    const CSV = [
        "name,value,args,detail,hover",
        "#コメント",
        "ExclamationMarkIcon,00,0=オブジェクトの番号;1=マップ番号;2=バンク番号,「！」のアイコン,",
        "PokecenterHeal,19,,ポケモンセンターの回復,",
        "HeartIcon,2E,0=オブジェクトの番号,[RSEm]ハートのアイコン,",
        "XIcon,2E,0=オブジェクトの番号,[FRLG]×のアイコン,補足\\n2行目",
        "",
    ].join("\r\n");
    const effects = parseFieldEffectCsv(CSV)!;
    const DEFS: CommandDef[] = [
        { name: "PlayAnimation", opcode: "9C", args: "2" },
        { name: "SetAnimation", opcode: "9D", args: "12" },
        { name: "Wait", opcode: "28", args: "2" },
    ];
    const find = (name: string) => DEFS.find(d => d.name.toLowerCase() === name.toLowerCase())
        ?? (name.toLowerCase() === "dofieldeffect" ? DEFS[0] : undefined);
    const hover = (lines: string[], line: number, character: number) =>
        fieldEffectHoverAt(lines, line, character, find, effects);

    test('表を読む (番号は16進、引数は 番号=意味 を ; で区切る)', () => {
        assert.deepStrictEqual(effects.map(e => [e.name, e.value, e.args.length]),
            [["ExclamationMarkIcon", 0, 3], ["PokecenterHeal", 0x19, 0], ["HeartIcon", 0x2E, 1], ["XIcon", 0x2E, 1]]);
        assert.deepStrictEqual(effects[0].args[2], { index: 2, text: "バンク番号" });
        assert.deepStrictEqual(checkFieldEffectCsv(CSV), []);
    });

    test('書き誤り: 見出し・値の中の改行はエラー (表を使わない)、value・args 列は警告 (その行を使わない)', () => {
        assert.strictEqual(parseFieldEffectCsv("value,args\r\nA,00"), null);
        assert.deepStrictEqual(checkFieldEffectCsv("value,args\r\nA,00").map(p => [p.line, p.severity]), [[1, "error"]]);
        const bad = "name,value,args\r\nA,0G,\r\nB,01,8=x\r\nC,02,0=x;1\r\nD,03,0=x";
        assert.deepStrictEqual(checkFieldEffectCsv(bad).map(p => [p.line, p.severity]),
            [[2, "warning"], [3, "warning"], [4, "warning"]]);
        assert.deepStrictEqual(parseFieldEffectCsv(bad)!.map(e => e.name), ["D"]);
    });

    test('ホバー: PlayAnimation の番号 (16進・10進、別名も)。ゲームで分かれる番号はすべての行', () => {
        const text = hover(["PlayAnimation 0x19"], 0, 15)!;
        assert.match(text, /^\*\*0x19 PokecenterHeal\*\*\n\nポケモンセンターの回復$/);
        assert.match(hover(["  dofieldeffect 0 // x"], 0, 17)!, /0x00 ExclamationMarkIcon[\s\S]*- `SetAnimation 2` バンク番号/);
        const both = hover(["PlayAnimation 46"], 0, 14)!;
        assert.match(both, /HeartIcon[\s\S]*\n\n---\n\n\*\*0x2E XIcon\*\*[\s\S]*補足\\\n2行目/);
        // 命令名・表にない番号・式・コメント・ほかの命令では出さない
        assert.strictEqual(hover(["PlayAnimation 0x19"], 0, 3), null);
        assert.strictEqual(hover(["PlayAnimation 0x50"], 0, 15), null);
        assert.strictEqual(hover(["PlayAnimation (1+2)"], 0, 15), null);
        assert.strictEqual(hover(["Wait 0x19"], 0, 6), null);
    });

    test('ホバー: SetAnimation の引数の番号は、その下で最初の PlayAnimation の引数の意味 (次の #Org の前まで)', () => {
        const doc = ["SetAnimation 0x2 0x800F", "SetAnimation 5 1", "Wait 1", "PlayAnimation 0", "#Org @b", "PlayAnimation 0x19"];
        assert.strictEqual(hover(doc, 0, 14), "**0x00 ExclamationMarkIcon** (4 行目)\\\n2: バンク番号");
        assert.strictEqual(hover(doc, 1, 13), "**0x00 ExclamationMarkIcon** (4 行目)\\\n5: 使わない");
        // 値の引数では出さない。#Org を越えて探さない
        assert.strictEqual(hover(doc, 0, 19), null);
        assert.strictEqual(hover(["SetAnimation 0 1", "#Org @b", "PlayAnimation 0"], 0, 13), null);
        assert.match(hover(["SetAnimation 0 1", "PlayAnimation 0x2E"], 0, 13)!, /HeartIcon[\s\S]*---[\s\S]*XIcon/);
    });

    test('補完: PlayAnimation の最初の引数の所だけ。書きかけの引数を置き換え、後ろが空なら名前のコメントを付ける', () => {
        assert.deepStrictEqual(fieldEffectCompletionAt(["PlayAnimation "], 0, 14, find), { start: 14, end: 14, rest: "" });
        assert.deepStrictEqual(fieldEffectCompletionAt(["playanimation 0x1F // a"], 0, 17, find),
            { start: 14, end: 18, rest: " // a" });
        assert.strictEqual(fieldEffectCompletionAt(["PlayAnimation"], 0, 13, find), null);
        assert.strictEqual(fieldEffectCompletionAt(["PlayAnimation 0x19 "], 0, 19, find), null);
        assert.strictEqual(fieldEffectCompletionAt(["SetAnimation "], 0, 13, find), null);
        assert.strictEqual(fieldEffectCompletionAt(["PlayAnimation // "], 0, 17, find), null);
        assert.strictEqual(fieldEffectInsertText(effects[1], ""), "0x19 // PokecenterHeal");
        assert.strictEqual(fieldEffectInsertText(effects[1], " // a"), "0x19");
    });

    test('一覧: Markdown の表 (| は逃がし、改行は <br>)', () => {
        const table = fieldEffectTable([...effects, { name: "A|B", value: 1, args: [], detail: "x", hover: "" } as FieldEffect]);
        assert.ok(table.includes("| 0x00 | ExclamationMarkIcon | 「！」のアイコン | 0: オブジェクトの番号<br>1: マップ番号<br>2: バンク番号 |"),
            table);
        assert.ok(table.includes("| 0x2E | XIcon | [FRLG]×のアイコン<br>補足<br>2行目 | 0: オブジェクトの番号 |"), table);
        assert.ok(table.includes("| 0x01 | A\\|B | x |  |"), table);
    });
});

suite('命令の引数の値の表 (arg_values.csv)', () => {
    const CSV = [
        "command,arg,value,detail,usage,hover",
        "#コメント",
        "Trainer,1,00,通常トレーナーシングル,Trainer 00 [TT TT] [00 00] [@1 @1 @1 @1] [@2 @2 @2 @2],撃破済みならスキップ",
        "Trainer,1,05,通常トレーナー再戦シングル,Trainer 05 [TT TT] [00 00] [@1 @1 @1 @1] [@2 @2 @2 @2],\"再戦\\n2行目\"",
        "Trainer,1,09,[FRLG]イベント戦,Trainer 09 [TT TT] [00 00] [@1 @1 @1 @1] [@2 @2 @2 @2],",
        "Trainer,1,09,[Em]バトルピラミッド,,",
        "",
    ].join("\r\n");
    const values = parseArgValueCsv(CSV)!;
    const DEFS: CommandDef[] = [
        { name: "Trainer", opcode: "5C", args: "122A(A)(A)(A)", hover: "**Trainer** [n1] [n2 n2] [n3 n3] …" },
        { name: "Wait", opcode: "28", args: "2" },
    ];
    const find = (name: string) => DEFS.find(d => d.name.toLowerCase() === name.toLowerCase())
        ?? (name.toLowerCase() === "trainerbattle" ? DEFS[0] : undefined);

    test('表を読む (arg は 1 から、value は16進)', () => {
        assert.deepStrictEqual(values.map(v => [v.command, v.arg, v.value, v.detail]), [
            ["Trainer", 1, 0, "通常トレーナーシングル"], ["Trainer", 1, 5, "通常トレーナー再戦シングル"],
            ["Trainer", 1, 9, "[FRLG]イベント戦"], ["Trainer", 1, 9, "[Em]バトルピラミッド"]]);
        assert.deepStrictEqual(checkArgValueCsv(CSV, new Set(["trainer"])), []);
    });

    test('書き誤り: 見出しはエラー、arg・value 列と commands.csv にない命令は警告', () => {
        assert.strictEqual(parseArgValueCsv("arg,value\r\nA,00"), null);
        assert.deepStrictEqual(checkArgValueCsv("arg,value\r\n1,00").map(p => [p.line, p.severity]), [[1, "error"]]);
        const bad = "command,arg,value\r\nTrainer,0,00\r\nTrainer,1,0G\r\nFoo,1,00\r\nTrainer,2,01";
        assert.deepStrictEqual(checkArgValueCsv(bad, new Set(["trainer"])).map(p => [p.line, p.severity]),
            [[2, "warning"], [3, "warning"], [4, "warning"]]);
        assert.deepStrictEqual(parseArgValueCsv(bad)!.map(v => [v.command, v.arg]), [["Foo", 1], ["Trainer", 2]]);
    });

    test('ホバー: 値の書き方・detail・hover。ゲームで分かれる値はすべての行。別名でも出す', () => {
        assert.strictEqual(argValueHoverAt(["Trainer 0x05 1 0 @a @b"], 0, 9, find, values),
            "**Trainer** 05 [TT TT] [00 00] [@1 @1 @1 @1] [@2 @2 @2 @2]\n\n通常トレーナー再戦シングル\n\n再戦\\\n2行目");
        assert.match(argValueHoverAt(["trainerbattle 9 1 0 @a @b"], 0, 14, find, values)!,
            /\[FRLG\]イベント戦\n\n---\n\n\*\*Trainer\*\* 0x09\n\n\[Em\]バトルピラミッド/);
        // 表にない値・ほかの引数・ほかの命令では出さない
        assert.strictEqual(argValueHoverAt(["Trainer 0x01 1 0 @a @b"], 0, 9, find, values), null);
        assert.strictEqual(argValueHoverAt(["Trainer 0x05 5 0 @a @b"], 0, 13, find, values), null);
        assert.strictEqual(argValueHoverAt(["Wait 5"], 0, 5, find, values), null);
    });

    test('補完: 表に値のある引数の所だけ。値と、ゲームの印を除いた detail のコメントを入れる', () => {
        const place = argValueCompletionAt(["Trainer "], 0, 8, find, values)!;
        assert.deepStrictEqual([place.start, place.end, place.rest, place.values.length], [8, 8, "", 4]);
        assert.strictEqual(argValueCompletionAt(["Trainer 0x05 "], 0, 13, find, values), null);
        assert.strictEqual(argValueCompletionAt(["Wait "], 0, 5, find, values), null);
        assert.strictEqual(argValueInsertText(values[1], ""), "0x05 // 通常トレーナー再戦シングル");
        assert.strictEqual(argValueInsertText(values[2], ""), "0x09 // イベント戦");
        assert.strictEqual(argValueInsertText(values[1], " 1 0"), "0x05");
    });

    test('シグネチャヘルプ: 書いた値に書き方があれば、その書き方で今の引数を示す', () => {
        const help = signatureAt(["Trainer 5 1 0 "], 0, 14, find, values)!;
        assert.strictEqual(help.label, "Trainer 05 [TT TT] [00 00] [@1 @1 @1 @1] [@2 @2 @2 @2]");
        assert.deepStrictEqual(help.parameters.map(p => help.label.slice(p.start, p.end)),
            ["05", "[TT TT]", "[00 00]", "[@1 @1 @1 @1]", "[@2 @2 @2 @2]"]);
        assert.strictEqual(help.activeParameter, 3);
        assert.strictEqual(help.documentation, "通常トレーナー再戦シングル\n\n再戦\\\n2行目");
        // 値を書いている途中・書き方のない値・表にない値は、命令の書き方のまま
        assert.strictEqual(signatureAt(["Trainer 5"], 0, 9, find, values)!.label, "Trainer [n1] [n2 n2] [n3 n3] …");
        assert.strictEqual(signatureAt(["Trainer 1 "], 0, 10, find, values)!.label, "Trainer [n1] [n2 n2] [n3 n3] …");
    });
});
