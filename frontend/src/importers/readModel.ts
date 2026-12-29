// 取込ファイルを、画面を止めないよう Web Worker で読む。STEP は step/reader.ts、ほかの形式は modelWorker.ts で処理する。
import type { AssetRef } from '../domain/types';
import { fromStep, parseModel, type ImportedModel, type MeshFormat } from './loadModel';
import type { ModelReply, ModelRequest } from './modelWorker';
import { unpackModel } from './packModel';
import { readStep } from './step/reader';

/** これより小さい GLB・STL・OBJ は、Worker の起動を待つより、その場で読むほうが速い。 */
const INLINE_BYTES = 1_000_000;

let worker: Worker | null = null;
let seq = 0;
const waiters = new Map<number, { resolve: (m: ImportedModel) => void; reject: (e: Error) => void }>();

function meshWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./modelWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<ModelReply>) => {
    const w = waiters.get(data.id);
    waiters.delete(data.id);
    if ('error' in data) w?.reject(new Error(data.error));
    else w?.resolve(unpackModel(data.model));
  };
  worker.onerror = (e) => {
    for (const w of waiters.values()) w.reject(new Error(`読込部品を起動できません：${e.message ?? ''}`));
    waiters.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function readMesh(buffer: ArrayBuffer, format: MeshFormat, { unitScale, name }: AssetRef, signal?: AbortSignal): Promise<ImportedModel> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiters.set(id, { resolve, reject });
    signal?.addEventListener('abort', () => {
      if (!waiters.delete(id)) return;
      reject(signal.reason as Error);
      if (waiters.size) return; // ほかのファイルも読んでいる
      worker?.terminate(); // 読んでいる途中の処理も止める
      worker = null;
    });
    meshWorker().postMessage({ id, buffer, format, unitScale, name } satisfies ModelRequest, [buffer]);
  });
}

export async function readModel(buffer: ArrayBuffer, asset: AssetRef, signal?: AbortSignal): Promise<ImportedModel> {
  if (asset.format === 'step') return fromStep(await readStep(buffer, asset.unitScale, signal), asset.name);
  if (buffer.byteLength < INLINE_BYTES) return parseModel(buffer, asset.format, asset.unitScale, asset.name);
  return readMesh(buffer, asset.format, asset, signal);
}
