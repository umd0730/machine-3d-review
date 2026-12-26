import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { waitForSampleFrame } from './viewport';

const samples = (name: string) => fileURLToPath(new URL(`../../samples/${name}`, import.meta.url));

/** 取込時に出る上方向の確認を、初期値のまま進める。 */
const acceptUp = (page: Page) => page.getByRole('alertdialog', { name: 'モデルの上方向を選んでください' }).getByRole('button', { name: '取り込む' }).click();

async function openSample(page: Page) {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.getByTestId('save-status')).toBeVisible();
}

/**
 * 「指摘を付ける」で 3D 上の部品をクリックし、登録フォームを開く。
 * 描画環境（フォント・GPU）で部品の画面位置が少しずれるため、候補位置を順に試す。
 * points はビュー内の相対位置（0〜1）。
 */
async function clickPartForComment(page: Page, points: [number, number][]) {
  const vp = page.getByTestId('viewport');
  const form = page.getByRole('dialog', { name: '指摘を付ける' });
  // 初期視点への移動が終わるのを待つ
  await page.waitForTimeout(800);
  for (const [fx, fy] of points) {
    const box = (await vp.boundingBox())!;
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    const opened = await form.waitFor({ state: 'visible', timeout: 1500 }).then(
      () => true,
      () => false,
    );
    if (opened) return;
  }
  throw new Error(`部品をクリックできませんでした（試した位置：${JSON.stringify(points)}）`);
}

test('サンプル装置：サイクルタイムと判定、再生と頭出しができる', async ({ page }) => {
  await openSample(page);
  await expect(page.getByTestId('cycle-judge')).toContainText('目標 3.00 s・余裕 0.23 s');
  await page.getByTestId('play').click();
  await expect
    .poll(async () => Number((await page.getByTestId('time-readout').innerText()).replace(/[^\d.]/g, '')), { timeout: 10_000 })
    .toBeGreaterThan(0.2);
  await page.getByTestId('play').click();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('time-readout')).toContainText('0.00');
});

test('小さい画面：1366×768・拡大率125%相当でもヘッダーが画面内に収まり、重ならない', async ({ page }) => {
  await page.setViewportSize({ width: 1077, height: 527 });
  await openSample(page);
  // 装置名と保存の状態は、ファイルメニューのボタンの中に出す
  await expect(page.getByTestId('save-status')).toBeInViewport({ ratio: 1 });
  const ids = ['file-menu', 'save', 'undo', 'redo', 'proposal-menu', 'mode-model', 'mode-motion', 'mode-review', 'mode-compare', 'ai-open', 'presentation', 'more-menu'];
  let right = 0;
  for (const id of ids) {
    await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.x, `${id} が左隣と重なっている`).toBeGreaterThanOrEqual(right - 1);
    right = box.x + box.width;
  }
  // 保存の状態の文字が、ファイルメニューのボタンからはみ出して保存ボタンに重ならない
  const status = (await page.getByTestId('save-status').boundingBox())!;
  const saveButton = (await page.getByTestId('save').boundingBox())!;
  const statusRight = await page.getByTestId('save-status').evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().right;
  });
  expect(Math.max(status.x + status.width, statusRight)).toBeLessThanOrEqual(saveButton.x);
  // 両側のパネルを開いていても、3D ツールと視点ボタンが、互いにもパネルにも重ならない
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-work').click();
  await expect(page.getByTestId('right-panel')).toBeVisible();
  await page.waitForTimeout(400); // パネルの開閉に合わせた移動が終わるのを待つ
  const toolbar = (await page.getByRole('toolbar', { name: '3D ツール' }).boundingBox())!;
  const views = (await page.getByRole('group', { name: '視点' }).boundingBox())!;
  const left = (await page.getByTestId('left-panel').boundingBox())!;
  const panel = (await page.getByTestId('right-panel').boundingBox())!;
  expect(toolbar.x).toBeGreaterThanOrEqual(left.x + left.width);
  expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(panel.x);
  expect(views.x + views.width).toBeLessThanOrEqual(panel.x);
  expect(overlaps(toolbar, views)).toBe(false);
});

