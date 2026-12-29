import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const samples = (name: string) => fileURLToPath(new URL(`../../samples/${name}`, import.meta.url));

const openMenu = async (page: Page) => {
  await page.getByTestId('proposal-menu').click();
  await expect(page.getByTestId('proposal-menu-body')).toBeVisible();
};
const branch = async (page: Page, name: string) => {
  await openMenu(page);
  await page.getByTestId('proposal-branch').click();
  await page.getByTestId('proposal-name-input').fill(name);
  await page.getByTestId('branch-submit').click();
  await expect(page.getByTestId('proposal-menu')).toHaveAttribute('title', new RegExp(`「${name}」`));
};
const slowDown = async (page: Page, speed: string) => {
  await page.getByTestId('mode-motion').click();
  await page.getByTestId('step-1').click();
  await page.getByTestId('action-speed').fill(speed);
  await page.getByTestId('action-speed').press('Enter');
  await expect(page.getByTestId('cycle-time')).not.toContainText('2.77');
};
const saveFile = async (page: Page) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save').click()]);
  return readFileSync(await download.path());
};

test.beforeEach(async ({ page }) => {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
});

test('分岐：分岐先だけが変わり、比較で変更点を確かめ、保存して全案を開き直せる', async ({ page }) => {
  await branch(page, '低速案');
  await slowDown(page, '250');
  const slow = (await page.getByTestId('cycle-time').innerText()).match(/\d+\.\d+/)![0];

  await openMenu(page);
  await page.getByTestId('proposal-1').click();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');

  await page.getByTestId('mode-compare').click();
  await expect(page.getByTestId('compare-cycle-1')).toContainText('2.77');
  await expect(page.getByTestId('compare-cycle-2')).toContainText(slow);
  await expect(page.getByTestId('compare-cycle-2')).toContainText('長い');
  // 大きさは 3D を描けたときに求まる
  await expect(page.getByTestId('compare-size-2')).toContainText('1404 × 1007 × 1225');
  await page.getByTestId('compare-list-2').click();
  await expect(page.getByTestId('compare-changes')).toContainText('速度 500 → 250 mm/s');
  // 干渉は、並べた案ごとに調べる
  for (const no of [1, 2]) await expect(page.getByTestId(`compare-hits-${no}`)).toContainText('4 組', { timeout: 60_000 });
  await page.getByTestId('compare-note-2').fill('騒音が小さい');

  const file = await saveFile(page);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await page.getByTestId('file-menu').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: /^開く…/ }).click()]);
  await chooser.setFiles({ name: 'two.m3r', mimeType: 'application/zip', buffer: file });
  await expect(page.getByTestId('project-name')).toContainText('ワーク押出し');
  await page.getByTestId('mode-compare').click();
  await expect(page.getByTestId('compare-note-2')).toHaveValue('騒音が小さい');
  await expect(page.getByTestId('compare-cycle-2')).toContainText(slow);
});

test('比較：全案を同じ時刻で再生し、並べる案と編集する案を選べる', async ({ page }) => {
  await branch(page, 'B案');
  await page.keyboard.press('Control+4');
  await page.getByTestId('play').click();
  await expect.poll(async () => parseFloat(await page.getByTestId('time-readout').innerText()), { timeout: 10_000 }).toBeGreaterThan(0.2);
  await page.getByTestId('play').click();

  await page.getByTestId('compare-pick-1').click();
  await expect(page.getByTestId('compare-col-1')).toHaveCount(0);
  await expect(page.getByTestId('compare-pick-2')).toBeDisabled(); // 最後の1つは外せない
  await page.getByTestId('compare-pick-1').click();
  await page.getByTestId('compare-edit-1').click();
  await expect(page.getByTestId('mode-model')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('proposal-menu')).toHaveAttribute('title', /^案1/);
});

test('比較中は Delete で部品を消せず、案の削除は確認のうえ「元に戻す」で戻る', async ({ page }) => {
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-pusher').click();
  await branch(page, 'B案');
  await page.getByTestId('mode-compare').click();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('confirm-cancel')).toHaveCount(0);

  await openMenu(page);
  await page.getByRole('button', { name: /案2.*削除/ }).click();
  await expect(page.getByTestId('confirm-cancel')).toBeFocused();
  await page.getByRole('button', { name: '削除する', exact: true }).click();
  await expect(page.getByTestId('compare-col-2')).toHaveCount(0);
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('compare-col-2')).toBeVisible();
});

test('別ファイルの構想を案として加え、取込CADも表示・保存できる', async ({ page }) => {
  // CAD を含む構想を別ファイルとして用意する
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  const [cad] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('empty-import').click()]);
  await cad.setFiles(samples('push-unit-cad.glb'));
  await page.getByRole('alertdialog').getByRole('button', { name: '取り込む' }).click();
  await expect(page.getByText('PUSH_UNIT_ASSY', { exact: true })).toBeVisible({ timeout: 30_000 });
  const other = await saveFile(page);

  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await openMenu(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('proposal-add-file').click()]);
  await chooser.setFiles({ name: '別構想.m3r', mimeType: 'application/zip', buffer: other });
  await expect(page.getByText('案を 1 件追加しました', { exact: true })).toBeVisible();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77'); // 編集中の案は変わらない

  await page.keyboard.press('Escape');
  await page.getByTestId('mode-compare').click();
  await expect(page.getByTestId('compare-diff-2')).toContainText('別の構想です');
  await expect(page.getByTestId('compare-size-2')).toContainText(/\d+ × \d+ × \d+/, { timeout: 30_000 });
  expect((await saveFile(page)).length).toBeGreaterThan(other.length);
});

test('壊れたファイルを案に選んでも、今のプロジェクトは変わらない', async ({ page }) => {
  await openMenu(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('proposal-add-file').click()]);
  await chooser.setFiles({ name: 'broken.m3r', mimeType: 'application/zip', buffer: Buffer.from('broken') });
  await expect(page.getByText('案を追加できませんでした', { exact: true })).toBeVisible();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.getByTestId('undo')).toBeDisabled();
});
