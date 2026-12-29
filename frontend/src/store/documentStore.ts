// プロジェクト文書と編集履歴（元に戻す／やり直し）。
import { produce, setAutoFreeze } from 'immer';
import { create } from 'zustand';
import { buildPoseIndex, type PoseIndex } from '../domain/pose';
import { computeSchedule, type Schedule } from '../domain/schedule';
import { createSampleProject } from '../domain/sample';
import type { ProjectDoc } from '../domain/types';

// 3D 側で文書のオブジェクトを読み取り専用で参照するため、凍結は不要（大きな取込データで遅くなる）。
setAutoFreeze(false);

const HISTORY_LIMIT = 200;

/** だれの操作か。AI には、利用者の操作を元に戻させないために区別する。 */
export type EditSource = 'user' | 'ai';

interface HistoryEntry {
  doc: ProjectDoc;
  label: string;
  source: EditSource;
}

let editSource: EditSource = 'user';

/** fn の中の変更を、外部 AI による操作として履歴に残す。 */
export function editAsAi<T>(fn: () => T): T {
  editSource = 'ai';
  try {
    return fn();
  } finally {
    editSource = 'user';
  }
}

export type SaveStatus =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'saved'; at: string }
  | { status: 'error'; message: string };

interface DocumentState {
  doc: ProjectDoc;
  /** 文書が変わるたびに増える番号。元に戻しても前の値には戻らない。 */
  revision: number;
  schedule: Schedule;
  poseIndex: PoseIndex;
  past: HistoryEntry[];
  future: HistoryEntry[];
  /** 最後に保存（または読込）した時点の文書。参照が同じなら未変更。 */
  savedDoc: ProjectDoc;
  filePath: string | null;
  workspaceId: string;
  /** 文書を読み込むたびに増える番号。保存中に別の装置へ切り替わったことを見分ける。 */
  session: number;
  /** 読み込んだ内容がファイルと違う（変換・補正・復元した）ため、利用者が一度保存するまで自動保存しない。 */
  holdAutoSave: boolean;
  save: SaveStatus;
  lastMergeKey: string | null;
  lastMergeAt: number;

  /**
   * 文書を変更して履歴に積む。mergeKey が直前と同じで短時間なら1つの操作にまとめる
   * （数値入力の連続変更などで履歴が細かくなりすぎないようにする）。dragKey のキーは、途中で手を止めても1つにまとめる。
   * recipe が文書を返した場合は、それに置き換える。
   */
  apply: (label: string, recipe: (draft: ProjectDoc) => void | ProjectDoc, mergeKey?: string) => void;
  undo: () => string | null;
  redo: () => string | null;
  load: (doc: ProjectDoc, opts: { filePath: string | null; workspaceId: string; markSaved: boolean; holdAutoSave?: boolean }) => void;
  setSave: (s: SaveStatus) => void;
  markSaved: (doc: ProjectDoc, filePath: string) => void;
  setWorkspace: (id: string) => void;
}

const DRAG = 'drag:';
/** 1回のドラッグ中の変更を、かかった時間によらず1件にまとめるための mergeKey。ドラッグを始めるたびに作る。 */
export const dragKey = (target: string) => `${DRAG}${target}:${Date.now()}`;

const derive = (doc: ProjectDoc) => {
  const schedule = computeSchedule(doc);
  return { schedule, poseIndex: buildPoseIndex(schedule, doc.nodes) };
};

const initial = createSampleProject();

export const useDocument = create<DocumentState>((set, get) => ({
  doc: initial,
  revision: 0,
  ...derive(initial),
  past: [],
  future: [],
  savedDoc: initial,
  filePath: null,
  workspaceId: '',
  session: 0,
  holdAutoSave: false,
  save: { status: 'idle' },
  lastMergeKey: null,
  lastMergeAt: 0,

  apply: (label, recipe, mergeKey) => {
    const { doc, past, revision, lastMergeKey, lastMergeAt } = get();
    const next = produce(doc, recipe);
    if (next === doc) return;
    const now = Date.now();
    // AI の操作はまとめず、1回の呼び出しを1件にする
    const merge = editSource === 'user' && mergeKey !== undefined && mergeKey === lastMergeKey && (mergeKey.startsWith(DRAG) || now - lastMergeAt < 1500) && past.length > 0;
    set({
      doc: next,
      revision: revision + 1,
      ...derive(next),
      past: merge ? past : [...past, { doc, label: editSource === 'ai' ? `AI：${label}` : label, source: editSource }].slice(-HISTORY_LIMIT),
      future: [],
      lastMergeKey: editSource === 'user' ? (mergeKey ?? null) : null,
      lastMergeAt: now,
    });
  },

  undo: () => {
    const { past, future, doc, revision } = get();
    const prev = past[past.length - 1];
    if (!prev) return null;
    set({
      doc: prev.doc,
      revision: revision + 1,
      ...derive(prev.doc),
      past: past.slice(0, -1),
      future: [{ ...prev, doc }, ...future],
      lastMergeKey: null,
    });
    return prev.label;
  },

  redo: () => {
    const { past, future, doc, revision } = get();
    const next = future[0];
    if (!next) return null;
    set({
      doc: next.doc,
      revision: revision + 1,
      ...derive(next.doc),
      past: [...past, { ...next, doc }],
      future: future.slice(1),
      lastMergeKey: null,
    });
    return next.label;
  },

  load: (doc, { filePath, workspaceId, markSaved, holdAutoSave = false }) =>
    set({
      doc,
      revision: get().revision + 1,
      ...derive(doc),
      past: [],
      future: [],
      savedDoc: markSaved ? doc : ({} as ProjectDoc),
      filePath,
      workspaceId,
      session: get().session + 1,
      holdAutoSave,
      save: { status: 'idle' },
      lastMergeKey: null,
    }),

  setSave: (save) => set({ save }),
  markSaved: (doc, filePath) => set({ savedDoc: doc, filePath, holdAutoSave: false, save: { status: 'saved', at: new Date().toISOString() } }),
  setWorkspace: (workspaceId) => set({ workspaceId }),
}));

export const isDirty = (s: Pick<DocumentState, 'doc' | 'savedDoc'>) => s.doc !== s.savedDoc;
