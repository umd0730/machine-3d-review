// 取り込んだ形状の法線と面の向きを整える。どちらかが壊れていると、光が当たらず真っ黒に見える。
import { BufferAttribute, BufferGeometry } from 'three';

/**
 * - 頂点の並びが法線と逆の三角形は、法線に合わせて並べ直す（鏡像配置や一部の書き出しで起きる）
 * - 長さがない・数値でない法線は、面の向きから計算し直す
 */
export function repairShading(g: BufferGeometry): void {
  const p = g.attributes.position;
  if (!g.attributes.normal) {
    g.computeVertexNormals();
    return;
  }
  const n = g.attributes.normal;
  const bad: number[] = [];
  for (let i = 0; i < n.count; i++) {
    const len = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
    if (!(len > 1e-6 && Number.isFinite(len))) bad.push(i);
  }

  const count = g.index ? g.index.count : p.count;
  const at = (i: number) => (g.index ? g.index.getX(i) : i);
  const flipped: number[] = [];
  for (let i = 0; i + 2 < count; i += 3) {
    const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
    const ux = p.getX(b) - p.getX(a);
    const uy = p.getY(b) - p.getY(a);
    const uz = p.getZ(b) - p.getZ(a);
    const vx = p.getX(c) - p.getX(a);
    const vy = p.getY(c) - p.getY(a);
    const vz = p.getZ(c) - p.getZ(a);
    const dot =
      (uy * vz - uz * vy) * (n.getX(a) + n.getX(b) + n.getX(c)) +
      (uz * vx - ux * vz) * (n.getY(a) + n.getY(b) + n.getY(c)) +
      (ux * vy - uy * vx) * (n.getZ(a) + n.getZ(b) + n.getZ(c));
    if (dot < 0) flipped.push(i);
  }
  if (flipped.length) {
    const index = new Uint32Array(count);
    for (let i = 0; i < count; i++) index[i] = at(i);
    for (const i of flipped) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    g.setIndex(new BufferAttribute(index, 1));
  }

  if (bad.length) {
    const tmp = new BufferGeometry();
    tmp.setAttribute('position', p);
    tmp.setIndex(g.index);
    tmp.computeVertexNormals();
    const fixed = tmp.attributes.normal;
    for (const i of bad) n.setXYZ(i, fixed.getX(i), fixed.getY(i), fixed.getZ(i));
  }
}
