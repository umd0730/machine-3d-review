// ギズモで動かした量を覚え、今選んでいる部品を同じだけ動かす。
import { Box3, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { frameWorldMatrix } from '../domain/pose';
import { isResizable, MAX_PARAM, PARAM_DEFS } from '../domain/resize';
import { nodeMap, topLevelIds } from '../domain/tree';
import type { SceneNode } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { rememberOperation } from '../store/repeatStore';
import { useUi } from '../store/uiStore';
import { notify } from '../ui/feedback';
import { applyWorldMove } from './assembly';

/** 選んだ部品のうち、まとめて動かすもの。ロック中の部品と、選んだ親と一緒に動く部品は除く。 */
export const movableIds = (nodes: SceneNode[], ids: string[]) => {
  const locked = new Set(nodes.filter((n) => n.locked).map((n) => n.id));
  return topLevelIds(nodes, ids.filter((id) => !locked.has(id)));
};

const amount = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}`;
const locked = () => notify('warning', '繰り返せませんでした', 'ロック中の部品は動かせません。ロックを解除するか、別の部品を選んでください。');

/** 装置全体の座標で動かした量を覚える。動いていなければ、前の操作を残す。 */
export function rememberMove(by: Vector3) {
  const parts = (['x', 'y', 'z'] as const).flatMap((k) => (Math.abs(by[k]) >= 0.05 ? [`${k.toUpperCase()} ${amount(by[k])}`] : []));
  if (!parts.length) return;
  const move = new Matrix4().makeTranslation(by.x, by.y, by.z);
  rememberOperation(`移動（${parts.join('・')} mm）`, () => {
    const ids = movableIds(useDocument.getState().doc.nodes, useUi.getState().selection);
    if (ids.length) applyWorldMove(ids, move, ids.length > 1 ? `部品 ${ids.length} 個を移動` : '部品を移動');
    else locked();
  });
}

/** 装置全体の座標での回転を覚える。1個ならその部品の原点、複数なら原点どうしの中心で回す。 */
export function rememberTurn(turn: Quaternion) {
  const degrees = Math.round(MathUtils.radToDeg(new Quaternion().angleTo(turn)));
  if (!degrees) return;
  const q = turn.clone();
  rememberOperation(`回転（${degrees}°）`, () => {
    const { doc, poseIndex } = useDocument.getState();
    const { selection, time } = useUi.getState();
    const ids = movableIds(doc.nodes, selection);
    if (!ids.length) return locked();
    const nodes = nodeMap(doc.nodes);
    const box = new Box3();
    for (const id of ids) {
      const n = nodes.get(id)!;
      box.expandByPoint(new Vector3(...n.transform.position).applyMatrix4(frameWorldMatrix(nodes, n.parentId, poseIndex, time)));
    }
    const at = box.getCenter(new Vector3());
    const move = new Matrix4()
      .makeTranslation(at.x, at.y, at.z)
      .multiply(new Matrix4().makeRotationFromQuaternion(q))
      .multiply(new Matrix4().makeTranslation(-at.x, -at.y, -at.z));
    applyWorldMove(ids, move, ids.length > 1 ? `部品 ${ids.length} 個を回転` : '部品を回転');
  });
}

/** 寸法を変えた量を覚える。繰り返すときは、同じ項目を持つ部品だけを変える。 */
export function rememberResize(node: SceneNode, before: Record<string, number>) {
  const after = node.params as unknown as Record<string, number>;
  const changed = (PARAM_DEFS[node.kind] ?? []).flatMap((d) => (before[d.key] !== undefined && after[d.key] !== before[d.key] ? [{ key: d.key, label: d.label.replace(/（.*）/, ''), by: after[d.key] - before[d.key] }] : []));
  if (!changed.length) return;
  rememberOperation(`サイズ変更（${changed.map((c) => `${c.label} ${amount(c.by)}`).join('・')} mm）`, () => {
    const { doc, apply } = useDocument.getState();
    const { selection } = useUi.getState();
    const defsOf = (n: SceneNode) => (PARAM_DEFS[n.kind] ?? []).filter((d) => d.axis && changed.some((c) => c.key === d.key));
    const ids = doc.nodes.filter((n) => selection.includes(n.id) && !n.locked && isResizable(n) && defsOf(n).length).map((n) => n.id);
    if (!ids.length) {
      notify('warning', '繰り返せませんでした', '選んだ部品には、同じ寸法がないか、ロック中です。');
      return;
    }
    apply(ids.length > 1 ? `部品 ${ids.length} 個のサイズを変更` : 'サイズを変更', (d) => {
      for (const n of d.nodes) {
        if (!ids.includes(n.id)) continue;
        const params = n.params as unknown as Record<string, number>;
        for (const def of defsOf(n)) params[def.key] = Math.min(MAX_PARAM, Math.max(def.min, params[def.key] + changed.find((c) => c.key === def.key)!.by));
      }
    });
  });
}
