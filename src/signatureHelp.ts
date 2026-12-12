// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { signatureAt } from './core';
import { CommandStore } from './commandStore';
import { documentLines } from './documentLines';

// ===============================
// シグネチャヘルプ: 命令の引数を書いている間、書き方と今の引数を出す (解析は core.ts)
// ===============================

export function registerSignatureHelpProvider(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(
        vscode.languages.registerSignatureHelpProvider("gen3script", {
            provideSignatureHelp(document, position) {
                const lines = documentLines(document).slice(0, position.line + 1);
                const info = signatureAt(lines, position.line, position.character, name => store.find(name), store.argValues);
                if (!info) {
                    return undefined;
                }
                const signature = new vscode.SignatureInformation(info.label,
                    info.documentation ? new vscode.MarkdownString(info.documentation) : undefined);
                signature.parameters = info.parameters.map(p =>
                    new vscode.ParameterInformation([p.start, p.end], p.documentation || undefined));
                // 強調しないときは、範囲の外の番号にする
                const active = info.activeParameter === -1 ? info.parameters.length : info.activeParameter;
                signature.activeParameter = active;
                const help = new vscode.SignatureHelp();
                help.signatures = [signature];
                help.activeSignature = 0;
                help.activeParameter = active;
                return help;
            },
        }, { triggerCharacters: [" "], retriggerCharacters: [" ", "(", ")"] }),
    );
}
