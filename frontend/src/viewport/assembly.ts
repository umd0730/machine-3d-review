// 3D シーンの形状をもとに、密着の確認・面合わせ・「当たるまで」の距離・運ぶワークの候補を求める。
import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { create } from 'zustand';
import {
  extentAlong,
  shiftToOverlap,
  floorBox,
  sortByDistance,
  FLOOR_ID,
  neighborsOf,
  partBoxes,
  travelToContact,
  type Neighbor,
  type PartBox,
} from '../domain/contact';
import { solidWorldMatrix, type Solid } from '../domain/interference';
import { isCarriable, isRobot } from '../domain/linkage';
import { frameWorldMatrix, matrixToTransform, transformMatrix } from '../domain/pose';
import { descendantIds, nodeMap } from '../domain/tree';
import type { Action, AxisKey, NodeKind, SceneNode, Vec3 } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { shownNodes, solidsOf } from './solids';

export const SIDE_LABEL: Record<AxisKey, string> = { '-z': '下', '+z': '上', '-x': '左', '+x': '右', '-y': '手前', '+y': '奥' };

const state = () => useDocument.getState();
export const subtree = (nodes: SceneNode[], id: string) => new Set([id, ...descendantIds(nodes, id)]);

/** 表示中の部品の形状。only に合う部品だけを集める。 */
export function collect(only: (id: string) => boolean): Solid[] {
  return shownNodes(state().doc.nodes).flatMap((n) => (only(n.id) ? solidsOf(n.id) : []));
}

// ---------------- まわりとの位置 ----------------

interface ContactState {
  nodeId: string | null;
  list: Neighbor[];
}
/** 選択中の部品の、まわりとの位置。表示用に、部品を動かすたびに更新する。 */
export const useContacts = create<ContactState>(() => ({ nodeId: null, list: [] }));

/** 部品（子部品を含む）と、まわりの部品・床の外形。 */
export function surroundings(id: string, t: number): { target: PartBox[]; others: PartBox[] } {
  const { doc, poseIndex } = state();
  const nodes = nodeMap(doc.nodes);
  const own = subtree(doc.nodes, id);
  return {
    target: partBoxes(collect((n) => own.has(n)), nodes, poseIndex, t),
    others: [...partBoxes(collect((n) => !own.has(n)), nodes, poseIndex, t), floorBox()],
  };
}

/** 時刻 t の配置で、対象の部品（または位置）から近い順に並べた、すべての部品。 */
export function nearestParts(targetIds: string[], t: number, point?: Vec3): { node: SceneNode; distance: number | null }[] {
  const { doc, poseIndex } = state();
  const own = new Set(targetIds.flatMap((id) => [...subtree(doc.nodes, id)]));
  const boxes = partBoxes(collect(() => true), nodeMap(doc.nodes), poseIndex, t);
  const from = boxes.filter((b) => own.has(b.nodeId)).map((b) => b.box);
  if (!from.length && point) from.push(new Box3(new Vector3(...point), new Vector3(...point)));
  return sortByDistance(doc.nodes, boxes, from, new Set(targetIds));
}

export function refreshContacts() {
  const { selection, time } = useUi.getState();
  const id = selection.length === 1 ? selection[0] : null;
  if (!id || !state().doc.nodes.some((n) => n.id === id)) {
    if (useContacts.getState().nodeId) useContacts.setState({ nodeId: null, list: [] });
    return;
  }
  const { target, others } = surroundings(id, time);
  useContacts.setState({ nodeId: id, list: neighborsOf(target, others, { verify: true }) });
}

export const nodeName = (id: string) => (id === FLOOR_ID ? '床' : (state().doc.nodes.find((n) => n.id === id)?.name ?? '部品'));

const sideVector = (side: AxisKey) => new Vector3(side[1] === 'x' ? 1 : 0, side[1] === 'y' ? 1 : 0, side[1] === 'z' ? 1 : 0).multiplyScalar(side[0] === '+' ? 1 : -1);

