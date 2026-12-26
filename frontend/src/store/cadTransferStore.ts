// 「仮部品をCAD部品に差し替える」の途中の状態。段を移っても続きから進められるよう、画面の外で持つ。
import { create } from 'zustand';
import type { CadSource } from '../domain/cadTransfer';

interface CadTransferState {
  /** 差し替えた仮部品と差し替え先。元に戻すと動きが仮部品へ戻るため、画面では今の文書と突き合わせて使う */
  moved: Record<string, { source: CadSource; to: string }>;
  /** 利用者が選んだ差し替え先 */
  picks: Record<string, string>;
}

export const useCadTransfer = create<CadTransferState>(() => ({ moved: {}, picks: {} }));
