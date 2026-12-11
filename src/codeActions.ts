// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { CommandStore } from './commandStore';

// ===============================
// クイックフィックス (別名を commands.csv の命令名に書き換える)
// ===============================
// 補完を使わずに別名を書いた行は、commands.csv にない命令のエラーになる (コンパイラは別名を知らない)。
// そのエラーの範囲 (行の先頭の命令) が別名なら、元の命令名に書き換える
export function registerCodeActionProvider(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(
        vscode.languages.registerCodeActionsProvider("gen3script", {
            provideCodeActions(document, _range, codeActionContext) {
                const actions: vscode.CodeAction[] = [];
                for (const diagnostic of codeActionContext.diagnostics) {
                    if (diagnostic.severity !== vscode.DiagnosticSeverity.Error) { continue; }
                    const command = store.findAlias(document.getText(diagnostic.range));
                    if (!command) { continue; }
                    const action = new vscode.CodeAction(`${command.name} に書き換える`, vscode.CodeActionKind.QuickFix);
                    action.edit = new vscode.WorkspaceEdit();
                    action.edit.replace(document.uri, diagnostic.range, command.name);
                    action.diagnostics = [diagnostic];
                    action.isPreferred = true;
                    actions.push(action);
                }
                return actions;
            }
        }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] })
    );
}
