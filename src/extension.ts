// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { CommandStore } from './commandStore';
import { registerDiagnostics } from './diagnostics';
import { registerCompletionProvider } from './completion';
import { registerHoverProvider } from './hover';
import { registerSemanticTokensProvider } from './semanticTokens';
import { registerBlockAutoClose } from './autoClose';
import { registerNavigationProviders } from './navigation';
import { registerFoldingProvider } from './folding';
import { registerSignatureHelpProvider } from './signatureHelp';
import { registerFormattingProviders } from './formatting';
import { registerCodeActionProvider } from './codeActions';
import { registerAliasTablePicker } from './aliasPicker';
import { registerFieldEffectList } from './fieldEffectList';

// ===============================
// activate
// ===============================
export async function activate(context: vscode.ExtensionContext) {
    // ログ (出力パネルの「Gen3 Script」)
    const log = vscode.window.createOutputChannel("Gen3 Script", { log: true });
    context.subscriptions.push(log);

    // commands.csv の命令の一覧 (起動時・設定の変更時・CSV の変更時に、CSV を直接読む)
    const store = new CommandStore(log);
    context.subscriptions.push(store);

    context.subscriptions.push(
        vscode.commands.registerCommand(
            "gen3script.reloadCSV",
            async () => {
                await store.reload(true);
            }
        )
    );

    // 各種機能登録
    const validateDocument = registerDiagnostics(context, store);
    registerCompletionProvider(context, store);
    registerHoverProvider(context, store);
    registerSemanticTokensProvider(context, store);
    registerBlockAutoClose(context);
    registerNavigationProviders(context);
    registerFoldingProvider(context);
    registerSignatureHelpProvider(context, store);
    registerFormattingProviders(context, store);
    registerCodeActionProvider(context, store);
    registerAliasTablePicker(context, store);
    registerFieldEffectList(context, store);
    registerConfigWatcher(context, store);

    // commands.csv と文字表・点字表を読み込む (未設定ならコンパイラのフォルダの設定を促す)
    await store.reload(false);

    // activate 時点で既に開かれている gen3script ファイルも診断する
    // (.g3s を開いたことで起動したときは、まだエディターに表示されていないことがあるので、
    //  表示中のエディターではなく開いているすべての文書を見る)
    for (const document of vscode.workspace.textDocuments) {
        await validateDocument(document);
    }
}

// 設定の gen3-script-compiler のフォルダが変わったら読み込み直す。別名の表の設定が変わったときも
// (フォルダは同じなので、CSV の監視は作り直さず、読み込めたことも知らせない)
function registerConfigWatcher(context: vscode.ExtensionContext, store: CommandStore) {
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(async (event) => {
        if (event.affectsConfiguration("gen3script.compilerPath")) {
            await store.reload(true);
        } else if (event.affectsConfiguration("gen3script.aliases")) {
            await store.reload(false, false);
        }
    }));
}

// ===============================
// deactivate
// ===============================
// CSV の監視などの後片付けは、context.subscriptions に入れた CommandStore の dispose で行う
export function deactivate() {}
