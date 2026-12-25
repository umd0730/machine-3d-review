// 部品どうしの干渉（めり込み）を、動作中の時刻ごとに調べる。
// 面が触れているだけの状態は干渉としないよう、許容値 tolerance より深い重なりだけを数える。
import { Box3, DoubleSide, Matrix4, Ray, Vector3, type BufferGeometry, type Triangle } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { linkPose } from './linkage';
import { frameWorldMatrix, ownMotion, transformMatrix, type PoseIndex } from './pose';
import { nodeMap } from './tree';
import type { SceneNode, Vec3 } from './types';

/** 部品の形状の1つ。moving は、部品の動作で動く部分か（シリンダの本体などは false）。 */
export interface Solid {
  nodeId: string;
  geometry: BufferGeometry;
  /** 部品の座標系での位置 */
  offset: Matrix4;
  moving: boolean;
  /** ロボットのアームなど、部品の中で個別に動く部分の番号（linkPose の links の順） */
  link?: number;
}

export interface Interference {
  a: string;
  b: string;
  /** 干渉していた時間帯（調べた時刻の範囲）。 */
  periods: { from: number; to: number }[];
  /** 最初に見つかった時刻と、そのときの位置（ワールド座標、mm） */
  firstTime: number;
  point: Vec3;
}

export interface InterferenceResult {
  pairs: Interference[];
  /** 時間切れなどで途中までしか調べていなければ false */
  complete: boolean;
  checkedUntil: number;
}

export interface InterferenceOptions {
  times: number[]; // 昇順
  tolerance: number; // mm
  /** 指定した部品が関わる組だけを調べる */
  focus?: Set<string>;
  /** 各時刻の前に呼ぶ。false を返すと、そこで打ち切る */
  proceed?: () => Promise<boolean>;
}

/** 形状の、時刻 t でのワールド行列。 */
export function solidWorldMatrix(s: Solid, nodes: Map<string, SceneNode>, index: PoseIndex, t: number): Matrix4 {
  const node = nodes.get(s.nodeId)!;
  if (s.moving) return frameWorldMatrix(nodes, node.id, index, t).multiply(s.offset);
  const frame = frameWorldMatrix(nodes, node.parentId, index, t).multiply(transformMatrix(node.transform));
  const link = s.link === undefined ? undefined : linkPose(node, ownMotion(node.id, index, t))?.links[s.link];
  return (link ? frame.multiply(link) : frame).multiply(s.offset);
}

const bvhCache = new WeakMap<BufferGeometry, MeshBVH>();
function bvhOf(g: BufferGeometry): MeshBVH {
  let b = bvhCache.get(g);
  if (!b) {
    // indirect：表示に使っている頂点の並びを書き換えない
    b = new MeshBVH(g, { indirect: true } as ConstructorParameters<typeof MeshBVH>[1]);
    bvhCache.set(g, b);
  }
  return b;
}

const _axis = new Vector3();
const _ea = [new Vector3(), new Vector3(), new Vector3()];
const _eb = [new Vector3(), new Vector3(), new Vector3()];

function overlapAlong(axis: Vector3, p: Vector3[], q: Vector3[]): number {
  const a = p.map((v) => v.dot(axis));
  const b = q.map((v) => v.dot(axis));
  return Math.min(Math.max(...a) - Math.min(...b), Math.max(...b) - Math.min(...a));
}

/** 2つの三角形が depth より深く交わっているか（分離軸で判定する）。 */
export function trianglesCross(s: Triangle, t: Triangle, depth: number): boolean {
  const p = [s.a, s.b, s.c];
  const q = [t.a, t.b, t.c];
  for (let i = 0; i < 3; i++) {
    _ea[i].subVectors(p[(i + 1) % 3], p[i]);
    _eb[i].subVectors(q[(i + 1) % 3], q[i]);
  }
  const separated = (u: Vector3, v: Vector3) => {
    _axis.crossVectors(u, v);
    const len = _axis.length();
    if (len <= 1e-9 * u.length() * v.length() || len === 0) return false; // 平行な辺からは軸が決まらない
    return overlapAlong(_axis.divideScalar(len), p, q) <= depth;
  };
  if (separated(_ea[0], _ea[1]) || separated(_eb[0], _eb[1])) return false;
  for (const u of _ea) for (const v of _eb) if (separated(u, v)) return false;
  return true;
}

