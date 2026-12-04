// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { parseCommandsCsv, CommandDef } from './core';

/**
 * commands.csv から読み込んだ命令の一覧。
 * - CSV のパスは設定 (gen3script.commandsCsvPath) から決める
 * - CSV が変わったら読み込み直し、onDidChange で知らせる (色分けの更新などはこれを受けて行う)
 */
export class CommandStore implements vscode.Disposable {
    private list: CommandDef[] = [];
    private byName = new Map<string, CommandDef>();     // 命令名 (小文字) → 命令
    private nameSet = new Set<string>();                // 命令名 (小文字)
    private readonly changeEmitter = new vscode.EventEmitter<void>();
    /** 命令の一覧を読み込み直したとき */
    readonly onDidChange = this.changeEmitter.event;

    // commands.csv の変更の監視 (パスが変わるたびに作り直す)
    private watcher: vscode.FileSystemWatcher | null = null;
    private reloadTimer: NodeJS.Timeout | null = null;

    constructor(private readonly log: vscode.LogOutputChannel) {}

    /** 読み込み済みの命令の一覧 */
    get commands(): readonly CommandDef[] {
        return this.list;
    }

    /** 命令名 (小文字) の一覧 */
    get names(): Set<string> {
        return this.nameSet;
    }

    /** 命令名 (大文字・小文字を区別しない) で命令を引く。同じ名前が複数あるときは CSV の先の行 */
    find(name: string): CommandDef | undefined {
        return this.byName.get(name.toLowerCase());
    }

    /**
     * commands.csv を読み込み、補完・ホバー・色分けに反映する。
     * showMessage: 読み込めたことを知らせる (コマンド・設定の変更から呼んだとき)
     * rewatch:     CSV の監視を作り直す (パスが変わったかもしれないとき)
     */
    async reload(showMessage: boolean, rewatch = true): Promise<void> {
        const csvPath = getCsvPath();
        if (rewatch) {
            this.watch(csvPath);
        }

        if (!csvPath) {
            this.set([]);
            const openSettings = "設定を開く";
            void vscode.window.showWarningMessage(
                "Gen3 Script: commands.csv のパスを設定してください (gen3-script-compiler の data/commands.csv)",
                openSettings
            ).then(choice => {
                if (choice === openSettings) {
                    void vscode.commands.executeCommand("workbench.action.openSettings", "gen3script.commandsCsvPath");
                }
            });
            return;
        }

        try {
            this.set(parseCommandsCsv(await fs.promises.readFile(csvPath, "utf8")));
        } catch (e) {
            this.set([]);
            this.log.error(`commands.csv を読み込めません: ${csvPath}: ${e}`);
            void vscode.window.showErrorMessage(`Gen3 Script: commands.csv を読み込めません: ${csvPath}`);
            return;
        }

        this.log.info(`commands.csv を読み込みました (${this.list.length} 件): ${csvPath}`);
        if (showMessage) {
            void vscode.window.showInformationMessage(`commands.csv を読み込みました (${this.list.length} 件)`);
        }
    }

    dispose(): void {
        this.watcher?.dispose();
        this.watcher = null;
        if (this.reloadTimer) {
            clearTimeout(this.reloadTimer);
            this.reloadTimer = null;
        }
        this.changeEmitter.dispose();
    }

    private set(commands: CommandDef[]) {
        this.list = commands;
        this.byName = new Map();
        for (const cmd of commands) {
            const key = cmd.name.toLowerCase();
            if (!this.byName.has(key)) {
                this.byName.set(key, cmd);
            }
        }
        this.nameSet = new Set(this.byName.keys());
        this.changeEmitter.fire();
    }

    /** CSV が変わったら読み込み直す (保存の途中で何度も呼ばれるので少し待つ) */
    private watch(csvPath: string) {
        this.watcher?.dispose();
        this.watcher = null;
        if (!csvPath) {
            return;
        }
        this.watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.file(path.dirname(csvPath)), path.basename(csvPath)));
        const schedule = () => {
            if (this.reloadTimer) {
                clearTimeout(this.reloadTimer);
            }
            this.reloadTimer = setTimeout(() => {
                this.reloadTimer = null;
                void this.reload(false, false);
            }, 300);
        };
        this.watcher.onDidChange(schedule);
        this.watcher.onDidCreate(schedule);
        this.watcher.onDidDelete(schedule);
    }
}

/** 設定の commands.csv のパス。相対パスはワークスペース (最初のフォルダ) を基準にする。未設定なら "" */
function getCsvPath(): string {
    let csvPath = (vscode.workspace.getConfiguration("gen3script").get<string>("commandsCsvPath") ?? "")
        .trim()
        .replace(/^"(.*)"$/, "$1")   // ダブルクォーテーション除去
        .trim();
    if (csvPath && !path.isAbsolute(csvPath)) {
        const folder = vscode.workspace.workspaceFolders?.[0];
        if (folder) {
            csvPath = path.join(folder.uri.fsPath, csvPath);
        }
    }
    return csvPath;
}
