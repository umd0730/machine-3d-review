import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRef } from '../domain/types';
import { clearAssets, dropAssets, ensureAsset, isLoadAborted, LoadStopped, stopLoads, useAssets } from './assetStore';
import type { ImportedModel } from './loadModel';

const readModel = vi.hoisted(() => vi.fn());
vi.mock('./readModel', () => ({ readModel }));

const asset = (file: string) => ({ file, name: file, format: 'step', unitScale: 1 }) as AssetRef;
const model = {} as ImportedModel;
const status = (file: string) => useAssets.getState().entries[file]?.status;

beforeEach(() => vi.stubGlobal('fetch', async () => new Response(new Uint8Array(1))));
afterEach(() => {
  clearAssets();
  readModel.mockReset();
  vi.unstubAllGlobals();
});

describe('取込ファイルの読込', () => {
  it('同じファイルは1回だけ読む', async () => {
    readModel.mockResolvedValue(model);
    expect(await Promise.all([ensureAsset(asset('a'), 'u'), ensureAsset(asset('a'), 'u')])).toEqual([model, model]);
    await ensureAsset(asset('a'), 'u');
    expect(readModel).toHaveBeenCalledTimes(1);
  });

  it.each(['', 'u'])('失敗したファイルは、もう一度読める（URL「%s」）', async (url) => {
    readModel.mockRejectedValue(new Error('壊れています'));
    await expect(ensureAsset(asset('a'), url)).rejects.toThrow();
    expect(status('a')).toBe('error');
    readModel.mockResolvedValue(model);
    await expect(ensureAsset(asset('a'), 'u')).resolves.toBe(model);
    expect(status('a')).toBe('ready');
  });

  it('読み終わらない読込を止めると、失敗として扱い、もう一度読める', async () => {
    readModel.mockImplementationOnce(() => new Promise(() => {}));
    const loading = ensureAsset(asset('a'), 'u');
    await vi.waitFor(() => expect(readModel).toHaveBeenCalled());
    stopLoads();
    await expect(loading).rejects.toBeInstanceOf(LoadStopped);
    expect(useAssets.getState().entries.a).toEqual({ status: 'error', message: '読込を中止しました' });
    readModel.mockResolvedValue(model);
    await expect(ensureAsset(asset('a'), 'u')).resolves.toBe(model);
  });

  it('取り込むのをやめたファイルだけを止めて捨て、後から読み終えても残さない', async () => {
    let finish = (_: ImportedModel) => {};
    readModel.mockResolvedValueOnce(model).mockImplementationOnce(() => new Promise((r) => (finish = r)));
    await ensureAsset(asset('keep'), 'u');
    const loading = ensureAsset(asset('drop'), 'u');
    await vi.waitFor(() => expect(readModel).toHaveBeenCalledTimes(2));
    dropAssets(['drop']);
    expect(readModel.mock.calls[1][2].aborted).toBe(true);
    finish(model);
    await expect(loading).rejects.toSatisfy(isLoadAborted);
    expect([status('keep'), status('drop')]).toEqual(['ready', undefined]);
  });
});
