// 案の比較での干渉確認。並べた案を1つずつ、その案の3Dの形状で調べる。
import { useEffect } from 'react';
import { create } from 'zustand';
import { errorMessage } from '../backend';
import type { Hit } from '../domain/hits';
import type { SceneNode } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import type { ComparedProposal } from '../store/compareStore';
import { useDocument } from '../store/documentStore';
import { compareSolids } from '../viewport/CompareCanvas';
import { checkInterferences } from '../viewport/interferenceCheck';
import { checkKey } from './checkKey';
import { BUDGET_MS, sortHits, useCheck } from './reviewCheck';

export interface CompareResult {
  key: string;
  hits: Hit[];
  always: Hit[];
  complete: boolean;
  checkedUntil: number;
  unread: number;
  error: string | null;
}

interface CompareCheckState {
  /** 案ごとの結果。key が今の内容と違えば、古い結果 */
  results: Record<string, CompareResult>;
  running: { id: string; progress: number } | null;
  /** 調べ直しを頼まれた回数 */
  attempt: number;
  budgets: Record<string, number>;
}

export const useCompareCheck = create<CompareCheckState>(() => ({ results: {}, running: null, attempt: 0, budgets: {} }));

/** 時間が足りなかった・失敗した案を、もう一度調べる。 */
export function retryCompareCheck(id: string) {
  useCompareCheck.setState((s) => {
    const { [id]: old, ...results } = s.results;
    return { results, attempt: s.attempt + 1, budgets: { ...s.budgets, [id]: old?.complete === false ? (s.budgets[id] ?? BUDGET_MS) * 2 : BUDGET_MS } };
  });
}

export const compareKey = (item: ComparedProposal) => checkKey({ ...item.content, assets: useDocument.getState().doc.assets });

/** 読み込んでいる途中のCADがあるか。 */
const loading = (nodes: SceneNode[]) => {
  const { entries } = useAssets.getState();
  return nodes.some((n) => 'assetFile' in n.params && !['ready', 'error'].includes(entries[n.params.assetFile]?.status ?? ''));
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function check(item: ComparedProposal, alive: () => boolean): Promise<Omit<CompareResult, 'key' | 'error'> | null> {
  const { id } = item.proposal;
  const { nodes } = item.content;
  // 3Dに描き終えるのを待つ。形状が揃わないまま「干渉なし」としない
  let solids = compareSolids(id, nodes);
  for (let i = 0; !solids && i < 50; i++) {
    await wait(100);
    if (!alive()) return null;
    solids = compareSolids(id, nodes);
  }
  if (!solids) throw new Error('3Dの形状を取り出せませんでした');
  const res = await checkInterferences({
    nodes,
    schedule: item.schedule,
    poseIndex: item.poseIndex,
    from: 0,
    to: item.schedule.cycleTime,
    budgetMs: useCompareCheck.getState().budgets[id] ?? BUDGET_MS,
    solids,
    onProgress: (progress) => {
      if (!alive()) return false;
      useCompareCheck.setState({ running: { id, progress } });
    },
  });
  return { ...sortHits(res, nodes, item.schedule, item.poseIndex), complete: res.complete, checkedUntil: res.checkedUntil, unread: res.unread.length };
}

/** 並べた案の干渉を順に調べる。案が変わったら、変わった案だけ調べ直す。 */
export function useAutoCompareCheck(items: ComparedProposal[]) {
  const entries = useAssets((s) => s.entries);
  const attempt = useCompareCheck((s) => s.attempt);
  useEffect(() => {
    let on = true;
    const alive = () => on;
    const put = (id: string, r: CompareResult) => useCompareCheck.setState((s) => ({ results: { ...s.results, [id]: r } }));
    const run = async () => {
      await wait(150);
      for (const item of items) {
        if (!on) return;
        const { id } = item.proposal;
        const key = compareKey(item);
        if (loading(item.content.nodes) || useCompareCheck.getState().results[id]?.key === key) continue;
        // レビューで調べ終えた内容と同じなら、その結果を使う
        const seen = useCheck.getState();
        if (seen.key === key && seen.complete) {
          put(id, { key, hits: seen.hits, always: seen.always, complete: true, checkedUntil: seen.checkedUntil, unread: seen.unread, error: null });
          continue;
        }
        useCompareCheck.setState({ running: { id, progress: 0 } });
        try {
          const res = await check(item, alive);
          if (!on || !res) return;
          put(id, { key, ...res, error: null });
        } catch (e) {
          if (!on) return;
          put(id, { key, hits: [], always: [], complete: false, checkedUntil: 0, unread: 0, error: errorMessage(e) });
        }
      }
      if (on) useCompareCheck.setState({ running: null });
    };
    void run();
    return () => {
      on = false;
      useCompareCheck.setState({ running: null });
    };
  }, [items, entries, attempt]);
}
