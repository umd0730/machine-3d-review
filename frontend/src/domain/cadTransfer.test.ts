import { beforeEach, describe, expect, it } from 'vitest';
import { transferToCad } from '../app/operations';
import { useDocument } from '../store/documentStore';
import { cadSources, suggestTargets } from './cadTransfer';
import { createNode } from './factory';
import { createSampleProject } from './sample';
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
    const res = transferToCad(pairs, []);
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
      transferToCad(from.map((id) => ({ from: id, to: parts[2].id })), []);
      expect(S().doc.scenario.actions.find((a) => a.id === action.id)).toMatchObject({ nodeId: parts[2].id, carry: [] });
      expect(cadSources(S().doc).some((s) => from.includes(s.id))).toBe(false);
    }
  });

  it('1件ずつ移しても、まだ移していない子を持つ部品は隠さない', () => {
    const doc = structuredClone(S().doc);
    const [a, b] = cadSources(doc);
    doc.nodes.find((n) => n.id === a.id)!.parentId = null;
    doc.nodes.find((n) => n.id === b.id)!.parentId = a.id;
    S().load(doc, { filePath: null, workspaceId: '', markSaved: true });
    transferToCad([{ from: a.id, to: parts[0].id }], []);
    expect(S().doc.nodes.find((n) => n.id === a.id)!.visible).toBe(true);
    transferToCad([{ from: b.id, to: parts[1].id }], [a.id]);
    expect([a, b].map((s) => S().doc.nodes.find((n) => n.id === s.id)!.visible)).toEqual([false, false]);
  });
});
