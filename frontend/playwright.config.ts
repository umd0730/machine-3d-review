import { defineConfig } from '@playwright/test';

// E2E はブラウザ用バックエンド（?backend=browser）で業務フローを検証する。
// WebGL はソフトウェアレンダリング（SwiftShader）で描画する。
const PORT = Number(process.env.E2E_PORT ?? 9300);
// CI では本番ビルドを配信し、テストごとのモジュール読み込みと開発用の処理を省く。
const vite = process.env.E2E_PREVIEW === '1' ? 'vite preview' : 'vite --bypass-lock';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['./e2e/distribute.ts']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}/?backend=browser`,
    viewport: { width: 1600, height: 960 },
    locale: 'ja-JP',
    // はじめて起動したときの案内は e2e/manual.spec.ts だけで確かめ、ほかのテストでは出さない
    storageState: { cookies: [], origins: [{ origin: `http://127.0.0.1:${PORT}`, localStorage: [{ name: 'mr.settings', value: JSON.stringify({ manualIntro: true }) }] }] },
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npx ${vite} --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
