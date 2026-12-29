// 部品構成（親子関係）と、それに伴う動作・レビューの整合を保つ操作。
// いずれも immer の draft（または複製した文書）を直接書き換える。

import { Matrix4, Vector3 } from 'three';
import { isCarriable, isRobot } from './linkage';
import { axisVector, frameWorldMatrix, matrixToTransform, nearestAxis, transformMatrix, type PoseIndex } from './pose';
import type { ProjectDoc, SceneNode, Vec3 } from './types';

/**
 * JSON で表せるデータの複製。immer の draft（Proxy）は structuredClone できないため、
 * store の apply 内から呼ばれても動くように JSON 経由で複製する。
 */
function cloneData<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

let counter = 0;
export function newId(prefix: string): string {
  counter = (counter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}

const EMPTY_INDEX: PoseIndex = new Map();

export function nodeMap(nodes: SceneNode[]): Map<string, SceneNode> {
  return new Map(nodes.map((n) => [n.id, n]));
}

export function childrenOf(nodes: SceneNode[], parentId: string | null): SceneNode[] {
  return nodes.filter((n) => n.parentId === parentId);
}

export function descendantIds(nodes: SceneNode[], id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const n of nodes) {
      if (n.parentId === cur && !out.has(n.id)) {
        out.add(n.id);
        stack.push(n.id);
      }
    }
  }
  return out;
}

/** 親から最上位までの部品。 */
export function ancestorIds(nodes: SceneNode[], id: string): string[] {
  const map = nodeMap(nodes);
  const out: string[] = [];
  for (let p = map.get(id)?.parentId; p; p = map.get(p)?.parentId) out.push(p);
  return out;
}

/** 取り込んだCADの最上位から id までの部品。取り込んだ部品でなければ id だけ。 */
function importChain(map: Map<string, SceneNode>, id: string): string[] {
  const chain = [id];
  let n = map.get(id);
  while (n?.kind === 'importPart') {
    const parent: SceneNode | undefined = n.parentId ? map.get(n.parentId) : undefined;
    // 別のファイルや構想の部品に付け替えた部品は、そこを最上位とみなす
    if (!parent || (parent.kind !== 'importPart' && parent.kind !== 'importRoot') || parent.params.assetFile !== n.params.assetFile) break;
    chain.unshift(parent.id);
    n = parent;
  }
  return chain;
}

/**
 * 3D で部品 id をクリックしたときに選ぶ部品。取り込んだCADは、部品単体ではなく組立全体を選ぶ。
 * すでに組立の中を選んでいるときは、その部品と同じ段で選ぶ。
 */
export function pickTarget(nodes: SceneNode[], id: string, selection: string[]): string {
  return pickTargets(nodes, selection)(id);
}

/** 多くの部品をまとめて調べるときの pickTarget。 */
export function pickTargets(nodes: SceneNode[], selection: string[]): (id: string) => string {
  const map = nodeMap(nodes);
  const picked = [...selection].reverse().map((sel) => importChain(map, sel));
  return (id) => {
    const chain = importChain(map, id);
    const from = picked.find((c) => c[0] === chain[0]);
    if (!from) return chain[0];
    // 選択中の部品を含む段のうち、クリックした部品も含むもの
    const scope = from.slice(0, -1).reverse().find((p) => chain.includes(p));
    return scope ? (chain[chain.indexOf(scope) + 1] ?? id) : chain[0];
  };
}

/** 3D で部品 id をダブルクリックしたときに選ぶ部品。いま選んでいる組立の1段内側にする。 */
export function pickInner(nodes: SceneNode[], id: string, selection: string[]): string {
  const chain = importChain(nodeMap(nodes), id);
  let i = Math.min(chain.indexOf(pickTarget(nodes, id, selection)) + 1, chain.length - 1);
  // 中身が1つだけの段は、選んでも見た目が変わらないため飛ばす
  while (i > 0 && i < chain.length - 1 && childrenOf(nodes, chain[i - 1]).length === 1) i++;
  return chain[i];
}

/** ids のうち、他の ids の子孫になっているものを除く（まとめて操作するときの重複防止）。 */
export function topLevelIds(nodes: SceneNode[], ids: string[]): string[] {
  const set = new Set(ids);
  const map = nodeMap(nodes);
  return ids.filter((id) => {
    let p = map.get(id)?.parentId ?? null;
    while (p) {
      if (set.has(p)) return false;
      p = map.get(p)?.parentId ?? null;
    }
    return map.has(id);
  });
}

