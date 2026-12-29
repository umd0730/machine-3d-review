import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSampleProject } from '../domain/sample';
import { dragKey, editAsAi, useDocument } from './documentStore';

const store = () => useDocument.getState();
const rename = (name: string, mergeKey?: string) => store().apply('名前を変更', (d) => void (d.meta.name = name), mergeKey);

beforeEach(() => store().load(createSampleProject(), { filePath: null, workspaceId: '', markSaved: true }));

afterEach(() => void vi.useRealTimers());

describe('編集履歴と revision', () => {
  it('revision は変更・元に戻す・やり直し・読込のたびに進み、前の値へは戻らない', () => {
    const seen = [store().revision];
    const step = (fn: () => void) => {
      fn();
      expect(seen).not.toContain(store().revision);
      seen.push(store().revision);
    };
    step(() => rename('A'));
    step(() => store().undo());
    step(() => store().redo());
    step(() => store().load(createSampleProject(), { filePath: null, workspaceId: '', markSaved: true }));
  });

  it('内容が変わらない操作は、revision も履歴も進めない', () => {
    const before = store();
    rename(before.doc.meta.name);
    expect(store().revision).toBe(before.revision);
    expect(store().past).toHaveLength(0);
  });

  it('利用者の連続入力は1件にまとめ、AIの操作とは混ぜない', () => {
    rename('A', 'name');
    rename('B', 'name');
    expect(store().past).toHaveLength(1);
    editAsAi(() => rename('C', 'name'));
    editAsAi(() => rename('D', 'name'));
    rename('E', 'name');
    expect(store().past.map((h) => [h.source, h.label])).toEqual([
      ['user', '名前を変更'],
      ['ai', 'AI：名前を変更'],
      ['ai', 'AI：名前を変更'],
      ['user', '名前を変更'],
    ]);
  });

  it('ドラッグは途中で手を止めても1件にまとめ、次のドラッグや間を空けた入力とは分ける', () => {
    vi.useFakeTimers();
    const first = dragKey('a');
    rename('A', first);
    vi.advanceTimersByTime(10_000);
    rename('B', first);
    expect(store().past).toHaveLength(1);
    rename('C', dragKey('a'));
    expect(store().past).toHaveLength(2);
    rename('D', 'name');
    vi.advanceTimersByTime(10_000);
    rename('E', 'name');
    expect(store().past).toHaveLength(4);
  });

  it('AIの処理が途中で失敗しても、その後の操作は利用者のものとして残す', () => {
    expect(() =>
      editAsAi(() => {
        throw new Error('失敗');
      }),
    ).toThrow('失敗');
    rename('A');
    expect(store().past[0].source).toBe('user');
  });

  it('元に戻してやり直しても、だれの操作かを保つ', () => {
    editAsAi(() => rename('A'));
    store().undo();
    expect(store().future[0].source).toBe('ai');
    store().redo();
    expect(store().past[0].source).toBe('ai');
  });
});
