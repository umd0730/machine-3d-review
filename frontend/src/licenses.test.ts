// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('Go モジュールのライセンス一覧', () => {
  it('go.mod の依存がすべて載っている（不足したら node frontend/scripts/make-go-licenses.mjs を実行する）', () => {
    const required = [...read('go.mod').matchAll(/^(?:require )?\t?([\w.-]+\.[a-z]+\/\S+) (v\S+)/gm)].map((m) => `## ${m[1]} ${m[2]}`);
    const listed = read('licenses/go-modules.txt').split('\n').filter((line) => /^## [\w.-]+\.[a-z]+\//.test(line));
    expect(required.length).toBeGreaterThan(0);
    expect(listed.sort()).toEqual(required.sort());
  });
});
