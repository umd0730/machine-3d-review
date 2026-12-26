// 動画マニュアルの開閉・再生・右クリックメニューの状態。プロジェクト文書には保存しない。
import { create } from 'zustand';
import type { ManualId } from '../manual/types';
import { useUi } from './uiStore';

export type ManualSpeed = 0.5 | 1 | 1.5;

export interface ManualContextMenuState {
  x: number;
  y: number;
  manualId: ManualId;
}

interface ManualState {
  open: boolean;
  manualId: ManualId;
  autoSelected: boolean;
  playing: boolean;
  time: number;
  speed: ManualSpeed;
  loop: boolean;
  contextMenu: ManualContextMenuState | null;

  playManual: (id: ManualId, opts?: { autoSelected?: boolean }) => void;
  selectManual: (id: ManualId) => void;
  closeManual: () => void;
  setTime: (time: number) => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: ManualSpeed) => void;
  setLoop: (loop: boolean) => void;
  openContextMenu: (x: number, y: number, manualId: ManualId) => void;
  closeContextMenu: () => void;
}

export const useManual = create<ManualState>((set) => ({
  open: false,
  manualId: 'view-3d',
  autoSelected: false,
  playing: false,
  time: 0,
  speed: 1,
  loop: true,
  contextMenu: null,

  playManual: (manualId, opts) => {
    const ui = useUi.getState();
    ui.setPlaying(false);
    ui.setCommandOpen(false);
    set({
      open: true,
      manualId,
      autoSelected: !!opts?.autoSelected,
      playing: true,
      time: 0,
      contextMenu: null,
    });
  },
  selectManual: (manualId) =>
    set({
      manualId,
      autoSelected: false,
      playing: true,
      time: 0,
    }),
  closeManual: () => set({ open: false, playing: false }),
  setTime: (time) => set({ time: Math.max(0, time) }),
  setPlaying: (playing) => set({ playing }),
  setSpeed: (speed) => set({ speed }),
  setLoop: (loop) => set({ loop }),
  openContextMenu: (x, y, manualId) => set({ contextMenu: { x, y, manualId } }),
  closeContextMenu: () => set({ contextMenu: null }),
}));
