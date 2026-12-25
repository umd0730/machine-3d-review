// 外部 AI（MCP）のツールを、ブラウザ版バックエンドの窓口から呼んで確かめる。通信と認証は Go の単体テストで確かめる。
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { waitForNextFrame, waitForSampleFrame, waitForStillCamera } from './viewport';

interface Output {
  error?: string;
  // 結果の形はツールごとに違う
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data?: any;
  image?: { data: string; mimeType: string };
}

const call = (page: Page, tool: string, args: object = {}) =>
  page.evaluate(([t, a]) => (window as unknown as { __machineReviewMcp: { call: (t: string, a: object) => Promise<Output> } }).__machineReviewMcp.call(t, a), [tool, args] as const);
const read = async (page: Page, tool: string, args: object = {}) => {
  const res = await call(page, tool, args);
  expect(res.error).toBeUndefined();
  return res.data;
};
const revision = async (page: Page) => (await read(page, 'get_project')).revision as string;
/** いまの revision を付けて編集する */
const edit = async (page: Page, tool: string, args: object = {}) => call(page, tool, { revision: await revision(page), ...args });

test.beforeEach(async ({ page }) => {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await page.waitForFunction(() => '__machineReviewMcp' in window);
});

test('MCP：編集ツールはすべて revision を必須にし、名前は重ならない', async ({ page }) => {
  const { tools } = await page.evaluate(() => (window as unknown as { __machineReviewMcp: { catalog: { tools: { name: string; readOnly: boolean; inputSchema: { required?: string[] } }[] } } }).__machineReviewMcp.catalog);
  expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
  const editing = tools.filter((t) => t.inputSchema.required?.includes('revision')).map((t) => t.name);
  expect(tools.filter((t) => !t.readOnly && !editing.includes(t.name)).map((t) => t.name)).toEqual(['set_view', 'set_playback']);
});

test('MCP：部品と工程をまとめて変えると画面へすぐ出て、1回で元に戻せる', async ({ page }) => {
  // 通知は短時間で消える。3Dの初回描画で画面が止まる間に見逃さないよう、描画を待ってから操作する
  await waitForSampleFrame(page);
  const res = await edit(page, 'apply_changes', {
    partAdditions: [{ partId: 'cover', kind: 'box', name: '安全カバー', parentId: 'frame', position: [-500, -300, 715], params: { width: 80 } }],
    partChanges: [{ partId: 'chute', position: [190, -300, 705] }],
    actionChanges: [
      { id: 'a1', speed: 1000 },
      { id: 'cover-up', type: 'linear', partId: 'cover', axis: '+z', distance: 50, speed: 100, start: { type: 'afterEnd', refs: ['a6'] } },
    ],
  });
  expect(res.error).toBeUndefined();
  expect(res.data.changed).toBe(true);
  expect(res.data.cycleTimeAfter).toBe(res.data.cycleTime);
  const id = res.data.created.cover;
  await expect(page.getByText('安全カバー').first()).toBeVisible();
  await expect(page.getByTestId('cycle-time')).not.toContainText('2.77');
  await expect(page.getByText(/^AI：/)).toBeVisible();
  const { parts } = await read(page, 'get_parts', { partIds: [id], time: 0 });
  expect(parts[0].world.bounds).toEqual({ min: [-540, -400, 715], max: [-460, -200, 815] });

  await page.getByTestId('undo').click();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(page.getByTestId('undo')).toBeDisabled();
  expect((await read(page, 'list_parts', { query: '安全カバー' })).total).toBe(0);
});

test('MCP：同じ要求の再送と、利用者の編集後の古い要求は反映しない', async ({ page }) => {
  const old = await revision(page);
  const args = { revision: old, partIds: ['chute'] };
  expect((await call(page, 'duplicate_parts', args)).error).toBeUndefined();
  expect((await call(page, 'duplicate_parts', args)).error).toContain('文書が変わっている');
  expect((await read(page, 'list_parts', { query: '排出シュート' })).total).toBe(2);
  // 元に戻しても、前の revision は使えない
  await page.getByTestId('undo').click();
  expect((await call(page, 'duplicate_parts', args)).error).toContain('文書が変わっている');
});

