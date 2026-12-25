// AI連携の入力途中の内容。閉じても消えないよう画面の外で持つ（文書には保存しない）。
import { create } from 'zustand';
import { emptyNewMachineForm, type ChangeScope, type NewMachineForm, type UnknownPolicy } from '../ai/prompt';
import { useUi } from './uiStore';

/** 今の装置を直す／新しい装置を作る */
export type AiTask = 'fix' | 'new';

export interface ReviewDraft {
  nodeIds: string[];
  scope: ChangeScope;
  note: string;
}

interface AiState {
  task: AiTask;
  /** 指示に含める指摘の id */
  picked: string[];
  /** 指示に含める干渉（部品の組のキー） */
  pickedHits: string[];
  /** 指摘・干渉ごとの、変えてよい部品と範囲 */
  drafts: Record<string, ReviewDraft>;
  /** 指示全体への補足 */
  note: string;
  policy: UnknownPolicy;
  newForm: NewMachineForm;
  importText: string;

  /** 「AIに頼む」を開く。直す対象を渡せば、それだけを選んだ状態にする */
  open: (task?: AiTask, pick?: { reviews?: string[]; hits?: string[] }) => void;
  close: () => void;
  setTask: (t: AiTask) => void;
  setPicked: (ids: string[]) => void;
  setPickedHits: (keys: string[]) => void;
  setDraft: (id: string, d: ReviewDraft) => void;
  setNote: (t: string) => void;
  setPolicy: (p: UnknownPolicy) => void;
  setNewForm: (patch: Partial<NewMachineForm>) => void;
  resetNewForm: () => void;
  setImportText: (t: string) => void;
}

export const useAi = create<AiState>((set) => ({
  task: 'fix',
  picked: [],
  pickedHits: [],
  drafts: {},
  note: '',
  policy: 'ask',
  newForm: emptyNewMachineForm(),
  importText: '',

  open: (task, pick) => {
    set({ ...(task ? { task } : {}), ...(pick ? { picked: pick.reviews ?? [], pickedHits: pick.hits ?? [] } : {}) });
    useUi.getState().setAiOpen(true);
  },
  close: () => useUi.getState().setAiOpen(false),
  setTask: (task) => set({ task }),
  setPicked: (picked) => set({ picked }),
  setPickedHits: (pickedHits) => set({ pickedHits }),
  setDraft: (id, d) => set((s) => ({ drafts: { ...s.drafts, [id]: d } })),
  setNote: (note) => set({ note }),
  setPolicy: (policy) => set({ policy }),
  setNewForm: (patch) => set((s) => ({ newForm: { ...s.newForm, ...patch } })),
  resetNewForm: () => set({ newForm: emptyNewMachineForm() }),
  setImportText: (importText) => set({ importText }),
}));
