// 案の比較画面の状態。文書には保存しない。
import { create } from 'zustand';
import { buildPoseIndex, type PoseIndex } from '../domain/pose';
import { contentOf, proposalTree } from '../domain/proposals';
import { computeSchedule, type Schedule } from '../domain/schedule';
import type { ProjectDoc, Proposal, ProposalContent, Vec3 } from '../domain/types';
import { useDocument } from './documentStore';

/** 3D を並べられる数。これより多いと1案あたりが小さく、描画も重くなる。 */
export const MAX_COMPARE = 4;

interface CompareState {
  /** 並べる案。null は、利用者がまだ選んでいない（先頭から自動で選ぶ） */
  ids: string[] | null;
  /** 変更点の一覧を開いている案 */
  listId: string | null;
  /** 3D から求めた装置の大きさ（X 幅・Y 奥行・Z 高さ、mm） */
  sizes: Record<string, Vec3 | null>;
  setIds: (ids: string[]) => void;
  setList: (id: string | null) => void;
  setSize: (id: string, size: Vec3 | null) => void;
  reset: () => void;
}

const initial = { ids: null, listId: null, sizes: {} };

export const useCompare = create<CompareState>((set) => ({
  ...initial,
  setIds: (ids) => set({ ids }),
  setList: (listId) => set({ listId }),
  setSize: (id, size) => set((s) => (String(s.sizes[id]) === String(size) ? s : { sizes: { ...s.sizes, [id]: size } })),
  reset: () => set(initial),
}));

/** 並べる案の id。消えた案を除き、一覧の順に並べる。 */
export function comparedIds(doc: ProjectDoc, picked: string[] | null): string[] {
  const order = proposalTree(doc.proposals).map((x) => x.proposal.id);
  if (picked) return order.filter((id) => picked.includes(id)).slice(0, MAX_COMPARE);
  if (order.length <= MAX_COMPARE) return order;
  // 編集中の案は必ず含める
  const first = order.filter((id) => id !== doc.activeProposalId).slice(0, MAX_COMPARE - 1);
  return order.filter((id) => id === doc.activeProposalId || first.includes(id));
}

export interface ComparedProposal {
  proposal: Proposal;
  content: ProposalContent;
  schedule: Schedule;
  poseIndex: PoseIndex;
}

// 編集していない案は nodes も scenario も同じ参照のままなので、計算し直さない
const cache = new WeakMap<ProposalContent['nodes'], { scenario: ProposalContent['scenario']; schedule: Schedule; poseIndex: PoseIndex }>();
export function scheduleOf(c: ProposalContent): { schedule: Schedule; poseIndex: PoseIndex } {
  const hit = cache.get(c.nodes);
  if (hit?.scenario === c.scenario) return hit;
  const schedule = computeSchedule(c);
  const made = { scenario: c.scenario, schedule, poseIndex: buildPoseIndex(schedule, c.nodes) };
  cache.set(c.nodes, made);
  return made;
}

export function comparedProposals(doc: ProjectDoc, picked: string[] | null): ComparedProposal[] {
  return comparedIds(doc, picked).map((id) => {
    const content = contentOf(doc, id)!;
    const { schedule, poseIndex } = scheduleOf(content);
    return { proposal: doc.proposals.find((p) => p.id === id)!, content, schedule, poseIndex };
  });
}

/** 並べている案のうち、最も長いサイクル。 */
export const comparedCycle = () => Math.max(0, ...comparedProposals(useDocument.getState().doc, useCompare.getState().ids).map((p) => p.schedule.cycleTime));
