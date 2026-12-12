// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

// ===============================
// 文書の解析 (vscode に依存しない部分)
// ===============================
// 行の種類の判定とラベルの検査を、コンパイラ (gen3-script-compiler) と同じ規則で行う。
// vscode を import しないので、src/test/core.test.ts から単体テストできる。

// ===============================
// debounce (キーごと)
// ===============================

/**
 * 最後の呼び出しから delay ミリ秒たったら fn を呼ぶ。待ち時間はキーごとに別に数える
 * (文書ごとにキーを分ければ、別の文書の呼び出しで取り消されない)
 */
export function debounceByKey<T>(fn: (value: T) => void, delay: number, keyOf: (value: T) => string) {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    return (value: T) => {
        const key = keyOf(value);
        const timer = timers.get(key);
        if (timer) {
            clearTimeout(timer);
        }
        timers.set(key, setTimeout(() => {
            timers.delete(key);
            fn(value);
        }, delay));
    };
}

// ===============================
// commands.csv
// ===============================

/** commands.csv の1行 (name, detail, hover, opcode, args など。列名はヘッダーの行に従う) */
export type CommandDef = Record<string, string> & { name: string };

/** 決まった形の見出しの行 (利用者は編集しない。コンパイラと同じ) */
const COMMANDS_HEADER = "name,opcode,args,detail,hover";
const TABLE_HEADER = "name,opcode,detail,hover";
/** 見出しの行にないといけない列 (detail・hover はなくてもよい) */
const COMMANDS_COLUMNS = ["name", "opcode", "args"];
const TABLE_COLUMNS = ["name", "opcode"];

/**
 * commands.csv の中身を読む。
 * - 先頭の BOM は無視する (メモ帳などで保存した UTF-8)
 * - 空行と # で始まる行 (コメント) は飛ばす。命令名が # で始まる行は "#Static" のように引用符で囲む
 * - "..." の中の , と "" (引用符そのもの) に対応する
 * - 引用符が閉じないまま終わる行 (値の中の改行) があるか、見出しの行が決まった形でなければ (name・opcode・args の列がない)
 *   命令はなし (コンパイラも止まる)。detail・hover の列がなければ空とする
 */
export function parseCommandsCsv(text: string): CommandDef[] {
    const table = parseCsvWithHeader(text, false);
    if (table === null || checkQuotes(text).length > 0 || checkHeader(table, COMMANDS_COLUMNS, COMMANDS_HEADER)) {
        return [];
    }
    return table.rows.map(row => ({ detail: "", hover: "", ...row }));
}

/**
 * 空行とコメントを除いた最初の行を見出しとして読む。行がなければ null。
 * headerLine は見出しの行、lineNumbers は rows のそれぞれのファイルでの行番号 (1 から)。
 * trimHeaders: 見出しの列名の前後の空白を除く (コンパイラは文字表・点字表だけ除く)
 * keyColumn: この列が空の行は読まない (commands.csv・文字表・点字表は name、別名の表は alias)
 */
function parseCsvWithHeader(text: string, trimHeaders: boolean, keyColumn = "name"): {
    headers: string[]; headerLine: number; rows: CommandDef[]; lineNumbers: number[]; hasExtra: boolean[];
} | null {
    const lines: { text: string; number: number }[] = [];
    text.replace(/^﻿/, "").split(/\r?\n/).forEach((line, i) => {
        const trimmed = line.trim();
        if (trimmed !== "" && !trimmed.startsWith("#")) {
            lines.push({ text: line, number: i + 1 });
        }
    });
    if (lines.length === 0) {
        return null;
    }

    const splitRow = (line: string): string[] => {
        const values: string[] = [];
        let current = "";
        let insideQuotes = false;
        for (let i = 0; i < line.length; i++) {
            const char = line[i];
            if (char === '"' && insideQuotes && line[i + 1] === '"') {
                current += '"';
                i++;
            } else if (char === '"') {
                insideQuotes = !insideQuotes;
            } else if (char === "," && !insideQuotes) {
                values.push(current);
                current = "";
            } else {
                current += char;
            }
        }
        values.push(current);
        return values;
    };

    const headers = splitRow(lines[0].text).map(h => trimHeaders ? h.trim() : h);
    const rows: CommandDef[] = [];
    const lineNumbers: number[] = [];
    const hasExtra: boolean[] = [];
    for (const line of lines.slice(1)) {
        const values = splitRow(line.text);
        const row: Record<string, string> = {};
        headers.forEach((h, i) => {
            row[h] = values[i] ?? "";
        });
        if (row[keyColumn]) {
            rows.push(row as CommandDef);
            lineNumbers.push(line.number);
            hasExtra.push(values.slice(headers.length).some(v => v.trim() !== ""));
        }
    }
    return { headers, headerLine: lines[0].number, rows, lineNumbers, hasExtra };
}

/** commands.csv・文字表・点字表の書き誤り。line はファイルの行番号 (1 から) */
export interface CsvProblem {
    line: number;
    severity: "error" | "warning";
    message: string;
}

/** 出力パネルと通知に出す形 (ファイル名と行番号を付ける) */
export function formatCsvProblem(problem: CsvProblem, fileName = "commands.csv"): string {
    return `${fileName} の ${problem.line} 行目: ${problem.message}`;
}

/**
 * 引用符 " が閉じないまま終わる行を調べる (コンパイラと同じ規則)。CSV は1行に1件を書き、値の中で改行しない決まり。
 * 閉じていなければ、値の中で改行したか、値の中の " を "" と書いていない。" の数が奇数なら閉じていない ("" は偶数のまま)。
 * コメントと空行は調べない
 */
function checkQuotes(text: string): CsvProblem[] {
    const problems: CsvProblem[] = [];
    text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((line, i) => {
        const trimmed = line.trim();
        if (trimmed !== "" && !trimmed.startsWith("#") && (line.split('"').length - 1) % 2 === 1) {
            problems.push({
                line: i + 1, severity: "error",
                message: '引用符 " が閉じないまま行が終わっています。1行に1件を書き、値の中で改行しないでください ' +
                    '(改行は \\n、値の中の " は "" と書きます)',
            });
        }
    });
    return problems;
}

/**
 * 見出しの行が決まった形か調べる (コンパイラと同じ規則)。columns の列がなければエラー。
 * 見出しの行を消した・# を付けた・並べ替えた・上に題名の行を足した、などの事故を知らせる
 */
function checkHeader(table: { headers: string[]; headerLine: number } | null,
    columns: string[], expected: string): CsvProblem | null {
    if (table === null) {
        return { line: 1, severity: "error", message: `見出しの行がありません。最初の行に ${expected} を書いてください` };
    }
    const missing = columns.filter(c => !table.headers.includes(c));
    if (missing.length === 0) {
        return null;
    }
    return {
        line: table.headerLine, severity: "error",
        message: `見出しの行が決まった形ではありません (${missing.join("・")} 列がありません)。${expected} に戻してください`,
    };
}

/**
 * commands.csv の書き誤りを調べる (コンパイラの CommandTable と同じ規則)。
 * - error:   引用符が閉じないまま終わる行 (値の中の改行)・見出しの行が決まった形でない (コンパイラは止まる。ほかは調べない)
 *            同じ name の行 (大文字小文字は区別しない)。その命令を使うとコンパイラはエラーで止まる
 * - warning: 名前の空白・見出しより多い列・読めない args 列 (書き誤りと思われるもの)と、
 *            同じ opcode で args が違う行 (逆コンパイルには先の行を使う)。ただし、両方の行の detail に
 *            ゲームの印があり、そのゲームが重ならなければ出さない (ゲームによって別の命令)
 */
export function checkCommandsCsv(text: string): CsvProblem[] {
    // 値の中の改行は、見出しより先にすべての行を調べる (コンパイラと同じ順。ほかは調べない)
    const quoteProblems = checkQuotes(text);
    if (quoteProblems.length > 0) {
        return quoteProblems;
    }
    const table = parseCsvWithHeader(text, false);
    const headerProblem = checkHeader(table, COMMANDS_COLUMNS, COMMANDS_HEADER);
    if (table === null || headerProblem) {
        return headerProblem ? [headerProblem] : [];
    }
    const problems: CsvProblem[] = [];
    const byName = new Map<string, number>();     // 命令名 (小文字) → rows の添字
    const byOpcode = new Map<number, number>();   // opcode → rows の添字
    table.rows.forEach((row, i) => {
        const line = table.lineNumbers[i];
        const warn = (message: string) => problems.push({ line, severity: "warning", message });

        // 書き誤りと思われる行
        if (/\s/.test(row.name)) {
            warn(`命令名「${row.name}」に空白があります。スクリプトでは使えません`);
        }
        if (table.hasExtra[i]) {
            warn(`${row.name} は見出しより列が多く、余った値は使われません (, を含む値は " で囲みます)`);
        }
        if (!row.name.startsWith("#") && !isArgsSpecValid(row.args ?? "")) {
            warn(`${row.name} の args 列 (${row.args}) を読めません。この命令を使うとコンパイラはエラーで止まります`);
        }

        // 同じ名前の行は、どちらを使うか決められない (コンパイラは後の行を登録しない)
        const key = row.name.toLowerCase();
        const sameName = byName.get(key);
        if (sameName !== undefined) {
            const first = table.rows[sameName];
            const note = first.name !== row.name ? " (大文字と小文字は区別しません)" : "";
            problems.push({
                line, severity: "error",
                message: `命令名 ${row.name} は ${table.lineNumbers[sameName]} 行目の ${first.name} と同じです${note}。` +
                    `この命令を使うとコンパイラはエラーで止まります`,
            });
            return;
        }
        byName.set(key, i);

        // # の命令と、opcode のない複合命令は逆コンパイルに使わない
        const opcodeText = (row.opcode ?? "").trim();
        if (row.name.startsWith("#") || !/^(0x)?[0-9a-f]+$/i.test(opcodeText)) {
            return;
        }
        const opcode = parseInt(opcodeText.replace(/^0x/i, ""), 16);
        const sameOpcode = byOpcode.get(opcode);
        if (sameOpcode === undefined) {
            byOpcode.set(opcode, i);
            return;
        }
        const first = table.rows[sameOpcode];
        const args = row.args ?? "";
        const firstArgs = first.args ?? "";
        if (inDifferentGames(first.detail ?? "", row.detail ?? "")) {
            return;     // ゲームによって別の命令 ([Em] と [海外版FRLG] など)
        }
        if (argsSpecKey(args) !== argsSpecKey(firstArgs)) {
            const hex = opcode.toString(16).toUpperCase().padStart(2, "0");
            warn(`${row.name} は ${table.lineNumbers[sameOpcode]} 行目の ${first.name} と opcode (0x${hex}) が同じで、` +
                `args が違います (${args} と ${firstArgs})。逆コンパイルでは ${first.name} を使います`);
        }
    });
    return problems;
}

/**
 * detail の先頭の [ ] (ゲームの印) に書かれたゲーム (RS・Em・FRLG。コンパイラの detail_games と同じ規則)。
 * 印がないか、印にゲームの名前がなければ空 ([ふしぎなおくりもの] など)
 */
function detailGames(detail: string): Set<string> {
    const m = /^\s*\[([^\]]*)\]/.exec(detail);
    return new Set(m ? m[1].match(/RS|Em|FRLG/g) ?? [] : []);
}

/** 2つの行の detail に、重ならないゲームの印があるか (同じ opcode でもゲームによって別の命令) */
function inDifferentGames(first: string, second: string): boolean {
    const a = detailGames(first);
    const b = detailGames(second);
    return a.size > 0 && b.size > 0 && [...a].every(game => !b.has(game));
}

/** args 列を読めるか (固定のバイト列 {12AB} の16進も確かめる。コンパイラが使った行で止まる誤りがないか) */
function isArgsSpecValid(spec: string): boolean {
    return argsSpecKey(spec).startsWith("parsed:");
}

/**
 * args 列を比べるための値 (コンパイラの args_spec_key と同じ規則)。書き方が違っても意味が同じなら同じ値になる
 * ({0f}{01} と {0F01} など)。空白 (全角スペースを含む) は無視し、解析できない仕様は空白を除いた文字列で比べる
 */
function argsSpecKey(spec: string): string {
    spec = spec.replace(/\s+/g, "");
    const raw = "raw:" + spec;
    const parts: string[] = [];
    let fixed = "";     // 続けて書いた固定のバイト列 (16進の大文字)
    const flush = () => {
        if (fixed) {
            parts.push(`{${fixed}}`);
            fixed = "";
        }
    };
    let i = 0;
    while (i < spec.length) {
        const ch = spec[i];
        if (ch === "(" || ch === "{") {
            const close = spec.indexOf(ch === "(" ? ")" : "}", i);
            if (close === -1) {
                return raw;
            }
            const inner = spec.slice(i + 1, close);
            if (ch === "{") {
                const digits = inner.replace(/\s+/g, "");
                if (!/^([0-9a-f]{2})+$/i.test(digits)) {
                    return raw;
                }
                fixed += digits.toUpperCase();
            } else {
                if (![...inner].every(t => ARG_TYPES.includes(t))) {
                    return raw;
                }
                flush();
                parts.push(`(${inner})`);
            }
            i = close + 1;
        } else if (ARG_TYPES.includes(ch)) {
            flush();
            parts.push(ch);
            i++;
        } else {
            return raw;
        }
    }
    flush();
    return "parsed:" + parts.join(" ");
}

// ===============================
// 文字表・点字表 (character_j.csv / braille_j.csv)
// ===============================

/** #Text 用の文字表と #Braille 用の点字表の行 (name が文字、opcode がバイト列。形式は commands.csv と同じ) */
export type CharTables = Record<"text" | "braille", readonly CommandDef[]>;

export const EMPTY_TABLES: CharTables = { text: [], braille: [] };

/**
 * 文字表・点字表の中身を読む。形式は commands.csv と同じく見出しの行のある name,opcode,detail,hover (列の順は問わない)。
 * detail・hover の列がなければ空とする。
 * コンパイラの前の形式「16進,文字」の表と、誤りのある表 (checkCharTableCsv がエラーを返す) は null
 */
export function parseCharTableCsv(text: string): CommandDef[] | null {
    const table = parseCsvWithHeader(text, true);
    if (table === null || checkQuotes(text).length > 0 || checkHeader(table, TABLE_COLUMNS, TABLE_HEADER)) {
        return null;
    }
    return table.rows.map(row => ({ detail: "", hover: "", ...row }));
}

/**
 * 文字表・点字表の誤り (コンパイラと同じ規則。どれもコンパイラは止まる)。
 * 引用符が閉じないまま終わる行 (値の中の改行) があればそれだけを、なければ見出しの行の誤りを返す。
 * 前の形式「16進,文字」(1行目の最初の値が 00 や FD 01 のような16進のバイト列) は見出しの誤りにしない
 */
export function checkCharTableCsv(text: string): CsvProblem[] {
    const quoteProblems = checkQuotes(text);
    if (quoteProblems.length > 0) {
        return quoteProblems;
    }
    const table = parseCsvWithHeader(text, true);
    if (table !== null && table.headers.length >= 2 && !table.headers.includes("name") &&
        /^[0-9A-Fa-f]{2}( [0-9A-Fa-f]{2})*$/.test(table.headers[0])) {
        return [];
    }
    const headerProblem = checkHeader(table, TABLE_COLUMNS, TABLE_HEADER);
    return headerProblem ? [headerProblem] : [];
}

// ===============================
// 別名の表 (aliases_<名前>.csv。aliases_fix.csv のほかは拡張機能だけが読む)
// ===============================

/** 別名の表の決まった形の見出しの行と、なければいけない列 */
const ALIAS_HEADER = "command,alias";
const ALIAS_COLUMNS = ["command", "alias"];

/** 別名と、それが指す commands.csv の命令 */
export interface CommandAlias {
    name: string;
    command: CommandDef;
}

/** 命令名 (小文字) → 命令。同じ名前が複数あるときは先の行 (コンパイラと同じ) */
export function commandsByName(commands: readonly CommandDef[]): Map<string, CommandDef> {
    const byName = new Map<string, CommandDef>();
    for (const cmd of commands) {
        const key = cmd.name.toLowerCase();
        if (!byName.has(key)) {
            byName.set(key, cmd);
        }
    }
    return byName;
}

/**
 * 別名の表を読む。見出しの行は command,alias (commands.csv の命令名と、その別名)。
 * 空行と # で始まる行は飛ばす (commands.csv と同じ)。大文字と小文字は区別しない。
 * - error:   引用符が閉じないまま終わる行・見出しの行が決まった形でない (表をすべて使わない)
 * - warning: 次の行は使わない。別名に空白がある、commands.csv の命令と同じ名前、
 *            先の行 (先に読んだ表を含む) の別名と同じ名前、command が commands.csv にない
 * commands: commands.csv の命令名 (小文字) → 命令。taken: 先に読んだ表の別名 (小文字)
 */
