import { BoxGeometry, CylinderGeometry, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { findSnap, floorBox, FLOOR_ID, mergeByNode, neighborsOf, partBoxes, shiftToOverlap, sortByDistance, touches, travelToContact } from './contact';
import { createNode } from './factory';
import type { Solid } from './interference';
import { nodeMap } from './tree';
import type { SceneNode, Vec3 } from './types';

const nodes = new Map<string, SceneNode>();
/** 中心を pos に置いた直方体。 */
function part(id: string, size: Vec3, pos: Vec3, rotation: Vec3 = [0, 0, 0]) {
  const n = createNode('box', { id, transform: { position: pos, rotation } });
  nodes.set(id, n);
  const solid: Solid = { nodeId: id, geometry: new BoxGeometry(...size), offset: new Matrix4(), moving: true };
  return partBoxes([solid], nodeMap([...nodes.values()]), new Map(), 0);
}

describe('近い順の並び', () => {
  it('対象の部品を先頭に、外形の近い順に並べ、形のない部品は子の距離か末尾にする', () => {
    const target = part('t', [100, 100, 100], [0, 0, 50]);
    const near = part('near', [100, 100, 100], [160, 0, 50]);
    const far = part('far', [100, 100, 100], [500, 0, 50]);
    const list = [createNode('group', { id: 'empty' }), createNode('group', { id: 'g' }), { ...nodes.get('far')!, parentId: 'g' }, nodes.get('near')!, nodes.get('t')!];
    const sorted = sortByDistance(list, [...target, ...near, ...far], [target[0].box], new Set(['t']));
    expect(sorted.map((x) => [x.node.id, x.distance])).toEqual([
      ['t', 0],
      ['near', 60],
      ['g', 400],
      ['far', 400],
      ['empty', null],
    ]);
  });

  it('基準がなければ、元の順のまま距離を出さない', () => {
    const list = [nodes.get('far')!, nodes.get('near')!];
    expect(sortByDistance(list, [], [], new Set()).map((x) => [x.node.id, x.distance])).toEqual([
      ['far', null],
      ['near', null],
    ]);
  });
});

describe('まわりとの位置', () => {
  const base = part('base', [400, 400, 100], [0, 0, 50]);
  it('密着・すき間・重なりを方向ごとに求める', () => {
    const work = part('work', [100, 100, 100], [0, 0, 150]);
    const wall = part('wall', [20, 400, 300], [72, 0, 150]);
    const list = neighborsOf(work, [...base, ...wall]);
    expect(list.map((n) => [n.side, n.nodeId, Math.round(n.gap * 10) / 10])).toEqual([['-z', 'base', 0], ['+x', 'wall', 12]]);
    expect(touches(list[0])).toBe(true);
    const sunk = neighborsOf(part('work', [100, 100, 100], [0, 0, 147]), base);
    expect(sunk).toHaveLength(1);
    expect(sunk[0]).toMatchObject({ side: '-z', nodeId: 'base' });
    expect(sunk[0].gap).toBeCloseTo(-3);
  });
  it('床との位置も分かる', () => {
    const n = neighborsOf(part('work', [100, 100, 100], [0, 0, 80]), [floorBox()])[0];
    expect(n).toMatchObject({ side: '-z', nodeId: FLOOR_ID });
    expect(n.gap).toBeCloseTo(30);
  });
  it('横にずれて向かい合っていない部品は数えない', () => {
    expect(neighborsOf(part('work', [100, 100, 100], [300, 0, 150]), base)).toEqual([]);
  });
  it('丸い部品は、外形の角だけが重なっていても重なりとしない', () => {
    const rod = (x: number, y: number) => {
      const solid: Solid = { nodeId: 'r', geometry: new CylinderGeometry(50, 50, 100, 48).rotateX(Math.PI / 2), offset: new Matrix4().makeTranslation(x, y, 0), moving: true };
      nodes.set('r', createNode('cylinder', { id: 'r' }));
      return partBoxes([solid], nodes, new Map(), 0);
    };
    expect(neighborsOf(rod(0, 0), rod(80, 80), { verify: true })).toEqual([]);
    expect(neighborsOf(rod(0, 0), rod(60, 0), { verify: true })[0].gap).toBeCloseTo(-40);
  });
});

describe('動かしたときに当たるまでの距離', () => {
  it('正面にある最も近い部品までの距離を返す', () => {
    const work = part('work', [100, 100, 100], [0, 0, 0]);
    const others = [...part('far', [10, 100, 100], [500, 0, 0]), ...part('near', [10, 100, 100], [255, 0, 0]), ...part('side', [10, 10, 10], [100, 200, 0])];
    const hit = travelToContact(work, others, '+x')!;
    expect(hit.nodeId).toBe('near');
    expect(hit.distance).toBeCloseTo(200);
    expect(travelToContact(work, others, '-x')).toBeNull();
  });
});

describe('面への吸着', () => {
  const work = part('work', [100, 100, 100], [0, 0, 150]);
  const base = part('base', [400, 400, 100], [0, 0, 40]); // 上面 90、work の下面 100
  const snap = (delta: number, k: 'x' | 'z' = 'z') => findSnap(work, work[0].box, base, mergeByNode(base), k, delta, 6);
  it('近づくと面が触れる位置に吸い付き、離れていれば吸い付かない', () => {
    expect(snap(-7)).toMatchObject({ kind: 'contact', nodeId: 'base' });
    expect(snap(-7)!.delta).toBeCloseTo(-10);
    expect(snap(-2)).toBeNull();
  });
  it('触れている部品とは、端や中心をそろえる', () => {
    const seated = work.map((p) => ({ ...p, box: p.box.clone().translate(new Vector3(0, 0, -10)) }));
    const s = findSnap(seated, seated[0].box, base, mergeByNode(base), 'x', 148, 6)!;
    expect(s).toMatchObject({ kind: 'align', nodeId: 'base' });
    expect(s.delta).toBeCloseTo(150);
  });
});

describe('面合わせの横方向の寄せ', () => {
  it.each([
    ['重なっていれば動かさない', [0, 10], [5, 50], 0],
    ['手前にあれば、相手の手前の端にそろえる', [-30, -20], [0, 100], 30],
    ['先にあれば、相手の先の端にそろえる', [120, 140], [0, 100], -40],
    ['相手より大きければ、相手を覆う位置まで寄せる', [-300, -100], [0, 50], 150],
    ['角だけが接していれば寄せる', [-10, 0], [0, 100], 10],
  ] as [string, [number, number], [number, number], number][])('%s', (_n, a, b, want) => {
    expect(shiftToOverlap(a, b)).toBe(want);
  });
});
