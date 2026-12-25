// 動作シナリオの開始条件を解決し、各工程の開始・終了時刻とサイクルタイムを求める。
// 結果は純粋な関数で計算するため、再生・干渉検出・PLC 連携など他の処理からも使える。

import { Matrix4 } from 'three';
import { isRobot, type Robot } from './linkage';
import { ownMatrix } from './pose';
import { makeProfile, type Profile } from './profile';
import { planMove, pointPose, type RobotMove } from './robot';
import type { Action, RobotPoint, SceneNode } from './types';

export interface ScheduledAction {
  action: Action;
  start: number;
  end: number;
  duration: number;
  profile: Profile | null; // wait は null
  /** 登録位置への動き（type=point） */
  move: RobotMove | null;
  error: string | null; // 計算できない理由（ある場合は再生対象外）
}

export interface Schedule {
  items: Map<string, ScheduledAction>;
  order: ScheduledAction[]; // 文書上の並び順
  timeline: ScheduledAction[]; // 始まる順（計算できない工程を除く）
  cycleTime: number;
  errorCount: number;
}

export interface ScheduleInput {
  nodes: SceneNode[];
  scenario: { actions: Action[]; points?: RobotPoint[]; targetCycleTime?: number };
}

/** 値の妥当性を確認し、問題があれば利用者向けの説明を返す。 */
function validateAction(a: Action, nodes: Map<string, SceneNode>, points: Map<string, RobotPoint>): string | null {
  if (a.type === 'wait') {
    if (!(a.waitTime >= 0)) return '待機時間は 0 以上で入力してください';
    return null;
  }
  const node = a.nodeId ? nodes.get(a.nodeId) : undefined;
  if (!node) return '動かす部品が見つかりません。対象部品を選び直してください';
  if (!(a.speed > 0)) return '速度は 0 より大きい値を入力してください';
  if (!(a.accelTime >= 0)) return '加減速時間は 0 以上で入力してください';
  if (a.type === 'point') {
    if (!isRobot(node)) return '登録位置へ動かせるのはロボットだけです。動きの種類を選び直してください';
    if (points.get(a.pointId ?? '')?.nodeId !== node.id) return '動かす先の位置が選ばれていません。登録した位置から選んでください';
    if (!(a.approach >= 0)) return '手前で止める距離は 0 以上で入力してください';
  } else if (!(a.distance >= 0)) return '移動量は 0 以上で入力してください（向きは方向で指定します）';
  return null;
}

const CYCLE_ERROR = '開始条件が循環しています。どこかの工程の開始条件を変更してください';
const EPS = 1e-6;

