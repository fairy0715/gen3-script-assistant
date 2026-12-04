// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';

// ===============================
// ブロックの自動補完 (#Text などの行で改行すると、#EndText などを補う)
// ===============================
export function registerBlockAutoClose(context: vscode.ExtensionContext) {
    // 改行する前のカーソル位置
    let lastCursorPos: vscode.Position | null = null;

    context.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(event => {
        const editor = event.textEditor;
        if (editor.document.languageId !== "gen3script") { return; }
        lastCursorPos = editor.selection.active;
    }));

    context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(async (event) => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) { return; }
        if (editor.document !== event.document) { return; }
        if (editor.document.languageId !== "gen3script") { return; }

        const change = event.contentChanges[0];
        if (!change) { return; }

        // 改行 (と字下げ) だけを入力したときに限る。複数行の貼り付けでは補完しない
        const isNewline =
            /^\r?\n[ \t]*$/.test(change.text) &&
            change.rangeLength === 0 &&
            change.range.start.line === change.range.end.line;

        if (!isNewline) { return; }

        const pos = lastCursorPos;
        if (!pos) { return; }

        const prevLineText = editor.document.lineAt(pos.line).text.trim().toLowerCase();

        if (prevLineText === "#text" || prevLineText === "text") {
            await handleBlockAutoClose(editor, pos, "#EndText");
            return;
        }

        if (prevLineText === "#braille" || prevLineText === "braille") {
            await handleBlockAutoClose(editor, pos, "#EndBraille");
            return;
        }

        // "#Thumb NoFF" のようにオプション付きでも閉じる
        if (/^#?thumb(\s|\/\/|$)/.test(prevLineText)) {
            await handleBlockAutoClose(editor, pos, "#EndThumb");
            return;
        }
    }));
}

function hasEndBlockBelow(document: vscode.TextDocument, startLine: number, endToken: string): boolean {
    const target = endToken.toLowerCase();
    for (let i = startLine + 1; i < document.lineCount; i++) {
        const line = document.lineAt(i).text.trim().toLowerCase();
        if (line === target) {
            return true;
        }
    }
    return false;
}

async function handleBlockAutoClose(
    editor: vscode.TextEditor,
    pos: vscode.Position,
    endToken: string
) {
    if (hasEndBlockBelow(editor.document, pos.line, endToken)) {
        return;
    }

    await editor.edit(edit => {
        edit.insert(new vscode.Position(pos.line + 1, 0), `\n${endToken}`);
    });

    const newPos = new vscode.Position(pos.line + 1, 0);
    editor.selection = new vscode.Selection(newPos, newPos);
}
