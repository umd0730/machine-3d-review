// 部品の中で、動作に合わせて動く部分（ロボットのアーム、チャックの爪、ベルトの目印など）の寸法と姿勢。
// 表示・干渉確認・部品の取り付け位置が同じ値を使うよう、ここにまとめる。
import { Matrix4, Vector3 } from 'three';
import type { NodeKind, NodeOf, SceneNode, Transform, Vec3 } from './types';

// ---------------- 寸法 ----------------

/** 寸法に合わせて増やす形（目印・ローラ・リンクなど）の数の上限。極端な寸法でも画面が固まらないようにする。 */
export const MAX_REPEAT = 400;

export function airCylinderDims(p: NodeOf<'airCylinder'>['params']) {
  return { bodyLen: p.stroke + 60, r: p.bore / 2 + 6, rodR: Math.max(4, p.bore * 0.3), padT: 15 };
}

export function robotDims({ reach: R }: NodeOf<'robotArm'>['params']) {
  return {
    shoulderZ: 0.4 * R,
    shoulderX: 0.08 * R,
    upper: 0.46 * R,
    fore: 0.46 * R,
    /** 手首の中心から手先の面まで */
    wrist: 0.1 * R,
    hand: [0.6 * R, 0, 0.5 * R] as Vec3,
  };
}

export function scaraDims({ reach: R, height: H }: NodeOf<'scaraRobot'>['params']) {
  return { arm1: 0.55 * R, arm2: 0.45 * R, thick: 0.12 * R, hand: [0.75 * R, 0, H - 0.12 * R - 20] as Vec3 };
}

export function gripperDims({ size, opening, fingerLength }: NodeOf<'gripper'>['params']) {
  return { bodyH: size * 1.1, length: size * 1.1 + fingerLength, open: opening / 2 };
}

export const linearAxisLength = (p: NodeOf<'linearAxis'>['params']) => p.stroke + p.width * 2.4;
export const vacuumPadLength = (p: NodeOf<'vacuumPad'>['params']) => p.cup + 46;

/** ベルトの動きが見えるように付ける目印。両端の丸みにはかからない範囲を回す。 */
export function beltMarks(length: number) {
  const span = Math.max(length - 60, length / 2);
  const count = Math.min(MAX_REPEAT, Math.max(2, Math.round(span / 250)));
  return { span, count, pitch: span / count };
}

/** リフタのパンタグラフ。背が低くストロークが長いときは段を増やす。 */
export function lifterDims({ width, height, stroke }: NodeOf<'lifter'>['params']) {
  const base = height * 0.24;
  const table = height * 0.16;
  const closed = height - base - table;
  const arm = width * 0.84;
  return { base, table, closed, arm, stages: Math.min(MAX_REPEAT, Math.max(1, Math.ceil((closed + stroke) / (arm * 0.95)))) };
}

// ---------------- 取り付け ----------------

/** 本体と動く部分に分かれている設備。全体が動くわけではないため、「運ぶワーク」にはできない。 */
const SPLIT_KINDS: NodeKind[] = ['airCylinder', 'conveyor', 'rollerConveyor', 'turntable', 'linearAxis', 'lifter', 'robotArm', 'scaraRobot', 'gripper'];
export const isCarriable = (kind: NodeKind) => !SPLIT_KINDS.includes(kind);

/** 手先を持つロボット。 */
export type Robot = NodeOf<'robotArm'> | NodeOf<'scaraRobot'>;
export const isRobot = (n: SceneNode): n is Robot => n.kind === 'robotArm' || n.kind === 'scaraRobot';

/** ロボットの手先の位置（動かす前、部品の座標系）。 */
export function handPosition(n: Robot): Vec3 {
  return n.kind === 'robotArm' ? robotDims(n.params).hand : scaraDims(n.params).hand;
}

/** 上の取付面を原点に、下へ伸びる部品の長さ。上に伸びる部品は null。 */
export function hangLength(n: SceneNode): number | null {
  if (n.kind === 'gripper') return gripperDims(n.params).length;
  if (n.kind === 'vacuumPad') return vacuumPadLength(n.params);
  if (n.kind === 'visionCamera') return n.params.size * 2.3;
  return null;
}

function heightOf(n: SceneNode): number {
  switch (n.kind) {
    case 'sensor':
      return n.params.size * 1.6;
    case 'conveyor':
    case 'rollerConveyor':
      return n.params.beltHeight + 10;
    case 'frame':
      return n.params.height + 15;
    default:
      return 'height' in n.params ? (n.params.height as number) : 0;
  }
}

/** 部品 child を host に載せる・取り付けるときの、host の座標系での位置と向き。取り付け先にならない部品は null。 */
export function mountTransform(host: SceneNode, child: SceneNode): Transform | null {
  const hang = hangLength(child);
  const up = (x: number, z: number): Transform => ({ position: [x, 0, z + (hang ?? 0)], rotation: [0, 0, 0] });
  switch (host.kind) {
    case 'robotArm':
    case 'scaraRobot': {
      const [x, y, z] = handPosition(host);
      return { position: [x, y, hang === null ? z - heightOf(child) : z], rotation: [0, 0, 0] };
    }
    case 'gripper':
      return { position: [0, 0, -gripperDims(host.params).length - (hang === null ? heightOf(child) / 2 : 0)], rotation: [0, 0, 0] };
    case 'vacuumPad':
      return { position: [0, 0, -vacuumPadLength(host.params) - (hang === null ? heightOf(child) : 0)], rotation: [0, 0, 0] };
    case 'airCylinder': {
      const { bodyLen, padT } = airCylinderDims(host.params);
      const x = bodyLen + host.params.rodLength + padT;
      // 下へ伸びるハンドは、ロッドの先へ向ける
      return hang === null ? { position: [x, 0, 0], rotation: [0, 90, 0] } : { position: [x, 0, 0], rotation: [0, -90, 0] };
    }
    case 'linearAxis':
      return up(-host.params.stroke / 2, host.params.height);
    case 'tray':
      return up(0, 4);
    case 'group':
    case 'importRoot':
    case 'importPart':
      return up(0, 0);
    case 'box':
    case 'cylinder':
    case 'conveyor':
    case 'rollerConveyor':
    case 'turntable':
    case 'lifter':
    case 'frame':
    case 'controlPanel':
      return up(0, heightOf(host));
    default:
      return null;
  }
}