export function parseAliasCsv(text: string, commands: ReadonlyMap<string, CommandDef>,
    taken: ReadonlySet<string> = new Set()): { aliases: CommandAlias[]; problems: CsvProblem[] } {
    const quoteProblems = checkQuotes(text);
    if (quoteProblems.length > 0) {
        return { aliases: [], problems: quoteProblems };
    }
    const table = parseCsvWithHeader(text, true, "alias");
    const headerProblem = checkHeader(table, ALIAS_COLUMNS, ALIAS_HEADER);
    if (table === null || headerProblem) {
        return { aliases: [], problems: headerProblem ? [headerProblem] : [] };
    }
    const aliases: CommandAlias[] = [];
    const problems: CsvProblem[] = [];
    const seen = new Set(taken);
    table.rows.forEach((row, i) => {
        const warn = (message: string) => problems.push({ line: table.lineNumbers[i], severity: "warning", message });
        const name = (row.alias ?? "").trim();
        const target = (row.command ?? "").trim();
        const key = name.toLowerCase();
        const sameCommand = commands.get(key);
        const command = commands.get(target.toLowerCase());
        if (/\s/.test(name)) {
            warn(`別名「${name}」に空白があります。この行は使いません`);
        } else if (sameCommand) {
            warn(`別名 ${name} は commands.csv の命令 ${sameCommand.name} と同じ名前です。この行は使いません`);
        } else if (seen.has(key)) {
            warn(`別名 ${name} は先に読んだ別名と同じ名前です (大文字と小文字は区別しません)。この行は使いません`);
        } else if (!command) {
            warn(`${name} が指す命令 ${target} は commands.csv にありません。この行は使いません`);
        } else {
            seen.add(key);
            aliases.push({ name, command });
        }
    });
    return { aliases, problems };
}

/** 中身に合った名前の表 (aliases_fix.csv)。コンパイラも読むので、設定によらず読み、今の名前と同じように扱う */
export const FIX_ALIAS_TABLE = "fix";

/**
 * フォルダのファイル名から、設定 gen3script.aliases で選べる別名の表の名前 (aliases_<名前>.csv の <名前>) を名前順に返す。
 * 中身に合った名前の表 (fix) は設定 gen3script.fixNames で扱うので除く
 */
export function aliasTableNames(fileNames: readonly string[]): string[] {
    return fileNames
        .map(fileName => /^aliases_(.+)\.csv$/i.exec(fileName)?.[1])
        .filter((name): name is string => name !== undefined && name.toLowerCase() !== FIX_ALIAS_TABLE)
        .sort((a, b) => a.localeCompare(b));
}

/**
 * 別名を、元の命令の name だけを替えた命令にする (中身に合った名前の表。今の名前と同じように診断・整形・ホバーに使う)。
 * hover の1行目 (書き方) が **元の名前** で始まっていれば、そこも別名に替える
 * (ホバーとシグネチャヘルプで、書いた名前の書き方を出す。2行目からの説明は替えない)
 */
export function aliasCommands(aliases: readonly CommandAlias[]): CommandDef[] {
    return aliases.map(({ name, command }) => {
        const hover = command.hover ?? "";
        const head = `**${command.name}**`;
        return { ...command, name, hover: hover.startsWith(head) ? `**${name}**${hover.slice(head.length)}` : hover };
    });
}

/**
 * CSV の hover 列を、ホバーに出す Markdown にする。
 * - hover は Markdown で書く。改行は \n。続けた \n\n は段落の区切り (空行) にする
 * - \ は Markdown の規則のまま (\\ で \ を表示する)。そのため \\n は「\ の表示」と n で、改行にしない
 */
export function hoverToMarkdown(hover: string): string {
    let result = "";
    let newlines = 0;   // 続けて書かれた \n の数
    for (let i = 0; i < hover.length; i++) {
        if (hover[i] === "\\" && hover[i + 1] === "n") {
            newlines++;
            i++;
            continue;
        }
        if (newlines > 0) {
            // 改行1つは行末の \ (Markdown の強制改行)。本来の Markdown の改行1つは前の行とつながるため
            result += newlines === 1 ? "\\\n" : "\n\n";
            newlines = 0;
        }
        if (hover[i] === "\\" && i + 1 < hover.length) {
            // Markdown のエスケープ (\\ や \* など) は2文字まとめて残す
            result += hover[i] + hover[i + 1];
            i++;
        } else {
            result += hover[i];
        }
    }
    return result;   // 末尾の改行は表示に影響しないので捨てる
}

/** 説明 (detail) にこの印がある命令・文字は非推奨 */
export const DEPRECATED_MARK = "（非推奨）";

export function isDeprecated(def: CommandDef): boolean {
    return (def.detail ?? "").includes(DEPRECATED_MARK);
}

/**
 * 非推奨の命令・文字を警告する。
 * - 命令の行: 行の先頭の命令の detail に「（非推奨）」があるもの (大文字と小文字は区別しない)
 * - #Text / #Braille の中身: コンパイラと同じく、\xAB・{ABCD} (#Text では \/ も) を読み飛ばし、
 *   文字表・点字表の文字を最長一致で区切って、detail に「（非推奨）」がある文字。
 *   同じ文字が複数行にあるときは、コンパイラと同じく後の行を使う。{ } が行をまたぐときは、その行の残りを調べない
 */
export function checkDeprecated(
    lines: string[], infos: LineInfo[], commands: readonly CommandDef[], tables: CharTables): Problem[] {
    const problems: Problem[] = [];
    const reason = (def: CommandDef) => {
        const rest = (def.detail ?? "").replace(DEPRECATED_MARK, "").trim();
        return rest ? ` (${rest})` : "";
    };

    const commandByName = new Map<string, CommandDef>();
    for (const cmd of commands) {
        const key = cmd.name.toLowerCase();
        if (!commandByName.has(key)) {
            commandByName.set(key, cmd);
        }
    }
    const byName = (entries: readonly CommandDef[]) => {
        const map = new Map<string, CommandDef>();
        for (const entry of entries) {
            map.set(entry.name, entry);
        }
        return { map, names: [...map.keys()].sort((a, b) => b.length - a.length) };
    };
    const charTables = { text: byName(tables.text), braille: byName(tables.braille) };

    infos.forEach((info, line) => {
        if (info.kind === "code") {
            const token = info.tokens[0];
            const cmd = commandByName.get(token.text.toLowerCase());
            if (cmd && isDeprecated(cmd)) {
                problems.push({
                    line, start: token.start, end: token.start + token.text.length, severity: "warning",
                    message: `${cmd.name} は非推奨の命令です${reason(cmd)}`,
                });
            }
            return;
        }
        if (info.kind !== "blockContent" || (info.block !== "text" && info.block !== "braille")) {
            return;
        }
        const { map, names } = charTables[info.block];
        const text = lines[line];
        let i = 0;
        while (i < text.length) {
            if (text.startsWith("\\x", i)) {
                i += /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 2, i + 4)) ? 4 : 2;
                continue;
            }
            if (text[i] === "{") {
                const close = text.indexOf("}", i);
                if (close === -1) {
                    break;
                }
                i = close + 1;
                continue;
            }
            if (info.block === "text" && text.startsWith("\\/", i)) {
                i += 2;
                continue;
            }
            const name = names.find(n => n !== "" && text.startsWith(n, i));
            if (name === undefined) {
                i++;
                continue;
            }
            const entry = map.get(name)!;
            if (isDeprecated(entry)) {
                problems.push({
                    line, start: i, end: i + name.length, severity: "warning",
                    message: `"${name}" は非推奨の${info.block === "text" ? "文字" : "点字"}です${reason(entry)}`,
                });
            }
            i += name.length;
        }
    });
    return problems;
}

/**
 * line の character 列にある、表の文字 ([Player]・\n など。hover のある行だけ)。
 * 重なるときは長いほう (同じ長さなら表の先の行)
 */
export function tableEntryAt(line: string, character: number, entries: readonly CommandDef[]): CommandDef | undefined {
    let found: CommandDef | undefined;
    for (const entry of entries) {
        if (!entry.hover || (found && entry.name.length <= found.name.length)) {
            continue;
        }
        for (let start = line.indexOf(entry.name); start !== -1; start = line.indexOf(entry.name, start + 1)) {
            if (start <= character && character < start + entry.name.length) {
                found = entry;
                break;
            }
        }
    }
    return found;
}

// ===============================
// 行の種類
// ===============================

export type BlockKind = "text" | "braille" | "thumb";

export interface Token {
    text: string;
    start: number;   // 行内の列 (0 始まり)
}

export type LineKind =
    | "code"          // ブロック外の命令の行。tokens は命令と引数
    | "blank"         // ブロック外の空行・コメントだけの行
    | "blockStart"    // #Text / #Braille / #Thumb ... の行。tokens は命令とオプション
    | "blockEnd"      // #EndText / #EndBraille / #EndThumb の行
    | "blockComment"  // #Text / #Braille ブロック内の、行頭 (空白を除く) が // の行
    | "blockContent"; // ブロックの中身 (文字列・点字・アセンブリ)

export interface LineInfo {
    kind: LineKind;
    block: BlockKind | null;  // blockStart / blockEnd / ブロック内の行のときのブロック
    tokens: Token[];          // code / blockStart / blockEnd のときだけ。// から後ろは含まない
}

/** 行の // から後ろを除いた部分 (コンパイラの strip_line_comment と同じく最初の // で切る) */
export function stripComment(line: string): string {
    const index = line.indexOf("//");
    return index === -1 ? line : line.slice(0, index);
}

/** 空白で区切ったトークンと、その列 */
export function tokenize(code: string): Token[] {
    const tokens: Token[] = [];
    const re = /\S+/g;
    let match;
    while ((match = re.exec(code)) !== null) {
        tokens.push({ text: match[0], start: match.index });
    }
    return tokens;
}

/** 命令の引数のトークン (コンパイラの split_args と同じ)。code の from 列から読み、( ) の中の空白では区切らない */
function tokenizeArgs(code: string, from: number): Token[] {
    const tokens: Token[] = [];
    let start = -1;
    let depth = 0;
    for (let i = from; i <= code.length; i++) {
        const ch = code[i];
        if (i === code.length || (depth === 0 && /\s/.test(ch))) {
            if (start !== -1) {
                tokens.push({ text: code.slice(start, i), start });
                start = -1;
            }
            continue;
        }
        if (start === -1) {
            start = i;
        }
        if (ch === "(") {
            depth++;
        } else if (ch === ")" && depth > 0) {
            depth--;
        }
    }
    return tokens;
}

const BLOCK_ENDS: Record<BlockKind, string> = {
    text: "#endtext",
    braille: "#endbraille",
    thumb: "#endthumb",
};

/**
 * 行ごとの種類を返す。ブロックの判定はコンパイラと同じ:
 * - 開始・終了は行末のコメントを除いて判定する (#Text // メモ も開始)
 * - ブロック内では対応する終了命令だけがブロックを閉じる (#Text ブロック内の #Braille は文字列)
 * - #Text / #Braille ブロック内は、行頭が // の行だけがコメント
 */
export function parseLines(lines: string[]): LineInfo[] {
    const result: LineInfo[] = [];
    let block: BlockKind | null = null;

    for (const raw of lines) {
        const tokens = tokenize(stripComment(raw));
        const first = tokens.length > 0 ? tokens[0].text.toLowerCase() : "";

        if (block !== null) {
            if (tokens.length === 1 && first === BLOCK_ENDS[block]) {
                result.push({ kind: "blockEnd", block, tokens });
                block = null;
            } else if (block !== "thumb" && /^\s*\/\//.test(raw)) {
                result.push({ kind: "blockComment", block, tokens: [] });
            } else {
                result.push({ kind: "blockContent", block, tokens: [] });
            }
            continue;
        }

        if ((first === "#text" || first === "#braille") && tokens.length === 1) {
            block = first === "#text" ? "text" : "braille";
            result.push({ kind: "blockStart", block, tokens });
        } else if (first === "#thumb") {
            block = "thumb";
            result.push({ kind: "blockStart", block, tokens });
        } else if (tokens.length === 0) {
            result.push({ kind: "blank", block: null, tokens });
        } else if (first.startsWith("#")) {
            result.push({ kind: "code", block: null, tokens });
        } else {
            // 命令の引数は、( ) で囲んだ式の中の空白では区切らない (コンパイラと同じ)
            const code = stripComment(raw);
            result.push({ kind: "code", block: null, tokens: [tokens[0], ...tokenizeArgs(code, tokens[0].start + tokens[0].text.length)] });
        }
    }
    return result;
}

// ===============================
// 補完の候補
// ===============================

/** 補完する場所: 命令の行 / #Text・#Braille・#Thumb ブロックの中身 / 補完しない所 (コメント) */
export type CompletionPlace = "code" | BlockKind | "none";

/**
 * 文書の line 行目の character 列で、何を補完するか。
 * - ブロックの中身はブロックの種類。行頭が // の行 (#Text / #Braille 内のコメント) は "none"
 * - それ以外の行 (ブロックの開始・終了の行を含む) は "code"。ただし // より後ろは "none"
 * #Text / #Braille の中身では行の途中の // も文字なので、補完を止めない
 */
export function completionPlace(lines: string[], line: number, character: number): CompletionPlace {
    const info = parseLines(lines.slice(0, line + 1))[line];
    if (info.kind === "blockContent") {
        return info.block!;
    }
    if (info.kind === "blockComment") {
        return "none";
    }
    const commentIndex = lines[line].indexOf("//");
    return commentIndex !== -1 && character > commentIndex ? "none" : "code";
}

/**
 * 補完の候補にする行。
 * - 命令の行: commands.csv の命令
 * - #Text / #Braille の中身: ブロックを閉じる命令 (#EndText / #EndBraille) と、
 *   文字表・点字表の detail のある行 ([Player]・\n・[数符] など。detail が空の普通の文字は出さない)
 * - #Thumb の中身: #EndThumb だけ (中はアセンブリ)
 */
