// Copyright (c) 2026 fairy0715
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

// ===============================
// Debug logger
// ===============================
function debug(...args: any[]) {
    try { console.log("[DEBUG]", ...args); } catch { }
}

// ===============================
// グローバル状態
// ===============================
let cachedCommands: any[] = [];
let cachedRegexList: { name: string; regex: RegExp; prefix: string }[] | null = null;
let lastCursorPos: vscode.Position | null = null;
let diagnostics: vscode.DiagnosticCollection;

// ===============================
// Semantic tokens legend / token types
// ===============================
const legend = new vscode.SemanticTokensLegend([
    "g3sCommand",
    "g3sString"
]);
const tokenTypeCommand = 0;
const tokenTypeString = 1;

// semantic tokens refresh emitter
let semanticTokensChangeEmitter: vscode.EventEmitter<void> | null = null;

// JSON キャッシュファイルパス
let jsonCachePath: string | null = null;

// ===============================
// JSON キャッシュパス取得
// ===============================
function getJsonCachePath(context: vscode.ExtensionContext): string {
    if (!jsonCachePath) {
        const base = context.globalStorageUri.fsPath;
        fs.mkdirSync(base, { recursive: true });
        jsonCachePath = path.join(base, "commands.json");
        debug("jsonCachePath set to", jsonCachePath);
    }
    return jsonCachePath;
}

// ===============================
// キャッシュ系ユーティリティ
// ===============================
function clearRegexCache() {
    cachedRegexList = null;
}

function refreshSemanticTokens() {
    semanticTokensChangeEmitter?.fire();
}

// ===============================
// debounce utility
// ===============================
function debounce<T extends (...args: any[]) => void>(fn: T, delay: number) {
    let timer: NodeJS.Timeout | null = null;
    return (...args: Parameters<T>) => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => fn(...args), delay);
    };
}

// ===============================
// CSV → JSON 再生成（唯一の入口）
// ===============================
async function reloadCsv(
    context: vscode.ExtensionContext,
    showMessage = false
): Promise<void> {
    const config = vscode.workspace.getConfiguration("gen3script");

    let csvPath = config.get<string>("commandsCsvPath") ?? "";

    // ダブルクォーテーション除去
    csvPath = csvPath.replace(/^"(.*)"$/, "$1").trim();

    if (!csvPath) {
        vscode.window.showWarningMessage("commands.csv のパスが設定されていません。");
        return;
    }

    if (!fs.existsSync(csvPath)) {
        vscode.window.showErrorMessage(`commands.csv が見つかりません: ${csvPath}`);
        return;
    }

    try {
        const jsonPath = getJsonCachePath(context);

        console.time("[CSV→JSON] regenerate");
        const commands = await convertCsvToJson(csvPath, jsonPath);
        console.timeEnd("[CSV→JSON] regenerate");

        cachedCommands = commands;
        clearRegexCache();
        refreshSemanticTokens();

        const msg = "commands.csv を読み込み、JSON を再生成しました。";
        debug(msg);
        if (showMessage) {
            vscode.window.showInformationMessage(msg);
        }
    } catch (e) {
        vscode.window.showErrorMessage("CSV の読み込みに失敗しました。");
        debug("reloadCsv ERROR:", e);
    }
}

