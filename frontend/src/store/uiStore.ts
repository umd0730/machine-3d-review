// 画面の状態（選択・ツール・再生・レイアウト・表示設定）。文書には保存しない。
import { create } from 'zustand';
import type { NodeKind, Vec3 } from '../domain/types';
import { getSetting, setSetting } from './settings';

export type Mode = 'model' | 'motion' | 'review' | 'compare';
export type Tool = 'select' | 'move' | 'rotate' | 'resize' | 'mate' | 'comment' | 'range';
/** 3D 上で部品を動かす・変形するツール（ギズモを出す）。 */
export const EDIT_TOOLS: readonly Tool[] = ['move', 'rotate', 'resize'];
/** 3D 上のドラッグで部品を囲む状態か。ほかの段へ移っている間は、ドラッグを見回す操作に戻す。 */
export const rangeSelecting = (s: Pick<UiState, 'tool' | 'mode' | 'aiOpen' | 'presentation'>) => s.tool === 'range' && s.mode === 'model' && !s.aiOpen && !s.presentation;
export type ThemeName = 'dark' | 'light';
/** モデル作成の左パネルに出す内容。 */
export type ModelPanel = 'tree' | 'add' | 'cad';

export interface CommentDraft {
  nodeId: string | null;
  local: Vec3;
  /** 干渉から登録する場合の、部品の組と要約の案 */
  hitKey?: string;
  title?: string;
}

/** 「面を合わせる」で、先に選んだ（動かす側の）面。 */
export interface MateFace {
  /** 動かす部品。クリックした部品を含むグループを選んでいれば、そのグループ */
  moveId: string;
  nodeId: string;
  point: Vec3;
  normal: Vec3;
}

interface UiState {
  mode: Mode;
  tool: Tool;
  selection: string[];
  selectedActionId: string | null;
  selectedReviewId: string | null;
  time: number;
  playing: boolean;
  speed: number;
  loop: boolean;
  theme: ThemeName;
  presentation: boolean;
  /** 一覧のパネル（部品の一覧・工程表）を出しているか */
  leftOpen: boolean;
  /** 右のパネル（部品・工程の設定、レビューの一覧）を出しているか */
  rightOpen: boolean;
  modelPanel: ModelPanel;
  /** AI のパネルを右に開いているか */
  aiOpen: boolean;
  /** 「ロボットで取って置く」の入力中 */
  pickPlaceOpen: boolean;
  /** レビューで選んでいる干渉（部品の組） */
  selectedHit: string | null;
  showFloorGrid: boolean;
  commandOpen: boolean;
  helpOpen: boolean;
  licenseOpen: boolean;
  settingsOpen: boolean;
  commentDraft: CommentDraft | null;
  mateFrom: MateFace | null;
  /** 3D で動かして直している、ロボットの登録位置 */
  teachPointId: string | null;
  showDoneReviews: boolean;
  /** 部品構成で展開しているノード */
  expanded: Record<string, boolean>;
  busy: string | null; // 時間のかかる処理の説明（取込中など）
  stopBusy: (() => void) | null; // 処理を途中で止める操作。止められない処理なら null
  /** 3Dへ置くためにドラッグしている部品の種類 */
  draggingKind: NodeKind | null;
  /** ギズモで操作中の値（「X 120 / Y 0 / Z 300 mm」など）。操作していなければ null */
  liveEdit: string | null;

  setMode: (m: Mode) => void;
  setTool: (t: Tool) => void;
  select: (ids: string[], opts?: { additive?: boolean }) => void;
  selectAction: (id: string | null) => void;
  selectReview: (id: string | null) => void;
  setTime: (t: number) => void;
  setPlaying: (p: boolean) => void;
  setSpeed: (s: number) => void;
  setLoop: (l: boolean) => void;
  setTheme: (t: ThemeName) => void;
  setPresentation: (p: boolean) => void;
  setLeftOpen: (o: boolean) => void;
  setRightOpen: (o: boolean) => void;
  setModelPanel: (p: ModelPanel) => void;
  setAiOpen: (o: boolean) => void;
  setPickPlaceOpen: (o: boolean) => void;
  selectHit: (key: string | null) => void;
  setShowFloorGrid: (v: boolean) => void;
  setCommandOpen: (o: boolean) => void;
  setHelpOpen: (o: boolean) => void;
  setLicenseOpen: (o: boolean) => void;
  setSettingsOpen: (o: boolean) => void;
  setCommentDraft: (d: CommentDraft | null) => void;
  setMateFrom: (f: MateFace | null) => void;
  setTeachPoint: (id: string | null) => void;
  setShowDoneReviews: (v: boolean) => void;
  setExpanded: (id: string, v: boolean) => void;
  setBusy: (b: string | null, stop?: () => void) => void;
  setDraggingKind: (k: NodeKind | null) => void;
  setLiveEdit: (v: string | null) => void;
}

// 標準は明るい表示。利用者が暗い表示を選んだ場合は維持する
const loadTheme = (): ThemeName => (getSetting('theme') === 'dark' ? 'dark' : 'light');

