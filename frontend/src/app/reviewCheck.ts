// レビューの干渉確認。結果は文書に保存せず、調べた時点の装置と今の装置が違えば「要確認」とする。
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { errorMessage } from '../backend';
import { hitStatuses, openCount, pairKey, withMark, type Hit, type HitStatus } from '../domain/hits';
import type { PoseIndex } from '../domain/pose';
import { motionProblems, type MotionProblem } from '../domain/problems';
import type { Schedule } from '../domain/schedule';
import type { SceneNode, Vec3 } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { notify } from '../ui/feedback';
import { applyPoses, cameraApi } from '../viewport/controllers';
import { checkInterferences, yieldToUi, type CheckResult } from '../viewport/interferenceCheck';
import { frameOf } from '../viewport/registry';
import { checkKey } from './checkKey';
import { getAuthor, seek } from './commands';
import { createReview, removeReview } from './operations';

/** 1回の確認にかける時間。途中で操作は続けられる。 */
export const BUDGET_MS = 60_000;

interface CheckState {
  /** 調べている間の進み具合 0〜1。調べていなければ null */
  progress: number | null;
  /** 調べた時点の装置を表すキー。まだ調べていなければ null */
  key: string | null;
  hits: Hit[];
  always: Hit[];
  complete: boolean;
  checkedUntil: number;
  unread: number;
  error: string | null;
  /** 調べている内容・調べられなかった内容のキー。同じ内容を繰り返し調べ始めないために使う */
  runningKey: string | null;
  failedKey: string | null;
  budget: number;
}

export const useCheck = create<CheckState>(() => ({ progress: null, key: null, hits: [], always: [], complete: true, checkedUntil: 0, unread: 0, error: null, runningKey: null, failedKey: null, budget: BUDGET_MS }));

let run = 0;
/** 部品の親まで含めて、工程で動くか。 */
function movesWith(nodes: Map<string, SceneNode>, index: PoseIndex) {
  return (id: string) => {
    for (let p: string | null | undefined = id; p; p = nodes.get(p)?.parentId) if (index.has(p)) return true;
    return false;
  };
}

/** 調べた結果を、動作中の干渉と、いつも重なっている組に分ける。 */
export function sortHits(res: CheckResult, nodes: SceneNode[], schedule: Schedule, index: PoseIndex): { hits: Hit[]; always: Hit[] } {
  const moves = movesWith(new Map(nodes.map((n) => [n.id, n])), index);
  // 「ワーク と シュート」のように、動く側を先に読めるようにする
  const toHit = (p: (typeof res.moving)[number]): Hit => ({ ...p, ...(moves(p.b) && !moves(p.a) ? { a: p.b, b: p.a } : {}), key: pairKey(p.a, p.b) });
  // 工程が無ければ動作中の干渉ではないため、配置の重なりとして分ける
  const still = schedule.cycleTime <= 0;
  return {
    hits: still ? [] : res.moving.map(toHit).sort((p, q) => p.firstTime - q.firstTime),
    always: [...res.always, ...(still ? res.moving : [])].map(toHit),
  };
}

/** 動作の全体で干渉を調べる。前の確認が途中なら打ち切って、今の内容で調べ直す。 */
export async function runCheck() {
  const mine = ++run;
  const before = useCheck.getState();
  const first = useDocument.getState();
  const key = checkKey(first.doc);
  // 前回、同じ内容で時間が足りなかったときは、長く調べる
  const budget = before.key === key && !before.complete ? before.budget * 2 : BUDGET_MS;
  useCheck.setState({ progress: 0, error: null, runningKey: key, failedKey: null });
  try {
    // 直前の変更が3Dの形状に反映されるのを待つ
    await new Promise((r) => setTimeout(r, 60));
    await yieldToUi();
    const { doc, schedule, poseIndex } = useDocument.getState();
    if (mine !== run) return;
    if (checkKey(doc) !== key) return void runCheck();
    const res = await checkInterferences({
      nodes: doc.nodes,
      schedule,
      poseIndex,
      from: 0,
      to: schedule.cycleTime,
      budgetMs: budget,
      onProgress: (progress) => {
        if (mine !== run) return false;
        useCheck.setState({ progress });
      },
    });
    if (mine !== run) return;
    useCheck.setState({
      progress: null,
      runningKey: null,
      key,
      ...sortHits(res, doc.nodes, schedule, poseIndex),
      complete: res.complete,
      checkedUntil: res.checkedUntil,
      unread: res.unread.length,
      budget,
    });
  } catch (e) {
    if (mine === run) useCheck.setState({ progress: null, runningKey: null, failedKey: key, key: null, error: errorMessage(e) });
  }
}

export function stopCheck() {
  run++;
  useCheck.setState({ progress: null, runningKey: null });
}

/** レビューを開いている間に、今の装置の結果がまだ出ていないか。調べ始めるまでの少しの待ち時間も含む。 */
export function checkPending(reviewing: boolean): boolean {
  const { doc } = useDocument.getState();
  if (!reviewing || !doc.nodes.length) return false;
  const c = useCheck.getState();
  return c.runningKey !== null || ![c.key, c.failedKey].includes(checkKey(doc));
}

