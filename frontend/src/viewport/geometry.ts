// 部品の形状に使う立体。角を少し落として、光の当たり方で形が分かるようにする。
import { BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, Shape } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const SMOOTH = Math.cos(0.45);

/** 断面 [半径, 高さ] を Z 軸まわりに1回転させた立体。断面は下の中心から外側を通って上の中心へ並べる。 */
export class RevolvedGeometry extends BufferGeometry {
  constructor(profile: [number, number][], segments = 40) {
    super();
    const pos: number[] = [];
    const nor: number[] = [];
    const index: number[] = [];
    const lines = profile.slice(1).flatMap(([r1, z1], i) => {
      const [r0, z0] = profile[i];
      const len = Math.hypot(r1 - r0, z1 - z0);
      return len < 1e-9 ? [] : [{ r0, z0, r1, z1, n: [(z1 - z0) / len, (r0 - r1) / len] as const }];
    });
    // 折れ角が小さいところは、なめらかな曲面として陰影を付ける
    const blend = (a: (typeof lines)[number], b: (typeof lines)[number] | undefined) => {
      if (!b || a.n[0] * b.n[0] + a.n[1] * b.n[1] < SMOOTH) return a.n;
      const [x, y] = [a.n[0] + b.n[0], a.n[1] + b.n[1]];
      const len = Math.hypot(x, y);
      return [x / len, y / len] as const;
    };
    for (const [i, line] of lines.entries()) {
      const { r0, z0, r1, z1 } = line;
      const [m0, m1] = [blend(line, lines[i - 1]), blend(line, lines[i + 1])];
      const start = pos.length / 3;
      for (let s = 0; s <= segments; s++) {
        const a = (s / segments) * Math.PI * 2;
        const [c, d] = [Math.cos(a), Math.sin(a)];
        pos.push(r0 * c, r0 * d, z0, r1 * c, r1 * d, z1);
        nor.push(m0[0] * c, m0[0] * d, m0[1], m1[0] * c, m1[0] * d, m1[1]);
      }
      for (let s = 0; s < segments; s++) {
        const k = start + s * 2;
        if (r0 > 1e-9) index.push(k, k + 2, k + 1);
        if (r1 > 1e-9) index.push(k + 1, k + 2, k + 3);
      }
    }
    this.setAttribute('position', new Float32BufferAttribute(pos, 3));
    this.setAttribute('normal', new Float32BufferAttribute(nor, 3));
    this.setIndex(index);
  }
}

/** 角を落とした円柱の断面（中心が原点）。 */
export function rodProfile(r: number, h: number, bevel = Math.min(2, r * 0.12, h * 0.2)): [number, number][] {
  const z = h / 2;
  return [
    [0, -z],
    [r - bevel, -z],
    [r, -z + bevel],
    [r, z - bevel],
    [r - bevel, z],
    [0, z],
  ];
}

/** 両端が半球の棒の断面（中心が原点、長さは球を含まない）。 */
export function capsuleProfile(r: number, length: number): [number, number][] {
  const arc = (from: number, z: number) =>
    Array.from({ length: 7 }, (_, i): [number, number] => {
      const a = from + (i / 6) * (Math.PI / 2);
      return [Math.max(0, r * Math.cos(a)), z + r * Math.sin(a)];
    });
  return [...arc(-Math.PI / 2, -length / 2), ...arc(0, length / 2)];
}

export class BevelBoxGeometry extends RoundedBoxGeometry {
  constructor(x: number, y: number, z: number, radius?: number) {
    const least = Math.min(x, y, z);
    super(x, y, z, 2, Math.min(radius ?? Math.min(3, least * 0.08), least * 0.49));
  }
}

/** 輪郭 [X, Z] を Y 方向へ厚み depth だけ押し出した立体。Y の中心が原点。 */
export class PlateGeometry extends ExtrudeGeometry {
  constructor(outline: [number, number][], depth: number, bevel = 0) {
    const shape = new Shape();
    outline.forEach(([x, z], i) => (i ? shape.lineTo(x, z) : shape.moveTo(x, z)));
    shape.closePath();
    super(shape, { depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2 });
    this.translate(0, 0, -(depth - bevel * 2) / 2);
    this.rotateX(Math.PI / 2);
  }
}

/** 半径の違う2つの円をつないだ輪郭。円の中心は (0, 0) と (length, 0)。 */
export function linkOutline(r1: number, r2: number, length: number): [number, number][] {
  const seg = 14;
  const a = Math.acos(Math.max(-1, Math.min(1, (r1 - r2) / length)));
  const arc = (cx: number, r: number, from: number, to: number) =>
    Array.from({ length: seg + 1 }, (_, i): [number, number] => {
      const t = from + ((to - from) * i) / seg;
      return [cx + r * Math.cos(t), r * Math.sin(t)];
    });
  return [...arc(length, r2, -a, a), ...arc(0, r1, a, 2 * Math.PI - a)];
}
