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
