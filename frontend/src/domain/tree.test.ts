import { describe, expect, it } from 'vitest';
import { createNode } from './factory';
import { colorTargetNodes, groupCandidates, pickInner, pickTarget } from './tree';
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

describe('3Dでの取込CADの選択', () => {
  const cad = (id: string, parentId: string | null, assetFile = 'a.step') =>
    createNode(parentId ? 'importPart' : 'importRoot', { id, name: id, parentId, params: { assetFile, sourcePath: id } });
  // file > assy > (plate, sub > (bolt, nut))。assy はファイル直下に1つだけ
  const nodes = [
    node('g', 'group'),
    { ...cad('file', null), parentId: 'g' },
    cad('assy', 'file'),
    cad('plate', 'assy'),
    cad('sub', 'assy'),
    cad('bolt', 'sub'),
    cad('nut', 'sub'),
    cad('other', null, 'b.step'),
    cad('pin', 'other', 'b.step'),
    cad('moved', 'pin'),
    node('box', 'box', 'g'),
  ];
  const click = (id: string, selection: string[] = []) => pickTarget(nodes, id, selection);
  const inner = (id: string, selection: string[]) => pickInner(nodes, id, selection);

  it('末端の部品をクリックしても組立全体を選ぶ', () => {
    expect(click('bolt')).toBe('file');
    expect(click('bolt', ['file'])).toBe('file');
    expect(click('bolt', ['other', 'box'])).toBe('file');
  });
  it('取り込んだ部品でなければ、クリックした部品を選ぶ', () => expect(click('box', ['g'])).toBe('box'));
  it('ダブルクリックで1段ずつ内側を選び、中身が1つだけの段は飛ばす', () => {
    expect(inner('bolt', ['file'])).toBe('sub');
    expect(inner('bolt', ['sub'])).toBe('bolt');
    expect(inner('bolt', ['bolt'])).toBe('bolt');
    expect(inner('box', ['box'])).toBe('box');
  });
  it('組立の中を選んでいるときは、同じ段の部品を選ぶ', () => {
    expect(click('bolt', ['plate'])).toBe('sub');
    expect(click('nut', ['bolt'])).toBe('nut');
    expect(click('plate', ['bolt'])).toBe('plate');
    expect(click('pin', ['bolt'])).toBe('other');
  });
  it('別のファイルの部品に付け替えた部品は、相手の組立に含めない', () => expect(click('moved', ['pin'])).toBe('moved'));
});