export function completionCommands(
    commands: readonly CommandDef[], place: CompletionPlace, tables: CharTables = EMPTY_TABLES): CommandDef[] {
    if (place === "none") {
        return [];
    }
    // 同じ名前 (大文字小文字は区別しない) の命令は先の行だけ (commands.csv の重複は checkCommandsCsv が知らせる)
    const seen = new Set<string>();
    const unique = commands.filter(cmd => {
        const key = cmd.name.toLowerCase();
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
    if (place === "code") {
        return unique;
    }
    const end = unique.filter(cmd => cmd.name.toLowerCase() === BLOCK_ENDS[place]);
    if (place === "thumb") {
        return end;
    }
    return [...end, ...tables[place].filter(entry => (entry.detail ?? "").trim() !== "")];
}

// ===============================
// ラベル
// ===============================

/** ラベル名: 英数字と _ (数字からは始められない)。コンパイラと同じ */
export const LABEL_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type Severity = "error" | "warning" | "information";

export interface Problem {
    line: number;
    start: number;
    end: number;
    endLine?: number;   // 範囲が複数の行にまたがるときの終わりの行 (省略すると line と同じ)
    message: string;
    severity: Severity;
}

export interface LabelUse {
    name: string;
    line: number;
    start: number;
    end: number;
}

/**
 * commands.csv にない命令をエラーにする (コンパイラも Unknown command で止まる)。
 * 対象はブロック外の命令の行の先頭の語 (// より後ろは除く)。大文字と小文字は区別しない。
 * commandNames は命令名 (小文字)。命令を読み込めていないとき (空) は調べない (すべての行がエラーになるため)。
 * aliases は別名 (小文字) → 命令。別名ならメッセージに元の命令名を出す (コンパイラは別名を知らないので、エラーのまま)
 */
export function checkUnknownCommands(infos: LineInfo[], commandNames: Set<string>,
    aliases: ReadonlyMap<string, CommandDef> = new Map()): Problem[] {
    if (commandNames.size === 0) {
        return [];
    }
    const problems: Problem[] = [];
    infos.forEach((info, line) => {
        const token = info.kind === "code" ? info.tokens[0] : undefined;
        if (token && !commandNames.has(token.text.toLowerCase())) {
            const alias = aliases.get(token.text.toLowerCase());
            problems.push({
                line, start: token.start, end: token.start + token.text.length, severity: "error",
                message: `${token.text} は commands.csv にない命令です` + (alias ? ` (${alias.name} の別名)` : ""),
            });
        }
    });
    return problems;
}

const BLOCK_NAMES: Record<BlockKind, [string, string]> = {
    text: ["#Text", "#EndText"],
    braille: ["#Braille", "#EndBraille"],
    thumb: ["#Thumb", "#EndThumb"],
};

/** 出力先を決める命令。スクリプトに1つ必要 */
const START_DIRECTIVES = ["#static", "#ramscript", "#dynamic"];

/**
 * ブロックと出力先の命令の書き間違いを調べる。どれもコンパイラがエラーで止まるもの:
 * - ブロックの外の #EndText / #EndBraille / #EndThumb (Unknown special command)
 * - 引数のある #Text / #Braille (Unknown special command。// のコメントはよい)
 * - 閉じていないブロック (Unclosed ... block)。開始の行に出す
 * - #Static / #RamScript / #Dynamic がない (No #Static, ...)。最初の命令の行に出す。命令のない文書には出さない
 * - #Static / #RamScript / #Dynamic を2回以上書いた (can be used only once)
 * - #Static / #RamScript / #Dynamic が普通の命令 (# で始まらないもの) より後にある (must appear before any commands)。
 *   #Org・#Raw・ブロックの後はよい (コンパイラと同じ)
 */
export function checkBlocks(infos: LineInfo[]): Problem[] {
    const problems: Problem[] = [];
    const ends = new Map(Object.values(BLOCK_NAMES).map(([start, end]) => [end.toLowerCase(), start]));
    let openStart: { line: number; token: Token; block: BlockKind } | null = null;
    let firstCode: { line: number; token: Token } | null = null;
    // 最初の普通の命令 (# で始まらないもの)。出力先の命令はこれより前に書く
    let firstCommand: { line: number; token: Token } | null = null;
    // 最初の出力先の命令 (#Static・#RamScript・#Dynamic)。1回だけ書ける
    let startDirective: { line: number; token: Token } | null = null;

    infos.forEach((info, line) => {
        if (info.kind === "blockStart") {
            openStart = { line, token: info.tokens[0], block: info.block! };
        } else if (info.kind === "blockEnd") {
            openStart = null;
        }
        if (info.kind !== "code" && info.kind !== "blockStart") {
            return;
        }
        const first = info.tokens[0];
        const name = first.text.toLowerCase();
        firstCode ??= { line, token: first };
        if (START_DIRECTIVES.includes(name)) {
            if (startDirective) {
                // 2回目 (コンパイラはこれを先に調べるので、命令より後かどうかは出さない)
                problems.push({
                    line, start: first.start, end: first.start + first.text.length, severity: "error",
                    message: `#Static・#RamScript・#Dynamic は1回だけ書けます (${startDirective.line + 1} 行目に ` +
                        `${startDirective.token.text} があります)` +
                        (startDirective.token.text.toLowerCase() === "#static"
                            ? "。別の場所に書くときは #Org <アドレス> で書き込み位置を移してください" : ""),
                });
                return;
            }
            startDirective = { line, token: first };
            if (firstCommand) {
                problems.push({
                    line, start: first.start, end: first.start + first.text.length, severity: "error",
                    message: `${first.text} は命令より前に書いてください (${firstCommand.line + 1} 行目の ` +
                        `${firstCommand.token.text} より後には書けません。#Org・#Raw・ブロックの後には書けます)`,
                });
            }
        } else if (info.kind === "code" && !name.startsWith("#")) {
            firstCommand ??= { line, token: first };
        }
        if (info.kind !== "code") {
            return;
        }
        const start = ends.get(name);
        if (start) {
            problems.push({
                line, start: first.start, end: first.start + first.text.length, severity: "error",
                message: `${first.text} に対応する ${start} がありません`,
            });
        } else if (name === "#text" || name === "#braille") {
            const last = info.tokens[info.tokens.length - 1];
            problems.push({
                line, start: info.tokens[1].start, end: last.start + last.text.length, severity: "error",
                message: `${first.text} の行には何も書けません (// のコメントは書けます)`,
            });
        }
    });

    const open = openStart as { line: number; token: Token; block: BlockKind } | null;
    if (open) {
        const [start, end] = BLOCK_NAMES[open.block];
        problems.push({
            line: open.line, start: open.token.start, end: open.token.start + open.token.text.length,
            severity: "error", message: `${start} が閉じられていません (${end} がありません)`,
        });
    }
    const code = firstCode as { line: number; token: Token } | null;
    if (code && !(startDirective as { line: number; token: Token } | null)) {
        problems.push({
            line: code.line, start: code.token.start, end: code.token.start + code.token.text.length,
            severity: "error",
            message: "#Static・#RamScript・#Dynamic のどれかが必要です (出力先を決める命令。スクリプトの最初に書きます)",
        });
    }
    return problems;
}

/** \/ (エスケープした "/") を除いて、最初の // の位置を返す。見つからなければ -1 */
function findUnescapedDoubleSlash(line: string): number {
    for (let k = 0; k < line.length - 1; k++) {
        if (line[k] === "\\" && line[k + 1] === "/") {
            k++;
            continue;
        }
        if (line[k] === "/" && line[k + 1] === "/") {
            return k;
        }
    }
    return -1;
}

/**
 * #Text / #Braille ブロック内の行の途中の // を警告する。
 * コンパイラはブロック内では「行頭 (空白を除く) が // の行」だけをコメントにし、
 * 行の途中の // は文字 "/" として出力する。コメントのつもりで書いた場合に気づけるようにする
 */
export function checkInlineSlashes(lines: string[], infos: LineInfo[]): Problem[] {
    const problems: Problem[] = [];
    infos.forEach((info, line) => {
        if (info.kind !== "blockContent" || info.block === "thumb") {
            return;
        }
        const raw = lines[line];
        const index = findUnescapedDoubleSlash(raw);
        if (index !== -1) {
            problems.push({
                line, start: index, end: raw.length, severity: "warning",
                message: `#${info.block === "text" ? "Text" : "Braille"} ブロック内では、行の途中の // はコメントになりません。` +
                    `文字 "/" として出力されます (コメントにするには行頭に // を書いてください)`,
            });
        }
    });
    return problems;
}

/**
 * 16進の数字の並びを調べる。コンパイラと同じ規則: 空白は読み飛ばし、空・16進以外の文字・奇数桁はエラー。
 * 問題がなければ null、あればその理由を返す
 */
function checkHexDigits(hex: string): string | null {
    const digits = hex.replace(/\s/g, "");
    if (digits === "") {
        return "16進が書かれていません";
    }
    const bad = /[^0-9A-Fa-f]/.exec(digits);
    if (bad) {
        return `"${bad[0]}" は16進の数字ではありません`;
    }
    if (digits.length % 2 !== 0) {
        return `16進の桁数が奇数です (${digits.length}桁)。1バイトは2桁で書いてください`;
    }
    return null;
}

/**
 * 16進の書き方の誤りを調べる。どれもコンパイラがエラーで止まるもの:
 * - #Text / #Braille の中の \xAB と {ABCD}。コンパイラは行をつなげて変換するので、{ } は行をまたいでもよい
 *   (閉じていないブロックも、書いてある分は調べる)
 * - #Raw の引数 (つなげて16進として読む)
 */
export function checkHexNotation(lines: string[], infos: LineInfo[]): Problem[] {
    const problems: Problem[] = [];
    // ブロック内の行 (コメント行を除く)
    let segments: { line: number; text: string }[] = [];

    // つなげた文字列の位置 → 行・列
    const toPosition = (pos: number): { line: number; character: number } => {
        for (const segment of segments) {
            if (pos < segment.text.length) {
                return { line: segment.line, character: pos };
            }
            pos -= segment.text.length;
        }
        const last = segments[segments.length - 1];
        return { line: last.line, character: last.text.length };
    };
    // つなげた文字列の [start, end) の範囲のエラー
    const errorAt = (start: number, end: number, message: string): Problem => {
        const from = toPosition(start);
        const to = toPosition(end - 1);
        return { line: from.line, start: from.character, endLine: to.line, end: to.character + 1, severity: "error", message };
    };

    const checkSegments = () => {
        const text = segments.map(segment => segment.text).join("");
        let i = 0;
        while (i < text.length) {
            if (text.startsWith("\\x", i)) {
                const digits = text.slice(i + 2, i + 4);
                if (digits.length < 2 || /[^0-9A-Fa-f]/.test(digits)) {
                    problems.push(errorAt(i, Math.min(i + 4, text.length), "\\x のあとには2桁の16進を書いてください (例: \\x0A)"));
                    i += 2;
                    continue;
                }
                i += 4;
                continue;
            }
            if (text[i] === "{") {
                const close = text.indexOf("}", i);
                if (close === -1) {
                    problems.push(errorAt(i, i + 1, "{ が閉じていません (} がありません)"));
                    break;
                }
                const problem = checkHexDigits(text.slice(i + 1, close));
                if (problem) {
                    problems.push(errorAt(i, close + 1, `{ } の中の16進が正しくありません: ${problem}`));
                }
                i = close + 1;
                continue;
            }
            i++;
        }
        segments = [];
    };

    infos.forEach((info, line) => {
        if (info.block === "thumb") {
            return;
        }
        if (info.kind === "blockContent") {
            if (lines[line].length > 0) {
                segments.push({ line, text: lines[line] });
            }
        } else if (info.kind === "blockEnd") {
            checkSegments();
        } else if (info.kind === "code" && info.tokens[0].text.toLowerCase() === "#raw") {
            // #Raw の引数はつなげて16進として読む (コンパイラと同じ)
            const code = stripComment(lines[line]);
            const nameStart = info.tokens[0].start;
            const nameEnd = nameStart + "#raw".length;
            const args = code.slice(nameEnd);
            const problem = checkHexDigits(args);
            if (problem) {
                const argsStart = args.search(/\S/);
                problems.push({
                    line,
                    start: argsStart === -1 ? nameStart : nameEnd + argsStart,
                    end: argsStart === -1 ? nameEnd : nameEnd + args.trimEnd().length,
                    severity: "error",
                    message: `#Raw の16進が正しくありません: ${problem}` +
                        (/0x/i.test(args) ? " (#Raw では 0x を付けずに書きます)" : ""),
                });
            }
        }
    });

    // 閉じていないブロックも、書いてある分は確かめる
    if (segments.length > 0) {
        checkSegments();
    }
    return problems;
}

/** 行の中のラベル。definition は #Org @name の定義 (それ以外は参照) */
export interface LabelToken extends LabelUse {
    definition: boolean;
}

/**
 * ブロック外の命令の行にあるラベル (名前が正しいかは調べない)。
 * 引数の @name と、命令の引数の式の中のラベル (@ から、記号・空白・次の @ の前まで)。#Org @name は定義
 */
function labelTokens(info: LineInfo, line: number): LabelToken[] {
    if (info.kind !== "code") {
        return [];
    }
    if (isAssertLine(info)) {
        // #Assert は行の残り全体が条件。比較の記号の所で区切ってから、式と同じくラベルを探す
        const condition = assertCondition(info);
        if (!condition) {
            return [];
        }
        const text = condition.text.replace(ASSERT_OP, op => " ".repeat(op.length));
        return [...text.matchAll(/@[^\s+\-*()@]*/g)].map(match => ({
            name: match[0].slice(1), line, start: match.index!, end: match.index! + match[0].length, definition: false,
        }));
    }
    const isOrg = info.tokens[0].text.toLowerCase() === "#org";
    const isDirective = info.tokens[0].text.startsWith("#");
    const result: LabelToken[] = [];
    info.tokens.forEach((token, index) => {
        if (index > 0 && !isDirective && isExpression(token.text)) {
            for (const match of token.text.matchAll(/@[^\s+\-*()@]*/g)) {
                const start = token.start + match.index!;
                result.push({ name: match[0].slice(1), line, start, end: start + match[0].length, definition: false });
            }
            return;
        }
        if (index === 0 || !token.text.startsWith("@")) {
            return;
        }
        result.push({
            name: token.text.slice(1), line, start: token.start, end: token.start + token.text.length,
            definition: isOrg && index === 1,
        });
    });
    return result;
}

// ===============================
// #Assert (配置の確認)
// ===============================

/** #Assert の比較 (コンパイラの ASSERT_OP_RE と同じ。= は == の書き誤りとして見つける) */
const ASSERT_OP = /==|!=|<=|>=|<|>|=/g;

/** #Assert の行か。#Assert は何も配置しないので、ラベルの先を決めるときは飛ばす */
function isAssertLine(info: LineInfo): boolean {
    return info.kind === "code" && info.tokens[0].text.toLowerCase() === "#assert";
}

/**
 * #Assert の行の条件。text は行の先頭からの列のまま (条件より前は空白。トークンの間の空白は空白にそろえる)。
 * start・end は条件の範囲。条件がなければ null
 */
function assertCondition(info: LineInfo): { text: string; start: number; end: number } | null {
    const rest = info.tokens.slice(1);
    if (rest.length === 0) {
        return null;
    }
    let text = "";
    for (const token of rest) {
        text = text.padEnd(token.start) + token.text;
    }
    return { text, start: rest[0].start, end: text.length };
}

/** 数値を「10進 (16進)」で示す */
function showValue(value: bigint): string {
    return value < 0n ? `${value} (-0x${(-value).toString(16).toUpperCase()})`
        : `${value} (0x${value.toString(16).toUpperCase()})`;
}

const ASSERT_COMPARE: Record<string, (a: bigint, b: bigint) => boolean> = {
    "==": (a, b) => a === b,
    "!=": (a, b) => a !== b,
    "<": (a, b) => a < b,
    "<=": (a, b) => a <= b,
    ">": (a, b) => a > b,
    ">=": (a, b) => a >= b,
};

/**
 * #Assert <式> <比較> <式> を調べる。どれもコンパイラがエラーで止まるもの:
 * - 条件がない・比較がない・比較が2つ以上・= (== の書き誤り)
 * - 式の書き方の誤り (命令の引数の式と同じ規則)
 * - #RamScript での、置かれる位置による比較 (左辺 - 右辺 のラベルが打ち消し合わないもの)
 * - ラベルを含まない条件が成り立たないもの (ラベルを含む条件は、ラベルの位置が決まるコンパイル時に確かめる)
 * ラベル名の書き方と未定義のラベルは checkLabels が調べる
 */
export function checkAsserts(infos: LineInfo[]): Problem[] {
    const problems: Problem[] = [];
    // コンパイラはスクリプトを最後まで読んでから確かめるので、#RamScript の位置は問わない
    const ramScript = infos.some(info => info.kind === "code" && info.tokens[0].text.toLowerCase() === "#ramscript");
    infos.forEach((info, line) => {
        if (!isAssertLine(info)) {
            return;
        }
        const error = (start: number, end: number, message: string) =>
            problems.push({ line, start, end, severity: "error", message });
        const first = info.tokens[0];
        const condition = assertCondition(info);
        if (!condition) {
            error(first.start, first.start + first.text.length, "#Assert には条件を書きます (例: #Assert @end - @main <= 995)");
            return;
        }
        const { text, start, end } = condition;
        const ops = [...text.matchAll(ASSERT_OP)];
        if (ops.length === 0) {
            error(start, end, "比較 (==・!=・<・<=・>・>=) がありません");
            return;
        }
        if (ops.length > 1) {
            error(ops[1].index!, ops[1].index! + ops[1][0].length, "比較は1つだけ書けます");
            return;
        }
        const op = ops[0][0];
        const opStart = ops[0].index!;
        const opEnd = opStart + op.length;
        if (op === "=") {
            error(opStart, opEnd, "比べるときは == と書きます");
            return;
        }

        const sides: ArgExpr[] = [];
        for (const [from, to] of [[start, opStart], [opEnd, end]]) {
            const sideText = text.slice(from, to);
            const expr = parseArgExpr(sideText);
            if (typeof expr === "string") {
                // 式の範囲 (空なら比較の記号) に出す
                const sideStart = from + (sideText.length - sideText.trimStart().length);
                const sideEnd = to - (sideText.length - sideText.trimEnd().length);
                error(sideStart < sideEnd ? sideStart : opStart, sideStart < sideEnd ? sideEnd : opEnd, `式を読めません: ${expr}`);
                return;
            }
            if (expr === undefined) {
                return;
            }
            sides.push(expr);
        }
        const [left, right] = sides;
        if (labelWeight(left) !== labelWeight(right)) {
            if (ramScript) {
                error(start, end, "#RamScript では、置かれる位置によらない比較 (@end - @main <= 995 のようなラベル同士の差や、" +
                    "ラベル同士の比較) だけ書けます");
            }
            return;
        }
        if (left.labels.size === 0 && right.labels.size === 0 && !ASSERT_COMPARE[op](left.value, right.value)) {
            error(start, end, `条件が成り立ちません (左辺 ${showValue(left.value)}、右辺 ${showValue(right.value)})`);
        }
    });
    return problems;
}

/** ラベルのホバー: ラベルの名前、定義した行 (0 始まり)、その後の中身 (書いたままの行) */
export interface LabelHover {
    name: string;
    line: number;
    lines: string[];
    truncated: boolean;     // 上限で打ち切った
}

/** ラベルのホバーに出す行の上限 (ブロックは中身の行、スクリプトは命令の行) */
const LABEL_HOVER_BLOCK_LINES = 10;
const LABEL_HOVER_CODE_LINES = 5;

/**
 * line 行目の character の位置にあるラベルの参照 (引数の @name・式の中のラベル) の、定義と中身。
 * 中身は #Org @name の次の行から (空行・コメントの行と、続けて書いた #Org @x・#Assert は飛ばす):
 * - #Text / #Braille / #Thumb なら、ブロックの開始から終了までの行
 * - それ以外は、次の #Org・ブロックの前までの命令の行
 * どちらも上限の行数まで。参照でない・定義がないなら null
 */
export function labelHoverAt(lines: string[], line: number, character: number): LabelHover | null {
    const infos = parseLines(lines);
    const use = labelTokens(infos[line], line)
        .find(t => !t.definition && t.start <= character && character <= t.end && LABEL_NAME.test(t.name));
    if (!use) {
        return null;
    }
    const defLine = infos.findIndex((info, i) =>
        labelTokens(info, i).some(t => t.definition && t.name.toLowerCase() === use.name.toLowerCase()));
    if (defLine < 0) {
        return null;
    }

    const body: string[] = [];
    let truncated = false;
    let inBlock = false;
    let blockLines = 0;
    for (let i = defLine + 1; i < infos.length; i++) {
        const info = infos[i];
        if (inBlock) {
            if (info.kind === "blockEnd") {
                body.push(lines[i].trimEnd());
                break;
            }
            if (blockLines === LABEL_HOVER_BLOCK_LINES) {
                truncated = true;
                break;
            }
            body.push(lines[i].trimEnd());
            blockLines++;
            continue;
        }
        if (info.kind === "blank") {
            continue;
        }
        const isOrg = info.kind === "code" && info.tokens[0].text.toLowerCase() === "#org";
        if (body.length === 0) {
            // 続けて書いた #Org @x は同じ位置のラベル。#Assert は何も配置しない
            if ((isOrg && info.tokens[1]?.text.startsWith("@")) || isAssertLine(info)) {
                continue;
            }
            if (info.kind === "blockStart") {
                body.push(lines[i].trimEnd());
                inBlock = true;
                continue;
            }
        }
        if (isOrg || info.kind !== "code") {
            break;
        }
        if (body.length === LABEL_HOVER_CODE_LINES) {
            truncated = true;
            break;
        }
        body.push(lines[i].trimEnd());
    }
    return { name: use.name, line: defLine, lines: body, truncated };
}

// ===============================
// ラベルの定義へ移動・参照の検索・アウトライン・名前の一括変更
// (同じファイルの中だけ。大文字と小文字は区別しない。#Thumb の中のアセンブリのラベルは対象外)
// ===============================

/** line 行目の character の位置にあるラベル (定義・参照。名前が使えないものは除く)。なければ null */
export function labelAt(lines: string[], line: number, character: number): LabelToken | null {
    const infos = parseLines(lines);
    return labelTokens(infos[line], line)
        .find(t => t.start <= character && character <= t.end && LABEL_NAME.test(t.name)) ?? null;
}

/** ラベル name の位置: 最初の定義と、すべての定義・参照 (書いた順) */
export interface LabelLocations {
    definition: LabelToken | null;
    occurrences: LabelToken[];
}

/** ファイルの中の、ラベル name (大文字と小文字は区別しない) の定義と参照 */
export function labelLocations(lines: string[], name: string): LabelLocations {
    const key = name.toLowerCase();
    const occurrences = parseLines(lines)
        .flatMap((info, line) => labelTokens(info, line))
        .filter(t => t.name.toLowerCase() === key);
    return { definition: occurrences.find(t => t.definition) ?? null, occurrences };
}

/** ラベルの先の種類 (アウトラインの見分けに使う) */
export type LabelTargetKind = "script" | "text" | "braille" | "thumb" | "raw" | "empty";

/** アウトラインのラベル: 定義の位置と、範囲 (定義の行から、次の #Org の前の行まで) */
export interface LabelSymbol {
    name: string;
    line: number;
    start: number;
    end: number;
    endLine: number;
    kind: LabelTargetKind;
}

/** #Org の行 (ブロックの中の #Org は文字なので含めない) */
function isOrgLine(info: LineInfo): boolean {
    return info.kind === "code" && info.tokens[0].text.toLowerCase() === "#org";
}

/** line 行目から始まる区間の最後の行: 次の #Org の前の行まで (後ろの空行・コメントだけの行は除く) */
function sectionEndLine(infos: LineInfo[], line: number): number {
    let next = line + 1;
    while (next < infos.length && !isOrgLine(infos[next])) {
        next++;
    }
    let endLine = next - 1;
    while (endLine > line && infos[endLine].kind === "blank") {
        endLine--;
    }
    return endLine;
}

/**
 * アウトラインに出すラベル (#Org @name の最初の定義。書いた順)。
 * 範囲は定義の行から、次の #Org の前の行まで (最後のラベルはファイルの最後まで)。
 * 種類は、続けて書いた #Org @x・#Assert・空行・コメントの行を飛ばした次の行で決める
 */
export function labelSymbols(lines: string[]): LabelSymbol[] {
    const infos = parseLines(lines);
    const seen = new Set<string>();
    const symbols: LabelSymbol[] = [];
    infos.forEach((info, line) => {
        const def = labelTokens(info, line).find(t => t.definition && LABEL_NAME.test(t.name));
        if (!def || seen.has(def.name.toLowerCase())) {
            return;
        }
        seen.add(def.name.toLowerCase());
        const endLine = sectionEndLine(infos, line);
        let kind: LabelTargetKind = "empty";
        for (let i = line + 1; i < infos.length; i++) {
            const after = infos[i];
            if (after.kind === "blank" || (isOrgLine(after) && after.tokens[1]?.text.startsWith("@")) || isAssertLine(after)) {
                continue;
            }
            if (after.kind === "blockStart") {
                kind = after.block!;
            } else if (after.kind === "code" && !isOrgLine(after)) {
                kind = after.tokens[0].text.toLowerCase() === "#raw" ? "raw" : "script";
            }
            break;
        }
        symbols.push({ name: def.name, line, start: def.start, end: def.end, endLine, kind });
    });
    return symbols;
}

/** 折りたたみの範囲 (start 行から end 行まで。start の行は残り、その後ろが畳まれる) */
export interface FoldRange {
    start: number;
    end: number;
}

/**
 * 折りたたみの範囲:
 * - #Text・#Braille・#Thumb ブロックの開始から終了まで (閉じていないブロックは畳まない)
 * - #Org ごとの区間 (#Org の行から次の #Org の前まで。範囲はアウトラインと同じ)。1行だけの区間は畳まない
 * 書いた順 (開始の行の順) に返す
 */
export function foldingRanges(lines: string[]): FoldRange[] {
    const infos = parseLines(lines);
    const ranges: FoldRange[] = [];
    let blockStart: number | null = null;
    infos.forEach((info, line) => {
        if (isOrgLine(info)) {
            const end = sectionEndLine(infos, line);
            if (end > line) {
                ranges.push({ start: line, end });
            }
        } else if (info.kind === "blockStart") {
            blockStart = line;
        } else if (info.kind === "blockEnd" && blockStart !== null) {
            ranges.push({ start: blockStart, end: line });
            blockStart = null;
        }
    });
    return ranges.sort((a, b) => a.start - b.start);
}

/** 名前の一括変更で書き換える所 (@ を除いた名前の部分) */
export interface LabelEdit {
    line: number;
    start: number;
    end: number;
}

/**
 * line 行目の character の位置のラベルを newName (先頭の @ はあってもなくてもよい) に変えるときの書き換え。
 * 定義と参照をすべて書き換える (コメント・#Text の本文・#Thumb の中は書き換えない)。
 * 変えられないときは理由の文字列: ラベルの上でない・名前が使えない・ほかのラベルと同じ名前になる
 */
export function renameLabelEdits(lines: string[], line: number, character: number, newName: string): LabelEdit[] | string {
    const label = labelAt(lines, line, character);
    if (!label) {
        return "ラベルの上で名前を変更してください";
    }
    const name = newName.trim().replace(/^@/, "");
    if (!LABEL_NAME.test(name)) {
        return `ラベル名 @${name} は使えません。英数字と _ で書いてください (数字からは始められません)`;
    }
    // 大文字と小文字だけを変えるのはよい。ほかのラベルと同じ名前 (大文字と小文字は区別しない) にはできない
    if (name.toLowerCase() !== label.name.toLowerCase()) {
        const other = labelLocations(lines, name).definition;
        if (other) {
            return `ラベル @${other.name} は ${other.line + 1} 行目ですでに定義されています (大文字と小文字は区別しません)`;
        }
    }
    return labelLocations(lines, label.name).occurrences.map(t => ({ line: t.line, start: t.start + 1, end: t.end }));
}

/**
 * ラベルの定義 (#Org @name) と参照 (引数の @name) を調べる。
 * 対象はブロック外の命令の行だけ (#Text・#Braille の文字列や #Thumb の @ コメントは対象外)。
 * 大文字と小文字は区別しない (コンパイラと同じ)。
 *
 * - ラベル名が英数字と _ でない: error
 * - 同じラベルの2回目以降の定義 (大文字と小文字だけが違うものも): error
 * - 定義されていないラベルの参照: error (コンパイラも Undefined label で止まる)
 * - どこからも参照されていない定義: information
 */
export function checkLabels(infos: LineInfo[]): Problem[] {
    const problems: Problem[] = [];
    const defs = new Map<string, LabelUse>();   // 名前 (小文字) → 最初の定義
    const refs: LabelUse[] = [];

    const badName = (use: LabelUse) => {
        problems.push({
            ...use,
            message: `ラベル名 @${use.name} は使えません。英数字と _ で書いてください (数字からは始められません)`,
            severity: "error",
        });
    };

    infos.forEach((info, line) => {
        for (const { definition, ...use } of labelTokens(info, line)) {
            if (!LABEL_NAME.test(use.name)) {
                badName(use);
                continue;
            }
            if (!definition) {
                refs.push(use);
                continue;
            }
            const first = defs.get(use.name.toLowerCase());
            if (first) {
                problems.push({
                    ...use,
                    message: `ラベル @${use.name} は ${first.line + 1} 行目ですでに定義されています` +
                        (first.name !== use.name ? ` (@${first.name}。大文字と小文字は区別しません)` : ""),
                    severity: "error",
                });
            } else {
                defs.set(use.name.toLowerCase(), use);
            }
        }
    });

    for (const ref of refs) {
        if (defs.has(ref.name.toLowerCase())) {
            continue;
        }
        problems.push({
            ...ref,
            message: `ラベル @${ref.name} は定義されていません (#Org @${ref.name} が必要です)`,
            severity: "error",
        });
    }

    const used = new Set(refs.map(ref => ref.name.toLowerCase()));
    for (const [key, def] of defs) {
        if (!used.has(key)) {
            problems.push({
                ...def,
                message: `ラベル @${def.name} は定義されていますが、どこからも参照されていません`,
                severity: "information",
            });
        }
    }

    return problems;
}

// ===============================
// 命令の引数 (commands.csv の args 列)
// ===============================

/** 引数の型 (コンパイラの ARG_TYPES と同じ。書き方はコンパイラの README.md の「CSV の書き方」) */
const ARG_TYPES = ["1", "2", "4", "A", "V", "F", "B"];
/** ラベルを書ける型 */
const LABEL_ARG_TYPES = ["A", "V", "F"];

/** args 列の1要素。optional は省略できるまとまり ( ... )。固定のバイト列 {12AB} は引数を取らないので含めない */
export interface ArgItem {
    optional: boolean;
    types: string[];
}

/** args 列を読む (コンパイラの parse_args_spec と同じ規則。空白は無視する)。書き方が誤っていれば null */
export function parseArgsSpec(spec: string): ArgItem[] | null {
    spec = spec.replace(/\s+/g, "");
    const items: ArgItem[] = [];
    let i = 0;
    while (i < spec.length) {
        const ch = spec[i];
        if (ch === "(" || ch === "{") {
            const close = spec.indexOf(ch === "(" ? ")" : "}", i);
            if (close === -1) {
                return null;
            }
            if (ch === "(") {
                const types = [...spec.slice(i + 1, close)];
                if (!types.every(t => ARG_TYPES.includes(t))) {
                    return null;
                }
                items.push({ optional: true, types });
            }
            i = close + 1;
        } else if (ARG_TYPES.includes(ch)) {
            items.push({ optional: false, types: [ch] });
            i++;
        } else {
            return null;
        }
    }
    return items;
}

/**
 * 書いた count 個の引数に型を割り当てる。コンパイラと同じく前から順に、
 * 省略できるまとまりは残りの引数がまとまりの数以上あるときだけ使う (一部だけは使わない)。
 * types は割り当てた型 (引数が余るときは余った分を含まない)。few: 足りない / many: 余る
 */
export function assignArgTypes(items: ArgItem[], count: number): { types: string[]; error: "few" | "many" | null } {
    const types: string[] = [];
    for (const item of items) {
        if (!item.optional) {
            if (types.length >= count) {
                return { types, error: "few" };
            }
            types.push(item.types[0]);
        } else if (count - types.length >= item.types.length) {
            types.push(...item.types);
        }
    }
    return { types, error: types.length < count ? "many" : null };
}

/** 書ける引数の数 (例: "1 個"・"4〜7 個"・"0・3 個") */
function argCountText(items: ArgItem[]): string {
    const max = items.reduce((sum, item) => sum + item.types.length, 0);
    const counts: number[] = [];
    for (let n = 0; n <= max; n++) {
        if (assignArgTypes(items, n).error === null) {
            counts.push(n);
        }
    }
    if (counts.length === 1) {
        return `${counts[0]} 個`;
    }
    const contiguous = counts[counts.length - 1] - counts[0] === counts.length - 1;
    return contiguous ? `${counts[0]}〜${counts[counts.length - 1]} 個` : `${counts.join("・")} 個`;
}

/** シグネチャヘルプに出す引数の型の説明 */
const ARG_TYPE_TEXTS: Record<string, string> = {
    "1": "1バイトの数値",
    "2": "2バイトの数値",
    "4": "4バイトの数値",
    "A": "アドレス (数値かラベル)",
    "V": "仮想アドレス (数値かラベル)",
    "F": "関数のアドレス (数値かラベル。ラベルの先が #Thumb なら +1)",
    "B": "仮想アドレスの基準 (4バイトの数値)",
};

/** シグネチャヘルプの1つの引数: label の中の位置と説明 */
export interface SignatureParameter {
    start: number;
    end: number;
    documentation: string;
}

/** シグネチャヘルプ: 命令の書き方 (label) と、今書いている引数 (activeParameter。-1 は強調しない) */
export interface SignatureInfo {
    label: string;
    documentation: string;   // hover の2行目以降 (Markdown)
    parameters: SignatureParameter[];
    activeParameter: number;
}

/**
 * カーソルが命令の引数の所にあれば、その命令のシグネチャヘルプを返す。
 * - 書き方は commands.csv の hover の1行目 (** を除く)。[..] と (..) を引数とし、その数が args 列の引数の数と同じときだけ
 *   今書いている引数を強調する (省略できる引数はどの命令も最後なので、n 番目の引数は n 番目の [..])。
 *   数が違えば書き方だけを出す。hover の1行目に [..] がなければ、args 列から [1] [A] (A) のように作る
 * - 引数のない命令、commands.csv にない命令、ブロックの中、コメントの中では出さない
 * - values (引数の値の表) に、書いた引数の値の書き方 (usage) があれば、その書き方を出す (Trainer 05 … など)
 */
export function signatureAt(lines: string[], line: number, character: number,
    find: (name: string) => CommandDef | undefined, values: readonly ArgValue[] = []): SignatureInfo | null {
    const info = parseLines(lines.slice(0, line + 1))[line];
    if (info?.kind !== "code") {
        return null;
    }
    const before = lines[line].slice(0, character);
    const command = info.tokens[0];
    const commandEnd = command.start + command.text.length;
    if (before.includes("//") || character <= commandEnd || !/\s/.test(before[commandEnd])) {
        return null;
    }
    const def = find(command.text);
    const items = def && parseArgsSpec(def.args ?? "");
    if (!def || !items) {
        return null;
    }
    const types = items.flatMap(item => item.types.map(type => ({ type, optional: item.optional })));
    if (types.length === 0) {
        return null;
    }

    // 今書いている引数の番号 (引数の途中・式の括弧の中なら、その引数)
    const written = tokenizeArgs(before, commandEnd);
    const inArg = written.length > 0 && (!/\s$/.test(before) || parenDepth(before) > 0);
    const index = inArg ? written.length - 1 : written.length;

    const typeText = (t: { type: string; optional: boolean }) =>
        ARG_TYPE_TEXTS[t.type] + (t.optional ? "。省略できる" : "");
    const byValue = argValueSignature(def, written, index, types, typeText, values, find);
    if (byValue) {
        return byValue;
    }
    const hover = def.hover ?? "";
    const newline = hover.indexOf("\\n");
    const first = (newline === -1 ? hover : hover.slice(0, newline)).replace(/\*\*/g, "").trim();
    const documentation = newline === -1 ? "" : hoverToMarkdown(hover.slice(newline + 2));
    const groups = [...first.matchAll(/\[[^\]]*\]|\([^)]*\)/g)];

    if (groups.length === 0) {
        // hover に書き方がなければ args 列から作る
        let label = def.name;
        const parameters: SignatureParameter[] = [];
        for (const t of types) {
            const text = t.optional ? `(${t.type})` : `[${t.type}]`;
            label += " ";
            parameters.push({ start: label.length, end: label.length + text.length, documentation: typeText(t) });
            label += text;
        }
        return { label, documentation, parameters, activeParameter: index < types.length ? index : -1 };
    }
    const matched = groups.length === types.length;
    return {
        label: first,
        documentation,
        parameters: groups.map((g, i) => ({
            start: g.index!, end: g.index! + g[0].length, documentation: matched ? typeText(types[i]) : "",
        })),
        activeParameter: matched && index < types.length ? index : -1,
    };
}

