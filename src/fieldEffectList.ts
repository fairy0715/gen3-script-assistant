// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { CommandStore } from './commandStore';
import { fieldEffectTable } from './core';

/** 一覧の文書の URI (読み取り専用。中身は field_effects.csv から作る) */
const LIST_URI = vscode.Uri.from({ scheme: "gen3script-list", path: "/field_effects.md" });

// ===============================
// フィールドエフェクトの一覧 (field_effects.csv を Markdown の表にして、プレビューのタブに開く)
// ===============================
// CSV を読み込み直したら、開いている一覧も新しくする
export function registerFieldEffectList(context: vscode.ExtensionContext, store: CommandStore) {
    const changeEmitter = new vscode.EventEmitter<vscode.Uri>();
    context.subscriptions.push(
        changeEmitter,
        vscode.workspace.registerTextDocumentContentProvider(LIST_URI.scheme, {
            onDidChange: changeEmitter.event,
            provideTextDocumentContent: () => fieldEffectTable(store.fieldEffects),
        }),
        store.onDidChange(() => changeEmitter.fire(LIST_URI)),
        vscode.commands.registerCommand("gen3script.openFieldEffectList", async () => {
            if (store.fieldEffects.length === 0) {
                void vscode.window.showWarningMessage(
                    "Gen3 Script: field_effects.csv を読み込めません (gen3-script-compiler の data フォルダにあるか確かめてください)");
                return;
            }
            await vscode.commands.executeCommand("markdown.showPreview", LIST_URI);
        }),
    );
}
