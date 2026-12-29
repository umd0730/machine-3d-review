// STEP 読込部品（WASM）の結果を、画面で使う形状に仕上げる。Worker の中で行い、画面を止めない。
import { Color } from 'three';
import { collapseInvalidTriangles, repairShading, triangleCount, type MeshArrays } from '../meshArrays';

type Rgb = [number, number, number];

/** 読込部品が返す部品の階層。meshes は形状の番号。 */
export interface StepNode {
  name: string;
  meshes: number[];
  children: StepNode[];
}

/** 読込部品が返す1つの立体・シェル。 */
export interface RawStepMesh {
  /** 部品の中での並び順（0 立体、1 シェル、2 ばらの面） */
  kind: number;
  name: string;
  color?: Rgb;
  position: Float32Array;
  normal: Float32Array;
  index: Uint32Array;
  /** 面ごとの三角形の範囲（先頭と、末尾の次） */
  faceRanges?: Uint32Array;
  /** 面ごとの色。色の指定がない面は負の値 */
  faceColors?: Float64Array;
}

export interface StepShape {
  kind: number;
  name: string;
  color: string | null;
  triangles: number;
  /** 座標が壊れていて除いた三角形の数 */
  invalid: number;
  position: Float32Array;
  normal: Float32Array;
  /** 色ごとの三角形。頂点は共有する */
  groups: { color: string | null; index: Uint32Array | Uint16Array }[];
}

export interface StepModel {
  root: StepNode;
  shapes: StepShape[];
}

const toHex = (r: number, g: number, b: number) => `#${new Color(r, g, b).getHexString()}`;

export function finishShape(raw: RawStepMesh, unitScale: number): StepShape {
  const { kind, name, position } = raw;
  if (unitScale !== 1) for (let i = 0; i < position.length; i++) position[i] *= unitScale;
  const m: MeshArrays = { position, normal: raw.normal, index: raw.index };
  const invalid = collapseInvalidTriangles(m);
  repairShading(m);
  const color = raw.color ? toHex(...raw.color) : null;
  const groups = splitByFaceColor(m.index as Uint32Array, raw, color).map((g) => ({
    color: g.color,
    index: m.position.length / 3 > 65535 ? g.index : new Uint16Array(g.index),
  }));
  return { kind, name, color, triangles: triangleCount({ ...m, index: raw.index }) - invalid, invalid, position: m.position, normal: m.normal!, groups };
}

/** 面ごとに色が違う形状の三角形を、色ごとに分ける。色指定のない面の色は baseColor。 */
function splitByFaceColor(index: Uint32Array, { faceRanges, faceColors }: RawStepMesh, baseColor: string | null) {
  if (!faceRanges || !faceColors) return [{ color: baseColor, index }];
  // 三角形の順に、色の番号を付ける。面は同じ色が続くことが多い
  const colors = new Map<string | null, number>();
  const sizes: number[] = [];
  const colorOf = new Uint32Array(index.length / 3);
  const idOf = (color: string | null) => {
    let id = colors.get(color);
    if (id === undefined) {
      colors.set(color, (id = sizes.length));
      sizes.push(0);
    }
    return id;
  };
  let done = 0;
  const assign = (color: string | null, from: number, to: number) => {
    if (to <= from) return;
    const id = idOf(color);
    colorOf.fill(id, from, to);
    sizes[id] += to - from;
    done = to;
  };
  for (let f = 0; f * 2 < faceRanges.length; f++) {
    const [r, g, b] = faceColors.subarray(f * 3);
    assign(baseColor, done, Math.min(faceRanges[f * 2], colorOf.length));
    assign(r < 0 ? baseColor : toHex(r, g, b), faceRanges[f * 2], Math.min(faceRanges[f * 2 + 1], colorOf.length));
  }
  assign(baseColor, done, colorOf.length);
  const out = [...colors.keys()].map((color, id) => ({ color, index: new Uint32Array(sizes[id] * 3) }));
  const filled = new Uint32Array(sizes.length);
  for (let t = 0; t < colorOf.length; t++) {
    const id = colorOf[t];
    const to = filled[id]++ * 3;
    const g = out[id].index;
    g[to] = index[t * 3];
    g[to + 1] = index[t * 3 + 1];
    g[to + 2] = index[t * 3 + 2];
  }
  return out;
}

/**
 * 組に分けて読んだ結果を合わせる。階層と形状の数はどの組も同じで、形状の中身は担当した組だけが持つ。
 * 食い違えば例外にする（呼び出し側は、分けずに読み直す）。
 */
export function mergeStep(parts: StepModel[]): StepModel {
  const [first, ...rest] = parts;
  if (rest.length === 0) return first;
  const layout = JSON.stringify(first.root);
  for (const p of rest) if (p.shapes.length !== first.shapes.length || JSON.stringify(p.root) !== layout) throw new Error('組によって部品の階層が違います');
  const shapes = first.shapes.map((_, i) => {
    const same = parts.map((p) => p.shapes[i]);
    const filled = same.filter((s) => s.position.length || s.invalid);
    if (filled.length > 1) throw new Error('同じ形状を複数の組が読みました');
    // どの組でも空の形状：担当しない組では立体がシェルとして返るため、立体とした組を優先する
    return filled[0] ?? same.reduce((a, b) => (b.kind < a.kind ? b : a));
  });
  return { root: first.root, shapes };
}
