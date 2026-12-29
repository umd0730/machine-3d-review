// 「CAD部品と今の部品を入れ替える」の途中の状態。段を移っても続きから進められるよう、画面の外で持つ。
import { create } from 'zustand';
import type { CadSource } from '../domain/cadTransfer';

interface CadTransferState {
  /** 差し替えた部品と差し替え先。元に戻すと動きが元の部品へ戻るため、画面では今の文書と突き合わせて使う */
  moved: Record<string, { source: CadSource; to: string }>;
  /** CAD部品ごとに、利用者が選んだ「入れ替える部品」。選んでいないCAD部品は、候補を使う */
  picks: Record<string, string[]>;
}

export const useCadTransfer = create<CadTransferState>(() => ({ moved: {}, picks: {} }));
