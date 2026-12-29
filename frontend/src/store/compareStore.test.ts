import { expect, it } from 'vitest';
import { branchProposal, switchProposal } from '../domain/proposals';
import { createSampleProject } from '../domain/sample';
import { comparedIds, comparedProposals, MAX_COMPARE } from './compareStore';
import { useDocument } from './documentStore';

const six = () => ['B', 'C', 'D', 'E', 'F'].reduce((d, n) => branchProposal(d, n), createSampleProject());

it('案が多いときは上限まで並べ、編集中の案を必ず含める', () => {
  const doc = six();
  expect(comparedIds(doc, null)).toHaveLength(MAX_COMPARE);
  expect(comparedIds(doc, null)).toContain(doc.activeProposalId);
});

it('選んだ案は一覧の順に並び、消えた案は除かれる', () => {
  const doc = six();
  const [a, b] = doc.proposals.map((p) => p.id);
  expect(comparedIds(doc, [b, 'gone', a])).toEqual([a, b]);
});

it('編集していない案の計算結果は、案を切り替えても使い回す', () => {
  const doc = branchProposal(createSampleProject(), 'B');
  const before = comparedProposals(doc, null)[0].schedule;
  expect(comparedProposals(switchProposal(doc, doc.proposals[0].id), null)[0].schedule).toBe(before);
});

it('分岐も切替も、1回の「元に戻す」で取り消せる', () => {
  const S = () => useDocument.getState();
  S().load(createSampleProject(), { filePath: null, workspaceId: '', markSaved: true });
  const start = S().doc;
  S().apply('分岐', () => branchProposal(S().doc, 'B'));
  S().apply('編集', (d) => void (d.nodes[0].name = '変更後'));
  const branched = S().doc;
  S().apply('切替', () => switchProposal(S().doc, start.activeProposalId));
  expect(S().doc.nodes[0].name).toBe(start.nodes[0].name);
  S().undo();
  expect(S().doc).toEqual(branched);
  S().undo();
  S().undo();
  expect(S().doc).toEqual(start);
});
