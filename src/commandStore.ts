// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import {
    parseCommandsCsv, parseCharTableCsv, checkCommandsCsv, checkCharTableCsv, formatCsvProblem, parseAliasCsv, commandsByName,
    aliasCommands, aliasTableNames, CommandDef, CharTables, CsvProblem, CommandAlias, EMPTY_TABLES, FIX_ALIAS_TABLE,
    parseFieldEffectCsv, checkFieldEffectCsv, FieldEffect, parseArgValueCsv, checkArgValueCsv, ArgValue,
} from './core';

/** commands.csv と同じフォルダにある文字表・点字表のファイル名 */
const TABLE_FILES: Record<keyof CharTables, string> = {
    text: "character_j.csv",
    braille: "braille_j.csv",
};

/** commands.csv と同じフォルダにあるフィールドエフェクトの表 (PlayAnimation の番号の補完・ホバーと一覧に使う) */
const FIELD_EFFECT_FILE = "field_effects.csv";

/** commands.csv と同じフォルダにある命令の引数の値の表 (Trainer の戦闘タイプなど。補完・ホバー・シグネチャヘルプに使う) */
const ARG_VALUE_FILE = "arg_values.csv";

/** 別名の表のファイル名 (設定 gen3script.aliases の名前から作る。commands.csv と同じフォルダ) */
function aliasFileName(name: string): string {
    return `aliases_${name}.csv`;
}

/** 設定: 補完に出す別名の表の名前 (aliases_<名前>.csv の <名前>) */
function aliasSetting(): string[] {
    const names = vscode.workspace.getConfiguration("gen3script").get<unknown>("aliases");
    return Array.isArray(names)
        ? [...new Set(names.filter((n): n is string => typeof n === "string").map(n => n.trim()).filter(n => n))]
        : [];
}

/**
 * commands.csv から読み込んだ命令の一覧と、同じフォルダの文字表・点字表。
 * - CSV は設定 (gen3script.compilerPath) の gen3-script-compiler のフォルダの data から読む
 * - CSV が変わったら読み込み直し、onDidChange で知らせる (色分けの更新などはこれを受けて行う)
 * - commands.csv の書き誤りは、CSV のその行の診断として「問題」パネルに出す
 * - 設定 (gen3script.aliases) で選んだ別名の表も読む (補完・ホバー・診断のメッセージに使う)
 * - 中身に合った名前の表 (aliases_fix.csv) は、コンパイラも読むので設定によらず読み、今の名前と同じように扱う
 *   (find・names・allCommands に入る。補完に出すかは completion.ts が設定 gen3script.fixNames で決める)
 * - フィールドエフェクトの表 (field_effects.csv) があれば読む (PlayAnimation の番号の補完・ホバーと一覧に使う)
 * - 命令の引数の値の表 (arg_values.csv) があれば読む (引数の値の補完・ホバー・シグネチャヘルプに使う)
 */
export class CommandStore implements vscode.Disposable {
    private list: CommandDef[] = [];
    private charTables: CharTables = EMPTY_TABLES;
    private byName = new Map<string, CommandDef>();     // 命令名 (小文字) → 命令
    private nameSet = new Set<string>();                // 命令名 (小文字)
    private aliasList: CommandAlias[] = [];
    private aliasByName = new Map<string, CommandDef>(); // 別名 (小文字) → 命令
    private fixList: CommandAlias[] = [];                // 中身に合った名前 (aliases_fix.csv)
    private allList: CommandDef[] = [];                  // commands.csv の命令と、中身に合った名前の命令
    private effectList: FieldEffect[] = [];              // フィールドエフェクトの表 (field_effects.csv)
    private argValueList: ArgValue[] = [];               // 命令の引数の値の表 (arg_values.csv)
    private readonly changeEmitter = new vscode.EventEmitter<void>();
    private readonly csvDiagnostics = vscode.languages.createDiagnosticCollection("gen3script-csv");
    /** 命令の一覧を読み込み直したとき */
    readonly onDidChange = this.changeEmitter.event;

    // commands.csv の変更の監視 (パスが変わるたびに作り直す)
    private watcher: vscode.FileSystemWatcher | null = null;
    private reloadTimer: NodeJS.Timeout | null = null;

