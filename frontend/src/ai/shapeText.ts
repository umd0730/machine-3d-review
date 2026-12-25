// 取込CADの形状を、AI が読み書きできるテキスト（OBJ、mm、部品の座標系）に変換する。
import type { ImportedModel, ImportedPart } from '../importers/loadModel';
import type { SceneNode, Vec3 } from '../domain/types';

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

/** 部品の形状を引く関数。読み込めていない部品は null。 */
export type PartLookup = (node: SceneNode) => ImportedPart | null;

export function partLookup(models: Record<string, ImportedModel | undefined>): PartLookup {
  return (n) => (n.kind === 'importRoot' || n.kind === 'importPart' ? (models[n.params.assetFile]?.parts.get(n.params.sourcePath) ?? null) : null);
}

/** 部品自身の形状（子部品を除く）の外形。頂点に数値でない値があれば null。 */
export function partBounds(part: ImportedPart | null): Bounds | null {
  if (!part || part.meshes.length === 0) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const m of part.meshes) {
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = [p.getX(i), p.getY(i), p.getZ(i)];
      for (let k = 0; k < 3; k++) {
        if (!Number.isFinite(v[k])) return null;
        min[k] = Math.min(min[k], v[k]);
        max[k] = Math.max(max[k], v[k]);
      }
    }
  }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

export const boundsSize = (b: Bounds): Vec3 => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];

const round = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};

export interface ShapeText {
  text: string;
  partCount: number;
  triangleCount: number;
}

/** 指定した部品の形状を1つの OBJ テキストにまとめる。オブジェクト名は部品の id。 */
export function buildShapeText(nodes: SceneNode[], lookup: PartLookup): ShapeText | null {
  const lines: string[] = [];
  let offset = 1;
  let partCount = 0;
  let triangleCount = 0;
  for (const node of nodes) {
    const part = lookup(node);
    if (!part || part.meshes.length === 0) continue;
    const verts: string[] = [];
    const index = new Map<string, number>(); // 同じ位置の頂点を1つにまとめ、文字数を減らす
    const faces: string[] = [];
    for (const { geometry: g } of part.meshes) {
      const p = g.attributes.position;
      const count = g.index ? g.index.count : p.count;
      const at = (i: number) => {
        const vi = g.index ? g.index.getX(i) : i;
        const key = `${round(p.getX(vi))} ${round(p.getY(vi))} ${round(p.getZ(vi))}`;
        let id = index.get(key);
        if (id === undefined) {
          id = verts.length + offset;
          index.set(key, id);
          verts.push(`v ${key}`);
        }
        return id;
      };
      for (let i = 0; i + 2 < count; i += 3) {
        const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
        if (a !== b && b !== c && c !== a) faces.push(`f ${a} ${b} ${c}`);
      }
    }
    if (faces.length === 0) continue;
    lines.push(`# ${node.name.replace(/\s+/g, ' ')}`, `o ${node.id}`, ...verts, ...faces);
    offset += verts.length;
    partCount++;
    triangleCount += faces.length;
  }
  if (partCount === 0) return null;
  return {
    text: ['# Machine Review の形状データ（OBJ形式、単位mm、Zが上、部品ごとの座標系）', ...lines, ''].join('\n'),
    partCount,
    triangleCount,
  };
}
