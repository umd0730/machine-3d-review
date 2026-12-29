// 画面の各所（ボタン・メニュー・ショートカット）から呼ぶ操作。
// 文書の変更は必ず useDocument.apply を通し、元に戻せるようにする。
import { Matrix4 } from 'three';
import { backend, errorMessage } from '../backend';
import { createAction, createNode, KIND_INFO } from '../domain/factory';
import { matrixToTransform, transformMatrix } from '../domain/pose';
import { mountTransform } from '../domain/linkage';
import { createEmptyProject, createSampleProject } from '../domain/sample';
import { cadSources } from '../domain/cadTransfer';
import { stampedName } from '../domain/fileName';
import { withMark } from '../domain/hits';
import { parseProject, serializeProject, type ParseResult } from '../domain/serialize';
import { colorTargetNodes, removalImpact } from '../domain/tree';
import type { Action, AssetRef, NodeKind, ProjectDoc, SceneNode, Transform } from '../domain/types';
import { clearAssets, dropAssets, ensureAsset, isLoadAborted, LoadStopped, nodesFromModel, stopLoads, useAssets, type AssetEntry } from '../importers/assetStore';
import { defaultUnitScale } from '../importers/loadModel';
import { prepareStepReader } from '../importers/step/reader';
import { readUpAxes, UP_AXIS_GROUPS, upAxisGroup, type UpAxes } from '../importers/upAxis';
import { useAi } from '../store/aiStore';
import { comparedCycle, useCompare } from '../store/compareStore';
import { isDirty, useDocument } from '../store/documentStore';
import { getSetting, onSettingsError, setSetting } from '../store/settings';
import { selectedNodes } from '../store/selection';
import { rememberOperation, useRepeat } from '../store/repeatStore';
import { EDIT_TOOLS, useUi, type CommentDraft } from '../store/uiStore';
import { confirm, notify } from '../ui/feedback';
import { UpAxisPicker } from '../ui/UpAxisPicker';
import { freeOffset, suggestCarry } from '../viewport/assembly';
import { cameraApi } from '../viewport/controllers';
import { declineAutoSave, settleAutoSave, withoutAutoSave } from './autoSave';
import { createReview, deleteParts, duplicateParts, groupParts, moveParts, removeAction, removeReview, setPartsLocked, setPartsVisible, transferParts, ungroupParts } from './operations';
import { useCadTransfer } from '../store/cadTransferStore';
import { stopCheck, useCheck } from './reviewCheck';
import { adoptRecovery, clearOwnRecovery, forgetRecovery, pauseRecovery } from './recovery';

const doc = () => useDocument.getState().doc;
const apply = (...args: Parameters<ReturnType<typeof useDocument.getState>['apply']>) => useDocument.getState().apply(...args);
const ui = () => useUi.getState();

// ---------------- 部品 ----------------

/**
 * 部品を追加する。place があれば、その場所に置く。なければ、選択中の部品が台や取り付け先になる種類ならそこに付け、
 * ほかの部品と重なる場合は横にずらす。
 */
export function addNode(kind: NodeKind, place?: { parentId: string | null; transform: Transform }) {
  const sel = ui().selection;
  const hostId = place ? place.parentId : sel.length === 1 ? sel[0] : null;
  const host = hostId ? doc().nodes.find((n) => n.id === hostId) : undefined;
  const mount = place ? (host ? place.transform : null) : host ? mountTransform(host, createNode(kind)) : null;
  const parent = mount ? host : undefined;
  const siblings = doc().nodes.filter((n) => n.parentId === (parent?.id ?? null) && n.kind === kind).length;
  const node = createNode(kind, {
    name: `${KIND_INFO[kind].label} ${siblings + 1}`,
    parentId: parent?.id ?? null,
    transform: place?.transform ?? mount ?? mountTransform(createNode('group'), createNode(kind)) ?? undefined,
  });
  if (!place) node.transform.position[0] += freeOffset(node, parent);
  apply(`${KIND_INFO[kind].label}を追加`, (d) => {
    d.nodes.push(node);
  });
  if (parent) ui().setExpanded(parent.id, true);
  rememberOperation(`${KIND_INFO[kind].label}を追加`, () => addNode(kind), false);
  ui().select([node.id]);
  ui().setMode('model');
  // 追加した部品をすぐ画面上で動かせるよう、移動ツールにする（サイズ・回転ツール中はそのまま）
  if (!EDIT_TOOLS.includes(ui().tool)) ui().setTool('move');
  // 通常の追加は選択表示と移動ヒントで伝え、親子付けが発生した場合だけ通知する。
  if (parent) notify('success', `「${parent.name}」に「${node.name}」を載せました`);
}