/** ワールド座標での移動・回転を、部品の配置に反映する。ids に、親子の両方を含めない。 */
export function applyWorldMove(ids: string[], move: Matrix4, label: string) {
  const { doc, poseIndex, apply } = state();
  const nodes = nodeMap(doc.nodes);
  const next = new Map(
    ids.flatMap((id) => {
      const node = nodes.get(id);
      if (!node) return [];
      const parent = frameWorldMatrix(nodes, node.parentId, poseIndex, useUi.getState().time);
      return [[id, matrixToTransform(parent.clone().invert().multiply(move).multiply(parent).multiply(transformMatrix(node.transform)))] as const];
    }),
  );
  if (!next.size) return;
  const turns = !new Quaternion().setFromRotationMatrix(move).equals(new Quaternion());
  apply(label, (d) => {
    for (const n of d.nodes) {
      const t = next.get(n.id);
      if (t) n.transform = turns ? t : { position: t.position, rotation: n.transform.rotation };
    }
  });
}

/** すき間・重なりをなくして、面どうしを密着させる。 */
export function closeGap(id: string, n: Neighbor) {
  const d = sideVector(n.side).multiplyScalar(n.gap);
  applyWorldMove([id], new Matrix4().makeTranslation(d), `「${nodeName(n.nodeId)}」に密着`);
}

// ---------------- 面を合わせる ----------------

export interface Face {
  nodeId: string;
  point: Vec3;
  normal: Vec3;
}

/** from の面が to の面に密着するように、部品 id を動かす。横方向は、面どうしが重ならないときだけ相手の端まで寄せる。 */
export function mateFaces(id: string, from: Face, to: Face) {
  const n1 = new Vector3(...from.normal).normalize();
  const n2 = new Vector3(...to.normal).normalize();
  const p1 = new Vector3(...from.point);
  const target = n2.clone().negate();
  const q = new Quaternion();
  if (n1.dot(target) < -0.9999) {
    // 真逆を向いている場合は、上下が入れ替わりにくい軸で半回転する
    const axis = new Vector3(0, 0, 1);
    if (Math.abs(n1.z) > 0.9) axis.set(1, 0, 0);
    q.setFromAxisAngle(axis.addScaledVector(n1, -axis.dot(n1)).normalize(), Math.PI);
  } else if (n1.dot(target) < 0.999999) q.setFromUnitVectors(n1, target);
  const slide = n2.clone().multiplyScalar(new Vector3(...to.point).sub(p1).dot(n2));
  const move = new Matrix4()
    .makeTranslation(slide.add(p1))
    .multiply(new Matrix4().makeRotationFromQuaternion(q))
    .multiply(new Matrix4().makeTranslation(p1.clone().negate()));
  const { doc, poseIndex } = state();
  const nodes = nodeMap(doc.nodes);
  const solids = (nodeId: string, m = new Matrix4()) => solidsOf(nodeId).map((s) => ({ geometry: s.geometry, matrix: solidWorldMatrix(s, nodes, poseIndex, useUi.getState().time).premultiply(m) }));
  const [mine, others] = [solids(from.nodeId, move), solids(to.nodeId)];
  const u = new Vector3(0, 0, 1).cross(n2);
  if (u.length() < 0.01) u.set(1, 0, 0); // 水平な面
  u.normalize();
  for (const axis of [u, n2.clone().cross(u)]) {
    const shift = shiftToOverlap(extentAlong(mine, axis), extentAlong(others, axis));
    if (Number.isFinite(shift) && shift) move.premultiply(new Matrix4().makeTranslation(axis.clone().multiplyScalar(shift)));
  }
  applyWorldMove([id], move, `「${nodeName(to.nodeId)}」に面を合わせる`);
}

// ---------------- 運ぶワークと移動量 ----------------