test('動作編集：速度を下げると目標超過が表示され、元に戻せる', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('mode-motion').click();
  await page.getByTestId('step-1').click();
  const speed = page.getByTestId('action-speed');
  await speed.fill('250');
  await speed.press('Enter');
  await expect(page.getByTestId('cycle-judge')).toContainText('超過');
  await expect(page.getByTestId('save-status')).toContainText('未保存');
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
});

test('入力検証：不正な値は確定されず、理由が表示される', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('mode-motion').click();
  await page.getByTestId('step-1').click();
  const speed = page.getByTestId('action-speed');
  await speed.fill('abc');
  await speed.press('Enter');
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
});

test('モデル編集：部品を追加して位置を数値入力、元に戻す', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('mode-model').click();
  const before = await page.locator('[data-testid^="tree-"]').count();
  await page.getByTestId('add-palette').click();
  await page.getByTestId('add-box').click();
  // 続けて追加できるよう、パレットは開いたままにする
  await expect(page.getByTestId('palette')).toBeVisible();
  await page.getByTestId('close-palette').click();
  await expect(page.locator('[data-testid^="tree-"]')).toHaveCount(before + 1);
  const x = page.getByTestId('pos-x');
  await x.fill('１２３');  // 全角数字も受け付ける
  await x.press('Enter');
  await expect(x).toHaveValue('123.0');
  await page.keyboard.press('Control+z');
  await expect(x).not.toHaveValue('123.0');
});

test('レビュー：3D上にコメントを追加し、状態変更と視点復元ができる', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('mode-review').click();
  await expect(page.getByTestId('review-item-1')).toBeVisible();
  await page.getByTestId('comment-tool').click();
  await clickPartForComment(page, [[0.5, 0.62], [0.5, 0.55], [0.45, 0.6], [0.55, 0.5], [0.4, 0.55], [0.6, 0.6]]);
  await page.getByTestId('draft-title').fill('E2E 確認用の指摘');
  // 自分の名前は、決めていない間だけ尋ねる
  await page.getByTestId('draft-author').fill('確認担当');
  await page.getByTestId('draft-submit').click();
  // 登録後は詳細が開き、3D上にピンが立つ。続けて付けてしまわないよう、付ける操作は終わる
  await expect(page.getByTestId('pin-4')).toBeVisible();
  await expect(page.getByTestId('review-detail')).toBeVisible();
  await expect(page.getByTestId('comment-tool')).toHaveAttribute('aria-pressed', 'false');
  // 動作中の干渉 4 組と、完了していない指摘 3 件
  await expect(page.getByTestId('mode-review')).toContainText('要対応 7', { timeout: 60_000 });

  await page.getByTestId('status-done').click();
  await expect(page.getByTestId('mode-review')).toContainText('要対応 6');

  await page.getByTestId('review-item-2').click();
  await page.getByTestId('restore-view').click();
  await expect(page.getByTestId('time-readout')).not.toContainText('0.00');
});

test('保存と再読込：.m3r に保存し、開き直すと同じ内容が復元される', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('file-menu').click();
  await page.getByText('装置の名前を変える', { exact: true }).click();
  await page.getByRole('textbox', { name: '装置の名前' }).fill('E2E 保存確認');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('project-name')).toContainText('E2E 保存確認');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save').click()]);
  const path = await download.path();
  expect(download.suggestedFilename()).toMatch(/\.m3r$/);
  await expect(page.getByTestId('save-status')).toContainText('保存済み');
  // 保存した後に編集したら、保存済みのままにしない
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-work').click();
  await page.keyboard.press('Control+d');
  await expect(page.getByTestId('save-status')).toContainText('未保存の変更');
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('save-status')).toContainText('保存済み');

  // 新規 → 開く
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await expect(page.getByTestId('empty-import')).toBeVisible();
  await expect(page.getByTestId('cycle-time')).toHaveCount(0);

  await page.getByTestId('file-menu').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: /^開く…/ }).click()]);
  await chooser.setFiles({ name: 'e2e.m3r', mimeType: 'application/zip', buffer: readFileSync(path) });
  await expect(page.getByTestId('project-name')).toContainText('E2E 保存確認');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await page.getByTestId('mode-review').click();
  await expect(page.getByTestId('review-item-2')).toBeVisible();
  // 完了した指摘は、表示を切り替えたときだけ並べる
  await expect(page.getByTestId('review-item-3')).toHaveCount(0);
  await page.getByTestId('toggle-done').click();
  await expect(page.getByTestId('review-item-3')).toBeVisible();
});

