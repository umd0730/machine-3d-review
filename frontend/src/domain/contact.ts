// 部品どうしの密着・すき間・重なりと、動かしたときに当たるまでの距離を求める。
// 面は座標軸に沿った外形（形状ごとの直方体）で扱う。斜めに置いた部品や丸い部品では目安になる。
import { Box3, Matrix4, Vector3 } from 'three';
import { findOverlap, solidWorldMatrix, type Solid } from './interference';
import type { PoseIndex } from './pose';
import type { AxisKey, SceneNode } from './types';

/** 密着とみなすすき間（mm）。 */
export const CONTACT_TOLERANCE = 0.05;
/** 面が向かい合っているとみなす、横方向の最小の重なり（mm）。 */
const FACING = 0.5;
/** これより深ければ重なり（めり込み）とみなす（mm）。 */
const OVERLAP = 0.3;
/** 床を表す部品 ID。 */
export const FLOOR_ID = '';

export interface PartBox {
  nodeId: string;
  box: Box3;
  /** 座標軸に対して傾いていて、外形が実際の面と一致しない */
  tilted: boolean;
  solid?: Solid;
  matrix?: Matrix4;
}

export interface Neighbor {
  /** 部品から見た方向 */
  side: AxisKey;
  nodeId: string;
  /** 正はすき間、0 は密着、負は重なりの深さ（mm） */
  gap: number;
  /** 向かい合っている範囲（厚みのない直方体。重なっている場合は重なりの範囲） */
  patch: Box3;
  tilted: boolean;
}

const KEYS = ['x', 'y', 'z'] as const;
export const SIDES: AxisKey[] = ['-z', '+z', '-x', '+x', '-y', '+y'];

const isAligned = (m: Matrix4) => {
  const e = m.elements;
  return [0, 1, 2, 4, 5, 6, 8, 9, 10].every((i) => {
    const len = Math.hypot(e[i - (i % 4)], e[i - (i % 4) + 1], e[i - (i % 4) + 2]) || 1;
    const v = Math.abs(e[i]) / len;
    return v < 1e-4 || v > 1 - 1e-6;
  });
};

const _v = new Vector3();

/** 範囲 [lo, hi] が相手の範囲と重ならないとき、相手の端にそろえて重ねるための移動量。重なっていれば 0。 */
export function shiftToOverlap([lo, hi]: [number, number], [toLo, toHi]: [number, number]): number {
  if (Math.min(hi, toHi) - Math.max(lo, toLo) > FACING) return 0;
  const [toStart, toEnd] = [toLo - lo, toHi - hi];
  return lo < toLo === hi - lo <= toHi - toLo ? toStart : toEnd;
}

/** 形状を軸 axis に投影した範囲。 */
export function extentAlong(solids: { geometry: Solid['geometry']; matrix: Matrix4 }[], axis: Vector3): [number, number] {
  let [lo, hi] = [Infinity, -Infinity];
  for (const { geometry, matrix } of solids) {
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const d = _v.fromBufferAttribute(pos, i).applyMatrix4(matrix).dot(axis);
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
  }
  return [lo, hi];
}

/** 時刻 t での、形状ごとの外形。toFrame を渡すと、その座標系で求める。 */
export function partBoxes(solids: Solid[], nodes: Map<string, SceneNode>, index: PoseIndex, t: number, toFrame?: Matrix4): PartBox[] {
  return solids.map((s) => {
    const matrix = solidWorldMatrix(s, nodes, index, t);
    if (toFrame) matrix.premultiply(toFrame);
    const g = s.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const tilted = !isAligned(matrix);
    const box = new Box3();
    const pos = g.attributes.position;
    if (tilted && pos.count <= 6000) for (let i = 0; i < pos.count; i++) box.expandByPoint(_v.fromBufferAttribute(pos, i).applyMatrix4(matrix));
    else box.copy(g.boundingBox!).applyMatrix4(matrix);
    return { nodeId: s.nodeId, box, tilted, solid: s, matrix };
  });
}

/** 外形どうしの最短距離（mm）。触れているか重なっていれば 0。 */
export const boxDistance = (a: Box3, b: Box3) => Math.hypot(...KEYS.map((k) => Math.max(0, a.min[k] - b.max[k], b.min[k] - a.max[k])));