/** 数値の引数の値 (コンパイラの parse_int_token と同じ書き方)。書き方が誤っていれば null、値を求められない数字は undefined */
function parseArgNumber(text: string): bigint | null | undefined {
    if (/^0x/i.test(text)) {
        return /^0x[0-9a-f]+$/i.test(text) ? BigInt(text) : null;
    }
    if (!/^\p{Nd}+$/u.test(text)) {
        return null;
    }
    // コンパイラ (Python) は全角などの数字も10進として読む
    const ascii = text.normalize("NFKC");
    return /^[0-9]+$/.test(ascii) ? BigInt(ascii) : undefined;
}

/** 引数を式として読む目印になる文字 (コンパイラの EXPR_CHARS と同じ)。これを含まない引数は、数値かラベル1つ */
const EXPR_CHARS = "+-*()";

/** 引数が式か ((0x02000061 + @resume - @main)、2*3 など) */
export function isExpression(text: string): boolean {
    return [...text].some(ch => EXPR_CHARS.includes(ch));
}

/** 引数の式。値 = value + Σ (係数 × ラベルのアドレス)。labels はラベル名 → 係数 */
export interface ArgExpr {
    value: bigint;
    labels: Map<string, bigint>;
}

/**
 * 引数の式を読む (コンパイラの parse_arg_expr と同じ規則)。誤りは理由の文字列。
 * 値を求められない数字 (parseArgNumber が undefined) を含むときは undefined (調べない)。
 * ラベル名の書き方は checkLabels が調べるので、ここでは @ の後ろを名前として読むだけ
 */
