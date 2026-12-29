// ツールの共通の型と、編集ツールに共通の約束（revision の照合・AI の操作としての記録・画面への通知）。
import { editAsAi, useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { notify } from '../ui/feedback';
import { obj, str, type Fields, type Infer } from './schema';

export interface ToolImage {
  data: string; // base64
  mimeType: string;
}

export interface ToolOutput {
  data: unknown;
  image?: ToolImage;
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  destructive: boolean;
  run: (args: never) => Promise<ToolOutput>;
}

/** AI に理由を伝えて直させる失敗。内容はそのまま AI へ返す。 */
export class ToolError extends Error {}

interface Spec<F extends Fields> {
  name: string;
  title: string;
  description: string;
  input: F;
}

/** 文書を変えないツール。view は、利用者の画面の表示だけを変える。 */
export function viewTool<F extends Fields>(kind: 'read' | 'view', spec: Spec<F> & { run: (args: Infer<F>) => unknown; image?: (args: Infer<F>) => Promise<ToolOutput> }): Tool {
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    inputSchema: obj(spec.input).json,
    readOnly: kind === 'read',
    destructive: false,
    run: async (args: Infer<F>) => (spec.image ? spec.image(args) : { data: await spec.run(args) }),
  } as Tool;
}

// 起動し直すと番号は 0 に戻るため、前回の起動で得た revision と区別する
const EPOCH = Math.random().toString(36).slice(2, 8);
export const currentRevision = () => `${EPOCH}-${useDocument.getState().revision}`;

function assertEditable(revision: string) {
  const ui = useUi.getState();
  if (ui.busy) throw new ToolError(`アプリが処理中のため変更しませんでした（${ui.busy}）。終わってから、もう一度実行してください`);
  if (ui.liveEdit) throw new ToolError('利用者が3D上で部品を動かしている途中のため変更しませんでした。少し待ってから、もう一度実行してください');
  const now = currentRevision();
  if (revision !== now)
    throw new ToolError(`文書が変わっているため変更しませんでした（指定 ${revision}、現在 ${now}）。利用者の編集か、同じ要求の再送が考えられます。必要な情報を取得し直し、まだ必要なら新しい revision で実行してください`);
}

/** 編集の後に必ず返す情報。 */
export function documentState() {
  const { schedule } = useDocument.getState();
  const errors = schedule.order.filter((s) => s.error).map((s) => ({ actionId: s.action.id, name: s.action.name, error: s.error }));
  return { revision: currentRevision(), cycleTime: round(schedule.cycleTime), ...(errors.length ? { scheduleErrors: errors } : {}) };
}

export const round = (v: number, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;

const revisionField = { revision: str('直前に取得した revision。文書がその後に変わっていれば、何も変更せずエラーになる') };

/**
 * 文書を変えるツール。run は同期で、投げれば何も変わらない。
 * 時間のかかる準備が要るときは prepare に分け、その間に文書が変わっていないかを run の直前にもう一度確かめる。
 */
export function editTool<F extends Fields, P = undefined>(
  spec: Spec<F> & { destructive?: boolean; prepare?: (args: Infer<F>) => Promise<P>; run: (args: Infer<F>, prepared: P) => object | void },
): Tool {
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    inputSchema: obj({ ...revisionField, ...spec.input }).json,
    readOnly: false,
    destructive: !!spec.destructive,
    run: async (args: Infer<F> & { revision: string }) => {
      assertEditable(args.revision);
      const prepared = (await spec.prepare?.(args)) as P;
      if (spec.prepare) assertEditable(args.revision);
      const before = useDocument.getState();
      const result = editAsAi(() => spec.run(args, prepared));
      const after = useDocument.getState();
      const changed = after.doc !== before.doc;
      if (changed) {
        pruneSelection();
        const undone = after.past.length < before.past.length;
        if (undone) notify('info', `AIが元に戻しました：${before.past.at(-1)?.label}`);
        else notify('info', after.past.at(-1)?.label ?? 'AI：変更', '「元に戻す」（Ctrl+Z）で取り消せます。');
      }
      return { data: { ...result, changed, ...documentState() } };
    },
  } as Tool;
}

/** 無くなった部品・工程・レビューを、画面の選択から外す。 */
function pruneSelection() {
  const { doc } = useDocument.getState();
  const ui = useUi.getState();
  const ids = new Set(doc.nodes.map((n) => n.id));
  if (ui.selection.some((id) => !ids.has(id))) useUi.setState({ selection: ui.selection.filter((id) => ids.has(id)) });
  if (ui.selectedActionId && !doc.scenario.actions.some((a) => a.id === ui.selectedActionId)) ui.selectAction(null);
  if (ui.selectedReviewId && !doc.reviews.some((r) => r.id === ui.selectedReviewId)) ui.selectReview(null);
}
