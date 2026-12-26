// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 状態を示す文字が、明暗どちらの表示でも読める濃さ（コントラスト比 4.5:1 以上）を保つ。
type Rgb = [number, number, number];

const css = readFileSync(new URL('../styles/index.css', import.meta.url), 'utf8');
const tokens = (from: string) => {
  const block = css.slice(css.indexOf(from), css.indexOf('}', css.indexOf(from)));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
};
const hex = (v: string): Rgb => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) as Rgb;
const blend = (color: Rgb, alpha: number, back: Rgb) => color.map((v, i) => v * alpha + back[i] * (1 - alpha)) as Rgb;
/** `rgb(1 2 3 / 0.1)` を背景に重ねた色。 */
const soft = (v: string, back: Rgb) => {
  const [r, g, b, a] = v.match(/[\d.]+/g)!.map(Number);
  return blend([r, g, b], a, back);
};
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe.each([
  ['暗い表示', "[data-theme='dark'] {"],
  ['明るい表示', "[data-theme='light'] {"],
])('%s', (_, selector) => {
  const t = tokens(selector);
  const panel = hex(t['panel-solid']);
  // 選択中の行（--accent-soft）の上にも、状態のタグを出す
  const selected = blend(hex(t.accent), 0.11, panel);

  it.each(['ok', 'warn', 'err'])('--%s の文字が読める', (name) => {
    const color = hex(t[name]);
    for (const back of [panel, hex(t['panel-2']), selected]) {
      expect(contrast(color, back)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color, soft(t[`${name}-soft`], back))).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(hex(t['on-status']), color)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['axis-x', 'axis-y', 'axis-z'])('--%s の文字が入力欄の上で読める', (name) => {
    expect(contrast(hex(t[name]), hex(t['panel-2']))).toBeGreaterThanOrEqual(4.5);
  });
});
