// 読み込んだ CAD 形状のキャッシュ。形状は大きいため文書には入れず、ファイル名で引く。
import { create } from 'zustand';
import { createNode } from '../domain/factory';
import { newId } from '../domain/tree';
import type { AssetRef, SceneNode, UpAxis } from '../domain/types';
import { importedColor, type ImportedModel, type ImportedPart } from './loadModel';
import { readModel } from './readModel';
import { DEFAULT_UP_AXES, upAxisGroup, uprightRotation } from './upAxis';

export type AssetEntry =
  | { status: 'loading' }
  | { status: 'ready'; model: ImportedModel }
  | { status: 'error'; message: string };

interface AssetState {
  entries: Record<string, AssetEntry>;
  set: (file: string, e: AssetEntry) => void;
}

export const useAssets = create<AssetState>((set) => ({
  entries: {},
  set: (file, e) => set((s) => ({ entries: { ...s.entries, [file]: e } })),
}));

const inflight = new Map<string, { promise: Promise<ImportedModel>; abort: AbortController }>();

/** 取込ファイルを読み込んで形状をキャッシュする（同じファイルは1回だけ読む）。 */
export function ensureAsset(asset: AssetRef, url: string): Promise<ImportedModel> {
  const cur = useAssets.getState().entries[asset.file];
  if (cur?.status === 'ready') return Promise.resolve(cur.model);
  const running = inflight.get(asset.file);
  if (running) return running.promise;
  useAssets.getState().set(asset.file, { status: 'loading' });
  const abort = new AbortController();
  const { signal } = abort;
  const promise = (async () => {
    try {
      if (!url) throw new Error('取込ファイルが見つかりません。プロジェクトを開き直すか、モデルを取り込み直してください');
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`取込ファイルを読めません（HTTP ${res.status}）`);
      const model = await readModel(await res.arrayBuffer(), asset, signal);
      signal.throwIfAborted();
      useAssets.getState().set(asset.file, { status: 'ready', model });
      return model;
    } catch (e) {
      signal.throwIfAborted(); // 中止したファイルの状態は、中止した側が片付けている
      useAssets.getState().set(asset.file, { status: 'error', message: e instanceof Error ? e.message : String(e) });
      throw e;
    }
  })();
  inflight.set(asset.file, { promise, abort });
  const finish = () => {
    if (inflight.get(asset.file)?.abort === abort) inflight.delete(asset.file);
  };
  promise.then(finish, finish);
  return promise;
}

/** 読込を途中でやめたことによる失敗か。利用者には知らせない。 */
export const isLoadAborted = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/** 取り込むのをやめたファイルの読込を止め、読み終えた形状も捨てる。 */
export function dropAssets(files: string[]) {
  for (const f of files) {
    inflight.get(f)?.abort.abort();
    inflight.delete(f);
  }
  useAssets.setState((s) => ({ entries: Object.fromEntries(Object.entries(s.entries).filter(([f]) => !files.includes(f))) }));
}

export function clearAssets() {
  dropAssets([...new Set([...inflight.keys(), ...Object.keys(useAssets.getState().entries)])]);
}

/**
 * 取り込んだモデルの部品階層を、文書の部品として展開する。
 * upAxis は、元のファイルの上方向（省くと形式ごとの既定）。形状は変えず最上位の部品の向きで合わせるため、後からプロパティで直せる。
 */
export function nodesFromModel(model: ImportedModel, asset: AssetRef, upAxis: UpAxis = DEFAULT_UP_AXES[upAxisGroup(asset.format)]): { nodes: SceneNode[]; rootId: string } {
  const nodes: SceneNode[] = [];
  const walk = (part: ImportedPart, parentId: string | null, isRoot: boolean) => {
    const id = newId('n');
    nodes.push(
      createNode(isRoot ? 'importRoot' : 'importPart', {
        id,
        name: part.name,
        parentId,
        transform: isRoot ? { position: [0, 0, 0], rotation: uprightRotation(asset.format, upAxis) } : part.transform,
        params: { assetFile: asset.file, sourcePath: part.path },
        color: importedColor(part),
      }),
    );
    for (const c of part.children) walk(c, id, false);
    return id;
  };
  const rootId = walk(model.root, null, true);
  return { nodes, rootId };
}
