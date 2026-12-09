// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { parseLines, checkLabels, checkThumb, checkDeprecated, checkUnknownCommands, checkBlocks, checkArgs, checkAsserts, debounceByKey, Severity } from './core';
import { documentLines } from './documentLines';
import { CommandStore } from './commandStore';

/** 設定: 非推奨の命令・文字を警告するか (既定はする) */
function warnDeprecated(document: vscode.TextDocument): boolean {
    return vscode.workspace.getConfiguration("gen3script", document).get<boolean>("warnDeprecated", true);
}

// ===============================
// 文書ごとの debounce
// ===============================
// 文書ごとに別のタイマーを使う (1つのタイマーを共有すると、2つの文書を続けて編集したときに
// 先の文書の処理が取り消される)
function debounceByDocument(fn: (doc: vscode.TextDocument) => void, delay: number) {
    return debounceByKey(fn, delay, doc => doc.uri.toString());
}

// ===============================
// 診断の登録
// ===============================
/** 診断を登録し、1つの文書を診断する関数を返す (起動時に開いている文書の診断に使う) */
export function registerDiagnostics(
    context: vscode.ExtensionContext, store: CommandStore): (document: vscode.TextDocument) => Promise<void> {
    const diagnostics = vscode.languages.createDiagnosticCollection("gen3script");
    context.subscriptions.push(diagnostics);

    // ===============================
    // 診断（未定義ラベル検出）
    // ===============================
    async function validateDocument(document: vscode.TextDocument) {
        if (document.languageId !== "gen3script") { return; }
        // debounce の待ちの間に閉じた文書は診断しない (閉じたときに消した診断が戻らないように)
        if (document.isClosed) { return; }

        const diags: vscode.Diagnostic[] = [];

        const severities: Record<Severity, vscode.DiagnosticSeverity> = {
            error: vscode.DiagnosticSeverity.Error,
            warning: vscode.DiagnosticSeverity.Warning,
            information: vscode.DiagnosticSeverity.Information,
        };
        const lines = documentLines(document);
        const infos = parseLines(lines);
        // ラベル (定義・参照・二重定義・名前の書き方) と #Thumb の GBA の CPU にない命令、
        // 説明に「（非推奨）」とある命令・文字 (設定で切り替える)
        // commands.csv にない命令 (命令を読み込めているときだけ)、命令の引数 (commands.csv の args 列の型)、#Assert の条件
        const problems = [...checkBlocks(infos), ...checkUnknownCommands(infos, store.names), ...checkArgs(infos, store.commands), ...checkAsserts(infos),
            ...checkLabels(infos), ...checkThumb(lines, infos)];
        if (warnDeprecated(document)) {
            problems.push(...checkDeprecated(lines, infos, store.commands, store.tables));
        }
        for (const p of problems) {
            diags.push(new vscode.Diagnostic(
                new vscode.Range(p.line, p.start, p.line, p.end), p.message, severities[p.severity]));
        }

        diags.push(...findInlineSlashesInBlocks(document));
        diags.push(...findHexErrors(document));

        diagnostics.set(document.uri, diags);
    }

    // デバウンス版 validateDocument（200ms。文書ごと）
    const debouncedValidate = debounceByDocument(doc => {
        void validateDocument(doc);
    }, 200);

    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(event => {
            debouncedValidate(event.document);
        }),
        vscode.workspace.onDidOpenTextDocument(doc => {
            debouncedValidate(doc);
        }),
        // 閉じた文書の診断を消す
        vscode.workspace.onDidCloseTextDocument(doc => {
            diagnostics.delete(doc.uri);
        }),
        // CSV を読み込み直したときと、非推奨の警告の設定を変えたときは、開いている文書を診断し直す
        store.onDidChange(() => {
            vscode.workspace.textDocuments.forEach(doc => debouncedValidate(doc));
        }),
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration("gen3script.warnDeprecated")) {
                vscode.workspace.textDocuments.forEach(doc => debouncedValidate(doc));
            }
        })
    );

    return validateDocument;
}

// ===============================
// 診断（#Text / #Braille ブロック内の行の途中の //）
// ===============================
// コンパイラはブロック内では「行頭 (空白を除く) が // の行」だけをコメントにし、
// 行の途中の // は文字 "/" として出力する。コメントのつもりで書いた場合に気づけるよう警告する。
// \/ (エスケープした "/") を除いて、最初の // の位置を返す。見つからなければ -1
function findUnescapedDoubleSlash(line: string): number {
    for (let k = 0; k < line.length - 1; k++) {
        if (line[k] === "\\" && line[k + 1] === "/") {
            k++;
            continue;
        }
        if (line[k] === "/" && line[k + 1] === "/") {
            return k;
        }
    }
    return -1;
}

function findInlineSlashesInBlocks(document: vscode.TextDocument): vscode.Diagnostic[] {
    const diags: vscode.Diagnostic[] = [];
    let block: "text" | "braille" | "thumb" | null = null;

    for (let i = 0; i < document.lineCount; i++) {
        const raw = document.lineAt(i).text;
        // ブロックの開始・終了の判定は、行末のコメントを除いて行う (コンパイラと同じ)
        const directive = raw.split("//")[0].trim().toLowerCase();

        if (block === "thumb") {
            if (directive === "#endthumb") {
                block = null;
            }
            continue;
        }

        if (block === "text" || block === "braille") {
            if (directive === `#end${block}`) {
                block = null;
                continue;
            }
            // 行頭の // はコメントなので問題ない
            if (/^\s*\/\//.test(raw)) {
                continue;
            }
            const index = findUnescapedDoubleSlash(raw);
            if (index !== -1) {
                diags.push(
                    new vscode.Diagnostic(
                        new vscode.Range(i, index, i, raw.length),
                        `#${block === "text" ? "Text" : "Braille"} ブロック内では、行の途中の // はコメントになりません。` +
                        `文字 "/" として出力されます (コメントにするには行頭に // を書いてください)`,
                        vscode.DiagnosticSeverity.Warning
                    )
                );
            }
            continue;
        }

        if (directive === "#text") {
            block = "text";
        } else if (directive === "#braille") {
            block = "braille";
        } else if (/^#thumb(\s|$)/.test(directive)) {
            block = "thumb";
        }
    }

    return diags;
}

