// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

// ===============================
// 文書の解析 (vscode に依存しない部分)
// ===============================
// 行の種類の判定とラベルの検査を、コンパイラ (gen3-script-compiler) と同じ規則で行う。
// vscode を import しないので、src/test/core.test.ts から単体テストできる。

// ===============================
// debounce (キーごと)
// ===============================

/**
 * 最後の呼び出しから delay ミリ秒たったら fn を呼ぶ。待ち時間はキーごとに別に数える
 * (文書ごとにキーを分ければ、別の文書の呼び出しで取り消されない)
 */
export function debounceByKey<T>(fn: (value: T) => void, delay: number, keyOf: (value: T) => string) {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    return (value: T) => {
        const key = keyOf(value);
        const timer = timers.get(key);
        if (timer) {
            clearTimeout(timer);
        }
        timers.set(key, setTimeout(() => {
            timers.delete(key);
            fn(value);
        }, delay));
    };
}

// ===============================
// commands.csv
// ===============================

/** commands.csv の1行 (name, detail, hover, opcode, args など。列名はヘッダーの行に従う) */
export type CommandDef = Record<string, string> & { name: string };

/**
 * commands.csv の中身を読む。
 * - 先頭の BOM は無視する (メモ帳などで保存した UTF-8)
 * - 空行と # で始まる行 (コメント) は飛ばす。命令名が # で始まる行は "#Static" のように引用符で囲む
 * - "..." の中の , と "" (引用符そのもの) に対応する
 */
export function parseCommandsCsv(text: string): CommandDef[] {
    const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter(line => {
        const trimmed = line.trim();
        return trimmed !== "" && !trimmed.startsWith("#");
    });
    if (lines.length === 0) {
        return [];
    }

    const splitRow = (line: string): string[] => {
        const values: string[] = [];
        let current = "";
        let insideQuotes = false;
        for (let i = 0; i < line.length; i++) {
            const char = line[i];
            if (char === '"' && insideQuotes && line[i + 1] === '"') {
                current += '"';
                i++;
            } else if (char === '"') {
                insideQuotes = !insideQuotes;
            } else if (char === "," && !insideQuotes) {
                values.push(current);
                current = "";
            } else {
                current += char;
            }
        }
        values.push(current);
        return values;
    };

    const headers = splitRow(lines[0]).map(h => h.trim());
    return lines.slice(1)
        .map(line => {
            const values = splitRow(line);
            const row: Record<string, string> = {};
            headers.forEach((h, i) => {
                row[h] = values[i] ?? "";
            });
            return row as CommandDef;
        })
        .filter(row => row.name);
}

// ===============================
// 行の種類
// ===============================

export type BlockKind = "text" | "braille" | "thumb";

export interface Token {
    text: string;
    start: number;   // 行内の列 (0 始まり)
}

export type LineKind =
    | "code"          // ブロック外の命令の行。tokens は命令と引数
    | "blank"         // ブロック外の空行・コメントだけの行
    | "blockStart"    // #Text / #Braille / #Thumb ... の行。tokens は命令とオプション
    | "blockEnd"      // #EndText / #EndBraille / #EndThumb の行
    | "blockComment"  // #Text / #Braille ブロック内の、行頭 (空白を除く) が // の行
    | "blockContent"; // ブロックの中身 (文字列・点字・アセンブリ)

export interface LineInfo {
    kind: LineKind;
    block: BlockKind | null;  // blockStart / blockEnd / ブロック内の行のときのブロック
    tokens: Token[];          // code / blockStart / blockEnd のときだけ。// から後ろは含まない
}

/** 行の // から後ろを除いた部分 (コンパイラの strip_line_comment と同じく最初の // で切る) */
export function stripComment(line: string): string {
    const index = line.indexOf("//");
    return index === -1 ? line : line.slice(0, index);
}

/** 空白で区切ったトークンと、その列 */
export function tokenize(code: string): Token[] {
    const tokens: Token[] = [];
    const re = /\S+/g;
    let match;
    while ((match = re.exec(code)) !== null) {
        tokens.push({ text: match[0], start: match.index });
    }
    return tokens;
}

const BLOCK_ENDS: Record<BlockKind, string> = {
    text: "#endtext",
    braille: "#endbraille",
    thumb: "#endthumb",
};

/**
 * 行ごとの種類を返す。ブロックの判定はコンパイラと同じ:
 * - 開始・終了は行末のコメントを除いて判定する (#Text // メモ も開始)
 * - ブロック内では対応する終了命令だけがブロックを閉じる (#Text ブロック内の #Braille は文字列)
 * - #Text / #Braille ブロック内は、行頭が // の行だけがコメント
 */
