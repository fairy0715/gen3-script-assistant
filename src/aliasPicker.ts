// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { CommandStore } from './commandStore';

// ===============================
// 別名の表を選ぶコマンド: data フォルダの aliases_<名前>.csv を一覧から選び、設定 gen3script.aliases に保存する
// ===============================

interface TargetItem extends vscode.QuickPickItem {
    target: vscode.ConfigurationTarget;
}

/** 設定の値 (名前の配列) を一覧の説明にする */
function describe(value: string[] | undefined): string {
    return value === undefined ? "" : value.length > 0 ? value.join("・") : "なし";
}

export function registerAliasTablePicker(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(vscode.commands.registerCommand("gen3script.selectAliasTables", async () => {
        const found = await store.aliasTables();
        if (found === null) {
            const openSettings = "設定を開く";
            const choice = await vscode.window.showWarningMessage(
                "Gen3 Script: gen3-script-compiler のフォルダを設定してください", openSettings);
            if (choice === openSettings) {
                void vscode.commands.executeCommand("workbench.action.openSettings", "gen3script.compilerPath");
            }
            return;
        }

        // 見つかった表と、今の設定にある表 (ファイルがないものも、外せるように出す)
        const config = vscode.workspace.getConfiguration("gen3script");
        const current = (config.get<unknown>("aliases") as unknown[] | undefined ?? [])
            .filter((name): name is string => typeof name === "string").map(name => name.trim()).filter(name => name);
        const names = [...new Set([...found, ...current])].sort((a, b) => a.localeCompare(b));
        if (names.length === 0) {
            void vscode.window.showInformationMessage(
                "Gen3 Script: gen3-script-compiler の data フォルダに別名の表 (aliases_<名前>.csv) がありません");
            return;
        }
        const picked = await vscode.window.showQuickPick(
            names.map(name => ({
                label: name,
                description: found.includes(name) ? `aliases_${name}.csv` : "ファイルがありません",
                picked: current.includes(name),
            })),
            { canPickMany: true, title: "補完に出す別名の表" });
        if (picked === undefined) {
            return;
        }

        // 保存先 (ワークスペースを開いていなければユーザー設定だけ)。今の値を説明に出す
        const inspected = config.inspect<string[]>("aliases");
        const targets: TargetItem[] = [
            { label: "ユーザー設定", description: describe(inspected?.globalValue), target: vscode.ConfigurationTarget.Global },
        ];
        if (vscode.workspace.workspaceFolders) {
            targets.push({
                label: "ワークスペース設定", description: describe(inspected?.workspaceValue),
                target: vscode.ConfigurationTarget.Workspace,
            });
        }
        const target = targets.length === 1
            ? targets[0]
            : await vscode.window.showQuickPick(targets, { title: "保存先" });
        if (target === undefined) {
            return;
        }
        await config.update("aliases", picked.map(item => item.label), target.target);
    }));
}
