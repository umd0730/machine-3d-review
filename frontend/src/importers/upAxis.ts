// 取り込むファイルの上方向（Y / Z）。CAD によって違い、ファイルからは確実に判別できないため、取込時に利用者が選ぶ。
import type { AssetRef, UpAxis, Vec3 } from '../domain/types';

/** 上方向を選ぶ単位。同じ種類のファイルは、同じ向きで取り込む。 */
export const UP_AXIS_GROUPS = ['step', 'stl', 'obj', 'glb'] as const;
export type UpAxisGroup = (typeof UP_AXIS_GROUPS)[number];
export type UpAxes = Record<UpAxisGroup, UpAxis>;

/** glTF は規格で Y が上。ほかは決まりがなく、アプリの座標と同じ Z を既定にする。 */
export const DEFAULT_UP_AXES: UpAxes = { step: 'z', stl: 'z', obj: 'z', glb: 'y' };

export const upAxisGroup = (format: AssetRef['format']): UpAxisGroup => (format === 'gltf' ? 'glb' : format);

/** 保存した前回の選択を読む。欠けた項目や不正な値は既定にする。 */
export function readUpAxes(saved: unknown): UpAxes {
  const v = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<UpAxisGroup, unknown>>;
  const out = { ...DEFAULT_UP_AXES };
  for (const g of UP_AXIS_GROUPS) if (v[g] === 'y' || v[g] === 'z') out[g] = v[g];
  return out;
}

/**
 * 上方向を合わせるための、最上位の部品の回転（度）。
 * 形状は既定の上方向とみなして読み込むため、既定と違うときだけ X 軸まわりに 90° 回す。
 */
export function uprightRotation(format: AssetRef['format'], up: UpAxis): Vec3 {
  if (up === DEFAULT_UP_AXES[upAxisGroup(format)]) return [0, 0, 0];
  return [up === 'y' ? 90 : -90, 0, 0];
}
