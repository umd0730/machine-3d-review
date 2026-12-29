// AI連携の入力途中の内容。閉じても消えないよう画面の外で持つ（文書には保存しない）。
import { create } from 'zustand';
import { emptyNewMachineForm, type ChangeScope, type ExtraRequest, type NewMachineForm, type UnknownPolicy } from '../ai/prompt';
import { useUi } from './uiStore';

/** 結果の受け取り方。paste=回答を取り込む、mcp=AIがアプリを直接操作する */
export type AiMethod = 'paste' | 'mcp';

export interface ReviewDraft {
  nodeIds: string[];
  scope: ChangeScope;
  note: string;
}

/** 指摘と干渉以外で頼むこと。picked は、指示に含めるか */
export interface ExtraItem extends ExtraRequest {
  id: string;
  picked: boolean;
}

interface AiState {
  /** 選ぶまでは null。直接操作を受け付けていれば mcp、いなければ paste として扱う */
  method: AiMethod | null;
  /** 指示に含める指摘の id */
  picked: string[];
  /** 指示に含める干渉（部品の組のキー） */
  pickedHits: string[];
  /** 指摘・干渉ごとの、変えてよい部品と範囲 */
  drafts: Record<string, ReviewDraft>;
  /** 指摘と干渉以外で頼むこと */
  extras: ExtraItem[];
  policy: UnknownPolicy;
  newForm: NewMachineForm;
  importText: string;

  /** AI のパネルを開く。直す対象を渡せば、それだけを選んだ状態にする */
  open: (pick?: { reviews?: string[]; hits?: string[] }) => void;
  close: () => void;
  setMethod: (m: AiMethod) => void;
  setPicked: (ids: string[]) => void;
  setPickedHits: (keys: string[]) => void;
  setDraft: (id: string, d: ReviewDraft) => void;
  /** 書く欄を1つ足して、その id を返す。まだ何も書いていない欄があれば、それを使う */
  addExtra: () => string;
  setExtra: (id: string, patch: Partial<Omit<ExtraItem, 'id'>>) => void;
  removeExtra: (id: string) => void;
  setPolicy: (p: UnknownPolicy) => void;
  setNewForm: (patch: Partial<NewMachineForm>) => void;
  resetNewForm: () => void;
  setImportText: (t: string) => void;
}

export const useAi = create<AiState>((set, get) => ({
  method: null,
  picked: [],
  pickedHits: [],
  drafts: {},
  extras: [],
  policy: 'ask',
  newForm: emptyNewMachineForm(),
  importText: '',

  open: (pick) => {
    if (pick) set((s) => ({ picked: pick.reviews ?? [], pickedHits: pick.hits ?? [], extras: s.extras.map((e) => ({ ...e, picked: false })) }));
    useUi.getState().setAiOpen(true);
  },
  close: () => useUi.getState().setAiOpen(false),
  setMethod: (method) => set({ method }),
  setPicked: (picked) => set({ picked }),
  setPickedHits: (pickedHits) => set({ pickedHits }),
  setDraft: (id, d) => set((s) => ({ drafts: { ...s.drafts, [id]: d } })),
  addExtra: () => {
    const blank = get().extras.find((e) => !e.text.trim());
    const id = blank?.id ?? crypto.randomUUID();
    if (blank) get().setExtra(id, { picked: true });
    else set((s) => ({ extras: [...s.extras, { id, picked: true, text: '', nodeIds: [], scope: 'auto' }] }));
    return id;
  },
  setExtra: (id, patch) => set((s) => ({ extras: s.extras.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
  removeExtra: (id) => set((s) => ({ extras: s.extras.filter((e) => e.id !== id) })),
  setPolicy: (policy) => set({ policy }),
  setNewForm: (patch) => set((s) => ({ newForm: { ...s.newForm, ...patch } })),
  resetNewForm: () => set({ newForm: emptyNewMachineForm() }),
  setImportText: (importText) => set({ importText }),
}));
