// 構想の案（分岐）の操作。編集中の案の内容は文書の直下に置き、他の案は content に持つ。
// どの関数も渡した文書を変えず、新しい文書を返す。変わらない部分は元の文書と共有する。
import { newId } from './tree';
import type { ProjectDoc, Proposal, ProposalContent } from './types';

export function firstProposal(createdAt: string): Proposal {
  return { id: newId('p'), no: 1, name: '最初の案', note: '', parentId: null, source: '', createdAt, content: null };
}

export function activeProposal(doc: ProjectDoc): Proposal {
  return doc.proposals.find((p) => p.id === doc.activeProposalId)!;
}

const liveContent = (doc: ProjectDoc): ProposalContent => ({ stage: doc.meta.stage, nodes: doc.nodes, scenario: doc.scenario, reviews: doc.reviews });

/** 案の内容。編集中の案なら文書の直下の内容を返す。 */
export function contentOf(doc: ProjectDoc, id: string): ProposalContent | null {
  if (id === doc.activeProposalId) return liveContent(doc);
  return doc.proposals.find((p) => p.id === id)?.content ?? null;
}

export const proposalLabel = (p: Pick<Proposal, 'no' | 'name'>) => `案${p.no}「${p.name}」`;

const nextNo = (doc: ProjectDoc) => Math.max(0, ...doc.proposals.map((p) => p.no)) + 1;

/** 案を開く。それまでの案の内容は content へ移す。 */
export function switchProposal(doc: ProjectDoc, id: string): ProjectDoc {
  const content = contentOf(doc, id);
  if (id === doc.activeProposalId || !content) return doc;
  return {
    ...doc,
    meta: { ...doc.meta, stage: content.stage },
    nodes: content.nodes,
    scenario: content.scenario,
    reviews: content.reviews,
    activeProposalId: id,
    proposals: doc.proposals.map((p) => (p.id === id ? { ...p, content: null } : p.id === doc.activeProposalId ? { ...p, content: liveContent(doc) } : p)),
  };
}

/** 編集中の案を残したまま、同じ内容の新しい案を作って開く。 */
export function branchProposal(doc: ProjectDoc, name: string): ProjectDoc {
  const from = activeProposal(doc);
  const branch: Proposal = {
    id: newId('p'),
    no: nextNo(doc),
    name,
    note: '',
    parentId: from.id,
    source: '',
    createdAt: new Date().toISOString(),
    content: liveContent(doc),
  };
  return switchProposal({ ...doc, proposals: [...doc.proposals, branch] }, branch.id);
}

/** 案を消す。編集中の案なら、分岐元（なければ先頭）を開く。最後の1つは消さない。 */
export function removeProposal(doc: ProjectDoc, id: string): ProjectDoc {
  const target = doc.proposals.find((p) => p.id === id);
  if (!target || doc.proposals.length < 2) return doc;
  const rest = doc.proposals.filter((p) => p.id !== id);
  const base = id === doc.activeProposalId ? switchProposal(doc, (rest.find((p) => p.id === target.parentId) ?? rest[0]).id) : doc;
  return {
    ...base,
    proposals: base.proposals.filter((p) => p.id !== id).map((p) => (p.parentId === id ? { ...p, parentId: target.parentId } : p)),
  };
}

/** 別のプロジェクトの全案を複製して加える。編集中の案は変わらない。加えた案の id も返す。 */
export function addProposalsFrom(doc: ProjectDoc, other: ProjectDoc, fileName: string): { doc: ProjectDoc; added: string[] } {
  const ids = new Map(other.proposals.map((p) => [p.id, newId('p')]));
  const single = other.proposals.length === 1;
  const first = nextNo(doc);
  const added = other.proposals.map<Proposal>((p, i) => ({
    ...p,
    id: ids.get(p.id)!,
    no: first + i,
    name: single ? other.meta.name : p.name,
    parentId: (p.parentId && ids.get(p.parentId)) || null,
    source: fileName,
    content: contentOf(other, p.id),
  }));
  const known = new Set(doc.assets.map((a) => a.file));
  return {
    doc: { ...doc, assets: [...doc.assets, ...other.assets.filter((a) => !known.has(a.file))], proposals: [...doc.proposals, ...added] },
    added: added.map((p) => p.id),
  };
}

/** 分岐元の下に分岐先が続く順に並べ、分岐の深さを付ける。 */
export function proposalTree(proposals: Proposal[]): { proposal: Proposal; depth: number }[] {
  const out: { proposal: Proposal; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    for (const p of proposals) {
      if (p.parentId !== parentId || seen.has(p.id)) continue;
      seen.add(p.id);
      out.push({ proposal: p, depth });
      walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  // 親子関係が壊れていても、一覧から消さない
  for (const p of proposals) if (!seen.has(p.id)) out.push({ proposal: p, depth: 0 });
  return out;
}
