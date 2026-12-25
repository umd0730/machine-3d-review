// 「構想からCADへ引き継ぐ」の途中の状態。段を移っても続きから進められるよう、画面の外で持つ。
import { create } from 'zustand';
import type { CadSource } from '../domain/cadTransfer';

interface CadTransferState {
  /** 移した部品と移し先。元に戻すと動きが構想の部品へ戻るため、画面では今の文書と突き合わせて使う */
  moved: Record<string, { source: CadSource; to: string }>;
  /** 利用者が選んだ移し先 */
  picks: Record<string, string>;
}

export const useCadTransfer = create<CadTransferState>(() => ({ moved: {}, picks: {} }));
