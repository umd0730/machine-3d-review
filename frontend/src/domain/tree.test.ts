import { describe, expect, it } from 'vitest';
import { createNode } from './factory';
import { colorTargetNodes, groupCandidates } from './tree';
import type { SceneNode } from './types';

const node = (id: string, kind: 'box' | 'group', parentId: string | null = null, locked = false): SceneNode => ({ ...createNode(kind, { id, name: id, parentId }), locked });

describe('colorTargetNodes', () => {
  const nodes = [node('g', 'group'), node('a', 'box', 'g'), node('sub', 'group', 'g'), node('b', 'box', 'sub'), node('locked', 'box', 'g', true), node('c', 'box'), node('d', 'box', 'c')];
  const run = (ids: string[]) => {
    const r = colorTargetNodes(nodes, ids, (n) => n.kind !== 'group');
    return [r.targets.map((n) => n.id), r.lockedCount];
  };
  it('グループは中の部品を対象にし、ロック中の部品を除く', () => expect(run(['g'])).toEqual([['a', 'b'], 1]));
  it('形状を持つ部品は自身だけを対象にする', () => expect(run(['c'])).toEqual([['c'], 0]));
  it('グループと中の部品を同時に選んでも重複しない', () => expect(run(['g', 'a', 'c'])).toEqual([['a', 'b', 'c'], 1]));
  it('ロック中の部品だけなら対象なし', () => expect(run(['locked'])).toEqual([[], 1]));
});

describe('groupCandidates', () => {
  const nodes = [node('g1', 'group'), node('g2', 'group', 'g1'), node('a', 'box', 'g1'), node('b', 'box'), node('g3', 'group')];
  const run = (ids: string[]) => groupCandidates(nodes, ids).map((n) => n.id);
  it('自分自身と、その中のグループは除く', () => expect(run(['g1'])).toEqual(['g3']));
  it('全部がすでに入っているグループは除く', () => expect(run(['a'])).toEqual(['g2', 'g3']));
  it('一部だけ入っているグループは候補に残す', () => expect(run(['a', 'b'])).toEqual(['g1', 'g2', 'g3']));
});
