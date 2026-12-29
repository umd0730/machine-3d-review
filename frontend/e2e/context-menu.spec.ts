// 右クリックメニュー、範囲選択、繰り返し、部品IDのコピーを、画面の操作で確かめる。
import { expect, test, type Page } from '@playwright/test';
import { projectToScreen, waitForNextFrame, waitForStillCamera, type Point } from './viewport';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 結果の形はツールごとに違う
const call = async (page: Page, tool: string, args: object = {}): Promise<any> => {
  const res = await page.evaluate(
    ([t, a]) => (window as unknown as { __machineReviewMcp: { call: (t: string, a: object) => Promise<{ error?: string; data?: unknown }> } }).__machineReviewMcp.call(t, a),
    [tool, args] as const,
  );
  expect(res.error).toBeUndefined();
  return res.data;
};
const selected = async (page: Page): Promise<string[]> => (await call(page, 'set_view')).selectedPartIds;
const position = async (page: Page, id: string): Promise<Point> => (await call(page, 'get_parts', { partIds: [id] })).parts[0].position;
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

const cube = { width: 100, depth: 100, height: 100 };
const EYE: Point = [0, -2500, 700];
const LOOK: Point = [0, 0, 50];

/** 箱を左右に2つ並べ、正面から見る。 */
async function setUp(page: Page) {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await page.waitForFunction(() => '__machineReviewMcp' in window);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await expect(page.getByTestId('empty-import')).toBeVisible();
  const { revision } = await call(page, 'get_project');
  const { created } = await call(page, 'apply_changes', {
    revision,
    partAdditions: [
      { partId: 'left', kind: 'box', name: '左の箱', position: [-200, 0, 0], params: cube },
      { partId: 'right', kind: 'box', name: '右の箱', position: [200, 0, 0], params: cube },
    ],
  });
  await page.getByTestId('mode-model').click();
  return created as { left: string; right: string };
}

async function look(page: Page) {
  await waitForStillCamera(page);
  await call(page, 'set_view', { camera: { position: EYE, target: LOOK } });
  await waitForNextFrame(page);
  return projectToScreen(page, EYE, LOOK);
}

/** 右クリックメニューを開く。前のメニューが消える途中では、その上を押してしまうため待つ。 */
async function openMenu(page: Page, at: [number, number]) {
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.mouse.click(...at, { button: 'right' });
  await expect(page.getByTestId('context-mode-model')).toBeVisible();
}

async function closeMenu(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 6 });
}

