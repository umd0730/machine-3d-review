import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSampleProject } from '../domain/sample';
import { useDocument } from '../store/documentStore';
import { checkKey } from './checkKey';
import { checkPending, useCheck } from './reviewCheck';

// 画面の部品を読み込むときに、アドレスの指定を見る
vi.hoisted(() => {
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('window', globalThis);
});

const store = () => useDocument.getState();

beforeEach(() => {
  store().load(createSampleProject(), { filePath: null, workspaceId: '', markSaved: true });
  useCheck.setState({ key: null, runningKey: null, failedKey: null });
});

describe('干渉の調べ直しを待つか', () => {
  it('装置を変えてから結果が出るまでを、調べ始める前も含めて待つ', () => {
    const key = () => checkKey(store().doc);
    useCheck.setState({ key: key() });
    expect(checkPending(true)).toBe(false);
    store().apply('移動', (d) => void (d.nodes[0].transform.position[0] += 100));
    expect(checkPending(true)).toBe(true); // 調べ始める前
    useCheck.setState({ runningKey: key() });
    expect(checkPending(true)).toBe(true);
    useCheck.setState({ runningKey: null, key: key() });
    expect(checkPending(true)).toBe(false);
  });

  it('レビュー以外・部品がない・調べられなかったときは待たない', () => {
    expect(checkPending(false)).toBe(false);
    useCheck.setState({ failedKey: checkKey(store().doc) });
    expect(checkPending(true)).toBe(false);
    useCheck.setState({ failedKey: null });
    store().apply('空にする', (d) => void (d.nodes = []));
    expect(checkPending(true)).toBe(false);
  });
});
