import { expect, test, type Page } from '@playwright/test';
import { MANUAL_GROUPS, MANUALS } from '../src/manual/manuals';
import { sceneAt, timelineOf } from '../src/manual/timeline';
import type { ManualId } from '../src/manual/types';
import { finished, manualById, open, openSample, ready, seek, stage, watchErrors } from './manualPage';

/** 終わりの2秒前から見る。それまでの操作は、待ち時間なしで全部行われる。 */
async function playToEnd(page: Page, id: ManualId) {
  const errors = watchErrors(page);
  const { scenes, total } = timelineOf(manualById(id));
  await open(page, id);
  await seek(page, total - 2000);
  await expect(page.getByTestId('manual-text')).toHaveText(scenes[scenes.length - 1].text);
  await finished(page);
  expect(errors).toEqual([]);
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
  await playToEnd(page, 'basics');
  const made = await stageDevice(page);
  await page.getByTestId('manual-list').click();
  await page.getByTestId('manual-close').click();
  await playToEnd(page, 'save');
  expect(made).toEqual(await stageDevice(page));
});

for (const { id, title } of MANUALS.filter((m) => m.id !== 'basics' && m.id !== 'save'))
  test(`マニュアル「${title}」を最後まで再生できる`, async ({ page }) => {
    test.setTimeout(120_000);
    await openSample(page);
    await playToEnd(page, id);
  });

test('始めから見ると、止まらずに次の区切りへ進み、数値を入れるときだけ近づく', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const { chapters } = manualById('attach');
  await openSample(page);
  await open(page, 'attach');
  await ready(page);
  await expect(stage(page)).toHaveAttribute('data-zoomed', 'false');
  for (const { text } of [...chapters[0].scenes, ...chapters[1].scenes]) await expect(page.getByTestId('manual-text')).toHaveText(text, { timeout: 30_000 });
  await finished(page);
  await expect(stage(page)).toHaveAttribute('data-zoomed', 'false');
  expect(errors).toEqual([]);

  // 見終わった後の再生ボタンは、始めから見せる
  await page.getByTestId('manual-toggle').click();
  await expect(page.getByTestId('manual-text')).toHaveText(chapters[0].scenes[0].text);
  await expect(stage(page)).toHaveAttribute('data-finished', 'false');
});

test('モデル作成から始まり、アプリの再生ボタンは出さず、マニュアルのボタンだけを置く', async ({ page }) => {
  await openSample(page);
  await open(page, 'basics');
  await ready(page);
  const app = page.frameLocator('[data-testid="manual-stage"] iframe');
  await expect(app.getByTestId('mode-model')).toHaveAttribute('aria-current', 'step');
  await expect(app.getByTestId('timeline')).toHaveCount(0);
  await expect(page.getByTestId('manual-window')).toContainText('動画マニュアル');

  // 動きを作った後の画面でも、再生ボタンと再生位置は出ない
  const { chapters } = timelineOf(manualById('basics'));
  await seek(page, chapters[3].start - 1000);
  await ready(page);
  await expect(app.getByTestId('timeline')).toBeVisible();
  await expect(app.getByTestId('play')).toHaveCount(0);
  await expect(app.locator('input[type="range"]')).toHaveCount(0);
});

test('説明文は操作する場所の横に出て、カーソルに重ならない。まわりには後ろの画面が見える', async ({ page }) => {
  test.setTimeout(120_000);
  await openSample(page);
  await open(page, 'basics');
  await ready(page);
  await page.getByTestId('manual-toggle').click();
  const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
  const { scenes } = timelineOf(manualById('basics'));
  // 架台を押す・位置を入力する・動作作成へ移る・保存する、の各場面で、カーソルが着いたところ
  for (const i of [1, 4, 8, scenes.length - 1]) {
    await seek(page, scenes[i].start + scenes[i].lead + 900);
    await ready(page);
    await page.waitForTimeout(600);
    const [caption, cursor, view] = [await box('manual-caption'), await box('manual-cursor'), await box('manual-stage')];
    const [dx, dy] = [Math.max(caption.x - cursor.x - cursor.width, cursor.x - caption.x - caption.width), Math.max(caption.y - cursor.y - cursor.height, cursor.y - caption.y - caption.height)];
    expect(Math.max(dx, dy), scenes[i].text).toBeGreaterThanOrEqual(0);
    // ドラッグでは、カーソルが通る道と置いた部品の両方を避けて、始めから終わりまで同じ位置に出すため、少し離れる
    const near = scenes[i].ops.some((op) => op.do === 'place') ? 0.3 * view.width : 150;
    expect(Math.max(dx, dy), scenes[i].text).toBeLessThan(near);
    expect(caption.x >= view.x && caption.y >= view.y && caption.x + caption.width <= view.x + view.width && caption.y + caption.height <= view.y + view.height, scenes[i].text).toBe(true);
  }
  // 縦長のウィンドウでも、枠は中身の高さに合わせる
  await page.setViewportSize({ width: 1400, height: 1200 });
  await expect.poll(async () => (await box('manual-dialog')).width).toBeLessThan(1400 * 0.9);
  expect((await box('manual-dialog')).height).toBeLessThan(900);
});