// ===============================
// activate
// ===============================
export async function activate(context: vscode.ExtensionContext) {
    debug("activate() start");
    console.log("gen3-script extension activated.");

    // semantic tokens emitter 準備（再生成より先に用意しておく）
    semanticTokensChangeEmitter = new vscode.EventEmitter<void>();

    context.subscriptions.push(
        vscode.commands.registerCommand(
            "gen3script.reloadCSV",
            async () => {
                await reloadCsv(context, true);
            }
        )
    );

    // 各種機能登録
    registerDiagnostics(context);
    registerCompletionProvider(context);
    registerHoverProvider(context);
    registerSemanticTokensProvider(context);
    registerBlockAutoClose();
    registerEditorEvents();
    registerConfigWatcher(context);

    // 事前ウォームアップ（JSON → commands → regex）
    try {
        debug("preload: starting loadCommands()");
        const commands = await loadCommands(context);
        debug("preload: loadCommands() done, count =", commands.length);

        if (commands.length > 0) {
            debug("preload: building regex list");
            console.time("[REGEX] preload build");
            await getRegexList(commands);
            console.timeEnd("[REGEX] preload build");
            debug("preload: getRegexList() done");
            refreshSemanticTokens();
        } else {
            debug("preload: no commands loaded");
        }
    } catch (e) {
        debug("preload ERROR:", e);
    }

    // --- activate 時点で既に開かれている gen3script ファイルも診断する ---
    for (const editor of vscode.window.visibleTextEditors) {
        if (editor.document.languageId === "gen3script") {
            debug("activate: validating already-open gen3script file");
            // デバウンス版で初回診断
            const debouncedValidate = debounce(async (doc: vscode.TextDocument) => {
                await validateDocument(doc);
            }, 200);
            debouncedValidate(editor.document);
        }
    }

    debug("activate() end");
}

// ===============================
// 機能登録（分割）
// ===============================
function registerDiagnostics(context: vscode.ExtensionContext) {
    diagnostics = vscode.languages.createDiagnosticCollection("gen3script");
    context.subscriptions.push(diagnostics);

    // デバウンス版 validateDocument（200ms）
    const debouncedValidate = debounce(async (doc: vscode.TextDocument) => {
        await validateDocument(doc);
    }, 200);

    vscode.workspace.onDidChangeTextDocument(event => {
        debouncedValidate(event.document);
    });

    vscode.workspace.onDidOpenTextDocument(doc => {
        debouncedValidate(doc);
    });
}

function registerCompletionProvider(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.languages.registerCompletionItemProvider(
            "gen3script",
            {
                async provideCompletionItems(document, position) {
                    debug("CompletionProvider called for", document.uri.toString());

                    console.time("[COMP] loadCommands");
                    const commands = await loadCommands(context);
                    console.timeEnd("[COMP] loadCommands");

                    const lineText = document.lineAt(position).text;
                    const prefix = lineText.slice(0, position.character);

                    // コメント内なら補完を無効化
                    const commentIndex = lineText.indexOf("//");
                    if (commentIndex !== -1 && position.character > commentIndex) {
                        return []; // 補完候補なし
                    }

                    // 直前の「記号の連続」だけを抽出する
                    const symbolMatch2 = prefix.match(/[^A-Za-z0-9\s]+$/);
                    const typedSymbol = symbolMatch2 ? symbolMatch2[0] : "";

                    // 入力された最後の1文字を取得（記号判定用）
                    const lastChar = prefix.slice(-1);

                    // 記号で始まるコマンドだけに絞り込む
                    const filtered = commands.filter((cmd: any) => {
                        return cmd.name.startsWith(typedSymbol);
                    });


                    return filtered.map((cmd: any) => {
                        const item = new vscode.CompletionItem(cmd.name, vscode.CompletionItemKind.Function);

                        // 表示は CSV の name をそのまま
                        item.label = cmd.name;

                        // 先頭記号を除いたテキスト（例: "#text" → "text"）
                        const stripped = cmd.name.replace(/^[^A-Za-z0-9]+/, "");

                        // 記号付きでも無しでもヒットするように filterText を広めに
                        item.filterText = `${cmd.name} ${stripped}`;

                        // 記号重複防止ロジック
                        const symbolMatch = cmd.name.match(/^[^A-Za-z0-9]+/);
                        const symbol = symbolMatch ? symbolMatch[0] : "";
                        const userHasSymbol = prefix.endsWith(typedSymbol);

                        item.insertText = userHasSymbol
                            ? cmd.name.slice(typedSymbol.length)
                            : cmd.name;

                        item.detail = cmd.detail;
                        return item;
                    });
                }
            },
            "#", "'", "[", "\\" // ここの文字を入力した際にも補完を起動する
        )
    );
}

