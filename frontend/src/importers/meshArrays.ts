// 取り込んだ形状の補修。大きなモデルでは頂点が数百万になるため、three.js の属性を介さず型付き配列を直接扱う。
// STEP 読込の Worker からも使うため、three.js に依存しない。

export interface MeshArrays {
  position: Float32Array;
  /** 元データに法線がなければ null（repairShading が計算する） */
  normal: Float32Array | null;
  /** 頂点を順に3つずつ使う形状は null */
  index: Uint32Array | Uint16Array | Uint8Array | null;
}

/** これを超える座標（100 km）は、設備の寸法としてあり得ないため壊れた値とみなす。 */
const MAX_COORD = 1e8;

const indexCount = (m: MeshArrays) => (m.index ? m.index.length : m.position.length / 3);
export const triangleCount = (m: MeshArrays) => indexCount(m) / 3;

/** 頂点を順に使う形状にも番号を付け、書き換えられる番号の配列を返す。 */
function ownIndex(m: MeshArrays): Uint32Array {
  return m.index ? new Uint32Array(m.index) : Uint32Array.from({ length: indexCount(m) }, (_, i) => i);
}

function hasMissingVertex({ position, index }: MeshArrays): boolean {
  const count = position.length / 3;
  if (index) for (let i = 0; i < index.length; i++) if (index[i] >= count) return true;
  return false;
}

/**
 * 座標が壊れた（数値でない・極端に大きい）頂点や、存在しない頂点を使う三角形を見えなくし、その数を返す。
 * 1つでも残すと外形を計算できず、視点が決まらないため正常な部品まで見えなくなる。
 * STEP の面の色は三角形の番号で決まるため、詰めずに面積のない三角形へ置き換える。
 */
export function collapseInvalidTriangles(m: MeshArrays): number {
  const p = m.position;
  const valid = (i: number) => Math.abs(p[i]) <= MAX_COORD && Math.abs(p[i + 1]) <= MAX_COORD && Math.abs(p[i + 2]) <= MAX_COORD;
  let first = 0;
  while (first < p.length && valid(first)) first += 3;
  if (first >= p.length && !hasMissingVertex(m)) return 0; // ほとんどの形状はここで終わる

  const bad = new Uint8Array(p.length / 3);
  let good = -1;
  for (let i = 0; i < bad.length; i++) {
    if (!valid(i * 3)) bad[i] = 1;
    else if (good < 0) good = i;
  }
  if (good < 0) {
    const removed = Math.floor(indexCount(m) / 3);
    m.position = new Float32Array(0);
    m.normal = new Float32Array(0);
    m.index = new Uint32Array(0);
    return removed;
  }
  const index = ownIndex(m);
  let removed = 0;
  for (let i = 0; i + 2 < index.length; i += 3) {
    if (bad[index[i]] === 0 && bad[index[i + 1]] === 0 && bad[index[i + 2]] === 0) continue; // 存在しない頂点は undefined
    index.fill(good, i, i + 3);
    removed++;
  }
  m.index = index;
  // 使われない頂点も外形の計算に含まれるため、正常な頂点と同じ位置に置く
  for (let i = 0; i < bad.length; i++) if (bad[i]) p.copyWithin(i * 3, good * 3, good * 3 + 3);
  return removed;
}

/**
 * 法線と面の向きを整える。どちらかが壊れていると、光が当たらず真っ黒に見える。
 * - 頂点の並びが法線と逆の三角形は、法線に合わせて並べ直す（鏡像配置や一部の書き出しで起きる）
 * - 長さがない・数値でない法線は、面の向きから計算し直す
 */