test('範囲選択：囲む向きで選び方が変わり、右クリックからまとめて操作できる', async ({ page }) => {
  const ids = await setUp(page);
  const at = await look(page);
  const camera = async () => (await call(page, 'set_view')).camera;
  const before = await camera();
  await page.keyboard.press('b');
  await expect(page.getByTestId('tool-range')).toHaveAttribute('aria-pressed', 'true');

  // 左の箱の全体と、右の箱の一部を囲む
  const [start, end] = [at([-330, 0, 220]), at([200, 0, -60])];
  await drag(page, start, end);
  await expect(page.getByTestId('range-box')).toHaveText('全体が入った部品を選ぶ');
  await page.mouse.up();
  expect(await selected(page)).toEqual([ids.left]);
  await drag(page, end, start);
  await expect(page.getByTestId('range-box')).toHaveText('一部でも入った部品を選ぶ');
  await page.mouse.up();
  expect(await selected(page)).toEqual([ids.left, ids.right]);
  // 囲んでいる途中の Esc は、選択もツールも変えない
  await drag(page, start, end);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('range-box')).toHaveCount(0);
  await page.mouse.up();
  expect(await selected(page)).toEqual([ids.left, ids.right]);
  await expect(page.getByTestId('tool-range')).toHaveAttribute('aria-pressed', 'true');
  expect(await camera()).toEqual(before);

  // 何もない場所で右クリックしても、囲んだ部品を操作できる
  await openMenu(page, at([0, 0, 50]));
  await expect(page.getByText('2 個の部品をまとめて操作')).toBeVisible();
  await expect(page.getByTestId('context-tool-range')).toHaveAttribute('aria-current', 'true');
  await page.getByRole('menuitem', { name: 'グループ化' }).click();
  await expect(page.getByTestId('left-panel').getByText('グループ 1')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('left-panel').getByText('グループ 1')).toHaveCount(0);

  // 元に戻してなくなったグループは、操作の対象にしない
  await openMenu(page, at([0, 0, 50]));
  await expect(page.getByTestId('context-copy-ids')).toBeDisabled();
  await closeMenu(page);
  // メニューを閉じる Esc では、ツールを変えない
  await expect(page.getByTestId('tool-range')).toHaveAttribute('aria-pressed', 'true');

  // 色もまとめて変えられ、ほかの部品に繰り返せる
  await drag(page, end, start);
  await page.mouse.up();
  await openMenu(page, at([0, 0, 50]));
  await page.getByTestId('context-color').click();
  await page.getByRole('menuitem', { name: '安全赤' }).click();
  await expect(page.getByTestId('current-color')).toContainText(/#dc4c4c/i);
  await openMenu(page, at([0, 0, 50]));
  await expect(page.getByTestId('context-repeat')).toContainText('繰り返す：色の変更');
  await closeMenu(page);

  // 何もない場所を囲むと、選択を外す
  await drag(page, at([-60, 0, 100]), at([60, 0, 20]));
  await page.mouse.up();
  expect(await selected(page)).toEqual([]);
});

test('右クリック：元に戻した直後に何もない場所を押しても、離れた部品を選ばない', async ({ page }) => {
  await setUp(page);
  const at = await look(page);
  await page.keyboard.press('b');
  await drag(page, at([200, 0, -60]), at([-330, 0, 220]));
  await page.mouse.up();
  await page.keyboard.press('Control+g');
  await expect(page.getByTestId('left-panel').getByText('グループ 1')).toBeVisible();
  await waitForNextFrame(page);
  await page.getByRole('button', { name: '元に戻す' }).evaluate(async (undo: HTMLElement, [clientX, clientY]) => {
    undo.click();
    // 作り直した部品が画面の構成に入るまで待ち、次の描画より先に押す
    await new Promise<void>((done) => {
      const { port1, port2 } = new MessageChannel();
      let turns = 0;
      port1.onmessage = () => (++turns > 5 ? done() : port2.postMessage(0));
      port2.postMessage(0);
    });
    const el = document.elementFromPoint(clientX, clientY)!;
    for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(type, { clientX, clientY, button: 2, buttons: 2, bubbles: true, pointerId: 1, pointerType: 'mouse' }));
  }, at([0, 0, 50]));
  await expect(page.getByTestId('context-copy-ids')).toBeDisabled();
});

test('繰り返し：1つ前の移動・複製を、選んだ部品に繰り返せる', async ({ page }) => {
  const ids = await setUp(page);
  const at = await look(page);
  await openMenu(page, at([-200, -50, 50]));
  await expect(page.getByTestId('context-repeat')).toBeDisabled();
  expect(await selected(page)).toEqual([ids.left]);
  await page.getByTestId('context-tool-move').click();
  await expect(page.getByTestId('tool-move')).toHaveAttribute('aria-pressed', 'true');

  // Z の矢印（原点から上に伸びる）をつかんで持ち上げる
  await page.mouse.move(...at([-200, 0, 150]), { steps: 4 });
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.mouse.move(...at([-200, 0, 350]), { steps: 10 });
  await page.mouse.up();
  const [, , z] = await position(page, ids.left);
  expect(z).toBeGreaterThan(100);

  await openMenu(page, at([200, -50, 50]));
  await expect(page.getByTestId('context-repeat')).toContainText(`繰り返す：移動（Z +${z} mm）`);
  await page.getByTestId('context-repeat').click();
  await expect.poll(() => position(page, ids.right)).toEqual([200, 0, z]);
  await page.keyboard.press('F4');
  await expect.poll(() => position(page, ids.right)).toEqual([200, 0, 2 * z]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => position(page, ids.right)).toEqual([200, 0, z]);

  await page.keyboard.press('Control+d');
  await page.keyboard.press('F4');
  await expect(page.getByTestId('left-panel').getByRole('treeitem')).toHaveCount(4);
});

