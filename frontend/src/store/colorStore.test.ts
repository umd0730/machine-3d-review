import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let data: Record<string, unknown> = {};

/** 順番待ちの保存がすべて終わるまで待つ。 */
const flush = () => new Promise((r) => setTimeout(r));

/** 起動し直した状態の store。 */
async function restart() {
  await flush();
  vi.resetModules();
  const { initSettings } = await import('./settings');
  initSettings(structuredClone(data), async (key, value) => {
    await Promise.resolve();
    data[key] = structuredClone(value);
  });
  return import('./colorStore');
}
const hex = (i: number) => `#0000${i.toString(16).padStart(2, '0')}`;

describe('colorStore', () => {
  beforeEach(() => void (data = {}));
  afterEach(flush);

  it('履歴は新しい順で重複せず、上限を超えた古い色を捨てる', async () => {
    const { useColors, RECENT_LIMIT } = await restart();
    for (let i = 0; i <= RECENT_LIMIT; i++) useColors.getState().addRecent(hex(i));
    expect(useColors.getState().recent).toHaveLength(RECENT_LIMIT);
    expect(useColors.getState().recent[0]).toBe(hex(RECENT_LIMIT));
    useColors.getState().addRecent(hex(3).toUpperCase());
    expect(useColors.getState().recent.slice(0, 2)).toEqual([hex(3), hex(RECENT_LIMIT)]);
  });

  it('履歴は再起動後も残る', async () => {
    let { useColors } = await restart();
    useColors.getState().addRecent('#112233');
    ({ useColors } = await restart());
    expect(useColors.getState().recent).toEqual(['#112233']);
  });

  it('以前の登録色は、最近の色の後ろに引き継ぎ、色を足しても残す', async () => {
    const saved = Array.from({ length: 24 }, (_, i) => hex(i));
    const recent = Array.from({ length: 8 }, (_, i) => hex(i + 100));
    data = { colors: { recent, saved } };
    let { useColors } = await restart();
    expect(useColors.getState().recent).toEqual([...recent, ...saved]);
    useColors.getState().addRecent(recent[1]);
    ({ useColors } = await restart());
    expect(useColors.getState().recent).toHaveLength(32);
    expect(useColors.getState().recent[0]).toBe(recent[1]);
  });

  it('保存内容が壊れていても起動し、正しい色だけを使う', async () => {
    data = { colors: null };
    expect((await restart()).useColors.getState().recent).toEqual([]);
    data = { colors: { saved: ['#AABBCC', 'red', 1], recent: 'x' } };
    expect((await restart()).useColors.getState().recent).toEqual(['#aabbcc']);
  });
});
