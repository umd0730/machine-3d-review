// ワークの運搬、終点の矢印、密着の表示と面合わせ、ロボット、旧形式のファイルを、画面の操作で確かめる。
import { expect, test, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { projectToScreen, waitForNextFrame, waitForSampleFrame, waitForStillCamera, type Point } from './viewport';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 結果の形はツールごとに違う
const call = async (page: Page, tool: string, args: object = {}): Promise<any> => {
  const res = await page.evaluate(
    ([t, a]) => (window as unknown as { __machineReviewMcp: { call: (t: string, a: object) => Promise<{ error?: string; data?: unknown }> } }).__machineReviewMcp.call(t, a),
    [tool, args] as const,
  );
  expect(res.error).toBeUndefined();
  return res.data;
};
const edit = async (page: Page, changes: object) => call(page, 'apply_changes', { revision: (await call(page, 'get_project')).revision, ...changes });
const partNamed = async (page: Page, name: string) => (await call(page, 'list_parts', { query: name })).parts[0];
const actions = async (page: Page) => (await call(page, 'get_sequence')).actions;

/** 新規プロジェクトを作り、部品を並べる。 */
async function setUp(page: Page, partAdditions: object[]): Promise<Record<string, string>> {
  await page.goto('');
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await page.waitForFunction(() => '__machineReviewMcp' in window);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await expect(page.getByTestId('empty-import')).toBeVisible();
  const { created } = await edit(page, { partAdditions });
  await page.getByTestId('mode-model').click();
  return created;
}

/** 視点を決めて、ワールド座標の点が映る画面上の位置を求める関数を返す。 */
async function view(page: Page, position: Point, target: Point) {
  await waitForStillCamera(page);
  await call(page, 'set_view', { camera: { position, target } });
  await waitForNextFrame(page);
  return projectToScreen(page, position, target);
}

const LINE = [
  { partId: 'cv', kind: 'conveyor', name: 'コンベア', params: { length: 1000, width: 200, beltHeight: 90 } },
  { partId: 'work', kind: 'box', name: 'ワーク', position: [-400, 0, 100], params: { width: 100, depth: 100, height: 80 } },
  { partId: 'stop', kind: 'box', name: '当て板', position: [300, 0, 110], params: { width: 40, depth: 200, height: 60 } },
];

test('運搬：コンベアに動作を付けると載っているワークを運び、「当たるまで」で止まる位置に合わせられる', async ({ page }) => {
  const ids = await setUp(page, LINE);
  await page.getByTestId(`tree-${ids.cv}`).click();
  await page.getByTestId('make-motion').click();
  const carry = page.getByTestId('carry-section');
  await expect(carry.getByRole('listitem')).toHaveText(['ワーク']);

  // ワークの前面 -350 から、当て板の手前の面 280 まで
  const contact = page.getByTestId('travel-contact');
  await expect(contact).toContainText('「当て板」に当たるまで');
  await contact.click();
  await expect(page.getByTestId('action-distance')).toHaveValue('630.0');
  await expect(contact).toHaveAttribute('aria-pressed', 'true');

  const { cycleTime } = await call(page, 'get_project');
  const at = async (time: number) => (await call(page, 'get_parts', { partIds: [ids.work], time })).parts[0].world.position;
  expect(await at(0)).toEqual([-400, 0, 100]);
  expect(await at(cycleTime)).toEqual([230, 0, 100]);

  // 外すと動かなくなる
  await carry.getByRole('button', { name: '「ワーク」を運ぶワークから外す' }).click();
  expect(await at(cycleTime)).toEqual([-400, 0, 100]);
});

test('運搬：シリンダは空走してからワークを押し、戻りの工程ではワークを残して戻る', async ({ page }) => {
  const ids = await setUp(page, [
    { partId: 'cyl', kind: 'airCylinder', name: 'シリンダ', position: [0, 0, 50], params: { bore: 32, stroke: 200, rodLength: 30, padSize: 60 } },
    // 先端の面は stroke+rodLength+75 = 305。ワークの手前の面まで 20 mm 空いている
    { partId: 'work', kind: 'box', name: 'ワーク', position: [375, 0, 0], params: { width: 100, depth: 100, height: 100 } },
  ]);
  await page.getByTestId(`tree-${ids.cyl}`).click();
  await page.getByTestId('make-motion').click();
  await expect(page.getByTestId('carry-section').getByRole('listitem')).toHaveText(['ワーク']);
  await expect(page.getByTestId('action-carry-after')).toHaveValue('20.0');
  const distance = page.getByTestId('action-distance');
  await distance.fill('120');
  await distance.press('Enter');
  await page.getByTestId('add-return').click();

  const list = await actions(page);
  expect(list).toHaveLength(2);
  expect(list[1]).toMatchObject({ axis: '-x', distance: 120, start: { type: 'afterEnd', refs: [list[0].id] } });
  const at = async (time: number) => (await call(page, 'get_parts', { partIds: [ids.work], time })).parts[0].world.position[0];
  expect(await at(list[0].endTime)).toBeCloseTo(475, 1);
  expect(await at(list[1].endTime)).toBeCloseTo(475, 1);
});

test('運搬：3Dの矢印をドラッグして移動量を変え、1回で元に戻せる', async ({ page }) => {
  const ids = await setUp(page, LINE);
  await page.getByTestId(`tree-${ids.cv}`).click();
  await page.getByTestId('make-motion').click();
  const distance = page.getByTestId('action-distance');
  await distance.fill('300');
  await distance.press('Enter');
  const at = await view(page, [0, -2600, 900], [0, 0, 100]);
  await expect(page.getByTestId('motion-tip')).toHaveText('300 mm');
  // 矢印は、ワークの前面の中央（X=-350、Z=140）から移動量だけ先にある
  const from = at([-50, 0, 140]);
  await page.mouse.move(from[0] + 8, from[1], { steps: 3 });
  await page.mouse.down();
  const mid = at([100, 0, 140]);
  await page.mouse.move(mid[0] + 8, mid[1], { steps: 8 });
  await expect(page.getByTestId('live-edit')).toContainText('450 mm');
  // 当て板に当たる位置の近くでは、ぴったりの値に吸着する
  const near = at([276, 0, 140]);
  await page.mouse.move(near[0] + 8, near[1], { steps: 8 });
  await expect(page.getByTestId('live-edit')).toContainText('当て板に当たる位置');
  await page.mouse.up();
  await expect(distance).toHaveValue('630.0');
  await page.keyboard.press('Control+z');
  await expect(distance).toHaveValue('300.0');
});

test('密着：すき間と重なりを数値で示し、ボタンで密着させられる', async ({ page }) => {
  const ids = await setUp(page, [LINE[0], { ...LINE[1], position: [-400, 0, 112] }]);
  await page.getByTestId(`tree-${ids.work}`).click();
  const below = page.getByTestId('contact--z');
  await expect(below).toContainText('コンベア');
  await expect(below).toContainText('12 mm');
  await below.getByRole('button', { name: '下の「コンベア」に付ける' }).click();
  await expect(page.getByTestId('pos-z')).toHaveValue('100.0');
  await expect(below).toContainText('密着');
  await page.getByTestId('pos-z').fill('95');
  await page.getByTestId('pos-z').press('Enter');
  await expect(below).toContainText('重なり 5 mm');
});

test('密着：移動の矢印をドラッグすると、相手の面に吸着する', async ({ page }) => {
  const ids = await setUp(page, [LINE[0], { ...LINE[1], position: [-400, 0, 150] }]);
  await page.getByTestId(`tree-${ids.work}`).click();
  await page.getByTestId('tool-move').click();
  const at = await view(page, [-400, -2000, 400], [-400, 0, 150]);
  // Z の矢印（原点から上に伸びる）をつかみ、ベルト上面の少し上まで下げる
  const grip = at([-400, 0, 265]);
  await page.mouse.move(...grip, { steps: 4 });
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.mouse.move(...at([-400, 0, 218]), { steps: 10 });
  await expect(page.getByTestId('live-edit')).toContainText('コンベアに密着');
  await page.mouse.up();
  await expect(page.getByTestId('pos-z')).toHaveValue('100.0');
});

test('面合わせ：2つの面を順にクリックすると、向きもそろえて密着する', async ({ page }) => {
  const ids = await setUp(page, [
    { partId: 'base', kind: 'box', name: 'ベース', params: { width: 300, depth: 300, height: 100 } },
    { partId: 'plate', kind: 'box', name: 'プレート', position: [-350, -100, 0], rotation: [0, 0, 30], params: { width: 120, depth: 40, height: 80 } },
  ]);
  const at = await view(page, [-300, -2200, 1300], [-100, 0, 50]);
  await page.keyboard.press('a');
  await expect(page.getByTestId('tool-mate')).toHaveAttribute('aria-pressed', 'true');
  // プレートの手前の面（ローカル -Y）の中心 → ベースの手前の面
  const [s, c] = [Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)];
  await page.mouse.click(...at([-350 + 20 * s, -100 - 20 * c, 40]));
  await expect(page.getByRole('status').filter({ hasText: '付ける相手の面' })).toBeVisible();
  await page.mouse.click(...at([0, -150, 50]));
  await expect(page.getByTestId('contact-+y')).toContainText('密着');
  const { parts } = await call(page, 'get_parts', { partIds: [ids.plate] });
  expect(parts[0].world.bounds.max[1]).toBeCloseTo(-150, 0);
  // 横に離れていたので、ベースの左端（X=-150）まで寄る
  expect(parts[0].world.bounds.min[0]).toBeCloseTo(-150, 0);
  // 傾き 30° が無くなり、面どうしが平行になる
  expect(parts[0].world.bounds.max[1] - parts[0].world.bounds.min[1]).toBeCloseTo(40, 0);
  await page.keyboard.press('Control+z');
  expect((await partNamed(page, 'プレート')).position).toEqual([-350, -100, 0]);
});