export function repairShading(m: MeshArrays): void {
  const p = m.position;
  const n = m.normal;
  if (!n) {
    m.normal = vertexNormals(p, m.index);
    return;
  }
  let hasBad = false;
  for (let i = 0; i < n.length && !hasBad; i += 3) hasBad = !validNormal(n, i);

  const count = indexCount(m);
  const index = m.index;
  let fixed: Uint32Array | null = null;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = (index ? index[i] : i) * 3;
    const b = (index ? index[i + 1] : i + 1) * 3;
    const c = (index ? index[i + 2] : i + 2) * 3;
    const ux = p[b] - p[a];
    const uy = p[b + 1] - p[a + 1];
    const uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a];
    const vy = p[c + 1] - p[a + 1];
    const vz = p[c + 2] - p[a + 2];
    const dot =
      (uy * vz - uz * vy) * (n[a] + n[b] + n[c]) +
      (uz * vx - ux * vz) * (n[a + 1] + n[b + 1] + n[c + 1]) +
      (ux * vy - uy * vx) * (n[a + 2] + n[b + 2] + n[c + 2]);
    if (dot < 0) {
      fixed ??= ownIndex(m);
      const second = fixed[i + 1];
      fixed[i + 1] = fixed[i + 2];
      fixed[i + 2] = second;
    }
  }
  if (fixed) m.index = fixed;

  if (hasBad) {
    const computed = vertexNormals(p, m.index);
    for (let i = 0; i < n.length; i += 3) if (!validNormal(n, i)) n.set(computed.subarray(i, i + 3), i);
  }
}

function validNormal(n: Float32Array, i: number): boolean {
  const len = Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]);
  return len > 1e-6 && len < Infinity;
}

/** 面の向きを面積で重み付けして平均した、頂点の法線（three.js の computeVertexNormals と同じ計算）。 */
function vertexNormals(p: Float32Array, index: MeshArrays['index']): Float32Array {
  const n = new Float32Array(p.length);
  const count = index ? index.length : p.length / 3;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = (index ? index[i] : i) * 3;
    const b = (index ? index[i + 1] : i + 1) * 3;
    const c = (index ? index[i + 2] : i + 2) * 3;
    const ux = p[c] - p[b];
    const uy = p[c + 1] - p[b + 1];
    const uz = p[c + 2] - p[b + 2];
    const vx = p[a] - p[b];
    const vy = p[a + 1] - p[b + 1];
    const vz = p[a + 2] - p[b + 2];
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    for (const j of [a, b, c]) {
      n[j] += x;
      n[j + 1] += y;
      n[j + 2] += z;
    }
  }
  for (let i = 0; i < n.length; i += 3) normalizeAt(n, i, n[i], n[i + 1], n[i + 2]);
  return n;
}

function normalizeAt(out: Float32Array, i: number, x: number, y: number, z: number) {
  const s = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
  out[i] = x * s;
  out[i + 1] = y * s;
  out[i + 2] = z * s;
}

/** 位置を4×4行列（拡大・回転・移動だけのもの）、法線を3×3行列で変換する。どちらも列優先。配列を直接書き換える。 */
export function transformMesh(m: MeshArrays, matrix: ArrayLike<number>, normalMatrix: ArrayLike<number>): void {
  const p = m.position;
  const [e0, e1, e2, , e4, e5, e6, , e8, e9, e10, , e12, e13, e14, e15] = Array.from(matrix);
  const w = 1 / e15; // 逆行列の計算誤差で、1 からわずかにずれることがある
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i];
    const y = p[i + 1];
    const z = p[i + 2];
    p[i] = (e0 * x + e4 * y + e8 * z + e12) * w;
    p[i + 1] = (e1 * x + e5 * y + e9 * z + e13) * w;
    p[i + 2] = (e2 * x + e6 * y + e10 * z + e14) * w;
  }
  const n = m.normal;
  if (!n) return;
  const [n0, n1, n2, n3, n4, n5, n6, n7, n8] = Array.from(normalMatrix);
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i];
    const y = n[i + 1];
    const z = n[i + 2];
    normalizeAt(n, i, n0 * x + n3 * y + n6 * z, n1 * x + n4 * y + n7 * z, n2 * x + n5 * y + n8 * z);
  }
}
