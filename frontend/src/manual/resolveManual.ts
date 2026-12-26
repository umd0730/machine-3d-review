// 右クリックした場所から、その場所の使い方が分かるマニュアルを選ぶ。
import { isCad } from '../domain/cadTransfer';
import { isRobot } from '../domain/linkage';
import type { SceneNode } from '../domain/types';
import type { ManualTopic } from '../store/manualStore';
import type { Mode, ModelPanel, Tool } from '../store/uiStore';

let rightDownNode: string | null = null;
/** 3D で右ボタンを押した部品を覚えておく。 */
export function setLastRightDownNode(nodeId: string | null) {
  rightDownNode = nodeId;
}
export function consumeLastRightDownNode(): string | null {
  const id = rightDownNode;
  rightDownNode = null;
  return id;
}

/** 文字を入力する欄か。貼り付けなどの標準のメニューを残す。 */
export function isEditableContextTarget(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file'].includes(target.type);
  return target instanceof HTMLElement && target.isContentEditable;
}

const PLACE: ManualTopic = { id: 'basics' };
const VIEW: ManualTopic = { id: 'basics', step: 3 };
const MOTION: ManualTopic = { id: 'basics', step: 4 };
const CYCLE: ManualTopic = { id: 'basics', step: 5 };

export const topicOfNode = (node: SceneNode): ManualTopic => ({ id: isRobot(node) ? 'robot' : isCad(node) ? 'cad' : 'organize' });

/** 画面の部品の data-testid と、マニュアルの対応。内側から外側へ順に調べる。 */
const PLACES: [RegExp, ManualTopic][] = [
  [/^(contacts$|contact-|tool-mate$|snap-toggle$)/, { id: 'attach' }],
  [/^(view-menu|fit-all)$/, VIEW],
  [/^(carry-section|action-start|add-return)$/, { id: 'push' }],
  [/^(robot-points|point-|open-pick-place|pp-|add-step-pick)/, { id: 'robot' }],
  [/^(import-cad|import|empty-import|open-cad|close-cad|cad-)/, { id: 'cad' }],
  [/^(ai-|hit-ai$|empty-ai-)/, { id: 'ai' }],
  [/^(proposal-|branch-|compare|mode-compare$)/, { id: 'compare' }],
  [/^(cycle-judge|action-speed)$/, CYCLE],
  [/^(mode-motion|timeline|step-|make-motion|play$|playbar$)/, MOTION],
  [/^(mode-review|review-|hit-|pin-|comment-tool)/, { id: 'review' }],
  [/^(save|save-status|file-menu|presentation)/, { id: 'save' }],
  [/^(mode-model|tool-|add-|palette$)/, PLACE],
];

export interface ManualContext {
  mode: Mode;
  tool: Tool;
  aiOpen: boolean;
  modelPanel: ModelPanel;
  pickPlaceOpen: boolean;
  teachPointId: string | null;
  selected: SceneNode[];
  /** 3D で右クリックした部品 */
  node: SceneNode | null;
}

/** 入力欄では null を返し、標準のメニューに任せる。 */
export function resolveManual(target: EventTarget | null, ctx: ManualContext): ManualTopic | null {
  if (isEditableContextTarget(target)) return null;
  const el = target instanceof Element ? target : null;
  for (let e = el; e; e = e.parentElement) {
    const id = e.getAttribute('data-testid');
    const hit = id && PLACES.find(([re]) => re.test(id));
    if (hit) return hit[1];
  }
  const robot = !!ctx.teachPointId || ctx.pickPlaceOpen;
  if (el?.closest('[data-testid="viewport"]')) {
    if (ctx.tool === 'mate') return { id: 'attach' };
    if (ctx.tool === 'comment') return { id: 'review' };
    if (robot || (ctx.node && isRobot(ctx.node))) return { id: 'robot' };
    if (!ctx.node) return VIEW;
    if (isCad(ctx.node)) return { id: 'cad' };
    return ctx.mode === 'motion' ? MOTION : ctx.mode === 'review' ? { id: 'review' } : PLACE;
  }
  if (ctx.aiOpen) return { id: 'ai' };
  if (ctx.mode === 'compare') return { id: 'compare' };
  if (ctx.mode === 'review') return { id: 'review' };
  if (ctx.mode === 'motion') return robot || ctx.selected.some(isRobot) ? { id: 'robot' } : MOTION;
  if (ctx.modelPanel === 'cad') return { id: 'cad' };
  const [one] = ctx.selected;
  return one && el?.closest('[data-testid="left-panel"]') ? topicOfNode(one) : PLACE;
}