    constructor(private readonly log: vscode.LogOutputChannel) {}

    /** 読み込み済みの命令の一覧 (commands.csv) */
    get commands(): readonly CommandDef[] {
        return this.list;
    }

    /** commands.csv の命令と、中身に合った名前 (name だけを替えた命令)。診断・整形に使う */
    get allCommands(): readonly CommandDef[] {
        return this.allList;
    }

    /** 中身に合った名前 (aliases_fix.csv の別名) */
    get fixNames(): readonly CommandAlias[] {
        return this.fixList;
    }

    /** #Text 用の文字表と #Braille 用の点字表 (補完とホバーに使う) */
    get tables(): CharTables {
        return this.charTables;
    }

    /** フィールドエフェクトの表 (field_effects.csv。ないときは空) */
    get fieldEffects(): readonly FieldEffect[] {
        return this.effectList;
    }

    /** 命令の引数の値の表 (arg_values.csv。ないときは空) */
    get argValues(): readonly ArgValue[] {
        return this.argValueList;
    }

    /** 命令名 (大文字・小文字を区別しない) か別名で命令を引く */
    findAny(name: string): CommandDef | undefined {
        return this.find(name) ?? this.findAlias(name);
    }

    /** 命令名 (小文字) の一覧 (中身に合った名前も) */
    get names(): Set<string> {
        return this.nameSet;
    }

    /** 命令名 (大文字・小文字を区別しない。中身に合った名前も) で命令を引く。同じ名前が複数あるときは CSV の先の行 */
    find(name: string): CommandDef | undefined {
        return this.byName.get(name.toLowerCase());
    }

    /** 別名の表から読んだ別名 (設定で選んだ表の順) */
    get aliases(): readonly CommandAlias[] {
        return this.aliasList;
    }

    /** 別名 (小文字) → 命令 */
    get aliasMap(): ReadonlyMap<string, CommandDef> {
        return this.aliasByName;
    }

    /** 別名 (大文字・小文字を区別しない) が指す命令 */
    findAlias(name: string): CommandDef | undefined {
        return this.aliasByName.get(name.toLowerCase());
    }

    /** gen3-script-compiler の data フォルダにある、設定で選べる別名の表の名前。フォルダが未設定・読めないときは null */
    async aliasTables(): Promise<string[] | null> {
        const compilerDir = getCompilerDir();
        if (!compilerDir) {
            return null;
        }
        try {
            return aliasTableNames(await fs.promises.readdir(path.join(compilerDir, "data")));
        } catch (e) {
            this.log.warn(`別名の表を探せません: ${path.join(compilerDir, "data")}: ${e}`);
            return null;
        }
    }