test('CAD取込：GLB の部品階層が保たれ、仮部品の動きと指摘をCAD部品に差し替えられる', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('file-menu').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import').click()]);
  await chooser.setFiles([samples('push-unit-cad.glb'), samples('stopper-bracket.stl'), samples('sensor-bracket.obj')]);
  await acceptUp(page);
  await expect(page.getByText('CADを 3 件取り込みました', { exact: true })).toBeVisible({ timeout: 30_000 });
  // 仮部品に動きや指摘があれば、差し替え画面を続けて出す
  await expect(page.getByTestId('cad-panel')).toContainText('仮部品をCAD部品に差し替える');
  await expect(page.getByTestId('cad-help')).toContainText('元のCADファイルは変わりません');
  const rows = page.getByTestId('cad-row');
  await expect(page.getByTestId('cad-progress')).toHaveText('0 / 6');
  const pusher = rows.filter({ hasText: '押出しシリンダ' });
  await expect(pusher).toContainText('PUSHER_ROD_PAD');
  await pusher.getByRole('button', { name: '「押出しシリンダ」をCAD部品に差し替える' }).click();
  await expect(page.getByTestId('cad-progress')).toHaveText('1 / 6');
  await expect(page.getByTestId('cad-done')).toContainText('押出しシリンダ');
  await page.getByTestId('cad-move-all').click();
  await expect(page.getByTestId('cad-progress')).toHaveText('6 / 6');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  // 差し替えた分だけを、1回で元に戻せる
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('cad-progress')).toHaveText('1 / 6');
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('cad-progress')).toHaveText('6 / 6');

  await page.getByTestId('cad-finish').click();
  await expect(page.getByText('PUSH_UNIT_ASSY', { exact: true })).toBeVisible();
  await expect(page.getByTestId('open-cad')).toHaveCount(0);
  // 差し替えた仮部品は隠し、CAD部品が動く
  await expect(page.getByTestId('tree-pusher').getByRole('button', { name: /を表示$/ })).toHaveCount(1);
  await page.getByTestId('mode-motion').click();
  await page.getByTestId('step-4').click();
  await expect(page.getByTestId('action-node')).toContainText('PUSHER_ROD_PAD');
});

test('部品どうしの引き継ぎ：右クリックから、選んだ部品へ動きと指摘を移せる', async ({ page }) => {
  await openSample(page);
  // 通知は短時間で消える。3Dの初回描画で画面が止まる間に見逃さないよう、描画を待ってから操作する
  await waitForSampleFrame(page);
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-pusher').click({ button: 'right' });
  await page.getByText('動きと指摘を別の部品へ引き継ぐ…').click();
  await page.getByTestId('tree-work').click();
  await expect(page.getByText('「ワーク 120角」へ引き継ぎました', { exact: true })).toBeVisible();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
});

test('誤操作防止：削除の確認は初期フォーカスがキャンセルで、Enter では削除されない', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-pusher').click();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('confirm-cancel')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tree-pusher')).toBeVisible();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
});

test('部品操作：複製・グループ化・削除・元に戻すが連続して行える', async ({ page }) => {
  await openSample(page);
  // 通知は短時間で消える。3Dの初回描画で画面が止まる間に見逃さないよう、描画を待ってから操作する
  await waitForSampleFrame(page);
  await page.getByTestId('mode-model').click();
  const rows = page.locator('[data-testid^="tree-"]');
  const before = await rows.count();
  await page.getByTestId('tree-pusher').click();
  await page.keyboard.press('Control+d');
  await expect(page.getByText('部品 1 個を複製しました', { exact: true })).toBeVisible();
  await page.keyboard.press('Control+g');
  await expect(rows).toHaveCount(before + 2);
  await page.getByTestId('tree-pusher').click();
  await page.keyboard.press('Delete');
  await page.getByRole('button', { name: '削除する' }).click();
  await expect(page.getByTestId('tree-pusher')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('tree-pusher')).toBeVisible();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
});