const CONVEYORS: NodeKind[] = ['conveyor', 'rollerConveyor'];
export const isConveyor = (n: SceneNode | undefined): n is Extract<SceneNode, { kind: 'conveyor' | 'rollerConveyor' }> => !!n && CONVEYORS.includes(n.kind);

/** 工程の計算に使う、開始時刻での動く部品の座標系と、動く形状。 */
function actionContext(a: Action) {
  const { doc, poseIndex, schedule } = state();
  const s = schedule.items.get(a.id);
  const nodes = nodeMap(doc.nodes);
  const node = a.nodeId ? nodes.get(a.nodeId) : undefined;
  if (!node || !s || s.error || a.type === 'wait') return null;
  const own = subtree(doc.nodes, node.id);
  const toFrame = frameWorldMatrix(nodes, node.id, poseIndex, s.start).invert();
  const boxesAt = (solids: Solid[], t: number) => partBoxes(solids, nodes, poseIndex, t, toFrame);
  const mine = collect((id) => own.has(id));
  // コンベアはベルトの動きだけなので、動くのは載せた部品だけになる
  const moving = mine.filter((x) => x.nodeId !== node.id || (!isConveyor(node) && (x.moving || (node.kind === 'gripper' && x.link !== undefined))));
  return { a, s, node, nodes, own, moving, mine, boxesAt };
}

export interface CarryCandidate {
  nodeId: string;
  /** 触れていれば 0。離れていれば、動く向きに当たるまでの距離 */
  gap: number;
}

/** 工程の開始時に、動く部品に触れている・進む先にある部品。 */
export function carryCandidates(a: Action): CarryCandidate[] {
  const c = actionContext(a);
  if (!c) return [];
  const { doc } = state();
  // まとめて動かすグループの一部なら、グループを候補にする
  const whole = (id: string) => {
    let out = id;
    for (let p = c.nodes.get(id)?.parentId ?? null; p; p = c.nodes.get(p)?.parentId ?? null) if (c.nodes.get(p)?.kind === 'group' && !subtree(doc.nodes, p).has(c.node.id)) out = p;
    return out;
  };
  const ancestors = new Set<string>();
  for (let p = c.node.parentId; p; p = c.nodes.get(p)?.parentId ?? null) ancestors.add(p);
  const usable = (id: string) => !c.own.has(id) && !ancestors.has(id) && isCarriable(c.nodes.get(id)!.kind);
  const others = c.boxesAt(collect(usable), c.s.start);
  // 載せて運ぶ設備は上に載った部品、押す設備は進む先の部品を探す
  const carries = isConveyor(c.node) || c.node.kind === 'turntable' || c.node.kind === 'lifter' || c.node.kind === 'linearAxis';
  const base = c.boxesAt(isConveyor(c.node) ? c.mine.filter((x) => x.nodeId === c.node.id) : c.moving, c.s.start);
  const found = new Map<string, number>();
  const offer = (id: string, gap: number) => {
    const w = whole(id);
    if (usable(w)) found.set(w, Math.min(found.get(w) ?? Infinity, gap));
  };
  const byNode = new Map<string, PartBox[]>();
  for (const b of others) byNode.set(b.nodeId, [...(byNode.get(b.nodeId) ?? []), b]);
  for (const [id, boxes] of byNode) {
    const near = neighborsOf(base, boxes, { reach: 2 });
    const touching = near.some((n) => Math.abs(n.gap) <= 1 && (!carries || n.side === '+z' || c.node.kind === 'linearAxis') && (c.node.kind !== 'airCylinder' || n.side === '+x'));
    if (touching) offer(id, 0);
    else if (!carries && a.type === 'linear') {
      const hit = travelToContact(base, boxes, a.axis);
      if (hit && hit.distance < a.distance - 0.5) offer(id, hit.distance);
    }
  }
  return [...found].map(([nodeId, gap]) => ({ nodeId, gap })).sort((p, q) => p.gap - q.gap);
}

