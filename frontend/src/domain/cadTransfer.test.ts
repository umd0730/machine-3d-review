import { beforeEach, describe, expect, it } from 'vitest';
import { transferToCad } from '../app/operations';
import { useDocument } from '../store/documentStore';
import { assignParts, cadSources, pickParts, suggestTargets } from './cadTransfer';
import { createNode } from './factory';
import { buildPoseIndex, frameWorldMatrix } from './pose';
import { createSampleProject } from './sample';
import { computeSchedule } from './schedule';
import { nodeMap } from './tree';
import type { ProjectDoc, SceneNode } from './types';

const S = () => useDocument.getState();

/** サンプル装置に、CADの部品を加える。 */
function withCad(names: string[]): { doc: ProjectDoc; parts: SceneNode[] } {
  const doc = structuredClone(createSampleProject());
  const root = { ...createNode('importRoot'), name: 'unit.step' };
  const parts = names.map((name) => ({ ...createNode('importPart'), name, parentId: root.id }));
  doc.nodes.push(root, ...parts);
  return { doc, parts };
}

describe('CAD部品ごとの、入れ替える部品', () => {
  const suggested = { a: 'cad1', b: 'cad1', c: 'cad2' };
  const all = () => true;

  it('選んでいない間は候補を使い、1つのCAD部品に複数の部品を割り当てられる', () => {
    expect(assignParts(['cad1', 'cad2', 'cad3'], {}, suggested, all)).toEqual({ cad1: ['a', 'b'], cad2: ['c'], cad3: [] });
    // なくなった部品・差し替え終えた部品は除く
    expect(assignParts(['cad1'], {}, suggested, (id) => id !== 'a')).toEqual({ cad1: ['b'] });
  });

  it('利用者が選んだ内容を候補より優先し、同じ部品を2つのCAD部品に割り当てない', () => {
    const picks = pickParts({}, 'cad2', ['c', 'a']);
    expect(assignParts(['cad1', 'cad2'], picks, suggested, all)).toEqual({ cad1: ['b'], cad2: ['c', 'a'] });
    const moved = pickParts(picks, 'cad3', ['a']);
    expect(assignParts(['cad1', 'cad2', 'cad3'], moved, suggested, all)).toEqual({ cad1: ['b'], cad2: ['c'], cad3: ['a'] });
    // すべて外したCAD部品には、候補を戻さない
    expect(assignParts(['cad1'], pickParts({}, 'cad1', []), suggested, all)).toEqual({ cad1: [] });
  });
});

