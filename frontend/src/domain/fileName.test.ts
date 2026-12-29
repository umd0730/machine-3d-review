import { expect, it } from 'vitest';
import { stampedName } from './fileName';

it('保存するファイルの名前の先頭に、年月日時分秒を付ける', () => {
  expect(stampedName('ai-prompt.txt', new Date(2026, 0, 2, 3, 4, 5))).toBe('20260102030405_ai-prompt.txt');
});
