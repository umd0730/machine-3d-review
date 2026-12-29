import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyProject } from '../domain/sample';
import { useDocument } from '../store/documentStore';

const calls: string[] = [];
let finishWrite: (() => void) | null = null;
vi.mock('../backend', () => ({
  backend: {
    writeRecovery: () => {
      calls.push('write');
      return new Promise<void>((r) => (finishWrite = () => { calls.push('written'); r(); }));
    },
    discardRecovery: async () => void calls.push('discard'),
  },
}));

let mod: typeof import('./recovery');
let stop: () => void;
const edit = (name: string) => useDocument.getState().apply('x', (d) => void (d.meta.name = name));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  vi.resetModules();
  calls.length = 0;
  mod = await import('./recovery');
  const store = await import('../store/documentStore');
  store.useDocument.getState().load(createEmptyProject(), { filePath: null, workspaceId: '', markSaved: true });
  Object.assign(useDocument, store.useDocument);
  stop = mod.startRecoveryTimer();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('保存せずに終了するときは、書き込みの完了を待ってから復旧データを消す', async () => {
  edit('a');
  vi.advanceTimersByTime(20_000);
  mod.pauseRecovery(true);
  const done = mod.clearOwnRecovery();
  vi.advanceTimersByTime(60_000); // 終了処理中は書き直さない
  finishWrite!();
  await done;
  expect(calls).toEqual(['write', 'written', 'discard']);
});

it('前回の復旧データの判断を保留したまま変更せずに終了しても、消さない', async () => {
  vi.advanceTimersByTime(60_000);
  await mod.clearOwnRecovery();
  expect(calls).toEqual([]);
});

it('変更を元に戻して未変更になったら復旧データを消し、再び編集すれば書く', async () => {
  edit('a');
  vi.advanceTimersByTime(20_000);
  finishWrite!();
  useDocument.getState().undo();
  await vi.advanceTimersByTimeAsync(20_000);
  useDocument.getState().redo();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(calls).toEqual(['write', 'written', 'discard', 'write']);
});

it('復旧データの書き込みが保存と重なっても、保存した後に残さない', async () => {
  edit('a');
  vi.advanceTimersByTime(20_000);
  useDocument.getState().markSaved(useDocument.getState().doc, 'a.m3r');
  mod.forgetRecovery();
  finishWrite!();
  await vi.advanceTimersByTimeAsync(0);
  expect(calls).toEqual(['write', 'written', 'discard']);
});

it('保存中に続けた編集があれば、復旧データを消さずに書き直す', async () => {
  edit('a');
  vi.advanceTimersByTime(20_000);
  finishWrite!();
  const saved = useDocument.getState().doc;
  edit('b');
  useDocument.getState().markSaved(saved, 'a.m3r');
  mod.forgetRecovery();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(calls).toEqual(['write', 'written', 'write']);
});
