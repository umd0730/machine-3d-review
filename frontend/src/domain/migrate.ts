// 旧形式（version 1、Yが上）の文書を、Zが上の座標系へ換算する。見た目の位置と動きは変えない。
import { Matrix4, Vector3 } from 'three';
import { matrixToTransform, nearestAxis, axisVector, transformMatrix } from './pose';
import { nodeMap } from './tree';
import type { ProjectDoc, SceneNode, Vec3 } from './types';

/** Yが上 → Zが上：(x, y, z) → (x, −z, y) */
export const Y_UP_TO_Z_UP = new Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
/** エアシリンダは、伸びる向きを +Z から +X に変えた：(x, y, z) → (z, x, y) */
const CYLINDER = new Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1);

/** 旧形式の部品の座標系から、新しい部品の座標系への変換。 */
function localBasis(n: SceneNode, doc: ProjectDoc): Matrix4 {
  if (n.kind === 'airCylinder') return CYLINDER;
  if (n.kind === 'importRoot' || n.kind === 'importPart') {
    // GLB は読込時に形状を換算するようになった。ほかの形式はファイルの座標のまま
    const format = doc.assets.find((a) => a.file === n.params.assetFile)?.format;
    return format === 'glb' || format === 'gltf' ? Y_UP_TO_Z_UP : new Matrix4();
  }
  return Y_UP_TO_Z_UP;
}

const round = (v: number) => Math.round(v * 1000) / 1000 + 0;
const apply = (v: Vec3, m: Matrix4): Vec3 => new Vector3(...v).applyMatrix4(m).toArray().map(round) as Vec3;

export function migrateToZUp(doc: ProjectDoc): void {
  const nodes = nodeMap(doc.nodes);
  const bases = new Map(doc.nodes.map((n) => [n.id, localBasis(n, doc)]));
  const basis = (id: string | null) => (id && bases.get(id)) || Y_UP_TO_Z_UP;
  for (const n of nodes.values()) n.transform = matrixToTransform(basis(n.parentId).clone().multiply(transformMatrix(n.transform)).multiply(basis(n.id).clone().invert()));
  for (const a of doc.scenario.actions) {
    if (!a.nodeId) continue;
    a.axis = nearestAxis(axisVector(a.axis).applyMatrix4(basis(a.nodeId))) ?? a.axis;
    a.pivot = apply(a.pivot, basis(a.nodeId));
  }
  for (const r of doc.reviews) {
    r.anchor.local = apply(r.anchor.local, basis(r.anchor.nodeId));
    r.camera = { position: apply(r.camera.position, Y_UP_TO_Z_UP), target: apply(r.camera.target, Y_UP_TO_Z_UP) };
  }
}
