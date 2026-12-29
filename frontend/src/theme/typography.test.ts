// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { makeTheme } from './theme';

// 文字の大きさ・行間・字間は styles/index.css の役割だけで決め、画面ごとに直接書かない（docs/development.md の「文字の役割」）。
const src = new URL('../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, src), 'utf8');
/** 外部のAIの画面を見せる絵。枠の寸法に合わせて文字の大きさを直接書く。 */
const PICTURE = 'ui/ManualCard.tsx';
const files = (readdirSync(src, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.tsx') && f !== PICTURE);
const DIRECT = /\btext-(?:\[[\d.]+(?:px|r?em)\]|(?:xs|sm|base|lg|\d?xl)\b)|\bleading-(?!stack\b)[\w[]\S*|\btracking-[\w[]\S*|\b(?:fontSize|lineHeight|letterSpacing|fontFamily):/g;

it('画面のコードに、文字の大きさ・行間・字間・フォントを直接書かない', () => {
  expect(files.length).toBeGreaterThan(30);
  expect(files.flatMap((f) => (read(f).match(DIRECT) ?? []).map((m) => `${f}: ${m}`))).toEqual([]);
});

it('12px より小さい文字の役割を作らない', () => {
  const sizes = [...read('styles/index.css').matchAll(/--type-[\w-]+: ([\d.]+)px/g)].map((m) => Number(m[1]));
  expect(sizes.length).toBeGreaterThan(0);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
});

it('Fluent UI の部品も、同じフォントの順番を使う', () => {
  for (const name of ['light', 'dark'] as const) expect(makeTheme(name)).toMatchObject({ fontFamilyBase: 'var(--font-sans)', fontFamilyMonospace: 'var(--font-mono)', fontFamilyNumeric: 'var(--font-mono)' });
});