const RAY_DIR = new Vector3(0.5773, 0.2113, 0.7887).normalize();

/** 閉じた形状の内側に、表面から depth より深く入っている点か。 */
function deepInside(bvh: MeshBVH, p: Vector3, depth: number): boolean {
  const hits = bvh.raycast(new Ray(p, RAY_DIR), DoubleSide).map((h) => h.distance).sort((a, b) => a - b);
  // 三角形の境目に当たると同じ面を2回数えるため、同じ距離はまとめる
  const count = hits.filter((d, i) => i === 0 || d - hits[i - 1] > 1e-6).length;
  if (count % 2 === 0) return false;
  const near = bvh.closestPointToPoint(p);
  return !!near && near.distance > depth;
}

const MAX_SAMPLES = 48;
const sampleCache = new WeakMap<BufferGeometry, number[]>();

/** 内外を調べる三角形。角の丸みなどの細かい面に偏らないよう、半分は大きい面から選び、残りは全体から等間隔に選ぶ。 */
function sampleTriangles(g: BufferGeometry): number[] {
  const cached = sampleCache.get(g);
  if (cached) return cached;
  const pos = g.attributes.position;
  const count = (g.index ? g.index.count : pos.count) / 3;
  let out = Array.from({ length: count }, (_, i) => i);
  if (count > MAX_SAMPLES) {
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    const at = (i: number) => (g.index ? g.index.getX(i) : i);
    const area = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      a.fromBufferAttribute(pos, at(i * 3));
      b.fromBufferAttribute(pos, at(i * 3 + 1)).sub(a);
      c.fromBufferAttribute(pos, at(i * 3 + 2)).sub(a);
      area[i] = b.cross(c).lengthSq();
    }
    const half = MAX_SAMPLES / 2;
    const largest = out.sort((p, q) => area[q] - area[p]).slice(0, half);
    out = [...new Set([...largest, ...Array.from({ length: half }, (_, i) => Math.floor((i * count) / half))])];
  }
  sampleCache.set(g, out);
  return out;
}

/**
 * 面が交わらないめり込みを探す（全体が中に入っている、面をそろえて重なっているなど）。
 * inner の各面から少し内側の点が、両方の形状の内側にあれば重なっている。
 */
function sharedPoint(inner: MeshBVH, outer: MeshBVH, toOuter: Matrix4, depth: number): Vector3 | null {
  const g = inner.geometry;
  const pos = g.attributes.position;
  const v = [new Vector3(), new Vector3(), new Vector3()];
  for (const i of sampleTriangles(g)) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, g.index ? g.index.getX(i * 3 + k) : i * 3 + k);
    const normal = new Vector3().subVectors(v[1], v[0]).cross(new Vector3().subVectors(v[2], v[0]));
    if (normal.lengthSq() === 0) continue;
    normal.normalize();
    const center = new Vector3().add(v[0]).add(v[1]).add(v[2]).divideScalar(3);
    // 面の向きが逆の CAD もあるため、両側を試す
    for (const sign of [-1, 1]) {
      const p = center.clone().addScaledVector(normal, sign * depth * 2);
      const q = p.clone().applyMatrix4(toOuter);
      if (deepInside(outer, q, depth) && deepInside(inner, p, depth)) return p;
    }
  }
  return null;
}

/** 重なっていれば、その位置（a の座標系）を返す。bToA は b から a の座標系への変換。 */
export function findOverlap(a: BufferGeometry, b: BufferGeometry, bToA: Matrix4, depth: number): Vector3 | null {
  const [ba, bb] = [bvhOf(a), bvhOf(b)];
  let found: Vector3 | null = null;
  ba.bvhcast(bb, bToA, {
    intersectsTriangles: (s: Triangle, t: Triangle) => {
      if (!trianglesCross(s, t, depth)) return false;
      const box = new Box3().setFromPoints([s.a, s.b, s.c]).intersect(new Box3().setFromPoints([t.a, t.b, t.c]));
      found = box.getCenter(new Vector3());
      return true;
    },
  });
  if (found) return found;
  const aToB = bToA.clone().invert();
  return sharedPoint(ba, bb, aToB, depth) ?? sharedPoint(bb, ba, bToA, depth)?.applyMatrix4(bToA) ?? null;
}

