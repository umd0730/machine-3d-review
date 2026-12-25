// 表示中の部品どうしの干渉を調べる。画面（レビュー・比較）と外部 AI（MCP）が同じ計算を使う。
import { findInterferences, sampleTimes, type Interference, type Solid } from '../domain/interference';
import type { PoseIndex } from '../domain/pose';
import type { Schedule } from '../domain/schedule';
import type { SceneNode } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { shownNodes, solidsOf } from './solids';

/** 画面が隠れていても遅れないよう、タイマーを使わずに処理を一度手放す。 */
export const yieldToUi = () =>
  new Promise<void>((resolve) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => resolve();
    c.port2.postMessage(null);
  });

export const DEFAULT_STEP = 0.05;
export const DEFAULT_TOLERANCE = 0.5;

export interface CheckInput {
  nodes: SceneNode[];
  schedule: Schedule;
  poseIndex: PoseIndex;
  from: number;
  to: number;
  step?: number;
  tolerance?: number;
  focus?: Set<string>;
  budgetMs: number;
  /** 部品の形状の取り出し方。省くと編集画面の3Dから取る */
  solids?: (nodeId: string) => Solid[];
  /** 0〜1 の進み具合。false を返すと打ち切る */
  onProgress?: (ratio: number) => boolean | void;
}

export interface CheckResult {
  /** 動作の途中で重なる組 */
  moving: Interference[];
  /** 調べた全時刻で重なっている組（取り付け部など意図した重なりのことが多い） */
  always: Interference[];
  complete: boolean;
  checkedUntil: number;
  samples: number;
  shown: number;
  /** 形状を読み込めておらず、調べていない取込部品 */
  unread: SceneNode[];
}

/** 形状を読み込めていない、表示中の取込部品。 */
export function unreadNodes(shown: SceneNode[]): SceneNode[] {
  const { entries } = useAssets.getState();
  return shown.filter((n) => (n.kind === 'importRoot' || n.kind === 'importPart') && entries[n.params.assetFile]?.status !== 'ready');
}

export const samplesFor = (schedule: Schedule, from: number, to: number, step: number) =>
  sampleTimes(from, to, step, schedule.order.filter((s) => !s.error).flatMap((s) => [s.start, s.end]));

export async function checkInterferences(input: CheckInput): Promise<CheckResult> {
  const { nodes, schedule, poseIndex, from, to, step = DEFAULT_STEP, tolerance = DEFAULT_TOLERANCE, focus, budgetMs, solids = solidsOf, onProgress } = input;
  const times = samplesFor(schedule, from, to, step);
  const shown = shownNodes(nodes);
  const unread = unreadNodes(shown);
  const limit = performance.now() + budgetMs;
  let done = 0;
  const res = await findInterferences(shown.flatMap((n) => solids(n.id)), nodes, poseIndex, {
    times,
    tolerance,
    focus,
    proceed: async () => {
      const go = onProgress?.(done++ / times.length) !== false;
      await yieldToUi();
      return go && performance.now() < limit;
    },
  });
  const isAlways = (p: Interference) => times.length > 1 && p.periods.length === 1 && p.periods[0].from === from && p.periods[0].to === res.checkedUntil;
  return {
    moving: res.pairs.filter((p) => !isAlways(p)),
    always: res.pairs.filter(isAlways),
    complete: res.complete,
    checkedUntil: res.checkedUntil,
    samples: times.length,
    shown: shown.length,
    unread,
  };
}