test('MCP：誤りやロック中の部品があれば、何も変えない', async ({ page }) => {
  const before = await revision(page);
  const bad = await edit(page, 'apply_changes', { partChanges: [{ partId: 'chute', position: [0, 0, 0] }, { partId: 'nope', position: [0, 0, 0] }] });
  expect(bad.error).toContain('「nope」が見つかりません');
  expect((await edit(page, 'apply_changes', { actionChanges: [{ id: 'a1', start: { type: 'afterEnd', refs: ['a6'] } }] })).error).toContain('循環');
  expect((await edit(page, 'delete_parts', { partIds: ['pusher'] })).error).toContain('工程 2 件');
  expect((await edit(page, 'delete_parts', { partIds: ['work'] })).error).toContain('2 件の工程で運ぶワークから外れ');
  expect((await edit(page, 'move_parts_to_parent', { partIds: ['frame'], parentId: 'work' })).error).toContain('子部品の下へは移せません');
  expect((await edit(page, 'apply_changes')).error).toContain('何も変更しませんでした');
  const dry = await edit(page, 'apply_changes', { dryRun: true, partChanges: [{ partId: 'chute', position: [0, 0, 0] }] });
  expect(dry.data).toMatchObject({ dryRun: true, changed: false });
  expect(await revision(page)).toBe(before);

  await page.getByTestId('mode-model').click();
  await page.getByRole('treeitem', { name: /光電センサ/ }).click();
  await page.getByTestId('part-menu').click();
  await page.getByRole('menuitem', { name: /ロック/ }).click();
  for (const [tool, args] of [
    ['apply_changes', { partChanges: [{ partId: 'sensor', position: [0, 0, 0] }] }],
    ['delete_parts', { partIds: ['frame'], acknowledgeImpact: true }],
    ['group_parts', { partIds: ['sensor', 'chute'] }],
  ] as const)
    expect((await edit(page, tool, args)).error).toContain('ロック中');
});

test('MCP：AIは自分の操作だけを元に戻せる', async ({ page }) => {
  await edit(page, 'update_project', { name: 'AIが付けた名前' });
  await expect(page.getByTestId('project-name')).toHaveText('AIが付けた名前');
  expect((await edit(page, 'undo')).data.undone).toContain('装置の名前を変更');
  await expect(page.getByTestId('project-name')).toHaveText('ワーク押出し搬送ユニット');
  expect((await edit(page, 'redo')).error).toBeUndefined();

  await page.getByTestId('file-menu').click();
  await page.getByText('装置の名前を変える', { exact: true }).click();
  await page.getByLabel('装置の名前').fill('利用者の名前');
  await page.keyboard.press('Enter');
  expect((await edit(page, 'undo')).error).toContain('利用者によるもの');
  await expect(page.getByTestId('project-name')).toHaveText('利用者の名前');
  expect((await read(page, 'get_project')).history.undo.map((h: { by: string }) => h.by)).toEqual(['user', 'ai']);
});

test('MCP：影響を承知した削除は、画面の選択も外す', async ({ page }) => {
  await read(page, 'set_view', { mode: 'model', selectPartIds: ['pusher'] });
  await expect(page.getByTestId('properties')).toBeVisible();
  const res = await edit(page, 'delete_parts', { partIds: ['pusher'], acknowledgeImpact: true });
  expect(res.data.deleted).toEqual({ nodeCount: 1, actionCount: 2, carryCount: 0, reviewCount: 0 });
  expect((await read(page, 'get_project')).screen.selectedPartIds).toEqual([]);
  expect((await read(page, 'get_sequence')).scheduleErrors).toBeUndefined();
});

test('MCP：レビューの登録・更新・返信ができ、登録時の視点を開ける', async ({ page }) => {
  const added = await edit(page, 'add_review', { title: 'センサがワークに当たる', partId: 'work', position: [130, -65, 835], time: 2 });
  expect(added.data.no).toBe(4);
  await edit(page, 'update_review', { reviewId: added.data.reviewId, status: 'progress', reply: 'センサを 20 mm 下げます' });
  await read(page, 'set_view', { reviewId: added.data.reviewId });
  await expect(page.getByTestId('review-detail')).toContainText('センサを 20 mm 下げます');
  await expect(page.getByTestId('status-progress')).toHaveAttribute('aria-checked', 'true');
  const { reviews } = await read(page, 'list_reviews', { status: 'progress' });
  expect(reviews.at(-1)).toMatchObject({ no: 4, author: 'AI', partName: 'ワーク 120角', time: 2 });
  // 登録した位置は、同じ時刻のワールド座標に戻る（ワークの原点 190,y,815 からの相対）
  expect(reviews.at(-1).localPosition[0]).toBeCloseTo(-60, 0);
  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  expect((await read(page, 'list_reviews')).reviews).toHaveLength(3);
});

