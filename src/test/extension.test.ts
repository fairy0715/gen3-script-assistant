// 拡張機能の結合テスト (テスト用の VS Code で実際に動かす)
// 実行: npm test (.vscode-test.mjs が src/test/fixtures を一時フォルダに写してワークスペースにする)
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const EXTENSION_ID = "fairy.gen3-script-assistant";
const TOKEN_COMMAND = 0;
const TOKEN_STRING = 1;

function workspaceDir(): string {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, "ワークスペースが開かれていません");
    return folder.uri.fsPath;
}

function sleep(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/** ok になるまで get を繰り返す。時間切れなら最後の値を返す (呼び出し側の assert で失敗させる) */
async function waitFor<T>(get: () => Thenable<T> | T, ok: (value: T) => boolean, timeout = 5000): Promise<T> {
    const end = Date.now() + timeout;
    let value = await get();
    while (!ok(value) && Date.now() < end) {
        await sleep(100);
        value = await get();
    }
    return value;
}

async function setCompilerPath(value: string) {
    await vscode.workspace.getConfiguration("gen3script")
        .update("compilerPath", value, vscode.ConfigurationTarget.Workspace);
}

async function setAliases(value: string[] | undefined) {
    await vscode.workspace.getConfiguration("gen3script")
        .update("aliases", value, vscode.ConfigurationTarget.Workspace);
}

async function setFixNames(value: string | undefined) {
    await vscode.workspace.getConfiguration("gen3script")
        .update("fixNames", value, vscode.ConfigurationTarget.Workspace);
}

/** CSV から作られた補完候補の名前 */
async function completionNames(doc: vscode.TextDocument): Promise<string[]> {
    const list = await vscode.commands.executeCommand<vscode.CompletionList>(
        "vscode.executeCompletionItemProvider", doc.uri, new vscode.Position(doc.lineCount - 1, 0));
    return list.items
        .filter(item => item.kind === vscode.CompletionItemKind.Function)
        .map(item => typeof item.label === "string" ? item.label : item.label.label)
        .sort();
}

/** セマンティックトークンを「行:列+長さ:種類」で返す */
async function tokens(doc: vscode.TextDocument): Promise<string[]> {
    const result = await vscode.commands.executeCommand<vscode.SemanticTokens | undefined>(
        "vscode.provideDocumentSemanticTokens", doc.uri);
    const out: string[] = [];
    if (!result) {
        return out;
    }
    let line = 0;
    let start = 0;
    for (let i = 0; i < result.data.length; i += 5) {
        const deltaLine = result.data[i];
        line += deltaLine;
        start = deltaLine === 0 ? start + result.data[i + 1] : result.data[i + 1];
        out.push(`${line}:${start}+${result.data[i + 2]}:${result.data[i + 3]}`);
    }
    return out;
}

function diagnosticsOf(doc: vscode.TextDocument): string[] {
    return vscode.languages.getDiagnostics(doc.uri)
        .map(d => `${d.range.start.line}:${vscode.DiagnosticSeverity[d.severity]}`)
        .sort();
}

/** 内容を入れた無題の .g3s を開き、カーソルを最後に置く */
async function openUntitled(content: string): Promise<vscode.TextEditor> {
    const doc = await vscode.workspace.openTextDocument({ language: "gen3script", content });
    const editor = await vscode.window.showTextDocument(doc);
    const end = doc.lineAt(doc.lineCount - 1).range.end;
    editor.selection = new vscode.Selection(end, end);
    await sleep(100);   // 拡張がカーソル位置を受け取るまで待つ
    return editor;
}

/** 改行を LF に揃えた文書の内容 */
function textOf(editor: vscode.TextEditor): string {
    return editor.document.getText().replace(/\r\n/g, "\n");
}

/** 無題の文書を保存せずに閉じる */
async function closeEditor() {
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
}

const ALL_COMMANDS =["#EndText", "#Org", "#RamScript", "#Raw", "#Static", "#Text", "End", "Goto", "PlayAnimation", "SetAnimation", "Trainer", "Wait"];

suite('拡張機能 (テスト用の VS Code で動かす)', () => {
    let sample: vscode.TextDocument;
    let other: vscode.TextDocument;
    let csvPath: string;
    let csvOriginal: string;

    suiteSetup(async () => {
        csvPath = path.join(workspaceDir(), "compiler", "data", "commands.csv");
        csvOriginal = fs.readFileSync(csvPath, "utf8");
        sample = await vscode.workspace.openTextDocument(path.join(workspaceDir(), "sample.g3s"));
        other = await vscode.workspace.openTextDocument(path.join(workspaceDir(), "other.g3s"));
        await vscode.window.showTextDocument(sample);
        await vscode.extensions.getExtension(EXTENSION_ID)!.activate();
        // 中身に合った名前は既定で補完に出るので、候補の一覧を比べるテストのために出さない設定にしておく
        await setFixNames("off");
    });

    suiteTeardown(async () => {
        fs.writeFileSync(csvPath, csvOriginal);
        await setAliases(undefined);
        await setFixNames(undefined);
        await setCompilerPath("");
    });

    test('.g3s は gen3script として開かれる', () => {
        assert.strictEqual(sample.languageId, "gen3script");
    });

    test('起動前に開いていた文書も、編集しなくても診断する (表示していない文書も含む)', async () => {
        // other.g3s はエディターに表示していない
        assert.deepStrictEqual(await waitFor(() => diagnosticsOf(other), d => d.length > 0), ["1:Error"]);
        assert.deepStrictEqual(
            await waitFor(() => diagnosticsOf(sample), d => d.length >= 4),
            ["1:Information", "3:Error", "5:Warning", "8:Error"]);
    });

    test('パスが未設定のときは命令がない (色はブロックの開始・終了と中身だけ)', async () => {
        assert.deepStrictEqual(await completionNames(sample), []);
        assert.deepStrictEqual(await tokens(sample),
            [`4:0+5:${TOKEN_COMMAND}`, `5:0+7:${TOKEN_STRING}`, `7:0+8:${TOKEN_COMMAND}`]);
    });

    test('コンパイラのフォルダを相対パスで設定すると、ワークスペースを基準にすぐ data の CSV を読み込む (A1)', async () => {
        await setCompilerPath("compiler");
        assert.deepStrictEqual(
            await waitFor(() => completionNames(sample), names => names.length > 0), ALL_COMMANDS);
    });

    test('ホバーに CSV の説明を出す', async () => {
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
            "vscode.executeHoverProvider", sample.uri, new vscode.Position(2, 5));
        const text = hovers.flatMap(h => h.contents)
            .map(c => typeof c === "string" ? c : c.value).join("\n");
        // CSV の \n は「\ + 改行」(Markdown の行末の \ は改行) になる
        assert.match(text, /\*\*Wait\*\* \[フレーム数\]\\\n指定したフレーム数だけ待つ/);
        // CSV の内容からコマンドのリンクを実行できないようにする
        assert.ok(hovers.flatMap(h => h.contents)
            .every(c => typeof c === "string" || !(c as vscode.MarkdownString).isTrusted));
    });

    test('設定で選んだ別名の表: 補完すると命令名が入る。書いた別名はエラーにし、書き換えのクイックフィックスとホバーを出す', async () => {
        const editor = await openUntitled("#Static 0x08000000\npause 1\n");
        const uri = editor.document.uri;
        const completionAt = async () => (await vscode.commands.executeCommand<vscode.CompletionList>(
            "vscode.executeCompletionItemProvider", uri, new vscode.Position(1, 3))).items;
        const aliasItem = (items: vscode.CompletionItem[]) =>
            items.find(item => typeof item.label !== "string" && item.label.label === "pause");
        const message = () => vscode.languages.getDiagnostics(uri).map(d => d.message).join("\n");

        // 設定する前は別名を出さない
        assert.strictEqual(aliasItem(await completionAt()), undefined);
        assert.match(await waitFor(message, m => m !== ""), /^pause は commands\.csv にない命令です$/);

        await setAliases(["test"]);
        const item = aliasItem(await waitFor(completionAt, items => aliasItem(items) !== undefined));
        assert.ok(item);
        assert.deepStrictEqual(item.label, { label: "pause", description: "Wait" });
        assert.strictEqual(item.insertText, "Wait");
        assert.strictEqual(item.detail, "ウェイト");

        // 書いた別名: エラーのまま元の命令名を出し、クイックフィックスで書き換える
        assert.match(await waitFor(message, m => m.includes("別名")), /^pause は commands\.csv にない命令です \(Wait の別名\)$/);
        const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
            "vscode.executeCodeActionProvider", uri, new vscode.Range(1, 0, 1, 5));
        const fix = actions.find(a => a.title === "Wait に書き換える");
        assert.ok(fix?.edit);
        await vscode.workspace.applyEdit(fix.edit);
        assert.strictEqual(textOf(editor), "#Static 0x08000000\nWait 1\n");

        // ホバー: 別名にも元の命令の説明
        await editor.edit(edit => edit.replace(new vscode.Range(1, 0, 1, 4), "PAUSE"));
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
            "vscode.executeHoverProvider", uri, new vscode.Position(1, 2));
        assert.match(hovers.flatMap(h => h.contents).map(c => typeof c === "string" ? c : c.value).join("\n"),
            /\*\*Wait\*\* \[フレーム数\]/);

        await setAliases(undefined);
        assert.strictEqual(aliasItem(await waitFor(completionAt, items => aliasItem(items) === undefined)), undefined);
        await closeEditor();
    });

    test('別名の表を選ぶコマンドがある (設定の説明のリンクから開く)', async () => {
        assert.ok((await vscode.commands.getCommands(true)).includes("gen3script.selectAliasTables"));
    });

    test('中身に合った名前 (aliases_fix.csv): 設定によらず今の名前と同じように使え、設定で補完に出す', async () => {
        const editor = await openUntitled("#Static 0x08000000\nsleep 1\n");
        const uri = editor.document.uri;
        const completionAt = async () => (await vscode.commands.executeCommand<vscode.CompletionList>(
            "vscode.executeCompletionItemProvider", uri, new vscode.Position(1, 3))).items;
        const fixItem = (items: vscode.CompletionItem[]) =>
            items.find(item => typeof item.label !== "string" && item.label.label === "Sleep");
        const hoverText = async () => (await vscode.commands.executeCommand<vscode.Hover[]>(
            "vscode.executeHoverProvider", uri, new vscode.Position(1, 2)))
            .flatMap(h => h.contents).map(c => typeof c === "string" ? c : c.value).join("\n");

        // off: 補完には出さないが、エラーにせず、ホバーは1行目の名前を書いた名前にして出す
        assert.match(await waitFor(hoverText, t => t !== ""), /\*\*Sleep\*\* \[フレーム数\]\\\n指定したフレーム数だけ待つ/);
        await sleep(500);
        assert.deepStrictEqual(diagnosticsOf(editor.document), []);
        assert.strictEqual(fixItem(await completionAt()), undefined);

        // 引数の検査は元の命令と同じ
        await editor.edit(edit => edit.insert(new vscode.Position(1, 7), " 2"));
        assert.deepStrictEqual(await waitFor(() => diagnosticsOf(editor.document), d => d.length > 0), ["1:Error"]);

        // 整形は書いた名前のまま (大文字と小文字は表の書き方)
        await editor.edit(edit => edit.delete(new vscode.Range(1, 7, 1, 9)));
        const formatEdits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
            "vscode.executeFormatDocumentProvider", uri, { tabSize: 4, insertSpaces: true });
        const formatted = new vscode.WorkspaceEdit();
        formatted.set(uri, formatEdits);
        await vscode.workspace.applyEdit(formatted);
        assert.strictEqual(textOf(editor), "#Static 0x08000000\nSleep 1\n");

        // 既定 (設定なし) は insertCurrent: 選ぶと今の名前を入れる。insertFix: 選ぶとその名前を入れる
        await setFixNames(undefined);
        let item = fixItem(await waitFor(completionAt, items => fixItem(items) !== undefined));
        assert.deepStrictEqual(item?.label, { label: "Sleep", description: "Wait" });
        assert.strictEqual(item?.insertText, "Wait");
        assert.strictEqual(item?.detail, "ウェイト");
        await setFixNames("insertFix");
        item = fixItem(await waitFor(completionAt, items => fixItem(items)?.insertText === "Sleep"));
        assert.deepStrictEqual(item?.label, { label: "Sleep", description: "Wait" });

        await setFixNames("off");
        assert.strictEqual(fixItem(await waitFor(completionAt, items => fixItem(items) === undefined)), undefined);
        await closeEditor();
    });

    test('フィールドエフェクト: PlayAnimation の番号の補完・ホバー、SetAnimation の引数のホバー、一覧のコマンド', async () => {
        const editor = await openUntitled("#Static 0x08000000\nSetAnimation 0 1\nPlayAnimation 0x2E\nPlayAnimation ");
        const uri = editor.document.uri;
        const hoverText = async (line: number, character: number) => (await vscode.commands.executeCommand<vscode.Hover[]>(
            "vscode.executeHoverProvider", uri, new vscode.Position(line, character)))
            .flatMap(h => h.contents).map(c => typeof c === "string" ? c : c.value).join("\n");
        assert.match(await waitFor(() => hoverText(2, 15), t => t !== ""), /\*\*0x2E HeartIcon\*\*[\s\S]*\*\*0x2E XIcon\*\*/);
        assert.match(await hoverText(1, 13), /\*\*0x2E HeartIcon\*\* \(3 行目\)\\\n0: オブジェクトの番号/);

        // 番号の所では番号だけを出し、選ぶと番号と名前のコメントを入れる
        const items = (await vscode.commands.executeCommand<vscode.CompletionList>(
            "vscode.executeCompletionItemProvider", uri, new vscode.Position(3, 14), " ")).items;
        assert.deepStrictEqual(items.map(item => item.label),
            [{ label: "0x00", description: "ExclamationMarkIcon" }, { label: "0x19", description: "PokecenterHeal" },
                { label: "0x2E", description: "HeartIcon" }, { label: "0x2E", description: "XIcon" }]);
        assert.strictEqual(items[1].insertText, "0x19 // PokecenterHeal");
        assert.strictEqual(items[1].detail, "ポケモンセンターの回復");
        // ほかの所で空白を打っても出さない (VS Code が出す文書の中の単語は除く)
        const other = (await vscode.commands.executeCommand<vscode.CompletionList>(
            "vscode.executeCompletionItemProvider", uri, new vscode.Position(1, 13), " ")).items;
        assert.deepStrictEqual(other.filter(item => item.kind !== vscode.CompletionItemKind.Text), []);
        await closeEditor();

        // 一覧は読み取り専用の文書を Markdown のプレビューで開く
        assert.ok((await vscode.commands.getCommands(true)).includes("gen3script.openFieldEffectList"));
        const list = await vscode.workspace.openTextDocument(vscode.Uri.parse("gen3script-list:/field_effects.md"));
        assert.ok(list.getText().includes("| 0x19 | PokecenterHeal | ポケモンセンターの回復 |  |"), list.getText());
        await vscode.commands.executeCommand("gen3script.openFieldEffectList");
        await vscode.commands.executeCommand("workbench.action.closeAllEditors");
        await vscode.window.showTextDocument(sample);
    });

    test('引数の値の表 (arg_values.csv): Trainer の戦闘タイプの補完・ホバー・シグネチャヘルプ', async () => {
        const editor = await openUntitled("#Static 0x08000000\nTrainer 0x05 1 0 \nTrainer ");
        const uri = editor.document.uri;
        const hoverText = async (line: number, character: number) => (await vscode.commands.executeCommand<vscode.Hover[]>(
            "vscode.executeHoverProvider", uri, new vscode.Position(line, character)))
            .flatMap(h => h.contents).map(c => typeof c === "string" ? c : c.value).join("\n");
        assert.match(await waitFor(() => hoverText(1, 9), t => t !== ""),
            /\*\*Trainer\*\* 05 \[TT TT\][\s\S]*通常トレーナー再戦シングル[\s\S]*再戦/);

        // 戦闘タイプの所では値だけを出し、選ぶと値と説明のコメントを入れる
        const items = (await vscode.commands.executeCommand<vscode.CompletionList>(
            "vscode.executeCompletionItemProvider", uri, new vscode.Position(2, 8), " ")).items;
        assert.deepStrictEqual(items.map(item => item.label),
            [{ label: "0x00", description: "通常トレーナーシングル" }, { label: "0x05", description: "通常トレーナー再戦シングル" }]);
        assert.strictEqual(items[1].insertText, "0x05 // 通常トレーナー再戦シングル");

        // 戦闘タイプを書いた後は、そのタイプの書き方で今の引数を示す
        const help = await vscode.commands.executeCommand<vscode.SignatureHelp>(
            "vscode.executeSignatureHelpProvider", uri, new vscode.Position(1, 17), " ");
        assert.strictEqual(help.signatures[0].label, "Trainer 05 [TT TT] [00 00] [@1 @1 @1 @1] [@2 @2 @2 @2]");
        assert.strictEqual(help.activeParameter, 3);
        await closeEditor();
    });

    test('#Text / #Braille の中は、同じフォルダの文字表・点字表の detail のある文字を補完する', async () => {
        let editor = await openUntitled("#Text\n");
        assert.deepStrictEqual(
            await waitFor(() => completionNames(editor.document), names => names.length > 0),
            ["#EndText", "[Player]", "\\n"]);
        await closeEditor();
        // テスト用の commands.csv には #EndBraille がない
        editor = await openUntitled("#Braille\n");
        assert.deepStrictEqual(
            await waitFor(() => completionNames(editor.document), names => names.length > 0), ["[数符]", "[濁点]"]);
        await closeEditor();
    });

    test('#Text の中では、文字表の説明とバイト列をホバーに出す', async () => {
        const editor = await openUntitled("#Text\nあ[Player]\n#EndText");
        const hoverText = async (character: number) => {
            const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
                "vscode.executeHoverProvider", editor.document.uri, new vscode.Position(1, character));
            return hovers.flatMap(h => h.contents).map(c => typeof c === "string" ? c : c.value).join("\n");
        };
        const text = await hoverText(3);
        assert.match(text, /プレイヤー名を表示する/);
        assert.match(text, /FD 01/);
        assert.strictEqual(await hoverText(0), "");   // hover のない文字
        await closeEditor();
    });

    test('ラベル: ホバー・定義へ移動・参照の検索・名前の一括変更・アウトライン', async () => {
        const editor = await openUntitled("#Static 0x08000000\nGoto @msg\n#Org @MSG\n#Text\nこんにちは\n#EndText\n");
        const uri = editor.document.uri;
        const at = new vscode.Position(1, 6);

        // ホバー: 定義した行の番号と、その後の中身
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>("vscode.executeHoverProvider", uri, at);
        const hoverText = hovers.flatMap(h => h.contents).map(c => typeof c === "string" ? c : c.value).join("\n");
        assert.match(hoverText, /\*\*@msg\*\* \(3 行目\)/);
        assert.match(hoverText, /#Text\nこんにちは\n#EndText/);

        // 定義へ移動 (大文字と小文字は区別しない)
        const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
            "vscode.executeDefinitionProvider", uri, at);
        assert.deepStrictEqual(definitions.map(d => [d.range.start.line, d.range.start.character]), [[2, 5]]);

        // 参照の検索 (定義を含む)
        const references = await vscode.commands.executeCommand<vscode.Location[]>(
            "vscode.executeReferenceProvider", uri, at);
        assert.deepStrictEqual(references.map(r => r.range.start.line).sort(), [1, 2]);

        // 名前の一括変更 (@ の後ろを書き換える)
        const rename = await vscode.commands.executeCommand<vscode.WorkspaceEdit>(
            "vscode.executeDocumentRenameProvider", uri, at, "greeting");
        await vscode.workspace.applyEdit(rename);
        assert.strictEqual(textOf(editor), "#Static 0x08000000\nGoto @greeting\n#Org @greeting\n#Text\nこんにちは\n#EndText\n");

        // アウトライン
        const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
            "vscode.executeDocumentSymbolProvider", uri);
        assert.deepStrictEqual(symbols.map(s => [s.name, s.detail, s.range.start.line, s.range.end.line]),
            [["@greeting", "#Text", 2, 5]]);
        await closeEditor();
    });

    test('シグネチャヘルプ: 命令の書き方と今の引数', async () => {
        const editor = await openUntitled("#Static 0x08000000\nWait \nWait 60 \n");
        const helpAt = (line: number) => vscode.commands.executeCommand<vscode.SignatureHelp>(
            "vscode.executeSignatureHelpProvider", editor.document.uri, new vscode.Position(line, editor.document.lineAt(line).text.length), " ");
        const help = await helpAt(1);
        assert.strictEqual(help.signatures[0].label, "Wait [フレーム数]");
        assert.strictEqual((help.signatures[0].documentation as vscode.MarkdownString).value, "指定したフレーム数だけ待つ");
        assert.strictEqual(help.activeParameter, 0);
        // 引数が余るときは強調しない (範囲の外の番号)
        assert.strictEqual((await helpAt(2)).activeParameter, 1);
        await closeEditor();
    });

    test('折りたたみ: ブロックと #Org ごとの区間', async () => {
        const editor = await openUntitled("#Static 0x08000000\n#Org @main\nGoto @msg\n#Org @msg\n#Text\nこんにちは\n#EndText\n");
        const ranges = await vscode.commands.executeCommand<vscode.FoldingRange[]>(
            "vscode.executeFoldingRangeProvider", editor.document.uri);
        assert.deepStrictEqual(ranges.map(r => [r.start, r.end]), [[1, 2], [3, 6], [4, 6]]);
        await closeEditor();
    });

    test('#Text のあとで改行すると #EndText を補う', async () => {
        const editor = await openUntitled("#Text");
        await vscode.commands.executeCommand("type", { text: "\n" });
        assert.strictEqual(
            await waitFor(() => textOf(editor), t => t.includes("#EndText")), "#Text\n\n#EndText");
        await closeEditor();
    });

    test('#Text の行末に複数行を貼り付けても #EndText を補わない (B4)', async () => {
        const editor = await openUntitled("#Text");
        await editor.edit(edit => edit.insert(new vscode.Position(0, 5), "\nあ\nい"));
        await sleep(300);
        assert.strictEqual(textOf(editor), "#Text\nあ\nい");
        await closeEditor();
    });

    test('命令と #Text ブロックの中身に色を付ける (行頭が // の行は付けない)', async () => {
        const expected = [
            `0:0+7:${TOKEN_COMMAND}`,     // #Static
            `1:0+4:${TOKEN_COMMAND}`,     // #Org
            `2:4+4:${TOKEN_COMMAND}`,     // 字下げした Wait
            `3:0+4:${TOKEN_COMMAND}`,     // Goto
            `4:0+5:${TOKEN_COMMAND}`,     // #Text
            `5:0+7:${TOKEN_STRING}`,      // あい // う
            `7:0+8:${TOKEN_COMMAND}`,     // #EndText
            `8:0+4:${TOKEN_COMMAND}`,     // #Raw
            `9:0+3:${TOKEN_COMMAND}`,     // End
        ];
        assert.deepStrictEqual(await waitFor(() => tokens(sample), t => t.length === expected.length), expected);
    });

    test('診断: 使われていないラベル・未定義のラベル・ブロック内の //・16進の誤り', async () => {
        // 最後の空行に空白を足して、編集時の診断を動かす
        const edit = new vscode.WorkspaceEdit();
        edit.insert(sample.uri, new vscode.Position(sample.lineCount - 1, 0), " ");
        assert.ok(await vscode.workspace.applyEdit(edit));
        assert.deepStrictEqual(
            await waitFor(() => diagnosticsOf(sample), d => d.length >= 4),
            ["1:Information", "3:Error", "5:Warning", "8:Error"]);
    });

    test('診断: #Thumb の GBA の CPU にない命令 (.syntax unified の有無で変わる)', async () => {
        const editor = await openUntitled(
            "#RamScript\n#Thumb\n    adds r0, r1\n    rev r0, r0\n    .syntax unified\n    adds r0, r1\n    and r0, r1\n#EndThumb");
        assert.deepStrictEqual(
            await waitFor(() => diagnosticsOf(editor.document), d => d.length >= 3),
            ["2:Error", "3:Error", "6:Error"]);
        await closeEditor();
    });

    test('診断: 説明に（非推奨）とある点字を警告する。設定で切り替えられる (既定は警告する)', async () => {
        const editor = await openUntitled("#RamScript\n#Braille\n[数符][濁点]\n#EndBraille");
        const config = () => vscode.workspace.getConfiguration("gen3script");
        assert.strictEqual(config().get("warnDeprecated"), true);
        const messages = () => vscode.languages.getDiagnostics(editor.document.uri)
            .map(d => `${d.range.start.line}:${d.range.start.character}:${vscode.DiagnosticSeverity[d.severity]}:${d.message}`);
        assert.deepStrictEqual(await waitFor(messages, m => m.length > 0),
            ["2:4:Warning:\"[濁点]\" は非推奨の点字です (濁点)"]);
        await config().update("warnDeprecated", false, vscode.ConfigurationTarget.Workspace);
        assert.deepStrictEqual(await waitFor(messages, m => m.length === 0), []);
        await config().update("warnDeprecated", undefined, vscode.ConfigurationTarget.Workspace);
        assert.strictEqual((await waitFor(messages, m => m.length > 0)).length, 1);
        await closeEditor();
    });

    test('診断: commands.csv にない命令はエラー (大文字と小文字は区別しない)', async () => {
        const editor = await openUntitled("#RamScript\nwait 1\nFooBar 1\nEnd");
        assert.deepStrictEqual(await waitFor(() => diagnosticsOf(editor.document), d => d.length > 0), ["2:Error"]);
        await closeEditor();
    });

    test('診断: 命令の引数を commands.csv の args 列の型で調べる (数・大きさ・#RamScript のラベル)', async () => {
        const editor = await openUntitled("#RamScript\nWait 70000\nWait\nGoto @a\n#Org @a\nWait 60\nEnd");
        assert.deepStrictEqual(await waitFor(() => diagnosticsOf(editor.document), d => d.length >= 3),
            ["1:Error", "2:Error", "3:Error"]);
        await closeEditor();
    });

    test('文書を閉じると、その文書の診断を消す', async () => {
        const editor = await openUntitled("#RamScript\n#Thumb\n    rev r0, r0\n#EndThumb");
        const uri = editor.document.uri;
        assert.deepStrictEqual(await waitFor(() => diagnosticsOf(editor.document), d => d.length > 0), ["2:Error"]);
        await closeEditor();
        assert.strictEqual(
            await waitFor(() => vscode.languages.getDiagnostics(uri).length, n => n === 0), 0);
    });

    test('CSV を保存すると自動で読み込み直す (A1)', async () => {
        fs.appendFileSync(csvPath, "Foo,フー,\"**Foo**\",99,\r\n");
        assert.deepStrictEqual(
            await waitFor(() => completionNames(sample), names => names.includes("Foo")),
            [...ALL_COMMANDS, "Foo"].sort());
        fs.writeFileSync(csvPath, csvOriginal);
        assert.deepStrictEqual(
            await waitFor(() => completionNames(sample), names => !names.includes("Foo")), ALL_COMMANDS);
    });

    test('commands.csv に同じ名前の行があると、CSV のその行と使った行をエラーにし、補完・ホバーは先の行で続ける', async () => {
        // Marker は読み込み直しを待つ目印
        const csvUri = vscode.Uri.file(csvPath);
        assert.deepStrictEqual(vscode.languages.getDiagnostics(csvUri), []);
        const duplicateLine = csvOriginal.split(/\r?\n/).length - 1;    // 書き足した WAIT の行 (0 から)
        fs.appendFileSync(csvPath, "WAIT,28,1,重複,\"**WAIT** 重複\"\r\nMarker,F0,,,\r\n");
        const names = await waitFor(() => completionNames(sample), n => n.includes("Marker"));
        assert.deepStrictEqual(names, [...ALL_COMMANDS, "Marker"].sort());   // 補完は先の Wait だけ
        assert.deepStrictEqual(vscode.languages.getDiagnostics(csvUri).map(d => `${d.range.start.line}:${
            vscode.DiagnosticSeverity[d.severity]}`), [`${duplicateLine}:Error`]);
        const editor = await openUntitled("#RamScript\nWait 300\nEnd");
        assert.deepStrictEqual(await waitFor(() => diagnosticsOf(editor.document), d => d.length > 0), ["1:Error"]);
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
            "vscode.executeHoverProvider", editor.document.uri, new vscode.Position(1, 1));
        const hoverText = hovers.flatMap(h => h.contents.map(c => typeof c === "string" ? c : c.value)).join("\n");
        assert.ok(hoverText.includes("フレーム数") && !hoverText.includes("重複"), hoverText);
        await closeEditor();
        // 直せば CSV の診断も消える
        fs.writeFileSync(csvPath, csvOriginal);
        await waitFor(() => completionNames(sample), n => !n.includes("Marker"));
        assert.deepStrictEqual(vscode.languages.getDiagnostics(csvUri), []);
    });

    test('CSV の見出しの行が決まった形でなければ、見出しの行をエラーにする (commands.csv は命令がなくなる)', async () => {
        const csvUri = vscode.Uri.file(csvPath);
        const errorsOf = (uri: vscode.Uri) => vscode.languages.getDiagnostics(uri).map(d =>
            `${d.range.start.line}:${vscode.DiagnosticSeverity[d.severity]}:${d.message.startsWith("見出しの行が決まった形ではありません")}`);
        fs.writeFileSync(csvPath, csvOriginal.replace(/^(﻿?)name,/, "$1Name,"));
        assert.deepStrictEqual(await waitFor(() => completionNames(sample), n => n.length === 0), []);
        assert.deepStrictEqual(await waitFor(() => errorsOf(csvUri), d => d.length > 0), ["0:Error:true"]);
        fs.writeFileSync(csvPath, csvOriginal);
        assert.deepStrictEqual(await waitFor(() => completionNames(sample), n => n.length > 0), ALL_COMMANDS);
        assert.deepStrictEqual(errorsOf(csvUri), []);

        // 文字表は、前の形式として読まない
        const tablePath = path.join(path.dirname(csvPath), "character_j.csv");
        const tableUri = vscode.Uri.file(tablePath);
        const tableOriginal = fs.readFileSync(tablePath, "utf8");
        try {
            fs.writeFileSync(tablePath, tableOriginal.replace(/^(﻿?)name,/, "$1Name,"));
            assert.deepStrictEqual(await waitFor(() => errorsOf(tableUri), d => d.length > 0), ["0:Error:true"]);
        } finally {
            fs.writeFileSync(tablePath, tableOriginal);
        }
        assert.deepStrictEqual(await waitFor(() => errorsOf(tableUri), d => d.length === 0), []);
    });

    test('CSV の値の中で改行すると、その行をエラーにし、続きの行を命令として読まない', async () => {
        const csvUri = vscode.Uri.file(csvPath);
        const errorLines = () => vscode.languages.getDiagnostics(csvUri).map(d =>
            `${d.range.start.line}:${vscode.DiagnosticSeverity[d.severity]}:${d.message.startsWith('引用符 " が閉じない')}`);
        const first = csvOriginal.split(/\r?\n/).length - 1;    // 書き足した行 (0 から)
        fs.appendFileSync(csvPath, 'Foo,F0,,説明,"**Foo**\r\n# 続き"\r\nBar,F1,,,\r\n');
        assert.deepStrictEqual(await waitFor(() => completionNames(sample), n => n.length === 0), []);
        assert.deepStrictEqual(await waitFor(errorLines, d => d.length > 0), [`${first}:Error:true`]);
        fs.writeFileSync(csvPath, csvOriginal);
        assert.deepStrictEqual(await waitFor(() => completionNames(sample), n => n.length > 0), ALL_COMMANDS);
        assert.deepStrictEqual(errorLines(), []);
    });

    test('読み込めないパスでは命令がなくなる。compiler.py を指定したときはそのフォルダを使う', async () => {
        await setCompilerPath("nothing");
        assert.deepStrictEqual(await waitFor(() => completionNames(sample), names => names.length === 0), []);
        await setCompilerPath(path.join("compiler", "compiler.py"));
        assert.deepStrictEqual(
            await waitFor(() => completionNames(sample), names => names.length > 0), ALL_COMMANDS);
        await setCompilerPath("nothing");
        assert.deepStrictEqual(await waitFor(() => completionNames(sample), names => names.length === 0), []);
        await setCompilerPath("compiler");
        assert.deepStrictEqual(
            await waitFor(() => completionNames(sample), names => names.length > 0), ALL_COMMANDS);
    });

    test('2つの文書を続けて編集しても、両方の診断が更新される (A2)', async () => {
        const edit = new vscode.WorkspaceEdit();
        edit.insert(sample.uri, new vscode.Position(0, 0), "Goto @late1\n");
        edit.insert(other.uri, new vscode.Position(0, 0), "Goto @late2\n");
        assert.ok(await vscode.workspace.applyEdit(edit));

        const messages = (doc: vscode.TextDocument) =>
            vscode.languages.getDiagnostics(doc.uri).map(d => d.message).join("\n");
        assert.match(await waitFor(() => messages(sample), m => m.includes("@late1")), /@late1/);
        assert.match(await waitFor(() => messages(other), m => m.includes("@late2")), /@late2/);
    });
});
