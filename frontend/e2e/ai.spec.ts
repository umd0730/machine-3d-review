import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sample = (name: string) => fileURLToPath(new URL(`../../samples/${name}`, import.meta.url));
const result = (o: object) => JSON.stringify({ format: 'machine-review-ai-result', version: 2, mode: 'update', ...o });
const shots = process.env.AI_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test.beforeEach(async ({ page }) => {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
});

test('AI連携：直してほしい指摘を選んで指示を作り、コピーできる', async ({ page }) => {
  await page.getByTestId('mode-review').click();
  await page.getByTestId('ai-open').click();
  // 完了していない指摘を、はじめから選んでおく
  await expect(page.getByTestId('ai-pick-1')).toBeChecked();
  await expect(page.getByTestId('ai-pick-2')).toBeChecked();
  await expect(page.getByTestId('ai-pick-3')).toHaveCount(0);
  await shot(page, 'ai-pick');
  const prompt = page.getByTestId('ai-prompt');
  await expect(prompt).toHaveCount(0);
  await page.getByTestId('ai-preview').click();
  await expect(prompt).toHaveValue(/指摘 #1[\s\S]*指摘 #2/);
  await expect(prompt).not.toHaveValue(/指摘 #3/);
  // 行を選ぶと、その場所を映して、変えてよい部品・範囲・補足を決められる
  await page.getByTestId('ai-review-1').click();
  await page.getByTestId('ai-scope-1-model').click();
  await page.getByTestId('ai-review-2').click();
  await expect(page.getByTestId('ai-review-1-detail')).toHaveCount(0);
  await page.getByTestId('ai-review-2-detail').getByLabel('補足').fill('下降速度は 400 mm/s のまま');
  await page.getByTestId('ai-extra-add').click();
  await page.getByTestId('ai-note').fill('ワークの通り道は変えない');
  await expect(prompt).toHaveValue(/変更する対象：モデル）[\s\S]*最優先）：下降速度は 400/);
  await expect(prompt).toHaveValue(/ワークの通り道は変えない/);
  await shot(page, 'ai-review');
  await page.getByTestId('ai-copy').click();
  await expect(page.getByTestId('ai-copy')).toHaveAttribute('data-state', 'done');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await prompt.inputValue());
  // マウスを外すと、もう一度コピーできる表示に戻る
  await page.mouse.move(400, 400);
  await expect(page.getByTestId('ai-copy')).toHaveAttribute('data-state', 'idle');

  // 閉じても、選んだ内容と入力は残る
  await page.getByTestId('ai-pick-1').uncheck();
  await page.getByTestId('ai-close').click();
  await expect(page.getByTestId('ai-dock')).toHaveCount(0);
  await page.getByTestId('ai-open').click();
  await expect(page.getByTestId('ai-pick-1')).not.toBeChecked();
  await page.getByTestId('ai-extra-item').click();
  await expect(page.getByTestId('ai-note')).toHaveValue('ワークの通り道は変えない');
  await page.getByTestId('ai-review-2').click();
  await expect(page.getByTestId('ai-review-2-detail').getByLabel('補足')).toHaveValue('下降速度は 400 mm/s のまま');

  // 何も選ばず、指示も書かなければ渡せない
  await page.getByTestId('ai-pick-2').uncheck();
  await page.getByTestId('ai-pick-extra').uncheck();
  await expect(page.getByTestId('ai-copy')).toBeDisabled();
});

test('AI連携：動作中の干渉を選んで頼める', async ({ page }) => {
  await page.getByTestId('mode-review').click();
  await expect(page.getByTestId('hit-item')).toHaveCount(4, { timeout: 60_000 });
  await page.getByTestId('hit-item').first().click();
  await page.getByTestId('hit-ai').click();
  // 干渉は指摘と分けて並べ、選んだものだけにチェックを付ける
  await expect(page.getByTestId('ai-hits').getByTestId('ai-pick-hit')).toHaveCount(4);
  await expect(page.getByTestId('ai-pick-hit').first()).toBeChecked();
  await expect(page.getByTestId('ai-pick-hit').nth(1)).not.toBeChecked();
  await expect(page.getByTestId('ai-comments').getByTestId('ai-pick-1')).not.toBeChecked();
  await shot(page, 'ai-hit');
  // 変えてよい部品は、対象部品から近い順に並ぶ
  await page.getByTestId('ai-hit-detail').getByTestId('ai-parts').click();
  await expect(page.getByTestId('multi-pick')).toContainText('対象部品から近い順です');
  const notes = await page.getByTestId('multi-pick').getByRole('option').locator('.num').allInnerTexts();
  expect(notes.slice(0, 2)).toEqual(['対象部品', '対象部品']);
  const mm = notes.slice(2).map((t) => (t.includes('接触') ? 0 : Number(/[\d.]+/.exec(t)![0]) * (/ m$/.test(t) ? 1000 : 1)));
  expect(mm.length).toBeGreaterThan(3);
  expect(mm).toEqual([...mm].sort((a, b) => a - b));
  await shot(page, 'ai-parts');
  await page.getByTestId('multi-pick-done').click();
  await page.getByTestId('ai-preview').click();
  await expect(page.getByTestId('ai-prompt')).toHaveValue(/# 干渉 1[\s\S]*動作中に重なっています/);
});

test('AI連携：結果を確認してから反映し、1回で元に戻せる', async ({ page }) => {
  await page.getByTestId('ai-open').click();
  await page.getByTestId('ai-import-text').fill(
    `修正しました。\n\`\`\`json\n${result({
      partChanges: [{ partId: 'chute', position: [190, -300, 705], reviewNos: [1] }],
      actionChanges: [{ id: 'a1', speed: 1000, reviewNos: [2] }],
      assumptions: ['搬送速度は周囲のシリンダ速度に合わせて 1000 mm/s としました'],
    })}\n\`\`\``,
  );
  await page.getByTestId('ai-check').click();
  await expect(page.getByTestId('ai-changes')).toContainText(/190, -300, 715 →\s*190, -300, 705/);
  await shot(page, 'ai-import');
  await expect(page.getByTestId('save-status')).not.toContainText('未保存の変更');
  await page.getByTestId('ai-apply').click();
  await expect(page.getByTestId('ai-plan')).toHaveCount(0);
  await expect(page.getByTestId('cycle-time')).not.toContainText('2.77');
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.getByTestId('undo')).toBeDisabled();
});

test('AI連携：誤りがあれば反映できず、修正依頼をコピーできる', async ({ page }) => {
  await page.getByTestId('ai-open').click();
  await page.getByTestId('ai-import-text').fill(result({ partChanges: [{ partId: 'nope', position: [0, 0, 0] }, { partId: 'chute', position: [1, 2, 3] }] }));
  await page.getByTestId('ai-check').click();
  await expect(page.getByTestId('ai-errors')).toContainText('「nope」が見つかりません');
  await expect(page.getByTestId('ai-apply')).toHaveCount(0);
  await shot(page, 'ai-import-error');
  await page.getByTestId('ai-copy-fix').click();
  await expect(page.getByTestId('ai-copy-fix')).toHaveAttribute('data-state', 'done');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('nope');
});

test('AI連携：文字を書く欄に別の形のデータが入っていても、画面が消えず誤りとして示す', async ({ page }) => {
  await page.getByTestId('ai-open').click();
  await page.getByTestId('ai-import-text').fill(result({ partAdditions: [{ partId: 'new', kind: { toString: 1 } }] }));
  await page.getByTestId('ai-check').click();
  await expect(page.getByTestId('ai-errors')).toContainText('partAdditions の1件目の kind');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
});

test('AI連携：取込CADの形状をテキストで渡し、直した形状に差し替えて保存できる', async ({ page }) => {
  await page.getByTestId('file-menu').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import').click()]);
  await chooser.setFiles(sample('push-unit-cad.glb'));
  await page.getByRole('alertdialog').getByRole('button', { name: '取り込む' }).click();
  await expect(page.getByText('「push-unit-cad.glb」を取り込みました', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('mode-review').click();
  await page.getByTestId('review-item-1').click();
  await page.getByTestId('ai-from-review').click();
  await expect(page.getByTestId('ai-shape')).toHaveCount(0);
  await page.getByTestId('ai-review-1-detail').getByTestId('ai-parts').click();
  await page.getByRole('searchbox', { name: '部品名で探す' }).fill('pusher_rod');
  await page.getByRole('option', { name: /^PUSHER_ROD_PAD/ }).first().click();
  await page.getByTestId('multi-pick-done').click();
  await page.getByTestId('ai-preview').click();
  await expect(page.getByTestId('ai-prompt')).toHaveValue(/添付の ai-shape\.txt/);
  await shot(page, 'ai-review-shape');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('ai-shape-save').click()]);
  expect(download.suggestedFilename()).toMatch(/^\d{14}_ai-shape\.txt$/);
  const text = readFileSync(await download.path(), 'utf8');
  // Copilot の代わりに、Y方向を2倍にした形状を返す
  const edited = text.replace(/^v (\S+) (\S+) (\S+)$/gm, (_m, x, y, z) => `v ${x} ${Number(y) * 2} ${z}`);
  await page.getByTestId('ai-import-files').setInputFiles({ name: 'ai-shape-result.txt', mimeType: 'text/plain', buffer: Buffer.from(edited) });
  await page.getByTestId('ai-check').click();
  await expect(page.getByTestId('ai-changes')).toContainText('形状を変更');
  await page.getByTestId('ai-apply').click();
  await expect(page.getByText('AIの結果を反映しました', { exact: true })).toBeVisible();

  // 差し替えた形状も .m3r に入り、開き直せる
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save').click()]);
  await page.getByTestId('file-menu').click();
  const [open] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: /^開く…/ }).click()]);
  await open.setFiles({ name: 'ai.m3r', mimeType: 'application/zip', buffer: readFileSync(await saved.path()) });
  await expect(page.getByText('開きました', { exact: true })).toBeVisible();
  await expect(page.getByText('一部の取込モデルを表示できません')).toHaveCount(0);
});