test('MCP：撮影は画面の時刻と視点を変えず、再生時刻の指定は画面へ反映する', async ({ page }) => {
  await waitForStillCamera(page);
  await read(page, 'set_playback', { time: 0.5 });
  const before = (await read(page, 'set_view', { view: 'front' })).camera;
  // 床グリッドの濃淡は、次の描画で新しい視点に合う
  await waitForNextFrame(page);
  const at = async (time: number) => call(page, 'capture_screenshot', { time, view: 'iso', maxWidth: 640 });
  const [a, b, a2] = [await at(0), await at(2.2), await at(0)];
  expect(a.data).toMatchObject({ time: 0, width: 640, height: 384 });
  expect(a.image!.mimeType).toBe('image/png');
  expect(a.image!.data).not.toBe(b.image!.data);
  expect(a.image!.data).toBe(a2.image!.data);
  expect((await read(page, 'get_project')).screen.time).toBe(0.5);
  expect((await read(page, 'set_view')).camera).toEqual(before);
  await expect(page.getByTestId('time-readout')).toContainText('0.50');
  // 編集した直後の撮影に、変更が写る
  await edit(page, 'apply_changes', { partChanges: [{ partId: 'chute', position: [190, -300, 1200] }] });
  expect((await at(0)).image!.data).not.toBe(a.image!.data);
  expect((await call(page, 'set_view', { selectPartIds: ['nope'], view: 'top' })).error).toContain('見つかりません');
  expect((await read(page, 'set_view')).camera).toEqual(before);
});

test('MCP：干渉の時間帯を調べ、直した後に無くなったことを確かめられる', async ({ page }) => {
  await waitForSampleFrame(page);
  const check = (args: object = {}) => read(page, 'check_interference', { partIds: ['sensor'], ...args });
  const pairs = (r: { interferences: { parts: { id: string }[] }[] }) => r.interferences.map((i) => i.parts.map((p) => p.id).join('-')).sort();
  const res = await check();
  expect(pairs(res)).toEqual(['pusher-sensor', 'sensor-work']);
  expect(res.alwaysOverlapping).toEqual([]);
  expect((await check({ time: 0 })).interferenceCount).toBe(0);
  await edit(page, 'apply_changes', { partChanges: [{ partId: 'sensor', position: [60, -75, 835] }] });
  expect((await check()).interferenceCount).toBe(0);
});

test('MCP：取込CADの形状を取得し、直した形状へ差し替えられる', async ({ page }) => {
  await page.getByTestId('file-menu').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import').click()]);
  await chooser.setFiles(fileURLToPath(new URL('../../samples/push-unit-cad.glb', import.meta.url)));
  await page.getByRole('alertdialog').getByRole('button', { name: '取り込む' }).click();
  await expect.poll(async () => (await read(page, 'list_parts', { kind: 'importPart' })).total).toBeGreaterThan(0);
  const { parts } = await read(page, 'list_parts', { kind: 'importPart' });
  const part = parts.find((p: { shape: object | null }) => p.shape);
  const { obj } = await read(page, 'get_part_shapes', { partIds: [part.id] });
  expect(obj).toContain(`o ${part.id}`);
  const taller = obj.replace(/^v (\S+) (\S+) (\S+)$/gm, (_: string, x: string, y: string, z: string) => `v ${x} ${y} ${Number(z) * 2}`);
  expect((await edit(page, 'apply_changes', { obj: taller })).error).toBeUndefined();
  const after = (await read(page, 'list_parts', { kind: 'importPart' })).parts.find((p: { id: string }) => p.id === part.id);
  expect(after.shape.max[2]).toBeCloseTo(part.shape.max[2] * 2, 1);
  expect((await edit(page, 'apply_changes', { obj: 'v 0 0 0\nf 1 1 1' })).error).toBeTruthy();
});

