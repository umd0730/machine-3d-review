// プロジェクト文書のスキーマ。保存ファイル（project.json）の形そのもの。
// 長さは mm、角度は度、時間は秒で保持する。座標は右手系で、X が右、Y が奥、Z が上。

export const PROJECT_FORMAT = 'machine-review-project';
/**
 * 読める形式の上限。案が1つだけのファイルは 2、2つ以上なら 3 で保存する。
 * 案に対応していないバージョンが 3 のファイルを開くと、上書き保存で他の案が消えるため、開かせない。
 */
export const PROJECT_VERSION = 3;

export type Vec3 = [number, number, number];
/** 取り込んだファイルで上を向いている軸 */
export type UpAxis = 'y' | 'z';

export interface Transform {
  position: Vec3; // mm（親の座標系）
  rotation: Vec3; // 度（XYZ オイラー角）
}

/** 部品の種類。パラメトリック部品は params の値から形状を生成する。 */
export type NodeKind =
  | 'group'
  | 'box'
  | 'cylinder'
  | 'airCylinder'
  | 'conveyor'
  | 'frame'
  | 'sensor'
  | 'turntable'
  | 'bracket'
  | 'rollerConveyor'
  | 'linearAxis'
  | 'lifter'
  | 'robotArm'
  | 'scaraRobot'
  | 'gripper'
  | 'vacuumPad'
  | 'visionCamera'
  | 'motor'
  | 'tray'
  | 'safetyFence'
  | 'controlPanel'
  | 'operatorPanel'
  | 'signalTower'
  | 'operator'
  | 'importRoot'
  | 'importPart';

/** width は X、depth は Y、height は Z の寸法。ほかの部品も同じ。 */
export interface BoxParams { width: number; height: number; depth: number }
export interface CylinderParams { radius: number; height: number }
export interface AirCylinderParams { bore: number; stroke: number; rodLength: number; padSize: number }
export interface ConveyorParams { length: number; width: number; beltHeight: number }
export interface FrameParams { width: number; depth: number; height: number; pipe: number }
export interface SensorParams { size: number }
export interface TurntableParams { radius: number; height: number }
export interface BracketParams { width: number; depth: number; height: number; thickness: number }
export interface LinearAxisParams { stroke: number; width: number; height: number }
export interface LifterParams { width: number; depth: number; height: number; stroke: number }
export interface RobotArmParams { reach: number }
export interface ScaraParams { reach: number; height: number; stroke: number }
export interface GripperParams { size: number; opening: number; fingerLength: number }
export interface VacuumPadParams { width: number; depth: number; cup: number }
export interface VisionCameraParams { size: number }
export interface MotorParams { size: number; length: number }
export interface TrayParams { width: number; depth: number; height: number }
export interface SafetyFenceParams { width: number; height: number }
export interface ControlPanelParams { width: number; depth: number; height: number }
export interface OperatorPanelParams { height: number }
export interface SignalTowerParams { height: number }
export interface OperatorParams { height: number }
export interface ImportParams { assetFile: string; sourcePath: string }

export interface NodeParamsMap {
  group: Record<string, never>;
  box: BoxParams;
  cylinder: CylinderParams;
  airCylinder: AirCylinderParams;
  conveyor: ConveyorParams;
  frame: FrameParams;
  sensor: SensorParams;
  turntable: TurntableParams;
  bracket: BracketParams;
  rollerConveyor: ConveyorParams;
  linearAxis: LinearAxisParams;
  lifter: LifterParams;
  robotArm: RobotArmParams;
  scaraRobot: ScaraParams;
  gripper: GripperParams;
  vacuumPad: VacuumPadParams;
  visionCamera: VisionCameraParams;
  motor: MotorParams;
  tray: TrayParams;
  safetyFence: SafetyFenceParams;
  controlPanel: ControlPanelParams;
  operatorPanel: OperatorPanelParams;
  signalTower: SignalTowerParams;
  operator: OperatorParams;
  importRoot: ImportParams;
  importPart: ImportParams;
}

interface NodeBase<K extends NodeKind> {
  id: string;
  name: string;
  kind: K;
  parentId: string | null;
  transform: Transform;
  color: string; // #rrggbb
  visible: boolean;
  locked: boolean;
  params: NodeParamsMap[K];
}