test('AI連携：新しい装置の指示を作り、GLBと動作データから新しい装置を作れる', async ({ page }) => {
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await shot(page, 'empty');
  await page.getByTestId('empty-ai-new').click();
  await page.getByTestId('ai-preview').click();
  await expect(page.getByTestId('ai-prompt')).toHaveValue(/- どんな装置か/);
  await page.getByTestId('ai-overview').fill('コンベアで流れてくるワークを止めて、横のシュートへ押し出す装置');
  await page.getByText('設置寸法・目標サイクル').click();
  await page.getByLabel('設置範囲の幅 mm').fill('1400');
  await page.getByRole('button', { name: /^主な部品/ }).click();
  await page.getByLabel('部品1の名前').fill('排出シュート');
  await expect(page.getByTestId('ai-prompt')).toHaveValue(/幅：1400 mm[\s\S]*排出シュートの寸法/);
  await shot(page, 'ai-new');
  await page.getByTestId('ai-import-files').setInputFiles(sample('push-unit-cad.glb'));
  await page.getByTestId('ai-import-text').fill(
    result({
      mode: 'new',
      project: { name: 'AI装置', targetCycleTime: 2 },
      actionChanges: [{ id: 'a1', name: '前進', type: 'linear', partId: 'PUSHER_ROD_PAD', axis: '-y', distance: 200, speed: 200, accelTime: 0, start: { type: 'cycleStart', refs: [], delay: 0 } }],
    }),
  );
  await page.getByTestId('ai-check').click();
  await expect(page.getByTestId('ai-target-new')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('ai-apply').click();
  await expect(page.getByTestId('project-name')).toContainText('AI装置');
  await expect(page.getByTestId('cycle-time')).toContainText('1.00');
  await shot(page, 'ai-new-result');
  await page.getByTestId('mode-model').click();
  await page.getByPlaceholder('部品名で絞り込む').fill('PUSHER_ROD');
  await expect(page.getByText('PUSHER_ROD_PAD', { exact: true }).first()).toBeVisible();
});

test('AI連携：新しい装置の開始画面から、回答の取り込みと直接操作（MCP）のどちらでも始められる', async ({ page }) => {
  // 最小のウィンドウでも、すべての始め方が見える
  await page.setViewportSize({ width: 1200, height: 720 });
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await expect(page.getByTestId('empty-ai-mcp')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('empty-sample')).toBeInViewport({ ratio: 1 });
  await shot(page, 'empty-small');
  await page.getByTestId('empty-ai-mcp').click();
  await expect(page.getByTestId('ai-method-mcp')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('ai-mcp-status')).toContainText('停止中');
  await expect(page.getByTestId('ai-copy')).toBeEnabled();
  await shot(page, 'empty-mcp');
  await page.getByTestId('ai-close').click();
  await page.getByTestId('empty-ai-new').click();
  await expect(page.getByTestId('ai-method-paste')).toHaveAttribute('aria-checked', 'true');
});

test('AI連携：指摘の詳細から1件だけ依頼し、入力中に背後の操作が起きない', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTestId('mode-review').click();
  await page.getByTestId('review-item-2').click();
  await page.getByTestId('ai-from-review').click();
  await expect(page.getByTestId('ai-pick-2')).toBeChecked();
  await expect(page.getByTestId('ai-pick-1')).not.toBeChecked();
  await page.getByTestId('ai-extra-add').click();
  await expect(page.getByTestId('ai-note')).toBeFocused();
  await page.getByTestId('ai-note').press('Delete');
  await page.getByTestId('ai-note').pressSequentially('c f [ ');
  await expect(page.getByTestId('ai-dock')).toBeVisible();
  await expect(page.getByTestId('ai-note')).toHaveValue('c f [ ');
  await page.getByTestId('ai-close').click();
  await expect(page.getByTestId('review-detail')).toBeVisible();
});

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
/** 指示に書いたツールが、すべて実在するか */
const expectKnownTools = async (page: Page, prompt: string) => {
  const names = await page.evaluate(() => (window as unknown as { __machineReviewMcp: { catalog: { tools: { name: string }[] } } }).__machineReviewMcp.catalog.tools.map((t) => t.name));
  const used = prompt.match(/\b[a-z]+_[a-z_]+/g) ?? [];
  expect(used.length).toBeGreaterThan(4);
  expect(used.filter((n) => !names.includes(n))).toEqual([]);
};