test('複数選択：右クリックと右のパネルから、選んだ部品をまとめてロック・非表示にできる', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('mode-model').click();
  const rows = [page.getByTestId('tree-work'), page.getByTestId('tree-pusher')];
  const locks = page.getByTestId('left-panel').getByLabel('ロック中', { exact: true }).locator('visible=true');
  const locked = async () => [await rows[0].locator('[aria-label="ロック中"]').count(), await rows[1].locator('[aria-label="ロック中"]').count()];
  await rows[0].click();
  await rows[1].click({ modifiers: ['Control'] });
  await rows[1].click({ button: 'right' });
  await expect(page.getByText('2 個の部品をまとめて操作')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '名前を変更' })).toBeDisabled();
  await page.getByRole('menuitem', { name: 'ロック（誤操作を防ぐ）' }).click();
  await expect(locks).toHaveCount(2);
  expect(await locked()).toEqual([1, 1]);
  // ロックは1回の操作として、まとめて元に戻る
  await page.getByTestId('undo').click();
  await expect(locks).toHaveCount(0);

  await page.getByTestId('multi-lock').click();
  await expect(locks).toHaveCount(2);
  await expect(page.getByTestId('multi-lock')).toHaveText('ロックを解除');
  await page.getByTestId('multi-lock').click();
  await expect(locks).toHaveCount(0);

  await rows[0].hover();
  await rows[0].getByRole('button', { name: /など 2 個を非表示$/ }).click();
  for (const row of rows) await expect(row.getByRole('button', { name: /を表示$/ })).toBeVisible();
});

test('保存の催促：10分間保存していないと知らせ、その場で保存できる', async ({ page }) => {
  await page.clock.install();
  await openSample(page);
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-work').click();
  await page.keyboard.press('Control+d');
  await page.clock.fastForward(9 * 60_000);
  const reminder = page.getByRole('status').filter({ hasText: '10分以上、保存していない変更があります' });
  await expect(reminder).toHaveCount(0);
  await page.clock.fastForward(70_000);
  await expect(reminder).toBeVisible();
  await Promise.all([page.waitForEvent('download'), reminder.getByRole('button', { name: '保存する' }).click()]);
  await expect(reminder).toHaveCount(0);
  await expect(page.getByTestId('save-status')).toContainText('保存済み');
});

test('設定：自動保存の間隔は既定で1分、変えると次の起動でも残る', async ({ page }) => {
  const open = async () => {
    await openSample(page);
    await page.getByTestId('more-menu').click();
    await page.getByTestId('settings').click();
  };
  await open();
  await expect(page.getByTestId('auto-save')).toContainText('1分ごと');
  await page.getByTestId('auto-save').click();
  await page.getByRole('option', { name: '5分ごと' }).click();
  await open();
  await expect(page.getByTestId('auto-save')).toContainText('5分ごと');
});

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('レビュー：下端付近を指摘しても、登録フォームがビュー内に収まり一覧や再生バーに重ならない', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 760 });
  await openSample(page);
  await page.getByTestId('mode-review').click();
  await page.getByTestId('comment-tool').click();
  const vp = page.getByTestId('viewport');
  const box = (await vp.boundingBox())!;
  // 左の一覧を除いた作業領域を基準に、手前の脚から天板の縁まで試す。
  const list = (await page.getByTestId('left-panel').boundingBox())!;
  const center = (list.x + list.width - box.x) / (2 * box.width) + 0.5;
  await clickPartForComment(page, [[center + 0.04, 0.8], [center + 0.04, 0.74], [center + 0.03, 0.66], [center, 0.61], [center, 0.58], [center - 0.05, 0.5]]);
  const form = page.getByRole('dialog', { name: '指摘を付ける' });
  await expect(form).toBeVisible();
  await expect(page.getByTestId('draft-submit')).toBeInViewport({ ratio: 1 });
  const f = (await form.boundingBox())!;
  expect(f.y).toBeGreaterThanOrEqual(box.y);
  expect(f.y + f.height).toBeLessThanOrEqual(box.y + box.height);
  expect(f.x + f.width).toBeLessThanOrEqual(box.x + box.width);
  for (const other of [page.getByTestId('left-panel'), page.getByTestId('playbar'), page.getByRole('group', { name: '視点' })]) expect(overlaps(f, (await other.boundingBox())!)).toBe(false);
});