export const useUi = create<UiState>((set) => ({
  mode: 'motion',
  tool: 'select',
  selection: [],
  selectedActionId: null,
  selectedReviewId: null,
  time: 0,
  playing: false,
  speed: 1,
  loop: true,
  theme: loadTheme(),
  presentation: false,
  leftOpen: true,
  rightOpen: true,
  modelPanel: 'tree',
  aiOpen: false,
  pickPlaceOpen: false,
  selectedHit: null,
  showFloorGrid: true,
  commandOpen: false,
  helpOpen: false,
  licenseOpen: false,
  settingsOpen: false,
  commentDraft: null,
  mateFrom: null,
  teachPointId: null,
  showDoneReviews: false,
  expanded: {},
  busy: null,
  stopBusy: null,
  draggingKind: null,
  liveEdit: null,

  // 段を移るときは、その段のパネルをすべて出す。AIへの依頼の入力内容は aiStore に残る
  setMode: (mode) =>
    set((s) => ({
      mode,
      aiOpen: false,
      teachPointId: null,
      selectedActionId: mode === 'motion' ? s.selectedActionId : null,
      selectedHit: mode === 'review' ? s.selectedHit : null,
      ...(mode === s.mode ? {} : { leftOpen: true, rightOpen: true, modelPanel: 'tree' as const, pickPlaceOpen: false }),
      // レビュー中に部品を動かしてしまわないよう、編集用のツールは外す
      ...(mode === 'review' && s.tool !== 'comment' ? { tool: 'select' as const, mateFrom: null } : {}),
      // 比較は複数の案を同時に再生するため、時刻の意味が変わる。編集中の対象も持ち込まない
      ...((mode === 'compare') !== (s.mode === 'compare') ? { time: 0, playing: false } : {}),
      ...(mode === 'compare' ? { selection: [], selectedActionId: null, selectedReviewId: null, selectedHit: null, commentDraft: null, mateFrom: null, tool: 'select' as const } : {}),
    })),
  setTool: (tool) =>
    set((s) => {
      if ((s.mode === 'review' || s.aiOpen) && tool !== 'select' && tool !== 'comment') return {};
      return { tool, mateFrom: null, commentDraft: tool === 'comment' ? s.commentDraft : null };
    }),
  select: (ids, opts) =>
    set((s) => {
      const panel = { teachPointId: null, ...(s.mode === 'motion' ? { selectedActionId: null } : {}) };
      if (!opts?.additive) return { selection: ids, ...panel };
      const cur = new Set(s.selection);
      for (const id of ids) {
        if (cur.has(id)) cur.delete(id);
        else cur.add(id);
      }
      return { selection: [...cur], ...panel };
    }),
  selectAction: (selectedActionId) => set((s) => ({ selectedActionId, teachPointId: null, ...(selectedActionId ? { pickPlaceOpen: false, rightOpen: s.mode === 'motion' ? true : s.rightOpen } : {}) })),
  selectReview: (selectedReviewId) => set((s) => ({ selectedReviewId, ...(selectedReviewId ? { selectedHit: null, rightOpen: s.mode === 'review' ? true : s.rightOpen } : {}) })),
  setTime: (time) => set({ time: Math.max(0, time) }),
  setPlaying: (playing) => set({ playing }),
  setSpeed: (speed) => set({ speed }),
  setLoop: (loop) => set({ loop }),
  setTheme: (theme) => {
    setSetting('theme', theme);
    set({ theme });
  },
  setPresentation: (presentation) => set({ presentation }),
  setLeftOpen: (leftOpen) => set({ leftOpen }),
  setRightOpen: (rightOpen) => set({ rightOpen }),
  setModelPanel: (modelPanel) => set({ modelPanel, leftOpen: true }),
  // 依頼の内容を選ぶ間に、部品を動かさないようにする。比較画面では3Dの形が違うため、レビューへ移る
  setAiOpen: (aiOpen) =>
    set((s) => (aiOpen ? { aiOpen, tool: 'select' as const, mateFrom: null, commentDraft: null, teachPointId: null, ...(s.mode === 'compare' ? { mode: 'review' as const, time: 0, playing: false } : {}) } : { aiOpen })),
  setPickPlaceOpen: (pickPlaceOpen) => set(pickPlaceOpen ? { pickPlaceOpen, selectedActionId: null, teachPointId: null, rightOpen: true } : { pickPlaceOpen }),
  // 関係のない部品の選択枠が、干渉の場所と紛れないようにする
  selectHit: (selectedHit) => set(selectedHit ? { selectedHit, selectedReviewId: null, selection: [] } : { selectedHit }),
  setShowFloorGrid: (showFloorGrid) => set({ showFloorGrid }),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setHelpOpen: (helpOpen) => set({ helpOpen }),
  setLicenseOpen: (licenseOpen) => set({ licenseOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setCommentDraft: (commentDraft) => set({ commentDraft }),
  setMateFrom: (mateFrom) => set({ mateFrom }),
  // 位置を直す間は、面合わせやコメントのクリックと混ざらないようにする
  setTeachPoint: (teachPointId) => set((s) => ({ teachPointId, ...(teachPointId ? { playing: false, mateFrom: null, commentDraft: null, tool: s.tool === 'rotate' ? 'rotate' : 'move' } : {}) })),
  setShowDoneReviews: (showDoneReviews) => set({ showDoneReviews }),
  setExpanded: (id, v) => set((s) => ({ expanded: { ...s.expanded, [id]: v } })),
  setBusy: (busy, stop) => set({ busy, stopBusy: stop ?? null }),
  setDraggingKind: (draggingKind) => set({ draggingKind }),
  setLiveEdit: (liveEdit) => set({ liveEdit }),
}));
