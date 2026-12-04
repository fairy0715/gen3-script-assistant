// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { CommandStore } from './commandStore';

// ===============================
// ホバー (commands.csv の説明)
// ===============================
export function registerHoverProvider(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(
        vscode.languages.registerHoverProvider("gen3script", {
            async provideHover(document, position) {
                const line = document.lineAt(position).text;

                // コメント内ならホバーを無効化
                const commentIndex = line.indexOf("//");
                if (commentIndex !== -1 && position.character > commentIndex) {
                    return; // ホバーなし
                }

                const regex = /[^\s]+/g;
                let match;
                let word: string | null = null;

                while ((match = regex.exec(line)) !== null) {
                    const start = match.index;
                    const end = start + match[0].length;
                    if (position.character >= start && position.character <= end) {
                        word = match[0];
                        break;
                    }
                }

                if (!word) { return; }

                // 大文字小文字を区別せずに Hover を表示
                const cmd = store.find(word);
                if (cmd) {
                    const md = new vscode.MarkdownString(cmd.hover.replace(/\\n/g, "\n"));
                    return new vscode.Hover(md);
                }
            }
        })
    );
}
