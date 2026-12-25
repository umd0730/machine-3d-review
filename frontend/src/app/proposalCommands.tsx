// 構想の案（分岐・切替・名前・メモ・削除・別ファイルからの追加）の操作。どれも1回の「元に戻す」で取り消せる。
import { backend, errorMessage } from '../backend';
import { isComparable } from '../domain/compare';
import { activeProposal, addProposalsFrom, branchProposal, contentOf, proposalLabel, removeProposal, switchProposal } from '../domain/proposals';
import { parseProject } from '../domain/serialize';
import { comparedIds, MAX_COMPARE, useCompare } from '../store/compareStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { confirm, notify } from '../ui/feedback';
import { cameraApi } from '../viewport/controllers';
import { ensureAllAssets, resetWork } from './commands';

const doc = () => useDocument.getState().doc;
const apply = (...args: Parameters<ReturnType<typeof useDocument.getState>['apply']>) => useDocument.getState().apply(...args);
const find = (id: string) => doc().proposals.find((p) => p.id === id);

export function createBranch(name: string) {
  const from = activeProposal(doc());
  const next = branchProposal(doc(), name.trim() || '変更案');
  apply(`${proposalLabel(from)}から分岐`, () => next);
  resetWork();
  const { ids, setIds } = useCompare.getState();
  if (ids && ids.length < MAX_COMPARE) setIds([...ids, next.activeProposalId]);
  notify('success', `${proposalLabel(activeProposal(next))}を作りました`, `ここからの編集は新しい案だけに反映され、${proposalLabel(from)}はそのまま残ります。ファイルへの保存は Ctrl+S で行います。`, { timeout: 7000 });
}

/** 案を開いて編集できるようにする。 */
export function openProposal(id: string) {
  const target = find(id);
  if (!target || id === doc().activeProposalId) return;
  const related = isComparable(contentOf(doc(), doc().activeProposalId)!, contentOf(doc(), id)!);
  apply(`${proposalLabel(target)}に切替`, () => switchProposal(doc(), id));
  resetWork();
  // 分岐した案どうしは同じ視点のまま見比べられるようにし、別の装置なら全体を映す
  if (!related) setTimeout(() => cameraApi.preset('iso', false), 50);
}

export function renameProposal(id: string, name: string) {
  const v = name.trim();
  if (!v || v === find(id)?.name) return;
  apply('案の名前を変更', (d) => void (d.proposals.find((p) => p.id === id)!.name = v));
}

export function setProposalNote(id: string, note: string) {
  if (note === find(id)?.note) return;
  apply('案のメモを変更', (d) => void (d.proposals.find((p) => p.id === id)!.note = note), `proposal-note:${id}`);
}

export async function deleteProposal(id: string) {
  const target = find(id);
  const content = contentOf(doc(), id);
  if (!target || !content || doc().proposals.length < 2) return;
  const r = await confirm(
    `${proposalLabel(target)}を削除しますか？`,
    <p>
      部品 {content.nodes.length} 個・工程 {content.scenario.actions.length} 件・レビュー {content.reviews.length} 件を削除します。他の案は残ります。「元に戻す」で戻せます。
    </p>,
    [{ value: 'delete', label: '削除する', appearance: 'primary', danger: true }],
  );
  if (r !== 'delete' || !find(id)) return;
  const active = doc().activeProposalId;
  apply(`${proposalLabel(target)}を削除`, () => removeProposal(doc(), id));
  if (doc().activeProposalId !== active) resetWork();
  if (useCompare.getState().listId === id) useCompare.getState().setList(null);
  notify('success', `${proposalLabel(target)}を削除しました`, '「元に戻す」（Ctrl+Z）で戻せます。');
}

export async function addProposalsFromFile() {
  const ui = useUi.getState();
  try {
    ui.setBusy('案を読み込んでいます…');
    const res = await backend.readForProposal();
    if (res.cancelled) return;
    const { doc: other, warnings } = parseProject(res.project);
    // 選んでいる間に別のプロジェクトへ切り替わっていたら、取込ファイルの置き場が食い違う
    if (res.workspaceId !== useDocument.getState().workspaceId) throw new Error('読み込んでいる間に、開いているプロジェクトが変わりました');
    const fileName = res.path.split(/[\\/]/).pop() ?? res.path;
    const { doc: next, added } = addProposalsFrom(doc(), other, fileName);
    const shown = comparedIds(doc(), useCompare.getState().ids);
    apply(`「${fileName}」の案を追加`, () => next);
    useCompare.getState().setIds([...shown, ...added].slice(0, MAX_COMPARE));
    notify('success', `案を ${added.length} 件追加しました`, `「${fileName}」の内容を複製しました。元のファイルは変わりません。`, { timeout: 6000 });
    if (warnings.length) notify('warning', 'ファイルの一部を補正して追加しました', warnings.join(' / '));
    await ensureAllAssets(other, res.workspaceId);
  } catch (e) {
    notify('error', '案を追加できませんでした', `${errorMessage(e)}。現在のプロジェクトはそのままです。`);
  } finally {
    ui.setBusy(null);
  }
}
