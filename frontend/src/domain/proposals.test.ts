import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { diffContents, highlightedParts, isComparable, summarize } from './compare';
import { activeProposal, addProposalsFrom, branchProposal, contentOf, proposalTree, removeProposal, switchProposal } from './proposals';
import { createEmptyProject, createSampleProject } from './sample';
import { parseProject, serializeProject } from './serialize';
import type { ProjectDoc } from './types';

// 案どうしは同じ部品を共有しているため、アプリと同じ方法で編集して、他の案へ及ばないことも確かめる
const edit = (doc: ProjectDoc, fn: (d: ProjectDoc) => void) => produce(doc, (d) => void fn(d));
const node = (doc: ProjectDoc, id: string) => doc.nodes.find((n) => n.id === id)!;

describe('案の分岐と切替', () => {
  it('分岐先の編集は元の案に影響せず、切り替えると双方の内容が戻る', () => {
    const doc = createSampleProject();
    const first = doc.activeProposalId;
    const branched = edit(branchProposal(doc, '高速化'), (d) => {
      node(d, 'pusher').name = '変更後';
      d.scenario.actions[0].speed = 999;
      d.reviews.pop();
      d.meta.stage = 'design';
    });
    expect(activeProposal(branched)).toMatchObject({ no: 2, name: '高速化', parentId: first, content: null });
    expect(contentOf(branched, first)).toEqual(contentOf(doc, first));

    const back = switchProposal(branched, first);
    expect([back.nodes, back.scenario, back.reviews, back.meta]).toEqual([doc.nodes, doc.scenario, doc.reviews, doc.meta]);
    const again = switchProposal(back, branched.activeProposalId);
    expect(again).toEqual(branched);
  });

  it('同じ案や存在しない案への切替は何も変えない', () => {
    const doc = createSampleProject();
    expect(switchProposal(doc, doc.activeProposalId)).toBe(doc);
    expect(switchProposal(doc, 'nope')).toBe(doc);
  });

  it('編集中の案を消すと分岐元を開き、孫の分岐元を付け替える。最後の1つは消さない', () => {
    const doc = createSampleProject();
    const a = doc.activeProposalId;
    const two = branchProposal(doc, 'B');
    const b = two.activeProposalId;
    const three = branchProposal(two, 'C');
    const c = three.activeProposalId;
    const removed = removeProposal(switchProposal(three, b), b);
    expect(removed.activeProposalId).toBe(a);
    expect(removed.proposals.find((p) => p.id === c)!.parentId).toBe(a);
    expect(removeProposal(doc, a)).toBe(doc);
    // 欠番は使い回さず、他の案の番号も変えない
    expect(activeProposal(branchProposal(removed, 'D')).no).toBe(4);
  });

  it('別ファイルの全案を複製し、編集中の案と元の文書を変えない', () => {
    const doc = createSampleProject();
    const other = branchProposal(createSampleProject(), '別案');
    const before = structuredClone(other);
    const { doc: next, added } = addProposalsFrom(doc, other, 'other.m3r');
    expect(other).toEqual(before);
    expect(next.activeProposalId).toBe(doc.activeProposalId);
    expect(next.nodes).toBe(doc.nodes);
    expect(next.proposals.map((p) => p.no)).toEqual([1, 2, 3]);
    expect(next.proposals[2]).toMatchObject({ id: added[1], parentId: added[0], source: 'other.m3r', name: '別案' });
    expect(next.proposals.slice(1).every((p) => p.content)).toBe(true);
    expect(new Set(next.proposals.map((p) => p.id)).size).toBe(3);
  });

  it('一覧は分岐元の下に続き、親子関係が壊れていても案を落とさない', () => {
    const doc = createSampleProject();
    const two = branchProposal(doc, 'B');
    const three = branchProposal(switchProposal(two, doc.activeProposalId), 'C');
    const four = branchProposal(switchProposal(three, two.activeProposalId), 'D');
    expect(proposalTree(four.proposals).map((x) => [x.proposal.no, x.depth])).toEqual([[1, 0], [2, 1], [4, 2], [3, 1]]);
    const loop = edit(two, (d) => void (d.proposals[0].parentId = d.proposals[1].id));
    expect(proposalTree(loop.proposals)).toHaveLength(2);
  });
});

describe('案の保存形式', () => {
  const raw = (doc: ProjectDoc) => JSON.parse(serializeProject(doc));

  it('案が1つなら v2、2つ以上なら、案に対応していないバージョンで開けないよう v3 で保存する', () => {
    const doc = createSampleProject();
    expect(raw(doc).version).toBe(2);
    const two = branchProposal(doc, 'B');
    expect(raw(two).version).toBe(3);
    expect(raw(removeProposal(two, two.activeProposalId)).version).toBe(2);
  });

  it('全案を保存して読み戻せる', () => {
    const doc = edit(branchProposal(createSampleProject(), 'B'), (d) => {
      d.proposals[0].note = 'メモ';
      node(d, 'pusher').name = '変更後';
    });
    const { doc: read, warnings } = parseProject(serializeProject(doc));
    expect(warnings).toEqual([]);
    expect({ ...read, meta: { ...read.meta, updatedAt: '' } }).toEqual({ ...doc, meta: { ...doc.meta, updatedAt: '' } });
  });

  it('案を持たない以前のファイルは、最初の案として開く', () => {
    const old = raw(createSampleProject());
    delete old.proposals;
    delete old.activeProposalId;
    const { doc, warnings } = parseProject(JSON.stringify(old));
    expect(warnings).toEqual([]);
    expect(doc.proposals).toHaveLength(1);
    expect(activeProposal(doc)).toMatchObject({ no: 1, content: null });
    expect(doc.nodes).toHaveLength(old.nodes.length);
  });

  it('壊れた案だけを除いて知らせ、残りの案と編集中の内容は開く', () => {
    const r = raw(branchProposal(branchProposal(createSampleProject(), 'B'), 'C'));
    r.proposals[0].content = 'broken';
    const { doc, warnings } = parseProject(JSON.stringify(r));
    expect(doc.proposals.map((p) => p.name)).toEqual(['B', 'C']);
    expect(doc.proposals[0].parentId).toBeNull();
    expect(warnings.join()).toContain('読み取れない案');
  });

  it('編集中の案の情報が欠けていても、編集中の内容を案として残す', () => {
    const r = raw(branchProposal(createSampleProject(), 'B'));
    r.proposals.pop();
    const { doc, warnings } = parseProject(JSON.stringify(r));
    expect(doc.proposals).toHaveLength(2);
    expect(activeProposal(doc).content).toBeNull();
    expect(doc.nodes).toHaveLength(r.nodes.length);
    expect(warnings).toHaveLength(1);
  });

  it('他の案の中の補正も、どの案かを付けて知らせる', () => {
    const r = raw(branchProposal(createSampleProject(), 'B'));
    r.proposals[0].content.nodes.push({ id: 'x', kind: 'unknown' });
    expect(parseProject(JSON.stringify(r)).warnings.join()).toMatch(/^案1「.+」：/);
  });
});