test('ロボット：選んだままチャックを追加すると手先に付き、手先の動きに付いていく', async ({ page }) => {
  await page.goto('');
  await page.waitForFunction(() => '__machineReviewMcp' in window);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await page.getByTestId('add-robotArm').click();
  // パレットを開いたまま、選んでいるロボットの手先に続けて付ける
  await page.getByTestId('add-gripper').click();
  await page.getByTestId('close-palette').click();
  await expect(page.locator('[data-testid^="tree-"]')).toHaveCount(2);
  const { parts } = await call(page, 'list_parts');
  const [robot, gripper] = [parts.find((p: { kind: string }) => p.kind === 'robotArm'), parts.find((p: { kind: string }) => p.kind === 'gripper')];
  expect(gripper.parentId).toBe(robot.id);
  expect(gripper.position).toEqual([robot.params.reach * 0.6, 0, robot.params.reach * 0.5]);

  await edit(page, { actionChanges: [{ id: 'down', type: 'linear', partId: robot.id, axis: '-z', distance: 80, speed: 200 }] });
  const z = async (time: number) => (await call(page, 'get_parts', { partIds: [gripper.id], time })).parts[0].world.position[2];
  expect((await z(0)) - (await z(10))).toBeCloseTo(80, 1);
});

test('旧形式：Yが上だったファイルを開くと、Zが上の配置に直して知らせる', async ({ page }) => {
  await page.goto('');
  await page.waitForFunction(() => '__machineReviewMcp' in window);
  const { project } = JSON.parse(readFileSync(new URL('../src/domain/fixtures/project-v1.json', import.meta.url), 'utf8'));
  await page.getByTestId('file-menu').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: /^開く…/ }).click()]);
  await chooser.setFiles({ name: 'old.m3r', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'project.json': strToU8(JSON.stringify(project)) })) });
  await expect(page.getByText(/以前の形式|旧形式|Z が上|Zが上/).first()).toBeVisible();
  // 旧 [130, 835, 75]（Yが上）→ 新 [130, -75, 835]（Zが上）
  expect((await partNamed(page, '光電センサ')).position).toEqual([130, -75, 835]);
  expect((await call(page, 'get_sequence')).scheduleErrors).toBeUndefined();
});

