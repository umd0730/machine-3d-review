// GLB・STL・OBJ を読む Web Worker。大きなファイルでも画面を止めない（STEP は step/ で読む）。
import type { AssetRef } from '../domain/types';
import { parseModel, type MeshFormat } from './loadModel';
import { packModel, type PackedModel } from './packModel';

export type ModelRequest = { id: number; buffer: ArrayBuffer } & Pick<AssetRef, 'unitScale' | 'name'> & { format: MeshFormat };
export type ModelReply = { id: number; model: PackedModel } | { id: number; error: string };

onmessage = async (ev: MessageEvent<ModelRequest>) => {
  const { id, buffer, format, unitScale, name } = ev.data;
  try {
    const { packed, transfer } = packModel(await parseModel(buffer, format, unitScale, name));
    postMessage({ id, model: packed } satisfies ModelReply, { transfer });
  } catch (e) {
    postMessage({ id, error: e instanceof Error ? e.message : String(e) } satisfies ModelReply);
  }
};
