// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { labelAt, labelLocations, labelSymbols, renameLabelEdits, LabelTargetKind, LabelUse } from './core';
import { documentLines } from './documentLines';

// ===============================
// ラベルの定義へ移動・参照の検索・名前の一括変更・アウトライン
// (同じファイルの中だけ。解析は core.ts)
// ===============================

/** ラベルの位置 (@ を含む) */
function labelRange(use: LabelUse): vscode.Range {
    return new vscode.Range(use.line, use.start, use.line, use.end);
}

/** アウトラインのアイコン (ラベルの先の種類で見分ける) と説明 */
const SYMBOL_KINDS: Record<LabelTargetKind, [vscode.SymbolKind, string]> = {
    script: [vscode.SymbolKind.Method, "スクリプト"],
    text: [vscode.SymbolKind.String, "#Text"],
    braille: [vscode.SymbolKind.String, "#Braille"],
    thumb: [vscode.SymbolKind.Function, "#Thumb"],
    raw: [vscode.SymbolKind.Array, "#Raw"],
    empty: [vscode.SymbolKind.Key, ""],
};

export function registerNavigationProviders(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        // 定義へ移動 (F12・Ctrl+クリック): 参照・定義の上から、最初の定義へ
        vscode.languages.registerDefinitionProvider("gen3script", {
            provideDefinition(document, position) {
                const lines = documentLines(document);
                const label = labelAt(lines, position.line, position.character);
                const definition = label && labelLocations(lines, label.name).definition;
                return definition ? new vscode.Location(document.uri, labelRange(definition)) : undefined;
            },
        }),

        // 参照の検索 (Shift+F12): 定義を含めるかは VS Code の指定に従う
        vscode.languages.registerReferenceProvider("gen3script", {
            provideReferences(document, position, context) {
                const lines = documentLines(document);
                const label = labelAt(lines, position.line, position.character);
                if (!label) {
                    return undefined;
                }
                return labelLocations(lines, label.name).occurrences
                    .filter(t => context.includeDeclaration || !t.definition)
                    .map(t => new vscode.Location(document.uri, labelRange(t)));
            },
        }),

        // 名前の一括変更 (F2): 定義と参照の @ の後ろの名前を書き換える
        vscode.languages.registerRenameProvider("gen3script", {
            prepareRename(document, position) {
                const label = labelAt(documentLines(document), position.line, position.character);
                if (!label) {
                    throw new Error("ラベルの上で名前を変更してください");
                }
                return {
                    range: new vscode.Range(label.line, label.start + 1, label.line, label.end),
                    placeholder: label.name,
                };
            },
            provideRenameEdits(document, position, newName) {
                const edits = renameLabelEdits(documentLines(document), position.line, position.character, newName);
                if (typeof edits === "string") {
                    throw new Error(edits);
                }
                const name = newName.trim().replace(/^@/, "");
                const workspaceEdit = new vscode.WorkspaceEdit();
                for (const edit of edits) {
                    workspaceEdit.replace(document.uri, new vscode.Range(edit.line, edit.start, edit.line, edit.end), name);
                }
                return workspaceEdit;
            },
        }),

        // アウトライン・パンくずリスト・Ctrl+Shift+O: ラベルの一覧 (範囲は次の #Org の前まで)
        vscode.languages.registerDocumentSymbolProvider("gen3script", {
            provideDocumentSymbols(document) {
                return labelSymbols(documentLines(document)).map(symbol => {
                    const [kind, detail] = SYMBOL_KINDS[symbol.kind];
                    const end = document.lineAt(symbol.endLine).range.end;
                    return new vscode.DocumentSymbol(`@${symbol.name}`, detail, kind,
                        new vscode.Range(symbol.line, 0, end.line, end.character),
                        new vscode.Range(symbol.line, symbol.start, symbol.line, symbol.end));
                });
            },
        }),
    );
}
