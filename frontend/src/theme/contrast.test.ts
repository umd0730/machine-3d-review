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
/** 明暗のトークンに使う OKLCH を、コントラスト計算用の sRGB に変換する。 */
function color(value: string): Rgb {
  if (value.startsWith('#')) return hex(value);
  if (value === 'white') return [255, 255, 255];
  const match = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(value);
  if (!match) throw new Error(`対応していない色の指定です（${value}）`);
  const [lightness, chroma, hue] = match.slice(1).map(Number);
  const radians = hue * Math.PI / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((channel) => {
    const linear = Math.max(0, Math.min(1, channel));
    return 255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055);
  }) as Rgb;
}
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
  const surface = color(t['business-surface']);
  const selected = color(t['business-selected']);
  const focus = color(t['business-focus']);

  it('主操作と選択中の文字が読める', () => {
    const primaryText = color(t['on-accent']);
    const primary = color(t['primary-action']);
    expect(contrast(primaryText, primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(blend(primaryText, 0.9, surface), blend(primary, 0.9, surface))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(primary, surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(focus, selected)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex(t.text), selected)).toBeGreaterThanOrEqual(4.5);
  });

  it('入力欄の枠とフォーカスが背景に埋もれない', () => {
    for (const background of [surface, color(t['business-raised'])]) {
      expect(contrast(color(t['business-border-control']), background)).toBeGreaterThanOrEqual(3);
      expect(contrast(focus, background)).toBeGreaterThanOrEqual(3);
    }
    // 切替欄では、選んでいない項目と選んでいる項目の両方の内側にフォーカスの枠を引く
    for (const background of [color(t['business-hover']), selected]) {
      expect(contrast(focus, background)).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(['ok', 'warn', 'err'])('--%s の文字が読める', (name) => {
    const foreground = hex(t[name]);
    for (const back of [panel, hex(t['panel-2']), surface, selected, blend(focus, 0.11, panel)]) {
      expect(contrast(foreground, back)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(foreground, soft(t[`${name}-soft`], back))).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(hex(t['on-status']), foreground)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['axis-x', 'axis-y', 'axis-z'])('--%s の文字が入力欄の上で読める', (name) => {
    expect(contrast(hex(t[name]), hex(t['panel-2']))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex(t[name]), surface)).toBeGreaterThanOrEqual(4.5);
  });
});