// ---------------- 姿勢 ----------------

const _p = new Vector3();
const rotZ = (a: number) => new Matrix4().makeRotationZ(a);
const move = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 2本のリンクで、根元から (r, s) へ届かせる角度。届かなければ、その方向へ伸ばしきる。 */
export function twoLink(r: number, s: number, l1: number, l2: number, sign: 1 | -1) {
  const dist = Math.hypot(r, s);
  const d = clamp(dist, Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-6);
  const base = Math.atan2(s, r);
  const a1 = base + sign * Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  const [ex, ey] = [l1 * Math.cos(a1), l1 * Math.sin(a1)];
  const a2 = Math.atan2(d * Math.sin(base) - ey, d * Math.cos(base) - ex);
  return { a1, a2, ex, ey, miss: Math.abs(dist - d) };
}

export interface LinkPose {
  /** 動く部分ごとの姿勢（部品の座標系） */
  links: Matrix4[];
  /** 手先が届かない・ストロークを超えるなど、実際には取れない姿勢なら、その説明 */
  problem: string | null;
}

/** ロボットの手先・チャックの爪・ベルトなど、動作 motion に合わせて動く部分の姿勢。無い部品は null。 */
export function linkPose(node: SceneNode, motion: Matrix4): LinkPose | null {
  switch (node.kind) {
    case 'robotArm': {
      const d = robotDims(node.params);
      const hand = motion.clone().multiply(move(...d.hand));
      _p.set(0, 0, d.wrist).applyMatrix4(hand); // 手首の中心
      const radius = Math.hypot(_p.x, _p.y);
      const q1 = radius < 1e-6 ? 0 : Math.atan2(_p.y, _p.x);
      const k = twoLink(radius - d.shoulderX, _p.z - d.shoulderZ, d.upper, d.fore, 1);
      const turret = rotZ(q1);
      const arm = (x: number, z: number, a: number) => turret.clone().multiply(move(x, 0, z)).multiply(new Matrix4().makeRotationY(-a));
      return {
        links: [turret, arm(d.shoulderX, d.shoulderZ, k.a1), arm(d.shoulderX + k.ex, d.shoulderZ + k.ey, k.a2)],
        problem:
          k.miss > 0.5 ? '手先が届きません。ロボットを近づけるか、リーチを大きくしてください'
          : radius < 0.12 * node.params.reach && _p.z < d.shoulderZ + 0.1 * node.params.reach ? '手先がロボットの土台に近すぎます。離れた位置にするか、動き方を「関節」にしてください'
          : null,
      };
    }
    case 'scaraRobot': {
      const d = scaraDims(node.params);
      const hand = new Vector3(...d.hand).applyMatrix4(motion);
      const k = twoLink(hand.x, hand.y, d.arm1, d.arm2, 1);
      const drop = d.hand[2] - hand.z;
      return {
        links: [rotZ(k.a1), move(k.ex, k.ey, 0).multiply(rotZ(k.a2))],
        problem:
          k.miss > 0.5 ? '手先が届きません。ロボットを近づけるか、リーチを大きくしてください'
          : drop < -0.5 || drop > node.params.stroke + 0.5 ? '上下のストロークを超えています'
          : null,
      };
    }
    case 'gripper': {
      const { open } = gripperDims(node.params);
      const x = motion.elements[12];
      return { links: [move(Math.max(x, -open), 0, 0), move(-Math.max(x, -open), 0, 0)], problem: x < -open - 0.5 ? '爪の開きより大きく閉じています' : null };
    }
    case 'conveyor': {
      const { span, count, pitch } = beltMarks(node.params.length);
      const travel = motion.elements[12];
      return {
        links: Array.from({ length: count }, (_, i) => move(((((i + 0.5) * pitch + travel) % span) + span) % span - span / 2, 0, 0)),
        problem: null,
      };
    }
    case 'lifter': {
      const d = lifterDims(node.params);
      const lift = motion.elements[14];
      const h = Math.max(1, d.closed + lift) / d.stages;
      const angle = Math.asin(clamp(h / d.arm, 0, 1));
      return {
        links: Array.from({ length: d.stages * 2 }, (_, i) =>
          move(0, 0, d.base + h * (Math.floor(i / 2) + 0.5)).multiply(new Matrix4().makeRotationY(i % 2 ? angle : -angle)),
        ),
        problem: lift > node.params.stroke + 0.5 || lift < -0.5 ? '昇降ストロークを超えています' : null,
      };
    }
    case 'airCylinder':
    case 'linearAxis': {
      const x = motion.elements[12];
      return { links: [], problem: x > node.params.stroke + 0.5 || x < -0.5 ? 'ストロークを超えています' : null };
    }
    default:
      return null;
  }
}
