// ロボットの手先の位置を、3D シーンの形状から求める（部品をつかむ位置、部品の上に置く位置）。
import { Box3, MathUtils, Matrix4, Vector3 } from 'three';
import { partBoxes } from '../domain/contact';
import { createNode } from '../domain/factory';
import { gripperDims, handPosition, isRobot, mountTransform, vacuumPadLength, type Robot } from '../domain/linkage';
import { frameWorldMatrix, matrixToTransform, ownMotion, transformMatrix } from '../domain/pose';
import { motionToPose, pointPose, poseProblem } from '../domain/robot';
import { childrenOf, nodeMap } from '../domain/tree';
import type { NodeKind, NodeOf, RobotPoint, SceneNode, Transform } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { collect, subtree } from './assembly';

const state = () => useDocument.getState();
const T = (v: Vector3) => new Matrix4().makeTranslation(v);

export const robotOf = (id: string | null | undefined): Robot | undefined => {
  const n = state().doc.nodes.find((x) => x.id === id);
  return n && isRobot(n) ? n : undefined;
};
export const pointsOf = (robotId: string) => state().doc.scenario.points.filter((p) => p.nodeId === robotId);
export const pointProblem = (p: RobotPoint, approach = 0): string | null => {
  const robot = robotOf(p.nodeId);
  return robot ? poseProblem(robot, pointPose(p, approach)) : null;
};

/** ロボットの座標系（土台）の、時刻 t でのワールド行列。 */
export function robotBase(robot: Robot, t: number): Matrix4 {
  const { doc, poseIndex } = state();
  return frameWorldMatrix(nodeMap(doc.nodes), robot.parentId, poseIndex, t).multiply(transformMatrix(robot.transform));
}

/** 時刻 t での手先の姿勢。 */
export const currentPose = (robot: Robot, t: number): Transform => matrixToTransform(motionToPose(robot, ownMotion(robot.id, state().poseIndex, t)));

export type Tool = NodeOf<'gripper'> | NodeOf<'vacuumPad'>;

/** 手先に付いているハンドと、手先から見たハンドの取付位置。 */
export function toolOf(robot: Robot): { node: Tool; mount: Matrix4 } | null {
  const { nodes } = state().doc;
  const queue = childrenOf(nodes, robot.id).map((n) => ({ n, m: transformMatrix(n.transform) }));
  for (let x = queue.shift(); x; x = queue.shift()) {
    const { n, m } = x;
    if (n.kind === 'gripper' || n.kind === 'vacuumPad') return { node: n, mount: T(new Vector3(...handPosition(robot)).negate()).multiply(m) };
    queue.push(...childrenOf(nodes, n.id).map((c) => ({ n: c, m: m.clone().multiply(transformMatrix(c.transform)) })));
  }
  return null;
}

/** 部品（子部品を含む）の、座標系 frame での外形。 */
function boundsIn(id: string, frame: Matrix4, t: number): Box3 {
  const { doc, poseIndex } = state();
  const own = subtree(doc.nodes, id);
  return partBoxes(collect((n) => own.has(n)), nodeMap(doc.nodes), poseIndex, t, frame.clone().invert()).reduce((b, p) => b.union(p.box), new Box3());
}

/** 部品の置かれた向き（水平に置かれていなければワールドの向き）と、その座標系での外形。 */
function layout(id: string, t: number): { frame: Matrix4; box: Box3; yaw: number } | null {
  const { doc, poseIndex } = state();
  const e = frameWorldMatrix(nodeMap(doc.nodes), id, poseIndex, t).elements;
  const yaw = Math.abs(e[10]) > 0.999 ? Math.atan2(e[1], e[0]) : 0;
  const frame = new Matrix4().makeRotationZ(yaw);
  const box = boundsIn(id, frame, t);
  return box.isEmpty() ? null : { frame, box, yaw };
}

/** ハンドで部品を上からつかむ（吸着する）ときの、手先の姿勢。 */
export function graspPose(robot: Robot, workId: string, t: number): Transform | null {
  const w = layout(workId, t);
  if (!w) return null;
  const tool = toolOf(robot);
  const size = w.box.getSize(new Vector3());
  const base = robotBase(robot, t);
  const tip = w.box.getCenter(new Vector3());
  tip.z = w.box.max.z;
  let across = false;
  let length = 0;
  if (tool?.node.kind === 'gripper') {
    // 爪は X 方向に開閉する。狭いほうの幅をつかみ、爪が下の面に当たらない深さまで入れる
    across = size.y < size.x;
    length = gripperDims(tool.node.params).length;
    tip.z -= Math.min(tool.node.params.fingerLength * 0.7, size.z * 0.6);
  } else if (tool) length = vacuumPadLength(tool.node.params);
  // 半周回しても同じようにつかめるため、手先を回す量が少ない向きを選ぶ
  const turn = Math.atan2(base.elements[1], base.elements[0]);
  const yaw = w.yaw + (across ? Math.PI / 2 : 0);
  const near = turn + (MathUtils.euclideanModulo(yaw - turn + Math.PI / 2, Math.PI) - Math.PI / 2);
  const hand = T(tip.applyMatrix4(w.frame)).multiply(new Matrix4().makeRotationZ(near)).multiply(new Matrix4().makeTranslation(0, 0, length));
  if (tool) hand.multiply(tool.mount.clone().invert());
  return matrixToTransform(base.invert().multiply(hand));
}