export function updateNode(id: string, label: string, recipe: (n: SceneNode) => void, mergeKey?: string) {
  apply(
    label,
    (d) => {
      const n = d.nodes.find((x) => x.id === id);
      if (n) recipe(n);
    },
    mergeKey,
  );
}

/** 横倒しで取り込まれたモデル（Y が上のデータ）を、位置を保ったまま X 軸まわりに 90° 起こす。 */
export function standUp(id: string) {
  updateNode(id, '向きを90°起こす', (n) => {
    n.transform = { position: n.transform.position, rotation: matrixToTransform(new Matrix4().makeRotationX(Math.PI / 2).multiply(transformMatrix(n.transform))).rotation };
  });
}

/** 色を変える対象。形状を読み込めていない取込部品は、その部品自身を対象にする。 */
export function colorTargets(nodes: SceneNode[], ids: string[], assets: Record<string, AssetEntry>) {
  return colorTargetNodes(nodes, ids, (n) => {
    if (n.kind === 'group') return false;
    if (n.kind !== 'importRoot' && n.kind !== 'importPart') return true;
    const entry = assets[n.params.assetFile];
    return entry?.status !== 'ready' || !!entry.model.parts.get(n.params.sourcePath)?.meshes.length;
  });
}

export function setNodesColor(ids: string[], color: string) {
  const set = new Set(ids);
  apply(
    ids.length > 1 ? `部品 ${ids.length} 個の色を変更` : '色を変更',
    (d) => {
      for (const n of d.nodes) if (set.has(n.id)) n.color = color;
    },
    `color:${ids.join(',')}`,
  );
  rememberOperation('色の変更', () => {
    const targets = colorTargets(doc().nodes, ui().selection, useAssets.getState().entries).targets.map((n) => n.id);
    if (targets.length) setNodesColor(targets, color);
    else notify('warning', '繰り返せませんでした', '色を変えられる部品がないか、ロック中です。');
  });
}

export function showParts(ids: string[], visible: boolean) {
  setPartsVisible(ids, visible);
  rememberOperation(visible ? '表示する' : '非表示にする', () => showParts(ui().selection, visible));
}

export function lockParts(ids: string[], locked: boolean) {
  setPartsLocked(ids, locked);
  rememberOperation(locked ? 'ロック' : 'ロックを解除', () => lockParts(ui().selection, locked));
}

/** 1つ前の操作を、今選んでいる部品に繰り返す。 */
export function repeatLast() {
  const { last } = useRepeat.getState();
  if (!last) notify('info', '繰り返す操作がありません', '移動・複製・グループ化などの後に使えます。');
  else if (last.needsParts && !selectedNodes().length) notify('info', `「${last.label}」を繰り返す部品を選んでください`);
  else last.run();
}

/** AIへの指示などに貼り付けて部品を指定できるよう、部品IDをコピーする。 */
export async function copySelectedIds() {
  const nodes = selectedNodes();
  if (!nodes.length) return;
  const names = nodes.map((n) => n.name);
  try {
    await backend.copyText(nodes.map((n) => n.id).join(', '));
    notify('success', '部品IDをコピーしました', `${names.slice(0, 3).join('、')}${names.length > 3 ? ` ほか ${names.length - 3} 個` : ''}`);
  } catch (e) {
    notify('error', '部品IDをコピーできませんでした', `${errorMessage(e)}。もう一度コピーしてください。`);
  }
}

