// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { parseLines, findCommandSpans } from './core';
import { CommandStore } from './commandStore';
import { documentLines } from './documentLines';

// ===============================
// Semantic tokens legend / token types
// ===============================
const legend = new vscode.SemanticTokensLegend([
    "g3sCommand",
    "g3sString"
]);
const tokenTypeCommand = 0;
const tokenTypeString = 1;

// ===============================
// 色分け (命令と、#Text / #Braille ブロックの中身)
// ===============================
export function registerSemanticTokensProvider(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider(
        { language: "gen3script" },
        {
            // commands.csv を読み込み直したら色分けし直す
            onDidChangeSemanticTokens: store.onDidChange,

            async provideDocumentSemanticTokens(document) {
                return buildTokens(document, legend, store);
            }
        },
        legend
    ));
}

// ===============================
// トークン生成共通関数
// ===============================
async function buildTokens(
    document: vscode.TextDocument,
    legend: vscode.SemanticTokensLegend,
    store: CommandStore
) {
    const builder = new vscode.SemanticTokensBuilder(legend);
    const infos = parseLines(documentLines(document));

    // 命令: 命令の行の先頭のトークン、ブロックの開始・終了の行
    // (行頭の字下げを含めて行内の列で数えるので、字下げしても位置がずれない)
    const spans = findCommandSpans(infos, store.names);
    let next = 0;

    infos.forEach((info, line) => {
        while (next < spans.length && spans[next].line === line) {
            builder.push(line, spans[next].start, spans[next].length, tokenTypeCommand, 0);
            next++;
        }
        // #Text / #Braille ブロックの中身は、行の途中の // や \/ も文字として出力されるので、
        // 行全体を string で塗り直す (行頭が // のコメント行はトークンを付けず、文法定義のコメント色のまま)
        if (info.kind === "blockContent" && info.block !== "thumb") {
            const length = document.lineAt(line).text.length;
            if (length > 0) {
                builder.push(line, 0, length, tokenTypeString, 0);
            }
        }
    });

    return builder.build();
}