function registerHoverProvider(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.languages.registerHoverProvider("gen3script", {
            async provideHover(document, position) {
                debug("HoverProvider called for", document.uri.toString());

                console.time("[HOVER] loadCommands");
                const commands = await loadCommands(context);
                console.timeEnd("[HOVER] loadCommands");

                const line = document.lineAt(position).text;

                // コメント内ならホバーを無効化
                const commentIndex = line.indexOf("//");
                if (commentIndex !== -1 && position.character > commentIndex) {
                    return; // ホバーなし
                }

                const regex = /[^\s]+/g;
                let match;
                let word: string | null = null;

                while ((match = regex.exec(line)) !== null) {
                    const start = match.index;
                    const end = start + match[0].length;
                    if (position.character >= start && position.character <= end) {
                        word = match[0];
                        break;
                    }
                }

                if (!word) return;

                // 大文字小文字を区別せずに Hover を表示
                const lowerWord = word.toLowerCase();
                const cmd = commands.find((c: any) => c.name.toLowerCase() === lowerWord);
                if (cmd) {
                    const md = new vscode.MarkdownString(cmd.hover.replace(/\\n/g, "\n"));
                    md.isTrusted = true;
                    return new vscode.Hover(md);
                }
            }
        })
    );
}

function registerSemanticTokensProvider(context: vscode.ExtensionContext) {
    vscode.languages.registerDocumentSemanticTokensProvider(
        { language: "gen3script" },
        {
            onDidChangeSemanticTokens: semanticTokensChangeEmitter!.event,

            async provideDocumentSemanticTokens(document) {
                debug("provideDocumentSemanticTokens() called for", document.uri.toString());
                console.time("[TOKENS] full build");
                const tokens = await buildTokens(document, legend, context);
                console.timeEnd("[TOKENS] full build");
                debug("provideDocumentSemanticTokens() finished");
                return tokens;
            },

            async provideDocumentSemanticTokensEdits(document, previousResultId, previousTokens) {
                debug("provideDocumentSemanticTokensEdits() called for", document.uri.toString(), "prevId =", previousResultId);
                console.time("[TOKENS] diff build");
                const tokens = await buildTokens(document, legend, context);
                console.timeEnd("[TOKENS] diff build");
                debug("provideDocumentSemanticTokensEdits() finished");
                return tokens;
            }
        },
        legend
    );
}

function registerBlockAutoClose() {
    vscode.window.onDidChangeTextEditorSelection(event => {
        const editor = event.textEditor;
        if (editor.document.languageId !== "gen3script") return;
        lastCursorPos = editor.selection.active;
    });

    vscode.workspace.onDidChangeTextDocument(async (event) => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) return;
        if (editor.document !== event.document) return;
        if (editor.document.languageId !== "gen3script") return;

        const change = event.contentChanges[0];
        if (!change) return;

        // 改行だけを検出
        const isNewline =
            change.text.includes("\n") &&
            change.rangeLength === 0 &&
            change.range.start.line === change.range.end.line;

        if (!isNewline) return;

        const pos = lastCursorPos;
        if (!pos) return;

        const prevLineText = editor.document.lineAt(pos.line).text.trim().toLowerCase();

        if (prevLineText === "#text" || prevLineText === "text") {
            await handleBlockAutoClose(editor, pos, "#EndText");
            return;
        }

        if (prevLineText === "#braille" || prevLineText === "braille") {
            await handleBlockAutoClose(editor, pos, "#EndBraille");
            return;
        }

        // "#Thumb NoFF" のようにオプション付きでも閉じる
        if (/^#?thumb(\s|\/\/|$)/.test(prevLineText)) {
            await handleBlockAutoClose(editor, pos, "#EndThumb");
            return;
        }
    });
}