    /**
     * commands.csv を読み込み、補完・ホバー・色分けに反映する。
     * showMessage: 読み込めたことを知らせる (コマンド・設定の変更から呼んだとき)
     * rewatch:     CSV の監視を作り直す (パスが変わったかもしれないとき)
     */
    async reload(showMessage: boolean, rewatch = true): Promise<void> {
        const compilerDir = getCompilerDir();
        const csvPath = compilerDir ? path.join(compilerDir, "data", "commands.csv") : "";
        if (rewatch) {
            this.watch(csvPath);
        }
        this.csvDiagnostics.clear();

        const openSettings = "設定を開く";
        const offerSettings = (choice: string | undefined) => {
            if (choice === openSettings) {
                void vscode.commands.executeCommand("workbench.action.openSettings", "gen3script.compilerPath");
            }
        };
        if (!csvPath) {
            this.effectList = [];
            this.argValueList = [];
            this.set([], EMPTY_TABLES, [], []);
            void vscode.window.showWarningMessage(
                "Gen3 Script: gen3-script-compiler のフォルダを設定してください", openSettings).then(offerSettings);
            return;
        }

        let text: string;
        try {
            text = await fs.promises.readFile(csvPath, "utf8");
        } catch (e) {
            this.effectList = [];
            this.argValueList = [];
            this.set([], EMPTY_TABLES, [], []);
            this.log.error(`commands.csv を読み込めません: ${csvPath}: ${e}`);
            void vscode.window.showErrorMessage(
                `Gen3 Script: commands.csv を読み込めません: ${csvPath} (設定が gen3-script-compiler のフォルダか確かめてください)`,
                openSettings).then(offerSettings);
            return;
        }
        const commands = parseCommandsCsv(text);
        const tables = await this.loadTables(path.dirname(csvPath));
        const { fixNames, aliases } = await this.loadAliases(path.dirname(csvPath), commands);
        this.effectList = await this.loadFieldEffects(path.dirname(csvPath));
        this.argValueList = await this.loadArgValues(path.dirname(csvPath),
            new Set([...commands, ...aliasCommands(fixNames)].map(c => c.name.toLowerCase())));
        this.set(commands, tables, fixNames, aliases);

        this.log.info(`commands.csv を読み込みました (${this.list.length} 件): ${csvPath}`);
        // CSV の書き誤りは「問題」パネルと出力パネルに出す。エラー (値の中の改行・見出しの行・同じ名前の行) は通知もする
        // (値の中の改行と見出しの行の誤りはコンパイラが止まる。同じ名前の行は、その命令を使うと止まる。拡張は先の行を使って動く)
        const problems = checkCommandsCsv(text);
        this.setCsvDiagnostics(csvPath, text, problems);
        for (const p of problems) {
            if (p.severity === "error") {
                this.log.error(formatCsvProblem(p));
            } else {
                this.log.warn(formatCsvProblem(p));
            }
        }
        const errors = problems.filter(p => p.severity === "error");
        if (errors.length > 0) {
            const more = errors.length > 1 ? ` (ほか ${errors.length - 1} 件。「問題」パネルに出ています)` : "";
            void vscode.window.showErrorMessage(`Gen3 Script: ${formatCsvProblem(errors[0])}${more}`);
        }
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
        this.csvDiagnostics.dispose();
    }

    /** CSV の書き誤りを、そのファイルの行の診断として「問題」パネルに出す */
    private setCsvDiagnostics(filePath: string, text: string, problems: CsvProblem[]) {
        const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
        this.csvDiagnostics.set(vscode.Uri.file(filePath), problems.map(p => new vscode.Diagnostic(
            new vscode.Range(p.line - 1, 0, p.line - 1, lines[p.line - 1]?.length ?? 0), p.message,
            p.severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning)));
    }

    /**
     * folder の文字表・点字表を読む。読めない表・前の形式の表・誤りのある表 (値の中の改行・見出しの行) は空にして知らせる
     * (補完とホバーに文字が出なくなるだけで、命令は使える。値の中の改行と見出しの行の誤りはコンパイラが止まるので、エラーとして知らせる)
     */
    private async loadTables(folder: string): Promise<CharTables> {
        const tables: Record<keyof CharTables, CommandDef[]> = { text: [], braille: [] };
        const problems: string[] = [];
        for (const kind of Object.keys(TABLE_FILES) as (keyof CharTables)[]) {
            const tablePath = path.join(folder, TABLE_FILES[kind]);
            try {
                const text = await fs.promises.readFile(tablePath, "utf8");
                const tableProblems = checkCharTableCsv(text);
                const rows = parseCharTableCsv(text);
                if (tableProblems.length > 0) {
                    this.setCsvDiagnostics(tablePath, text, tableProblems);
                    tableProblems.forEach(p => this.log.error(formatCsvProblem(p, TABLE_FILES[kind])));
                    const more = tableProblems.length > 1
                        ? ` (ほか ${tableProblems.length - 1} 件。「問題」パネルに出ています)` : "";
                    void vscode.window.showErrorMessage(
                        `Gen3 Script: ${formatCsvProblem(tableProblems[0], TABLE_FILES[kind])}${more}`);
                } else if (rows === null) {
                    problems.push(`${TABLE_FILES[kind]} が前の形式です (gen3-script-compiler を新しくしてください)`);
                    this.log.warn(`前の形式の表は読みません (見出しの行 name,opcode,detail,hover がない): ${tablePath}`);
                } else {
                    tables[kind] = rows;
                    this.log.info(`${TABLE_FILES[kind]} を読み込みました (${rows.length} 件): ${tablePath}`);
                }
            } catch (e) {
                problems.push(`${TABLE_FILES[kind]} を読み込めません`);
                this.log.warn(`${TABLE_FILES[kind]} を読み込めません: ${tablePath}: ${e}`);
            }
        }
        if (problems.length > 0) {
            void vscode.window.showWarningMessage(
                `Gen3 Script: ${problems.join("。")}。#Text / #Braille の中の補完とホバーに文字が出ません`);
        }
        return tables;
    }

