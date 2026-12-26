// Windows 版のアプリを起動し、WebView2 の画面・Windows の画面・MCP の 3 つの口から操作する。
import { test as base, chromium, expect, type Browser, type Page } from '@playwright/test';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const EXE = process.env.MACHINE_REVIEW_EXE ?? fileURLToPath(new URL('../../bin/machine3d.exe', import.meta.url));
const WINCTL = process.env.WINCTL_EXE ?? fileURLToPath(new URL('../../bin/winctl.exe', import.meta.url));
const TOKEN = 'e2e'.padEnd(64, '0');

/** 画面全体を画像に残す。遅いが、失敗したときしか使わないため PowerShell で済ませる。 */
const captureScreen = (path: string) =>
  run('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$area = [System.Windows.Forms.SystemInformation]::VirtualScreen
$image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
[System.Drawing.Graphics]::FromImage($image).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
$image.Save('${path.replaceAll("'", "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`,
  ]);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

export class DesktopApp {
  private constructor(
    readonly page: Page,
    private readonly browser: Browser,
    private readonly process: ChildProcess,
    private readonly mcpPort: number,
    /** アプリがこれまでに出したログ */
    private readonly log: () => string,
  ) {}

  /** 失敗したときに、画面の内容とアプリのログを CI のログへ出す。 */
  async report() {
    const screen = await this.page.locator('body').ariaSnapshot({ timeout: 5_000 }).catch((e: unknown) => String(e));
    console.log(`アプリの画面：\n${screen}\nアプリのログ：\n${this.log()}`);
  }

  /** localAppData を利用者のデータの置き場として起動する。普段使っているデータには触れない。 */
  static async launch(localAppData: string): Promise<DesktopApp> {
    for (const exe of [EXE, WINCTL]) if (!existsSync(exe)) throw new Error(`${exe} がありません。docs/development.md の「Windows 版の E2E」の手順でビルドしてください`);
    const [debugPort, mcpPort] = [await freePort(), await freePort()];
    const dataDir = join(localAppData, 'MachineReview');
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, 'mcp.json'), JSON.stringify({ enabled: true, port: mcpPort, token: TOKEN }));
    // テストのたびに GitHub へ新しいバージョンを問い合わせない。はじめて起動したときの案内も出さない
    const settings = join(dataDir, 'settings.json');
    if (!existsSync(settings)) writeFileSync(settings, JSON.stringify({ updateCheck: false, manualIntro: true }));

    const child = spawn(EXE, { env: { ...process.env, LOCALAPPDATA: localAppData, MACHINE_REVIEW_E2E_PORT: String(debugPort) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d: Buffer) => (output += d.toString()));
    try {
      const url = `http://127.0.0.1:${debugPort}`;
      await expect
        .poll(() => (child.exitCode === null ? fetch(`${url}/json/version`).then((r) => r.ok, () => false) : `終了コード ${child.exitCode} で終了`), {
          message: 'WebView2 に接続できること（EXTRA_TAGS=e2e のビルドが必要）',
          timeout: 60_000,
        })
        .toBe(true);
      const browser = await chromium.connectOverCDP(url);
      const find = () => browser.contexts()[0]?.pages().find((p) => p.url().includes('wails.localhost'));
      await expect.poll(() => !!find(), { message: 'アプリの画面が開くこと', timeout: 30_000 }).toBe(true);
      const app = new DesktopApp(find()!, browser, child, mcpPort, () => output);
      await expect(app.page.getByTestId('save-status')).toBeVisible({ timeout: 60_000 });
      // 画面が出た直後は、まだキー操作を受け付けない。続けて始まる MCP の応答があれば、キー操作も使える（App.tsx）
      await expect(() => app.call('get_project')).toPass({ timeout: 60_000 });
      return app;
    } catch (e) {
      await killTree(child);
      throw e;
    }
  }

  /** Windows のファイル選択画面に path を入力して決定する。 */
  async chooseFile(path: string) {
    await test.step('ファイル選択画面の操作', async () => {
      const { stdout } = await run(WINCTL, ['dialog', String(this.process.pid), path]);
      console.log(stdout.trimEnd());
    });
  }

  /** ウィンドウの × ボタンと同じ操作で閉じる。未保存なら、アプリは確認を出して開いたままになる。 */
  async requestClose() {
    await test.step('×ボタンの操作', () => run(WINCTL, ['close', String(this.process.pid)]));
  }

  get running() {
    return this.process.exitCode === null && this.process.signalCode === null;
  }

  async expectExited() {
    await expect.poll(() => this.running, { message: 'アプリが終了すること', timeout: 30_000 }).toBe(false);
    expect(this.process.exitCode).toBe(0);
  }

  /** 外部 AI と同じく、アプリが待ち受ける MCP サーバーのツールを呼ぶ。 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 結果の形はツールごとに違う
  async call(tool: string, args: object = {}): Promise<any> {
    const res = await fetch(`http://127.0.0.1:${this.mcpPort}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    });
    const text = await res.text();
    expect(res.status, text).toBe(200);
    // 応答は JSON か、1 件だけのイベントストリームで返る
    const json = /^data: (.*)$/m.exec(text)?.[1] ?? text;
    const { result, error } = JSON.parse(json) as { result?: { isError?: boolean; content: { text: string }[] }; error?: unknown };
    expect(error).toBeUndefined();
    expect(result!.isError, result!.content[0]?.text).toBeFalsy();
    return JSON.parse(result!.content[0].text);
  }

  async dispose() {
    await this.browser.close().catch(() => {});
    await killTree(this.process);
  }
}

/** WebView2 の子プロセスごと終わらせる。すでに終わっていれば何もしない。 */
async function killTree(child: ChildProcess) {
  if (child.exitCode !== null || !child.pid) return;
  await run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F']).catch(() => {});
}

interface Fixtures {
  /** テストごとの空のフォルダー。保存先にも使う */
  dir: string;
  /** アプリを起動する。同じテストの中で起動し直すと、前回のデータを引き継ぐ */
  launch: () => Promise<DesktopApp>;
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright は最初の引数に分割代入を求める
  dir: async ({}, provide) => {
    // CI の一時フォルダーは短縮名（RUNNER~1）で返るため、画面に出る正式な名前にそろえる
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'machine-review-e2e-')));
    await provide(dir);
    // WebView2 の終了は少し遅れるため、消せるまで試す。残っても結果には影響しない
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
    } catch (e) {
      console.warn(`一時フォルダーを消せませんでした：${String(e)}`);
    }
  },
  launch: async ({ dir }, provide, info) => {
    const apps: DesktopApp[] = [];
    await provide(async () => {
      const app = await test.step('アプリの起動', () => DesktopApp.launch(join(dir, 'LocalAppData')));
      apps.push(app);
      return app;
    });
    if (info.status !== info.expectedStatus) {
      for (const app of apps) if (app.running) await app.report();
      // ファイル選択画面はページの画像に写らないため、画面全体も残す
      const path = info.outputPath('screen.png');
      await captureScreen(path).then(() => info.attach('screen', { path }), (e: unknown) => console.warn(String(e)));
    }
    await test.step('アプリの終了', async () => {
      for (const app of apps) await app.dispose();
    });
  },
});
export { expect };