export function parseLines(lines: string[]): LineInfo[] {
    const result: LineInfo[] = [];
    let block: BlockKind | null = null;

    for (const raw of lines) {
        const tokens = tokenize(stripComment(raw));
        const first = tokens.length > 0 ? tokens[0].text.toLowerCase() : "";

        if (block !== null) {
            if (tokens.length === 1 && first === BLOCK_ENDS[block]) {
                result.push({ kind: "blockEnd", block, tokens });
                block = null;
            } else if (block !== "thumb" && /^\s*\/\//.test(raw)) {
                result.push({ kind: "blockComment", block, tokens: [] });
            } else {
                result.push({ kind: "blockContent", block, tokens: [] });
            }
            continue;
        }

        if ((first === "#text" || first === "#braille") && tokens.length === 1) {
            block = first === "#text" ? "text" : "braille";
            result.push({ kind: "blockStart", block, tokens });
        } else if (first === "#thumb") {
            block = "thumb";
            result.push({ kind: "blockStart", block, tokens });
        } else if (tokens.length === 0) {
            result.push({ kind: "blank", block: null, tokens });
        } else {
            result.push({ kind: "code", block: null, tokens });
        }
    }
    return result;
}

// ===============================
// ラベル
// ===============================

/** ラベル名: 英数字と _ (数字からは始められない)。コンパイラと同じ */
export const LABEL_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type Severity = "error" | "warning" | "information";

export interface Problem {
    line: number;
    start: number;
    end: number;
    message: string;
    severity: Severity;
}

interface LabelUse {
    name: string;
    line: number;
    start: number;
    end: number;
}

/**
 * ラベルの定義 (#Org @name) と参照 (引数の @name) を調べる。
 * 対象はブロック外の命令の行だけ (#Text・#Braille の文字列や #Thumb の @ コメントは対象外)。
 * 大文字と小文字は区別する (コンパイラと同じ)。
 *
 * - ラベル名が英数字と _ でない: error
 * - 同じラベルの2回目以降の定義: error
 * - 定義されていないラベルの参照: warning
 * - どこからも参照されていない定義: information
 */
export function checkLabels(infos: LineInfo[]): Problem[] {
    const problems: Problem[] = [];
    const defs = new Map<string, LabelUse>();   // 名前 → 最初の定義
    const refs: LabelUse[] = [];

    const badName = (use: LabelUse) => {
        problems.push({
            ...use,
            message: `ラベル名 @${use.name} は使えません。英数字と _ で書いてください (数字からは始められません)`,
            severity: "error",
        });
    };

    infos.forEach((info, line) => {
        if (info.kind !== "code") {
            return;
        }
        const isOrg = info.tokens[0].text.toLowerCase() === "#org";

        info.tokens.forEach((token, index) => {
            if (index === 0 || !token.text.startsWith("@")) {
                return;
            }
            const use = { name: token.text.slice(1), line, start: token.start, end: token.start + token.text.length };
            if (!LABEL_NAME.test(use.name)) {
                badName(use);
                return;
            }
            if (!(isOrg && index === 1)) {
                refs.push(use);
                return;
            }
            const first = defs.get(use.name);
            if (first) {
                problems.push({
                    ...use,
                    message: `ラベル @${use.name} は ${first.line + 1} 行目ですでに定義されています`,
                    severity: "error",
                });
            } else {
                defs.set(use.name, use);
            }
        });
    });

    for (const ref of refs) {
        if (defs.has(ref.name)) {
            continue;
        }
        const sameIgnoringCase = [...defs.keys()].find(name => name.toLowerCase() === ref.name.toLowerCase());
        problems.push({
            ...ref,
            message: `ラベル @${ref.name} は定義されていません (#Org @${ref.name} が必要です)` +
                (sameIgnoringCase ? `。大文字と小文字は区別されます (@${sameIgnoringCase} は定義されています)` : ""),
            severity: "warning",
        });
    }

    const used = new Set(refs.map(ref => ref.name));
    for (const def of defs.values()) {
        if (!used.has(def.name)) {
            problems.push({
                ...def,
                message: `ラベル @${def.name} は定義されていますが、どこからも参照されていません`,
                severity: "information",
            });
        }
    }

    return problems;
}

// ===============================
// 色分け (命令の位置)
// ===============================

export interface CommandSpan {
    line: number;
    start: number;
    length: number;
}

/**
 * 命令として色を付ける範囲。
 * - 命令の行: 先頭のトークンが命令名 (commandNames は小文字) と一致するときだけ、そのトークン
 *   (単語の途中や引数・ラベル名の中の命令名には色を付けない)
 * - ブロックの開始・終了の行: 命令とオプション (例: #Thumb NoFF)
 */
export function findCommandSpans(infos: LineInfo[], commandNames: Set<string>): CommandSpan[] {
    const spans: CommandSpan[] = [];
    infos.forEach((info, line) => {
        if (info.kind === "blockStart" || info.kind === "blockEnd") {
            const first = info.tokens[0];
            const last = info.tokens[info.tokens.length - 1];
            spans.push({ line, start: first.start, length: last.start + last.text.length - first.start });
        } else if (info.kind === "code" && commandNames.has(info.tokens[0].text.toLowerCase())) {
            spans.push({ line, start: info.tokens[0].start, length: info.tokens[0].text.length });
        }
    });
    return spans;
}