test('操作の名前は場面の間ずっと出ていて、操作の途中で文の位置が変わらない', async ({ page }) => {
  await openSample(page);
  await open(page, 'basics');
  await ready(page);
  await page.getByTestId('manual-toggle').click();
  const { scenes } = timelineOf(manualById('basics'));
  const pan = scenes.find((s) => s.ops.some((op) => op.do === 'pan'))!;
  const names = page.getByTestId('manual-gestures').locator('kbd');
  const seen = [];
  // 操作の前、右ドラッグ中、2つの操作の間、ホイールドラッグ中、終わった後
  for (const [ms, active] of [[300, 0], [2400, 1], [3700, 0], [5700, 1], [pan.end - pan.start - 200, 0]]) {
    await seek(page, pan.start + ms);
    await ready(page);
    await expect(names).toHaveText(['右ドラッグ', 'ホイールを押しながらドラッグ']);
    await expect(page.locator('[data-testid="manual-gestures"] [data-active="true"]')).toHaveCount(active);
    await page.waitForTimeout(500);
    seen.push({ card: await page.getByTestId('manual-caption').boundingBox(), text: await page.getByTestId('manual-text').boundingBox() });
  }
  for (const s of seen) expect(s).toEqual(seen[0]);
});

test('一覧は、やりたいことごとに分かれ、すべてのサムネイルが出る', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('open-manuals').click();
  await expect(page.getByTestId('manual-group').getByRole('heading')).toHaveText(MANUAL_GROUPS.map((g) => g.title));
  const images = page.locator('[data-testid^="manual-item-"] img');
  await expect(images).toHaveCount(MANUALS.length);
  await expect.poll(() => images.evaluateAll((all) => all.every((el) => (el as HTMLImageElement).naturalWidth > 0))).toBe(true);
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

  await playToEnd(page, 'ai');
  await page.getByTestId('manual-close').click();
  await expect(page.getByTestId('manual-dialog')).toHaveCount(0);

  expect(await stored()).toBe(before);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('元の文字');
  await expect(page.getByTestId('save-status')).toContainText('まだ保存していません');
  await expect(page.getByTestId('undo')).toBeDisabled();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.getByTestId('tree-work')).toHaveAttribute('aria-selected', 'true');
});

