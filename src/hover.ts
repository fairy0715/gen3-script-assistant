// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { CommandStore } from './commandStore';
import { completionPlace, tableEntryAt, hoverToMarkdown } from './core';
import { documentLines } from './documentLines';

// ===============================
// ホバー (commands.csv の説明と、文字表・点字表の説明)
// ===============================
export function registerHoverProvider(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(
        vscode.languages.registerHoverProvider("gen3script", {
            async provideHover(document, position) {
                const line = document.lineAt(position).text;

                // #Text / #Braille の中身では、文字表・点字表の文字 ([Player]・\n・[数符] など) の説明
                const lines = documentLines(document).slice(0, position.line + 1);
                const place = completionPlace(lines, position.line, position.character);
                if (place === "none") {
                    return; // コメント
                }
                if (place === "text" || place === "braille") {
                    const entry = tableEntryAt(line, position.character, store.tables[place]);
                    if (entry) {
                        const md = new vscode.MarkdownString(hoverToMarkdown(entry.hover));
                        if (entry.opcode) {
                            md.appendMarkdown(`\n\nバイト列: \`${entry.opcode.trim()}\``);
                        }
                        return new vscode.Hover(md);
                    }
                    return;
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
                    const md = new vscode.MarkdownString(hoverToMarkdown(cmd.hover));
                    return new vscode.Hover(md);
                }
            }
        })
    );
}
