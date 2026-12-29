// 動画マニュアルの開閉と、初めて起動したときの案内。装置のファイルには保存しない。
import { create } from 'zustand';
import type { ManualId } from '../manual/types';
import { getSetting, setSetting } from './settings';
import { useUi, type CommentDraft } from './uiStore';

/** 開くマニュアル。chapter を渡すと、その区切りから見せる */
export interface ManualTopic {
  id: ManualId;
  chapter?: number;
}

interface ManualState {
  open: boolean;
  /** 見ているマニュアル。null なら一覧 */
  topic: ManualTopic | null;
  /** 再生の速さ。次に開くマニュアルにも使い、アプリを閉じると標準に戻る */
  speed: number;
  introOpen: boolean;
  /** 右クリックメニュー。anchor は、3Dの部品の上なら、指摘を付ける位置 */
  contextMenu: { x: number; y: number; topic: ManualTopic; inViewport: boolean; anchor: CommentDraft | null } | null;
  show: (topic: ManualTopic | null) => void;
  close: () => void;
  /** 案内は、利用者ごとに一度だけ出す */
  offerIntro: () => void;
  closeIntro: () => void;
  setContextMenu: (m: ManualState['contextMenu']) => void;
}

export const useManual = create<ManualState>((set) => ({
  open: false,
  topic: null,
  speed: 1,
  introOpen: false,
  contextMenu: null,
  show: (topic) => {
    const ui = useUi.getState();
    ui.setPlaying(false);
    ui.setCommandOpen(false);
    set({ open: true, topic, contextMenu: null });
  },
  close: () => set({ open: false }),
  offerIntro: () => {
    if (getSetting('manualIntro') !== true) set({ introOpen: true });
  },
  closeIntro: () => {
    setSetting('manualIntro', true);
    set({ introOpen: false });
  },
  setContextMenu: (contextMenu) => set({ contextMenu }),
}));