/** 開始条件の参照をたどって自分に戻る工程。 */
function actionsInCycle(actions: Action[], byId: Map<string, Action>): Set<string> {
  const refsOf = (a: Action) => (a.start.type === 'cycleStart' ? [] : a.start.refs);
  const out = new Set<string>();
  for (const a of actions) {
    const stack = [...refsOf(a)];
    const seen = new Set<string>();
    while (stack.length) {
      const id = stack.pop()!;
      if (id === a.id) {
        out.add(a.id);
        break;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      const r = byId.get(id);
      if (r) stack.push(...refsOf(r));
    }
  }
  return out;
}

/**
 * 登録位置への移動量は、始まる時点の手先の位置で変わる。
 * そのため、基準の工程が済んだものから、始まりの早い順に1つずつ確定する。
 */
export function computeSchedule(doc: ScheduleInput): Schedule {
  const actions = doc.scenario.actions;
  const byId = new Map(actions.map((a) => [a.id, a]));
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
  const points = new Map((doc.scenario.points ?? []).map((p) => [p.id, p]));
  const inCycle = actionsInCycle(actions, byId);
  const items = new Map<string, ScheduledAction>();
  const timeline: ScheduledAction[] = [];
  /** 部品ごとの、確定した自身の動き（始まる順） */
  const own = new Map<string, ScheduledAction[]>();

  const measure = (a: Action, start: number): Pick<ScheduledAction, 'duration' | 'profile' | 'move'> => {
    if (a.type === 'wait') return { duration: Math.max(0, a.waitTime), profile: null, move: null };
    let distance = a.distance;
    let move: RobotMove | null = null;
    if (a.type === 'point') {
      const robot = nodes.get(a.nodeId!) as Robot;
      const from = new Matrix4();
      for (const s of own.get(robot.id) ?? []) from.multiply(ownMatrix(s, start));
      move = planMove(robot, from, pointPose(points.get(a.pointId!)!, a.approach), a.path);
      distance = move.distance;
    }
    const profile = makeProfile(distance, a.speed, a.accelTime);
    return { duration: profile.duration, profile, move };
  };
  const fail = (a: Action, error: string) => {
    const m = a.type === 'point' ? { duration: 0, profile: null, move: null } : measure(a, 0);
    items.set(a.id, { action: a, start: 0, end: m.duration, ...m, error });
  };
  /** 開始時刻。基準の工程がまだ決まっていなければ null、決められなければその理由。 */
  const startOf = (a: Action): number | string | null => {
    if (inCycle.has(a.id)) return CYCLE_ERROR;
    const invalid = validateAction(a, nodes, points);
    if (invalid) return invalid;
    const delay = Math.max(0, a.start.delay || 0);
    if (a.start.type === 'cycleStart') return delay;
    if (!a.start.refs.length) return '基準にする工程が指定されていません';
    const ids = a.start.type === 'withStart' ? a.start.refs.slice(0, 1) : a.start.refs;
    const refs: ScheduledAction[] = [];
    for (const id of ids) {
      if (!byId.has(id)) return '基準にした工程が削除されています。開始条件を選び直してください';
      const r = items.get(id);
      if (r?.error) return `基準の工程「${r.action.name}」に問題があるため計算できません`;
      if (r) refs.push(r);
    }
    if (refs.length < ids.length) return null;
    return a.start.type === 'afterEnd' ? Math.max(...refs.map((r) => r.end)) + delay : refs[0].start + delay;
  };
  /** 登録位置への移動は、同じロボットのほかの動きと重ねられない。 */
  const overlap = (a: Action, start: number): string | null => {
    const busy = (own.get(a.nodeId ?? '') ?? []).find((s) => s.end > start + EPS && (a.type === 'point' || s.action.type === 'point'));
    return busy ? `「${busy.action.name}」が終わる前に始まっています。登録位置への移動は、ほかの動きと同時にできません。開始条件を変更してください` : null;
  };

  let pending = [...actions];
  while (pending.length) {
    let next: { a: Action; start: number } | null = null;
    const rest: Action[] = [];
    for (const a of pending) {
      const start = startOf(a);
      if (typeof start === 'string') {
        fail(a, start);
        continue;
      }
      rest.push(a);
      if (start !== null && (!next || start < next.start)) next = { a, start };
    }
    // 計算できない工程が見つかると、それを基準にする工程も計算できなくなるため、先に調べ直す
    if (rest.length < pending.length) {
      pending = rest;
      continue;
    }
    if (!next) break;
    const { a, start } = next;
    pending = rest.filter((x) => x !== a);
    const busy = overlap(a, start);
    if (busy) {
      fail(a, busy);
      continue;
    }
    const m = measure(a, start);
    const s: ScheduledAction = { action: a, start, end: start + m.duration, ...m, error: null };
    items.set(a.id, s);
    timeline.push(s);
    if (a.type !== 'wait') own.set(a.nodeId!, [...(own.get(a.nodeId!) ?? []), s]);
  }

  const order = actions.map((a) => items.get(a.id)!);
  return { items, order, timeline, cycleTime: Math.max(0, ...timeline.map((r) => r.end)), errorCount: order.length - timeline.length };
}

/** start に指定した工程が、target の開始条件の基準として選べるか（循環しないか）。 */
export function canReference(actions: Action[], targetId: string, candidateId: string): boolean {
  if (targetId === candidateId) return false;
  const byId = new Map(actions.map((a) => [a.id, a]));
  const stack = [candidateId];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (id === targetId) return false;
    if (seen.has(id)) continue;
    seen.add(id);
    const a = byId.get(id);
    if (a && a.start.type !== 'cycleStart') stack.push(...a.start.refs);
  }
  return true;
}

export function describeStart(a: Action, actions: Action[]): string {
  const name = (id: string) => {
    const i = actions.findIndex((x) => x.id === id);
    return i >= 0 ? `${i + 1}` : '?';
  };
  const delay = a.start.delay > 0 ? ` +${a.start.delay.toFixed(2)}s` : '';
  switch (a.start.type) {
    case 'cycleStart':
      return `サイクル開始${delay}`;
    case 'afterEnd':
      return `${a.start.refs.map(name).join('・') || '?'} 完了後${delay}`;
    case 'withStart':
      return `${name(a.start.refs[0] ?? '')} と同時${delay}`;
  }
}
