// 視点を合わせる範囲の計算。
import { Box3, Vector3, type Mesh, type Object3D } from 'three';

/** 範囲がこれより狭ければ（20 m）、離れた部品があってもそのまま全体を映す。 */
const WIDE = 20_000;
const FAR_RATIO = 20;

/**
 * 部品の外形をまとめる。大半の部品から極端に離れたものがあると、
 * 全体を収めたときにどれも点になって見えないため、離れたものを除く。
 */
export function focusBox(boxes: Box3[]): { box: Box3; ignored: number } {
  const all = boxes.reduce((b, x) => b.union(x), new Box3());
  if (boxes.length < 2 || all.getSize(new Vector3()).length() < WIDE) return { box: all, ignored: 0 };
  const centers = boxes.map((b) => b.getCenter(new Vector3()));
  const sizes = boxes.map((b) => b.getSize(new Vector3()).length() / 2);
  const largest = sizes.reduce((best, s, i) => (s > sizes[best] ? i : best), 0);
  const mid = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
  // 部品が少ないと中央値が偏るため、最も大きい部品を基準にする
  const origin =
    boxes.length < 4 ? centers[largest] : new Vector3(mid(centers.map((c) => c.x)), mid(centers.map((c) => c.y)), mid(centers.map((c) => c.z)));
  const dist = centers.map((c) => c.distanceTo(origin));
  const spread = boxes.length < 4 ? 0 : [...dist].sort((a, b) => a - b)[Math.floor(dist.length * 0.75)];
  const limit = Math.max(spread, sizes[largest]) * FAR_RATIO;
  const kept = boxes.filter((_, i) => dist[i] <= limit);
  return { box: kept.reduce((b, x) => b.union(x), new Box3()), ignored: boxes.length - kept.length };
}

/** root 以下の各形状の外形（ワールド座標）。shownOnly なら、非表示の部品を除く。 */
export function meshBoxes(root: Object3D, shownOnly = false): Box3[] {
  const out: Box3[] = [];
  const v = new Vector3();
  root.updateWorldMatrix(true, true);
  root[shownOnly ? 'traverseVisible' : 'traverse']((o) => {
    const g = (o as Mesh).isMesh ? (o as Mesh).geometry : null;
    if (!g) return;
    // 回転した部品でも余白が増えないよう、頂点から求める
    const p = g.attributes.position;
    const b = new Box3();
    for (let i = 0; i < p.count; i++) b.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld));
    if (!b.isEmpty()) out.push(b);
  });
  return out;
}
