// AI連携の入力途中の内容。閉じても消えないよう画面の外で持つ（文書には保存しない）。
import { create } from 'zustand';
import { emptyNewMachineForm, type ChangeScope, type NewMachineForm, type UnknownPolicy } from '../ai/prompt';
import { useUi } from './uiStore';

/** 今の装置を直す／新しい装置を作る */
export type AiTask = 'fix' | 'new';

/** 結果の受け取り方。paste=回答を取り込む、mcp=AIがアプリを直接操作する */
export type AiMethod = 'paste' | 'mcp';

export interface ReviewDraft {
  nodeIds: string[];
  scope: ChangeScope;
  note: string;
}

interface AiState {
  task: AiTask;
  /** 選ぶまでは null。直接操作を受け付けていれば mcp、いなければ paste として扱う */
  method: AiMethod | null;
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

  /** AI のパネルを開く。直す対象を渡せば、それだけを選んだ状態にする */
  open: (task?: AiTask, pick?: { reviews?: string[]; hits?: string[] }) => void;
  close: () => void;
  setTask: (t: AiTask) => void;
  setMethod: (m: AiMethod) => void;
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
  method: null,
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
  setMethod: (method) => set({ method }),
  setPicked: (picked) => set({ picked }),
  setPickedHits: (pickedHits) => set({ pickedHits }),
  setDraft: (id, d) => set((s) => ({ drafts: { ...s.drafts, [id]: d } })),
  setNote: (note) => set({ note }),
  setPolicy: (policy) => set({ policy }),
  setNewForm: (patch) => set((s) => ({ newForm: { ...s.newForm, ...patch } })),
  resetNewForm: () => set({ newForm: emptyNewMachineForm() }),
  setImportText: (importText) => set({ importText }),
}));