export function parseArgExpr(text: string): ArgExpr | string | undefined {
    const items: string[] = [];
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        if (/\s/.test(ch)) {
            i++;
        } else if (EXPR_CHARS.includes(ch)) {
            items.push(ch);
            i++;
        } else {
            let j = i + 1;
            while (j < text.length && !/\s/.test(text[j]) && !EXPR_CHARS.includes(text[j]) && text[j] !== "@") {
                j++;
            }
            items.push(text.slice(i, j));
            i = j;
        }
    }

    class ExprError {
        constructor(readonly reason: string | undefined) {}
    }
    let pos = 0;
    const combine = (a: ArgExpr, b: ArgExpr, sign: bigint): ArgExpr => {
        const labels = new Map(a.labels);
        for (const [name, coef] of b.labels) {
            // 大文字と小文字だけが違う名前は同じラベル (先に出てきた書き方の名前にまとめる)
            const key = [...labels.keys()].find(k => k.toLowerCase() === name.toLowerCase()) ?? name;
            labels.set(key, (labels.get(key) ?? 0n) + sign * coef);
        }
        return { value: a.value + sign * b.value, labels };
    };
    const primary = (): ArgExpr => {
        const item = items[pos];
        if (item === undefined || item === ")" || item === "*") {
            throw new ExprError(item === undefined ? "値がありません" : `${item} の前に値がありません`);
        }
        pos++;
        if (item === "+" || item === "-") {
            const operand = primary();
            return item === "+" ? operand : combine({ value: 0n, labels: new Map() }, operand, -1n);
        }
        if (item === "(") {
            const inner = sum();
            if (items[pos] !== ")") {
                throw new ExprError(") がありません");
            }
            pos++;
            return inner;
        }
        if (item.startsWith("@")) {
            return { value: 0n, labels: new Map([[item.slice(1), 1n]]) };
        }
        const value = parseArgNumber(item);
        if (value === null) {
            throw new ExprError(`数値 ${item} の書き方が誤っています (10進か 0x で始まる16進で書きます)`);
        }
        if (value === undefined) {
            throw new ExprError(undefined);
        }
        return { value, labels: new Map() };
    };
    const product = (): ArgExpr => {
        let result = primary();
        while (items[pos] === "*") {
            pos++;
            const right = primary();
            if (result.labels.size > 0 && right.labels.size > 0) {
                throw new ExprError("ラベル同士は掛け算できません");
            }
            const [factor, other] = result.labels.size > 0 ? [right.value, result] : [result.value, right];
            result = {
                value: other.value * factor,
                labels: new Map([...other.labels].map(([name, coef]) => [name, coef * factor])),
            };
        }
        return result;
    };
    const sum = (): ArgExpr => {
        let result = product();
        while (items[pos] === "+" || items[pos] === "-") {
            const sign = items[pos] === "+" ? 1n : -1n;
            pos++;
            result = combine(result, product(), sign);
        }
        return result;
    };

    try {
        const result = sum();
        if (pos < items.length) {
            return `${items[pos]} は余分です`;
        }
        return result;
    } catch (e) {
        if (e instanceof ExprError) {
            return e.reason;
        }
        throw e;
    }
}

/** 文字列の最後で閉じていない ( の数 */
function parenDepth(text: string): number {
    let depth = 0;
    for (const ch of text) {
        if (ch === "(") {
            depth++;
        } else if (ch === ")" && depth > 0) {
            depth--;
        }
    }
    return depth;
}

const THUMB_EVEN_MESSAGE = "式の値が偶数になります。#Thumb の先のラベルには自動で +1 するので、+1 は書きません";

/**
 * #Org @x で定義したラベルの情報。どれもラベル名は小文字にしたもの (大文字と小文字は区別しない)
 * - defined: ラベル名 → 定義した行 (最初の定義)
 * - thumb: #Thumb ブロックの先頭にあるラベル。#Org @x の次の行 (空行・コメントの行と、続けて書いた #Org @y・#Assert は飛ばす) が
 *   #Thumb なら、#Thumb の先頭のラベル (コンパイラは、#Thumb の先頭と同じ位置のラベルを Thumb の関数とし、F 引数で +1 する)
 * - aligned: 4 バイト境界にあると分かるラベル。#Org <アドレス>・#Static <アドレス> (4 の倍数) と #RamScript (先頭) の
 *   直後のラベル (間は空行・コメントの行と、続けて書いた #Org @y・#Assert だけ)
 */
function functionLabels(infos: LineInfo[]): { defined: Map<string, number>; thumb: Set<string>; aligned: Set<string> } {
    const defined = new Map<string, number>();
    const thumb = new Set<string>();
    const aligned = new Set<string>();
    let pending: string[] = [];
    let atAlignedAddress = false;
    infos.forEach((info, line) => {
        // #Assert は何も配置しないので、間に書いてもラベルの先と位置は変わらない (コンパイラと同じ)
        if (info.kind === "blank" || isAssertLine(info)) {
            return;
        }
        const [first, target] = info.tokens;
        const name = info.kind === "code" ? first.text.toLowerCase() : "";
        if (name === "#org" && target?.text.startsWith("@")) {
            const label = target.text.slice(1).toLowerCase();
            if (!defined.has(label)) {
                defined.set(label, line);
            }
            pending.push(label);
            if (atAlignedAddress) {
                aligned.add(label);
            }
            return;
        }
        if (info.kind === "blockStart" && info.block === "thumb") {
            pending.forEach(label => thumb.add(label));
        }
        pending = [];
        // 書き込み位置をアドレスで決める行。アドレスが 4 の倍数なら、直後のラベルは 4 バイト境界にある
        if (name === "#org" || name === "#static") {
            const value = target ? parseArgNumber(target.text) : null;
            atAlignedAddress = typeof value === "bigint" && value % 4n === 0n;
        } else {
            atAlignedAddress = name === "#ramscript";
        }
    });
    return { defined, thumb, aligned };
}

/** ラベルの係数の合計。0 ならラベル同士の差だけで、値は置かれる位置によらない */
function labelWeight(expr: ArgExpr): bigint {
    let weight = 0n;
    for (const coef of expr.labels.values()) {
        weight += coef;
    }
    return weight;
}

/**
 * 命令の引数を、commands.csv の args 列の型で調べる。どれもコンパイラがエラーで止まるもの:
 * - 引数の数が合わない (Not enough arguments / Too many arguments)
 * - ラベルを書けない引数 (1・2・4・B) のラベル
 * - #RamScript での、ラベルの絶対アドレス (A・F)
 * - 仮想アドレスの基準 (B を持つ命令。SetVirtualAddress) より前の、仮想アドレス (V) のラベル
 * - 数値の書き方の誤りと、引数の大きさに収まらない値
 * - 式 ((0x02000061 + @resume - @main) など) の書き方の誤り・閉じていない ( 、ラベルの使い方の誤り
 *   (ラベル同士の差でない式は A・F だけで、#RamScript では使えない)、ラベルを含まない式の値の範囲
 * - F (関数のアドレス) の式で、ラベルのアドレスが2つ以上あるものと、#Thumb の先のラベルに +1 を書いて偶数になるもの
 * - args 列を読めない命令と、同じ名前の行が複数ある命令 (commands.csv の誤り)
 * 情報として、F の引数にラベルを1つ書き、その先が #Thumb でないもの (+1 せずにそのままのアドレスになる) と、
 * F の式 (ラベル1つ ± 数値) で、先が #Thumb でないラベルの値が偶数になるもの (ARM として実行される) と、
 * F の引数で呼ぶ #Thumb の先でないラベルを前で定義していて、4 バイト境界にあると分からないもの (コンパイラが揃えられず、
 * 境界になければエラーになる) も出す。
 * 対象は # で始まらない命令だけ (#Org などはコンパイラが別に扱う。ただし同じ名前の行は # の命令も調べる)。
 * ラベル名の書き方と未定義のラベルは checkLabels が調べる
 */
export function checkArgs(infos: LineInfo[], commands: readonly CommandDef[]): Problem[] {
    // 同じ名前の行があれば先の行を使う (commands.csv の重複は checkCommandsCsv が知らせる)
    const defs = new Map<string, CommandDef>();
    const duplicates = new Set<string>();
    for (const cmd of commands) {
        const key = cmd.name.toLowerCase();
        if (defs.has(key)) {
            duplicates.add(key);
        } else {
            defs.set(key, cmd);
        }
    }
    const problems: Problem[] = [];
    let ramScript = false;
    let hasVirtualBase = false;
    const { defined, thumb, aligned } = functionLabels(infos);

    infos.forEach((info, line) => {
        if (info.kind !== "code") {
            return;
        }
        const [first, ...args] = info.tokens;
        const name = first.text.toLowerCase();
        if (name === "#ramscript") {
            ramScript = true;
        }
        const def = defs.get(name);
        const error = (token: Token, message: string, last: Token = token) => problems.push({
            line, start: token.start, end: last.start + last.text.length, severity: "error", message,
        });
        const information = (token: Token, message: string) => problems.push({
            line, start: token.start, end: token.start + token.text.length, severity: "information", message,
        });
        // F 引数で呼ぶ、#Thumb の先でないラベル (target) を前で定義していて、4 バイト境界にあると分からないなら知らせる。
        // コンパイラは、後ろで定義するラベルは 00 を入れて揃えるが、前で定義したラベルは揃えられずエラーにする
        const noteBackward = (token: Token, name: string) => {
            const target = name.toLowerCase();
            const definedAt = defined.get(target);
            if (definedAt !== undefined && definedAt < line && !thumb.has(target) && !aligned.has(target)) {
                information(token, `@${name} は呼ぶ行より前で定義されているため、4バイト境界にないとコンパイルエラーになります ` +
                    `(#Thumb で書くか、#Org @${name} を呼ぶ行より後ろに置くと自動で揃います)`);
            }
        };
        // 同じ名前の行が複数ある命令は、使った行でコンパイラが止まる (# の命令も同じ)
        if (duplicates.has(name)) {
            error(first, `commands.csv に ${def!.name} の行が複数あるため、コンパイルできません`);
            return;
        }
        if (!def || name.startsWith("#")) {
            return;
        }
        // args 列を読めない命令 (固定のバイト列の誤りも含む) は、使った行でコンパイラが止まる
        const items = isArgsSpecValid(def.args ?? "") ? parseArgsSpec(def.args ?? "") : null;
        if (!items) {
            error(first, `commands.csv の ${def.name} の args 列 (${def.args}) を読めないため、コンパイルできません`);
            return;
        }

        // 閉じていない ( は、引数の区切りが分からないのでほかは調べない (コンパイラもここで止まる)
        const last = args[args.length - 1];
        if (last && parenDepth(last.text) > 0) {
            error(last, "( が閉じていません (空白を含む式は ( ) で囲みます)");
            return;
        }

        const assigned = assignArgTypes(items, args.length);
        if (assigned.error) {
            const message = `${def!.name} の引数は ${argCountText(items)}です (${args.length} 個書かれています)`;
            if (assigned.error === "few") {
                error(first, message);
            } else {
                error(args[assigned.types.length], message, args[args.length - 1]);
            }
        }

        assigned.types.forEach((type, index) => {
            const token = args[index];
            // 値が誤っていても基準は書いてあるので、後ろの V のラベルにはエラーを重ねない
            if (type === "B") {
                hasVirtualBase = true;
            }
            const size = type === "1" || type === "2" ? Number(type) : 4;
            const max = (1n << BigInt(8 * size)) - 1n;
            if (isExpression(token.text)) {
                const expr = parseArgExpr(token.text);
                if (typeof expr === "string") {
                    error(token, `式を読めません: ${expr}`);
                    return;
                }
                if (expr === undefined) {
                    return;
                }
                if (labelWeight(expr) !== 0n) {
                    if (type === "V") {
                        error(token, "仮想アドレスの引数の式に書けるのは、ラベル同士の差 (@a - @b) だけです。" +
                            "ラベルの仮想アドレスは、ラベル1つで書きます");
                    } else if (!LABEL_ARG_TYPES.includes(type)) {
                        error(token, "この引数にはラベルのアドレスを書けません。式に書けるのは、ラベル同士の差 (@a - @b) だけです");
                    } else if (ramScript) {
                        error(token, "#RamScript では、式に書けるのはラベル同士の差 (@a - @b) だけです (置かれる位置が決まらないため)");
                    } else if (type === "F") {
                        // F: ラベル1つ ± 数値の形だけ。#Thumb の先のラベルは 4 バイト境界に揃えて +1 するので、
                        // 数値が奇数なら偶数になる
                        const target = [...expr.labels.keys()][0];
                        if (labelWeight(expr) !== 1n || expr.labels.size !== 1) {
                            error(token, "関数のアドレスの式に書けるラベルは1つだけです (例: (@f + 4))");
                        } else if (thumb.has(target.toLowerCase())) {
                            if (expr.value % 2n !== 0n) {
                                error(token, THUMB_EVEN_MESSAGE);
                            }
                        } else if (defined.has(target.toLowerCase())) {
                            // #Thumb の先でないラベルは揃えた位置 (偶数) にそのまま置かれるので、数値が偶数なら ARM になる
                            if (expr.value % 2n === 0n) {
                                information(token, `式の値が偶数になるため、ARM として実行されます (@${target} の先は ` +
                                    "#Thumb ではないため、+1 しません。Thumb の関数なら #Thumb で書くか、+1 を書きます)");
                            }
                            noteBackward(token, target);
                        }
                    }
                    return;
                }
                // ラベルを含む式の値は、ラベルの位置が決まるコンパイル時に調べる
                if (expr.labels.size === 0 && (expr.value < 0n || expr.value > max)) {
                    const shown = expr.value < 0n ? `-0x${(-expr.value).toString(16).toUpperCase()}`
                        : `0x${expr.value.toString(16).toUpperCase()}`;
                    error(token, `式の値 ${shown} は、${size} バイトの引数の範囲 (0〜0x${max.toString(16).toUpperCase()}) の外です`);
                } else if (type === "F") {
                    // ラベル同士の差の式は、足しているラベル (係数 +1) が1つならそれを呼ぶ (コンパイラと同じ)
                    const added = [...expr.labels].filter(([, coef]) => coef === 1n).map(([name]) => name);
                    if (added.length === 1) {
                        noteBackward(token, added[0]);
                    }
                }
                return;
            }
            if (token.text.startsWith("@")) {
                if (!LABEL_ARG_TYPES.includes(type)) {
                    error(token, "この引数にはラベルを書けません (数値で書きます)");
                } else if (type !== "V" && ramScript) {
                    error(token, "#RamScript ではラベルの絶対アドレスを使えません (置かれる位置が決まらないため)。" +
                        "VirtualGoto など Virtual 系の命令を使ってください");
                } else if (type === "V" && !hasVirtualBase) {
                    error(token, "仮想アドレスのラベルを使う前に、SetVirtualAddress で基準を決めてください");
                } else if (type === "F" && defined.has(token.text.slice(1).toLowerCase())
                    && !thumb.has(token.text.slice(1).toLowerCase())) {
                    information(token, `${token.text} の先は #Thumb ではないため、+1 せずにそのままのアドレスにします ` +
                        `(Thumb の関数なら #Thumb で書くか、(${token.text} + 1) と書きます)`);
                    noteBackward(token, token.text.slice(1));
                }
                return;
            }
            const value = parseArgNumber(token.text);
            if (value === null) {
                error(token, LABEL_ARG_TYPES.includes(type)
                    ? "数値 (10進か 0x で始まる16進) かラベル (@名前) で書いてください"
                    : "数値 (10進か 0x で始まる16進) で書いてください");
                return;
            }
            if (value !== undefined && value > max) {
                error(token, `値が大きすぎます (${size} バイトの引数は 0〜0x${max.toString(16).toUpperCase()} です)`);
            }
        });
    });
    return problems;
}

// ===============================
// 色分け (命令の位置)
// ===============================

export interface CommandSpan {
    line: number;
    start: number;
    length: number;
}

/**
 * 命令として色を付ける範囲。
 * - 命令の行: 先頭のトークンが命令名 (commandNames は小文字) と一致するときだけ、そのトークン
 *   (単語の途中や引数・ラベル名の中の命令名には色を付けない)
 * - ブロックの開始・終了の行: 命令とオプション (例: #Thumb NoFF)
 */
