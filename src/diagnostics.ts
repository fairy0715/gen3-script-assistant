// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import {
    parseLines, checkLabels, checkThumb, checkDeprecated, checkUnknownCommands, checkBlocks, checkArgs, checkAsserts,
    checkInlineSlashes, checkHexNotation, debounceByKey, Severity,
} from './core';
import { documentLines } from './documentLines';
import { CommandStore } from './commandStore';

/** 設定: 非推奨の命令・文字を警告するか (既定はする) */
function warnDeprecated(document: vscode.TextDocument): boolean {
    return vscode.workspace.getConfiguration("gen3script", document).get<boolean>("warnDeprecated", true);
}

// ===============================
// 文書ごとの debounce
// ===============================
// 文書ごとに別のタイマーを使う (1つのタイマーを共有すると、2つの文書を続けて編集したときに
// 先の文書の処理が取り消される)
function debounceByDocument(fn: (doc: vscode.TextDocument) => void, delay: number) {
    return debounceByKey(fn, delay, doc => doc.uri.toString());
}

// ===============================
// 診断の登録
// ===============================
/** 診断を登録し、1つの文書を診断する関数を返す (起動時に開いている文書の診断に使う) */
export function registerDiagnostics(
    context: vscode.ExtensionContext, store: CommandStore): (document: vscode.TextDocument) => Promise<void> {
    const diagnostics = vscode.languages.createDiagnosticCollection("gen3script");
    context.subscriptions.push(diagnostics);

    // ===============================
    // 診断（未定義ラベル検出）
    // ===============================
    async function validateDocument(document: vscode.TextDocument) {
        if (document.languageId !== "gen3script") { return; }
        // debounce の待ちの間に閉じた文書は診断しない (閉じたときに消した診断が戻らないように)
        if (document.isClosed) { return; }

        const diags: vscode.Diagnostic[] = [];

        const severities: Record<Severity, vscode.DiagnosticSeverity> = {
            error: vscode.DiagnosticSeverity.Error,
            warning: vscode.DiagnosticSeverity.Warning,
            information: vscode.DiagnosticSeverity.Information,
        };
        const lines = documentLines(document);
        const infos = parseLines(lines);
        // ラベル (定義・参照・二重定義・名前の書き方) と #Thumb の GBA の CPU にない命令、
        // 説明に「（非推奨）」とある命令・文字 (設定で切り替える)
        // commands.csv にない命令 (命令を読み込めているときだけ)、命令の引数 (commands.csv の args 列の型)、#Assert の条件、
        // #Text / #Braille の中の行の途中の //、16進の書き方 (#Text / #Braille の \xAB と {ABCD}、#Raw)
        const problems = [...checkBlocks(infos), ...checkUnknownCommands(infos, store.names, store.aliasMap), ...checkArgs(infos, store.allCommands), ...checkAsserts(infos),
            ...checkLabels(infos), ...checkThumb(lines, infos), ...checkInlineSlashes(lines, infos), ...checkHexNotation(lines, infos)];
        if (warnDeprecated(document)) {
            problems.push(...checkDeprecated(lines, infos, store.allCommands, store.tables));
        }
        for (const p of problems) {
            diags.push(new vscode.Diagnostic(
                new vscode.Range(p.line, p.start, p.endLine ?? p.line, p.end), p.message, severities[p.severity]));
        }

        diagnostics.set(document.uri, diags);
    }

    // デバウンス版 validateDocument（200ms。文書ごと）
    const debouncedValidate = debounceByDocument(doc => {
        void validateDocument(doc);
    }, 200);

    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(event => {
            debouncedValidate(event.document);
        }),
        vscode.workspace.onDidOpenTextDocument(doc => {
            debouncedValidate(doc);
        }),
        // 閉じた文書の診断を消す
        vscode.workspace.onDidCloseTextDocument(doc => {
            diagnostics.delete(doc.uri);
        }),
        // CSV を読み込み直したときと、非推奨の警告の設定を変えたときは、開いている文書を診断し直す
        store.onDidChange(() => {
            vscode.workspace.textDocuments.forEach(doc => debouncedValidate(doc));
        }),
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration("gen3script.warnDeprecated")) {
                vscode.workspace.textDocuments.forEach(doc => debouncedValidate(doc));
            }
        })
    );

    return validateDocument;
}