test('モデル編集：部品を追加するとすぐ移動でき、サイズツールと吸着を切り替えられる', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('mode-model').click();
  await page.getByTestId('add-palette').click();
  await page.getByTestId('add-box').click();
  await expect(page.getByTestId('tool-move')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('r');
  await expect(page.getByTestId('tool-resize')).toHaveAttribute('aria-pressed', 'true');
  // 選択を外すと、次に何をすればよいかを示す
  await page.getByTestId('close-palette').click();
  await page.getByTestId('tree-frame').click({ modifiers: ['Control'] });
  await expect(page.getByRole('status').filter({ hasText: 'サイズ：部品を1つ選ぶとハンドルが出ます' })).toBeVisible();
  const snap = page.getByTestId('snap-toggle');
  await expect(snap).toHaveAccessibleName('吸着');
  await expect(snap).toHaveAttribute('aria-pressed', 'true');
  await snap.click();
  await expect(snap).toHaveAttribute('aria-pressed', 'false');
});

test('段階的開示：細かい寸法や調整は既定で折りたたまれ、展開して編集・Undoできる', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-pusher').click();
  await expect(page.getByTestId('disclosure-secondary-params-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('disclosure-placement-toggle')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('disclosure-secondary-params-toggle').click();
  await expect(page.getByTestId('disclosure-secondary-params-toggle')).toHaveAttribute('aria-expanded', 'true');
  const rod = page.getByTestId('param-rodLength');
  await expect(rod).toBeVisible();
  await rod.fill('80');
  await rod.press('Enter');
  await expect(rod).toHaveValue('80.0');
  await page.keyboard.press('Control+z');
  await expect(rod).toHaveValue('40.0');

  await page.getByTestId('mode-motion').click();
  await page.getByTestId('step-4').click();
  await expect(page.getByTestId('disclosure-motion-advanced-toggle')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('disclosure-motion-advanced-toggle').click();
  await expect(page.getByTestId('disclosure-motion-advanced-toggle')).toHaveAttribute('aria-expanded', 'true');
});

test('コマンドパレット：Ctrl+K から部品検索・明るさの切替を実行できる', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press('Control+k');
  const palette = page.getByTestId('command-palette');
  await expect(palette).toBeVisible();
  const input = page.getByTestId('command-input');
  // 設定がないときは明るい表示で始まる
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await input.fill('暗い');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // 選んだ表示は、次に開いたときも残る
  await page.reload();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByTestId('more-menu').click();
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('段ごとの工程表の表示と、パネルの折りたたみができる', async ({ page }) => {
  await openSample(page);
  await expect(page.getByTestId('timeline')).toBeVisible();
  await page.getByTestId('mode-model').click();
  await expect(page.getByTestId('timeline')).toHaveCount(0);
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await page.keyboard.press('[');
  await expect(page.getByTestId('open-left-panel')).toBeVisible();
  await page.getByTestId('open-left-panel').click();
  await expect(page.getByTestId('left-panel')).toBeVisible();
});

test('新規モデルでは部品を直接選択し、追加後に編集と再生の操作が現れる', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 720 });
  await openSample(page);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await expect(page.getByTestId('empty-import')).toBeVisible();
  await expect(page.getByTestId('right-panel')).toHaveCount(0);
  await expect(page.getByTestId('playbar')).toHaveCount(0);
  await page.getByTestId('add-box').click();
  await expect(page.getByTestId('pos-x')).toBeVisible();
  await expect(page.getByTestId('play')).toBeVisible();
  await expect(page.getByTestId('empty-import')).toHaveCount(0);
});

test('非表示の部品は3D上のクリックに反応せず、奥の部品の選択や選択解除を妨げない', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('empty-import').click()]);
  // 同じ位置に重なる2つのモデル。大きい STEP が小さい STL を覆う
  const step = fileURLToPath(new URL('../node_modules/occt-import-js/test/testfiles/cube-units/cube-mm.step', import.meta.url));
  await chooser.setFiles([step, samples('stopper-bracket.stl')]);
  await acceptUp(page);
  await expect(page.getByText('CADを 2 件取り込みました', { exact: true })).toBeVisible({ timeout: 30_000 });
  const cover = page.locator('[data-testid^="tree-"]').filter({ hasText: 'cube-mm.step' });
  const inner = page.locator('[data-testid^="tree-"]').filter({ hasText: 'stopper-bracket.stl' });
  await inner.click();
  await page.keyboard.press('f');
  await page.waitForTimeout(800);

  const panel = page.getByTestId('right-panel');
  const vp = (await page.getByTestId('viewport').boundingBox())!;
  // ブラケットの底板が映る位置
  const clickPart = () => page.mouse.click(vp.x + vp.width * 0.42, vp.y + vp.height * 0.7);
  await cover.hover();
  await cover.getByRole('button', { name: 'cube-mm.stepを非表示' }).click();
  await page.keyboard.press('Escape');
  await expect(panel).toContainText('部品を選んでください');
  await clickPart();
  await expect(panel).toContainText('stopper-bracket.stl');

  await inner.hover();
  await inner.getByRole('button', { name: 'stopper-bracket.stlを非表示' }).click();
  await clickPart();
  await expect(panel).toContainText('部品を選んでください');
});