test('取込：横倒しのモデルを、位置を保ったまま90°起こせる', async ({ page }) => {
  await page.goto('');
  await page.waitForFunction(() => '__machineReviewMcp' in window);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('empty-import').click()]);
  await chooser.setFiles(fileURLToPath(new URL('../../samples/stopper-bracket.stl', import.meta.url)));
  await page.getByRole('alertdialog').getByRole('button', { name: '取り込む' }).click();
  await expect(page.getByText('「stopper-bracket.stl」を取り込みました', { exact: true })).toBeVisible({ timeout: 30_000 });
  const root = (await call(page, 'list_parts', { kind: 'importRoot' })).parts[0];
  await page.getByTestId(`tree-${root.id}`).click();
  for (const [axis, v] of [['x', '50'], ['y', '300']]) {
    await page.getByTestId(`pos-${axis}`).fill(v);
    await page.getByTestId(`pos-${axis}`).press('Enter');
  }
  await page.getByRole('button', { name: '横倒しを90°起こす' }).click();
  const after = (await call(page, 'list_parts', { kind: 'importRoot' })).parts[0];
  expect(after.rotation).toEqual([90, 0, 0]);
  expect(after.position).toEqual([50, 300, root.position[2]]);
});

test('取込：上方向をファイルの種類ごとに選べ、選択を次回も覚えている', async ({ page }) => {
  await page.goto('');
  await page.waitForFunction(() => '__machineReviewMcp' in window);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  const step = fileURLToPath(new URL('./fixtures/black-edges.step', import.meta.url));
  const [stl, obj, glb] = ['stopper-bracket.stl', 'sensor-bracket.obj', 'push-unit-cad.glb'].map((f) => fileURLToPath(new URL(`../../samples/${f}`, import.meta.url)));
  const dialog = page.getByRole('alertdialog', { name: 'モデルの上方向を選んでください' });
  const axis = (kind: string, up: 'Zが上' | 'Yが上') => dialog.getByRole('radiogroup', { name: `${kind}の上方向` }).getByRole('radio', { name: up });
  const ok = dialog.getByRole('button', { name: '取り込む' });
  const pick = async (files: string[]) => {
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+i')]);
    await chooser.setFiles(files);
  };
  const roots = async () =>
    Object.fromEntries((await call(page, 'list_parts', { kind: 'importRoot' })).parts.map((p: { name: string; rotation: number[] }) => [p.name, p.rotation]));

  // 初回は、規格で決まっている GLB だけが Y。取り消すと何も取り込まず、選択も覚えない
  await pick([step, stl, obj, glb]);
  await expect(ok).toBeFocused();
  for (const kind of ['STEP', 'STL', 'OBJ']) await expect(axis(kind, 'Zが上')).toBeChecked();
  await expect(axis('GLB・glTF', 'Yが上')).toBeChecked();
  await axis('STL', 'Yが上').click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await roots()).toEqual({});

  // 種類ごとに違う向きを選べる
  await pick([step, stl, obj, glb]);
  await expect(axis('STL', 'Zが上')).toBeChecked();
  await axis('STEP', 'Yが上').click();
  await axis('OBJ', 'Yが上').click();
  await axis('GLB・glTF', 'Zが上').click();
  await ok.click();
  await expect(page.getByText('CADを 4 件取り込みました', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await roots()).toEqual({
    'black-edges.step': [90, 0, 0],
    'stopper-bracket.stl': [0, 0, 0],
    'sensor-bracket.obj': [90, 0, 0],
    'push-unit-cad.glb': [-90, 0, 0],
  });

  // 起動し直しても前回の選択が初期値になる。取り込む種類だけを尋ね、キー操作は確認の中に留まる
  await page.reload();
  await page.waitForFunction(() => '__machineReviewMcp' in window);
  // 3D の初回描画で画面が長く止まると、キー操作から時間が経ちすぎて、ブラウザがファイル選択を開かないことがある（CI の失敗からの推定）
  await waitForSampleFrame(page);
  await pick([step]);
  await expect(dialog.getByRole('radiogroup')).toHaveCount(1);
  await expect(axis('STEP', 'Yが上')).toBeChecked();
  await expect(ok).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(axis('STEP', 'Zが上')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(ok).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByText('「black-edges.step」を取り込みました', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await roots()).toEqual({ 'black-edges.step': [90, 0, 0] });
});

test('取込：3DでSTEPの組立をクリックすると全体を選び、ダブルクリックで中の部品を選べる', async ({ page }) => {
  await page.goto('');
  await page.waitForFunction(() => '__machineReviewMcp' in window);
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await expect(page.getByTestId('empty-import')).toBeVisible();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+i')]);
  await chooser.setFiles(fileURLToPath(new URL('../node_modules/occt-import-js/test/testfiles/cax-if/as1-oc-214.stp', import.meta.url)));
  await page.getByRole('alertdialog', { name: 'モデルの上方向を選んでください' }).getByRole('button', { name: '取り込む' }).click();
  await expect(page.getByText('「as1-oc-214.stp」を取り込みました', { exact: true })).toBeVisible({ timeout: 30_000 });
  const root = (await call(page, 'list_parts', { kind: 'importRoot' })).parts[0].id;
  const plate = (await partNamed(page, 'plate')).id;
  const selected = async () => (await call(page, 'get_project')).screen.selectedPartIds;

  // 底板の上面のうち、ほかの部品に隠れない隅を真上から見る
  const { min, max } = (await call(page, 'get_parts', { partIds: [plate] })).parts[0].world.bounds;
  const spot: Point = [min[0] + 6, min[1] + 6, max[2]];
  const at = (await view(page, [spot[0], spot[1] - 100, spot[2] + 600], spot))(spot);
  await page.keyboard.press('Escape');
  expect(await selected()).toEqual([]);

  await page.mouse.click(...at);
  await expect.poll(selected).toEqual([root]);
  await page.waitForTimeout(600); // 続けてのクリックをダブルクリックと区別する
  await page.mouse.click(...at);
  await expect.poll(selected).toEqual([root]);
  await page.waitForTimeout(600);
  await page.mouse.dblclick(...at);
  await expect.poll(selected).toEqual([plate]);
  await expect(page.getByTestId(`tree-${plate}`)).toBeInViewport(); // 一覧でも、閉じていた段を開いて示す

  // 選択をやめると、組立全体の選択に戻る。面合わせも組立ごと動かす
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  await page.keyboard.press('a');
  await page.mouse.click(...at);
  await expect.poll(selected).toEqual([root]);
});

// ---------------- ロボットの登録位置 ----------------

const CELL = [
  { partId: 'rb', kind: 'robotArm', name: 'ロボット' },
  { partId: 'hand', kind: 'gripper', name: 'チャック', parentId: 'rb', position: [540, 0, 450], params: { opening: 80 } },
  { partId: 'cv', kind: 'conveyor', name: 'コンベア', position: [450, 450, 0], params: { length: 800, width: 200, beltHeight: 190 } },
  { partId: 'work', kind: 'box', name: 'ワーク', position: [450, 450, 200], params: { width: 100, depth: 60, height: 80 } },
  { partId: 'tray', kind: 'tray', name: 'コンテナ', position: [450, -450, 0] },
];
const choose = async (page: Page, testId: string, name: string) => {
  await page.getByTestId(testId).click();
  await page.getByRole('option', { name, exact: true }).click();
};

test('ロボット：ワークと置き先を選ぶだけで、取って置く工程を作れる', async ({ page }) => {
  const ids = await setUp(page, CELL);
  await page.getByTestId(`tree-${ids.rb}`).click();
  await page.getByTestId('mode-motion').click();
  await page.getByTestId('open-pick-place').click();
  await choose(page, 'pp-work', 'ワーク');
  await choose(page, 'pp-place', '「コンテナ」の上');
  await page.getByTestId('pp-create').click();
  await expect(page.getByText('工程 1〜8 を作りました')).toBeVisible();

  const seq = await call(page, 'get_sequence');
  expect(seq.actions.map((a: { name: string }) => a.name)).toEqual(['ワークの上へ', 'ワークへ下降', 'つかむ', '持ち上げ', '置く位置の上へ', '置く位置へ下降', '放す', '退避']);
  expect(seq.points.map((p: { name: string; problem?: string }) => [p.name, p.problem])).toEqual([['ワークを取る', undefined], ['コンテナに置く', undefined]]);
  // 爪の開き 80 mm から、幅 60 mm の側をつかむ
  expect(seq.actions[2]).toMatchObject({ partId: ids.hand, axis: '-x', distance: 10 });
  const at = async (id: string, time: number) => (await call(page, 'get_parts', { partIds: [id], time })).parts[0].world;
  const work = (await at(ids.work, 99)).position;
  expect(work[0]).toBeCloseTo(450, 1);
  expect(work[1]).toBeCloseTo(-450, 1);
  expect(work[2]).toBeCloseTo(4, 1); // コンテナの底板の上
  // 持ち上げたときは、ワークが 100 mm 上がる
  expect((await at(ids.work, seq.actions[3].endTime)).position[2]).toBeCloseTo(300, 1);
  const { interferences } = await call(page, 'check_interference', {});
  expect(interferences).toEqual([]);

  // 1回で元に戻せる
  await page.getByTestId('viewport').click({ position: { x: 800, y: 200 } });
  await page.keyboard.press('Control+z');
  expect((await call(page, 'get_sequence')).actions).toEqual([]);
  expect((await call(page, 'get_sequence')).points).toBeUndefined();
});

test('ロボット：手先の位置を登録して3Dで動かすと、その位置を使う工程がすべて変わる', async ({ page }) => {
  const ids = await setUp(page, CELL);
  await page.getByTestId(`tree-${ids.rb}`).click();
  await page.getByTestId('mode-motion').click();
  await page.getByTestId('add-point').click();
  await expect(page.getByTestId('point-editor')).toBeVisible();
  await expect(page.getByTestId('teach-label')).toHaveText('位置 1');
  const points = async () => (await call(page, 'get_sequence')).points;
  expect((await points())[0].position).toEqual([540, 0, 450]);

  // 上向きの矢印をドラッグして、手先を上へ動かす
  const to = await view(page, [600, -3500, 700], [450, 0, 400]);
  const [x, y] = to([540, 0, 450]);
  const above = to([540, 0, 650]);
  const grabAt = [x, y - 60];
  await page.mouse.move(grabAt[0], grabAt[1]);
  await page.mouse.down();
  await page.mouse.move(grabAt[0], grabAt[1] + (above[1] - y) / 2, { steps: 5 });
  await page.mouse.move(grabAt[0], grabAt[1] + (above[1] - y), { steps: 5 });
  await expect(page.getByTestId('live-edit')).toContainText('位置 1');
  await page.mouse.up();
  const [moved] = await points();
  expect(moved.position[0]).toBeCloseTo(540, 1);
  expect(moved.position[2]).toBeGreaterThan(600);
  expect(moved.position[2]).toBeLessThan(700);

  // 部品をつかむ位置に合わせ、2つの工程で使う
  await choose(page, 'point-align', 'ワーク');
  expect((await points())[0].position.slice(0, 2)).toEqual([450, 450]);
  await page.getByTestId('point-to-action').click();
  await expect(page.getByTestId('point-motion')).toBeVisible();
  await page.getByTestId('action-approach').fill('120');
  await page.getByTestId('action-approach').press('Enter');
  await page.getByTestId('close-action').click();
  await page.getByTestId('point-to-action').click();
  await page.getByTestId('path-line').click();
  await expect(page.getByTestId('robot-points')).toContainText('使っている 2 工程がすべて変わります');
  await expect(page.getByTestId('point-motion')).toContainText('手先の移動量 120 mm');
  const before = (await call(page, 'get_parts', { partIds: [ids.hand], time: 99 })).parts[0].world.position;
  await page.getByTestId('point-pos-x').fill('400');
  await page.getByTestId('point-pos-x').press('Enter');
  const after = (await call(page, 'get_parts', { partIds: [ids.hand], time: 99 })).parts[0].world.position;
  expect(after[0] - before[0]).toBeCloseTo(-50, 1);

  // 届かない位置は、その場で知らせる
  await page.getByTestId('point-pos-x').fill('2000');
  await page.getByTestId('point-pos-x').press('Enter');
  await expect(page.getByTestId('point-motion').getByRole('alert')).toContainText('手先が届きません');
});

test('ロボット：方向と距離で作った工程を、登録位置へ動かす工程に変えられる', async ({ page }) => {
  const ids = await setUp(page, CELL);
  await edit(page, { actionChanges: [{ id: 'down', name: '下降', type: 'linear', partId: ids.rb, axis: '-z', distance: 100, speed: 200, accelTime: 0 }] });
  await page.getByTestId('mode-motion').click();
  await page.getByTestId('bar-down').click();
  await page.getByTestId('motion-point').click();
  const seq = await call(page, 'get_sequence');
  // 動きの行き先は変わらない
  expect(seq.points[0].position).toEqual([540, 0, 350]);
  expect(seq.actions[0]).toMatchObject({ type: 'point', pointId: seq.points[0].id, travel: 100 });
  expect(seq.cycleTime ?? seq.actions[0].endTime).toBeCloseTo(0.5, 2);
});

test('ロボット：動きの種類は矢印キーで移っただけでは変えず、決めた種類だけで経路が決まる', async ({ page }) => {
  const ids = await setUp(page, CELL);
  await edit(page, { actionChanges: [{ id: 'turn', name: '旋回', type: 'rotary', partId: ids.rb, axis: '+z', distance: 90, speed: 90, accelTime: 0 }] });
  await page.getByTestId('mode-motion').click();
  await page.getByTestId('bar-turn').click();
  const kind = page.getByRole('radiogroup', { name: '動きの種類' });
  const [point, linear, rotary] = ['登録位置', '直動', '回転'].map((name) => kind.getByRole('radio', { name }));
  const play = page.getByTestId('play');
  const before = await actions(page);

  // 回転から直動を通って登録位置まで移っても、工程は変わらない
  await rotary.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(linear).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(point).toBeFocused();
  await expect(rotary).toBeChecked();
  expect(await actions(page)).toEqual(before);

  // Space で決めると、回転から直接クリックした場合と同じ関節の経路になる。再生は始まらない
  await page.keyboard.press('Space');
  await expect(point).toBeChecked();
  await expect(point).toBeFocused();
  await expect(page.getByTestId('path-joint')).toBeChecked();
  await expect(play).toHaveAttribute('aria-label', '再生');
  expect((await call(page, 'get_sequence')).points).toHaveLength(1);

  // 選択中の「登録位置」を押し直しても、選んだ動き方は戻らない
  await page.getByTestId('path-line').click();
  await point.click();
  await point.press('Enter');
  await expect(page.getByTestId('path-line')).toBeChecked();

  // 動き方の変更と種類の変更の2回で元に戻り、フォーカスは戻った先の種類に移る
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('path-joint')).toBeChecked();
  await expect(point).toBeChecked();
  await page.keyboard.press('Control+z');
  await expect(rotary).toBeChecked();
  await expect(rotary).toBeFocused();
  expect(await actions(page)).toEqual(before);
  expect((await call(page, 'get_sequence')).points).toBeUndefined();
});