test('設定：外部AIの受付を切り替え、一覧から選んだAIの設定をコピーできる', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await expect(page.getByTestId('mcp-dot')).toHaveCount(0);
  await page.getByTestId('more-menu').click();
  await page.getByTestId('settings').click();
  const dialog = page.getByRole('dialog', { name: '設定' });
  await expect(page.getByTestId('mcp-status')).toHaveText('停止中');
  await expect(page.getByTestId('mcp-copy-0')).toBeDisabled();
  await page.getByTestId('mcp-toggle').click();
  await expect(page.getByTestId('mcp-status')).toHaveText('受付中');

  // 画面ではトークンを隠し、コピーには含める
  await expect(page.getByTestId('mcp-snippet')).not.toContainText('browser-preview-token');
  await page.getByTestId('mcp-copy-0').click();
  expect(await clipboard()).toBe('claude mcp add --scope user --transport http machine-review http://127.0.0.1:47831/mcp --header "Authorization: Bearer browser-preview-token"');

  // キーボードだけで別のAIを選ぶ
  await page.getByTestId('mcp-client').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('option')).toHaveCount(7);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('mcp-client')).toHaveText('OpenCode');
  await expect(page.getByTestId('mcp-client')).toBeFocused();
  await expect(page.getByTestId('mcp-snippet')).toContainText('opencode mcp add');
  await page.getByTestId('mcp-client').click();
  await page.getByRole('option', { name: 'T3 Code' }).click();
  await page.getByTestId('mcp-copy-3').click();
  expect(await clipboard()).toBe('Bearer browser-preview-token');

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('mcp-dot')).toBeVisible();
  await page.getByTestId('more-menu').click();
  await page.getByTestId('settings').click();
  await expect(page.getByTestId('mcp-client')).toHaveText('T3 Code');
  await page.getByTestId('mcp-toggle').click();
  await expect(page.getByTestId('mcp-status')).toHaveText('停止中');
});

test('設定：ポートは範囲内だけ変更でき、トークンの作り直しは確認してから行う', async ({ page }) => {
  await page.getByTestId('more-menu').click();
  await page.getByTestId('command-trigger').click();
  await page.getByTestId('command-input').fill('外部AI');
  await page.getByTestId('command-input').press('Enter');
  await page.getByTestId('mcp-toggle').click();
  await page.getByTestId('mcp-details-toggle').click();
  await page.getByTestId('mcp-port').fill('80');
  await expect(page.getByTestId('mcp-port-apply')).toBeDisabled();
  await expect(page.getByText('1024〜65535 の数字で入力してください')).toBeVisible();
  await page.getByTestId('mcp-port').fill('50123');
  await page.getByTestId('mcp-port-apply').click();
  await expect(page.getByTestId('mcp-snippet')).toContainText('127.0.0.1:50123');

  await page.getByTestId('mcp-token-show').click();
  await expect(page.getByTestId('mcp-token')).toHaveText('browser-preview-token');
  await page.getByTestId('mcp-token-new').click();
  await page.getByTestId('confirm-cancel').click();
  await expect(page.getByTestId('mcp-token')).toHaveText('browser-preview-token');
  await page.getByTestId('mcp-token-new').click();
  await page.getByRole('alertdialog').getByRole('button', { name: '作り直す' }).click();
  await expect(page.getByTestId('mcp-token')).not.toHaveText('browser-preview-token');
  await expect(page.getByRole('dialog', { name: '設定' })).toBeVisible();
});

test('MCP：案の一覧を返し、比較画面の表示中も編集中の案だけを編集・撮影する', async ({ page }) => {
  await page.getByTestId('proposal-menu').click();
  await page.getByTestId('proposal-branch').click();
  await page.getByTestId('proposal-name-input').fill('B案');
  await page.getByTestId('branch-submit').click();
  expect((await read(page, 'get_project')).proposals).toMatchObject([{ no: 1, active: false }, { no: 2, name: 'B案', active: true }]);

  await page.getByTestId('mode-compare').click();
  await expect(page.getByTestId('compare-diff-2')).toContainText('基準の案と同じです');
  const shot = async () => (await call(page, 'capture_screenshot', { time: 0, view: 'iso', maxWidth: 640 })).image!.data;
  const before = await shot();
  await edit(page, 'apply_changes', { partChanges: [{ partId: 'chute', position: [190, 1200, 300] }] });
  expect(await shot()).not.toBe(before);
  await expect(page.getByTestId('compare-diff-2')).toContainText('排出シュート：位置');
  await expect(page.getByTestId('compare-diff-1')).toHaveText('—');

  expect((await call(page, 'set_view', { view: 'top' })).error).toContain('比較画面');
  expect((await read(page, 'set_view', { mode: 'model', view: 'top' })).mode).toBe('model');
});
