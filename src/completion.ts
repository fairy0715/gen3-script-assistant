// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { CommandDef, completionCommands, completionPlace } from './core';
import { CommandStore } from './commandStore';
import { documentLines } from './documentLines';

// ===============================
// 補完 (commands.csv の命令と、文字表・点字表の文字)
// ===============================
// 命令の行では命令だけ、#Text / #Braille の中では文字表・点字表の detail のある文字 ([Player]・\n・[数符] など) と
// ブロックを閉じる命令だけを出す。コメントの中では出さない
export function registerCompletionProvider(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(
        vscode.languages.registerCompletionItemProvider(
            "gen3script",
            {
                async provideCompletionItems(document, position) {
                    const lines = documentLines(document).slice(0, position.line + 1);
                    const place = completionPlace(lines, position.line, position.character);
                    const commands = completionCommands(store.commands, place, store.tables);

                    const lineText = document.lineAt(position).text;
                    const prefix = lineText.slice(0, position.character);

                    // 直前の「記号の連続」だけを抽出する
                    const symbolMatch2 = prefix.match(/[^A-Za-z0-9\s]+$/);
                    const typedSymbol = symbolMatch2 ? symbolMatch2[0] : "";

                    // 入力された最後の1文字を取得（記号判定用）
                    const lastChar = prefix.slice(-1);

                    // 記号で始まるコマンドだけに絞り込む
                    const filtered = commands.filter((cmd: CommandDef) => {
                        return cmd.name.startsWith(typedSymbol);
                    });


                    return filtered.map((cmd: CommandDef) => {
                        const item = new vscode.CompletionItem(cmd.name, vscode.CompletionItemKind.Function);

                        // 表示は CSV の name をそのまま
                        item.label = cmd.name;

                        // 先頭記号を除いたテキスト（例: "#text" → "text"）
                        const stripped = cmd.name.replace(/^[^A-Za-z0-9]+/, "");

                        // 記号付きでも無しでもヒットするように filterText を広めに
                        item.filterText = `${cmd.name} ${stripped}`;

                        // 記号重複防止ロジック
                        const symbolMatch = cmd.name.match(/^[^A-Za-z0-9]+/);
                        const symbol = symbolMatch ? symbolMatch[0] : "";
                        const userHasSymbol = prefix.endsWith(typedSymbol);

                        item.insertText = userHasSymbol
                            ? cmd.name.slice(typedSymbol.length)
                            : cmd.name;

                        item.detail = cmd.detail;
                        return item;
                    });
                }
            },
            "#", "'", "[", "\\" // ここの文字を入力した際にも補完を起動する
        )
    );
}