test('レビュー：選んだ部品の名前を3Dの右上に出し、右クリックから部品IDをコピーできる', async ({ page }) => {
  const ids = await setUp(page);
  const at = await look(page);
  await openMenu(page, at([0, 0, 50]));
  await page.getByTestId('context-mode-review').click();
  await expect(page.getByTestId('mode-review')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('check')).toHaveText('干渉をもう一度調べる');

  // レビューではパネルの幅が違い、部品の映る位置が変わるため、順にクリックして探す
  const chip = page.getByTestId('selected-parts');
  const y = at([0, 0, 50])[1];
  for (let x = 200; x < 1100 && !(await chip.count()); x += 25) {
    for (const dy of [0, -40, 40]) {
      await page.mouse.click(x, y + dy);
      if (await chip.count()) {
        await page.mouse.click(x, y + dy, { button: 'right' });
        break;
      }
    }
  }
  await expect(chip).toContainText('左の箱');
  await page.getByTestId('context-copy-ids').click();
  await expect(page.getByText('部品IDをコピーしました')).toBeVisible();
  expect(await clipboard(page)).toBe(ids.left);

  const box = (await chip.boundingBox())!;
  const panel = (await page.getByTestId('right-panel').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(panel.x);
  await page.getByTestId('close-right-panel').click();
  const opener = (await page.getByTestId('open-right-panel').boundingBox())!;
  expect((await chip.boundingBox())!.y).toBeGreaterThanOrEqual(opener.y + opener.height);
});

test('AI連携：3Dで選んだ部品のIDをコピーして入力欄に貼り付けると、指示に入る', async ({ page }) => {
  const ids = await setUp(page);
  await page.getByTestId(`tree-${ids.right}`).click();
  await page.getByTestId('ai-open').click();
  await expect(page.getByTestId('selected-parts')).toContainText('右の箱');
  await page.getByTestId('ai-extra-add').click();
  await page.getByTestId('ai-copy-ids').click();
  await page.getByTestId('ai-note').click();
  await page.keyboard.press('Control+v');
  await page.keyboard.type(' を 50 mm 広げる');
  await expect(page.getByTestId('ai-note')).toHaveValue(`${ids.right} を 50 mm 広げる`);
  await page.getByTestId('ai-method-paste').click();
  await page.getByTestId('ai-preview').click();
  await expect(page.getByTestId('ai-prompt')).toHaveValue(new RegExp(`${ids.right} を 50 mm 広げる`));
});

test('レビュー：部品の上で右クリックすると、その位置の登録フォームが開く', async ({ page }) => {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await page.getByTestId('mode-review').click();
  await waitForStillCamera(page);
  const item = page.getByTestId('context-comment');
  for (const [fx, fy] of [[0.38, 0.6], [0.38, 0.55], [0.35, 0.6], [0.4, 0.65], [0.38, 0.5]]) {
    await page.mouse.click(1600 * fx, 960 * fy, { button: 'right' });
    if ((await item.innerText()).includes('ここに')) break;
    await page.keyboard.press('Escape');
  }
  await expect(item).toHaveText('ここに指摘を付ける');
  await item.click();
  const form = page.getByRole('dialog', { name: '指摘を付ける' });
  await expect(form).toContainText('動きに付いていきます');
  await page.getByTestId('draft-title').fill('手が届かない');
  await page.getByTestId('draft-submit').click();
  await expect(page.getByTestId('review-list')).toContainText('手が届かない');
});
