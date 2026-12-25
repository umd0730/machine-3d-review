// 時刻 t における各部品の姿勢を計算する。
// 部品は「基準姿勢（transform）」×「動作による変位（motion）」で表し、子部品は変位後の座標系に付く。
// 変位は、部品自身の工程によるものと、ほかの設備に運ばれたことによるもの（carry）を、始まった順に掛け合わせる。
// 時刻から直接求めるため、どの時刻へ飛んでも同じ結果になる。

import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { isCarriable } from './linkage';
import { positionAt, timeAt } from './profile';
import type { Schedule, ScheduledAction } from './schedule';
import type { AxisKey, SceneNode, Transform, Vec3 } from './types';

const AXES: Record<AxisKey, Vec3> = {
  '+x': [1, 0, 0],
  '-x': [-1, 0, 0],
  '+y': [0, 1, 0],
  '-y': [0, -1, 0],
  '+z': [0, 0, 1],
  '-z': [0, 0, -1],
};

export function axisVector(axis: AxisKey): Vector3 {
  return new Vector3(...AXES[axis]);
}

/** v に最も近い座標軸。minDot より傾いていれば null。 */
export function nearestAxis(v: Vector3, minDot = 0.999): AxisKey | null {
  const keys = Object.keys(AXES) as AxisKey[];
  return keys.find((k) => axisVector(k).dot(v) > minDot) ?? null;
}

interface OwnMotion {
  type: 'own';
  start: number;
  s: ScheduledAction;
}
/** ほかの部品 carrierId に、start から end まで運ばれる。 */
interface CarryMotion {
  type: 'carry';
  start: number;
  end: number;
  carrierId: string;
  /** 運び始めたときの、運ぶ側の座標系から見た姿勢 */
  grab: Matrix4;
  /** 運び終わった後の変位（最初に必要になったときに求める） */
  settled?: Matrix4;
}
/** 登録中の位置など、時刻によらない変位。 */
interface FixedMotion {
  type: 'fixed';
  start: number;
  matrix: Matrix4;
}
export type Motion = OwnMotion | CarryMotion | FixedMotion;

/** 部品ごとの変位。始まる順に並ぶ。 */
export type PoseIndex = Map<string, Motion[]>;

const startsAt = (list: Motion[], start: number) => {
  const i = list.findIndex((m) => m.start > start);
  return i < 0 ? list.length : i;
};

/** 部品ごとに、その部品を動かす工程と、運ばれる時間帯を開始時刻順に並べる。 */
export function buildPoseIndex(schedule: Schedule, nodeList: SceneNode[]): PoseIndex {
  const index: PoseIndex = new Map();
  const insert = (id: string, m: Motion) => {
    const list = index.get(id) ?? [];
    list.splice(startsAt(list, m.start), 0, m);
    index.set(id, list);
  };
  for (const s of schedule.timeline) if (s.action.type !== 'wait' && s.action.nodeId) insert(s.action.nodeId, { type: 'own', start: s.start, s });
  addCarries(index, schedule, nodeList);
  return index;
}

/** 部品 id だけを、変位 matrix の姿勢に置き換えた写し。 */
export const withPose = (index: PoseIndex, id: string, matrix: Matrix4): PoseIndex => new Map(index).set(id, [{ type: 'fixed', start: -1, matrix }]);

const isAncestor = (nodes: Map<string, SceneNode>, ancestor: string, id: string) => {
  for (let p = nodes.get(id)?.parentId ?? null; p; p = nodes.get(p)?.parentId ?? null) if (p === ancestor) return true;
  return false;
};

function addCarries(index: PoseIndex, schedule: Schedule, nodeList: SceneNode[]) {
  const requests = new Map<string, { from: number; to: number; carrier: string }[]>();
  const nodes = new Map(nodeList.map((n) => [n.id, n]));
  for (const s of schedule.order) {
    const a = s.action;
    if (s.error || a.type === 'wait' || !a.nodeId || !s.profile || !a.carry?.length) continue;
    const from = s.start + timeAt(s.profile, a.carryAfter || 0);
    if (from >= s.end) continue;
    for (const id of a.carry) {
      const n = nodes.get(id);
      // 自分や子部品はもともと一緒に動く。親は運べない
      if (!n || !isCarriable(n.kind) || id === a.nodeId || isAncestor(nodes, a.nodeId, id) || isAncestor(nodes, id, a.nodeId)) continue;
      requests.set(id, [...(requests.get(id) ?? []), { from, to: s.end, carrier: a.nodeId }]);
    }
  }

  // 同時に複数の設備が運ぶ場合は1つに決める：連結された設備なら先端側、そうでなければ後から動き始めた側
  const segments: { id: string; from: number; to: number; carrier: string }[] = [];
  for (const [id, list] of requests) {
    const times = [...new Set(list.flatMap((r) => [r.from, r.to]))].sort((a, b) => a - b);
    for (let i = 0; i + 1 < times.length; i++) {
      const active = list.filter((r) => r.from <= times[i] && r.to >= times[i + 1]).sort((a, b) => a.from - b.from);
      if (!active.length) continue;
      const pick = active.reduce((best, r) => (isAncestor(nodes, r.carrier, best.carrier) ? best : r));
      const last = segments.at(-1);
      if (last && last.id === id && last.carrier === pick.carrier && last.to === times[i]) last.to = times[i + 1];
      else segments.push({ id, from: times[i], to: times[i + 1], carrier: pick.carrier });
    }
  }
  segments.sort((a, b) => a.from - b.from);

  for (const seg of segments) {
    if (dependsOn(nodes, index, seg.carrier, seg.id, seg.from, seg.to)) continue; // 互いに運び合う指定は無視する
    const grab = frameWorldMatrix(nodes, seg.carrier, index, seg.from).invert().multiply(frameWorldMatrix(nodes, seg.id, index, seg.from));
    const list = index.get(seg.id) ?? [];
    list.splice(startsAt(list, seg.from), 0, { type: 'carry', start: seg.from, end: seg.to, carrierId: seg.carrier, grab });
    index.set(seg.id, list);
  }
}

