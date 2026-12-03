import { defineConfig } from '@vscode/test-cli';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';

// 結合テスト用のワークスペースを一時フォルダに作る (テストが CSV と設定を書き換えるため)
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'gen3script-test-'));
fs.cpSync(fileURLToPath(new URL('./src/test/fixtures', import.meta.url)), workspace, { recursive: true });

export default defineConfig({
	files: 'out/test/**/*.test.js',
	workspaceFolder: workspace,
	launchArgs: ['--disable-extensions'],
	mocha: { ui: 'tdd', timeout: 20000 },
});