function registerEditorEvents() {
    // g3s を開いたときに確実にハイライトを出す
    vscode.workspace.onDidOpenTextDocument(doc => {
        debug("onDidOpenTextDocument:", doc.fileName, "lang =", doc.languageId);

        if (doc.languageId !== "gen3script") return;

        // gen3script ファイルを開いた時点で、キャッシュクリアを試みる
        // （JSON が再生成されている可能性があるため）
        clearRegexCache();

        let tries = 0;
        const maxTries = 60; // 5ms × 60 = 300ms

        const interval = setInterval(() => {
            tries++;

            const editor = vscode.window.visibleTextEditors.find(e => e.document === doc);
            if (editor) {
                debug("onDidOpenTextDocument: editor detected → fire()");
                refreshSemanticTokens();
                clearInterval(interval);
                return;
            }

            if (tries >= maxTries) {
                debug("onDidOpenTextDocument: editor not found, giving up");
                clearInterval(interval);
            }
        }, 5);
    });

    vscode.window.onDidChangeActiveTextEditor(editor => {
        debug("onDidChangeActiveTextEditor:", editor?.document.fileName, "lang =", editor?.document.languageId);

        if (!editor) return;

        if (editor.document.languageId === "gen3script") {
            debug("onDidChangeActiveTextEditor: scheduling fire()");
            // キャッシュをクリアして再読み込みを強制
            clearRegexCache();
            setTimeout(() => {
                debug("onDidChangeActiveTextEditor: fire()");
                refreshSemanticTokens();
            }, 50);
        }
    });

    // 起動時にすでに gen3script が開かれている場合の遅延 fire
    const active = vscode.window.activeTextEditor;
    if (active && active.document.languageId === "gen3script") {
        debug("activate: active editor is gen3script → delayed fire()");
        clearRegexCache();
        setTimeout(() => {
            debug("activate: delayed forced fire()");
            refreshSemanticTokens();
        }, 300);
    }
}

function registerConfigWatcher(context: vscode.ExtensionContext) {
    vscode.workspace.onDidChangeConfiguration(async (event) => {
        if (!event.affectsConfiguration("gen3script.commandsCsvPath")) return;
        await reloadCsv(context, true);
    });
}