/**
 * 基準の外形から近い順に、部品を並べる。基準の部品そのものを先頭にする。
 * グループのように自身に形のない部品は、子部品のうち最も近いものの距離とする。形がまったくなければ null（末尾）。
 */
export function sortByDistance(nodes: SceneNode[], boxes: PartBox[], from: Box3[], targets: ReadonlySet<string>): { node: SceneNode; distance: number | null }[] {
  const own = new Map<string, number>();
  if (from.length) for (const b of boxes) own.set(b.nodeId, Math.min(own.get(b.nodeId) ?? Infinity, ...from.map((f) => boxDistance(b.box, f))));
  const parents = new Map(nodes.map((n) => [n.id, n.parentId]));
  const below = new Map<string, number>();
  for (const [id, d] of own) {
    for (let p = parents.get(id) ?? null; p && (below.get(p) ?? Infinity) > d; p = parents.get(p) ?? null) below.set(p, d);
  }
  return nodes
    .map((node) => ({ node, distance: own.get(node.id) ?? below.get(node.id) ?? null, rank: targets.has(node.id) ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || (a.distance ?? Infinity) - (b.distance ?? Infinity) || 0) // 形のない部品どうし（∞−∞）は、元の順のまま
    .map(({ node, distance }) => ({ node, distance }));
}

/** 床（Z = 0 の面）。 */
export const floorBox = (): PartBox => ({ nodeId: FLOOR_ID, box: new Box3(new Vector3(-1e7, -1e7, -1e4), new Vector3(1e7, 1e7, 0)), tilted: false });

const shared = (a: Box3, b: Box3, k: 'x' | 'y' | 'z') => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]);
const facing = (a: Box3, b: Box3, k: 'x' | 'y' | 'z') => KEYS.every((o) => o === k || shared(a, b, o) > FACING);

function patchOf(a: Box3, b: Box3, side: AxisKey): Box3 {
  const p = a.clone().intersect(b);
  const k = side[1] as 'x' | 'y' | 'z';
  if (p.isEmpty()) {
    // 離れている場合は、自分の側の面に示す
    for (const o of KEYS) {
      p.min[o] = Math.max(a.min[o], b.min[o]);
      p.max[o] = Math.min(a.max[o], b.max[o]);
    }
  }
  const face = side[0] === '+' ? a.max[k] : a.min[k];
  p.min[k] = p.max[k] = face;
  return p;
}

/** 面が互いに十分深く入っているか。丸い部品の外形だけが重なっている場合は除く。 */
const reallyOverlaps = (a: PartBox, b: PartBox) =>
  !a.solid || !b.solid || !a.matrix || !b.matrix || !!findOverlap(a.solid.geometry, b.solid.geometry, a.matrix.clone().invert().multiply(b.matrix), OVERLAP);

/** 6方向それぞれで、最も近い部品とのすき間。重なっていれば、押し出す量が最も小さい方向に示す。 */
export function neighborsOf(target: PartBox[], others: PartBox[], { reach = 1000, verify = false } = {}): Neighbor[] {
  const best = new Map<AxisKey, Neighbor>();
  const offer = (n: Neighbor) => {
    const cur = best.get(n.side);
    if (!cur || n.gap < cur.gap - 1e-6) best.set(n.side, n);
  };
  const wide = new Box3();
  for (const a of target) wide.union(a.box);
  wide.expandByScalar(reach);
  for (const b of others) {
    if (!b.box.intersectsBox(wide)) continue;
    for (const a of target) {
      const depth = KEYS.map((k) => shared(a.box, b.box, k));
      const tilted = a.tilted || b.tilted;
      if (depth.every((d) => d > OVERLAP)) {
        if (verify && !reallyOverlaps(a, b)) continue;
        let side: AxisKey = '+x';
        let push = Infinity;
        for (const k of KEYS) {
          const plus = a.box.max[k] - b.box.min[k];
          const minus = b.box.max[k] - a.box.min[k];
          if (plus < push) [side, push] = [`+${k}`, plus];
          if (minus < push) [side, push] = [`-${k}`, minus];
        }
        offer({ side, nodeId: b.nodeId, gap: -push, patch: a.box.clone().intersect(b.box), tilted });
        continue;
      }
      for (const k of KEYS) {
        if (!facing(a.box, b.box, k)) continue;
        const plus = b.box.min[k] - a.box.max[k];
        const minus = a.box.min[k] - b.box.max[k];
        if (plus > -OVERLAP && plus <= reach) offer({ side: `+${k}`, nodeId: b.nodeId, gap: Math.abs(plus) < CONTACT_TOLERANCE ? 0 : plus, patch: patchOf(a.box, b.box, `+${k}`), tilted });
        if (minus > -OVERLAP && minus <= reach) offer({ side: `-${k}`, nodeId: b.nodeId, gap: Math.abs(minus) < CONTACT_TOLERANCE ? 0 : minus, patch: patchOf(a.box, b.box, `-${k}`), tilted });
      }
    }
  }
  return SIDES.flatMap((s) => best.get(s) ?? []);
}

