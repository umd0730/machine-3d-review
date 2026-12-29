// ロボットの手先の姿勢と、登録した位置までの動き。
// 姿勢は「手先の取付面の位置と向き」をロボットの座標系で表す。変位（motion）は、最初の姿勢からのずれ。
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { handPosition, linkPose, robotDims, scaraDims, twoLink, type Robot } from './linkage';
import { transformMatrix } from './pose';
import type { PathType, RobotPoint } from './types';

/** 向きだけを変えるときの所要時間を決めるための換算（1°あたりの mm）。 */
const MM_PER_DEGREE = 2;
const SAMPLES = 48;

const move = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z);
const rest = (robot: Robot) => move(...handPosition(robot));

/** 登録位置の姿勢。approach を指定すると、手先の軸に沿って手前に離した姿勢。 */
export const pointPose = (p: Pick<RobotPoint, 'position' | 'rotation'>, approach = 0) => transformMatrix(p).multiply(move(0, 0, approach));
export const poseToMotion = (robot: Robot, pose: Matrix4) => pose.clone().multiply(rest(robot).invert());
export const motionToPose = (robot: Robot, motion: Matrix4) => motion.clone().multiply(rest(robot));

/** 手先をその姿勢にできなければ、その理由。 */
export function poseProblem(robot: Robot, pose: Matrix4): string | null {
  if (robot.kind === 'scaraRobot' && pose.elements[10] < 0.9999) return 'スカラロボットは手先を傾けられません。向きはZまわりだけを変えてください';
  return linkPose(robot, poseToMotion(robot, pose))?.problem ?? null;
}

interface Joints {
  /** 旋回（多関節）または第1アーム（スカラ） */
  turn: number;
  shoulder: number;
  elbow: number;
  /** スカラの手先の高さ */
  z: number;
  /** 手先の向き。多関節では旋回した座標系から見た向き */
  hand: Quaternion;
  reached: boolean;
}

function toJoints(robot: Robot, pose: Matrix4): Joints {
  const hand = new Quaternion().setFromRotationMatrix(pose);
  const p = new Vector3();
  if (robot.kind === 'scaraRobot') {
    const d = scaraDims(robot.params);
    p.setFromMatrixPosition(pose);
    const k = twoLink(p.x, p.y, d.arm1, d.arm2, 1);
    return { turn: k.a1, shoulder: 0, elbow: MathUtils.euclideanModulo(k.a1 - k.a2, Math.PI * 2), z: p.z, hand, reached: k.miss <= 0.5 };
  }
  const d = robotDims(robot.params);
  p.set(0, 0, d.wrist).applyMatrix4(pose);
  const radius = Math.hypot(p.x, p.y);
  const turn = radius < 1e-6 ? 0 : Math.atan2(p.y, p.x);
  const k = twoLink(radius - d.shoulderX, p.z - d.shoulderZ, d.upper, d.fore, 1);
  hand.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -turn));
  return { turn, shoulder: k.a1, elbow: MathUtils.euclideanModulo(k.a1 - k.a2, Math.PI * 2), z: 0, hand, reached: k.miss <= 0.5 };
}

function fromJoints(robot: Robot, j: Joints): Matrix4 {
  const one = new Vector3(1, 1, 1);
  if (robot.kind === 'scaraRobot') {
    const { arm1, arm2 } = scaraDims(robot.params);
    const a2 = j.turn - j.elbow;
    return new Matrix4().compose(new Vector3(arm1 * Math.cos(j.turn) + arm2 * Math.cos(a2), arm1 * Math.sin(j.turn) + arm2 * Math.sin(a2), j.z), j.hand, one);
  }
  const d = robotDims(robot.params);
  const a2 = j.shoulder - j.elbow;
  const wrist = new Vector3(d.shoulderX + d.upper * Math.cos(j.shoulder) + d.fore * Math.cos(a2), 0, d.shoulderZ + d.upper * Math.sin(j.shoulder) + d.fore * Math.sin(a2));
  return new Matrix4().makeRotationZ(j.turn).multiply(new Matrix4().compose(wrist, j.hand, one)).multiply(move(0, 0, -d.wrist));
}

const lerp = MathUtils.lerp;
/** 近い回り方で a から b へ。 */
const lerpAngle = (a: number, b: number, u: number) => a + (MathUtils.euclideanModulo(b - a + Math.PI, Math.PI * 2) - Math.PI) * u;

/** 姿勢 a から b への途中（u は 0〜1）の姿勢を返す関数。 */
function interpolate(robot: Robot, a: Matrix4, b: Matrix4, path: PathType): (u: number) => Matrix4 {
  const [ja, jb] = [toJoints(robot, a), toJoints(robot, b)];
  // 届かない位置では関節の角度が決まらないため、直線で示す
  if (path === 'joint' && ja.reached && jb.reached)
    return (u) =>
      fromJoints(robot, {
        turn: lerpAngle(ja.turn, jb.turn, u),
        shoulder: lerp(ja.shoulder, jb.shoulder, u),
        elbow: lerp(ja.elbow, jb.elbow, u),
        z: lerp(ja.z, jb.z, u),
        hand: ja.hand.clone().slerp(jb.hand, u),
        reached: true,
      });
  const [pa, pb] = [new Vector3().setFromMatrixPosition(a), new Vector3().setFromMatrixPosition(b)];
  const [qa, qb] = [new Quaternion().setFromRotationMatrix(a), new Quaternion().setFromRotationMatrix(b)];
  return (u) => new Matrix4().compose(pa.clone().lerp(pb, u), qa.clone().slerp(qb, u), new Vector3(1, 1, 1));
}

export interface RobotMove {
  /** 手先の道のり（mm） */
  distance: number;
  /** 手先が amount だけ進んだときの、始まる時点からの変位 */
  at: (amount: number) => Matrix4;
}

/** 変位 from の姿勢から、姿勢 to へ動かす。手先の速さが一定になるよう、道のりで進める。 */
export function planMove(robot: Robot, from: Matrix4, to: Matrix4, path: PathType): RobotMove {
  const back = from.clone().invert();
  const start = motionToPose(robot, from);
  const poseAt = interpolate(robot, start, to, path);
  const travelled = [0];
  let [p, q] = [new Vector3().setFromMatrixPosition(start), new Quaternion().setFromRotationMatrix(start)];
  for (let i = 1; i <= SAMPLES; i++) {
    const m = i === SAMPLES ? to : poseAt(i / SAMPLES);
    const [p2, q2] = [new Vector3().setFromMatrixPosition(m), new Quaternion().setFromRotationMatrix(m)];
    travelled.push(travelled[i - 1] + Math.max(p.distanceTo(p2), MathUtils.radToDeg(q.angleTo(q2)) * MM_PER_DEGREE));
    [p, q] = [p2, q2];
  }
  // 丸めの差だけなら、動かないものとして扱う
  const distance = travelled[SAMPLES] < 0.01 ? 0 : travelled[SAMPLES];
  return {
    distance,
    at: (amount) => {
      if (amount <= 0 && distance > 0) return new Matrix4();
      let pose = to;
      if (amount < distance) {
        let i = 1;
        while (travelled[i] < amount) i++;
        pose = poseAt((i - 1 + (amount - travelled[i - 1]) / (travelled[i] - travelled[i - 1])) / SAMPLES);
      }
      return back.clone().multiply(poseToMotion(robot, pose));
    },
  };
}
