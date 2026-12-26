import { defineConfig } from '@playwright/test';

// Windows 版（bin/machine3d.exe）を起動し、画面・保存用の Go 側・Windows のファイル選択画面を通して検証する。
// EXTRA_TAGS=e2e を付けてビルドした実行ファイルが必要（docs/development.md を参照）。
export default defineConfig({
  testDir: './e2e-desktop',
  outputDir: './test-results/desktop',
  timeout: 240_000,
  expect: { timeout: 20_000 },
  // ウィンドウとファイル選択画面を操作するため、同時に 1 つだけ動かす
  workers: 1,
  reporter: [['list'], ['./e2e-desktop/steps.ts']],
});