/**
 * 選択した部品のうち、色を変える対象を返す。
 * 自身に形状がない部品（グループや組立）は、代わりに中の部品を対象にする。ロック中の部品は除く。
 */
export function colorTargetNodes(nodes: SceneNode[], ids: string[], hasShape: (n: SceneNode) => boolean): { targets: SceneNode[]; lockedCount: number } {
  const map = nodeMap(nodes);
  const picked = new Set<string>();
  const locked = new Set<string>();
  for (const id of ids) {
    const n = map.get(id);
    if (!n) continue;
    if (n.locked) locked.add(id);
    else if (hasShape(n)) picked.add(id);
    else descendantIds(nodes, id).forEach((d) => (map.get(d)!.locked ? locked : picked).add(d));
  }
  return { targets: nodes.filter((n) => picked.has(n.id) && hasShape(n)), lockedCount: locked.size };
}

/** ids をまとめて追加できるグループ。自分自身とその中、すでに全部が入っているグループは除く。 */
export function groupCandidates(nodes: SceneNode[], ids: string[]): SceneNode[] {
  const map = nodeMap(nodes);
  const tops = topLevelIds(nodes, ids);
  const excluded = new Set(tops.flatMap((id) => [id, ...descendantIds(nodes, id)]));
  return nodes.filter((n) => n.kind === 'group' && !excluded.has(n.id) && tops.some((id) => map.get(id)!.parentId !== n.id));
}

export function canReparent(nodes: SceneNode[], id: string, newParentId: string | null): boolean {
  if (newParentId === null) return true;
  if (id === newParentId) return false;
  return !descendantIds(nodes, id).has(newParentId);
}

function frameWorld(doc: ProjectDoc, id: string | null): Matrix4 {
  return frameWorldMatrix(nodeMap(doc.nodes), id, EMPTY_INDEX, 0);
}

/**
 * 部品の親を変更する。見た目の位置が変わらないよう、基準姿勢を新しい親の座標系に換算する。
 * beforeId を指定すると、その兄弟の直前に並べる。
 */
export function reparent(doc: ProjectDoc, ids: string[], newParentId: string | null, beforeId?: string | null): string[] {
  const moved: string[] = [];
  for (const id of topLevelIds(doc.nodes, ids)) {
    if (!canReparent(doc.nodes, id, newParentId)) continue;
    const node = doc.nodes.find((n) => n.id === id)!;
    const world = frameWorld(doc, node.parentId).multiply(transformMatrix(node.transform));
    const local = frameWorld(doc, newParentId).invert().multiply(world);
    node.transform = matrixToTransform(local);
    node.parentId = newParentId;
    moved.push(id);
  }
  // 並び順の調整（移動した部品を beforeId の直前、なければ末尾へ）
  const movedNodes = doc.nodes.filter((n) => moved.includes(n.id));
  doc.nodes = doc.nodes.filter((n) => !moved.includes(n.id));
  let at = beforeId ? doc.nodes.findIndex((n) => n.id === beforeId) : -1;
  if (at < 0) at = doc.nodes.length;
  doc.nodes.splice(at, 0, ...movedNodes);
  return moved;
}

/** 部品（子孫を含む）を複製する。複製した最上位部品の id を返す。 */
export function duplicateNodes(doc: ProjectDoc, ids: string[], offset: Vec3 = [50, -50, 0]): string[] {
  const tops = topLevelIds(doc.nodes, ids);
  const created: string[] = [];
  for (const id of tops) {
    const subtree = [id, ...descendantIds(doc.nodes, id)];
    const idMap = new Map(subtree.map((old) => [old, newId('n')]));
    const copies = doc.nodes
      .filter((n) => idMap.has(n.id))
      .map((n) => {
        const c = cloneData(n);
        c.id = idMap.get(n.id)!;
        c.parentId = n.id === id ? n.parentId : idMap.get(n.parentId!)!;
        if (n.id === id) {
          c.name = `${n.name} のコピー`;
          c.transform.position = [
            n.transform.position[0] + offset[0],
            n.transform.position[1] + offset[1],
            n.transform.position[2] + offset[2],
          ];
        }
        return c;
      });
    const lastIndex = Math.max(...subtree.map((sid) => doc.nodes.findIndex((n) => n.id === sid)));
    doc.nodes.splice(lastIndex + 1, 0, ...copies);
    created.push(idMap.get(id)!);
  }
  return created;
}

