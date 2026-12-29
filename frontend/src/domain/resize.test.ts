import { describe, expect, it } from 'vitest';
import { computeSafeInsets, computeViewButtonsAvoidRect, dockInsets, HEADER_H, placeNear, PLAYBAR_H, VIEW_INSETS, type DockState } from '../viewport/placement';
import { createNode } from './factory';
import { formatParams, isResizable, resizedParams } from './resize';

describe('3D 上のサイズ変更', () => {
  it('直方体は軸ごとの拡大率で幅・高さ・奥行を変え、指定の単位へ丸める', () => {
    const box = createNode('box', { params: { width: 200, height: 100, depth: 200 } });
    expect(resizedParams(box, box.params as never, [1.52, 1, 1], 5)).toEqual({ width: 305, height: 100, depth: 200 });
    expect(resizedParams(box, box.params as never, [1, 0.5, 2], 1)).toEqual({ width: 200, height: 200, depth: 100 });
  });

  it('円柱の半径は X・Y のうち大きく変えた方の率を使う', () => {
    const cyl = createNode('cylinder', { params: { radius: 50, height: 200 } });
    expect(resizedParams(cyl, cyl.params as never, [1.1, 2, 1], 1)).toEqual({ radius: 100, height: 200 });
    expect(resizedParams(cyl, cyl.params as never, [0.5, 1.2, 1], 1)).toEqual({ radius: 25, height: 200 });
  });

  it('最小値より小さくせず、裏返し（負の率）も最小値で止める', () => {
    const frame = createNode('frame');
    const out = resizedParams(frame, frame.params as never, [0.01, 1, -1], 5);
    expect(out.width).toBe(100);
    expect(out.height).toBe(50);
    expect(out).not.toHaveProperty('pipe');
  });

  it('取込 CAD とグループは寸法を変えられない', () => {
    expect(isResizable(createNode('importPart'))).toBe(false);
    expect(isResizable(createNode('group'))).toBe(false);
    expect(isResizable(createNode('sensor'))).toBe(true);
  });

  it('寸法を短い文字列にする', () => {
    const box = createNode('box');
    expect(formatParams(box, { width: 300, height: 100, depth: 200 })).toBe('幅 300 × 奥行 200 × 高さ 100 mm');
  });
});

describe('コメント登録フォームの配置', () => {
  const vw = 1000;
  const vh = 700;
  const w = 320;
  const h = 300;
  const inside = (p: { x: number; y: number }) => {
    expect(p.x).toBeGreaterThanOrEqual(VIEW_INSETS.left);
    expect(p.y).toBeGreaterThanOrEqual(VIEW_INSETS.top);
    expect(p.x + w).toBeLessThanOrEqual(vw - VIEW_INSETS.right);
    expect(p.y + h).toBeLessThanOrEqual(vh - VIEW_INSETS.bottom);
  };

  it('余裕があればピンの右下に置く', () => {
    expect(placeNear(200, 150, w, h, vw, vh)).toEqual({ x: 214, y: 164 });
  });

  it('下端近くのピンでは上に出し、状態表示やビューの外にはみ出さない', () => {
    const p = placeNear(530, 600, w, h, vw, vh);
    inside(p);
    expect(p.y + h).toBeLessThan(600); // ピンを隠さない
  });

  it('右端近くのピンでは左に出す', () => {
    const p = placeNear(850, 200, w, h, vw, vh);
    inside(p);
    expect(p.x + w).toBeLessThan(850);
  });

  it('どこにも収まらない狭いビューでも安全領域の内側に押し込む', () => {
    const p = placeNear(300, 300, w, h, 500, 420);
    expect(p.x).toBeGreaterThanOrEqual(VIEW_INSETS.left);
    expect(p.y).toBeGreaterThanOrEqual(VIEW_INSETS.top);
  });

  const dock: DockState = { mode: 'model', leftOpen: true, rightOpen: true, modelPanel: 'tree', aiOpen: false, presentation: false, empty: false, teaching: false, width: 1600, height: 960 };

  it('パネルの開閉や段に応じて、3Dを見せる範囲を切り替える', () => {
    expect(dockInsets(dock)).toEqual({ top: HEADER_H, left: 264, right: 320, bottom: PLAYBAR_H });
    expect(dockInsets({ ...dock, leftOpen: false, rightOpen: false })).toMatchObject({ left: 0, right: 0 });
    expect(dockInsets({ ...dock, modelPanel: 'cad' })).toMatchObject({ left: 440, right: 0 });
    expect(dockInsets({ ...dock, aiOpen: true })).toMatchObject({ left: 0, right: 480 });
    expect(dockInsets({ ...dock, mode: 'review', width: 1200 })).toMatchObject({ left: 0, right: 340 });
    expect(dockInsets({ ...dock, mode: 'review', rightOpen: false })).toMatchObject({ left: 0, right: 0 });
    expect(dockInsets({ ...dock, empty: true, leftOpen: false })).toMatchObject({ left: 0, right: 0 });
    // 閉じる・見せるときは、3Dを画面いっぱいに使う
    expect(dockInsets({ ...dock, presentation: true })).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(computeSafeInsets({ ...dock, presentation: true }).top).toBe(20);
    // モデル作成では、上に浮かべた操作の道具も避ける
    expect(computeSafeInsets(dock).top).toBeGreaterThan(computeSafeInsets({ ...dock, mode: 'review' }).top);
  });

  it('右下の視点ボタンに重ねない', () => {
    const insets = dockInsets(dock);
    const avoid = computeViewButtonsAvoidRect(insets, dock.width, dock.height);
    const p = placeNear(1040, 660, w, h, dock.width, dock.height, insets, avoid);
    const [r] = avoid;
    expect(p.x < r.x + r.width && r.x < p.x + w && p.y < r.y + r.height && r.y < p.y + h).toBe(false);
  });

  it('低い画面でも、工程表が3Dの高さを半分より多く使わない', () => {
    for (const teaching of [false, true]) {
      const { top, bottom } = dockInsets({ ...dock, mode: 'motion', teaching, height: 527 });
      expect(bottom).toBeLessThanOrEqual((527 - top) / 2 + 1);
    }
  });
});