describe('仮部品からCAD部品への差し替え', () => {
  let parts: SceneNode[];
  beforeEach(() => {
    const made = withCad(['BASE_FRAME', 'PUSH_CYLINDER_CDQ2', 'WORK_DUMMY']);
    parts = made.parts;
    S().load(made.doc, { filePath: null, workspaceId: '', markSaved: true });
  });

  it('動きか指摘の付いた構想の部品だけを対象にする', () => {
    const sources = cadSources(S().doc);
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources) {
      expect(s.actions + s.reviews).toBeGreaterThan(0);
      expect(S().doc.nodes.find((n) => n.id === s.id)!.kind).not.toMatch(/^import/);
    }
  });

  it('名前から候補を選ぶ。搬送はワークへ移し、ほかは同じCADの部品を2つの移し先にしない', () => {
    const { doc } = S();
    const found = suggestTargets(doc, cadSources(doc), () => null);
    const kindOf = (id: string) => doc.nodes.find((n) => n.id === id)!.kind;
    const conveyor = cadSources(doc).find((s) => kindOf(s.id) === 'conveyor')!;
    expect(found[conveyor.id]).toBe(parts[2].id);
    const to = Object.keys(found).flatMap((id) => (id === conveyor.id ? [] : [found[id]]));
    expect(new Set(to).size).toBe(to.length);
    const cylinder = cadSources(doc).find((s) => doc.nodes.find((n) => n.id === s.id)!.kind === 'airCylinder' && found[s.id]);
    expect(cylinder && found[cylinder.id]).toBe(parts[1].id);
  });

  it('シリンダの出し入れは、本体ではなくロッド側へ移す', () => {
    const { doc, parts: p } = withCad(['PUSHER_CYL_BODY_D32_ST260', 'PUSHER_ROD_PAD']);
    const cylinders = cadSources(doc).filter((s) => s.actions && doc.nodes.find((n) => n.id === s.id)!.kind === 'airCylinder');
    expect(Object.values(suggestTargets(doc, cylinders.slice(0, 1), () => null))).toEqual([p[1].id]);
  });

  it('手がかりのない名前では候補を出さない', () => {
    const { doc } = withCad(['PART_001', 'X-22']);
    expect(suggestTargets(doc, cadSources(doc), () => null)).toEqual({});
  });

  it('動きと指摘を移して構想の部品を隠し、1回の「元に戻す」で元の状態に戻る', () => {
    const before = S().doc;
    const pairs = cadSources(before).map((s, i) => ({ from: s.id, to: parts[i % parts.length].id }));
    const res = transferToCad(pairs);
    expect(res.actions + res.reviews).toBeGreaterThan(0);
    expect(cadSources(S().doc)).toEqual([]);
    expect(pairs.every((p) => !S().doc.nodes.find((n) => n.id === p.from)!.visible)).toBe(true);
    // 移し先のCADは隠さない
    expect(parts.every((p) => S().doc.nodes.find((n) => n.id === p.id)!.visible)).toBe(true);
    S().undo();
    expect(S().doc).toEqual(before);
  });

  it('搬送と運ばれるワークを同じCADの部品へ移すと、順番によらず、その部品が1回だけ動く', () => {
    const { doc } = S();
    const conveyor = doc.nodes.find((n) => n.kind === 'conveyor')!;
    const action = doc.scenario.actions.find((a) => a.nodeId === conveyor.id)!;
    const work = action.carry[0];
    for (const from of [[conveyor.id, work], [work, conveyor.id]]) {
      S().load(doc, { filePath: null, workspaceId: '', markSaved: true });
      transferToCad(from.map((id) => ({ from: id, to: parts[2].id })));
      expect(S().doc.scenario.actions.find((a) => a.id === action.id)).toMatchObject({ nodeId: parts[2].id, carry: [] });
      expect(cadSources(S().doc).some((s) => from.includes(s.id))).toBe(false);
    }
  });

  it('動きのない架台だけを差し替えても架台は隠れ、載っていた部品は位置も動きも変わらずに残る', () => {
    const before = S().doc;
    const onFrame = before.nodes.filter((n) => n.parentId === 'frame');
    expect(onFrame.length).toBeGreaterThan(1);
    const worlds = (doc: ProjectDoc, t: number) => {
      const index = buildPoseIndex(computeSchedule(doc), doc.nodes);
      return new Map(doc.nodes.map((n) => [n.id, frameWorldMatrix(nodeMap(doc.nodes), n.id, index, t).elements]));
    };
    const res = transferToCad([{ from: 'frame', to: parts[0].id }]);
    const { doc } = S();
    expect(res).toMatchObject({ actions: 0, released: onFrame.length, kept: 0 });
    expect(doc.nodes.filter((n) => !n.visible).map((n) => n.id)).toEqual(['frame']);
    for (const n of onFrame) expect(doc.nodes.find((x) => x.id === n.id)!.parentId).toBeNull();
    for (const t of [0, 1, 2.2]) {
      const [a, b] = [worlds(before, t), worlds(doc, t)];
      for (const [id, m] of a) m.forEach((v, k) => expect(b.get(id)![k]).toBeCloseTo(v, 2));
    }
    S().undo();
    expect(S().doc).toEqual(before);
  });

  it('動く部品に載っていた部品は、動きを引き継いだCAD部品に付ける。親子をまとめて差し替えても隠れたままにしない', () => {
    const doc = structuredClone(S().doc);
    const box = (id: string, parentId: string | null) => ({ ...createNode('box'), id, name: id, parentId });
    doc.nodes.push(box('pad', 'pusher'), box('base', null), box('mid', 'base'), box('top', 'mid'));
    S().load(doc, { filePath: null, workspaceId: '', markSaved: true });
    transferToCad([
      { from: 'pusher', to: parts[1].id },
      { from: 'mid', to: parts[0].id },
      { from: 'base', to: parts[0].id },
    ]);
    const at = (id: string) => S().doc.nodes.find((n) => n.id === id)!;
    expect(at('pad')).toMatchObject({ parentId: parts[1].id, visible: true });
    expect(at('top')).toMatchObject({ parentId: null, visible: true });
    expect(['pusher', 'base', 'mid'].map((id) => at(id).visible)).toEqual([false, false, false]);
  });

  it('グループは中身ごと隠し、動き・指摘の付いた中身だけを残す', () => {
    const doc = structuredClone(S().doc);
    const group = { ...createNode('group'), id: 'g', name: 'g' };
    doc.nodes.push(group, { ...createNode('box'), id: 'plain', parentId: 'g' });
    doc.nodes.find((n) => n.id === 'pusher')!.parentId = 'g';
    S().load(doc, { filePath: null, workspaceId: '', markSaved: true });
    transferToCad([{ from: 'g', to: parts[0].id }]);
    const at = (id: string) => S().doc.nodes.find((n) => n.id === id)!;
    expect(at('g').visible).toBe(false);
    expect(at('plain').parentId).toBe('g');
    expect(at('pusher')).toMatchObject({ parentId: null, visible: true });
  });
});