/** 部品をグループにまとめる。グループの原点は各部品の位置の平均にする。 */
export function groupNodes(doc: ProjectDoc, ids: string[], name = 'グループ'): string | null {
  const tops = topLevelIds(doc.nodes, ids);
  if (tops.length === 0) return null;
  const nodes = tops.map((id) => doc.nodes.find((n) => n.id === id)!);
  const parents = new Set(nodes.map((n) => n.parentId));
  const parentId = parents.size === 1 ? nodes[0].parentId : null;
  const parentFrame = frameWorld(doc, parentId).invert();
  const center = new Vector3();
  for (const n of nodes) {
    const w = frameWorld(doc, n.parentId).multiply(transformMatrix(n.transform));
    center.add(new Vector3().setFromMatrixPosition(parentFrame.clone().multiply(w)));
  }
  center.divideScalar(nodes.length);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const group: SceneNode = {
    id: newId('n'),
    name,
    kind: 'group',
    parentId,
    transform: { position: [r(center.x), r(center.y), r(center.z)], rotation: [0, 0, 0] },
    color: '#9aa3ad',
    visible: true,
    locked: false,
    params: {},
  };
  const firstIndex = Math.min(...tops.map((id) => doc.nodes.findIndex((n) => n.id === id)));
  doc.nodes.splice(firstIndex, 0, group);
  reparent(doc, tops, group.id);
  return group.id;
}

/** グループを解除し、子部品をグループの親へ移す。 */
export function ungroup(doc: ProjectDoc, groupId: string): string[] {
  const group = doc.nodes.find((n) => n.id === groupId);
  if (!group) return [];
  const children = doc.nodes.filter((n) => n.parentId === groupId).map((n) => n.id);
  reparent(doc, children, group.parentId, groupId);
  removeNodes(doc, [groupId]);
  return children;
}

export interface RemovalImpact {
  nodeCount: number;
  actionCount: number;
  /** 工程は残るが、運ぶ部品の指定が外れる工程の数 */
  carryCount: number;
  reviewCount: number;
}

export function removalImpact(doc: ProjectDoc, ids: string[]): RemovalImpact {
  const all = new Set<string>();
  for (const id of ids) {
    all.add(id);
    descendantIds(doc.nodes, id).forEach((d) => all.add(d));
  }
  return {
    nodeCount: all.size,
    actionCount: doc.scenario.actions.filter((a) => a.nodeId && all.has(a.nodeId)).length,
    carryCount: doc.scenario.actions.filter((a) => !(a.nodeId && all.has(a.nodeId)) && a.carry.some((id) => all.has(id))).length,
    reviewCount: doc.reviews.filter((r) => r.anchor.nodeId && all.has(r.anchor.nodeId)).length,
  };
}

/**
 * 部品（子孫を含む）を削除する。
 * - その部品を動かす工程も削除し、削除した工程を基準にしていた工程は、削除した工程の開始条件を引き継ぐ
 * - その部品に付いたレビューは削除せず、現在のワールド位置に固定する
 */
export function removeNodes(doc: ProjectDoc, ids: string[]): void {
  const all = new Set<string>();
  for (const id of ids) {
    all.add(id);
    descendantIds(doc.nodes, id).forEach((d) => all.add(d));
  }
  const map = nodeMap(doc.nodes);
  for (const r of doc.reviews) {
    if (r.anchor.nodeId && all.has(r.anchor.nodeId)) {
      const w = frameWorldMatrix(map, r.anchor.nodeId, EMPTY_INDEX, 0);
      const p = new Vector3(...r.anchor.local).applyMatrix4(w);
      r.anchor = { nodeId: null, local: [p.x, p.y, p.z] };
    }
  }
  const removedActions = doc.scenario.actions.filter((a) => a.nodeId && all.has(a.nodeId)).map((a) => a.id);
  removeActions(doc, removedActions);
  for (const a of doc.scenario.actions) if (a.carry.some((id) => all.has(id))) a.carry = a.carry.filter((id) => !all.has(id));
  doc.scenario.points = doc.scenario.points.filter((p) => !all.has(p.nodeId));
  doc.nodes = doc.nodes.filter((n) => !all.has(n.id));
}

