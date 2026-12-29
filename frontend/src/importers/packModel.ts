// 読み込んだモデルを、Worker から画面側へ写しを作らずに渡すための形にする。
import { toGeometry } from './geometry';
import type { ImportedModel, ImportedPart } from './loadModel';
import type { MeshArrays } from './meshArrays';

interface PackedMesh {
  position: Float32Array;
  normal: Float32Array;
  index: MeshArrays['index'];
  color: string | null;
}
type PackedPart = Omit<ImportedPart, 'meshes' | 'children'> & { meshes: PackedMesh[]; children: PackedPart[] };
export type PackedModel = Omit<ImportedModel, 'root' | 'parts' | 'partCount'> & { root: PackedPart };

/** transfer に入れた配列は、渡した後は使えなくなる。 */
export function packModel({ root, triangleCount, invalidTriangles }: ImportedModel): { packed: PackedModel; transfer: ArrayBuffer[] } {
  const transfer = new Set<ArrayBuffer>();
  const pack = (part: ImportedPart): PackedPart => ({
    ...part,
    meshes: part.meshes.map(({ geometry, color }) => {
      const position = geometry.attributes.position.array as Float32Array;
      const normal = geometry.attributes.normal.array as Float32Array;
      const index = (geometry.index?.array ?? null) as MeshArrays['index'];
      for (const a of [position, normal, index]) if (a) transfer.add(a.buffer as ArrayBuffer);
      return { position, normal, index, color };
    }),
    children: part.children.map(pack),
  });
  return { packed: { root: pack(root), triangleCount, invalidTriangles }, transfer: [...transfer] };
}

export function unpackModel({ root: packedRoot, triangleCount, invalidTriangles }: PackedModel): ImportedModel {
  const parts = new Map<string, ImportedPart>();
  const unpack = (p: PackedPart): ImportedPart => {
    const part: ImportedPart = {
      ...p,
      meshes: p.meshes.map((m) => ({ geometry: toGeometry(m.position, m.normal, m.index), color: m.color })),
      children: p.children.map(unpack),
    };
    parts.set(part.path, part);
    return part;
  };
  const root = unpack(packedRoot);
  return { root, parts, partCount: parts.size, triangleCount, invalidTriangles };
}
