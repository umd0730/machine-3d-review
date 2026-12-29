// 三角形の配列と、three.js の形状の変換。
import { BufferAttribute, BufferGeometry, InterleavedBufferAttribute } from 'three';
import type { MeshArrays } from './meshArrays';

/** 表示に使う位置・法線・頂点番号だけを、書き換えられる配列に写す。色や UV は使わないため持たない。 */
export function copyArrays(g: BufferGeometry): MeshArrays {
  const { position, normal } = g.attributes;
  return {
    position: copyVectors(position),
    normal: normal ? copyVectors(normal) : null,
    index: g.index ? (g.index.array.slice() as Uint32Array | Uint16Array) : null,
  };
}

function copyVectors(a: BufferAttribute | InterleavedBufferAttribute): Float32Array {
  if (a instanceof BufferAttribute && a.itemSize === 3 && a.array instanceof Float32Array) return a.array.slice();
  const out = new Float32Array(a.count * 3);
  if (a instanceof InterleavedBufferAttribute && a.data.array instanceof Float32Array) {
    // 位置と法線を交互に並べたデータ
    const { array, stride } = a.data;
    for (let i = 0, from = a.offset; i < out.length; i += 3, from += stride) {
      out[i] = array[from];
      out[i + 1] = array[from + 1];
      out[i + 2] = array[from + 2];
    }
    return out;
  }
  // 整数で書かれた座標
  for (let i = 0; i < a.count; i++) {
    out[i * 3] = a.getX(i);
    out[i * 3 + 1] = a.getY(i);
    out[i * 3 + 2] = a.getZ(i);
  }
  return out;
}

export function toGeometry(position: Float32Array, normal: Float32Array, index: MeshArrays['index']): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('normal', new BufferAttribute(normal, 3));
  if (index) g.setIndex(new BufferAttribute(index, 1));
  return g;
}
