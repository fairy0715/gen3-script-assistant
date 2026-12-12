// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import {
    CommandDef, completionCommands, completionPlace, fieldEffectCompletionAt, fieldEffectInsertText, fieldEffectMarkdown,
    fieldEffectNumber, argValueCompletionAt, argValueInsertText, argValueMarkdown, argValueNumber,
} from './core';
import { CommandStore } from './commandStore';
import { documentLines } from './documentLines';

// ===============================
// 補完 (commands.csv の命令と、文字表・点字表の文字)
// ===============================
// 命令の行では命令だけ、#Text / #Braille の中では文字表・点字表の detail のある文字 ([Player]・\n・[数符] など) と
// ブロックを閉じる命令だけを出す。コメントの中では出さない
// 命令の行では、設定で選んだ別名の表の別名も出す。選ぶと commands.csv の命令名を入れる (スクリプトには別名を残さない)
// 中身に合った名前 (aliases_fix.csv) は設定 gen3script.fixNames で、出さない・選ぶと今の名前を入れる・その名前を入れる、を選ぶ
// PlayAnimation の番号の所では、フィールドエフェクトの番号だけを出す (名前でも絞り込める)。
// 選ぶと番号と名前のコメントを入れる (0x19 // PokecenterHeal)。
// 引数の値の表 (arg_values.csv) に値のある引数 (Trainer の戦闘タイプなど) でも、その値だけを出し、選ぶと値と説明のコメントを入れる。
// 空白を打ったときは、この2つの所でだけ出す
export function registerCompletionProvider(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(
        vscode.languages.registerCompletionItemProvider(
            "gen3script",
            {
                async provideCompletionItems(document, position, _token, context) {
                    const lines = documentLines(document).slice(0, position.line + 1);
                    const effectPlace = fieldEffectCompletionAt(lines, position.line, position.character, name => store.findAny(name));
                    if (effectPlace) {
                        const range = new vscode.Range(position.line, effectPlace.start, position.line, effectPlace.end);
                        return store.fieldEffects.map((effect, i) => {
                            const number = fieldEffectNumber(effect);
                            const item = new vscode.CompletionItem(
                                { label: number, description: effect.name }, vscode.CompletionItemKind.EnumMember);
                            item.filterText = `${number} ${effect.name}`;
                            item.sortText = String(i).padStart(4, "0");
                            item.insertText = fieldEffectInsertText(effect, effectPlace.rest);
                            item.range = range;
                            item.detail = effect.detail;
                            item.documentation = new vscode.MarkdownString(fieldEffectMarkdown(effect));
                            return item;
                        });
                    }
                    const valuePlace = argValueCompletionAt(lines, position.line, position.character,
                        name => store.findAny(name), store.argValues);
                    if (valuePlace) {
                        const range = new vscode.Range(position.line, valuePlace.start, position.line, valuePlace.end);
                        return valuePlace.values.map((value, i) => {
                            const number = argValueNumber(value.value);
                            const item = new vscode.CompletionItem(
                                { label: number, description: value.detail }, vscode.CompletionItemKind.EnumMember);
                            item.filterText = `${number} ${value.detail}`;
                            item.sortText = String(i).padStart(4, "0");
                            item.insertText = argValueInsertText(value, valuePlace.rest);
                            item.range = range;
                            item.documentation = new vscode.MarkdownString(argValueMarkdown(value));
                            return item;
                        });
                    }
                    if (context.triggerCharacter === " ") {
                        return [];
                    }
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


                    const items = filtered.map((cmd: CommandDef) => {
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

                    // 別名: 右に今の命令名を出し、detail は元の命令と同じ (別名は記号で始まらない)
                    if (place === "code" && typedSymbol === "") {
                        const fixNames = vscode.workspace.getConfiguration("gen3script", document).get<string>("fixNames", "insertCurrent");
                        if (fixNames === "insertCurrent" || fixNames === "insertFix") {
                            for (const alias of store.fixNames) {
                                const item = new vscode.CompletionItem(
                                    { label: alias.name, description: alias.command.name }, vscode.CompletionItemKind.Function);
                                item.filterText = alias.name;
                                item.insertText = fixNames === "insertFix" ? alias.name : alias.command.name;
                                item.detail = alias.command.detail;
                                items.push(item);
                            }
                        }
                        for (const alias of store.aliases) {
                            const item = new vscode.CompletionItem(
                                { label: alias.name, description: alias.command.name }, vscode.CompletionItemKind.Function);
                            item.filterText = alias.name;
                            item.insertText = alias.command.name;
                            item.detail = alias.command.detail;
                            items.push(item);
                        }
                    }
                    return items;
                }
            },
            "#", "'", "[", "\\", " " // ここの文字を入力した際にも補完を起動する (空白は PlayAnimation の番号と引数の値の表の所だけ)
        )
    );
}
