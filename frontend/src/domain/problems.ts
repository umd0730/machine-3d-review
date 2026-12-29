// 工程の間に取れない姿勢（手先が届かない・ストロークを超えるなど）の確認。
import { isRobot, linkPose } from './linkage';
import { ownMotion, type PoseIndex } from './pose';
import { motionToPose, poseProblem } from './robot';
import type { Schedule, ScheduledAction } from './schedule';
import type { Action, SceneNode } from './types';

/** 工程の途中に取れない姿勢があれば、その説明と、最初に見つかった時刻。 */
export function actionProblem(action: Action, node: SceneNode | undefined, s: ScheduledAction | undefined, index: PoseIndex): { text: string; time: number } | null {
  if (!node || !s || s.error || action.type === 'wait') return null;
  for (let i = 1; i <= 16; i++) {
    const time = s.start + (s.duration * i) / 16;
    const motion = ownMotion(node.id, index, time);
    const text = action.type === 'point' && isRobot(node) ? poseProblem(node, motionToPose(node, motion)) : linkPose(node, motion)?.problem;
    if (text) return { text, time };
  }
  return null;
}

export interface MotionProblem {
  action: Action;
  no: number;
  text: string;
  /** 確認する時刻。計算できない工程なら null */
  time: number | null;
}

/** 計算できない工程と、届かない位置のある工程。 */
export function motionProblems(nodes: SceneNode[], schedule: Schedule, index: PoseIndex): MotionProblem[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return schedule.order.flatMap((s, i): MotionProblem[] => {
    if (s.error) return [{ action: s.action, no: i + 1, text: s.error, time: null }];
    const p = actionProblem(s.action, byId.get(s.action.nodeId ?? ''), s, index);
    return p ? [{ action: s.action, no: i + 1, ...p }] : [];
  });
}
