import { describe, expect, it } from 'vitest';
import { bool, list, nullable, num, obj, oneOf, opt, str } from './schema';

describe('ツールの入力の定義', () => {
  it('省略できる項目だけを required から外し、知らない項目は受け付けない', () => {
    const s = obj({ id: str('ID'), mode: opt(oneOf(['a', 'b'])), items: list(obj({ on: opt(bool()) }), '一覧', { minItems: 1 }) });
    expect(s.json).toEqual({
      type: 'object',
      properties: {
        id: { type: 'string', minLength: 1, description: 'ID' },
        mode: { type: 'string', enum: ['a', 'b'] },
        items: { type: 'array', minItems: 1, description: '一覧', items: { type: 'object', properties: { on: { type: 'boolean' } }, additionalProperties: false } },
      },
      required: ['id', 'items'],
      additionalProperties: false,
    });
  });

  it('null を許す項目は、範囲の指定を残す', () => {
    expect(nullable(num('秒', { minimum: 0 })).json).toEqual({ type: ['number', 'null'], minimum: 0, description: '秒' });
  });
});