export async function deleteSelection() {
  const ids = ui().selection;
  if (ids.length === 0) return;
  const impact = removalImpact(doc(), ids);
  if (impact.actionCount > 0 || impact.carryCount > 0 || impact.reviewCount > 0 || impact.nodeCount > ids.length) {
    const lines = [`部品 ${impact.nodeCount} 個（子部品を含む）を削除します。`];
    if (impact.actionCount) lines.push(`この部品を動かす工程 ${impact.actionCount} 件も削除します。後続の工程の開始条件はつなぎ直します。`);
    if (impact.carryCount) lines.push(`工程 ${impact.carryCount} 件の「運ぶワーク」から、この部品を外します。`);
    if (impact.reviewCount) lines.push(`この部品に付いた指摘 ${impact.reviewCount} 件は削除せず、現在の位置に残します。`);
    lines.push('削除後も「元に戻す」（Ctrl+Z）で戻せます。');
    const r = await confirm('部品を削除しますか？', lines.map((l, i) => <p key={i}>{l}</p>), [
      { value: 'delete', label: '削除する', appearance: 'primary', danger: true },
    ]);
    if (r !== 'delete') return;
  }
  deleteParts(ids);
  rememberOperation('削除', () => void deleteSelection());
  ui().select([]);
  notify('success', `部品 ${impact.nodeCount} 個を削除しました`, '「元に戻す」で取り消せます。');
}

export function duplicateSelection() {
  const ids = ui().selection;
  if (ids.length === 0) return;
  const created = duplicateParts(ids);
  rememberOperation('複製', duplicateSelection);
  ui().select(created);
  notify('success', `部品 ${created.length} 個を複製しました`, '元の位置から右と手前に 50 mm ずらしています。動作は複製しません。');
}

export function groupSelection() {
  const ids = ui().selection;
  if (ids.length === 0) return;
  // 追加先を選ぶときに見分けられるよう、使っていない番号を付ける
  const names = new Set(doc().nodes.map((n) => n.name));
  let no = 1;
  while (names.has(`グループ ${no}`)) no++;
  const gid = groupParts(ids, `グループ ${no}`);
  rememberOperation('グループ化', groupSelection);
  if (gid) {
    ui().select([gid]);
    ui().setExpanded(gid, true);
  }
}

export function ungroupSelection() {
  const ids = ui().selection;
  const groups = doc().nodes.filter((n) => ids.includes(n.id) && n.kind === 'group');
  if (groups.length === 0) {
    notify('warning', 'グループ解除できません', 'グループ（フォルダのしるしの部品）を選んでから実行してください。');
    return;
  }
  rememberOperation('グループ解除', ungroupSelection);
  ui().select(ungroupParts(groups.map((g) => g.id)));
}

export function moveNodes(ids: string[], parentId: string | null, beforeId?: string | null) {
  const moved = moveParts(parentId ? '親子関係を設定' : '親子関係を解除', ids, parentId, beforeId);
  if (moved.length === 0) {
    notify('warning', '親子関係を変更できません', '部品を自分自身や自分の子部品の下には移動できません。');
    return;
  }
  if (parentId) ui().setExpanded(parentId, true);
}

export function addToGroup(ids: string[], groupId: string) {
  const count = moveParts('グループに追加', ids, groupId).length;
  if (!count) return;
  ui().setExpanded(groupId, true);
  notify('success', `「${doc().nodes.find((n) => n.id === groupId)?.name}」に部品 ${count} 個を追加しました`, '3D 上の位置は変わりません。「元に戻す」で取り消せます。');
}

export function transferMotion(fromId: string, toId: string) {
  const fromKind = doc().nodes.find((n) => n.id === fromId)?.kind;
  const res = transferParts(fromId, toId);
  const to = doc().nodes.find((n) => n.id === toId);
  notify(
    res.unaligned || res.kept ? 'warning' : 'success',
    `「${to?.name}」へ引き継ぎました`,
    `工程 ${res.actions} 件・指摘 ${res.reviews} 件の対象を変更しました。動きの向きは部品の向きに合わせて換算しています。${
      res.unaligned ? `向きが座標軸に揃わない工程が ${res.unaligned} 件あります。「動作作成」で方向を確認してください。` : ''
    }${res.kept ? `登録位置へ動かす工程 ${res.kept} 件は、引き継ぎ先がロボットではないため元の部品に残しました。` : ''}${
      (fromKind === 'conveyor' || fromKind === 'rollerConveyor') && res.actions > 0
        ? 'コンベアの搬送工程は、引き継ぎ先の部品そのものを動かします（搬送されるワーク部品へ引き継ぐのが基本です）。'
        : ''
    }元の部品は残しています。不要なら一覧の目のしるしで隠せます。`,
    { timeout: 10000 },
  );
}

// ---------------- 工程 ----------------

