// 引数の id から文書の中身を引く。見つからなければ、AI が次にすることを添えて失敗させる。
import { descendantIds } from '../domain/tree';
import type { Action, Review, SceneNode } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { ToolError } from './tool';

const doc = () => useDocument.getState().doc;

export function partsOf(ids: string[]): SceneNode[] {
  const map = new Map(doc().nodes.map((n) => [n.id, n]));
  const missing = ids.filter((id) => !map.has(id));
  if (missing.length) throw new ToolError(`部品「${missing.join('、')}」が見つかりません。list_parts で id を確認してください`);
  return [...new Set(ids)].map((id) => map.get(id)!);
}
export const partOf = (id: string): SceneNode => partsOf([id])[0];

export function actionOf(id: string): Action {
  const a = doc().scenario.actions.find((x) => x.id === id);
  if (!a) throw new ToolError(`工程「${id}」が見つかりません。get_sequence で id を確認してください`);
  return a;
}

export function reviewOf(id: string): Review {
  const r = doc().reviews.find((x) => x.id === id);
  if (!r) throw new ToolError(`レビュー「${id}」が見つかりません。list_reviews で id を確認してください`);
  return r;
}

/** 利用者がロックした部品は AI に変えさせない。withChildren なら子部品も確かめる。 */
export function assertUnlocked(ids: string[], withChildren = false) {
  const all = new Set(ids);
  if (withChildren) for (const id of ids) descendantIds(doc().nodes, id).forEach((d) => all.add(d));
  const locked = doc().nodes.filter((n) => all.has(n.id) && n.locked);
  if (locked.length) throw new ToolError(`ロック中の部品があるため変更しませんでした（${locked.map((n) => `${n.name} [${n.id}]`).join('、')}）。必要なら、利用者にアプリでのロック解除を依頼してください`);
}
