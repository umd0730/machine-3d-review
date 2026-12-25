// 部品・工程の既定値と、種類ごとの表示名。
import { newId } from './tree';
import type { Action, ActionType, AxisKey, NodeKind, NodeParamsMap, SceneNode, Transform } from './types';

export interface KindInfo {
  label: string;
  /** 部品追加の一覧で使う短い名前。省くと label */
  short?: string;
  /** 動作を設定したとき、何が動くか（利用者向け説明） */
  motionNote: string;
  /** 動作の既定方向と移動量 */
  defaultMotion: { type: Exclude<ActionType, 'wait' | 'point'>; axis: AxisKey; distance: number; speed: number };
  /** 動く向きが決まっている設備の、向きの選択肢。無い部品は6方向から選ぶ */
  directions?: { axis: AxisKey; label: string }[];
  addable: boolean;
  /** 寸法の意味と原点（AI への説明） */
  shape?: string;
}

const linear = (axis: AxisKey, distance: number, speed: number) => ({ type: 'linear' as const, axis, distance, speed });
const both = (plus: string, minus: string, axis: 'x' | 'z'): { axis: AxisKey; label: string }[] => [
  { axis: `+${axis}`, label: plus },
  { axis: `-${axis}`, label: minus },
];
const WHOLE = '部品全体（子部品を含む）が動きます';
const whole = (label: string, shape: string, short?: string): KindInfo => ({ label, short, motionNote: WHOLE, defaultMotion: linear('+x', 100, 200), addable: true, shape });