/** 動き始めてから「運ぶワーク」に当たるまでの距離。既に触れていれば 0、当たらなければ null。 */
export function approachDistance(a: Action): number | null {
  const c = actionContext(a);
  if (!c || !a.carry.length) return null;
  if (isConveyor(c.node) || c.node.kind === 'turntable' || a.type === 'rotary') return 0;
  const works = new Set(a.carry.flatMap((id) => [...subtree(state().doc.nodes, id)]));
  const target = c.boxesAt(collect((id) => works.has(id)), c.s.start);
  const base = c.boxesAt(c.moving, c.s.start);
  if (neighborsOf(base, target, { reach: 2 }).some((n) => n.gap <= 0.5)) return 0;
  const hit = travelToContact(base, target, a.axis);
  return hit ? Math.round(hit.distance * 100) / 100 : null;
}

export interface TravelLimit {
  distance: number;
  /** 当たる部品。コンベアの端なら null */
  nodeId: string | null;
}

/** 工程の向きに動かしたとき、ほかの部品に当たるまでの移動量。 */
export function travelLimit(a: Action): TravelLimit | null {
  const c = actionContext(a);
  if (!c || a.type !== 'linear') return null;
  const all = state().doc.nodes;
  const works = new Set(a.carry.flatMap((id) => [...subtree(all, id)]));
  const obstacles = collect((id) => !c.own.has(id) && !works.has(id));
  const workBoxes = c.boxesAt(collect((id) => works.has(id)), c.s.start);
  const carrier = c.boxesAt(c.moving, c.s.start);
  let best: TravelLimit | null = null;
  // 同時に動く部品もあるため、開始時と終了時の両方の位置で確かめる
  for (const t of [c.s.start, c.s.end]) {
    const others = c.boxesAt(obstacles, t);
    const direct = travelToContact(carrier, others, a.axis);
    const pushed = travelToContact(workBoxes, others, a.axis);
    for (const [hit, extra] of [[direct, 0], [pushed, a.carryAfter]] as const)
      if (hit && (!best || hit.distance + extra < best.distance)) best = { distance: hit.distance + extra, nodeId: hit.nodeId };
  }
  return best && { ...best, distance: Math.round(best.distance * 100) / 100 };
}

/** コンベアで、ワークの先端が端に着くまでの移動量。 */
export function travelToBeltEnd(a: Action): number | null {
  const c = actionContext(a);
  if (!c || !isConveyor(c.node) || a.type !== 'linear' || a.axis[1] !== 'x') return null;
  const works = new Set([...a.carry.flatMap((id) => [...subtree(state().doc.nodes, id)]), ...[...c.own].filter((id) => id !== c.node.id)]);
  const box = new Box3();
  for (const b of c.boxesAt(collect((id) => works.has(id)), c.s.start)) box.union(b.box);
  if (box.isEmpty()) return null;
  const half = c.node.params.length / 2;
  const d = a.axis[0] === '+' ? half - box.max.x : box.min.x + half;
  return d > 0.5 ? Math.round(d * 100) / 100 : null;
}

/** 工程で動く形状（運ばれるワークを含む）。終点の表示に使う。 */
export function movingSolids(a: Action): Solid[] {
  const c = actionContext(a);
  if (!c) return [];
  const works = new Set(a.carry.flatMap((id) => [...subtree(state().doc.nodes, id)]));
  return [...c.moving, ...collect((id) => works.has(id))];
}

/** 部品（子部品を含む）のうち、動作で動く形状。 */
export function ownMovingSolids(nodeId: string): Solid[] {
  const own = subtree(state().doc.nodes, nodeId);
  return collect((id) => own.has(id)).filter((x) => x.nodeId !== nodeId || x.moving || x.link !== undefined);
}

