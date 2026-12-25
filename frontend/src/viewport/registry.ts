// 3D シーン上の部品オブジェクトへの参照。毎フレームの姿勢更新とピン表示で使う。
import type { Group, Object3D } from 'three';

/** 部品の「子が付く座標系」（動作変位後）。 */
export const motionFrames = new Map<string, Group>();
/** 部品の基準姿勢のグループ（ギズモで動かす対象）。 */
export const baseGroups = new Map<string, Group>();
/** 部品の中で個別に動く部分（ロボットのアームなど。linkPose の links の順）。 */
export const linkGroups = new Map<string, Group[]>();
/** シーンの最上位（ワールド座標系）。 */
export const sceneRoot: { current: Object3D | null } = { current: null };

export function frameOf(nodeId: string | null): Object3D | null {
  if (!nodeId) return sceneRoot.current;
  return motionFrames.get(nodeId) ?? null;
}
