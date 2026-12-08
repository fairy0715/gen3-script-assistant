// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import { foldingRanges } from './core';
import { documentLines } from './documentLines';

// ===============================
// 折りたたみ: #Text・#Braille・#Thumb ブロックと、#Org ごとの区間 (解析は core.ts)
// ===============================

export function registerFoldingProvider(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.languages.registerFoldingRangeProvider("gen3script", {
            provideFoldingRanges(document) {
                return foldingRanges(documentLines(document)).map(range => new vscode.FoldingRange(range.start, range.end));
            },
        }),
    );
}