describe('案の比較', () => {
  it('追加・削除・変更を、部品と工程の値で示す', () => {
    const doc = createSampleProject();
    const base = contentOf(doc, doc.activeProposalId)!;
    const target = structuredClone(base);
    const pusher = target.nodes.find((n) => n.id === 'pusher')!;
    pusher.transform.position[2] += 40;
    target.nodes.push({ ...structuredClone(pusher), id: 'guide', name: 'ガイド' });
    target.nodes = target.nodes.filter((n) => n.id !== 'sensor');
    const speed = target.scenario.actions[0].speed;
    target.scenario.actions[0].speed = speed + 200;

    const changes = diffContents(base, target);
    expect(changes.map((c) => [c.kind, c.target, c.id])).toEqual([
      ['added', 'part', 'guide'],
      ['removed', 'part', 'sensor'],
      ['changed', 'part', 'pusher'],
      ['changed', 'action', target.scenario.actions[0].id],
    ]);
    expect(changes[2].details[0]).toMatch(/^位置Z .+ → .+ mm$/);
    expect(changes[3].details).toEqual([`速度 ${speed} → ${speed + 200} mm/s`]);
    expect([...highlightedParts(target.nodes, changes)].sort()).toEqual([['guide', 'added'], ['pusher', 'changed']]);
  });

  it('丸ごと加えた・消した取込CADは1件にまとめ、色分けは中の部品すべてに付ける', () => {
    const doc = createSampleProject();
    const base = contentOf(doc, doc.activeProposalId)!;
    const target = structuredClone(base);
    const from = target.nodes[0];
    const cad = (id: string, kind: 'importRoot' | 'importPart', parentId: string | null) => ({ ...structuredClone(from), id, name: id, kind, parentId }) as typeof from;
    target.nodes.push(cad('root', 'importRoot', null), cad('assy', 'importPart', 'root'), cad('leg', 'importPart', 'assy'));
    const added = diffContents(base, target);
    expect(added).toEqual([{ kind: 'added', target: 'part', id: 'root', name: 'root', details: ['中の部品 2 個を含む'] }]);
    expect([...highlightedParts(target.nodes, added).keys()]).toEqual(['root', 'assy', 'leg']);
    expect(diffContents(target, base).map((c) => [c.kind, c.id])).toEqual([['removed', 'root']]);
    // 中の一部だけを消したときは、その部品を示す
    const without = { ...target, nodes: target.nodes.filter((n) => n.id !== 'leg') };
    expect(diffContents(target, without).map((c) => [c.kind, c.id])).toEqual([['removed', 'leg']]);
  });

  it('運ぶワークとロボットの登録位置の変更も示す', () => {
    const doc = createSampleProject();
    const base = structuredClone(contentOf(doc, doc.activeProposalId)!);
    base.scenario.points.push({ id: 'pt', name: '取り出し', nodeId: 'pusher', position: [0, 0, 100], rotation: [0, 0, 0] });
    const target = structuredClone(base);
    target.scenario.points[0].position[2] = 150;
    const push = target.scenario.actions.find((a) => a.nodeId === 'pusher' && a.carry.length)!;
    push.carry = [];
    expect(diffContents(base, target).map((c) => [c.target, c.details])).toEqual([
      ['action', ['運ぶワーク ワーク 120角 → なし']],
      ['point', ['位置Z 100 → 150 mm']],
    ]);
  });

  it('同じ内容なら変更点はなく、共通部品のない構想は比較対象にしない', () => {
    const doc = createSampleProject();
    const c = contentOf(doc, doc.activeProposalId)!;
    expect(diffContents(c, structuredClone(c))).toEqual([]);
    expect(isComparable(c, structuredClone(c))).toBe(true);
    const empty = createEmptyProject();
    expect(isComparable(c, contentOf(empty, empty.activeProposalId)!)).toBe(false);
  });

  it('要約は計算済みのサイクルと目標の差を示し、工程がなければ差を出さない', () => {
    const doc = createSampleProject();
    const s = summarize(contentOf(doc, doc.activeProposalId)!);
    expect(s.cycleTime).toBeCloseTo(2.77, 2);
    expect(s.margin).toBeCloseTo(0.23, 2);
    const empty = createEmptyProject();
    expect(summarize(contentOf(empty, empty.activeProposalId)!)).toMatchObject({ margin: null, parts: 0, movingParts: 0 });
  });
});