export function findCommandSpans(infos: LineInfo[], commandNames: Set<string>): CommandSpan[] {
    const spans: CommandSpan[] = [];
    infos.forEach((info, line) => {
        if (info.kind === "blockStart" || info.kind === "blockEnd") {
            const first = info.tokens[0];
            const last = info.tokens[info.tokens.length - 1];
            spans.push({ line, start: first.start, length: last.start + last.text.length - first.start });
        } else if (info.kind === "code" && commandNames.has(info.tokens[0].text.toLowerCase())) {
            spans.push({ line, start: info.tokens[0].start, length: info.tokens[0].text.length });
        }
    });
    return spans;
}

// ===============================
// #Thumb: GBA の CPU にない命令
// ===============================
// GBA の CPU (ARM7TDMI、ARMv4T) の Thumb 命令にない命令・形を見つける。
// コンパイラは as で組み立ててから確かめるが、ここでは書いた文から判定する。
// - 文法はブロックごとに旧来 (divided) から始まり、.syntax unified / divided で切り替わる
// - unified では 16 ビット命令のデータ処理は s 付き (フラグを変える) で書く。s がないと 32 ビット命令になる
// - アセンブラ (binutils) のバージョンによらず誤りになるものだけを出す。バージョンによって結果が変わるもの
//   (nop.n の機械語・udf を知っているかなど) と、即値やオフセットの範囲はコンパイル時の as に任せる

/** ARMv4T の Thumb 命令 (長いものから調べる) */
const THUMB_BASES = [
    "ldmia", "ldmfd", "stmia", "stmea", "ldrsb", "ldrsh",
    "push", "ldrb", "ldrh", "strb", "strh",
    "adc", "add", "and", "asr", "bic", "cmn", "cmp", "eor", "ldm", "ldr", "lsl", "lsr", "mov", "mul", "mvn",
    "neg", "nop", "orr", "pop", "ror", "rsb", "sbc", "stm", "str", "sub", "swi", "svc", "tst", "adr",
    "bl", "bx", "b",
];
/** ARM の命令のうち、ARMv4T の Thumb にないもの (長いものから調べる。it・ite などは別に調べる) */
const NOT_ARMV4T = [
    // ARMv5 以降の Thumb 命令
    "blx", "bkpt", "cbz", "cbnz", "cpy", "rev16", "revsh", "rev", "rbit",
    "sxtab", "sxtah", "uxtab", "uxtah", "sxtb", "sxth", "uxtb", "uxth",
    "cpsid", "cpsie", "cps", "setend", "yield", "wfi", "wfe", "sev", "dmb", "dsb", "isb", "clrex",
    "movw", "movt", "udiv", "sdiv", "mla", "mls", "clz", "bfi", "bfc", "ubfx", "sbfx", "orn", "teq", "rrx",
    "tbb", "tbh", "smull", "umull", "smlal", "umlal", "ssat", "usat", "pld", "pli",
    "ldrexb", "ldrexh", "ldrexd", "ldrex", "strexb", "strexh", "strexd", "strex", "ldrd", "strd",
    "ldrsbt", "ldrsht", "ldrbt", "ldrht", "ldrt", "strbt", "strht", "strt",
    "ldmdb", "ldmea", "stmdb", "stmfd", "qadd", "qsub", "qdadd", "qdsub",
    // Thumb にない命令 (ARM 状態の命令・コプロセッサ)
    "mrs", "msr", "mcrr", "mrrc", "mcr", "mrc", "cdp", "ldc", "stc", "swp", "smc",
];

/**
 * 命令名を「命令 + s + 条件」に分ける (旧来の文法の「命令 + 条件 + s」も)。
 * names は長いものから並べる。canTakeS が false の命令には s を付けられない。
 */
function splitMnemonic(mnemonic: string, names: string[], canTakeS: (name: string) => boolean) {
    const suffix = new RegExp(`^(?:(s)?(${CONDITIONS})?|(${CONDITIONS})(s))$`);
    for (const name of names) {
        if (!mnemonic.startsWith(name)) {
            continue;
        }
        const m = suffix.exec(mnemonic.slice(name.length));
        if (m && (!(m[1] || m[4]) || canTakeS(name))) {
            return { base: name, s: Boolean(m[1] || m[4]), cond: m[2] || m[3] || "" };
        }
    }
    return null;
}

/** s を付けられる命令 (unified でフラグを変える形) */
const S_OPS = new Set(["adc", "add", "and", "asr", "bic", "eor", "lsl", "lsr", "mov", "mul", "mvn",
    "neg", "orr", "ror", "rsb", "sbc", "sub"]);
/** unified で s が必要な命令 (16 ビットの形はフラグを変えるものしかない) */
const NEED_S = new Set(["adc", "and", "asr", "bic", "eor", "lsl", "lsr", "mul", "mvn", "neg", "orr", "ror",
    "rsb", "sbc"]);
/** Rd と入れ替えてよい命令 (ands r0, r1, r0 も 16 ビット) */
const COMMUTATIVE = new Set(["adc", "and", "eor", "mul", "orr"]);
const CONDITIONS = "eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le|al";
const REGISTER_NAMES: Record<string, number> = { sb: 9, sl: 10, fp: 11, ip: 12, sp: 13, lr: 14, pc: 15 };

/** レジスタ名なら番号、そうでなければ null */
function registerNumber(operand: string): number | null {
    const name = operand.trim().toLowerCase();
    const m = /^r(\d{1,2})$/.exec(name);
    if (m) {
        const n = Number(m[1]);
        return n <= 15 ? n : null;
    }
    return name in REGISTER_NAMES ? REGISTER_NAMES[name] : null;
}

/** {r0-r3, lr} のレジスタ番号 (読めない名前があれば null) */
function registerList(operand: string): number[] | null {
    const m = /^\{(.*)\}\s*\^?$/.exec(operand.trim());
    if (!m) {
        return null;
    }
    const result: number[] = [];
    for (const part of m[1].split(",")) {
        const range = part.split("-").map(registerNumber);
        if (range.some(n => n === null) || range.length > 2) {
            return null;
        }
        const [from, to] = [range[0]!, range[range.length - 1]!];
        for (let n = from; n <= to; n++) {
            result.push(n);
        }
    }
    return result;
}

/** , で区切る ([ ] と { } の中の , では区切らない) */
function splitOperands(text: string): string[] {
    const result: string[] = [];
    let depth = 0;
    let current = "";
    for (const ch of text) {
        if (ch === "[" || ch === "{") {
            depth++;
        } else if (ch === "]" || ch === "}") {
            depth--;
        }
        if (ch === "," && depth === 0) {
            result.push(current.trim());
            current = "";
        } else {
            current += ch;
        }
    }
    if (current.trim() !== "") {
        result.push(current.trim());
    }
    return result;
}

const isImmediate = (operand: string) => /^#/.test(operand) || /^-?(0x[0-9a-f]+|\d+)$/i.test(operand);

/**
 * アセンブリの1行を文に分ける (@ から後ろはコメント、; は文の区切り。"..." の中は除く)。
 * 戻り値: [{ 文, 行内の列 }]
 */
function splitStatements(line: string): Token[] {
    const result: Token[] = [];
    let start = 0;
    let quoted = false;
    let i = 0;
    for (; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"' && line[i - 1] !== "\\") {
            quoted = !quoted;
        } else if (!quoted && ch === "@") {
            break;
        } else if (!quoted && ch === ";") {
            result.push({ text: line.slice(start, i), start });
            start = i + 1;
        }
    }
    result.push({ text: line.slice(start, i), start });
    return result;
}

/**
 * 1つの命令を調べ、GBA の CPU にないときはその理由を返す。
 * mnemonic は小文字、operands は , で区切ったもの。
 */
function checkThumbInstruction(mnemonic: string, operands: string[], unified: boolean): string | null {
    const shown = mnemonic;
    const width = /\.([nw])$/.exec(mnemonic)?.[1] ?? "";
    if (width) {
        mnemonic = mnemonic.slice(0, -2);
    }

    const parsed = splitMnemonic(mnemonic, THUMB_BASES, name => S_OPS.has(name));
    if (!parsed) {
        // ARM の命令として知られていて ARMv4T の Thumb にないものだけを error にする
        // (知らない語は、マクロ・アセンブラ独自の別名・書き誤りかもしれないので as に任せる)
        if (/^it[te]{0,3}$/.test(mnemonic) || splitMnemonic(mnemonic, NOT_ARMV4T, () => true)) {
            return `${shown} は GBA の CPU (ARMv4T) の Thumb 命令にはありません`;
        }
        return null;
    }
    const { base, s, cond } = parsed;
    // ARMv4T の 32 ビットの Thumb 命令は bl だけ
    if (width === "w" && base !== "bl") {
        return `.w の付いた命令 (32 ビット命令) は GBA の CPU にはありません`;
    }
    if (cond && base !== "b") {
        return `条件付きで実行できるのは b だけです (${shown} は GBA の CPU にはありません)`;
    }
    if (s && !unified && base !== "mov") {
        return `旧来の文法では ${base} と書きます (${shown} を使うには .syntax unified が必要です)`;
    }
    if (base === "rsb" && !unified) {
        return `旧来の文法では neg と書きます (rsb を使うには .syntax unified が必要です)`;
    }

    const regs = operands.map(registerNumber);
    const anyHigh = regs.some(n => n !== null && n > 7);
    const high = `${shown} のこの形では r8〜r15 (sp・lr・pc) は使えません (GBA の CPU にない形です)`;
    const form = `この形の ${shown} は GBA の CPU (ARMv4T) にありません`;
    const needS = `.syntax unified では ${base}s と書いてください (${shown} は GBA の CPU にない 32 ビット命令になります)`;

    if (NEED_S.has(base)) {
        if (unified && !s) {
            return needS;
        }
        if (anyHigh) {
            return high;
        }
        // 3つのレジスタ: 16 ビットの形は Rd が Rn (入れ替えてよい命令は Rm でも) と同じときだけ
        if (operands.length === 3 && regs.every(n => n !== null) &&
            !(regs[0] === regs[1] || (COMMUTATIVE.has(base) && regs[0] === regs[2]))) {
            return form;
        }
        return null;
    }

    if (base === "mov") {
        if (!unified) {
            return null;
        }
        if (s) {
            return anyHigh ? high : null;
        }
        if (operands.length !== 2 || isImmediate(operands[1])) {
            return needS;
        }
        if (regs[0] !== null && regs[1] !== null && regs[0] <= 7 && regs[1] <= 7) {
            return `.syntax unified の mov で r0〜r7 どうしは使えません (GBA の CPU では動作が決まっていません)。` +
                `movs (フラグが変わります) か adds ${operands[0]}, ${operands[1]}, #0 と書いてください`;
        }
        return null;
    }

    if (base === "add" || base === "sub") {
        if (!unified) {
            return null;
        }
        if (s) {
            return anyHigh ? high : null;
        }
        const [rd, rn] = regs;
        if (isImmediate(operands[operands.length - 1])) {
            // add/sub sp, #imm・add rd, sp/pc, #imm だけが s なしの 16 ビット
            const toSp = rd === 13 && (operands.length === 2 || rn === 13);
            const fromSpPc = base === "add" && operands.length === 3 && rd !== null && rd <= 7 &&
                (rn === 13 || rn === 15);
            if (toSp || fromSpPc) {
                return null;
            }
            return rd !== null && rd <= 7 ? needS : form;
        }
        if (regs.some(n => n === null)) {
            return null;
        }
        const allLow = !anyHigh;
        // 高位レジスタの add rd, rm (フラグを変えない)。足し算は入れ替えられるので Rd がどちらのソースと同じでもよい
        // (add r0, r8, r0 は 2.19 以降の as ではエラーになるが、バージョンによるのでコンパイル時に任せる)
        if (base === "add" && (operands.length === 2 || rd === rn || rd === regs[2]) && !allLow) {
            return null;
        }
        return allLow ? needS : form;
    }

    if (base === "cmp" || base === "cmn" || base === "tst") {
        if (base === "cmp" && !isImmediate(operands[1] ?? "")) {
            return null;
        }
        return anyHigh ? high : null;
    }

    if (base.startsWith("ldr") || base.startsWith("str")) {
        if (regs[0] !== null && regs[0] > 7) {
            return high;
        }
        const address = operands[1] ?? "";
        if (!address.startsWith("[")) {
            return null;   // ldr rX, =値 / ラベル
        }
        if (operands.length > 2 || /\]\s*!/.test(address)) {
            return `${shown} で書き戻し (! や [rn], #imm) は使えません (GBA の CPU にない形です)`;
        }
        const parts = splitOperands(address.replace(/^\[|\]$/g, ""));
        const rn = registerNumber(parts[0] ?? "");
        if (parts.length > 2) {
            return form;
        }
        const offset = parts[1];
        const offsetReg = offset === undefined ? null : registerNumber(offset);
        if (rn === 13 || rn === 15) {
            const ok = offsetReg === null && (base === "ldr" || (base === "str" && rn === 13));
            return ok ? null : form;
        }
        if ((rn !== null && rn > 7) || (offsetReg !== null && offsetReg > 7)) {
            return high;
        }
        if ((base === "ldrsb" || base === "ldrsh") && offsetReg === null) {
            return `${shown} はレジスタのオフセット ([rn, rm]) でしか使えません`;
        }
        return null;
    }

    if (base === "push" || base === "pop") {
        const list = registerList(operands[0] ?? "");
        const extra = base === "push" ? 14 : 15;
        if (list && list.some(n => n > 7 && n !== extra)) {
            return `${shown} に使えるのは r0〜r7 と ${base === "push" ? "lr" : "pc"} だけです`;
        }
        return null;
    }

    if (base.startsWith("ldm") || base.startsWith("stm")) {
        const isLoad = base.startsWith("ldm");
        const writeBack = /!$/.test(operands[0] ?? "");
        const rn = registerNumber((operands[0] ?? "").replace(/!$/, ""));
        const list = registerList(operands[1] ?? "");
        // unified では as が同じ動作の 16 ビット命令に置き換えることがある (バージョンによる)
        // - レジスタ1つで ! なし → ldr / str (2.21 以降)
        // - ldmia sp! → pop (2.18 以降。pc を含むものは 2.44 以降)
        const single = list !== null && list.length === 1;
        if (unified && rn === 13) {
            if (writeBack && !isLoad) {
                return `${shown} sp! は push と動作が違います (push は sp を減らしてから、その下に書き込みます)。` +
                    `as のバージョンによっては、エラーにならずに push になります`;
            }
            if (writeBack) {
                return list && list.some(n => n > 7 && n !== 15) ? `${shown} sp! に使えるのは r0〜r7 と pc だけです` : null;
            }
            return list === null || single ? null : form;
        }
        if ((rn !== null && rn > 7) || (list && list.some(n => n > 7))) {
            return high;
        }
        // 16 ビットの ldm/stm は必ず書き戻す (ldm で rn が一覧にあるときは書き戻さない)
        if (unified && !writeBack && rn !== null && !single &&
            !(isLoad && list && list.includes(rn))) {
            return `.syntax unified では ${operands[0]}! と書いてください (GBA の CPU の ${base} は rn を書き換えます)`;
        }
        return null;
    }

    if (base === "adr") {
        return regs[0] !== null && regs[0] > 7 ? high : null;
    }
    return null;
}

/**
 * #Thumb ブロックの中から GBA の CPU にない命令を探す。
 * lines は文書の各行、infos はその parseLines の結果。
 */
export function checkThumb(lines: string[], infos: LineInfo[]): Problem[] {
    const problems: Problem[] = [];
    let unified = false;
    let arm = false;               // .arm / .code 32 の間は調べない
    let inMacro = false;           // .macro ～ .endm の中は、使う場所の文法がわからないので調べない
    const macros = new Set<string>();

    infos.forEach((info, line) => {
        if (info.kind === "blockStart" && info.block === "thumb") {
            unified = false;
            arm = false;
            inMacro = false;
            return;
        }
        if (info.kind !== "blockContent" || info.block !== "thumb") {
            return;
        }
        // コンパイラは // から後ろを除いてから as に渡す
        for (const statement of splitStatements(stripComment(lines[line]))) {
            const labels = /^\s*(?:[\w.$]+:\s*)*/.exec(statement.text)![0];
            const body = statement.text.slice(labels.length).trimEnd();
            if (body === "") {
                continue;
            }
            const m = /^(\S+)\s*(.*)$/.exec(body)!;
            const word = m[1].toLowerCase();
            const rest = m[2];

            if (word.startsWith(".")) {
                if (word === ".macro") {
                    inMacro = true;
                    const name = /^[\w.$]+/.exec(rest);
                    if (name) {
                        macros.add(name[0].toLowerCase());
                    }
                } else if (word === ".endm") {
                    inMacro = false;
                } else if (word === ".syntax") {
                    unified = /^unified\b/i.test(rest.trim());
                } else if (word === ".arm" || (word === ".code" && rest.trim() === "32")) {
                    arm = true;
                } else if (word === ".thumb" || (word === ".code" && rest.trim() === "16")) {
                    arm = false;
                }
                continue;
            }
            if (inMacro || arm || macros.has(word) || /^[\w.$]+\s*=/.test(body) || rest.includes("\\")) {
                continue;
            }

            const message = checkThumbInstruction(word, splitOperands(rest), unified);
            if (message) {
                const start = statement.start + labels.length;
                problems.push({ line, start, end: start + body.length, message, severity: "error" });
            }
        }
    });
    return problems;
}

