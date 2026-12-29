// 部品の寸法定義と、3D 上のサイズ変更（拡大率）から寸法を求める計算。
import type { SceneNode, Vec3 } from './types';

/** 拡大率をどの方向から取るか。複数軸のときは、最も大きく変えた軸の率を使う。 */
export type ResizeAxis = 'x' | 'y' | 'z' | 'xy' | 'yz' | 'xyz';

export interface ParamDef {
  key: string;
  label: string;
  unit: string;
  min: number;
  step?: number;
  /** 3D 上のサイズ変更で連動させる方向。なければサイズ変更では変えない。 */
  axis?: ResizeAxis;
}

const size = (key: string, label: string, min: number, axis?: ResizeAxis, step?: number): ParamDef => ({ key, label, unit: 'mm', min, axis, step });
const BOX = (min: number): ParamDef[] => [size('width', '幅（X）', min, 'x', min >= 50 ? 10 : 1), size('depth', '奥行（Y）', min, 'y', min >= 50 ? 10 : 1), size('height', '高さ（Z）', min, 'z', min >= 50 ? 10 : 1)];
const CONVEYOR = (width: string, height: string): ParamDef[] => [size('length', '長さ（X）', 100, 'x', 10), size('width', width, 20, 'y'), size('beltHeight', height, 20, 'z')];

/** 寸法の上限（mm）。1 km を超える値は、単位の取り違えか壊れた値とみなす。 */
export const MAX_PARAM = 1_000_000;

export const PARAM_DEFS: Partial<Record<SceneNode['kind'], ParamDef[]>> = {
  box: BOX(1),
  cylinder: [size('radius', '半径', 1, 'xy'), size('height', '高さ', 1, 'z')],
  bracket: [size('width', '幅（X）', 5, 'x'), size('depth', '底板の奥行（Y）', 5, 'y'), size('height', '立板の高さ（Z）', 5, 'z'), size('thickness', '板厚', 1)],
  airCylinder: [size('bore', 'チューブ内径', 6, 'yz'), size('stroke', 'ストローク', 1, 'x', 5), size('rodLength', 'ロッド突出量', 0), size('padSize', '先端パッド', 5)],
  conveyor: CONVEYOR('ベルト幅', 'ベルト高さ'),
  rollerConveyor: CONVEYOR('ローラ幅', 'ローラ高さ'),
  turntable: [size('radius', '半径', 20, 'xy'), size('height', '高さ', 10, 'z')],
  linearAxis: [size('stroke', 'ストローク', 10, 'x', 10), size('width', '幅（Y）', 20, 'y'), size('height', '高さ', 20, 'z')],
  lifter: [...BOX(50), size('stroke', '昇降量', 10, undefined, 10)],
  robotArm: [size('reach', 'リーチ', 200, 'xyz', 50)],
  scaraRobot: [size('reach', 'リーチ', 150, 'xy', 50), size('height', 'アーム高さ', 150, 'z', 10), size('stroke', '上下ストローク', 20, undefined, 10)],
  gripper: [size('size', '本体幅', 15, 'xyz'), size('opening', '開き（爪の間隔）', 1), size('fingerLength', '爪の長さ', 5)],
  vacuumPad: [size('width', '幅（X）', 20, 'x'), size('depth', '奥行（Y）', 20, 'y'), size('cup', 'パッド径', 5)],
  sensor: [size('size', '大きさ', 5, 'xyz')],
  visionCamera: [size('size', '本体幅', 10, 'xyz')],
  motor: [size('size', 'フランジ角', 15, 'yz'), size('length', '本体の長さ', 20, 'x')],
  tray: BOX(20),
  frame: [size('width', '幅（X）', 100, 'x', 10), size('depth', '奥行（Y）', 100, 'y', 10), size('height', '高さ', 50, 'z', 10), size('pipe', 'フレーム角', 10)],
  safetyFence: [size('width', '長さ（X）', 200, 'x', 50), size('height', '高さ', 200, 'z', 50)],
  controlPanel: BOX(100),
  operatorPanel: [size('height', '高さ', 500, 'z', 10)],
  signalTower: [size('height', '高さ', 100, 'z', 10)],
  operator: [size('height', '身長', 1000, 'z', 10)],
};

/** 3D 上でサイズを変えられる部品か（取込 CAD とグループは寸法を持たないため不可）。 */
export function isResizable(node: SceneNode): boolean {
  return (PARAM_DEFS[node.kind] ?? []).some((p) => p.axis);
}

function factorFor(axis: ResizeAxis, [sx, sy, sz]: Vec3): number {
  const pick: Record<ResizeAxis, number[]> = { x: [sx], y: [sy], z: [sz], xy: [sx, sy], yz: [sy, sz], xyz: [sx, sy, sz] };
  // ハンドル1本で変えた場合も均等に変えた場合も、変化の大きい率を採る。0 以下（裏返し）は最小として扱う
  const deviation = (f: number) => Math.abs(Math.log(f));
  return pick[axis].map((f) => (f > 0 ? f : 1e-6)).reduce((a, b) => (deviation(b) > deviation(a) ? b : a), 1);
}

/**
 * ドラッグ開始時の寸法 base に拡大率 scale を掛けた寸法を返す。
 * 最小値で止め、grid（mm）の倍数へ丸める。符号が反転する拡大率（裏返し）は最小値として扱う。
 */
export function resizedParams(node: SceneNode, base: Record<string, number>, scale: Vec3, grid: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const def of PARAM_DEFS[node.kind] ?? []) {
    if (!def.axis) continue;
    const f = factorFor(def.axis, scale);
    const step = Math.max(grid, 1);
    const v = Math.round((base[def.key] * f) / step) * step;
    out[def.key] = Math.max(def.min, v);
  }
  return out;
}

/** 寸法の一覧を「幅 1200 × 奥行 600 mm」のような短い文字列にする。 */
export function formatParams(node: SceneNode, params: Record<string, number>): string {
  return (PARAM_DEFS[node.kind] ?? [])
    .filter((d) => d.key in params)
    .map((d) => `${d.label.replace(/（.*）/, '')} ${params[d.key]}`)
    .join(' × ') + ' mm';
}