    /**
     * folder の中身に合った名前の表 (aliases_fix.csv。ないときは何もしない) と、別名の表のうち設定で選んだものを読む。
     * 設定で選んだ表が読めなければ知らせて飛ばす。設定の fix は、gen3script.fixNames で選ぶものなので警告して使わない。
     * 表の書き誤りは「問題」パネルに出し、エラー (値の中の改行・見出しの行。その表は使わない) は通知もする
     */
    private async loadAliases(folder: string, commands: CommandDef[]):
        Promise<{ fixNames: CommandAlias[]; aliases: CommandAlias[] }> {
        const byName = commandsByName(commands);
        const fixFile = aliasFileName(FIX_ALIAS_TABLE);
        const fixNames = await this.loadAliasFile(folder, fixFile, byName, new Set()) ?? [];
        // 中身に合った名前と同じ名前は、ほかの表では使わない (先に読んだ別名として警告する)
        const aliases: CommandAlias[] = [];
        const missing: string[] = [];
        for (const name of aliasSetting()) {
            const fileName = aliasFileName(name);
            if (fileName.toLowerCase() === fixFile) {
                this.log.warn(`設定 gen3script.aliases の ${name} は使いません (${fixFile} は設定 gen3script.fixNames で補完に出します)`);
                continue;
            }
            const taken = new Set([...fixNames, ...aliases].map(a => a.name.toLowerCase()));
            const result = await this.loadAliasFile(folder, fileName, byName, taken);
            if (result === null) {
                missing.push(fileName);
            } else {
                aliases.push(...result);
            }
        }
        if (missing.length > 0) {
            void vscode.window.showWarningMessage(
                `Gen3 Script: 別名の表 ${missing.join("・")} を読み込めません (設定 gen3script.aliases の名前を確かめてください)`);
        }
        return { fixNames, aliases };
    }

    /** folder の別名の表を1つ読む。読めなければ null (ログにだけ書く)。taken は先に読んだ別名 (小文字) */
    private async loadAliasFile(folder: string, fileName: string, byName: ReadonlyMap<string, CommandDef>,
        taken: ReadonlySet<string>): Promise<CommandAlias[] | null> {
        const aliasPath = path.join(folder, fileName);
        let text: string;
        try {
            text = await fs.promises.readFile(aliasPath, "utf8");
        } catch (e) {
            this.log.warn(`${fileName} を読み込めません: ${aliasPath}: ${e}`);
            return null;
        }
        const result = parseAliasCsv(text, byName, taken);
        this.setCsvDiagnostics(aliasPath, text, result.problems);
        for (const p of result.problems) {
            if (p.severity === "error") {
                this.log.error(formatCsvProblem(p, fileName));
            } else {
                this.log.warn(formatCsvProblem(p, fileName));
            }
        }
        const errors = result.problems.filter(p => p.severity === "error");
        if (errors.length > 0) {
            void vscode.window.showErrorMessage(`Gen3 Script: ${formatCsvProblem(errors[0], fileName)}`);
        } else {
            this.log.info(`${fileName} を読み込みました (${result.aliases.length} 件): ${aliasPath}`);
        }
        return result.aliases;
    }

    /**
     * folder のフィールドエフェクトの表を読む。ないときは空 (ログにだけ書く)。
     * 表の書き誤りは「問題」パネルに出し、エラー (値の中の改行・見出しの行。表は使わない) は通知もする
     */
    private async loadFieldEffects(folder: string): Promise<FieldEffect[]> {
        const effectPath = path.join(folder, FIELD_EFFECT_FILE);
        let text: string;
        try {
            text = await fs.promises.readFile(effectPath, "utf8");
        } catch (e) {
            this.log.info(`${FIELD_EFFECT_FILE} を読み込めません: ${effectPath}: ${e}`);
            return [];
        }
        const problems = checkFieldEffectCsv(text);
        this.setCsvDiagnostics(effectPath, text, problems);
        for (const p of problems) {
            if (p.severity === "error") {
                this.log.error(formatCsvProblem(p, FIELD_EFFECT_FILE));
            } else {
                this.log.warn(formatCsvProblem(p, FIELD_EFFECT_FILE));
            }
        }
        const errors = problems.filter(p => p.severity === "error");
        if (errors.length > 0) {
            void vscode.window.showErrorMessage(`Gen3 Script: ${formatCsvProblem(errors[0], FIELD_EFFECT_FILE)}`);
            return [];
        }
        const effects = parseFieldEffectCsv(text) ?? [];
        this.log.info(`${FIELD_EFFECT_FILE} を読み込みました (${effects.length} 件): ${effectPath}`);
        return effects;
    }