export function addAction(nodeId: string | null, type?: Action['type'], opts: Partial<Action> = {}) {
  const d = doc();
  const node = nodeId ? (d.nodes.find((n) => n.id === nodeId) ?? null) : null;
  const sched = useDocument.getState().schedule;
  // 既定では、いま最後に終わる工程の後に続ける
  const last = sched.order.filter((s) => !s.error).sort((a, b) => b.end - a.end)[0];
  const a = createAction(type === 'wait' ? null : node, {
    ...opts,
    type,
    start: last ? { type: 'afterEnd', refs: [last.action.id], delay: 0 } : { type: 'cycleStart', refs: [], delay: 0 },
  });
  apply('工程を追加', (dd) => {
    dd.scenario.actions.push(a);
  }, `add-action:${a.id}`);
  // 載っている・進む先にあるワークは、最初から一緒に動くようにする（追加と合わせて1回で元に戻せる）
  const work = suggestCarry(a);
  if (work.carry.length) {
    apply('工程を追加', (dd) => {
      const x = dd.scenario.actions.find((y) => y.id === a.id);
      if (x) Object.assign(x, work);
    }, `add-action:${a.id}`);
    const names = work.carry.map((id) => `「${d.nodes.find((n) => n.id === id)?.name}」`).join('');
    const before = d.scenario.actions.some((x) => x.nodeId === nodeId && work.carry.every((id) => x.carry.includes(id)));
    if (!before) notify('info', `${names}を運ぶワークに設定しました`, '違う場合は、右の「いっしょに運ぶワーク」で外せます。');
  }
  if (ui().mode !== 'motion') ui().setMode('motion');
  ui().selectAction(a.id);
  return a.id;
}

/** 工程の後に、逆向きに同じ量だけ戻る工程を続ける。 */
export function addReturnAction(id: string) {
  const list = doc().scenario.actions;
  const i = list.findIndex((a) => a.id === id);
  const src = list[i];
  const node = doc().nodes.find((n) => n.id === src?.nodeId);
  if (!src || !node) return;
  const back = createAction(node, {
    type: src.type,
    name: `${src.name} 戻り`,
    axis: `${src.axis[0] === '+' ? '-' : '+'}${src.axis[1]}` as Action['axis'],
    distance: src.distance,
    speed: src.speed,
    accelTime: src.accelTime,
    pivot: [...src.pivot],
    start: { type: 'afterEnd', refs: [src.id], delay: 0 },
  });
  apply('戻りの工程を追加', (d) => {
    d.scenario.actions.splice(i + 1, 0, back);
  });
  ui().selectAction(back.id);
}

export function updateAction(id: string, label: string, recipe: (a: Action) => void, mergeKey?: string) {
  apply(
    label,
    (d) => {
      const a = d.scenario.actions.find((x) => x.id === id);
      if (a) recipe(a);
    },
    mergeKey,
  );
}

export function deleteAction(id: string) {
  const a = doc().scenario.actions.find((x) => x.id === id);
  if (!a) return;
  removeAction(id);
  if (ui().selectedActionId === id) ui().selectAction(null);
  notify('success', `工程「${a.name}」を削除しました`, 'この工程を基準にしていた工程は、削除した工程の開始条件を引き継ぎました。');
}

// ---------------- 再生 ----------------

/** 再生の終わりの時刻。比較中は、並べている案のうち最も長いサイクル。 */
export const playbackEnd = () => (ui().mode === 'compare' ? comparedCycle() : useDocument.getState().schedule.cycleTime);

export function togglePlay() {
  const u = ui();
  const cycle = playbackEnd();
  if (cycle <= 0) {
    notify('info', '再生できる工程がありません', u.mode === 'compare' ? '比べている案に工程がありません。「この案を直す」で案を開き、工程を足してください。' : '「動作作成」で工程を足してください。');
    return;
  }
  if (!u.playing && u.time >= cycle) u.setTime(0);
  u.setPlaying(!u.playing);
}

export function seek(t: number) {
  ui().setTime(Math.min(Math.max(0, t), playbackEnd()));
}

// ---------------- レビュー ----------------

export function getAuthor(): string {
  const v = getSetting('author');
  return typeof v === 'string' ? v : '';
}
export function setAuthor(name: string) {
  setSetting('author', name);
}

