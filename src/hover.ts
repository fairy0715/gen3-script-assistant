// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { CommandStore } from './commandStore';
import { completionPlace, tableEntryAt, hoverToMarkdown, labelHoverAt, LabelHover, fieldEffectHoverAt } from './core';
import { documentLines } from './documentLines';

/** ラベルのホバー: 定義した行の番号と、その後の中身 (#Text の本文など。書いたまま) */
function labelHoverMarkdown(hover: LabelHover): vscode.MarkdownString {
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**@${hover.name}** (${hover.line + 1} 行目)`);
    if (hover.lines.length > 0) {
        md.appendCodeblock(hover.lines.join("\n") + (hover.truncated ? "\n…" : ""), "gen3script");
    }
    return md;
}

// ===============================
// ホバー (commands.csv の説明 (別名も)、文字表・点字表の説明、ラベルの先の中身、フィールドエフェクトの説明)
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

                // 引数のラベル (式の中のラベルも) なら、定義とその後の中身
                const label = labelHoverAt(documentLines(document), position.line, position.character);
                if (label) {
                    return new vscode.Hover(labelHoverMarkdown(label));
                }

                // PlayAnimation の番号と SetAnimation の引数の番号なら、フィールドエフェクトの説明
                const effect = fieldEffectHoverAt(
                    documentLines(document), position.line, position.character, name => store.findAny(name), store.fieldEffects);
                if (effect) {
                    return new vscode.Hover(new vscode.MarkdownString(effect));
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

                // 大文字小文字を区別せずに Hover を表示 (別名なら元の命令の説明)
                const cmd = store.find(word) ?? store.findAlias(word);
                if (cmd) {
                    const md = new vscode.MarkdownString(hoverToMarkdown(cmd.hover));
                    return new vscode.Hover(md);
                }
            }
        })
    );
}