    /**
     * folder の命令の引数の値の表を読む。ないときは空 (ログにだけ書く)。
     * 表の書き誤りは「問題」パネルに出し、エラー (値の中の改行・見出しの行。表は使わない) は通知もする
     */
    private async loadArgValues(folder: string, commandNames: ReadonlySet<string>): Promise<ArgValue[]> {
        const valuePath = path.join(folder, ARG_VALUE_FILE);
        let text: string;
        try {
            text = await fs.promises.readFile(valuePath, "utf8");
        } catch (e) {
            this.log.info(`${ARG_VALUE_FILE} を読み込めません: ${valuePath}: ${e}`);
            return [];
        }
        const problems = checkArgValueCsv(text, commandNames);
        this.setCsvDiagnostics(valuePath, text, problems);
        for (const p of problems) {
            if (p.severity === "error") {
                this.log.error(formatCsvProblem(p, ARG_VALUE_FILE));
            } else {
                this.log.warn(formatCsvProblem(p, ARG_VALUE_FILE));
            }
        }
        const errors = problems.filter(p => p.severity === "error");
        if (errors.length > 0) {
            void vscode.window.showErrorMessage(`Gen3 Script: ${formatCsvProblem(errors[0], ARG_VALUE_FILE)}`);
            return [];
        }
        const values = parseArgValueCsv(text) ?? [];
        this.log.info(`${ARG_VALUE_FILE} を読み込みました (${values.length} 件): ${valuePath}`);
        return values;
    }

    private set(commands: CommandDef[], tables: CharTables, fixNames: CommandAlias[], aliases: CommandAlias[]) {
        this.list = commands;
        this.charTables = tables;
        this.fixList = fixNames;
        this.allList = [...commands, ...aliasCommands(fixNames)];
        this.byName = commandsByName(this.allList);
        this.nameSet = new Set(this.byName.keys());
        this.aliasList = aliases;
        this.aliasByName = new Map(aliases.map(a => [a.name.toLowerCase(), a.command]));
        this.changeEmitter.fire();
    }

    /** CSV (commands.csv・文字表・点字表・別名の表・フィールドエフェクトの表・引数の値の表) が変わったら読み込み直す (保存の途中で何度も呼ばれるので少し待つ) */
    private watch(csvPath: string) {
        this.watcher?.dispose();
        this.watcher = null;
        if (!csvPath) {
            return;
        }
        const files = [path.basename(csvPath), ...Object.values(TABLE_FILES), aliasFileName("*"), FIELD_EFFECT_FILE, ARG_VALUE_FILE];
        this.watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.file(path.dirname(csvPath)), `{${files.join(",")}}`));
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

/**
 * 設定の gen3-script-compiler のフォルダ。相対パスはワークスペース (最初のフォルダ) を基準にする。未設定なら ""
 * compiler.py などのファイルを指定したときは、そのファイルのあるフォルダ
 */
function getCompilerDir(): string {
    let dir = (vscode.workspace.getConfiguration("gen3script").get<string>("compilerPath") ?? "")
        .trim()
        .replace(/^"(.*)"$/, "$1")   // ダブルクォーテーション除去
        .trim();
    if (dir && !path.isAbsolute(dir)) {
        const folder = vscode.workspace.workspaceFolders?.[0];
        if (folder) {
            dir = path.join(folder.uri.fsPath, dir);
        }
    }
    try {
        if (dir && fs.statSync(dir).isFile()) {
            dir = path.dirname(dir);
        }
    } catch {
        // ないパスはそのまま (読み込むときにエラーを出す)
    }
    return dir;
}
