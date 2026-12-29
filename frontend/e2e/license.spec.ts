import { expect, test } from '@playwright/test';

test('ライセンス画面で、本体と同梱するソフトの全文を読める', async ({ page }) => {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await page.getByTestId('more-menu').click();
  await page.getByTestId('license').click();

  const dialog = page.getByTestId('license-dialog');
  await expect(dialog).toContainText('この部品とその利用には LGPL-2.1 が適用されます');
  const sections = {
    app: 'Apache License',
    step: 'GNU LESSER GENERAL PUBLIC LICENSE',
    // 画面で使うライブラリの一覧は、ビルドしたときにだけ作られる
    ...(process.env.E2E_PREVIEW === '1' ? { screen: '@react-three/fiber' } : {}),
    host: 'github.com/wailsapp/wails/v3',
    fonts: 'SIL OPEN FONT LICENSE',
  };
  for (const [id, text] of Object.entries(sections)) {
    await dialog.getByTestId(`license-${id}-toggle`).click();
    await expect(dialog.getByTestId(`license-${id}`).locator('pre')).toContainText(text);
    await expect(dialog.getByTestId(`license-${id}`).locator('pre')).not.toContainText('読み込めませんでした');
    await dialog.getByTestId(`license-${id}-toggle`).click();
  }

  // Tab を押し続けても、フォーカスはダイアログの外へ出ない
  await dialog.getByTestId('license-fonts-toggle').click();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    await expect(dialog.locator(':focus')).toHaveCount(1);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
