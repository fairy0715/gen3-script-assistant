// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';

/** 文書の各行 */
export function documentLines(document: vscode.TextDocument): string[] {
    const lines: string[] = [];
    for (let i = 0; i < document.lineCount; i++) {
        lines.push(document.lineAt(i).text);
    }
    return lines;
}
