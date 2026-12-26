import { expect, test, type Page } from '@playwright/test';
import { MANUALS } from '../src/manual/manuals';
import type { ManualId } from '../src/manual/types';

async function openSample(page: Page) {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.getByTestId('save-status')).toBeVisible();
}

const stage = (page: Page) => page.getByTestId('manual-stage');
const ready = (page: Page) => expect(stage(page)).toHaveAttribute('data-status', 'ready', { timeout: 40_000 });

/** 最後の手順まで「次へ」で進む。飛ばした手順の操作も、次の手順の始まりを作るときに実行される。 */
async function playThrough(page: Page, id: ManualId) {
  const { title, steps } = MANUALS.find((m) => m.id === id)!;
  await page.getByTestId('open-manuals').click();
  await page.getByTestId(`manual-item-${id}`).click();
  await expect(page.getByTestId('manual-title')).toHaveText(title);
  for (let i = 0; i < steps.length; i++) {
    if (i) {
      await expect(page.getByTestId('manual-next')).toHaveText(`次へ：${steps[i].title}`);
      await page.getByTestId('manual-next').click();
    }
    await ready(page);
    await expect(page.getByTestId('manual-text')).toHaveText(steps[i].text);
  }
  await expect(stage(page)).toHaveAttribute('data-finished', 'true', { timeout: 60_000 });
}

/** 再生画面の装置から、作業の結果になる値だけを取り出す。 */
const stageDevice = (page: Page) =>
  page
    .frames()
    .find((f) => f.url().includes('manualStage=1'))!
    .evaluate(() => {
      const doc = window.__manualStage!.doc();
      const name = (nodeId: string | null) => doc.nodes.find((n) => n.id === nodeId)?.name ?? null;
      return {
        parts: doc.nodes.map((n) => ({ name: n.name, parent: name(n.parentId), position: n.transform.position })),
        actions: doc.scenario.actions.map((a) => [name(a.targetId), a.distance, a.speed]),
        target: doc.scenario.targetCycleTime,
      };
    });

test('はじめて起動したときに一度だけ、基本マニュアルを案内する', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, locale: 'ja-JP', viewport: { width: 1600, height: 960 }, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('');
  await expect(page.getByTestId('manual-intro')).toBeVisible();
  await expect.poll(() => page.locator('[data-testid="manual-intro"] img').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await page.getByTestId('intro-show').click();
  await expect(page.getByTestId('manual-title')).toHaveText(MANUALS[0].title);
  await ready(page);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('manual-dialog')).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId('save-status')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('manual-intro')).toHaveCount(0);

  // 見ないで始めた場合も、次からは出さない
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId('intro-skip').click();
  await expect(page.getByTestId('manual-intro')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('save-status')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByTestId('manual-intro')).toHaveCount(0);
  await context.close();
});

test('基本マニュアルを最後まで見ると、次からのマニュアルで使う装置ができあがる', async ({ page }) => {
  test.setTimeout(150_000);
  await openSample(page);
  await playThrough(page, 'basics');
  const made = await stageDevice(page);
  await page.getByTestId('manual-finish').click();
  await playThrough(page, 'save');
  expect(made).toEqual(await stageDevice(page));
});

for (const id of MANUALS.map((m) => m.id).filter((m) => m !== 'basics' && m !== 'save'))
  test(`マニュアル「${MANUALS.find((m) => m.id === id)!.title}」を最後まで再生できる`, async ({ page }) => {
    test.setTimeout(120_000);
    await openSample(page);
    await playThrough(page, id);
  });

test('マニュアルを見ても、開いている装置・保存した内容・クリップボードは変わらない', async ({ page, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openSample(page);
  await page.evaluate(() => navigator.clipboard.writeText('元の文字'));
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-work').click();
  const stored = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => k !== 'mr.recovery').sort()));
  const before = await stored();

  await playThrough(page, 'ai');
  await page.getByTestId('manual-finish').click();
  await expect(page.getByTestId('manual-dialog')).toHaveCount(0);

  expect(await stored()).toBe(before);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('元の文字');
  await expect(page.getByTestId('save-status')).toContainText('まだ保存していません');
  await expect(page.getByTestId('undo')).toBeDisabled();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.getByTestId('tree-work')).toHaveAttribute('aria-selected', 'true');
});

test('手順を選んで見直し、止めて、一覧へ戻れる', async ({ page }) => {
  const attach = MANUALS.find((m) => m.id === 'attach')!;
  const current = page.locator('[data-testid="manual-dialog"] [aria-current="step"]');
  await openSample(page);
  await page.getByTestId('open-manuals').click();
  await page.getByTestId('manual-item-attach').click();
  await page.getByTestId('manual-step-3').click();
  await ready(page);
  await expect(current).toContainText(attach.steps[2].text);
  await expect(page.getByTestId('manual-finish')).toBeVisible();

  await page.getByTestId('manual-pause').click();
  await page.waitForTimeout(300);
  const ring = page.getByTestId('manual-ring');
  const held = await ring.count();
  await page.waitForTimeout(2500);
  expect(await ring.count()).toBe(held);
  await expect(stage(page)).toHaveAttribute('data-finished', 'false');
  await page.getByTestId('manual-pause').click();
  await expect(stage(page)).toHaveAttribute('data-finished', 'true', { timeout: 30_000 });

  await page.getByTestId('manual-prev').click();
  await expect(current).toContainText(attach.steps[1].text);
  await page.getByTestId('manual-list').click();
  await expect(page.getByTestId('manual-item-robot')).toBeVisible();
});

test('右クリックした場所に合うマニュアルを選び、右ドラッグでは開かない', async ({ page }) => {
  await openSample(page);
  const item = page.getByTestId('context-play-manual');
  const close = async () => {
    await page.keyboard.press('Escape');
    await expect(item).toHaveCount(0);
  };

  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-pusher').click({ button: 'right' });
  await expect(item).toContainText('部品をまとめ、動かないように固定する');
  await close();

  const vp = (await page.getByTestId('viewport').boundingBox())!;
  const [x, y] = [vp.x + 360, vp.y + 180];
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(x + 60, y + 20, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  await expect(item).toHaveCount(0);
  await page.mouse.click(x, y, { button: 'right' });
  await expect(item).toContainText('向きを変えて見る');
  await close();

  await page.getByTestId('import-cad').click({ button: 'right' });
  await expect(item).toContainText('仮の部品を、取り込んだCADに差し替える');
  await close();

  await page.getByTestId('mode-motion').click();
  await page.getByTestId('step-1').click();
  await page.getByTestId('carry-section').click({ button: 'right' });
  await expect(item).toContainText('シリンダで箱を横へ押し出す');
  await close();

  await page.getByTestId('mode-review').click();
  await page.getByTestId('review-list').click({ button: 'right' });
  await expect(item).toContainText('部品が当たる場所を見つけ、直して記録に残す');
  await item.click();
  await expect(page.getByTestId('manual-title')).toHaveText('部品が当たる場所を見つけ、直して記録に残す');
});

test('Ctrl+K と、部品のない画面からも開ける', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press('Control+k');
  await page.getByTestId('command-input').fill('別の案を作り');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('manual-title')).toHaveText('別の案を作り、並べて比べる');
  await page.getByTestId('manual-close').click();
  await page.keyboard.press('Control+n');
  await page.getByTestId('empty-manual').click();
  await expect(page.getByTestId('manual-title')).toHaveText(MANUALS[0].title);
});
