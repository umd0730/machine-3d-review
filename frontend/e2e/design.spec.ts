import { expect, test, type Locator, type Page } from '@playwright/test';

async function openSample(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript((value) => {
    localStorage.setItem('mr.settings', JSON.stringify({ theme: value, manualIntro: true }));
  }, theme);
  await page.goto('');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
}

/** CSS の短縮表記とブラウザが返す色の表記をそろえる。 */
const cssColor = (page: Page, variable: string) =>
  page.evaluate((name) => {
    const sample = document.createElement('span');
    document.body.append(sample);
    sample.style.backgroundColor = `var(${name})`;
    const color = getComputedStyle(sample).backgroundColor;
    sample.remove();
    return color;
  }, variable);

/** 開くときの拡大や枠の移動が終わった後、選択の枠が選択中のボタンに重なること。 */
async function expectFrameOnChecked(group: Locator) {
  const frame = group.locator('[data-slot="indicator"]');
  const checked = group.getByRole('radio', { checked: true });
  await expect
    .poll(async () => {
      const [a, b] = [(await frame.boundingBox())!, (await checked.boundingBox())!];
      return Math.max(Math.abs(a.x - b.x), Math.abs(a.width - b.width));
    })
    .toBeLessThanOrEqual(0.75);
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [{ width: 1200, height: 720 }, { width: 1600, height: 960 }]) {
    test(`共通の色と寸法で作業する（${theme === 'light' ? '明るい表示' : '暗い表示'} ${viewport.width}×${viewport.height}）`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openSample(page, theme);
      const selected = await cssColor(page, '--business-selected');
      const primary = theme === 'light' ? 'rgb(18, 98, 75)' : 'rgb(179, 245, 213)';
      const secondary = theme === 'light' ? 'rgb(242, 242, 243)' : 'rgb(22, 22, 24)';

      await page.getByTestId('mode-model').click();
      const add = page.getByTestId('add-palette');
      const importCad = page.getByTestId('import-cad');
      const part = page.getByTestId('tree-conveyor');
      await part.click();
      await expect(part).toHaveAttribute('aria-selected', 'true');
      await expect(part).toHaveCSS('background-color', selected);
      await expect(part).toHaveCSS('box-shadow', 'none');
      await expect(add).toHaveCSS('background-color', primary);
      await expect(add).toHaveCSS('border-top-color', primary);
      await expect(add).toHaveCSS('border-top-left-radius', '8px');
      await expect(add).toHaveCSS('height', '32px');
      await expect(add).toBeInViewport({ ratio: 1 });
      await expect(importCad).toHaveCSS('height', '32px');
      await expect(importCad).toHaveCSS('background-color', secondary);
      await expect(importCad).toHaveCSS('width', await add.evaluate((button) => getComputedStyle(button).width));
      await expect(importCad).toBeInViewport({ ratio: 1 });

      await page.getByTestId('mode-motion').click();
      await expect(page.getByTestId('play')).toHaveCSS('background-color', primary);
      await expect(page.getByTestId('add-step')).toHaveCSS('background-color', secondary);
      const step = page.getByTestId('step-1');
      await step.click();
      await expect(step).toHaveAttribute('aria-current', 'true');
      await expect(step).toHaveCSS('background-color', selected);
      await expect(page.getByTestId('action-speed')).toBeInViewport({ ratio: 1 });
      const timeline = await page.getByTestId('timeline').boundingBox();
      const editor = await page.getByTestId('right-panel').boundingBox();
      expect(timeline!.x + timeline!.width).toBeLessThanOrEqual(editor!.x);

      await page.getByTestId('mode-review').click();
      const comment = page.getByTestId('comment-tool');
      await expect(comment).toHaveCSS('background-color', primary);
      await expect(comment).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('check')).toHaveCSS('background-color', secondary);
      await expect(page.getByTestId('check')).toBeInViewport({ ratio: 1 });
      const review = page.getByTestId('review-item-1');
      await review.click();
      await expect(review).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('listitem').filter({ has: review })).toHaveCSS('background-color', selected);
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  const name = theme === 'light' ? '明るい表示' : '暗い表示';

  test(`切替欄の選択の枠はボタンに重なり、キーボードの枠と見分けられる（${name}）`, async ({ page }) => {
    await openSample(page, theme);
    await page.getByTestId('more-menu').click();
    await page.getByTestId('settings').click();
    const dialog = page.getByRole('dialog', { name: '設定' });
    const group = dialog.getByRole('radiogroup', { name: '画面の明るさ' });
    // ダイアログは拡大しながら開くため、開いた直後に測った位置がずれないことを確かめる
    await expectFrameOnChecked(group);

    await expect(dialog).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const focused = group.getByRole('radio', { checked: true });
    await expect(focused).toBeFocused();
    const ring = await focused.evaluate((el) => {
      const style = getComputedStyle(el);
      return { style: style.outlineStyle, color: style.outlineColor, width: parseFloat(style.outlineWidth), offset: parseFloat(style.outlineOffset) };
    });
    const border = await group.locator('[data-slot="indicator"]').evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
    expect(ring).toMatchObject({ style: 'solid', width: 2, color: await cssColor(page, '--business-focus') });
    // フォーカスの枠の外端は、選択の枠から1px以上離れた内側にある
    expect(-ring.offset - ring.width).toBeGreaterThanOrEqual(border + 1);

    await page.keyboard.press('ArrowRight');
    await expectFrameOnChecked(group);
    await page.keyboard.press('ArrowRight');
    await expectFrameOnChecked(group);

    // 標準の見た目の切替欄でも、枠線の幅だけずれない
    await dialog.getByRole('button', { name: '閉じる' }).click();
    await page.getByTestId('ai-open').click();
    const method = page.getByRole('radiogroup', { name: '結果の受け取り方' });
    await expectFrameOnChecked(method);
    await page.getByTestId('ai-method-mcp').click();
    await expectFrameOnChecked(method);
  });

  test(`部品を選ぶ欄や一覧の行は、ほかの入力欄と同じ高さと枠にする（${name}）`, async ({ page }) => {
    await openSample(page, theme);
    const border = await cssColor(page, '--business-border-control');
    const expectControl = async (control: Locator) => {
      await expect(control).toHaveCSS('height', '32px');
      await expect(control).toHaveCSS('border-top-left-radius', '6px');
      await expect(control).toHaveCSS('border-top-color', border);
    };

    await page.getByTestId('mode-motion').click();
    await expectControl(page.getByTestId('right-panel').getByRole('button', { name: /ベルトコンベア/ }));
    await page.getByTestId('step-1').click();
    await expectControl(page.getByTestId('carry-section').getByRole('listitem'));

    await page.getByTestId('ai-open').click();
    await page.getByTestId('ai-extra-add').click();
    const parts = page.getByTestId('ai-extra').getByTestId('ai-parts');
    await expectControl(parts);
    await parts.click();
    const search = page.getByRole('searchbox', { name: '部品名で探す' });
    // 検索欄は開くとフォーカスが入り、枠はフォーカスの色になる
    await expect(search).toHaveCSS('height', '32px');
    const icon = (await page.getByTestId('multi-pick').locator('svg').first().boundingBox())!;
    const box = (await search.boundingBox())!;
    expect(Math.abs(icon.y + icon.height / 2 - (box.y + box.height / 2))).toBeLessThanOrEqual(0.5);
    await page.keyboard.press('Escape');

    await page.getByTestId('more-menu').click();
    await page.getByTestId('settings').click();
    await page.getByTestId('mcp-details-toggle').click();
    await expectControl(page.getByTestId('mcp-token'));
  });
}