export const touches = (n: Neighbor) => Math.abs(n.gap) <= CONTACT_TOLERANCE;

/** moving を axis の向きへ動かしたとき、最初に当たる部品と、そこまでの距離。 */
export function travelToContact(moving: PartBox[], others: PartBox[], axis: AxisKey): { distance: number; nodeId: string } | null {
  const k = axis[1] as 'x' | 'y' | 'z';
  let best: { distance: number; nodeId: string } | null = null;
  for (const a of moving)
    for (const b of others) {
      const d = axis[0] === '+' ? b.box.min[k] - a.box.max[k] : a.box.min[k] - b.box.max[k];
      if (d < -OVERLAP || (best && d >= best.distance) || !facing(a.box, b.box, k)) continue;
      best = { distance: Math.max(0, d), nodeId: b.nodeId };
    }
  return best;
}

export interface Snap {
  delta: number;
  /** contact は面が触れる位置、align は面や中心がそろう位置 */
  kind: 'contact' | 'align';
  nodeId: string;
}

/** 部品ごとの外形にまとめる。 */
export function mergeByNode(boxes: PartBox[]): PartBox[] {
  const map = new Map<string, PartBox>();
  for (const b of boxes) {
    const cur = map.get(b.nodeId);
    if (cur) cur.box.union(b.box);
    else map.set(b.nodeId, { nodeId: b.nodeId, box: b.box.clone(), tilted: b.tilted });
  }
  return [...map.values()];
}

/** 部品どうしの組み合わせがこれを超えたら、動かす側を1つの外形にまとめて計算する。 */
const MAX_PAIRS = 300_000;

/**
 * k 方向に delta だけ動かしたとき、近くの面に吸い付く移動量を探す。無ければ null。
 * target はほかの方向への移動を済ませた外形、whole は target 全体をまとめた外形。
 */
export function findSnap(target: PartBox[], whole: Box3, others: PartBox[], parts: PartBox[], k: 'x' | 'y' | 'z', delta: number, threshold: number): Snap | null {
  let best: Snap | null = null;
  const offer = (d: number, kind: Snap['kind'], nodeId: string) => {
    if (Math.abs(d - delta) <= threshold && (!best || Math.abs(d - delta) < Math.abs(best.delta - delta))) best = { delta: d, kind, nodeId };
  };
  const list = target.length * others.length > MAX_PAIRS ? [{ box: whole }] : target;
  for (const b of others)
    for (const a of list) {
      if (!facing(a.box, b.box, k)) continue;
      offer(b.box.min[k] - a.box.max[k], 'contact', b.nodeId);
      offer(b.box.max[k] - a.box.min[k], 'contact', b.nodeId);
    }
  if (best) return best;
  const near = whole.clone().expandByScalar(5);
  near.min[k] += delta;
  near.max[k] += delta;
  for (const { nodeId, box } of parts) {
    if (nodeId === FLOOR_ID || !box.intersectsBox(near)) continue;
    offer(box.min[k] - whole.min[k], 'align', nodeId);
    offer(box.max[k] - whole.max[k], 'align', nodeId);
    offer((box.min[k] + box.max[k] - whole.min[k] - whole.max[k]) / 2, 'align', nodeId);
  }
  return best;
}
