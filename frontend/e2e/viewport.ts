import { expect, type Page } from '@playwright/test';
import { PerspectiveCamera, Vector3 } from 'three';
import { computeSafeInsets, computeViewOffset, type DockState } from '../src/viewport/placement';

export type Point = [number, number, number];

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

/** 今の視点（カメラの位置と注視点）で、ワールド座標の点が映る画面上の位置を求める関数を返す。 */
export async function projectToScreen(page: Page, position: Point, target: Point) {
  const box = (await page.getByTestId('viewport').locator('canvas').first().boundingBox())!;
  const camera = new PerspectiveCamera(35, box.width / box.height, 5, 200000);
  camera.up.set(0, 0, 1);
  const shown = async (id: string) => (await page.getByTestId(id).count()) > 0;
  const mode: DockState['mode'] = (await shown('timeline')) ? 'motion' : 'model';
  const teaching = mode === 'motion' && (await shown('point-motion'));
  const insets = computeSafeInsets({ mode, teaching, leftOpen: true, rightOpen: true, modelPanel: 'tree', aiOpen: false, presentation: false, empty: false, width: box.width, height: box.height });
  const o = computeViewOffset(box.width, box.height, insets);
  camera.setViewOffset(o.fullWidth, o.fullHeight, o.x, o.y, box.width, box.height);
  camera.position.set(...position);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  return (p: Point): [number, number] => {
    const v = new Vector3(...p).project(camera);
    return [box.x + ((v.x + 1) / 2) * box.width, box.y + ((1 - v.y) / 2) * box.height];
  };
}