/** 直前までにチャックを開いていれば、ワークは放している。 */
function hasReleased(robotId: string, start: number): boolean {
  const { doc, schedule } = state();
  const own = subtree(doc.nodes, robotId);
  const last = doc.scenario.actions
    .filter((a) => a.type === 'linear' && a.nodeId && own.has(a.nodeId) && doc.nodes.find((n) => n.id === a.nodeId)?.kind === 'gripper')
    .map((a) => ({ a, end: schedule.items.get(a.id)?.end ?? Infinity }))
    .filter((x) => x.end <= start + 1e-6)
    .sort((x, y) => y.end - x.end)[0];
  return last?.a.axis === '+x';
}

/** 新しい工程に最初から設定する「運ぶワーク」。迷う余地がない場合だけ選ぶ。 */
export function suggestCarry(a: Action): { carry: string[]; carryAfter: number } {
  const none = { carry: [], carryAfter: 0 };
  const c = actionContext(a);
  if (!c || c.node.kind === 'gripper') return none;
  if (isRobot(c.node) && hasReleased(c.node.id, c.s.start)) return none;
  const list = carryCandidates(a);
  const touching = list.filter((x) => x.gap === 0);
  if (isConveyor(c.node) || c.node.kind === 'turntable' || c.node.kind === 'lifter' || c.node.kind === 'linearAxis' || isRobot(c.node)) return { carry: touching.map((x) => x.nodeId), carryAfter: 0 };
  if (c.node.kind !== 'airCylinder' || a.axis !== '+x' || !list.length) return none;
  return { carry: [list[0].nodeId], carryAfter: Math.round(list[0].gap * 100) / 100 };
}

// ---------------- 追加する位置 ----------------

/** 部品のおおよその幅・奥行。 */
function footprint(n: SceneNode): [number, number] {
  const p = n.params as unknown as Record<string, number | undefined>;
  const round = p.radius ? p.radius * 2 : undefined;
  if (n.kind === 'airCylinder') return [p.stroke! * 2 + p.rodLength! + 75, p.padSize!];
  if (n.kind === 'linearAxis') return [p.stroke! + p.width! * 2.4, p.width!];
  if (n.kind === 'robotArm' || n.kind === 'scaraRobot') return [p.reach! * 1.5, p.reach! * 0.4];
  if (n.kind === 'operator' || n.kind === 'operatorPanel') return [500, 400];
  const w = p.length ?? p.width ?? round ?? p.size ?? 100;
  return [w, p.depth ?? (p.length ? p.width : undefined) ?? round ?? p.size ?? 100];
}

/** 部品 node を parent の上に置くとき、既にある部品と重ならない X のずれ。空きが無ければ 0。 */
export function freeOffset(node: SceneNode, parent: SceneNode | undefined): number {
  // 手先や先端に付ける部品は、決まった位置から動かさない
  if (parent && !['frame', 'box', 'conveyor', 'rollerConveyor', 'turntable', 'lifter', 'tray', 'cylinder', 'group', 'importRoot', 'importPart'].includes(parent.kind)) return 0;
  const { doc, poseIndex } = state();
  const nodes = nodeMap(doc.nodes);
  const toFrame = frameWorldMatrix(nodes, parent?.id ?? null, poseIndex, 0).invert();
  const taken = partBoxes(collect((id) => id !== parent?.id), nodes, poseIndex, 0, toFrame);
  const [w, d] = footprint(node);
  const [x, y, z] = node.transform.position;
  // 伸びる向きが +X の部品は、原点が端にある
  const shift = node.kind === 'airCylinder' || node.kind === 'robotArm' || node.kind === 'scaraRobot' ? w / 2 : 0;
  const clear = (dx: number) => {
    const b = new Box3(new Vector3(x + dx + shift - w / 2 + 1, y - d / 2 + 1, z + 1), new Vector3(x + dx + shift + w / 2 - 1, y + d / 2 - 1, z + 60));
    return !taken.some((t) => t.box.intersectsBox(b));
  };
  for (let r = 0; r <= 6000; r += 20) {
    if (clear(r)) return r;
    if (parent && clear(-r)) return -r;
  }
  return 0;
}