test('AI連携：直接操作（MCP）を選ぶと、受付の状態を確かめて専用の指示を渡せる', async ({ page }) => {
  await page.getByTestId('ai-open').click();
  // 受付が止まっている間は、回答を取り込む流れから始める
  await expect(page.getByTestId('ai-method-paste')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('ai-mcp-status')).toHaveCount(0);
  await page.getByTestId('ai-extra-add').click();
  await page.getByTestId('ai-note').fill('ワークの通り道は変えない');
  await page.getByTestId('ai-import-files').setInputFiles({ name: 'answer.json', mimeType: 'application/json', buffer: Buffer.from(result({})) });
  await page.getByTestId('ai-preview').click();
  await page.getByTestId('ai-prompt').fill('手で直した指示');

  await page.getByTestId('ai-method-mcp').click();
  await expect(page.getByTestId('ai-mcp-status')).toContainText('停止中');
  await expect(page.getByTestId('ai-import-text')).toBeHidden();
  await expect(page.getByTestId('ai-save-prompt')).toHaveCount(0);
  await shot(page, 'ai-mcp-stopped');
  await page.getByTestId('ai-settings').click();
  await page.getByTestId('mcp-toggle').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ai-mcp-status')).toContainText('受付中');

  const prompt = page.getByTestId('ai-prompt');
  await expect(prompt).toHaveValue(/get_project[\s\S]*apply_changes[\s\S]*check_interference/);
  await expect(prompt).toHaveValue(/# 指摘 #1[\s\S]*レビューの id：[\s\S]*ワークの通り道は変えない/);
  await expect(prompt).not.toHaveValue(/machine-review-ai-result|手で直した指示/);
  await expectKnownTools(page, await prompt.inputValue());
  await page.getByTestId('ai-copy').click();
  await expect(page.getByTestId('ai-copy')).toHaveAttribute('data-state', 'done');
  expect(await clipboard(page)).toBe(await prompt.inputValue());

  // AIが操作すると、パネルを開いたまま分かる
  await expect(page.getByTestId('ai-mcp-activity')).toHaveText('AIからの操作はまだありません');
  await page.evaluate(() => (window as unknown as { __machineReviewMcp: { call: (t: string, a: object) => Promise<unknown> } }).__machineReviewMcp.call('get_project', {}));
  await expect(page.getByTestId('ai-mcp-activity')).toContainText('最後の操作：プロジェクトの概要を取得');
  await shot(page, 'ai-mcp');

  // 戻しても、手直しと選んだファイルは残る
  await page.getByTestId('ai-method-paste').click();
  await expect(prompt).toHaveValue('手で直した指示');
  await expect(page.getByText('answer.json', { exact: true })).toBeVisible();
});

test('AI連携：新しい装置を作る入力は、部品のない装置でだけ出る', async ({ page }) => {
  await page.getByTestId('ai-open').click();
  await expect(page.getByTestId('ai-step-1')).toContainText('AIに頼むこと');
  await expect(page.getByTestId('ai-overview')).toHaveCount(0);
  await expect(page.getByText('新しい装置を作る')).toHaveCount(0);
  await page.getByTestId('ai-close').click();

  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await page.getByTestId('empty-ai-mcp').click();
  await page.getByTestId('ai-overview').fill('ワークを押し出す装置');
  await page.getByTestId('ai-copy').click();
  await expect(page.getByTestId('ai-copy')).toHaveAttribute('data-state', 'done');
  expect(await clipboard(page)).toMatch(/部品と工程が0件か確かめる[\s\S]*apply_changes/);
  await expectKnownTools(page, await clipboard(page));
  // AIが部品を加え始めても、開いている間は同じ指示を渡し直せる
  await page.evaluate(async () => {
    const mcp = (window as unknown as { __machineReviewMcp: { call: (t: string, a: object) => Promise<unknown> } }).__machineReviewMcp;
    return mcp.call('get_project', {});
  });
  await expect(page.getByTestId('ai-overview')).toHaveValue('ワークを押し出す装置');
  await shot(page, 'ai-mcp-new');
});

test('AI連携：指摘や干渉以外のことを、変えてよい部品と範囲を付けて指示できる', async ({ page }) => {
  await page.getByTestId('ai-open').click();
  await page.getByTestId('ai-pick-1').uncheck();
  await page.getByTestId('ai-pick-2').uncheck();
  await expect(page.getByTestId('ai-copy')).toBeDisabled();
  // 押すまでは書く欄を出さず、押すと指摘と同じ枠が1件増える
  await expect(page.getByTestId('ai-note')).toHaveCount(0);
  await page.getByTestId('ai-extra-add').click();
  await expect(page.getByTestId('ai-copy')).toBeDisabled();
  await page.getByTestId('ai-note').fill('シュートの幅を 50 mm 広げる');
  await page.getByTestId('ai-extra').getByTestId('ai-parts').click();
  await page.getByRole('searchbox', { name: '部品名で探す' }).fill('シュート');
  await page.getByRole('option', { name: /排出シュート/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('multi-pick')).toHaveCount(0);
  await expect(page.getByTestId('ai-dock')).toBeVisible();
  await page.getByTestId('ai-scope-extra-model').click();
  await shot(page, 'ai-extra');
  await page.getByTestId('ai-preview').click();
  await expect(page.getByTestId('ai-prompt')).toHaveValue(/# 要望（最優先。変更する対象：モデル）\nシュートの幅を 50 mm 広げる\n変えてよい部品：排出シュート（id: chute）/);
  await expect(page.getByTestId('ai-prompt')).not.toHaveValue(/# 指摘 #/);

  // 2件目を足すと1件目は閉じ、指摘を開くと2件目も閉じる
  await page.getByTestId('ai-extra-add').click();
  await page.getByTestId('ai-note').fill('全体の配色をそろえる');
  await expect(page.getByTestId('ai-extra-detail')).toHaveCount(1);
  await expect(page.getByTestId('ai-extra-item')).toHaveCount(2);
  await expect(page.getByTestId('ai-prompt')).toHaveValue(/# 要望 1（[\s\S]*# 要望 2（[^\n]*\n全体の配色をそろえる/);
  await page.getByTestId('ai-review-1').click();
  await expect(page.getByTestId('ai-extra-detail')).toHaveCount(0);
  // 書いた内容があれば、削除の前に確かめる
  await page.getByTestId('ai-extra-item').nth(1).click();
  await page.getByTestId('ai-extra-delete').click();
  await page.getByRole('button', { name: '削除する' }).click();
  await expect(page.getByTestId('ai-extra-item')).toHaveCount(1);
  await expect(page.getByTestId('ai-prompt')).not.toHaveValue(/全体の配色/);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('ai-save-prompt').click()]);
  expect(download.suggestedFilename()).toMatch(/^\d{14}_ai-prompt\.txt$/);
});
