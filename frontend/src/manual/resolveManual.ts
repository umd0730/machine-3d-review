// 右クリックした場所・部品・現在の作業段・ツールから、再生するマニュアルを自動選択する。
import { isCad } from '../domain/cadTransfer';
import { isRobot } from '../domain/linkage';
import type { SceneNode } from '../domain/types';
import type { Mode, ModelPanel, Tool } from '../store/uiStore';
import type { ManualId } from './types';

let lastRightDownNodeId: string | null = null;

export function setLastRightDownNode(nodeId: string | null) {
  lastRightDownNodeId = nodeId;
}

export function consumeLastRightDownNode(): string | null {
  const id = lastRightDownNodeId;
  lastRightDownNodeId = null;
  return id;
}

export function isEditableContextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) {
    const nonText = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file']);
    return !nonText.has(target.type.toLowerCase());
  }
  return false;
}

export function resolveManualForTreeNode(node: SceneNode): ManualId {
  if (isRobot(node)) return 'robot-pick-place';
  if (isCad(node)) return 'cad-transfer';
  return 'tree-and-lock';
}

export interface ManualContextInfo {
  mode: Mode;
  tool: Tool;
  aiOpen: boolean;
  modelPanel: ModelPanel;
  pickPlaceOpen: boolean;
  teachPointId: string | null;
  selectionNodes: SceneNode[];
  rightClickedNode?: SceneNode | null;
}

const VALID_IDS = new Set<ManualId>([
  'view-3d',
  'add-and-move',
  'close-gap',
  'tree-and-lock',
  'cad-transfer',
  'motion-cycle',
  'carry-work',
  'robot-pick-place',
  'review-and-pin',
  'ai-assist',
  'proposal-compare',
]);

const TESTID_MAP: Record<string, ManualId> = {
  contacts: 'close-gap',
  'tool-mate': 'close-gap',
  'snap-toggle': 'close-gap',
  'tool-select': 'add-and-move',
  'tool-move': 'add-and-move',
  'tool-rotate': 'add-and-move',
  'tool-resize': 'add-and-move',
  'add-palette': 'add-and-move',
  palette: 'add-and-move',
  'view-menu': 'view-3d',
  'fit-all': 'view-3d',
  'carry-section': 'carry-work',
  'robot-points': 'robot-pick-place',
  'point-motion': 'robot-pick-place',
  'add-step-pick': 'robot-pick-place',
  'import-cad': 'cad-transfer',
  'open-cad': 'cad-transfer',
  'cad-panel': 'cad-transfer',
  import: 'cad-transfer',
  'empty-import': 'cad-transfer',
  'ai-open': 'ai-assist',
  'ai-step-1': 'ai-assist',
  'ai-plan': 'ai-assist',
  'hit-ai': 'ai-assist',
  'empty-ai-new': 'ai-assist',
  'empty-ai-mcp': 'ai-assist',
  'proposal-menu': 'proposal-compare',
  'proposal-menu-body': 'proposal-compare',
  'mode-compare': 'proposal-compare',
  'mode-model': 'add-and-move',
  'mode-motion': 'motion-cycle',
  timeline: 'motion-cycle',
  play: 'motion-cycle',
  'mode-review': 'review-and-pin',
  'review-list': 'review-and-pin',
  'comment-tool': 'review-and-pin',
};

function findAttrManual(el: Element): ManualId | null {
  let cur: Element | null = el;
  while (cur) {
    const manual = cur.getAttribute('data-manual');
    if (manual && VALID_IDS.has(manual as ManualId)) return manual as ManualId;
    const tid = cur.getAttribute('data-testid');
    if (tid) {
      if (tid in TESTID_MAP) return TESTID_MAP[tid];
      if (tid.startsWith('contact-')) return 'close-gap';
      if (tid.startsWith('ai-')) return 'ai-assist';
      if (tid.startsWith('cad-')) return 'cad-transfer';
      if (tid.startsWith('proposal-')) return 'proposal-compare';
      if (tid.startsWith('hit-') || tid.startsWith('pin-')) return 'review-and-pin';
      if (tid.startsWith('step-') || tid.startsWith('bar-')) return 'motion-cycle';
    }
    cur = cur.parentElement;
  }
  return null;
}

export function resolveManualFromContext(target: EventTarget | null, ctx: ManualContextInfo): ManualId | null {
  if (isEditableContextTarget(target)) return null;

  if (target instanceof Element) {
    const explicit = findAttrManual(target);
    if (explicit) return explicit;

    const inViewport = !!target.closest('[data-testid="viewport"]');
    if (inViewport) {
      if (ctx.tool === 'mate') return 'close-gap';
      if (ctx.tool === 'comment') return 'review-and-pin';
      if (ctx.teachPointId) return 'robot-pick-place';
      const node = ctx.rightClickedNode;
      if (node) {
        if (isRobot(node)) return 'robot-pick-place';
        if (isCad(node)) return 'cad-transfer';
        if (ctx.mode === 'motion') return 'motion-cycle';
        if (ctx.mode === 'review') return 'review-and-pin';
        return 'add-and-move';
      }
      return 'view-3d';
    }
  }

  if (ctx.aiOpen) return 'ai-assist';
  if (ctx.mode === 'compare') return 'proposal-compare';
  if (ctx.mode === 'review') return 'review-and-pin';
  if (ctx.mode === 'motion') {
    if (ctx.pickPlaceOpen || ctx.teachPointId || ctx.selectionNodes.some(isRobot)) return 'robot-pick-place';
    return 'motion-cycle';
  }
  if (ctx.modelPanel === 'cad') return 'cad-transfer';
  return 'add-and-move';
}