// ===============================
// 整形 (ドキュメントのフォーマット)
// 整形の前後でコンパイルの結果は変わらない。#Text・#Braille の中身は触らない
// ===============================

export interface FormatOptions {
    // 命令名・# の命令: commands.csv の書き方 / すべて小文字 / 先頭だけ小文字 (ローワーキャメルケース) / 書いたまま
    commandCase: "csv" | "lower" | "lowerCamel" | "preserve";
    hexCase: "upper" | "lower" | "preserve";    // 16進の数字: 大文字 / 小文字 / 書いたまま
    alignComments: boolean;                     // 行末のコメントを段落ごとに揃える (false はコメントの前の空白を書いたまま)
    tabSize?: number;                           // #Thumb の中の字下げの幅とタブの幅 (エディターの設定。既定は 4)
    insertSpaces?: boolean;                     // #Thumb の中を空白で字下げする (false はタブ。既定は true)
}

/** #Thumb のオプション (CSV にないので書き方をここに持つ) */
const THUMB_OPTIONS = ["NoFF", "NoAlign"];

/** 表示の幅 (全角の文字は 2) */
function displayWidth(text: string): number {
    let width = 0;
    for (const ch of text) {
        width += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u.test(ch)
            || ch.codePointAt(0)! > 0xFFFF ? 2 : 1;
    }
    return width;
}

/** 整形した行: コードの部分と行末のコメント。align が false の行はコメントの位置を揃えない */
interface FormattedLine {
    code: string;
    comment: string;
    gap: string;                         // 書いたときのコメントの前の空白
    align: boolean;
    region: "code" | "thumb" | "none";   // コメントを揃える範囲。none は段落の区切り (空行・#Text の中身)
    raw?: string;                        // 書いたままにする行
}

/**
 * 文書の各行を整形する (行の数は変えない。末尾の空行は trimTrailingBlankLines で除く)。
 * - 行頭の空白: ブロック外は消し、#Thumb の中はエディターの設定 (tabSize・insertSpaces) で1段下げる (name: のラベルは行頭)
 * - 命令名・# の命令・#Thumb のオプション: commandCase の書き方。CSV にない命令の行は空白だけ直す
 * - ラベルの参照: 定義 (#Org @name) の書き方。定義がなければそのまま
 * - 引数の間は空白1つ。( ) の中の二項演算子の前後は空白1つ (括弧の外は空白を入れると引数が分かれるので詰める)
 * - #Assert の条件: 比較と二項演算子の前後は空白1つ (行全体が1つの条件なので括弧の外も)
 * - 16進: hexCase の書き方。#Raw は1バイトずつ空白で区切る
 * - 行末のコメント: 空行で区切った段落ごとに位置を揃える (alignComments が false なら、前の空白を書いたまま)
 * - 行末の空白は消す。#Text・#Braille の中身と、書き誤りのある式・#Raw は書いたまま
 */
export function formatLines(lines: string[], commands: readonly CommandDef[], options: FormatOptions): string[] {
    const infos = parseLines(lines);

    const names = new Map<string, string>();
    for (const def of commands) {
        const key = def.name.trim().toLowerCase();
        if (key && !names.has(key)) {
            names.set(key, def.name.trim());
        }
    }
    // #Thumb の中の字下げ。コメントの位置を揃えるときは、タブを次のタブの位置までの幅として数える
    const tabSize = options.tabSize !== undefined && options.tabSize > 0 ? options.tabSize : 4;
    const indent = options.insertSpaces === false ? "\t" : " ".repeat(tabSize);
    const columnWidth = (text: string) => {
        let width = 0;
        for (const ch of text) {
            width = ch === "\t" ? (Math.floor(width / tabSize) + 1) * tabSize : width + displayWidth(ch);
        }
        return width;
    };

    // canonical は commands.csv の書き方、written は書いた形
    const nameOf = (canonical: string, written: string) => {
        switch (options.commandCase) {
            case "lower": return canonical.toLowerCase();
            // 先頭の記号 (# など) の後ろの最初の文字だけを小文字にする (MsgBox → msgBox、#RamScript → #ramScript)
            case "lowerCamel": return canonical.replace(/^([^A-Za-z]*)([A-Za-z])/, (_, symbol: string, c: string) => symbol + c.toLowerCase());
            case "preserve": return written;
            default: return canonical;
        }
    };
    const commandName = (text: string) => {
        const canonical = names.get(text.toLowerCase());
        return canonical === undefined ? undefined : nameOf(canonical, text);
    };

    // ラベルの定義の書き方 (大文字と小文字は区別しない。最初の定義)
    const labelNames = new Map<string, string>();
    infos.forEach((info, line) => {
        for (const token of labelTokens(info, line)) {
            if (token.definition && LABEL_NAME.test(token.name) && !labelNames.has(token.name.toLowerCase())) {
                labelNames.set(token.name.toLowerCase(), token.name);
            }
        }
    });
    const labelRef = (text: string) => "@" + (labelNames.get(text.slice(1).toLowerCase()) ?? text.slice(1));

    const hex = (text: string) => {
        if (options.hexCase === "preserve" || !/^0x[0-9a-f]+$/i.test(text)) {
            return text;
        }
        const digits = text.slice(2);
        return "0x" + (options.hexCase === "upper" ? digits.toUpperCase() : digits.toLowerCase());
    };
    const hexDigits = (text: string) => options.hexCase === "upper" ? text.toUpperCase()
        : options.hexCase === "lower" ? text.toLowerCase() : text;

    /** 引数1つ (数値・ラベル・式) */
    const formatArg = (text: string): string => {
        if (isExpression(text)) {
            return formatExpr(text) ?? text;
        }
        if (text.startsWith("@")) {
            return labelRef(text);
        }
        return hex(text);
    };

    /**
     * 式 ((@f+4) → (@f + 4))。書き誤りがあれば undefined。
     * spaced が false なら括弧の外は詰め、true なら括弧の外の演算子の前後にも空白を入れる (#Assert の条件)
     */
    const formatExpr = (text: string, spaced = false): string | undefined => {
        if (typeof parseArgExpr(text) === "string") {
            return undefined;
        }
        let result = "";
        let depth = 0;
        let previous: string | null = null;   // 直前の字句
        let i = 0;
        while (i < text.length) {
            const ch = text[i];
            if (/\s/.test(ch)) {
                i++;
                continue;
            }
            let item: string;
            if (EXPR_CHARS.includes(ch)) {
                item = ch;
                i++;
            } else {
                let j = i + 1;
                while (j < text.length && !/\s/.test(text[j]) && !EXPR_CHARS.includes(text[j]) && text[j] !== "@") {
                    j++;
                }
                item = text.slice(i, j);
                i = j;
            }
            const binary = (item === "+" || item === "-" || item === "*")
                && previous !== null && previous !== "(" && !"+-*".includes(previous);
            if (item === "(") {
                depth++;
                result += item;
            } else if (item === ")") {
                depth--;
                result += item;
            } else if (binary) {
                result += depth > 0 || spaced ? ` ${item} ` : item;
            } else if (item === "+" || item === "-") {
                result += item;   // 単項
            } else {
                result += item.startsWith("@") ? labelRef(item) : hex(item);
            }
            previous = item;
        }
        return result;
    };

    /** ブロック外の命令の行 (// より前) */
    const formatCode = (info: LineInfo, code: string): string => {
        const [first, ...args] = info.tokens;
        const lower = first.text.toLowerCase();
        const name = commandName(first.text);
        if (name === undefined) {
            return code.trim();
        }
        if (lower === "#raw") {
            const bytes = args.map(t => t.text).join("");
            if (bytes === "" || !/^[0-9a-f]+$/i.test(bytes) || bytes.length % 2 !== 0) {
                return [name, ...args.map(t => t.text)].join(" ");
            }
            return `${name} ${hexDigits(bytes).match(/../g)!.join(" ")}`;
        }
        if (info.kind === "blockStart" && lower === "#thumb") {
            const option = (text: string) => {
                const canonical = THUMB_OPTIONS.find(o => o.toLowerCase() === text.toLowerCase());
                return canonical === undefined ? text : nameOf(canonical, text);
            };
            return [name, ...args.map(t => option(t.text))].join(" ");
        }
        if (lower === "#assert") {
            // 行全体が1つの条件なので、比較と演算子の前後に空白1つ (書き誤りがあれば空白だけ直す)
            const condition = assertCondition(info);
            const ops = condition ? [...condition.text.matchAll(ASSERT_OP)] : [];
            if (condition && ops.length === 1 && ops[0][0] !== "=") {
                const opStart = ops[0].index!;
                const left = formatExpr(condition.text.slice(condition.start, opStart), true);
                const right = formatExpr(condition.text.slice(opStart + ops[0][0].length), true);
                if (left && right) {
                    return `${name} ${left} ${ops[0][0]} ${right}`;
                }
            }
            return [name, ...args.map(t => t.text)].join(" ");
        }
        if (lower.startsWith("#")) {
            // # の命令の引数は空白だけで区切るので、式には空白を入れない (#Org @name の定義はそのまま)
            const formatted = args.map((token, index) =>
                isExpression(token.text) || (lower === "#org" && index === 0 && token.text.startsWith("@")) ? token.text
                    : token.text.startsWith("@") ? labelRef(token.text) : hex(token.text));
            return [name, ...formatted].join(" ");
        }
        return [name, ...args.map(token => formatArg(token.text))].join(" ");
    };

    // #Thumb の中の行: コードの部分と、// または @ から後ろのコメント
    const splitThumb = (raw: string): { code: string; comment: string; gap: string } => {
        const slash = raw.indexOf("//");
        const before = slash === -1 ? raw : raw.slice(0, slash);
        const statements = splitStatements(before);
        const last = statements[statements.length - 1];
        const at = last.start + last.text.length;
        const commentStart = at < before.length ? at : slash === -1 ? raw.length : slash;
        const code = raw.slice(0, commentStart);
        return { code: code.trim(), comment: raw.slice(commentStart).trimEnd(), gap: trailingSpace(code) };
    };
    const trailingSpace = (text: string) => /\s*$/.exec(text)![0];
    const THUMB_LABEL = /^[\w.$]+:/;
    const isPlainThumb = (code: string) => code !== "" && !code.includes(";") && !code.includes('"');
    const isInstruction = (code: string) => isPlainThumb(code) && !THUMB_LABEL.test(code) && !code.startsWith(".");

    // #Thumb のブロックごとの、命令名の幅
    const mnemonicWidths = new Map<number, number>();   // ブロックの開始行 → 幅
    let blockStart = -1;
    infos.forEach((info, line) => {
        if (info.kind === "blockStart" && info.block === "thumb") {
            blockStart = line;
            mnemonicWidths.set(line, 0);
        } else if (info.kind === "blockContent" && info.block === "thumb") {
            const { code } = splitThumb(lines[line]);
            if (isInstruction(code)) {
                const mnemonic = code.split(/\s+/)[0];
                mnemonicWidths.set(blockStart, Math.max(mnemonicWidths.get(blockStart)!, mnemonic.length));
            }
        }
    });

    const formatted: FormattedLine[] = [];
    blockStart = -1;
    infos.forEach((info, line) => {
        const raw = lines[line];
        if (info.kind === "blockStart" && info.block === "thumb") {
            blockStart = line;
        }
        if ((info.kind === "blockContent" || info.kind === "blockComment") && info.block !== "thumb") {
            formatted.push({ code: "", comment: "", gap: "", align: false, region: "none", raw });
            return;
        }
        if (info.kind === "blockContent") {
            const { code, comment, gap } = splitThumb(raw);
            if (code === "") {
                formatted.push(comment === ""
                    ? { code: "", comment: "", gap: "", align: false, region: "none" }
                    : { code: "", comment: indent + comment, gap: "", align: false, region: "thumb" });
                return;
            }
            if (!isPlainThumb(code)) {
                formatted.push({ code: (THUMB_LABEL.test(code) ? "" : indent) + code, comment, gap, align: false, region: "thumb" });
                return;
            }
            const label = THUMB_LABEL.exec(code);
            if (label) {
                const rest = code.slice(label[0].length).trim();
                formatted.push({ code: rest === "" ? label[0] : `${label[0]} ${rest}`, comment, gap, align: true, region: "thumb" });
                return;
            }
            const [mnemonic] = code.split(/\s+/, 1);
            const operands = code.slice(mnemonic.length).trim();
            const width = code.startsWith(".") ? 0 : mnemonicWidths.get(blockStart)!;
            const head = operands === "" ? mnemonic : `${mnemonic.padEnd(width)} ${operands}`;
            formatted.push({ code: indent + head, comment, gap, align: true, region: "thumb" });
            return;
        }
        const code = stripComment(raw);
        const comment = raw.slice(code.length).trimEnd();
        if (info.tokens.length === 0) {
            // 空行・コメントだけの行
            formatted.push({ code: "", comment: comment.trim(), gap: "", align: false, region: comment === "" ? "none" : "code" });
            return;
        }
        formatted.push({ code: formatCode(info, code), comment, gap: trailingSpace(code), align: true, region: "code" });
    });

    // 行末のコメントの位置を、段落 (空行・#Text の中身・ブロックの出入りで区切る) ごとに揃える
    let groupStart = 0;
    const flush = (end: number) => {
        const group = formatted.slice(groupStart, end).filter(f => f.align && f.code !== "" && f.comment !== "");
        const column = Math.max(0, ...group.map(f => columnWidth(f.code))) + 1;
        for (const f of group) {
            f.code += " ".repeat(column - columnWidth(f.code));
        }
        groupStart = end;
    };
    if (options.alignComments) {
        formatted.forEach((f, i) => {
            if (i > 0 && (f.region === "none" || f.region !== formatted[i - 1].region)) {
                flush(i);
            }
        });
        flush(formatted.length);
    }

    return formatted.map(f => f.raw !== undefined ? f.raw
        : f.code === "" ? f.comment
            : f.comment === "" ? f.code.trimEnd()
                : !options.alignComments ? `${f.code}${f.gap}${f.comment}`
                    : `${f.code.trimEnd() === f.code ? f.code + " " : f.code}${f.comment}`);
}

/** 末尾の空行を除き、最後を改行1つにする (行の配列の最後の "" が改行) */
export function trimTrailingBlankLines(lines: string[]): string[] {
    let end = lines.length;
    while (end > 0 && lines[end - 1] === "") {
        end--;
    }
    return end === 0 ? [""] : [...lines.slice(0, end), ""];
}

// ===============================
// フィールドエフェクトの表 (field_effects.csv。拡張機能だけが読む)
// ===============================

/** フィールドエフェクトの表の決まった形の見出しの行と、なければいけない列 */
const FIELD_EFFECT_HEADER = "name,value,args,detail,hover";
const FIELD_EFFECT_COLUMNS = ["name", "value"];

/** PlayAnimation (フィールドエフェクトを出す) と SetAnimation (その引数を設定する) の命令番号 */
export const PLAY_FIELD_EFFECT_OPCODE = "9C";
export const SET_FIELD_EFFECT_ARG_OPCODE = "9D";

/** SetAnimation で設定する引数の番号と意味 */
export interface FieldEffectArg {
    index: number;
    text: string;
}

/** フィールドエフェクトの表の1行。value は番号、hover は Markdown (改行は \n) */
export interface FieldEffect {
    name: string;
    value: number;
    args: FieldEffectArg[];
    detail: string;
    hover: string;
}

/** value 列 (16進) の値。読めなければ null */
function parseFieldEffectValue(text: string): number | null {
    return /^[0-9A-Fa-f]{1,4}$/.test(text.trim()) ? parseInt(text.trim(), 16) : null;
}

/** args 列 (0=意味;1=意味。引数がなければ空) の値。読めなければ null。引数の番号は 0～7 */
function parseFieldEffectArgs(text: string): FieldEffectArg[] | null {
    if (text.trim() === "") {
        return [];
    }
    const args: FieldEffectArg[] = [];
    for (const part of text.split(";")) {
        const match = part.trim().match(/^([0-7])=(.+)$/);
        if (!match) {
            return null;
        }
        args.push({ index: Number(match[1]), text: match[2].trim() });
    }
    return args;
}

/**
 * フィールドエフェクトの表の中身を読む。value・args 列が読めない行は飛ばす (checkFieldEffectCsv が知らせる)。
 * 引用符が閉じないまま終わる行 (値の中の改行) があるか、見出しの行が決まった形でなければ null
 */
export function parseFieldEffectCsv(text: string): FieldEffect[] | null {
    const table = parseCsvWithHeader(text, true);
    if (table === null || checkQuotes(text).length > 0 || checkHeader(table, FIELD_EFFECT_COLUMNS, FIELD_EFFECT_HEADER)) {
        return null;
    }
    const effects: FieldEffect[] = [];
    for (const row of table.rows) {
        const value = parseFieldEffectValue(row.value ?? "");
        const args = parseFieldEffectArgs(row.args ?? "");
        if (value !== null && args !== null) {
            effects.push({ name: row.name.trim(), value, args, detail: row.detail ?? "", hover: row.hover ?? "" });
        }
    }
    return effects;
}