export function addReview(title: string, body: string, author: string) {
  const draft = ui().commentDraft;
  if (!draft) return;
  const review = createReview({
    title,
    body: draft.hitKey ? withMark(body, draft.hitKey, 'linked') : body,
    author,
    anchor: { nodeId: draft.nodeId, local: draft.local },
    camera: cameraApi.get() ?? { position: [1500, -1500, 1500], target: [0, 0, 500] },
    time: ui().time,
  });
  setAuthor(author.trim());
  ui().setCommentDraft(null);
  ui().setTool('select'); // 続けてクリックして意図しないピンが増えないよう選択に戻す
  ui().setMode('review');
  ui().selectReview(review.id);
  notify('success', `指摘 #${review.no} を付けました`, '今の視点と再生時刻も一緒に残しています。');
}

/** 3Dの位置をクリックして指摘を付ける状態にする。 */
export function startComment() {
  if (!doc().nodes.length) return;
  ui().setMode('review');
  ui().setPlaying(false);
  ui().setTool('comment');
}

/** 3Dの決まった位置に、指摘の登録フォームを出す。 */
export function commentAt(anchor: CommentDraft) {
  startComment();
  ui().setCommentDraft(anchor);
}

export async function deleteReview(id: string) {
  const r = doc().reviews.find((x) => x.id === id);
  if (!r) return;
  const ok = await confirm(`指摘 #${r.no} を削除しますか？`, <p>「{r.title}」と返信 {r.replies.length} 件を削除します。「元に戻す」で戻せます。</p>, [
    { value: 'delete', label: '削除する', appearance: 'primary', danger: true },
  ]);
  if (ok !== 'delete') return;
  removeReview(id);
  ui().selectReview(null);
}

/** 登録時の視点・再生時刻を復元する。 */
export function restoreReview(id: string, animate = true) {
  const r = doc().reviews.find((x) => x.id === id);
  if (!r) return;
  const u = ui();
  u.setPlaying(false);
  u.setTime(r.time);
  u.selectReview(id);
  if (r.anchor.nodeId) u.select([r.anchor.nodeId]);
  cameraApi.set(r.camera, animate);
}

// ---------------- ファイル ----------------

export function suggestedName() {
  return doc().meta.name || '新しい装置';
}

export async function ensureAllAssets(d: ProjectDoc, workspaceId: string) {
  // 読み終わらないCADがあっても、装置の編集と保存を続けられるようにする
  const { busy } = ui();
  if (busy && d.assets.length) ui().setBusy(busy, stopLoads);
  const results = await Promise.allSettled(d.assets.map((a) => ensureAsset(a, backend.assetUrl(workspaceId, a.file))));
  const failed = results
    .map((r, i) => (r.status === 'rejected' && !isLoadAborted(r.reason) ? `${d.assets[i].name}：${errorMessage(r.reason)}` : null))
    .filter((x): x is string => !!x);
  if (failed.length) {
    notify('error', '一部のCADを表示できません', `${failed.join(' / ')}。部品と動作は読み込めています。CADを取り込み直してください。`);
  }
}

export function resetView() {
  useCompare.getState().reset();
  resetWork();
  setTimeout(() => cameraApi.preset('iso'), 50);
}

/** 選択や再生など、開いている内容に結び付いた画面の状態を戻す。 */
export function resetWork() {
  // 同じ指摘番号・部品IDがある別の文書に、前の依頼内容を持ち込まない。
  useAi.setState({ picked: [], pickedHits: [], drafts: {}, extras: [] });
  stopCheck();
  useCheck.setState({ key: null, failedKey: null, hits: [], always: [], error: null });
  useCadTransfer.setState({ moved: {}, picks: {} });
  useRepeat.setState({ last: null });
  const u = ui();
  u.setPlaying(false);
  u.setTime(0);
  u.select([]);
  u.selectAction(null);
  u.selectReview(null);
  u.selectHit(null);
  u.setCommentDraft(null);
  u.setMateFrom(null);
  u.setPickPlaceOpen(false);
  u.setModelPanel('tree');
}

