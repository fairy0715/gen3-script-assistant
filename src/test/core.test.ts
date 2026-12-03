// core.ts (vscode に依存しない解析) の単体テスト
// 実行: npm run test:unit
import * as assert from 'assert';
import { parseLines, checkLabels, findCommandSpans, Problem } from '../core';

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