/**
 * フィールドエフェクトの表の書き誤り。
 * - error:   引用符が閉じないまま終わる行 (値の中の改行)・見出しの行が決まった形でない (表を使わない。ほかは調べない)
 * - warning: value 列が16進でない・args 列が「番号=意味」を ; で区切った形でない (その行を使わない)
 */
export function checkFieldEffectCsv(text: string): CsvProblem[] {
    const quoteProblems = checkQuotes(text);
    if (quoteProblems.length > 0) {
        return quoteProblems;
    }
    const table = parseCsvWithHeader(text, true);
    const headerProblem = checkHeader(table, FIELD_EFFECT_COLUMNS, FIELD_EFFECT_HEADER);
    if (headerProblem || table === null) {
        return headerProblem ? [headerProblem] : [];
    }
    const problems: CsvProblem[] = [];
    table.rows.forEach((row, i) => {
        const line = table.lineNumbers[i];
        if (parseFieldEffectValue(row.value ?? "") === null) {
            problems.push({ line, severity: "warning", message: `value 列が16進の番号ではありません: ${row.value ?? ""}` });
        }
        if (parseFieldEffectArgs(row.args ?? "") === null) {
            problems.push({
                line, severity: "warning",
                message: `args 列が「番号=意味」を ; で区切った形ではありません (番号は 0～7): ${row.args ?? ""}`,
            });
        }
    });
    return problems;
}

/** フィールドエフェクトの番号の書き方 (0x19。2桁にそろえる) */
export function fieldEffectNumber(effect: FieldEffect): string {
    return `0x${effect.value.toString(16).toUpperCase().padStart(2, "0")}`;
}

/** フィールドエフェクトのホバー (番号と名前、detail、hover、SetAnimation の引数) */
export function fieldEffectMarkdown(effect: FieldEffect): string {
    const parts = [`**${fieldEffectNumber(effect)} ${effect.name}**`];
    if (effect.detail) {
        parts.push(effect.detail);
    }
    if (effect.hover) {
        parts.push(hoverToMarkdown(effect.hover));
    }
    if (effect.args.length > 0) {
        parts.push(effect.args.map(a => `- \`SetAnimation ${a.index}\` ${a.text}`).join("\n"));
    }
    return parts.join("\n\n");
}

/** 命令の引数の位置: 命令の定義と、何番目の引数か (0 から)。token はその引数 (まだ書いていなければ null) */
interface CommandArgPlace {
    def: CommandDef;
    index: number;
    token: Token | null;
}

/** カーソルの下の引数 (ホバー用)。命令の行で、カーソルが引数の上にあるときだけ */
function argUnderCursor(lines: string[], line: number, character: number,
    find: (name: string) => CommandDef | undefined): CommandArgPlace | null {
    const info = parseLines(lines.slice(0, line + 1))[line];
    if (info?.kind !== "code" || info.tokens[0].text.startsWith("#")) {
        return null;
    }
    const index = info.tokens.findIndex((t, i) => i > 0 && t.start <= character && character <= t.start + t.text.length);
    const def = index > 0 ? find(info.tokens[0].text) : undefined;
    return def ? { def, index: index - 1, token: info.tokens[index] } : null;
}

/** カーソルで書いている引数 (補完用)。書きかけの引数があれば token に入る */
function argBeforeCursor(lines: string[], line: number, character: number,
    find: (name: string) => CommandDef | undefined): CommandArgPlace | null {
    const info = parseLines(lines.slice(0, line + 1))[line];
    if (info?.kind !== "code" || info.tokens[0].text.startsWith("#")) {
        return null;
    }
    const before = lines[line].slice(0, character);
    const command = info.tokens[0];
    const commandEnd = command.start + command.text.length;
    if (before.includes("//") || character <= commandEnd || !/\s/.test(before[commandEnd])) {
        return null;
    }
    const def = find(command.text);
    if (!def) {
        return null;
    }
    const written = tokenizeArgs(before, commandEnd);
    const inArg = written.length > 0 && !/\s$/.test(before);
    return inArg
        ? { def, index: written.length - 1, token: written[written.length - 1] }
        : { def, index: written.length, token: null };
}

const isOpcode = (def: CommandDef, opcode: string) => (def.opcode ?? "").trim().toUpperCase() === opcode;

/** 引数の数値 (式・ラベル・読めない数字は null) */
function argValue(token: Token): number | null {
    const value = parseArgNumber(token.text);
    return typeof value === "bigint" && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

/**
 * フィールドエフェクトのホバー (Markdown)。出すものがなければ null。
 * - PlayAnimation の番号: その番号のフィールドエフェクト (ゲームによって分かれる番号は、すべての行を --- で区切る)
 * - SetAnimation の引数の番号: その下で最初に出てくる PlayAnimation (次の #Org・ブロックの前まで) の、その引数の意味
 * 命令は commands.csv の命令番号で見分ける (別名・中身に合った名前でも出す)
 */
export function fieldEffectHoverAt(lines: string[], line: number, character: number,
    find: (name: string) => CommandDef | undefined, effects: readonly FieldEffect[]): string | null {
    const place = argUnderCursor(lines, line, character, find);
    if (!place || place.index !== 0 || !place.token) {
        return null;
    }
    const value = argValue(place.token);
    if (value === null) {
        return null;
    }
    if (isOpcode(place.def, PLAY_FIELD_EFFECT_OPCODE)) {
        const found = effects.filter(e => e.value === value);
        return found.length > 0 ? found.map(fieldEffectMarkdown).join("\n\n---\n\n") : null;
    }
    if (!isOpcode(place.def, SET_FIELD_EFFECT_ARG_OPCODE)) {
        return null;
    }
    const infos = parseLines(lines);
    for (let i = line + 1; i < infos.length; i++) {
        const info = infos[i];
        if (info.kind === "blockStart" || isOrgLine(info)) {
            return null;
        }
        if (info.kind !== "code" || info.tokens.length < 2) {
            continue;
        }
        const def = find(info.tokens[0].text);
        if (!def || !isOpcode(def, PLAY_FIELD_EFFECT_OPCODE)) {
            continue;
        }
        const effectValue = argValue(info.tokens[1]);
        const found = effects.filter(e => e.value === effectValue);
        if (found.length === 0) {
            return null;
        }
        return found.map(e => {
            const arg = e.args.find(a => a.index === value);
            const head = `**${fieldEffectNumber(e)} ${e.name}** (${i + 1} 行目)`;
            return arg ? `${head}\\\n${value}: ${arg.text}` : `${head}\\\n${value}: 使わない`;
        }).join("\n\n---\n\n");
    }
    return null;
}

/** フィールドエフェクトの番号を補完する場所。range は置き換える範囲 (書きかけの引数)、rest はカーソルより後ろの文字 */
export interface FieldEffectCompletionPlace {
    start: number;
    end: number;
    rest: string;
}

/** カーソルが PlayAnimation の番号 (最初の引数) を書く所なら、その範囲。命令は命令番号で見分ける */
export function fieldEffectCompletionAt(lines: string[], line: number, character: number,
    find: (name: string) => CommandDef | undefined): FieldEffectCompletionPlace | null {
    const place = argBeforeCursor(lines, line, character, find);
    if (!place || place.index !== 0 || !isOpcode(place.def, PLAY_FIELD_EFFECT_OPCODE)) {
        return null;
    }
    const after = lines[line].slice(character);
    const tail = after.match(/^\S*/)![0];
    return {
        start: place.token ? place.token.start : character,
        end: character + tail.length,
        rest: after.slice(tail.length),
    };
}

/**
 * 補完で入れる文字: 番号と、後ろに名前のコメント (0x19 // PokecenterHeal)。
 * カーソルの後ろに何か書いてあれば (ほかの引数・コメント)、番号だけ
 */
export function fieldEffectInsertText(effect: FieldEffect, rest: string): string {
    const number = fieldEffectNumber(effect);
    return rest.trim() === "" ? `${number} // ${effect.name}` : number;
}

/** 一覧のタブに出す Markdown の表 (番号・名前・説明・SetAnimation の引数) */
export function fieldEffectTable(effects: readonly FieldEffect[]): string {
    const cell = (text: string) => text.replace(/\|/g, "\\|");
    const rows = effects.map(e => {
        const description = [e.detail, ...(e.hover ? [hoverToMarkdown(e.hover).replace(/\\\n|\n+/g, "<br>")] : [])]
            .filter(t => t !== "").join("<br>");
        const args = e.args.map(a => `${a.index}: ${a.text}`).join("<br>");
        return `| ${fieldEffectNumber(e)} | ${cell(e.name)} | ${cell(description)} | ${cell(args)} |`;
    });
    return ["# フィールドエフェクト", "", "| 番号 | 名前 | 説明 | SetAnimation の引数 |", "| --- | --- | --- | --- |",
        ...rows, ""].join("\n");
}

// ===============================
// 命令の引数の値の表 (arg_values.csv。拡張機能だけが読む)
// ===============================

/** 引数の値の表の決まった形の見出しの行と、なければいけない列 */
const ARG_VALUE_HEADER = "command,arg,value,detail,usage,hover";
const ARG_VALUE_COLUMNS = ["command", "arg", "value"];

/** 引数の値の表の1行。arg は何番目の引数か (1 から)、usage はその値のときの書き方 (空なら作らない) */
export interface ArgValue {
    command: string;
    arg: number;
    value: number;
    detail: string;
    usage: string;
    hover: string;
}

/** arg 列 (1 から) の値。読めなければ null */
function parseArgIndex(text: string): number | null {
    return /^[1-9][0-9]?$/.test(text.trim()) ? Number(text.trim()) : null;
}

/**
 * 引数の値の表の中身を読む。arg・value 列が読めない行は飛ばす (checkArgValueCsv が知らせる)。
 * 引用符が閉じないまま終わる行 (値の中の改行) があるか、見出しの行が決まった形でなければ null
 */
export function parseArgValueCsv(text: string): ArgValue[] | null {
    const table = parseCsvWithHeader(text, true, "command");
    if (table === null || checkQuotes(text).length > 0 || checkHeader(table, ARG_VALUE_COLUMNS, ARG_VALUE_HEADER)) {
        return null;
    }
    const values: ArgValue[] = [];
    for (const row of table.rows) {
        const arg = parseArgIndex(row.arg ?? "");
        const value = parseFieldEffectValue(row.value ?? "");
        if (arg !== null && value !== null) {
            values.push({
                command: row.command.trim(), arg, value,
                detail: row.detail ?? "", usage: (row.usage ?? "").trim(), hover: row.hover ?? "",
            });
        }
    }
    return values;
}

/**
 * 引数の値の表の書き誤り。
 * - error:   引用符が閉じないまま終わる行 (値の中の改行)・見出しの行が決まった形でない (表を使わない。ほかは調べない)
 * - warning: arg 列が 1 からの番号でない・value 列が16進でない (その行を使わない)、command の命令が commands.csv にない
 *            (commandNames を渡したときだけ。命令名は小文字)
 */
export function checkArgValueCsv(text: string, commandNames?: ReadonlySet<string>): CsvProblem[] {
    const quoteProblems = checkQuotes(text);
    if (quoteProblems.length > 0) {
        return quoteProblems;
    }
    const table = parseCsvWithHeader(text, true, "command");
    const headerProblem = checkHeader(table, ARG_VALUE_COLUMNS, ARG_VALUE_HEADER);
    if (headerProblem || table === null) {
        return headerProblem ? [headerProblem] : [];
    }
    const problems: CsvProblem[] = [];
    table.rows.forEach((row, i) => {
        const line = table.lineNumbers[i];
        if (parseArgIndex(row.arg ?? "") === null) {
            problems.push({ line, severity: "warning", message: `arg 列が 1 からの引数の番号ではありません: ${row.arg ?? ""}` });
        }
        if (parseFieldEffectValue(row.value ?? "") === null) {
            problems.push({ line, severity: "warning", message: `value 列が16進の値ではありません: ${row.value ?? ""}` });
        }
        if (commandNames && commandNames.size > 0 && !commandNames.has(row.command.trim().toLowerCase())) {
            problems.push({ line, severity: "warning", message: `command 列の命令が commands.csv にありません: ${row.command}` });
        }
    });
    return problems;
}

/** 値の書き方 (0x05。2桁にそろえる) */
export function argValueNumber(value: number): string {
    return `0x${value.toString(16).toUpperCase().padStart(2, "0")}`;
}

/** 同じ命令か (命令番号で比べる。別名・中身に合った名前でも同じ命令になる) */
function sameCommand(a: CommandDef | undefined, b: CommandDef): boolean {
    const opcode = (b.opcode ?? "").trim().toUpperCase();
    return !!a && opcode !== "" && (a.opcode ?? "").trim().toUpperCase() === opcode;
}

/** def の index 番目 (0 から) の引数の値の表の行 */
function argValuesFor(def: CommandDef, index: number, values: readonly ArgValue[],
    find: (name: string) => CommandDef | undefined): ArgValue[] {
    return values.filter(v => v.arg - 1 === index && sameCommand(find(v.command), def));
}

/** usage の1つ目の語 (命令名) を太字にする */
function boldUsage(usage: string): string {
    return usage.replace(/^(\S+)/, "**$1**");
}

/** 引数の値のホバー (書き方、detail、hover) */
export function argValueMarkdown(value: ArgValue): string {
    const parts = [value.usage ? boldUsage(value.usage) : `**${value.command}** ${argValueNumber(value.value)}`];
    if (value.detail) {
        parts.push(value.detail);
    }
    if (value.hover) {
        parts.push(hoverToMarkdown(value.hover));
    }
    return parts.join("\n\n");
}

/**
 * 引数の値のホバー (Markdown)。カーソルの下の引数の値が表にあれば、その行 (ゲームによって分かれる値は、
 * すべての行を --- で区切る)。出すものがなければ null
 */
export function argValueHoverAt(lines: string[], line: number, character: number,
    find: (name: string) => CommandDef | undefined, values: readonly ArgValue[]): string | null {
    const place = argUnderCursor(lines, line, character, find);
    if (!place || !place.token) {
        return null;
    }
    const value = argValue(place.token);
    if (value === null) {
        return null;
    }
    const found = argValuesFor(place.def, place.index, values, find).filter(v => v.value === value);
    return found.length > 0 ? found.map(argValueMarkdown).join("\n\n---\n\n") : null;
}

/** 引数の値を補完する場所と、出す行 (start・end は置き換える範囲、rest はカーソルより後ろの文字) */
export interface ArgValueCompletionPlace extends FieldEffectCompletionPlace {
    values: ArgValue[];
}

/** カーソルが、表に値のある引数を書く所なら、その範囲と行 */
export function argValueCompletionAt(lines: string[], line: number, character: number,
    find: (name: string) => CommandDef | undefined, values: readonly ArgValue[]): ArgValueCompletionPlace | null {
    const place = argBeforeCursor(lines, line, character, find);
    if (!place) {
        return null;
    }
    const found = argValuesFor(place.def, place.index, values, find);
    if (found.length === 0) {
        return null;
    }
    const after = lines[line].slice(character);
    const tail = after.match(/^\S*/)![0];
    return {
        start: place.token ? place.token.start : character,
        end: character + tail.length,
        rest: after.slice(tail.length),
        values: found,
    };
}

/** 補完で入れる文字: 値と、後ろに detail のコメント (ゲームの印は除く)。カーソルの後ろに何か書いてあれば値だけ */
export function argValueInsertText(value: ArgValue, rest: string): string {
    const number = argValueNumber(value.value);
    const comment = value.detail.replace(/^(\[[^\]]*\])+/, "").trim();
    return rest.trim() === "" && comment !== "" ? `${number} // ${comment}` : number;
}

/**
 * 書いた引数の値に書き方 (usage) があれば、その書き方のシグネチャヘルプ。
 * 書き方の命令名の後ろは、[..]・(..)・空白で区切った語を、1つずつ引数とする (Trainer 05 [TT TT] … の 05 も引数)
 */
function argValueSignature(def: CommandDef, written: Token[], index: number, types: { type: string; optional: boolean }[],
    typeText: (t: { type: string; optional: boolean }) => string, values: readonly ArgValue[],
    find: (name: string) => CommandDef | undefined): SignatureInfo | null {
    for (let a = 0; a < Math.min(index, written.length); a++) {
        const value = argValue(written[a]);
        const found = argValuesFor(def, a, values, find).find(v => v.value === value && v.usage !== "");
        if (!found) {
            continue;
        }
        const first = found.usage.match(/^\S+/)![0];
        const parameters = [...found.usage.slice(first.length).matchAll(/\[[^\]]*\]|\([^)]*\)|\S+/g)].map((m, i) => ({
            start: first.length + m.index!, end: first.length + m.index! + m[0].length,
            documentation: i < types.length ? typeText(types[i]) : "",
        }));
        const documentation = [found.detail, found.hover ? hoverToMarkdown(found.hover) : ""].filter(t => t !== "").join("\n\n");
        return { label: found.usage, documentation, parameters, activeParameter: index < parameters.length ? index : -1 };
    }
    return null;
}