export async function save(saveAs = false): Promise<boolean> {
  await settleAutoSave();
  const st = useDocument.getState();
  if (st.save.status === 'saving') {
    notify('info', '保存中です', '完了するまでお待ちください。');
    return false;
  }
  const { doc: snapshot, session } = st;
  // 保存中に別の装置へ切り替わったら、結果を新しい装置の状態にしない
  const current = () => useDocument.getState().session === session;
  st.setSave({ status: 'saving' });
  try {
    const res = await backend.save(serializeProject(snapshot), saveAs ? null : st.filePath, stampedName(suggestedName()));
    if (res.cancelled) {
      if (current()) useDocument.getState().setSave({ status: 'idle' });
      return false;
    }
    if (current()) {
      useDocument.getState().markSaved(snapshot, res.path);
      forgetRecovery();
    }
    notify('success', '保存しました', res.path);
    return true;
  } catch (e) {
    const message = errorMessage(e);
    if (current()) useDocument.getState().setSave({ status: 'error', message });
    notify('error', '保存できませんでした', `${message}。編集内容は画面に残っています。保存先やファイルを確認して、もう一度保存してください。`);
    return false;
  }
}

/** 未保存の変更があれば、続ける前に確認する。続けてよければ true。 */
export async function guardUnsaved(action: string): Promise<boolean> {
  await settleAutoSave();
  if (!isDirty(useDocument.getState())) return true;
  const r = await withoutAutoSave(() =>
    confirm('保存していない変更があります', <p>{action}前に、今の装置を保存しますか？</p>, [
      { value: 'save', label: '保存して続ける', appearance: 'primary' },
      { value: 'discard', label: '保存せずに続ける' },
    ]),
  );
  if (r === 'cancel') return false;
  if (r === 'save') return save(false);
  declineAutoSave(doc());
  return true;
}

export async function newProject(sample = false) {
  if (!(await guardUnsaved(sample ? 'サンプル装置を開く' : '新しい装置を作る'))) return;
  try {
    const { workspaceId } = await backend.newProject();
    clearAssets();
    const d = sample ? createSampleProject() : createEmptyProject();
    useDocument.getState().load(d, { filePath: null, workspaceId, markSaved: true });
    void clearOwnRecovery();
    resetView();
    ui().setMode(sample ? 'motion' : 'model');
  } catch (e) {
    notify('error', '新しい装置を作れませんでした', `${errorMessage(e)}。アプリを再起動してから、もう一度お試しください。`);
  }
}

async function loadOpened(res: { path: string; project: string; workspaceId: string }, markSaved: boolean) {
  let parsed: ParseResult;
  try {
    parsed = parseProject(res.project);
    const { doc, migrated, warnings } = parsed;
    useDocument.getState().load(doc, { filePath: res.path || null, workspaceId: res.workspaceId, markSaved, holdAutoSave: !markSaved || migrated || warnings.length > 0 });
  } catch (e) {
    // 作業フォルダだけが切り替わったままだと、今の装置のCADが見つからず保存できなくなる
    await backend.cancelOpen().catch((x: unknown) => console.warn('作業フォルダを元に戻せません', x));
    throw e;
  }
  const { doc: d, warnings, migrated } = parsed;
  clearAssets();
  if (markSaved) void clearOwnRecovery();
  resetView();
  await ensureAllAssets(d, res.workspaceId);
  if (migrated)
    notify('info', '以前の形式のファイルを変換して開きました', '高さを Y から Z に置き換えました。見た目の配置と動きは変わりません。保存すると新しい形式になり、以前のバージョンのアプリでは開けなくなります。自動保存は、一度保存してから始めます。', { timeout: -1 });
  if (warnings.length) notify('warning', 'ファイルの一部を補正して開きました', `${warnings.join(' / ')}。自動保存は、一度保存してから始めます。`);
}

export async function openProject(path?: string) {
  if (!(await guardUnsaved('別のファイルを開く'))) return;
  try {
    ui().setBusy('ファイルを開いています…');
    const res = path ? await backend.openPath(path) : await backend.open();
    if (res.cancelled) return;
    await loadOpened(res, true);
    notify('success', '開きました', res.path);
  } catch (e) {
    notify('error', 'ファイルを開けませんでした', `${errorMessage(e)}。今の装置はそのままです。`);
  } finally {
    ui().setBusy(null);
  }
}

/** 取り込むファイルの上方向を、種類ごとに尋ねる。前回の選択を初期値にする。取り消したら null。 */
async function askUpAxes(files: Pick<AssetRef, 'name' | 'format'>[]): Promise<UpAxes | null> {
  let axes = readUpAxes(getSetting('upAxes'));
  const groups = UP_AXIS_GROUPS.map((group) => ({ group, names: files.filter((f) => upAxisGroup(f.format) === group).map((f) => f.name) })).filter((g) => g.names.length);
  const r = await confirm(
    'モデルの上方向を選んでください',
    <>
      <p>元のCADで上を向いている軸を選びます。違う軸を選ぶと、モデルが90°倒れて表示されます。</p>
      <UpAxisPicker groups={groups} initial={axes} onChange={(group, up) => (axes = { ...axes, [group]: up })} />
    </>,
    [{ value: 'import', label: '取り込む', appearance: 'primary' }],
  );
  if (r !== 'import') return null;
  setSetting('upAxes', axes);
  return axes;
}