/** 新規プロジェクトに部品を最上位で追加する。 */
async function newProjectWith(page: Page, kinds: string[]) {
  await openSample(page);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await expect(page.getByTestId('empty-import')).toBeVisible();
  for (const [i, kind] of kinds.entries()) {
    if (i > 0) {
      // 選んだ部品の上に置かないよう、パレットを閉じて選択を外す
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.getByTestId('add-palette').click();
    }
    await page.getByTestId(`add-${kind}`).click();
    await page.getByTestId('close-palette').click();
    await expect(page.locator('[data-testid^="tree-"]')).toHaveCount(i + 1);
  }
}

test('色：複数選択でまとめて変え、作った色を再起動後も使える', async ({ page }) => {
  await newProjectWith(page, ['box', 'cylinder', 'sensor']);
  const rows = page.locator('[data-testid^="tree-"]');
  const selected = page.getByRole('treeitem', { selected: true });
  const current = page.getByTestId('current-color');
  await rows.nth(0).click();
  await expect(selected).toHaveText(['直方体 1']);
  await rows.nth(1).click({ modifiers: ['Control'] });
  await expect(selected).toHaveText(['直方体 1', '円柱 1']);
  await expect(current).toHaveText('複数の色');
  await page.getByTestId('custom-color').fill('#123456');
  await expect(current).toHaveText('#123456');
  await rows.nth(0).click();
  await expect(current).toHaveText('#123456');
  await rows.nth(2).click();
  await expect(current).not.toHaveText('#123456');
  // まとめて変えた色は1回で元に戻る
  await page.keyboard.press('Control+z');
  await rows.nth(1).click();
  await expect(current).not.toHaveText('#123456');

  page.on('dialog', (d) => d.accept());
  // 実行に20秒以上かかると復旧データが保存され、再読込後に復元の確認が出る。ここでは確認の対象外なので消しておく
  await page.addInitScript(() => localStorage.removeItem('mr.recovery'));
  await page.reload();
  await page.getByTestId('mode-model').click();
  await page.getByTestId('tree-pusher').click();
  await page.getByTestId('color-section-toggle').click();
  await page.getByTestId('recent-colors').getByRole('button', { name: '最近の色 #123456' }).click();
  await expect(current).toHaveText('#123456');
});

test('右クリック：選択した複数の部品を既存のグループへ追加し、1回で元に戻せる', async ({ page }) => {
  await newProjectWith(page, ['sensor', 'box', 'cylinder']);
  const rows = page.locator('[data-testid^="tree-"]');
  await rows.nth(0).click();
  await page.keyboard.press('Control+g');
  await expect(rows).toHaveCount(4);
  await rows.filter({ hasText: 'グループ 1' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'グループに追加' })).toBeDisabled();
  await page.keyboard.press('Escape');
  const [box, cylinder] = [rows.filter({ hasText: '直方体 1' }), rows.filter({ hasText: '円柱 1' })];
  await box.click();
  await cylinder.click({ modifiers: ['Control'] });
  await cylinder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'グループに追加' }).click();
  await page.getByRole('menuitem', { name: 'グループ 1' }).click();
  await expect(page.getByText('「グループ 1」に部品 2 個を追加しました', { exact: true })).toBeVisible();
  await expect(page.locator('[data-testid^="tree-"][aria-level="2"]')).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-testid^="tree-"][aria-level="1"]')).toHaveCount(3);
});