export const KIND_INFO: Record<NodeKind, KindInfo> = {
  group: { label: 'グループ', motionNote: 'グループ内の部品がまとめて動きます', defaultMotion: linear('+x', 100, 200), addable: true },
  box: whole('直方体', 'width=X方向、depth=Y方向、height=Z方向。原点は底面の中心'),
  cylinder: { ...whole('円柱', 'radius=半径、height=Z方向。原点は底面の中心'), defaultMotion: linear('+z', 100, 200) },
  bracket: whole('Lブラケット', 'width=X方向、depth=底板のY方向、height=立板のZ方向、thickness=板厚。立板は奥（+Y）側。原点は底面の中心', 'Lブラケット'),
  airCylinder: {
    label: 'エアシリンダ',
    short: 'シリンダ',
    motionNote: 'ロッドと先端に付けた子部品が動き、本体は動きません',
    defaultMotion: linear('+x', 100, 300),
    directions: both('前進（出す）', '後退（戻す）', 'x'),
    addable: true,
    shape: 'bore=内径、stroke=ストローク、rodLength=縮んだときのロッド突出量、padSize=先端の角の寸法。原点は本体後端の中心で、+X方向へロッドが伸びる。本体の長さは stroke+60、先端の面は stroke+rodLength+75',
  },
  conveyor: {
    label: 'ベルトコンベア',
    short: 'ベルト',
    motionNote: '「運ぶワーク」と、ベルト上に置いた子部品が搬送され、コンベア本体は動きません',
    defaultMotion: linear('+x', 500, 400),
    directions: both('送り（+X）', '逆送り（−X）', 'x'),
    addable: true,
    shape: 'length=X方向、width=ベルト幅（Y方向）、beltHeight=ベルト高さ。原点は底面の中心、ベルト上面は beltHeight+10',
  },
  rollerConveyor: {
    label: 'ローラコンベア',
    short: 'ローラ',
    motionNote: '「運ぶワーク」と、ローラ上に置いた子部品が搬送され、コンベア本体は動きません',
    defaultMotion: linear('+x', 500, 300),
    directions: both('送り（+X）', '逆送り（−X）', 'x'),
    addable: true,
    shape: 'length=X方向、width=ローラ幅（Y方向）、beltHeight=ローラ高さ。原点は底面の中心、ローラ上面は beltHeight+10',
  },
  turntable: {
    label: '回転テーブル',
    short: '回転台',
    motionNote: 'テーブル面と上に置いた子部品、「運ぶワーク」が回転し、台座は動きません',
    defaultMotion: { type: 'rotary', axis: '+z', distance: 90, speed: 180 },
    directions: both('左回り', '右回り', 'z'),
    addable: true,
    shape: 'radius=半径、height=高さ。原点は底面の中心、回転軸はZ',
  },
  linearAxis: {
    label: '単軸アクチュエータ',
    short: '単軸',
    motionNote: 'スライダと、上に付けた子部品・「運ぶワーク」が動き、レールは動きません',
    defaultMotion: linear('+x', 200, 500),
    directions: both('前進（+X）', '後退（−X）', 'x'),
    addable: true,
    shape: 'stroke=ストローク（X方向）、width=Y方向、height=スライダ上面の高さ。全長は stroke+width×2.4。原点は底面の中心、スライダは最初 −X 側の端（中心から −stroke/2）にある',
  },
  lifter: {
    label: '昇降リフタ',
    short: 'リフタ',
    motionNote: 'テーブルと、上に置いた子部品・「運ぶワーク」が上下し、土台は動きません',
    defaultMotion: linear('+z', 200, 150),
    directions: both('上昇', '下降', 'z'),
    addable: true,
    shape: 'width=X方向、depth=Y方向、height=下降端での上面の高さ、stroke=昇降量。原点は底面の中心、+Z へ上がる',
  },
  robotArm: {
    label: '垂直多関節ロボット',
    short: '多関節',
    motionNote: '手先と、手先に付けた子部品・「運ぶワーク」が動きます。アームの関節は手先に合わせて自動で曲がります。「登録位置」を選ぶと、登録した位置へ動かせます',
    defaultMotion: linear('-z', 100, 500),
    addable: true,
    shape: 'reach=最大リーチ。原点は土台の底面の中心。手先は最初 [reach×0.6, 0, reach×0.5] で真下を向く。linear は手先の移動、rotary の +z（pivot は原点）は旋回。旋回した後の方向は、旋回後の向きになる',
  },
  scaraRobot: {
    label: 'スカラロボット',
    short: 'スカラ',
    motionNote: '手先と、手先に付けた子部品・「運ぶワーク」が動きます。アームは手先に合わせて自動で曲がります。「登録位置」を選ぶと、登録した位置へ動かせます',
    defaultMotion: linear('-z', 100, 400),
    addable: true,
    shape: 'reach=最大リーチ、height=アームの高さ、stroke=上下のストローク。原点は土台の底面の中心。手先は最初 [reach×0.75, 0, height−reach×0.12−20] で真下を向く。linear は手先の移動、rotary の +z（pivot は原点）は旋回。旋回した後の方向は、旋回後の向きになる',
  },
  gripper: {
    label: '平行チャック',
    short: 'チャック',
    motionNote: '2本の爪が開閉します（移動量は片側）。つかんだワークを運ぶには、ロボットなど動かす側の工程で「運ぶワーク」に指定します',
    defaultMotion: linear('-x', 15, 100),
    directions: [
      { axis: '-x', label: '閉じる' },
      { axis: '+x', label: '開く' },
    ],
    addable: true,
    shape: 'size=本体の幅、opening=開いたときの爪の内側の間隔（X方向）、fingerLength=爪の長さ。原点は上の取付面の中心で、−Z 方向へ伸びる。爪の先までの長さは size×1.1+fingerLength',
  },
  vacuumPad: { ...whole('吸着ハンド', 'width=X方向、depth=Y方向、cup=吸着パッドの直径。原点は上の取付面の中心で、−Z 方向へ伸びる。吸着面までの長さは cup+46', '吸着'), defaultMotion: linear('-z', 50, 200) },
  sensor: { ...whole('光電センサ', 'size=大きさ。原点は底面の中心、検出面は手前（−Y）', 'センサ'), motionNote: 'センサ全体が動きます', defaultMotion: linear('+x', 50, 100) },
  visionCamera: whole('検査カメラ', 'size=本体の幅。原点は上の取付面の中心で、レンズは −Z（下）を向く。先端までの長さは size×2.3', 'カメラ'),
  motor: whole('サーボモータ', 'size=取付フランジの角、length=本体の長さ。原点は取付面の中心で、軸は +X へ出て、本体は −X 側', 'モータ'),
  tray: whole('コンテナ', 'width=X方向、depth=Y方向、height=Z方向。上が開いた箱。原点は底面の中心'),
  frame: { ...whole('架台', 'width=X方向、depth=Y方向、height=脚の高さ、pipe=柱の太さ。原点は底面の中心、天板上面は height+15'), motionNote: '架台全体（子部品を含む）が動きます' },
  safetyFence: whole('安全柵', 'width=X方向の長さ、height=高さ。厚さは40。原点は底面の中心', '安全柵'),
  controlPanel: whole('制御盤', 'width=X方向、depth=Y方向、height=Z方向。扉は手前（−Y）。原点は底面の中心'),
  operatorPanel: whole('操作盤', 'height=画面上端の高さ。画面は手前（−Y）を向く。原点は底面の中心'),
  signalTower: whole('積層信号灯', 'height=全体の高さ。原点は底面の中心', '信号灯'),
  operator: whole('作業者', 'height=身長。手前（−Y）を向いて立つ。原点は足元の中心'),
  importRoot: { label: '取込モデル', motionNote: '取り込んだモデル全体が動きます', defaultMotion: linear('+x', 100, 200), addable: false },
  importPart: { label: 'CAD部品', motionNote: WHOLE, defaultMotion: linear('+x', 100, 200), addable: false },
};

