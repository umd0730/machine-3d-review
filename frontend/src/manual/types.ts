// 動画マニュアルの型定義。再生ステージ（隔離iframe）と演出オーバーレイが同じ座標系（1280×720）で連携する。
import type { prepareAiResult, applyAiResult } from '../app/aiCommands';
import type { addAction, addNode, addReview, groupSelection, moveNodes, updateAction, updateNode } from '../app/commands';
import type { transferToCad } from '../app/operations';
import type { createBranch } from '../app/proposalCommands';
import type { showHit, useCheck } from '../app/reviewCheck';
import type { createPickPlace } from '../app/robotCommands';
import type { CameraView, ProjectDoc } from '../domain/types';
import type { useAssets } from '../importers/assetStore';
import type { useAi } from '../store/aiStore';
import type { useCadTransfer } from '../store/cadTransferStore';
import type { useCompare } from '../store/compareStore';
import type { useDocument } from '../store/documentStore';
import type { ThemeName, useUi } from '../store/uiStore';
import type { selectStep } from '../ui/ActionTable';
import type { closeGap, refreshContacts, useContacts } from '../viewport/assembly';
import type { cameraApi } from '../viewport/controllers';

export const STAGE_W = 1280;
export const STAGE_H = 720;

export type ManualId =
  | 'view-3d'
  | 'add-and-move'
  | 'close-gap'
  | 'tree-and-lock'
  | 'cad-transfer'
  | 'motion-cycle'
  | 'carry-work'
  | 'robot-pick-place'
  | 'review-and-pin'
  | 'ai-assist'
  | 'proposal-compare';

export type ManualGroup = '基本・モデル' | '動作' | 'レビュー・AI・比較';

export type TargetSpec =
  | { kind: 'selector'; selector: string; text?: string; pad?: number }
  | { kind: 'part'; nodeId: string; local?: [number, number, number]; radius?: number }
  | { kind: 'point'; x: number; y: number; w?: number; h?: number };

export type MouseActionKind = 'left-click' | 'right-click' | 'left-drag' | 'right-drag' | 'wheel' | 'type';

export interface ManualSceneCard {
  kind?: 'intro' | 'external-ai';
  badge: string;
  title: string;
  sub?: string;
  flow?: readonly [string, string, string];
}

export interface ManualStep {
  at: number;
  chip: string;
  /** 14文字以内の短い行動ラベル（言葉に頼らず動画で伝えるため）。 */
  label: string;
}

export interface ManualEvent {
  at: number;
  run: (stage: ManualStageApi) => void;
}

export interface ManualCue {
  from: number;
  to: number;
  label?: string;
  sceneCard?: ManualSceneCard;
  zoom?: { scale: number; focus: TargetSpec };
  highlight?: TargetSpec;
  callout?: { target: TargetSpec; badge: string; caliper?: boolean };
  arrow?: { from: TargetSpec; to: TargetSpec };
  dragTrail?: { from: TargetSpec; to: TargetSpec };
  cursor?: { to: TargetSpec; clickAt?: number; pressDuration?: number };
  mouseAction?: { kind: MouseActionKind; sub?: string };
}

export interface ManualScenario {
  id: ManualId;
  group: ManualGroup;
  title: string;
  keywords: string[];
  duration: number;
  steps: ManualStep[];
  setup: (stage: ManualStageApi) => void;
  events: ManualEvent[];
  cues: ManualCue[];
  onFrame?: (stage: ManualStageApi, t: number) => void;
}

export type UiPatch = Partial<
  Pick<
    ReturnType<typeof useUi.getState>,
    | 'mode'
    | 'tool'
    | 'selection'
    | 'selectedActionId'
    | 'selectedReviewId'
    | 'time'
    | 'playing'
    | 'speed'
    | 'loop'
    | 'leftOpen'
    | 'rightOpen'
    | 'modelPanel'
    | 'aiOpen'
    | 'pickPlaceOpen'
    | 'selectedHit'
    | 'showFloorGrid'
    | 'commentDraft'
    | 'mateFrom'
    | 'teachPointId'
    | 'showDoneReviews'
    | 'expanded'
  >
>;

export interface ProceduralBoxSpec {
  size: [number, number, number];
  offset?: [number, number, number];
  color?: string;
}

export interface ProceduralPartSpec {
  path: string;
  name: string;
  size?: [number, number, number];
  boxes?: ProceduralBoxSpec[];
  position: [number, number, number];
  color: string;
}

export interface ManualStageApi {
  readonly ready: boolean;
  setTheme: (theme: ThemeName) => void;
  registerProceduralAsset: (file: string, rootName: string, parts: ProceduralPartSpec[]) => void;
  loadFixture: (doc: ProjectDoc, uiPatch?: UiPatch, camera?: CameraView | null) => void;
  rectOf: (selector: string, text?: string) => [number, number, number, number] | null;
  project3D: (nodeId: string, local?: [number, number, number]) => [number, number] | null;
  partScreenRect: (nodeId: string) => [number, number, number, number] | null;
  click: (selector: string, text?: string) => void;
  contextMenu: (selector: string) => void;
  clickMenuItem: (labelIncludes: string) => void;
  setInput: (selector: string, value: string) => void;
  focusInput: (selector: string) => void;
  typeInput: (selector: string, value: string, commitEnter?: boolean) => void;
  flush: (fn: () => void) => void;
  doc: typeof useDocument;
  ui: typeof useUi;
  ai: typeof useAi;
  compare: typeof useCompare;
  cadTransfer: typeof useCadTransfer;
  check: typeof useCheck;
  assets: typeof useAssets;
  contacts: typeof useContacts;
  cam: typeof cameraApi;
  ops: {
    addNode: typeof addNode;
    updateNode: typeof updateNode;
    moveNodes: typeof moveNodes;
    groupSelection: typeof groupSelection;
    closeGap: typeof closeGap;
    refreshContacts: typeof refreshContacts;
    transferToCad: typeof transferToCad;
    addAction: typeof addAction;
    updateAction: typeof updateAction;
    selectStep: typeof selectStep;
    createPickPlace: typeof createPickPlace;
    showHit: typeof showHit;
    addReview: typeof addReview;
    prepareAiResult: typeof prepareAiResult;
    applyAiResult: typeof applyAiResult;
    createBranch: typeof createBranch;
  };
}

export interface StageRect {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

export interface CameraZoom {
  z: number;
  tx: number;
  ty: number;
}

declare global {
  interface Window {
    __manualStage?: ManualStageApi;
  }
}