export async function importModels() {
  prepareStepReader();
  try {
    const res = await backend.importModels();
    if (res.cancelled) return;
    if (res.workspaceId) useDocument.getState().setWorkspace(res.workspaceId);
    for (const f of res.failed) notify('error', '取り込めないファイルがありました', f);
    if (res.assets.length === 0) return;
    const assets = res.assets.map((f): AssetRef => ({ ...f, unitScale: defaultUnitScale(f.format) }));
    // 上方向を選んでいる間に読み始める。複数のファイルは同時に読み、選んだ順に画面へ加える
    const known = useAssets.getState().entries;
    const started = assets.map((a) => a.file).filter((f) => !known[f]);
    const loads = assets.map((a) => ensureAsset(a, backend.assetUrl(res.workspaceId, a.file)));
    for (const l of loads) l.catch(() => {}); // 失敗は、画面へ加えるときに知らせる
    const axes = await askUpAxes(assets);
    if (!axes) return dropAssets(started);
    const hasTempBindings = cadSources(doc()).length > 0;
    const done: { name: string; rootId: string; parts: number; tris: number; invalid: number; scaled: boolean }[] = [];
    for (const [i, asset] of assets.entries()) {
      ui().setBusy(`「${asset.name}」を読み込んでいます…（大きなファイルは時間がかかります）`, stopLoads);
      try {
        const model = await loads[i];
        if (model.triangleCount === 0) throw new Error('表示できる面が含まれていません（部品が別ファイルに分かれた STEP の場合は、1つのファイルにまとめて書き出す必要があります）');
        const { nodes, rootId } = nodesFromModel(model, asset, axes[upAxisGroup(asset.format)]);
        apply('CADを取り込む', (d) => {
          if (!d.assets.some((a) => a.file === asset.file)) d.assets.push(asset);
          d.nodes.push(...nodes);
          if (d.meta.stage === 'concept' && d.nodes.some((n) => n.kind !== 'importRoot' && n.kind !== 'importPart')) {
            // 構想モデルがある状態での取込は、設計段階への移行とみなす
            d.meta.stage = 'design';
          }
        });
        done.push({ name: asset.name, rootId, parts: model.partCount, tris: model.triangleCount, invalid: model.invalidTriangles ?? 0, scaled: asset.unitScale !== 1 });
      } catch (e) {
        if (e instanceof LoadStopped) {
          notify('info', `「${asset.name}」の取込を中止しました`, '今の装置はそのままです。');
          continue;
        }
        notify('error', `「${asset.name}」を読み込めませんでした`, `${errorMessage(e)}。別の形式（STEP・GLB・STL・OBJ）で書き出し直して、もう一度取り込んでください。`);
      }
    }
    if (done.length > 0) {
      const roots = done.map((d) => d.rootId);
      ui().select(roots);
      for (const r of roots) ui().setExpanded(r, true);
      ui().setMode('model');
      const canReplace = hasTempBindings && doc().nodes.some((n) => n.kind === 'importPart');
      if (canReplace) ui().setModelPanel('cad');
      setTimeout(() => {
        const { ignored, size } = cameraApi.fit(roots);
        const m = size.map((v) => `${(v / 1000).toFixed(1)} m`).join(' × ');
        if (ignored > 0)
          notify('warning', '極端に離れた位置に部品があります', `形状 ${ignored} 個を最初の表示範囲から外しました。元のCADで配置を確認してください。部品の一覧で選んで F を押すと表示できます。`, { timeout: -1 });
        else if (Math.max(...size) > 100_000)
          notify('warning', 'CADがとても大きく取り込まれました', `大きさは ${m} です。想定と違う場合は、元のCADで書き出しの単位を確認してください。`, { timeout: -1 });
      }, 50);
      const invalid = done.filter((d) => d.invalid > 0);
      if (invalid.length)
        notify('warning', '座標が壊れた面を除いて取り込みました', `${invalid.map((d) => `${d.name}：三角形 ${d.invalid.toLocaleString()} 個`).join(' ／ ')}。欠けている形状がないか確認してください。`, { timeout: -1 });
      // 複数ファイルでもトーストは1件にまとめ、画面を覆わないようにする
      const lines = done.map((d) => `${d.name}：部品 ${d.parts} 個・三角形 ${Math.round(d.tris).toLocaleString()} 個`);
      notify(
        'success',
        done.length === 1 ? `「${done[0].name}」を取り込みました` : `CADを ${done.length} 件取り込みました`,
        `${lines.join(' ／ ')}。${done.some((d) => d.scaled) ? 'glTF は m 単位として mm に換算しています。' : ''}${canReplace ? '左のパネルで、CAD部品ごとに、今のどの部品と入れ替えるかを選べます。' : ''}`,
        { timeout: 9000 },
      );
    }
  } catch (e) {
    notify('error', 'CADを取り込めませんでした', `${errorMessage(e)}。ファイルが他のアプリで開かれていないか確認してください。`);
  } finally {
    ui().setBusy(null);
  }
}