test('止める・場所を選ぶ・キーで動かす、の後も、続きから再生できる', async ({ page }) => {
  test.setTimeout(120_000);
  const timeline = timelineOf(manualById('attach'));
  const { scenes, chapters } = timeline;
  const text = page.getByTestId('manual-text');
  const bar = page.getByTestId('manual-seek');
  const at = async () => Number(await bar.inputValue());
  await openSample(page);
  await open(page, 'attach');
  await ready(page);

  // 止めている間は進まない。画面を押しても、Space でも切り替わる
  await page.getByTestId('manual-toggle').click();
  await expect(page.getByTestId('manual-toggle')).toHaveAttribute('aria-label', '再生');
  const held = await at();
  await page.waitForTimeout(1500);
  expect(await at()).toBe(held);
  await stage(page).click();
  await expect.poll(at).toBeGreaterThan(held);
  await page.getByTestId('manual-dialog').focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('manual-toggle')).toHaveAttribute('aria-label', '再生');

  // 区切りを選ぶと、止めたまま、その始まりへ移る。選ぶ前に Esc を押しても、マニュアルは閉じない
  await page.getByTestId('manual-chapter').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('option')).toHaveCount(0);
  await page.getByTestId('manual-chapter').click();
  await page.getByRole('option', { name: chapters[1].title }).click();
  await ready(page);
  const textAt = (ms: number) => scenes[sceneAt(timeline, ms)].text;
  await expect(text).toHaveText(textAt(chapters[1].start));
  expect(await at()).toBe(Math.round(chapters[1].start / 100) * 100);
  await expect(page.getByTestId('manual-toggle')).toHaveAttribute('aria-label', '再生');

  // ← で5秒戻る
  await page.getByTestId('manual-dialog').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(text).toHaveText(textAt(chapters[1].start - 5000));
  await ready(page);

  // シークバーをつかんで終わり近くへ動かす
  const box = (await bar.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.95, box.y + box.height / 2);
  await expect(text).toHaveText(textAt(timeline.total * 0.95));
  // つまみを動かした後も、←→ は5秒ずつ
  const near = await at();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(at).toBe(near - 5000);
  await page.keyboard.press('ArrowRight');
  await expect.poll(at).toBe(near);
  // 画面の準備を待たずに続けて押しても、位置がずれない
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'ArrowRight']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(60);
  }
  await expect.poll(at).toBe(near);
  await ready(page);
  await page.getByTestId('manual-toggle').click();
  await finished(page);

  await page.getByTestId('manual-list').click();
  await expect(page.getByTestId('manual-item-robot')).toBeVisible();
});

test('再生の速さを変えられ、次に開くマニュアルにも使う', async ({ page }) => {
  await openSample(page);
  await open(page, 'attach');
  await ready(page);
  /** 止まらずに進んでいる間の、実際の1秒あたりにマニュアルが進む秒数。操作のたびに画面が落ち着くまで待つため、全体の平均では、描画の遅い端末ほど遅く出る */
  const measure = () =>
    page.getByTestId('manual-seek').evaluate(async (el) => {
      const [LASTS_MS, SPAN_MS] = [6000, 1000];
      const seen: [number, number][] = [];
      for (const t0 = performance.now(); performance.now() - t0 < LASTS_MS; ) {
        const now = await new Promise<number>((done) => requestAnimationFrame(done));
        seen.push([now, Number((el as HTMLInputElement).value)]);
      }
      const rates = seen.flatMap(([t, v]) => {
        const later = seen.find(([u]) => u >= t + SPAN_MS);
        return later ? [(later[1] - v) / (later[0] - t)] : [];
      });
      return Math.max(...rates);
    });
  const choose = async (name: string) => {
    await page.getByTestId('manual-speed').click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  await choose('x0.5');
  const slow = await measure();
  await choose('x2');
  const fast = await measure();
  expect(slow).toBeGreaterThan(0.3);
  expect(slow).toBeLessThan(0.8);
  // x1 なら、表示の刻み（0.1秒）を足しても1.3倍に届かない
  expect(fast).toBeGreaterThan(1.5);

  await page.getByTestId('manual-list').click();
  await page.getByTestId('manual-item-save').click();
  await expect(page.getByTestId('manual-speed')).toHaveText('x2');
});

test('向きを変えて見る：平行移動の後、2回目のドラッグで元の位置に戻る', async ({ page }) => {
  await openSample(page);
  await open(page, 'basics');
  await ready(page);
  await page.getByTestId('manual-toggle').click();
  const { scenes } = timelineOf(manualById('basics'));
  const pan = scenes.find((s) => s.ops.some((op) => op.do === 'pan'))!;
  const camera = () => page.frames().find((f) => f.url().includes('manualStage=1'))!.evaluate(() => window.__manualStage!.camera()!);
  const viewAt = async (ms: number) => {
    await seek(page, ms);
    await ready(page);
    return camera();
  };
  const before = await viewAt(pan.start);
  const moved = await viewAt(pan.start + pan.lead + 3000);
  const after = await viewAt(pan.end - 300);
  expect(Math.hypot(...moved.target.map((v, i) => v - before.target[i]))).toBeGreaterThan(100);
  // 向きと距離は変えない
  for (const i of [0, 1, 2]) {
    expect(moved.position[i] - moved.target[i]).toBeCloseTo(before.position[i] - before.target[i], 1);
    expect(after.target[i]).toBeCloseTo(before.target[i], 1);
  }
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
  await expect(item).toContainText('取り込んだCADと、今の部品を入れ替える');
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
