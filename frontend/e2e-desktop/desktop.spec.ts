// ブラウザ版の E2E では通らない、Windows 版だけの経路を確かめる：
// WebView2 での表示、Windows のファイル選択画面、Go 側の保存・自動保存・復旧データ、ウィンドウの終了、MCP サーバー。
import type { Page } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { appendFileSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectToScreen, waitForNextFrame, type Point } from '../e2e/viewport';
import { expect, test } from './app';

const ASSEMBLY = fileURLToPath(new URL('../node_modules/occt-import-js/test/testfiles/cax-if/as1-oc-214.stp', import.meta.url));

const readProject = (path: string) => {
  const files = unzipSync(readFileSync(path));
  const project = JSON.parse(strFromU8(files['project.json'])) as { meta: { name: string }; nodes: unknown[] };
  return { name: project.meta.name, nodes: project.nodes.length, assets: Object.keys(files).filter((f) => f.startsWith('assets/')) };
};
const status = (page: Page) => page.getByTestId('save-status');

async function rename(page: Page, name: string) {
  await page.getByTestId('file-menu').click();
  await page.getByText('装置の名前を変える', { exact: true }).click();
  await page.getByRole('textbox', { name: '装置の名前' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('project-name')).toContainText(name);
  await expect(status(page)).toContainText('未保存の変更');
}

test('保存と再読込：保存して終了し、起動し直して開くと、同じ内容に戻る', async ({ dir, launch }) => {
  const file = join(dir, '保存 確認.m3r');
  const app = await launch();
  const { page } = app;
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');

  await rename(page, '一回目');
  await page.getByTestId('save').click();
  await app.chooseFile(file);
  await expect(status(page)).toContainText('保存済み');
  expect(readProject(file).name).toBe('一回目');

  // 2回目は保存先を尋ねずに上書きし、前の内容を .bak に残す
  await rename(page, '二回目');
  await page.keyboard.press('Control+s');
  await expect(status(page)).toContainText('保存済み');
  expect(readProject(file).name).toBe('二回目');
  expect(readProject(`${file}.bak`).name).toBe('一回目');

  // 未保存のまま × で閉じると、確認が出て開いたままになる
  await rename(page, '三回目');
  await app.requestClose();
  const guard = page.getByRole('alertdialog', { name: '保存していない変更があります' });
  await expect(guard).toBeVisible();
  expect(app.running).toBe(true);
  await guard.getByRole('button', { name: '保存して続ける' }).click();
  await app.expectExited();
  const saved = readProject(file);
  expect(saved.name).toBe('三回目');

  const again = await launch();
  // 保存して終了したので、復元は尋ねない
  await expect(again.page.getByRole('alertdialog')).toHaveCount(0);
  await expect(again.page.getByTestId('project-name')).not.toContainText('三回目');
  await again.page.keyboard.press('Control+o');
  await again.chooseFile(file);
  await expect(again.page.getByTestId('project-name')).toContainText('三回目');
  await expect(again.page.getByTestId('cycle-time')).toContainText('2.77');
  await expect(status(again.page)).toContainText('保存済み');
  expect((await again.call('get_project')).name).toBe('三回目');
});

test('自動保存：保存先へ上書きし、ほかで変更されたファイルは上書きしない', async ({ dir, launch }) => {
  const file = join(dir, 'auto.m3r');
  const app = await launch();
  const { page } = app;
  // 1分の間隔を実際には待たず、アプリが見る現在時刻だけを進める。
  // page.clock は描画のタイマーも差し替え、CI では操作が 1 回 10 秒ほどに遅くなるため使わない
  const nextAutoSave = () =>
    page.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 60_000;
    });
  await rename(page, '手動で保存');
  await page.getByTestId('save').click();
  await app.chooseFile(file);
  await expect(status(page)).toContainText('保存済み');

  await rename(page, '自動で保存');
  expect(readProject(file).name).toBe('手動で保存');
  await nextAutoSave();
  await expect(status(page)).toContainText('保存済み', { timeout: 15_000 });
  expect(readProject(file).name).toBe('自動で保存');

  // 共有フォルダーで、ほかの人が書き換えた場合に当たる
  appendFileSync(file, 'changed outside');
  const outside = readFileSync(file);
  await rename(page, '上書きしない');
  await nextAutoSave();
  await expect(page.getByText('自動保存できませんでした', { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(readFileSync(file).equals(outside)).toBe(true);
});

test('CAD取込：STEPの組立を取り込んで選び、保存して開き直しても、開けないファイルを選んだ後も形状が残る', async ({ dir, launch }) => {
  const file = join(dir, 'assembly.m3r');
  // 入力する文字数を減らすため、短いパスへ写す
  const step = join(dir, 'as1-oc-214.stp');
  copyFileSync(ASSEMBLY, step);
  const app = await launch();
  const { page } = app;
  await page.getByTestId('file-menu').click();
  await page.getByText('新しい装置', { exact: true }).click();
  await page.getByTestId('empty-import').click();
  await app.chooseFile(step);
  await page.getByRole('alertdialog', { name: 'モデルの上方向を選んでください' }).getByRole('button', { name: '取り込む' }).click();
  // 描画の遅い環境では、クリックの応答を待つ間に取込が終わり、9秒で消える通知を見逃す。残る結果で確かめる
  await expect.poll(async () => (await app.call('list_parts', { kind: 'importRoot' })).parts.length, { timeout: 60_000 }).toBe(1);

  // 3D のクリックで組立全体を、ダブルクリックで中の部品を選ぶ
  const root = (await app.call('list_parts', { kind: 'importRoot' })).parts[0].id;
  const plate = (await app.call('list_parts', { query: 'plate' })).parts[0].id;
  const selected = async () => (await app.call('get_project')).screen.selectedPartIds;
  const { min, max } = (await app.call('get_parts', { partIds: [plate] })).parts[0].world.bounds;
  const spot: Point = [min[0] + 6, min[1] + 6, max[2]];
  const camera: Point = [spot[0], spot[1] - 100, spot[2] + 600];
  // 取込の直後は全体を映す移動が続き、先に視点を決めても上書きされるため、止まるのを待つ
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify((await app.call('set_view', {})).camera);
      const still = now === last;
      last = now;
      return still;
    }, { intervals: [1000] })
    .toBe(true);
  await app.call('set_view', { camera: { position: camera, target: spot }, selectPartIds: [] });
  await waitForNextFrame(page);
  const at = (await projectToScreen(page, camera, spot))(spot);
  await page.mouse.click(...at);
  await expect.poll(selected).toEqual([root]);
  await page.waitForTimeout(600); // 続けてのクリックをダブルクリックと区別する
  await page.mouse.dblclick(...at);
  await expect.poll(selected).toEqual([plate]);

  await page.getByTestId('save').click();
  await app.chooseFile(file);
  await expect(status(page)).toContainText('保存済み');
  expect(readProject(file).assets).toHaveLength(1);
  await app.requestClose();
  await app.expectExited();
  expect(existsSync(file)).toBe(true);

  const again = await launch();
  await again.page.keyboard.press('Control+o');
  await again.chooseFile(file);
  await expect(status(again.page)).toContainText('保存済み');
  await again.page.getByTestId('mode-model').click(); // 起動直後は「動作作成」が開いている
  await expect(again.page.getByTestId(`tree-${root}`)).toBeVisible();
  // 形状も読み直せていれば、部品の大きさが保存前と同じになる
  await expect.poll(async () => (await again.call('get_parts', { partIds: [plate] })).parts[0].world.bounds, { timeout: 60_000 }).toEqual({ min, max });

  // 開けないファイルを選んでも、今の装置の形状を失わずに保存できる
  const newer = join(dir, 'newer.m3r');
  writeFileSync(newer, zipSync({ 'project.json': strToU8(JSON.stringify({ format: 'machine-review-project', version: 99, nodes: [] })) }));
  await again.page.keyboard.press('Control+o');
  await again.chooseFile(newer);
  await expect(again.page.getByText('ファイルを開けませんでした', { exact: true })).toBeVisible();
  await rename(again.page, '開けなかった後');
  await again.page.keyboard.press('Control+s');
  await expect(status(again.page)).toContainText('保存済み');
  const kept = readProject(file);
  expect(kept.name).toBe('開けなかった後');
  expect(kept.assets).toHaveLength(1);
});

test('ライセンス：exe に含めた全文を画面で読める', async ({ launch }) => {
  const { page } = await launch();
  await expect(page.getByTestId('cycle-time')).toContainText('2.77');
  await page.getByTestId('more-menu').click();
  await page.getByTestId('license').click();
  const dialog = page.getByTestId('license-dialog');
  const sections = {
    app: 'Apache License',
    step: 'GNU LESSER GENERAL PUBLIC LICENSE',
    screen: '@react-three/fiber',
    host: 'github.com/wailsapp/wails/v3',
    fonts: 'SIL OPEN FONT LICENSE',
  };
  for (const [id, text] of Object.entries(sections)) await expect(dialog.getByTestId(`license-${id}`).locator('pre')).toContainText(text);
});
