import { describe, expect, it } from 'vitest';
import { caretOf, fitCaption, placeCaption, staysClear } from './captionPlace';
import type { StageRect } from './types';

const view = { w: 1200, h: 675 };
const size = { w: 380, h: 72 };
const hits = (p: { x: number; y: number }, r: StageRect) => p.x < r.x + r.w && p.x + size.w > r.x && p.y < r.y + r.h && p.y + size.h > r.y;
const place = (about: StageRect | null, cursor: StageRect | null = null, now: { x: number; y: number } | null = null, ui: StageRect[] = [], parts: StageRect[] = []) => placeCaption(size, view, { about, cursor, ui, parts }, now);
const cursorAt = (r: StageRect) => ({ x: r.x + r.w / 2 - 6, y: r.y + r.h / 2 - 6, w: 36, h: 36 });

describe('説明文を出す位置', () => {
  it('画面のどこを操作しても、画面に収まり、操作する場所とカーソルに重ならない', () => {
    for (const [w, h] of [[24, 24], [120, 36], [260, 30], [300, 300]])
      for (let x = 0; x <= view.w - w; x += 45)
        for (let y = 0; y <= view.h - h; y += 45) {
          const about = { x, y, w, h };
          const p = place(about, cursorAt(about), null);
          expect(p.x >= 0 && p.y >= 0 && p.x + size.w <= view.w && p.y + size.h <= view.h, JSON.stringify(about)).toBe(true);
          expect(hits(p, about) || hits(p, cursorAt(about)), JSON.stringify(about)).toBe(false);
        }
  });

  it('枠のすぐ外に残ったカーソルも避ける', () => {
    const about = { x: 20, y: 10, w: 160, h: 60 };
    const cursor = { x: 190, y: 40, w: 60, h: 60 };
    const p = place(about, cursor, null);
    expect(hits(p, about) || hits(p, cursor)).toBe(false);
  });

  it('近くに出ていて重ならなければ、動かさない', () => {
    const about = { x: 100, y: 100, w: 100, h: 30 };
    const now = { x: 230, y: 90 };
    expect(place(about, null, now)).toBe(now);
    expect(place({ ...about, x: 300 }, null, now)).not.toBe(now);
  });

  it('開いた欄の中を操作するときは、欄の中のほかのボタンや文字を隠さず、横に出す', () => {
    // 右のパネルに、ほぼ幅いっぱいの欄が縦に並ぶ。真ん中を操作する
    const fields = Array.from({ length: 9 }, (_, i) => ({ x: 912, y: 60 + i * 66, w: 274, h: 32 }));
    for (const about of fields) {
      const p = place(about, cursorAt(about), null, fields);
      expect(fields.some((r) => hits(p, r)), JSON.stringify(about)).toBe(false);
      expect(p.x + size.w).toBeLessThanOrEqual(about.x);
      expect(p.x + size.w).toBeGreaterThan(about.x - 40);
    }
  });

  it('後から出た一覧を隠すことになれば、空いているところへ移す', () => {
    const about = { x: 100, y: 100, w: 200, h: 32 };
    const first = place(about);
    const list = { x: first.x, y: first.y, w: 200, h: 200 };
    const p = place(about, null, first, [list]);
    expect(hits(p, list) || hits(p, about)).toBe(false);
  });

  it('同じ文の間は、何かを隠すまで今の位置のままでよいとし、場所がずれただけでは動かさない', () => {
    const now = { x: 230, y: 90 };
    const far = { about: { x: 900, y: 600, w: 100, h: 30 }, cursor: null, ui: [], parts: [] };
    expect(staysClear(size, view, far, now)).toBe(true);
    expect(staysClear(size, view, { ...far, ui: [{ x: 300, y: 100, w: 40, h: 20 }] }, now)).toBe(false);
    expect(staysClear(size, view, { ...far, cursor: { x: 300, y: 100, w: 36, h: 36 } }, now)).toBe(false);
    // 画面の大きさが変わり、はみ出すとき
    expect(staysClear(size, { w: 500, h: 300 }, far, now)).toBe(false);
  });

  it('場面の途中で示す場所が分かっていれば、そちらからも遠くない側に出す', () => {
    const about = { x: 500, y: 300, w: 80, h: 32 };
    const beside = (x: number) => placeCaption(size, view, { about, cursor: null, ui: [], parts: [], targets: [about, { x, y: 300, w: 60, h: 32 }] }, null).x;
    expect(beside(1100)).toBeGreaterThan(about.x);
    expect(beside(20)).toBeLessThan(about.x);
  });

  it('広い文では何かを隠すときだけ、幅の狭い文にする', () => {
    const about = { x: 20, y: 300, w: 60, h: 32 };
    const [wide, narrow] = [size, { w: 250, h: 130 }];
    const around = { about, cursor: null, ui: [], parts: [] };
    expect(fitCaption([wide, narrow], view, around, null).index).toBe(0);
    // 右の端に、狭い文だけが入る縦のすき間を残す
    const wall = { x: 0, y: 0, w: 920, h: view.h };
    expect(fitCaption([wide, narrow], view, { ...around, ui: [wall] }, null).index).toBe(1);
  });

  it('大きな3Dの部品を示すときは、ボタンを隠すより、部品の一部を隠す', () => {
    const about = { x: 0, y: 0, w: 900, h: view.h };
    const panel = { x: 900, y: 0, w: 300, h: view.h };
    const around = { about, cursor: null, ui: [panel], parts: [] };
    expect(hits(placeCaption(size, view, { ...around, solid: true }, null), panel)).toBe(false);
  });

  it('できれば3Dの部品を隠さない', () => {
    const about = { x: 40, y: 300, w: 100, h: 32 };
    const part = { x: 20, y: 345, w: 500, h: 120 };
    expect(hits(place(about, null, null, [], [part]), part)).toBe(false);
  });

  it('操作する場所がないときは、下の中央に出す', () => {
    expect(place(null)).toEqual({ x: 410, y: 591 });
  });

  it('矢印は、操作する場所に面した辺から出す', () => {
    const card = { x: 400, y: 300, ...size };
    expect(caretOf(card, { x: 350, y: 320, w: 30, h: 30 })).toMatchObject({ x: 0, y: 35 });
    expect(caretOf(card, { x: 800, y: 320, w: 30, h: 30 })).toMatchObject({ x: size.w, y: 35 });
    expect(caretOf(card, { x: 500, y: 260, w: 30, h: 30 })).toMatchObject({ x: 115, y: 0 });
    expect(caretOf(card, { x: 500, y: 390, w: 30, h: 30 })).toMatchObject({ x: 115, y: size.h });
    // 角の丸みにはかからない
    expect(caretOf(card, { x: 350, y: 296, w: 30, h: 8 })).toMatchObject({ x: 0, y: 20 });
  });

  it('離れているとき・重なっているとき・場所がないときは、矢印を出さない', () => {
    const card = { x: 400, y: 300, ...size };
    for (const about of [null, { x: 100, y: 320, w: 30, h: 30 }, { x: 390, y: 290, w: 60, h: 60 }]) expect(caretOf(card, about)).toBeNull();
  });
});
