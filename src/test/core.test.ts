// core.ts (vscode に依存しない解析) の単体テスト
// 実行: npm run test:unit
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { parseLines, checkLabels, findCommandSpans, parseCommandsCsv, debounceByKey, Problem } from '../core';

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

suite('checkLabels (2-3: ラベルの診断)', () => {
    test('定義と参照がそろっていれば何も出さない', () => {
        assert.deepStrictEqual(labels(["Goto @main", "#Org @main", "End"]), []);
    });

    test('大文字と小文字は区別する (違う場合は案内を付ける)', () => {
        const problems = labels(["#Org @Main", "Goto @main", "Goto @Main"]);
        assert.strictEqual(problems.length, 1);
        assert.strictEqual(problems[0].severity, "warning");
        assert.strictEqual(problems[0].line, 1);
        assert.match(problems[0].message, /@main は定義されていません.*@Main は定義されています/);
    });

    test('未定義の参照は warning、範囲は @ から名前の終わりまで', () => {
        assert.deepStrictEqual(labels(["  Goto @nowhere // c"]).map(p => [p.severity, p.line, p.start, p.end]),
            [["warning", 0, 7, 15]]);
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
        assert.deepStrictEqual(labels(["#Org @ラベル", "Goto @1a", "Goto @a-b"]).map(p => [p.severity, p.line]),
            [["error", 0], ["error", 1], ["error", 2]]);
    });

    test('#Thumb の @ コメントと #Text の @ はラベルとして扱わない', () => {
        assert.deepStrictEqual(labels(["#Thumb", "  bx lr @ 戻る", "#EndThumb",
            "#Text", "メール@アドレス", "#EndText"]), []);
    });

    test('コメントの中の @ は対象外', () => {
        assert.deepStrictEqual(labels(["End // Goto @nowhere"]), []);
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
        const rows = parseCommandsCsv("\uFEFFname,detail\nEnd,終了\n");
        assert.deepStrictEqual(rows.map(r => [r.name, r.detail]), [["End", "終了"]]);
    });

    test('空の引用符 "" は空文字', () => {
        assert.strictEqual(parseCommandsCsv("name,detail,args\nEnd,\"\",\n")[0].detail, "");
    });

    test('compiler の commands.csv をすべて読める (隣のフォルダにあるとき)', function () {
        const csvPath = path.join(__dirname, "..", "..", "..", "gen3-script-compiler", "data", "commands.csv");
        if (!fs.existsSync(csvPath)) {
            this.skip();
        }
        const rows = parseCommandsCsv(fs.readFileSync(csvPath, "utf8"));
        const names = rows.map(r => r.name);
        assert.ok(rows.length > 200);
        for (const name of ["#Static", "#Org", "#Text", "#Thumb", "Wait", "End", "[Player]", "\\n"]) {
            assert.ok(names.includes(name), name);
        }
        assert.ok(rows.every(r => r.hover !== undefined && r.detail !== undefined));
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

suite('構文定義 (A3: 数値の色)', () => {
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
});