/** 部品追加の一覧の区分。 */
export const ADD_GROUPS: { title: string; kinds: NodeKind[] }[] = [
  { title: '基本形状', kinds: ['box', 'cylinder', 'bracket'] },
  { title: '搬送・駆動', kinds: ['conveyor', 'rollerConveyor', 'turntable', 'airCylinder', 'linearAxis', 'lifter', 'motor', 'tray'] },
  { title: 'ロボット・検出', kinds: ['robotArm', 'scaraRobot', 'gripper', 'vacuumPad', 'sensor', 'visionCamera'] },
  { title: '架台・設備まわり', kinds: ['frame', 'safetyFence', 'controlPanel', 'operatorPanel', 'signalTower', 'operator'] },
];
export const shortLabel = (k: NodeKind) => KIND_INFO[k].short ?? KIND_INFO[k].label;

export const DEFAULT_PARAMS: { [K in NodeKind]: NodeParamsMap[K] } = {
  group: {},
  box: { width: 200, height: 100, depth: 200 },
  cylinder: { radius: 50, height: 200 },
  bracket: { width: 80, depth: 80, height: 100, thickness: 8 },
  airCylinder: { bore: 32, stroke: 100, rodLength: 60, padSize: 60 },
  conveyor: { length: 1000, width: 200, beltHeight: 90 },
  rollerConveyor: { length: 1000, width: 300, beltHeight: 90 },
  turntable: { radius: 200, height: 80 },
  linearAxis: { stroke: 400, width: 80, height: 70 },
  lifter: { width: 400, depth: 300, height: 180, stroke: 200 },
  robotArm: { reach: 900 },
  scaraRobot: { reach: 500, height: 420, stroke: 150 },
  gripper: { size: 60, opening: 60, fingerLength: 40 },
  vacuumPad: { width: 100, depth: 100, cup: 30 },
  sensor: { size: 30 },
  visionCamera: { size: 50 },
  motor: { size: 60, length: 110 },
  tray: { width: 400, depth: 300, height: 150 },
  frame: { width: 1200, depth: 600, height: 700, pipe: 40 },
  safetyFence: { width: 1000, height: 1800 },
  controlPanel: { width: 600, depth: 350, height: 1600 },
  operatorPanel: { height: 1250 },
  signalTower: { height: 400 },
  operator: { height: 1700 },
  importRoot: { assetFile: '', sourcePath: '' },
  importPart: { assetFile: '', sourcePath: '' },
};

