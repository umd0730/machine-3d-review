import { expect, type Page } from '@playwright/test';

/** サンプル画面ではヘッダーと MCP が 3D より先に使える。背景色が描かれた最初のフレームを待つ。 */
export async function waitForSampleFrame(page: Page) {
  const canvas = page.getByTestId('viewport').locator('canvas').first();
  await expect.poll(() => canvas.evaluate((source: HTMLCanvasElement) => {
    // WebGL の初期化を先取りしないよう、別のキャンバスで左上の 1 画素だけを読む。
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
    ctx.drawImage(source, 0, 0, 1, 1, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return r + g + b;
  })).toBeGreaterThan(0);
}

/**
 * 3D の準備が終わり、視点が止まるのを待つ。
 * 起動・新規作成・取込の直後は、少し遅れて全体を映す移動が始まる。その前に視点を指定しても上書きされる。
 */
export async function waitForStillCamera(page: Page) {
  await page.waitForFunction(() => '__machineReviewMcp' in window);
  await page.evaluate(async () => {
    const { call } = (window as unknown as { __machineReviewMcp: { call: (t: string, a: object) => Promise<{ data?: { camera: unknown } }> } }).__machineReviewMcp;
    let last = '';
    let since = 0;
    let frames = 0;
    // 描画が遅い環境でも移動の開始を見逃さないよう、時間と描画回数の両方で確かめる
    while (frames < 10 || performance.now() - since < 500) {
      await new Promise((r) => requestAnimationFrame(r));
      const camera = (await call('set_view', {})).data?.camera;
      const now = camera ? JSON.stringify(camera) : '';
      if (now && now === last) frames++;
      else {
        last = now;
        since = performance.now();
        frames = 0;
      }
    }
  });
}

/** 直前に変えた視点が、描画とクリックの判定に反映されるのを待つ。 */
export const waitForNextFrame = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
