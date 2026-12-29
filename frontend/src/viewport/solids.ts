// 3D シーンから、干渉確認に使う形状を取り出す。表示と同じ形状を使うため、部品の種類ごとの寸法計算は要らない。
import { Matrix4, type Mesh, type Object3D } from 'three';
import type { Solid } from '../domain/interference';
import { nodeMap } from '../domain/tree';
import type { SceneNode } from '../domain/types';
import { baseGroups, motionFrames } from './registry';

/** 部品自身の形状（子部品を除く）。 */
export const solidsOf = (nodeId: string): Solid[] => solidsIn(nodeId, baseGroups.get(nodeId), motionFrames.get(nodeId));

/** base は部品の基準姿勢のグループ、motion はその中の動く部分。比較画面の3Dからも取り出せる。 */
export function solidsIn(nodeId: string, base: Object3D | undefined, motion: Object3D | undefined): Solid[] {
  const out: Solid[] = [];
  const walk = (o: Object3D, matrix: Matrix4, moving: boolean, link?: number) => {
    for (const c of o.children) {
      if (c.userData.baseOf || c.userData.motionOf || c.userData.decor) continue; // 子部品と、動く部分の座標系、飾り
      if (c.userData.link !== undefined) {
        walk(c, new Matrix4(), false, c.userData.link as number); // 姿勢は時刻から求める
        continue;
      }
      c.updateMatrix();
      const m = matrix.clone().multiply(c.matrix);
      if ((c as Mesh).isMesh) out.push({ nodeId, geometry: (c as Mesh).geometry, offset: m, moving, link });
      walk(c, m, moving, link);
    }
  };
  if (base) walk(base, new Matrix4(), false);
  if (motion) walk(motion, new Matrix4(), true);
  return out;
}

/** 親も含めて表示中の部品。 */
export function shownNodes(nodes: SceneNode[]): SceneNode[] {
  const map = nodeMap(nodes);
  return nodes.filter((n) => {
    for (let p: SceneNode | undefined = n; p; p = p.parentId ? map.get(p.parentId) : undefined) if (!p.visible) return false;
    return true;
  });
}
