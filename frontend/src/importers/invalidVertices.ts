import { BufferAttribute, type BufferGeometry } from 'three';

/** これを超える座標（100 km）は、設備の寸法としてあり得ないため壊れた値とみなす。 */
const MAX_COORD = 1e8;

/**
 * 座標が壊れた（数値でない・極端に大きい）頂点を使う三角形を見えなくし、その数を返す。
 * 1つでも残すと外形を計算できず、視点が決まらないため正常な部品まで見えなくなる。
 * STEP の面の色は三角形の番号で決まるため、詰めずに面積のない三角形へ置き換える。
 */
export function collapseInvalidTriangles(g: BufferGeometry): number {
  const p = g.attributes.position;
  const bad = new Set<number>();
  let good = -1;
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(p.getX(i)) <= MAX_COORD && Math.abs(p.getY(i)) <= MAX_COORD && Math.abs(p.getZ(i)) <= MAX_COORD) {
      if (good < 0) good = i;
    } else bad.add(i);
  }
  if (bad.size === 0) return 0;
  const count = g.index ? g.index.count : p.count;
  g.boundingBox = null;
  g.boundingSphere = null;
  if (good < 0) {
    for (const name of Object.keys(g.attributes)) g.deleteAttribute(name);
    g.setAttribute('position', new BufferAttribute(new Float32Array(0), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(0), 3));
    g.setIndex(new BufferAttribute(new Uint32Array(0), 1));
    return Math.floor(count / 3);
  }
  const index = new Uint32Array(count);
  for (let i = 0; i < count; i++) index[i] = g.index ? g.index.getX(i) : i;
  let removed = 0;
  for (let i = 0; i + 2 < count; i += 3) {
    if (!bad.has(index[i]) && !bad.has(index[i + 1]) && !bad.has(index[i + 2])) continue;
    index.fill(good, i, i + 3);
    removed++;
  }
  g.setIndex(new BufferAttribute(index, 1));
  // 使われない頂点も外形の計算に含まれるため、正常な頂点と同じ位置に置く
  for (const i of bad) p.setXYZ(i, p.getX(good), p.getY(good), p.getZ(good));
  return removed;
}