const SHELL = '#e9edf1';
const ALU = '#c9d0d8';
const DEFAULT_COLOR: Record<NodeKind, string> = {
  group: '#9aa3ad',
  box: '#c3c8cf',
  cylinder: '#a7b0bb',
  bracket: ALU,
  airCylinder: '#d6dbe1',
  conveyor: ALU,
  rollerConveyor: ALU,
  turntable: SHELL,
  linearAxis: ALU,
  lifter: SHELL,
  robotArm: '#f1f3f5',
  scaraRobot: '#f1f3f5',
  gripper: ALU,
  vacuumPad: ALU,
  sensor: '#2e7d5b',
  visionCamera: '#3a424d',
  motor: '#3a424d',
  tray: '#4d7fb3',
  frame: ALU,
  safetyFence: '#e8b83a',
  controlPanel: SHELL,
  operatorPanel: SHELL,
  signalTower: ALU,
  operator: '#5a7fa8',
  importRoot: '#b8c0ca',
  importPart: '#b8c0ca',
};

export function createNode<K extends NodeKind>(
  kind: K,
  opts: { name?: string; parentId?: string | null; transform?: Partial<Transform>; params?: Partial<NodeParamsMap[K]>; color?: string; id?: string } = {},
): SceneNode {
  return {
    id: opts.id ?? newId('n'),
    name: opts.name ?? KIND_INFO[kind].label,
    kind,
    parentId: opts.parentId ?? null,
    transform: {
      position: opts.transform?.position ?? [0, 0, 0],
      rotation: opts.transform?.rotation ?? [0, 0, 0],
    },
    color: opts.color ?? DEFAULT_COLOR[kind],
    visible: true,
    locked: false,
    params: { ...DEFAULT_PARAMS[kind], ...(opts.params ?? {}) },
  } as SceneNode;
}

export function createAction(node: SceneNode | null, opts: Partial<Action> = {}): Action {
  const base = node ? KIND_INFO[node.kind].defaultMotion : null;
  const type: ActionType = opts.type ?? (node ? base!.type : 'wait');
  const axis = opts.axis ?? base?.axis ?? '+x';
  const way = node && type === base!.type ? KIND_INFO[node.kind].directions?.find((d) => d.axis === axis)?.label.replace(/（.*/, '') : undefined;
  return {
    id: opts.id ?? newId('a'),
    name: opts.name ?? (type === 'wait' ? '待機' : `${node?.name ?? ''} ${way ?? (type === 'rotary' ? '回転' : '移動')}`),
    type,
    nodeId: node?.id ?? null,
    axis,
    distance: opts.distance ?? base?.distance ?? 100,
    speed: opts.speed ?? base?.speed ?? 200,
    accelTime: opts.accelTime ?? 0.1,
    pivot: opts.pivot ?? [0, 0, 0],
    pointId: opts.pointId ?? null,
    path: opts.path ?? 'joint',
    approach: opts.approach ?? 0,
    waitTime: opts.waitTime ?? 0.5,
    carry: opts.carry ?? [],
    carryAfter: opts.carryAfter ?? 0,
    start: opts.start ?? { type: 'cycleStart', refs: [], delay: 0 },
  };
}

export const AXIS_LABEL: Record<AxisKey, string> = {
  '+x': '+X',
  '-x': '−X',
  '+y': '+Y',
  '-y': '−Y',
  '+z': '+Z',
  '-z': '−Z',
};

export const ACTION_TYPE_LABEL: Record<ActionType, string> = {
  linear: '直動',
  rotary: '回転',
  point: '登録位置へ',
  wait: '待機',
};