/** 部品 id の位置が、from〜to の間に部品 target の位置で決まるか。 */
function dependsOn(nodes: Map<string, SceneNode>, index: PoseIndex, id: string, target: string, from: number, to: number): boolean {
  const stack = [id];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === target) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const parent = nodes.get(cur)?.parentId;
    if (parent) stack.push(parent);
    for (const m of index.get(cur) ?? []) if (m.type === 'carry' && m.start < to && m.end > from) stack.push(m.carrierId);
  }
  return false;
}

/** 工程の進み具合（0〜移動量）。 */
export function amountAt(s: ScheduledAction, t: number): number {
  if (!s.profile) return 0;
  return positionAt(s.profile, t - s.start);
}

/** 部品自身の工程1件による、時刻 t での変位。 */
export function ownMatrix(s: ScheduledAction, t: number): Matrix4 {
  const amount = amountAt(s, t);
  if (s.move) return s.move.at(amount);
  const a = s.action;
  const v = axisVector(a.axis);
  if (a.type === 'linear') return new Matrix4().makeTranslation(v.multiplyScalar(amount));
  const [x, y, z] = a.pivot;
  return new Matrix4()
    .makeTranslation(x, y, z)
    .multiply(new Matrix4().makeRotationAxis(v, MathUtils.degToRad(amount)))
    .multiply(new Matrix4().makeTranslation(-x, -y, -z));
}

/** 部品自身の工程だけによる変位（チャックの爪やロボットのアームの計算に使う）。 */
export function ownMotion(id: string, index: PoseIndex, t: number): Matrix4 {
  const out = new Matrix4();
  for (const m of index.get(id) ?? []) {
    if (m.type === 'own' && t > m.start) out.multiply(ownMatrix(m.s, t));
    else if (m.type === 'fixed') out.multiply(m.matrix);
  }
  return out;
}

/** 時刻 t での、部品の「子が付く座標系」の変位（部品の座標系）。 */
export function motionMatrix(nodes: Map<string, SceneNode>, id: string, index: PoseIndex, t: number, out = new Matrix4()): Matrix4 {
  out.identity();
  const list = index.get(id);
  // チャックは爪だけが動き、本体と子部品は動かない
  if (!list || nodes.get(id)?.kind === 'gripper') return out;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (t <= m.start) break;
    if (m.type === 'own') out.multiply(ownMatrix(m.s, t));
    else if (m.type === 'fixed') out.multiply(m.matrix);
    else if (t < m.end) out.multiply(carryMatrix(nodes, id, index, i, t));
    else out.multiply((m.settled ??= carryMatrix(nodes, id, index, i, m.end)));
  }
  return out;
}

/** i 番目の運搬による変位。そのときの親の動きと、それまでの変位を打ち消して、運ぶ側に付いていく。 */
function carryMatrix(nodes: Map<string, SceneNode>, id: string, index: PoseIndex, i: number, t: number): Matrix4 {
  const list = index.get(id)!;
  const m = list[i] as CarryMotion;
  const node = nodes.get(id)!;
  const before = frameWorldMatrix(nodes, node.parentId, index, t).multiply(transformMatrix(node.transform));
  for (let k = 0; k < i; k++) {
    const p = list[k];
    if (p.type === 'own') before.multiply(ownMatrix(p.s, t));
    else if (p.type === 'fixed') before.multiply(p.matrix);
    else before.multiply((p.settled ??= carryMatrix(nodes, id, index, k, p.end)));
  }
  return before.invert().multiply(frameWorldMatrix(nodes, m.carrierId, index, t)).multiply(m.grab);
}

export function transformMatrix(t: Transform, out = new Matrix4()): Matrix4 {
  const e = new Euler(
    MathUtils.degToRad(t.rotation[0]),
    MathUtils.degToRad(t.rotation[1]),
    MathUtils.degToRad(t.rotation[2]),
    'XYZ',
  );
  return out.compose(new Vector3(...t.position), new Quaternion().setFromEuler(e), new Vector3(1, 1, 1));
}

const round3 = (v: number) => Math.round(v * 1000) / 1000 + 0; // −0 を 0 にする

export function matrixToTransform(m: Matrix4): Transform {
  const p = new Vector3();
  const q = new Quaternion();
  const s = new Vector3();
  m.decompose(p, q, s);
  const e = new Euler().setFromQuaternion(q, 'XYZ');
  return {
    position: [round3(p.x), round3(p.y), round3(p.z)],
    rotation: [round3(MathUtils.radToDeg(e.x)), round3(MathUtils.radToDeg(e.y)), round3(MathUtils.radToDeg(e.z))],
  };
}

/**
 * 部品の「子が付く座標系」のワールド行列（基準姿勢×動作変位）を求める。
 * レビューの指摘位置の変換や、部品の付け替えで使う。
 */
export function frameWorldMatrix(nodes: Map<string, SceneNode>, nodeId: string | null, index: PoseIndex, t: number): Matrix4 {
  const chain: SceneNode[] = [];
  let cur = nodeId ? nodes.get(nodeId) : undefined;
  while (cur) {
    chain.unshift(cur);
    cur = cur.parentId ? nodes.get(cur.parentId) : undefined;
  }
  const out = new Matrix4();
  for (const n of chain) {
    out.multiply(transformMatrix(n.transform));
    if (index.has(n.id)) out.multiply(motionMatrix(nodes, n.id, index, t));
  }
  return out;
}