export type SceneNode = { [K in NodeKind]: NodeBase<K> }[NodeKind];
export type NodeOf<K extends NodeKind> = NodeBase<K>;

export type AxisKey = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';

export type StartType = 'cycleStart' | 'afterEnd' | 'withStart';

export interface StartCondition {
  type: StartType;
  refs: string[]; // afterEnd：全ての工程の終了後、withStart：先頭の工程と同時
  delay: number; // s（条件成立からの遅れ）
}

export type ActionType = 'linear' | 'rotary' | 'point' | 'wait';

/** ロボットの手先を動かす先として登録した位置。 */
export interface RobotPoint {
  id: string;
  name: string;
  nodeId: string; // ロボット
  position: Vec3; // 手先の取付面の中心（ロボットの座標系、mm）
  rotation: Vec3; // 手先の向き（度、XYZ オイラー角）。0 は真下向き
}

/** joint：関節を同時に動かす（回り込む）、line：手先をまっすぐ動かす */
export type PathType = 'joint' | 'line';

/** 動作シナリオの1工程。 */
export interface Action {
  id: string;
  name: string;
  type: ActionType;
  nodeId: string | null; // 待機の場合は null 可
  axis: AxisKey; // 部品の座標系での方向
  distance: number; // 直動：mm、回転：度（符号なし。向きは axis）
  speed: number; // mm/s または 度/s
  accelTime: number; // 加速・減速にかける時間 s
  pivot: Vec3; // 回転中心（部品の座標系、mm）
  /** 動かす先の登録位置（type=point）。移動量は始まる時点の手先の位置から決まり、distance は使わない */
  pointId: string | null;
  path: PathType;
  /** 登録位置の手前で止める距離 mm（手先の軸に沿って離す） */
  approach: number;
  waitTime: number; // 待機時間 s（type=wait）
  /** この工程の間、動かす部品と一緒に運ぶ部品（ワークなど）。終わるとその場に残る。 */
  carry: string[];
  /** 動き始めてから、ワークに当たって運び始めるまでの距離（mm または度） */
  carryAfter: number;
  start: StartCondition;
}

export type ReviewStatus = 'open' | 'progress' | 'done';

export interface CameraView {
  position: Vec3;
  target: Vec3;
}

export interface ReviewReply {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

export interface Review {
  id: string;
  no: number;
  title: string;
  body: string;
  author: string;
  status: ReviewStatus;
  createdAt: string;
  updatedAt: string;
  /** 指摘位置。nodeId があれば部品の座標系（動作に追従）、なければワールド座標。 */
  anchor: { nodeId: string | null; local: Vec3 };
  camera: CameraView;
  time: number; // 登録時の再生時刻 s
  replies: ReviewReply[];
}

export interface AssetRef {
  file: string; // 作業フォルダ内のファイル名（内容ハッシュ＋拡張子）
  name: string; // 元のファイル名
  format: 'step' | 'glb' | 'gltf' | 'stl' | 'obj';
  size: number;
  sha256: string;
  imported: string;
  unitScale: number; // 元データ1単位あたりの mm
}

export type ProjectStage = 'concept' | 'design';

/** 案ごとに独立して持つ内容。取込ファイル（assets）は全案で共有する。 */
export interface ProposalContent {
  stage: ProjectStage;
  nodes: SceneNode[];
  scenario: ProjectDoc['scenario'];
  reviews: Review[];
}

/** 構想の1案。 */
export interface Proposal {
  id: string;
  no: number; // 画面に出す番号。削除しても振り直さない
  name: string;
  note: string;
  parentId: string | null; // 分岐元の案
  source: string; // 別ファイルから追加した案の、元のファイル名
  createdAt: string;
  /** 編集中の案は null（内容は ProjectDoc 直下の nodes などにある） */
  content: ProposalContent | null;
}

export interface ProjectDoc {
  format: typeof PROJECT_FORMAT;
  version: number;
  meta: {
    name: string;
    stage: ProjectStage;
    createdAt: string;
    updatedAt: string;
    author: string;
  };
  nodes: SceneNode[]; // 配列の順序が兄弟の並び順
  assets: AssetRef[];
  scenario: {
    actions: Action[];
    points: RobotPoint[];
    targetCycleTime: number; // s（0 なら目標なし）
  };
  reviews: Review[];
  proposals: Proposal[]; // 必ず1つ以上。content が null のものがちょうど1つ
  activeProposalId: string;
}