test('動きの固定：切替欄が消えても、向きの選択や「細かい調整」にフォーカスが移る', async ({ page }) => {
  const ids = await setUp(page, [{ partId: 'cyl', kind: 'airCylinder', name: 'シリンダ', position: [0, 0, 50] }]);
  const motion = { partId: ids.cyl, axis: '+x', distance: 90, speed: 90 };
  await edit(page, { actionChanges: [{ id: 'push', name: '押す', type: 'rotary', ...motion }, { id: 'hold', name: '保持', type: 'wait', waitTime: 1 }] });
  await edit(page, { actionChanges: [{ id: 'hold', type: 'rotary', ...motion }] });
  await page.getByTestId('mode-motion').click();
  const kind = page.getByRole('radiogroup', { name: '動きの種類' });
  const rotary = kind.getByRole('radio', { name: '回転' });
  const forward = page.getByRole('radio', { name: '前進（出す）' });
  const play = page.getByTestId('play');

  // 「待つ」に戻る操作では向きもなくなるため、「細かい調整」の見出しに移る
  await page.getByTestId('bar-hold').click();
  await rotary.focus();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('action-wait')).toBeVisible();
  await expect(page.getByTestId('disclosure-motion-advanced-toggle')).toBeFocused();

  // 直動を選ぶと、向きが決まるため切替欄は消え、選ばれている向きに移る
  await page.getByTestId('bar-push').click();
  await rotary.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(kind.getByRole('radio', { name: '直動' })).toBeFocused();
  await expect(rotary).toBeChecked();
  await page.keyboard.press('Space');
  await expect(kind).toHaveCount(0);
  await expect(forward).toBeChecked();
  await expect(forward).toBeFocused();
  await expect(play).toHaveAttribute('aria-label', '再生');

  // 元に戻すと切替欄が戻る。そこから「やり直し」で消えても、同じく向きに移る
  await page.keyboard.press('Control+z');
  await expect(rotary).toBeChecked();
  await rotary.focus();
  await page.keyboard.press('Control+y');
  await expect(kind).toHaveCount(0);
  await expect(forward).toBeFocused();
});