export async function startup() {
  onSettingsError((e) => notify('warning', '設定を保存できませんでした', `${errorMessage(e)}。画面の明るさや最近の色などの変更は、アプリを閉じると元に戻ります。`));
  try {
    const s = await backend.session();
    useDocument.getState().setWorkspace(s.workspaceId);
    const rec = await backend.checkRecovery();
    if (rec.available) {
      const when = rec.savedAt ? new Date(rec.savedAt).toLocaleString('ja-JP') : '不明';
      const r = await confirm(
        '前回保存されなかった編集内容があります',
        <>
          <p>アプリが正常に終了しなかった可能性があります。{when} 時点の編集内容を復元できます。</p>
          {rec.filePath ? <p>元のファイル：{rec.filePath}</p> : null}
          <p>「破棄する」を選ぶと、復旧データは削除されます。</p>
        </>,
        [
          { value: 'restore', label: '復元する', appearance: 'primary' },
          { value: 'discard', label: '破棄する' },
        ],
      );
      if (r === 'restore') {
        const res = await backend.restoreRecovery();
        await loadOpened(res, false);
        adoptRecovery();
        notify('success', '編集内容を復元しました', '内容を確認して保存してください。');
      } else if (r === 'discard') {
        await backend.discardRecovery();
      }
    }
  } catch (e) {
    notify('error', '起動時の確認に失敗しました', `${errorMessage(e)}。編集はできますが、保存前に保存先を確認してください。`);
  }
}

/** 履歴を1つ動かす。案をまたいだときは、前の案の選択などを残さない。 */
function stepHistory(step: 'undo' | 'redo', done: string) {
  const before = doc().activeProposalId;
  const label = useDocument.getState()[step]();
  if (!label) return;
  if (doc().activeProposalId !== before) resetWork();
  notify('info', `${done}：${label}`, undefined, { timeout: 2000 });
}
export const undo = () => stepHistory('undo', '元に戻しました');
export const redo = () => stepHistory('redo', 'やり直しました');

/**
 * ウィンドウを閉じる前の確認。未保存の状態をネイティブ側へ伝え、
 * ×ボタンで閉じようとしたときは保存するかを尋ねてから閉じる。
 */
export function installCloseGuard(): () => void {
  let last: boolean | null = null;
  const sync = () => {
    const dirty = isDirty(useDocument.getState());
    if (dirty !== last) {
      last = dirty;
      backend.setDirty(dirty);
    }
  };
  sync();
  const unsubDoc = useDocument.subscribe(sync);
  let asking = false; // ×ボタンの連打で確認ダイアログが重ならないようにする
  const unsubClose = backend.onCloseRequested(async () => {
    if (asking) return;
    asking = true;
    try {
      if (!(await guardUnsaved('アプリを終了する'))) return;
      // 保存しないと決めた内容を、次の起動で「復元しますか」と尋ねない
      pauseRecovery(true);
      await clearOwnRecovery();
      await backend.confirmClose();
    } catch (e) {
      pauseRecovery(false);
      notify('error', 'アプリを終了できませんでした', `${errorMessage(e)}。保存してから、もう一度閉じてください。`);
    } finally {
      asking = false;
    }
  });
  return () => {
    unsubDoc();
    unsubClose();
  };
}