/** STEP の解析結果を差し替えて取り込む。壊れた形状の STEP は用意しづらいため。boxes は一辺・中心位置（mm）。 */
async function importFakeStep(page: Page, boxes: { size: number; at: [number, number, number]; broken?: boolean }[]) {
  await page.route('**/occt/occt-step.js', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: `const meshes = ${JSON.stringify(boxes)}.map(({ size, at, broken }) => {
        const position = new Float32Array(24);
        for (let i = 0; i < 8; i++) position.set([i & 1, (i >> 1) & 1, i >> 2].map((v, k) => (v - 0.5) * size + at[k]), i * 3);
        if (broken) position[0] = NaN;
        return { kind: 0, name: '', color: [0.6, 0.6, 0.6], position, normal: new Float32Array(24),
          index: new Uint32Array([0,2,3,0,3,1, 4,5,7,4,7,6, 0,1,5,0,5,4, 2,6,7,2,7,3, 0,4,6,0,6,2, 1,3,7,1,7,5]) };
      });
      const root = { name: '', meshes: [], children: meshes.map((_, i) => ({ name: 'P' + i, meshes: [i], children: [] })) };
      export default async () => ({ OpenStep: () => ({ success: true, boxes: new Float64Array(8) }), MeshStep: () => ({ root, meshes }) });`,
    }),
  );
  await openSample(page);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('empty-import').click()]);
  await chooser.setFiles({ name: 'fake.stp', mimeType: 'application/octet-stream', buffer: Buffer.from('fake') });
  await acceptUp(page);
  await expect(page.getByText('「fake.stp」を取り込みました', { exact: true })).toBeVisible({ timeout: 30_000 });
  // 動きや指摘の付いた仮部品がない通常取込では、差し替え画面や導線を出さない
  await expect(page.getByTestId('cad-panel')).toHaveCount(0);
  await expect(page.getByTestId('open-cad')).toHaveCount(0);
}

/** 3D 表示の中央付近で、部品の面とみなせる明るい画素の割合。 */
async function litRatio(page: Page) {
  const vp = (await page.getByTestId('viewport').boundingBox())!;
  const png = await page.screenshot({ clip: { x: vp.x + vp.width * 0.4, y: vp.y + vp.height * 0.4, width: vp.width * 0.2, height: vp.height * 0.2 } });
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
    c.drawImage(img, 0, 0);
    const d = c.getImageData(0, 0, img.width, img.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 70 && d[i + 1] > 70 && d[i + 2] > 70) lit++;
    return lit / (d.length / 4);
  }, `data:image/png;base64,${png.toString('base64')}`);
}

for (const [name, boxes, warning] of [
  ['とても大きい', [{ size: 500_000, at: [0, 0, 0] }], 'CADがとても大きく取り込まれました'],
  ['座標の一部が壊れた', [{ size: 500, at: [0, 0, 250] }, { size: 500, at: [0, 0, 250], broken: true }], '座標が壊れた面を除いて取り込みました'],
  ['部品が極端に離れた', [{ size: 500, at: [0, 0, 250] }, { size: 500, at: [300_000, 0, 250] }], '極端に離れた位置に部品があります'],
] as [string, Parameters<typeof importFakeStep>[1], string][])
  test(`${name}STEPを取り込んでも、3D表示が真っ黒にならず理由が分かる`, async ({ page }) => {
    await importFakeStep(page, boxes);
    await expect(page.getByText(warning, { exact: true })).toBeVisible();
    await expect.poll(() => litRatio(page), { timeout: 10_000 }).toBeGreaterThan(0.5);
  });

test('3D描画が停止したら、黙って黒くせずに知らせる', async ({ page }) => {
  await openSample(page);
  await waitForSampleFrame(page);
  await page.getByTestId('viewport').locator('canvas').first().evaluate((c: HTMLCanvasElement) => c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
  await expect(page.getByText('3D表示が停止しました', { exact: true })).toBeVisible();
});

test('稜線の色だけが黒いSTEPを取り込んでも、部品が黒くならない', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('empty-import').click()]);
  await chooser.setFiles(fileURLToPath(new URL('./fixtures/black-edges.step', import.meta.url)));
  await acceptUp(page);
  await expect(page.getByText('「black-edges.step」を取り込みました', { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1000);
  await expect.poll(() => litRatio(page), { timeout: 10_000 }).toBeGreaterThan(0.5);
});
