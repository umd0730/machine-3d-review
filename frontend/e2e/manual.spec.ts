import { expect, test, type Page } from '@playwright/test';

async function openSample(page: Page) {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.getByTestId('save-status')).toBeVisible();
}

test('動画マニュアル：まわりとのすき間の右クリックから自動選択して隔離再生し、本体データに影響しない', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-work').click();
  await expect(page.getByTestId('contacts')).toBeVisible();
  await expect(page.getByTestId('save-status')).toContainText('まだ保存していません');
  await expect(page.getByTestId('undo')).toBeDisabled();

  await page.getByTestId('contacts').click({ button: 'right' });
  const playItem = page.getByTestId('context-play-manual');
  await expect(playItem).toBeVisible();
  await expect(playItem).toContainText('すき間をなくして付ける');
  await playItem.click();

  const dialog = page.getByTestId('manual-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('manual-title')).toHaveText('すき間をなくして付ける');
  await expect(page.getByTestId('manual-auto-badge')).toBeVisible();

  // 隔離 iframe 内の 3D ステージ初期化完了を待ち、再生が進むことを確かめる
  const iframe = page.frameLocator('[data-testid="manual-stage-iframe"]');
  await expect(iframe.locator('[data-testid="viewport"] canvas')).toBeVisible({ timeout: 25_000 });
  await expect(page.getByTestId('manual-stage')).toHaveAttribute('data-stage-ready', 'true', { timeout: 30_000 });
  await expect
    .poll(async () => await page.getByTestId('manual-time').innerText(), { timeout: 15_000 })
    .not.toContain('0:00 /');

  // ステップチップで先送り・巻き戻しができる
  await page.getByTestId('manual-step-chip-2').click();
  await expect(page.getByTestId('manual-step-chip-2')).toHaveAttribute('aria-current', 'step');
  await page.getByTestId('manual-step-chip-0').click();
  await expect(page.getByTestId('manual-step-chip-0')).toHaveAttribute('aria-current', 'step');

  // Space で一時停止、検索で絞り込み、別マニュアルへ切替、Esc で閉じる
  await page.getByTestId('manual-play').click();
  await page.getByTestId('manual-search').fill('ロボット');
  await expect(page.getByTestId('manual-item-robot-pick-place')).toBeVisible();
  await page.getByTestId('manual-item-robot-pick-place').click();
  await expect(page.getByTestId('manual-title')).toHaveText('ロボットで取って置く');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // メイン画面の保存状態・Undo履歴・サイクルタイムが変わっていない
  await expect(page.getByTestId('save-status')).toContainText('まだ保存していません');
  await expect(page.getByTestId('undo')).toBeDisabled();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
});

test('右クリック自動選択：部品ツリー・動作・レビュー・3D背景で切り替わり、右ドラッグでは開かない', async ({ page }) => {
  await openSample(page);

  // 部品ツリー既存メニューに「マニュアルを再生」が追加されている
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-pusher').click({ button: 'right' });
  await expect(page.getByTestId('context-play-manual')).toContainText('親子・グループ・ロック');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('context-play-manual')).toHaveCount(0);

  // 3D の空白部分を右ドラッグ（平行移動）してもメニューが出ない
  const vp = (await page.getByTestId('viewport').boundingBox())!;
  const sx = vp.x + 360;
  const sy = vp.y + 180;
  await page.mouse.move(sx, sy);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(sx + 60, sy + 20, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  await expect(page.getByTestId('context-play-manual')).toHaveCount(0);

  // 動かさずに右クリックしたときは「3Dの視点操作」が自動選択される
  await page.mouse.click(sx, sy, { button: 'right' });
  await expect(page.getByTestId('context-play-manual')).toContainText('3Dの視点操作');
  await page.keyboard.press('Escape');

  // 動作作成の「運ぶワーク」欄
  await page.getByTestId('mode-motion').click();
  await page.getByTestId('step-1').click();
  await page.getByTestId('carry-section').click({ button: 'right' });
  await expect(page.getByTestId('context-play-manual')).toContainText('ワークを運ぶ');
  await page.keyboard.press('Escape');

  // レビューの一覧
  await page.getByTestId('mode-review').click();
  await page.getByTestId('review-list').click({ button: 'right' });
  await expect(page.getByTestId('context-play-manual')).toContainText('干渉確認と指摘ピン');
  await page.keyboard.press('Escape');

  // モデル作成のCADボタン
  await page.getByTestId('mode-model').click();
  await page.getByTestId('import-cad').click({ button: 'right' });
  await expect(page.getByTestId('context-play-manual')).toContainText('CAD取込と仮部品の差し替え');
  await page.keyboard.press('Escape');
});

test('別導線：右上「…」メニューと Ctrl+K から動画マニュアルを開ける', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('more-menu').click();
  await page.getByTestId('open-manuals').click();
  await expect(page.getByTestId('manual-dialog')).toBeVisible();
  await expect(page.getByTestId('manual-title')).toHaveText('3Dの視点操作');
  await page.getByTestId('manual-close').click();
  await expect(page.getByTestId('manual-dialog')).toBeHidden();

  await page.keyboard.press('Control+k');
  await page.getByTestId('command-input').fill('マニュアル：案');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('manual-dialog')).toBeVisible();
  await expect(page.getByTestId('manual-title')).toHaveText('案の分岐と比較');
});
