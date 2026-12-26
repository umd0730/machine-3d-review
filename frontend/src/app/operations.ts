// 文書を変える操作。画面のボタンと外部 AI（MCP）の両方から呼ぶため、選択・確認・通知などの画面の処理は含めない。
// 1回の呼び出しが、元に戻す1回分になる。
import { hideable } from '../domain/cadTransfer';
import { duplicateNodes, groupNodes, removalImpact, removeActions, removeNodes, reparent, transferBindings, ungroup, type RemovalImpact } from '../domain/tree';
import type { Action, ProjectStage, Review, ReviewReply, ReviewStatus, Vec3 } from '../domain/types';
import { useDocument } from '../store/documentStore';

const doc = () => useDocument.getState().doc;
const apply = (...args: Parameters<ReturnType<typeof useDocument.getState>['apply']>) => useDocument.getState().apply(...args);

// ---------------- 部品 ----------------

export function deleteParts(ids: string[]): RemovalImpact {
  const impact = removalImpact(doc(), ids);
  apply('部品を削除', (d) => removeNodes(d, ids));
  return impact;
}

export function duplicateParts(ids: string[], offset?: Vec3): string[] {
  let created: string[] = [];
  apply('部品を複製', (d) => {
    created = duplicateNodes(d, ids, offset);
  });
  return created;
}

export function groupParts(ids: string[], name?: string): string | null {
  let gid: string | null = null;
  apply('グループ化', (d) => {
    gid = groupNodes(d, ids, name);
  });
  return gid;
}

export function ungroupParts(groupIds: string[]): string[] {
  let children: string[] = [];
  apply('グループ解除', (d) => {
    for (const id of groupIds) children = children.concat(ungroup(d, id));
  });
  return children;
}

/** 3D 上の位置を保ったまま親を変える。移した部品の id を返す（自分の子孫の下へは移せない）。 */
export function moveParts(label: string, ids: string[], parentId: string | null, beforeId?: string | null): string[] {
  let moved: string[] = [];
  apply(label, (d) => {
    moved = reparent(d, ids, parentId, beforeId);
  });
  return moved;
}

export function transferParts(fromId: string, toId: string) {
  let res = { actions: 0, reviews: 0, unaligned: 0, kept: 0 };
  apply('動きと指摘を引き継ぐ', (d) => {
    res = transferBindings(d, fromId, toId);
  });
  return res;
}

/** 仮部品に付けた動き・指摘をCAD部品へまとめて付け替え、差し替えた仮部品を隠す。moved は、前に差し替えた仮部品。 */
export function transferToCad(pairs: { from: string; to: string }[], moved: string[]) {
  const res = { actions: 0, reviews: 0, unaligned: 0 };
  apply(pairs.length > 1 ? `仮部品 ${pairs.length} 個をCAD部品に差し替える` : '仮部品をCAD部品に差し替える', (d) => {
    for (const { from, to } of pairs) {
      const r = transferBindings(d, from, to);
      res.actions += r.actions;
      res.reviews += r.reviews;
      res.unaligned += r.unaligned;
    }
    const hide = new Set(hideable(d, [...moved, ...pairs.map((p) => p.from)]));
    for (const n of d.nodes) if (hide.has(n.id)) n.visible = false;
  });
  return res;
}

export function setPartsVisible(ids: string[], visible: boolean) {
  apply(visible ? '表示する' : '非表示にする', (d) => {
    for (const n of d.nodes) if (ids.includes(n.id)) n.visible = visible;
  });
}

export function setPartsLocked(ids: string[], locked: boolean) {
  apply(locked ? 'ロック' : 'ロック解除', (d) => {
    for (const n of d.nodes) if (ids.includes(n.id)) n.locked = locked;
  });
}

// ---------------- 工程 ----------------

export function removeAction(id: string) {
  apply('工程を削除', (d) => removeActions(d, [id]));
}

/** 工程を一覧の index 番目（0 始まり）へ移す。並び順だけを変え、開始条件は変えない。 */
export function moveActionTo(id: string, index: number) {
  apply('工程の順序を変更', (d) => {
    const list: Action[] = d.scenario.actions;
    const from = list.findIndex((a) => a.id === id);
    if (from < 0 || index < 0 || index >= list.length || from === index) return;
    const [a] = list.splice(from, 1);
    list.splice(index, 0, a);
  });
}

// ---------------- プロジェクト ----------------

export const setProjectName = (name: string) => apply('装置の名前を変更', (d) => void (d.meta.name = name));
export const setProjectStage = (stage: ProjectStage) => apply('段階を変更', (d) => void (d.meta.stage = stage));
export const setTargetCycleTime = (v: number) => apply('目標サイクルタイムを変更', (d) => void (d.scenario.targetCycleTime = v));

// ---------------- レビュー ----------------

export function createReview(input: Pick<Review, 'title' | 'body' | 'author' | 'anchor' | 'camera' | 'time'> & { status?: ReviewStatus }): Review {
  const now = new Date().toISOString();
  const review: Review = {
    id: `r_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    no: Math.max(0, ...doc().reviews.map((r) => r.no)) + 1,
    title: input.title.trim() || '（無題）',
    body: input.body.trim(),
    author: input.author.trim(),
    status: input.status ?? 'open',
    createdAt: now,
    updatedAt: now,
    anchor: { nodeId: input.anchor.nodeId, local: input.anchor.local.map((v) => Math.round(v * 10) / 10) as Vec3 },
    camera: input.camera,
    time: Math.round(input.time * 100) / 100,
    replies: [],
  };
  apply('レビューを登録', (d) => {
    d.reviews.push(review);
  });
  return review;
}

export function updateReview(id: string, label: string, recipe: (r: Review) => void, mergeKey?: string) {
  apply(
    label,
    (d) => {
      const r = d.reviews.find((x) => x.id === id);
      if (r) {
        recipe(r);
        r.updatedAt = new Date().toISOString();
      }
    },
    mergeKey,
  );
}

export const newReply = (text: string, author: string): ReviewReply => ({ id: crypto.randomUUID(), author, text, createdAt: new Date().toISOString() });

export function addReply(id: string, text: string, author: string) {
  updateReview(id, '返信を追加', (r) => void r.replies.push(newReply(text, author)));
}

export function removeReview(id: string) {
  apply('レビューを削除', (d) => {
    d.reviews = d.reviews.filter((x) => x.id !== id);
  });
}