// ===============================
// CSV → JSON 変換（CSV は読み取り専用）
// ===============================
async function convertCsvToJson(csvPath: string, jsonPath: string): Promise<any[]> {
    debug("convertCsvToJson: reading", csvPath);

    console.time("[CSV] read");
    const csv = await fs.promises.readFile(csvPath, "utf8");
    console.timeEnd("[CSV] read");

    console.time("[CSV] parse");

    const lines = csv.split(/\r?\n/).filter(line => {
        const trimmed = line.trim();
        return trimmed !== "" && !trimmed.startsWith("#");
    });

    if (lines.length === 0) {
        console.timeEnd("[CSV] parse");
        debug("convertCsvToJson: empty file");
        await fs.promises.writeFile(jsonPath, "[]", "utf8");
        return [];
    }

    const headers = lines[0].split(",");

    const commands = lines.slice(1).map(line => {
        const values: string[] = [];
        let current = "";
        let insideQuotes = false;

        for (let i = 0; i < line.length; i++) {
            const char = line[i];

            if (char === '"' && line[i + 1] === '"') {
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

        const obj: Record<string, string> = {};
        headers.forEach((h, i) => {
            obj[h] = values[i] ?? "";
        });

        return obj;
    });

    console.timeEnd("[CSV] parse");

    debug("convertCsvToJson: parsed", commands.length, "commands, writing JSON", jsonPath);
    await fs.promises.writeFile(jsonPath, JSON.stringify(commands, null, 2), "utf8");

    return commands;
}

// ===============================
// JSON からコマンド一覧を読み込む（高レベル）
// ===============================
async function loadCommands(context: vscode.ExtensionContext): Promise<any[]> {
    if (cachedCommands.length > 0) {
        debug("loadCommands: return cached, count =", cachedCommands.length);
        return cachedCommands;
    }

    const jsonPath = getJsonCachePath(context);

    if (!fs.existsSync(jsonPath)) {
        debug("loadCommands: JSON not found at", jsonPath, ", returning empty");
        return [];
    }

    try {
        debug("loadCommands: reading JSON", jsonPath);
        console.time("[JSON] read");
        const json = await fs.promises.readFile(jsonPath, "utf8");
        console.timeEnd("[JSON] read");

        const parsed = JSON.parse(json);

        // JSONが配列であり、かつ要素が含まれているかチェック
        if (!Array.isArray(parsed)) {
            debug("loadCommands: JSON is not an array, parsed type =", typeof parsed);
            return [];
        }

        if (parsed.length === 0) {
            debug("loadCommands: JSON array is empty");
            return [];
        }

        cachedCommands = parsed;
        debug("loadCommands: JSON parsed successfully, count =", cachedCommands.length);
        return cachedCommands;
    } catch (e) {
        debug("loadCommands: JSON read/parse error", e);
        return [];
    }
}

// ===============================
// 正規表現キャッシュ（計測付き）
// ===============================
async function getRegexList(commands: any[]) {
    debug("getRegexList() called, cached?", !!cachedRegexList);

    if (cachedRegexList) {
        debug("getRegexList: return cached");
        return cachedRegexList;
    }

    console.time("[REGEX] build");
    cachedRegexList = commands
        .slice()
        .sort((a, b) => b.name.length - a.name.length) // 長い順に並べる
        .map(cmd => {
            const escaped = cmd.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            return {
                name: cmd.name,
                regex: new RegExp(escaped, "gi"),
                prefix: cmd.name.slice(0, 1)
            };
        });
    console.timeEnd("[REGEX] build");

    debug("getRegexList: built", cachedRegexList.length);
    return cachedRegexList;
}

// ===============================
// トークン生成共通関数（計測付き）
// ===============================
async function buildTokens(
    document: vscode.TextDocument,
    legend: vscode.SemanticTokensLegend,
    context: vscode.ExtensionContext
) {
    debug("buildTokens() start for", document.uri.toString());

    console.time("[TOKENS] loadCommands");
    const commands = await loadCommands(context);
    console.timeEnd("[TOKENS] loadCommands");

    console.time("[TOKENS] getRegexList");
    const regexList = await getRegexList(commands);
    console.timeEnd("[TOKENS] getRegexList");

    console.time("[TOKENS] buildTokens loop");
    const builder = new vscode.SemanticTokensBuilder(legend);

    let inText = false;
    let inBraille = false;
    let inThumb = false;

    for (let line = 0; line < document.lineCount; line++) {
        const raw = document.lineAt(line).text;
        const text = raw.trim();

        // コメント開始位置
        const commentIndex = raw.indexOf("//");

        // --- Thumb ブロック (中身はアセンブリなので g3s の命令として色付けしない) ---
        const directive = (commentIndex === -1 ? raw : raw.slice(0, commentIndex)).trim();
        if (inThumb) {
            if (/^#endthumb$/i.test(directive)) {
                builder.push(line, raw.indexOf("#"), directive.length, tokenTypeCommand, 0);
                inThumb = false;
            }
            continue;
        }
        if (!inText && !inBraille && /^#thumb(\s|$)/i.test(directive)) {
            builder.push(line, raw.indexOf("#"), directive.length, tokenTypeCommand, 0);
            inThumb = true;
            continue;
        }


        // --- ブロック開始・終了の検出 (行末のコメントを除いて判定する。コンパイラと同じ) ---
        // ブロック内では、対応する終了命令だけがブロックを閉じる (それ以外の行は中身)
        const name = directive.toLowerCase();
        const isBoundary = inText ? name === "#endtext"
            : inBraille ? name === "#endbraille"
                : name === "#text" || name === "#braille";
        if (isBoundary) {
            builder.push(line, raw.indexOf("#"), directive.length, tokenTypeCommand, 0);
            inText = name === "#text";
            inBraille = name === "#braille";
            continue;
        }

        // --- ブロック内 ---
        // 空白を除いて行頭が // の行はコメント (トークンを付けず、文法定義のコメント色のまま)。
        // それ以外は、行の途中の // や \/ も文字として出力されるので、行全体を string で塗り直す
        if (inText || inBraille) {
            if (!/^\s*\/\//.test(raw)) {
                builder.push(line, 0, raw.length, tokenTypeString, 0);
            }
            continue;
        }

        // コメント行は無視
        if (text.trim().startsWith("//")) continue;

        for (const entry of regexList) {
            if (!text.includes(entry.prefix)) continue;

            let match;
            while ((match = entry.regex.exec(text)) !== null) {

                // 追加：直前が @ ならラベル参照なので無視
                const start = match.index;
                if (start > 0 && text[start - 1] === "@") {
                    continue;
                }

                // コメントより後ろは無視
                if (commentIndex !== -1 && start >= commentIndex) {
                    continue;
                }

                builder.push(
                    line,
                    start,
                    entry.name.length,
                    tokenTypeCommand,
                    0
                );
            }
        }
    }
    console.timeEnd("[TOKENS] buildTokens loop");

    const tokens = builder.build();
    debug("buildTokens: built token data length =", (tokens as any)?.data?.length ?? "n/a");

    return tokens;
}

// ===============================
// 診断（#Text / #Braille ブロック内の行の途中の //）
// ===============================
// コンパイラはブロック内では「行頭 (空白を除く) が // の行」だけをコメントにし、
// 行の途中の // は文字 "/" として出力する。コメントのつもりで書いた場合に気づけるよう警告する。
// \/ (エスケープした "/") を除いて、最初の // の位置を返す。見つからなければ -1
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

function findInlineSlashesInBlocks(document: vscode.TextDocument): vscode.Diagnostic[] {
    const diags: vscode.Diagnostic[] = [];
    let block: "text" | "braille" | "thumb" | null = null;

    for (let i = 0; i < document.lineCount; i++) {
        const raw = document.lineAt(i).text;
        // ブロックの開始・終了の判定は、行末のコメントを除いて行う (コンパイラと同じ)
        const directive = raw.split("//")[0].trim().toLowerCase();

        if (block === "thumb") {
            if (directive === "#endthumb") {
                block = null;
            }
            continue;
        }

        if (block === "text" || block === "braille") {
            if (directive === `#end${block}`) {
                block = null;
                continue;
            }
            // 行頭の // はコメントなので問題ない
            if (/^\s*\/\//.test(raw)) {
                continue;
            }
            const index = findUnescapedDoubleSlash(raw);
            if (index !== -1) {
                diags.push(
                    new vscode.Diagnostic(
                        new vscode.Range(i, index, i, raw.length),
                        `#${block === "text" ? "Text" : "Braille"} ブロック内では、行の途中の // はコメントになりません。` +
                        `文字 "/" として出力されます (コメントにするには行頭に // を書いてください)`,
                        vscode.DiagnosticSeverity.Warning
                    )
                );
            }
            continue;
        }

        if (directive === "#text") {
            block = "text";
        } else if (directive === "#braille") {
            block = "braille";
        } else if (/^#thumb(\s|$)/.test(directive)) {
            block = "thumb";
        }
    }

    return diags;
}

// ===============================
// 診断（16進の書き方の誤り: #Text / #Braille の \xAB と {ABCD}、#Raw）
// ===============================
// コンパイラと同じ規則: 空白は読み飛ばし、空・16進以外の文字・奇数桁はエラー。
// 問題がなければ null、あればその理由を返す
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

function findHexErrors(document: vscode.TextDocument): vscode.Diagnostic[] {
    const diags: vscode.Diagnostic[] = [];
    let block: "text" | "braille" | "thumb" | null = null;
    // ブロック内の行 (コメント行を除く)。コンパイラは行をつなげて変換するので、{ } は行をまたいでもよい
    let segments: { line: number; text: string }[] = [];

    // つなげた文字列の位置 → 行・列
    const toPosition = (pos: number): vscode.Position => {
        for (const segment of segments) {
            if (pos < segment.text.length) {
                return new vscode.Position(segment.line, pos);
            }
            pos -= segment.text.length;
        }
        const last = segments[segments.length - 1];
        return new vscode.Position(last.line, last.text.length);
    };
    // つなげた文字列の [start, end) の範囲
    const toRange = (start: number, end: number): vscode.Range => {
        const endPos = toPosition(end - 1);
        return new vscode.Range(toPosition(start), endPos.translate(0, 1));
    };

    const checkBlock = () => {
        const text = segments.map(segment => segment.text).join("");
        let i = 0;
        while (i < text.length) {
            if (text.startsWith("\\x", i)) {
                const digits = text.slice(i + 2, i + 4);
                if (digits.length < 2 || /[^0-9A-Fa-f]/.test(digits)) {
                    diags.push(new vscode.Diagnostic(
                        toRange(i, Math.min(i + 4, text.length)),
                        `\\x のあとには2桁の16進を書いてください (例: \\x0A)`,
                        vscode.DiagnosticSeverity.Error
                    ));
                    i += 2;
                    continue;
                }
                i += 4;
                continue;
            }
            if (text[i] === "{") {
                const close = text.indexOf("}", i);
                if (close === -1) {
                    diags.push(new vscode.Diagnostic(
                        toRange(i, i + 1),
                        "{ が閉じていません (} がありません)",
                        vscode.DiagnosticSeverity.Error
                    ));
                    break;
                }
                const problem = checkHexDigits(text.slice(i + 1, close));
                if (problem) {
                    diags.push(new vscode.Diagnostic(
                        toRange(i, close + 1),
                        `{ } の中の16進が正しくありません: ${problem}`,
                        vscode.DiagnosticSeverity.Error
                    ));
                }
                i = close + 1;
                continue;
            }
            i++;
        }
        segments = [];
    };

    for (let i = 0; i < document.lineCount; i++) {
        const raw = document.lineAt(i).text;
        // ブロックの開始・終了の判定は、行末のコメントを除いて行う (コンパイラと同じ)
        const code = raw.split("//")[0];
        const directive = code.trim().toLowerCase();

        if (block === "thumb") {
            if (directive === "#endthumb") {
                block = null;
            }
            continue;
        }

        if (block === "text" || block === "braille") {
            if (directive === `#end${block}`) {
                checkBlock();
                block = null;
                continue;
            }
            // 行頭の // はコメント
            if (!/^\s*\/\//.test(raw) && raw.length > 0) {
                segments.push({ line: i, text: raw });
            }
            continue;
        }

        if (directive === "#text") {
            block = "text";
        } else if (directive === "#braille") {
            block = "braille";
        } else if (/^#thumb(\s|$)/.test(directive)) {
            block = "thumb";
        } else if (/^#raw(\s|$)/.test(directive)) {
            // #Raw の引数はつなげて16進として読む (コンパイラと同じ)
            const nameStart = code.search(/\S/);
            const nameEnd = nameStart + "#raw".length;
            const args = code.slice(nameEnd);
            const problem = checkHexDigits(args);
            if (problem) {
                const argsStart = args.search(/\S/);
                const range = argsStart === -1
                    ? new vscode.Range(i, nameStart, i, nameEnd)
                    : new vscode.Range(i, nameEnd + argsStart, i, nameEnd + args.trimEnd().length);
                diags.push(new vscode.Diagnostic(
                    range,
                    `#Raw の16進が正しくありません: ${problem}` +
                    (/0x/i.test(args) ? " (#Raw では 0x を付けずに書きます)" : ""),
                    vscode.DiagnosticSeverity.Error
                ));
            }
        }
    }

    // 閉じていないブロックも、書いてある分は確認する
    if ((block === "text" || block === "braille") && segments.length > 0) {
        checkBlock();
    }

    return diags;
}

// ===============================
// 診断（未定義ラベル検出）
// ===============================
async function validateDocument(document: vscode.TextDocument) {
    if (document.languageId !== "gen3script") return;

    const diags: vscode.Diagnostic[] = [];

    const labelDefs = new Set<string>();
    const labelRefs: { name: string; line: number; start: number; end: number }[] = [];

    for (let i = 0; i < document.lineCount; i++) {
        const raw = document.lineAt(i).text;

        // 行途中のコメントを除去
        const codeOnly = raw.split("//")[0];
        const text = codeOnly.trim();

        // コメント行は完全に無視
        if (text === "") continue;

        // --- ラベル定義 (#org @xxx) ---
        const defMatch = text.match(/^\s*#org\s+@([A-Za-z0-9_]+)/i);
        if (defMatch) {
            labelDefs.add(defMatch[1].toLowerCase());
            continue;
        }

        // --- ラベル参照 (@xxx) をすべて検出 ---
        // コメントを除去した codeOnly に対してのみ実行する
        const refRegex = /@([A-Za-z0-9_]+)/g;
        let match;
        while ((match = refRegex.exec(codeOnly)) !== null) {
            const label = match[1].toLowerCase();
            const start = match.index;
            const end = start + match[0].length;

            labelRefs.push({
                name: label,
                line: i,
                start,
                end
            });
        }
    }

    // --- 未定義ラベルを警告表示する ---
    for (const ref of labelRefs) {
        if (!labelDefs.has(ref.name)) {
            diags.push(
                new vscode.Diagnostic(
                    new vscode.Range(
                        new vscode.Position(ref.line, ref.start),
                        new vscode.Position(ref.line, ref.end)
                    ),
                    `ラベル @${ref.name} は定義されていません (#Org @${ref.name} が必要です)`,
                    vscode.DiagnosticSeverity.Warning
                )
            );
        }
    }

    // --- 未使用ラベルを information として表示 ---
    for (const def of labelDefs) {
        const isUsed = labelRefs.some(ref => ref.name === def);
        if (!isUsed) {

            // ラベル定義行を探す
            for (let i = 0; i < document.lineCount; i++) {
                const raw = document.lineAt(i).text;
                const codeOnly = raw.split("//")[0];  // コメント除去

                // コメント除去後の codeOnly に対してのみマッチさせる
                const match = codeOnly.match(new RegExp(`@${def}\\b`, "i"));
                if (match) {
                    const start = match.index!;
                    const end = start + match[0].length;

                    // information の黄色い波線を @から始まるラベル部分にのみ表示
                    diags.push(
                        new vscode.Diagnostic(
                            new vscode.Range(
                                new vscode.Position(i, start),
                                new vscode.Position(i, end)
                            ),
                            `ラベル @${def} は定義されていますが、どこからも参照されていません`,
                            vscode.DiagnosticSeverity.Information
                        )
                    );
                    break;
                }
            }
        }
    }

    diags.push(...findInlineSlashesInBlocks(document));
    diags.push(...findHexErrors(document));

    diagnostics.set(document.uri, diags);
}

// ===============================
// ブロック補完系
// ===============================
function hasEndBlockBelow(document: vscode.TextDocument, startLine: number, endToken: string): boolean {
    const target = endToken.toLowerCase();
    for (let i = startLine + 1; i < document.lineCount; i++) {
        const line = document.lineAt(i).text.trim().toLowerCase();
        if (line === target) {
            return true;
        }
    }
    return false;
}

async function handleBlockAutoClose(
    editor: vscode.TextEditor,
    pos: vscode.Position,
    endToken: string
) {
    if (hasEndBlockBelow(editor.document, pos.line, endToken)) {
        return;
    }

    await editor.edit(edit => {
        edit.insert(new vscode.Position(pos.line + 1, 0), `\n${endToken}`);
    });

    const newPos = new vscode.Position(pos.line + 1, 0);
    editor.selection = new vscode.Selection(newPos, newPos);
}

// ===============================
// deactivate
// ===============================
export function deactivate() {
    debug("deactivate()");
}