/** 登録位置と、そこへ動かす工程を削除する。 */
export function removePoint(doc: ProjectDoc, id: string): void {
  removeActions(doc, doc.scenario.actions.filter((a) => a.type === 'point' && a.pointId === id).map((a) => a.id));
  doc.scenario.points = doc.scenario.points.filter((p) => p.id !== id);
}

/** 工程を削除し、参照していた工程の開始条件をつなぎ直す。 */
export function removeActions(doc: ProjectDoc, ids: string[]): void {
  for (const id of ids) {
    const removed = doc.scenario.actions.find((a) => a.id === id);
    if (!removed) continue;
    doc.scenario.actions = doc.scenario.actions.filter((a) => a.id !== id);
    for (const a of doc.scenario.actions) {
      if (!a.start.refs.includes(id)) continue;
      const rest = a.start.refs.filter((r) => r !== id);
      if (rest.length > 0) {
        a.start.refs = rest;
      } else {
        a.start = { ...cloneData(removed.start), delay: removed.start.delay + a.start.delay };
        if (a.start.refs.includes(a.id)) a.start = { type: 'cycleStart', refs: [], delay: 0 };
      }
    }
  }
}

/**
 * 構想モデルの部品に設定した動作・レビューを、別の部品（取り込んだ CAD 部品など）へ引き継ぐ。
 * - 運ばれるワークなら、運ぶ工程の対象も付け替える
 * - 動作の方向・回転中心は、見た目の向きが変わらないよう引き継ぎ先の座標系に換算する
 *   （換算した方向が座標軸に揃わない場合は元の値を残し、unaligned に数える）
 * - レビューの指摘位置も見た目の位置が変わらないよう換算する
 * - ロボットの登録位置は、引き継ぎ先もロボットなら一緒に移す。そうでなければ、登録位置へ動かす工程は元のロボットに残す（kept）
 */
export function transferBindings(
  doc: ProjectDoc,
  fromId: string,
  toId: string,
): { actions: number; reviews: number; unaligned: number; kept: number } {
  const map = nodeMap(doc.nodes);
  let actions = 0;
  let reviews = 0;
  let unaligned = 0;
  let kept = 0;
  const fromW = frameWorldMatrix(map, fromId, EMPTY_INDEX, 0);
  const toInv = frameWorldMatrix(map, toId, EMPTY_INDEX, 0).invert();
  const rel = toInv.clone().multiply(fromW); // from 座標系 → to 座標系
  const relRot = new Matrix4().extractRotation(rel);
  const carriable = isCarriable(map.get(toId)!.kind);
  const toRobot = isRobot(map.get(toId)!);
  if (toRobot)
    for (const p of doc.scenario.points)
      if (p.nodeId === fromId) Object.assign(p, { nodeId: toId, ...matrixToTransform(rel.clone().multiply(transformMatrix(p))) });
  for (const a of doc.scenario.actions) {
    if (a.carry.includes(fromId) && a.nodeId === toId) {
      // 移し先が自分で動くため、運ばれる側からは外す
      a.carry = a.carry.filter((id) => id !== fromId);
      actions++;
    } else if (a.carry.includes(fromId) && carriable) {
      a.carry = [...new Set(a.carry.map((id) => (id === fromId ? toId : id)))];
      actions++;
    }
    if (a.nodeId !== fromId) continue;
    if (a.type === 'point' && !toRobot) {
      kept++;
      continue;
    }
    a.nodeId = toId;
    a.carry = a.carry.filter((id) => id !== toId);
    actions++;
    if (a.type === 'wait' || a.type === 'point') continue;
    const v = axisVector(a.axis).applyMatrix4(relRot);
    const key = nearestAxis(v);
    if (key) a.axis = key;
    else unaligned++;
    if (a.type === 'rotary') {
      const p = new Vector3(...a.pivot).applyMatrix4(rel);
      const r = (x: number) => Math.round(x * 1000) / 1000;
      a.pivot = [r(p.x), r(p.y), r(p.z)];
    }
  }
  for (const r of doc.reviews) {
    if (r.anchor.nodeId === fromId) {
      const p = new Vector3(...r.anchor.local).applyMatrix4(rel);
      r.anchor = { nodeId: toId, local: [p.x, p.y, p.z] };
      reviews++;
    }
  }
  return { actions, reviews, unaligned, kept };
}
