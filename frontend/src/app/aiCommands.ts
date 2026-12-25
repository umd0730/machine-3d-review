// AI の結果の取込。内容の確認（文書は変えない）と、確認後の反映に分ける。
import { partLookup, type PartLookup } from '../ai/shapeText';
import { AiResultError, buildAiPlan, isNewMachine, parseAiJson, planDiff, splitAiText, type AiPlan, type AiShapeSource } from '../ai/result';
import { backend } from '../backend';
import { createEmptyProject } from '../domain/sample';
import type { AssetRef, ProjectDoc } from '../domain/types';
import { clearAssets, ensureAsset, useAssets } from '../importers/assetStore';
import { defaultUnitScale, parseModel } from '../importers/loadModel';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { notify } from '../ui/feedback';
import { cameraApi } from '../viewport/controllers';
import { guardUnsaved, resetView } from './commands';
import { clearOwnRecovery } from './recovery';

export interface AiInputFile {
  name: string;
  data: Uint8Array;
}

interface PreparedShape {
  type: 'obj' | 'glb';
  name: string;
  data: Uint8Array;
  source: AiShapeSource;
}

export interface PreparedAiResult {
  raw: Record<string, unknown> | null;
  shapes: PreparedShape[];
  suggestNew: boolean;
}

export function currentLookup(): PartLookup {
  const entries = useAssets.getState().entries;
  return partLookup(Object.fromEntries(Object.entries(entries).map(([k, e]) => [k, e.status === 'ready' ? e.model : undefined])));
}

/** 貼り付けた回答とファイルを読み、変更データと形状に仕分ける。 */
export async function prepareAiResult(text: string, files: AiInputFile[]): Promise<PreparedAiResult> {
  const jsons: string[] = [];
  const objs: string[] = [];
  const shapes: PreparedShape[] = [];

  const addShape = async (type: 'obj' | 'glb', name: string, data: Uint8Array) => {
    const model = await parseModel(new Uint8Array(data).buffer, type, defaultUnitScale(type), name).catch((e: unknown) => {
      throw new AiResultError(`「${name}」の形状を読めません（${e instanceof Error ? e.message : String(e)}）`);
    });
    const asset: AssetRef = { file: `preview-${shapes.length}`, name, format: type, size: data.length, sha256: '', imported: '', unitScale: defaultUnitScale(type) };
    shapes.push({ type, name, data, source: { type, asset, model } });
  };

  for (const f of files) {
    if (/\.glb$/i.test(f.name)) {
      await addShape('glb', f.name, f.data);
      continue;
    }
    const t = splitAiText(new TextDecoder().decode(f.data));
    if (!t.json && !t.obj) throw new AiResultError(`「${f.name}」に、変更データも形状も見つかりません`);
    if (t.json) jsons.push(t.json);
    if (t.obj) objs.push(t.obj);
  }
  if (text.trim()) {
    const t = splitAiText(text);
    if (!t.json && !t.obj) throw new AiResultError('貼り付けた内容に、変更データも形状も見つかりません。Copilotの回答のコードブロックを含めて貼り付けてください');
    if (t.json) jsons.push(t.json);
    if (t.obj) objs.push(t.obj);
  }
  if (jsons.length > 1) throw new AiResultError('変更データが2つ以上あります。最後に受け取ったものだけにしてください');
  if (objs.length > 1) throw new AiResultError('形状テキストが2つ以上あります。最後に受け取ったものだけにしてください');
  if (objs.length) await addShape('obj', 'ai-shape.obj', new TextEncoder().encode(objs[0]));
  if (jsons.length === 0 && shapes.length === 0) throw new AiResultError('Copilotの回答を貼り付けるか、ファイルを選んでください');
  const raw = jsons.length ? parseAiJson(jsons[0]) : null;
  return { raw, shapes, suggestNew: isNewMachine(raw) };
}

const emptyLookup: PartLookup = () => null;

function planFor(base: ProjectDoc, p: PreparedAiResult, asNew: boolean, sources: AiShapeSource[]): AiPlan {
  return buildAiPlan(base, p.raw, sources, asNew ? emptyLookup : currentLookup());
}

export function previewAiResult(p: PreparedAiResult, asNew: boolean): AiPlan {
  return planFor(asNew ? createEmptyProject() : useDocument.getState().doc, p, asNew, p.shapes.map((s) => s.source));
}

/** 形状を作業フォルダへ保存し、保存先を指す形状データにして返す。 */
export async function storeShapes(shapes: PreparedShape[]): Promise<AiShapeSource[]> {
  const sources: AiShapeSource[] = [];
  for (const s of shapes) {
    const res = await backend.importContent(s.name, s.data);
    const file = res.assets[0];
    if (!file) throw new Error(`「${s.name}」を保存できませんでした`);
    useDocument.getState().setWorkspace(res.workspaceId);
    const asset: AssetRef = { ...file, unitScale: defaultUnitScale(file.format) };
    const model = await ensureAsset(asset, backend.assetUrl(res.workspaceId, asset.file));
    sources.push({ type: s.type, asset, model });
  }
  return sources;
}

/** 検査済みの計画を、履歴1件として文書へ反映する。 */
export function commitPlan(label: string, plan: AiPlan) {
  const { doc, apply } = useDocument.getState();
  apply(label, (d) => {
    Object.assign(d, planDiff(doc, plan.doc));
  });
  const ui = useUi.getState();
  ui.setPlaying(false);
  ui.setTime(Math.min(ui.time, plan.cycleAfter));
}

/** 確認済みの結果を反映する。反映したら true、利用者が中止したら false。失敗時は例外。 */
export async function applyAiResult(p: PreparedAiResult, asNew: boolean): Promise<boolean> {
  if (asNew) {
    if (!(await guardUnsaved('新しい装置を作る'))) return false;
    const { workspaceId } = await backend.newProject();
    clearAssets();
    // 形状の保存に失敗しても画面と作業フォルダが食い違わないよう、先に空のプロジェクトへ切り替える
    useDocument.getState().load(createEmptyProject(), { filePath: null, workspaceId, markSaved: true });
    void clearOwnRecovery();
    resetView();
  }
  const sources = await storeShapes(p.shapes);
  const plan = planFor(useDocument.getState().doc, p, asNew, sources);
  if (plan.errors.length) throw new Error(plan.errors.join(' / '));
  commitPlan('AIの結果を反映', plan);
  const ui = useUi.getState();
  for (const n of plan.doc.nodes) if (n.kind === 'importRoot' && sources.some((x) => x.type === 'glb' && x.asset.file === n.params.assetFile)) ui.setExpanded(n.id, true);
  if (asNew) {
    ui.setMode('motion');
    setTimeout(() => cameraApi.preset('iso'), 50);
  }
  notify('success', 'AIの結果を反映しました', `${plan.changes.length} 件を変更しました。3D表示と動作を確認してください。「元に戻す」（Ctrl+Z）で取り消せます。`, { timeout: 8000 });
  return true;
}