/** サイクル中に調べる時刻。一定間隔に、各工程の開始・終了の時刻を加える。 */
export function sampleTimes(from: number, to: number, step: number, events: number[]): number[] {
  const out = new Set<number>([from, to]);
  for (let i = 1; from + i * step < to; i++) out.add(Math.round((from + i * step) * 1e4) / 1e4);
  for (const e of events) if (e > from && e < to) out.add(Math.round(e * 1e4) / 1e4);
  return [...out].sort((a, b) => a - b);
}

export async function findInterferences(solids: Solid[], nodeList: SceneNode[], index: PoseIndex, opts: InterferenceOptions): Promise<InterferenceResult> {
  const nodes = nodeMap(nodeList);
  const { times, tolerance, focus, proceed } = opts;

  // 同じ工程で一緒に動く形状どうしは位置関係が変わらないため、最初の時刻だけ調べる
  const carrierOf = (s: Solid): string => {
    if (s.link !== undefined && index.has(s.nodeId)) return `${s.nodeId}#${s.link}`;
    let id: string | null = s.moving ? s.nodeId : nodes.get(s.nodeId)!.parentId;
    while (id && !index.has(id)) id = nodes.get(id)?.parentId ?? null;
    return id ?? '';
  };
  const items = solids.map((s) => {
    if (!s.geometry.boundingBox) s.geometry.computeBoundingBox();
    return { s, carrier: carrierOf(s), world: new Matrix4(), box: new Box3() };
  });

  const active = new Map<string, Interference>();
  const fixed = new Set<string>(); // 位置関係が変わらない形状どうしで干渉している組
  let checkedUntil = times[0] ?? 0;
  for (let ti = 0; ti < times.length; ti++) {
    const t = times[ti];
    if (proceed && !(await proceed())) return { pairs: [...active.values()], complete: false, checkedUntil };
    for (const it of items) {
      it.world = solidWorldMatrix(it.s, nodes, index, t);
      it.box.copy(it.s.geometry.boundingBox!).applyMatrix4(it.world);
    }
    const sorted = [...items].sort((p, q) => p.box.min.x - q.box.min.x);
    const hit = new Map<string, { a: string; b: string; at: () => Vector3 }>();
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i];
      for (let j = i + 1; j < sorted.length && sorted[j].box.min.x < p.box.max.x - tolerance; j++) {
        const q = sorted[j];
        if (p.s.nodeId === q.s.nodeId || (focus && !focus.has(p.s.nodeId) && !focus.has(q.s.nodeId))) continue;
        const rigid = p.carrier === q.carrier;
        if (ti > 0 && rigid) continue;
        const o = (k: 'x' | 'y' | 'z') => Math.min(p.box.max[k], q.box.max[k]) - Math.max(p.box.min[k], q.box.min[k]);
        if (o('x') <= tolerance || o('y') <= tolerance || o('z') <= tolerance) continue;
        const [a, b] = p.s.nodeId < q.s.nodeId ? [p, q] : [q, p];
        const key = `${a.s.nodeId}\n${b.s.nodeId}`;
        if (fixed.has(key) || (hit.has(key) && !rigid)) continue;
        const point = findOverlap(a.s.geometry, b.s.geometry, a.world.clone().invert().multiply(b.world), tolerance);
        if (!point) continue;
        hit.set(key, { a: a.s.nodeId, b: b.s.nodeId, at: () => point.clone().applyMatrix4(a.world) });
        if (rigid) fixed.add(key);
      }
    }
    if (ti > 0) for (const key of fixed) active.get(key)!.periods[0].to = t;
    for (const [key, h] of hit) {
      const cur = active.get(key);
      if (!cur) {
        const w = h.at();
        const r = (v: number) => Math.round(v * 10) / 10;
        active.set(key, { a: h.a, b: h.b, periods: [{ from: t, to: t }], firstTime: t, point: [r(w.x), r(w.y), r(w.z)] });
      } else if (cur.periods[cur.periods.length - 1].to === times[ti - 1]) cur.periods[cur.periods.length - 1].to = t;
      else cur.periods.push({ from: t, to: t });
    }
    checkedUntil = t;
  }
  return { pairs: [...active.values()], complete: true, checkedUntil };
}
