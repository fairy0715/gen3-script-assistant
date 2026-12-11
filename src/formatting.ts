// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { CommandStore } from './commandStore';
import { formatLines, trimTrailingBlankLines, FormatOptions } from './core';
import { documentLines } from './documentLines';

// ===============================
// 整形: ドキュメントのフォーマット・選択範囲のフォーマット (整形の規則は core.ts)
// ===============================

function formatOptions(document: vscode.TextDocument, editor: vscode.FormattingOptions): FormatOptions {
    const config = vscode.workspace.getConfiguration("gen3script.format", document);
    return {
        commandCase: config.get<FormatOptions["commandCase"]>("commandCase", "csv"),
        hexCase: config.get<FormatOptions["hexCase"]>("hexCase", "upper"),
        alignComments: config.get<boolean>("alignComments", true),
        // #Thumb の中の字下げは、エディターの設定 (タブの幅・空白かタブか) に合わせる
        tabSize: editor.tabSize,
        insertSpaces: editor.insertSpaces,
    };
}

/** 変わった行だけを書き換える (first〜last 行目) */
function lineEdits(document: vscode.TextDocument, formatted: string[], first: number, last: number): vscode.TextEdit[] {
    const edits: vscode.TextEdit[] = [];
    for (let i = first; i <= last; i++) {
        const line = document.lineAt(i);
        if (line.text !== formatted[i]) {
            edits.push(vscode.TextEdit.replace(line.range, formatted[i]));
        }
    }
    return edits;
}

export function registerFormattingProviders(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(
        vscode.languages.registerDocumentFormattingEditProvider("gen3script", {
            provideDocumentFormattingEdits(document, editorOptions) {
                const lines = documentLines(document);
                const formatted = trimTrailingBlankLines(formatLines(lines, store.allCommands, formatOptions(document, editorOptions)));
                // formatted の最後の "" は最後の改行。その前の行までを書き換え、後ろの空行を除いて改行1つにする
                const kept = formatted.length - 1;
                const edits = lineEdits(document, formatted, 0, Math.min(kept, document.lineCount) - 1);
                if (kept === 0) {
                    // 空行だけの文書は空にする
                    const all = new vscode.Range(0, 0, document.lineCount - 1, document.lineAt(document.lineCount - 1).text.length);
                    return document.getText() === "" ? [] : [vscode.TextEdit.delete(all)];
                }
                const lastKept = document.lineAt(kept - 1).range.end;
                const end = document.lineAt(document.lineCount - 1).range.end;
                const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
                if (document.getText(new vscode.Range(lastKept, end)) !== eol) {
                    edits.push(vscode.TextEdit.replace(new vscode.Range(lastKept, end), eol));
                }
                return edits;
            },
        }),
        vscode.languages.registerDocumentRangeFormattingEditProvider("gen3script", {
            provideDocumentRangeFormattingEdits(document, range, editorOptions) {
                const formatted = formatLines(documentLines(document), store.allCommands, formatOptions(document, editorOptions));
                return lineEdits(document, formatted, range.start.line, range.end.line);
            },
        }),
    );
}