/** 置く面の高さを寸法から決められず、外形の上面を使う部品。 */
const SHAPE_ONLY: NodeKind[] = ['importRoot', 'importPart', 'group', 'robotArm', 'scaraRobot', 'gripper', 'vacuumPad', 'airCylinder'];

/** 部品の上面の、物を置く位置（ワールド座標）。 */
function supportPoint(target: SceneNode, t: number): Vector3 | null {
  const { doc, poseIndex } = state();
  const mount = SHAPE_ONLY.includes(target.kind) ? null : mountTransform(target, createNode('box'));
  if (mount) return new Vector3(...mount.position).applyMatrix4(frameWorldMatrix(nodeMap(doc.nodes), target.id, poseIndex, t));
  const w = layout(target.id, t);
  if (!w) return null;
  const p = w.box.getCenter(new Vector3());
  p.z = w.box.max.z;
  return p.applyMatrix4(w.frame);
}

/** 姿勢 pick でつかんだ部品 work を、target の上に置くときの手先の姿勢。 */
export function placePose(robot: Robot, workId: string, pick: Transform, targetId: string, t: number): Transform | null {
  const target = state().doc.nodes.find((n) => n.id === targetId);
  const w = layout(workId, t);
  const to = target && supportPoint(target, t);
  if (!w || !to) return null;
  const from = w.box.getCenter(new Vector3());
  from.z = w.box.min.z;
  const base = robotBase(robot, t);
  const move = T(to.sub(from.applyMatrix4(w.frame)));
  return matrixToTransform(base.clone().invert().multiply(move).multiply(base).multiply(transformMatrix(pick)));
}

/** 姿勢 pick でつかんだ部品 work が、姿勢 pose でコンテナの中に入っているとき、縁を越えるのに要る高さ。 */
export function rimHeight(robot: Robot, workId: string, pick: Transform, pose: Transform, t: number): number {
  const { doc, poseIndex } = state();
  const nodes = nodeMap(doc.nodes);
  const w = layout(workId, t);
  if (!w) return 0;
  const base = robotBase(robot, t);
  const bottom = w.box.getCenter(new Vector3());
  bottom.z = w.box.min.z;
  bottom.applyMatrix4(w.frame).applyMatrix4(base.clone().multiply(transformMatrix(pose)).multiply(base.clone().multiply(transformMatrix(pick)).invert()));
  let height = 0;
  for (const n of doc.nodes) {
    if (n.kind !== 'tray' || !n.visible) continue;
    const p = bottom.clone().applyMatrix4(frameWorldMatrix(nodes, n.id, poseIndex, t).invert());
    const { width, depth, height: rim } = n.params;
    if (Math.abs(p.x) < width / 2 && Math.abs(p.y) < depth / 2 && p.z >= -1 && p.z < rim) height = Math.max(height, rim - p.z);
  }
  return height;
}

/** 姿勢 pose で部品をつかむための、開いた状態からの爪の移動量（片側）。つかめなければ、その理由。 */
export function gripTravel(robot: Robot, pose: Transform, workId: string, t: number): { distance: number; problem: string | null } | null {
  const tool = toolOf(robot);
  if (tool?.node.kind !== 'gripper') return null;
  const frame = robotBase(robot, t).multiply(transformMatrix(pose)).multiply(tool.mount);
  const box = boundsIn(workId, frame, t);
  const { open, length } = gripperDims(tool.node.params);
  const half = Math.max(Math.abs(box.min.x), Math.abs(box.max.x));
  if (box.isEmpty() || box.max.z < -length || box.min.x > open || box.max.x < -open) return { distance: 0, problem: '取る位置で、爪がワークに届きません。位置を確認してください' };
  if (half > open + 0.05) return { distance: 0, problem: `爪の開き ${tool.node.params.opening} mm では、つかむ幅 ${Math.round(half * 20) / 10} mm に足りません。チャックの「開き」を大きくするか、位置を直してください` };
  return { distance: Math.round((open - half) * 100) / 100, problem: null };
}
