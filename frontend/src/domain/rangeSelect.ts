// 範囲選択：画面上の四角に、形状の全体が入っているか、一部でも入っているかを調べる。
import { Matrix4, Vector3, type BufferGeometry } from 'three';

/** 画面上の範囲（px）。 */
export interface ScreenRange {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** カメラの投影後の座標。depth は映る範囲の手前の端からの距離で、0以下なら映らない。 */
interface ClipPoint {
  x: number;
  y: number;
  w: number;
  depth: number;
}

/** 三角形と範囲が、少しでも重なるか。面の中に範囲が収まる場合も含む。 */
export function triangleTouches(r: ScreenRange, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  if (Math.max(ax, bx, cx) < r.left || Math.min(ax, bx, cx) > r.right || Math.max(ay, by, cy) < r.top || Math.min(ay, by, cy) > r.bottom) return false;
  // 三角形の辺ごとに、範囲の全体が外側にあるかを調べる
  const mx = (r.left + r.right) / 2;
  const my = (r.top + r.bottom) / 2;
  const hw = (r.right - r.left) / 2;
  const hh = (r.bottom - r.top) / 2;
  const apart = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    const nx = y1 - y2;
    const ny = x2 - x1;
    const third = nx * (x3 - x1) + ny * (y3 - y1);
    const center = nx * (mx - x1) + ny * (my - y1);
    const reach = Math.abs(nx) * hw + Math.abs(ny) * hh;
    return center - reach > Math.max(0, third) || center + reach < Math.min(0, third);
  };
  return !apart(ax, ay, bx, by, cx, cy) && !apart(bx, by, cx, cy, ax, ay) && !apart(cx, cy, ax, ay, bx, by);
}

/**
 * 形状が範囲に入るか。crossing なら一部でも、そうでなければ全体が入ったときに true。
 * toClip は、形状の座標からカメラの投影までの行列。
 * カメラの後ろまで続く形状は、全体が入ったとはみなさず、一部で選ぶときは見えている部分だけで調べる。
 */
export function geometryInRange(geometry: BufferGeometry, toClip: Matrix4, width: number, height: number, range: ScreenRange, crossing: boolean): boolean {
  const e = toClip.elements;
  const pos = geometry.attributes.position;
  if (!pos?.count) return false;
  const project = (x: number, y: number, z: number): [number, number] | null => {
    const w = e[3] * x + e[7] * y + e[11] * z + e[15];
    if (w <= 1e-6) return null;
    return [(((e[0] * x + e[4] * y + e[8] * z + e[12]) / w + 1) / 2) * width, ((1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w) / 2) * height];
  };
  const inside = (p: [number, number] | null) => !!p && p[0] >= range.left && p[0] <= range.right && p[1] >= range.top && p[1] <= range.bottom;

  // 細かい形状を1点ずつ調べる前に、外形だけで決まるものを片付ける
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => project(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z));
  if (corners.every(inside)) return true;
  if (corners.every((c) => !!c)) {
    const xs = corners.map((c) => c![0]);
    const ys = corners.map((c) => c![1]);
    if (Math.max(...xs) < range.left || Math.min(...xs) > range.right || Math.max(...ys) < range.top || Math.min(...ys) > range.bottom) return false;
  }

  const v = new Vector3();
  const at = (i: number) => {
    v.fromBufferAttribute(pos, i);
    return project(v.x, v.y, v.z);
  };
  if (!crossing) {
    for (let i = 0; i < pos.count; i++) if (!inside(at(i))) return false;
    return true;
  }
  const { index } = geometry;
  const count = index?.count ?? pos.count;
  const vertex = (i: number): ClipPoint => {
    v.fromBufferAttribute(pos, index ? index.getX(i) : i);
    const { x, y, z } = v;
    const w = e[3] * x + e[7] * y + e[11] * z + e[15];
    return { x: e[0] * x + e[4] * y + e[8] * z + e[12], y: e[1] * x + e[5] * y + e[9] * z + e[13], w, depth: e[2] * x + e[6] * y + e[10] * z + e[14] + w };
  };
  const sx = (p: ClipPoint) => ((p.x / p.w + 1) / 2) * width;
  const sy = (p: ClipPoint) => ((1 - p.y / p.w) / 2) * height;
  const touches = (a: ClipPoint, b: ClipPoint, c: ClipPoint) => triangleTouches(range, sx(a), sy(a), sx(b), sy(b), sx(c), sy(c));
  for (let i = 0; i + 2 < count; i += 3) {
    const triangle = [vertex(i), vertex(i + 1), vertex(i + 2)];
    const seen = triangle.every((p) => p.depth > 0) ? triangle : clipFront(triangle);
    for (let k = 2; k < seen.length; k++) if (touches(seen[0], seen[k - 1], seen[k])) return true;
  }
  return false;
}

/** 映る範囲の手前の端で面を切り、見える側だけを残す。すべて見えなければ空になる。 */
function clipFront(points: ClipPoint[]): ClipPoint[] {
  const out: ClipPoint[] = [];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    if (a.depth > 0) out.push(a);
    if (a.depth > 0 === b.depth > 0) return;
    const t = a.depth / (a.depth - b.depth);
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, depth: 0 });
  });
  return out;
}