/** レビューを開いている間は、装置が変わるたびに少し待って調べ直す。 */
export function useAutoCheck() {
  const reviewing = useUi((s) => s.mode === 'review');
  const doc = useDocument((s) => s.doc);
  const entries = useAssets((s) => s.entries);
  useEffect(() => {
    if (!reviewing || !doc.nodes.length) return;
    const key = checkKey(doc);
    const c = useCheck.getState();
    if ([c.key, c.runningKey, c.failedKey].includes(key)) return;
    const t = setTimeout(() => void runCheck(), c.key || c.runningKey ? 600 : 100);
    return () => clearTimeout(t);
  }, [reviewing, doc, entries]);
  // ほかの段の操作や再生が重くならないよう、離れたら止める。戻ったときに調べ直す
  useEffect(() => {
    if (!reviewing) stopCheck();
  }, [reviewing]);
}

let lastProblems: { nodes: SceneNode[]; schedule: Schedule; list: MotionProblem[] } | null = null;
/** 複数の場所から使うため、直前の結果を使い回す。 */
function problemsOf(nodes: SceneNode[], schedule: Schedule): MotionProblem[] {
  if (lastProblems?.nodes !== nodes || lastProblems.schedule !== schedule) lastProblems = { nodes, schedule, list: motionProblems(nodes, schedule, useDocument.getState().poseIndex) };
  return lastProblems.list;
}

/** 計算できない工程と、手先が届かない工程。 */
export function useMotionProblems(): MotionProblem[] {
  const nodes = useDocument((s) => s.doc.nodes);
  const schedule = useDocument((s) => s.schedule);
  return problemsOf(nodes, schedule);
}

export interface CheckSummary {
  /** まだ調べていないか、調べた後に装置が変わった */
  stale: boolean;
  statuses: HitStatus[];
  /** 対応が要る件数（干渉・届かない工程・完了していない指摘） */
  todo: number;
}

export function useCheckSummary(): CheckSummary {
  const doc = useDocument((s) => s.doc);
  const entries = useAssets((s) => s.entries);
  const key = useCheck((s) => s.key);
  const hits = useCheck((s) => s.hits);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- entries は、CADを読み終えたことを反映するため
  const stale = useMemo(() => key !== checkKey(doc), [key, doc, entries]);
  const problems = useMotionProblems().length;
  return useMemo(() => {
    const statuses = stale ? [] : hitStatuses(hits, doc.reviews);
    return { stale, statuses, todo: openCount(statuses, doc.reviews) + problems };
  }, [stale, hits, doc.reviews, problems]);
}

const nameOf = (id: string) => useDocument.getState().doc.nodes.find((n) => n.id === id)?.name ?? '部品';
export const hitTitle = (h: Hit) => `${nameOf(h.a)} と ${nameOf(h.b)}`;

/** 干渉の時刻へ移し、その場所を映す。 */
export function showHit(hit: Hit) {
  const ui = useUi.getState();
  ui.setPlaying(false);
  seek(hit.firstTime);
  ui.selectHit(hit.key);
  // 両方の部品のうち小さい方が収まるくらいまで近づき、向きは変えない
  const near = [hit.a, hit.b]
    .map((id) => cameraApi.frame(null, [id]))
    .filter((v) => !!v)
    .map((v) => ({ v, d: Math.hypot(...v.position.map((p, i) => p - v.target[i])) }))
    .sort((p, q) => p.d - q.d)[0];
  if (!near) return;
  const d = Math.max(700, near.d * 1.7) / near.d;
  cameraApi.set({ target: hit.point, position: hit.point.map((p, i) => p + (near.v.position[i] - near.v.target[i]) * d) as Vec3 });
}

/** 干渉の位置を、部品の動きに付いていく座標で表す。 */
function anchorOf(hit: Hit): { nodeId: string | null; local: Vec3 } {
  applyPoses(hit.firstTime);
  // 直す相手になりやすい、動かない側に付ける
  const frame = frameOf(hit.b);
  if (!frame) return { nodeId: null, local: hit.point };
  frame.updateWorldMatrix(true, false);
  const p = frame.worldToLocal(frame.position.clone().set(...hit.point));
  return { nodeId: hit.b, local: [p.x, p.y, p.z] };
}

/** 干渉を、確かめたうえで問題なしとする。完了した指摘として残るため、後から戻せる。 */
export function acceptHit(hit: Hit) {
  const review = createReview({
    title: `問題なし：${hitTitle(hit)}の干渉`,
    body: withMark('動作中の重なりを確認し、問題なしとしました。', hit.key, 'accepted'),
    author: getAuthor(),
    anchor: anchorOf(hit),
    camera: cameraApi.get() ?? { position: [1500, -1500, 1500], target: [0, 0, 500] },
    time: hit.firstTime,
    status: 'done',
  });
  useUi.getState().selectHit(null);
  notify('success', '問題なしとして記録しました', `「${hitTitle(hit)}」は要対応から外れます。一覧の「問題なし」から戻せます。`);
  return review;
}

/** 「問題なし」を取り消して、要対応に戻す。 */
export function reopenHit(reviewId: string) {
  removeReview(reviewId);
  notify('info', '要対応に戻しました', undefined, { timeout: 2500 });
}

/** 干渉の場所に、指摘の登録フォームを出す。 */
export function commentHit(hit: Hit) {
  const a = anchorOf(hit);
  const ui = useUi.getState();
  ui.setTool('comment');
  ui.setCommentDraft({ ...a, hitKey: hit.key, title: `${hitTitle(hit)}が干渉する` });
}