// ===============================
// 診断（16進の書き方の誤り: #Text / #Braille の \xAB と {ABCD}、#Raw）
// ===============================
// コンパイラと同じ規則: 空白は読み飛ばし、空・16進以外の文字・奇数桁はエラー。
// 問題がなければ null、あればその理由を返す
function checkHexDigits(hex: string): string | null {
    const digits = hex.replace(/\s/g, "");
    if (digits === "") {
        return "16進が書かれていません";
    }
    const bad = /[^0-9A-Fa-f]/.exec(digits);
    if (bad) {
        return `"${bad[0]}" は16進の数字ではありません`;
    }
    if (digits.length % 2 !== 0) {
        return `16進の桁数が奇数です (${digits.length}桁)。1バイトは2桁で書いてください`;
    }
    return null;
}

function findHexErrors(document: vscode.TextDocument): vscode.Diagnostic[] {
    const diags: vscode.Diagnostic[] = [];
    let block: "text" | "braille" | "thumb" | null = null;
    // ブロック内の行 (コメント行を除く)。コンパイラは行をつなげて変換するので、{ } は行をまたいでもよい
    let segments: { line: number; text: string }[] = [];

    // つなげた文字列の位置 → 行・列
    const toPosition = (pos: number): vscode.Position => {
        for (const segment of segments) {
            if (pos < segment.text.length) {
                return new vscode.Position(segment.line, pos);
            }
            pos -= segment.text.length;
        }
        const last = segments[segments.length - 1];
        return new vscode.Position(last.line, last.text.length);
    };
    // つなげた文字列の [start, end) の範囲
    const toRange = (start: number, end: number): vscode.Range => {
        const endPos = toPosition(end - 1);
        return new vscode.Range(toPosition(start), endPos.translate(0, 1));
    };

    const checkBlock = () => {
        const text = segments.map(segment => segment.text).join("");
        let i = 0;
        while (i < text.length) {
            if (text.startsWith("\\x", i)) {
                const digits = text.slice(i + 2, i + 4);
                if (digits.length < 2 || /[^0-9A-Fa-f]/.test(digits)) {
                    diags.push(new vscode.Diagnostic(
                        toRange(i, Math.min(i + 4, text.length)),
                        `\\x のあとには2桁の16進を書いてください (例: \\x0A)`,
                        vscode.DiagnosticSeverity.Error
                    ));
                    i += 2;
                    continue;
                }
                i += 4;
                continue;
            }
            if (text[i] === "{") {
                const close = text.indexOf("}", i);
                if (close === -1) {
                    diags.push(new vscode.Diagnostic(
                        toRange(i, i + 1),
                        "{ が閉じていません (} がありません)",
                        vscode.DiagnosticSeverity.Error
                    ));
                    break;
                }
                const problem = checkHexDigits(text.slice(i + 1, close));
                if (problem) {
                    diags.push(new vscode.Diagnostic(
                        toRange(i, close + 1),
                        `{ } の中の16進が正しくありません: ${problem}`,
                        vscode.DiagnosticSeverity.Error
                    ));
                }
                i = close + 1;
                continue;
            }
            i++;
        }
        segments = [];
    };

    for (let i = 0; i < document.lineCount; i++) {
        const raw = document.lineAt(i).text;
        // ブロックの開始・終了の判定は、行末のコメントを除いて行う (コンパイラと同じ)
        const code = raw.split("//")[0];
        const directive = code.trim().toLowerCase();

        if (block === "thumb") {
            if (directive === "#endthumb") {
                block = null;
            }
            continue;
        }

        if (block === "text" || block === "braille") {
            if (directive === `#end${block}`) {
                checkBlock();
                block = null;
                continue;
            }
            // 行頭の // はコメント
            if (!/^\s*\/\//.test(raw) && raw.length > 0) {
                segments.push({ line: i, text: raw });
            }
            continue;
        }

        if (directive === "#text") {
            block = "text";
        } else if (directive === "#braille") {
            block = "braille";
        } else if (/^#thumb(\s|$)/.test(directive)) {
            block = "thumb";
        } else if (/^#raw(\s|$)/.test(directive)) {
            // #Raw の引数はつなげて16進として読む (コンパイラと同じ)
            const nameStart = code.search(/\S/);
            const nameEnd = nameStart + "#raw".length;
            const args = code.slice(nameEnd);
            const problem = checkHexDigits(args);
            if (problem) {
                const argsStart = args.search(/\S/);
                const range = argsStart === -1
                    ? new vscode.Range(i, nameStart, i, nameEnd)
                    : new vscode.Range(i, nameEnd + argsStart, i, nameEnd + args.trimEnd().length);
                diags.push(new vscode.Diagnostic(
                    range,
                    `#Raw の16進が正しくありません: ${problem}` +
                    (/0x/i.test(args) ? " (#Raw では 0x を付けずに書きます)" : ""),
                    vscode.DiagnosticSeverity.Error
                ));
            }
        }
    }

    // 閉じていないブロックも、書いてある分は確認する
    if ((block === "text" || block === "braille") && segments.length > 0) {
        checkBlock();
    }

    return diags;
}
