// いまの画面の状態での割り付け。パネル・3Dの投影・通知の位置が、同じ値を使う。
import { useSyncExternalStore } from 'react';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { dockInsets, NARROW_W, type DockState, type Insets } from './placement';

export const isEmptyDoc = () => {
  const { doc } = useDocument.getState();
  return !doc.nodes.length && !doc.scenario.actions.length;
};

export function dockState(): DockState {
  const ui = useUi.getState();
  const { doc } = useDocument.getState();
  return {
    mode: ui.mode,
    leftOpen: ui.leftOpen,
    rightOpen: ui.rightOpen,
    modelPanel: ui.modelPanel,
    aiOpen: ui.aiOpen,
    presentation: ui.presentation,
    empty: ui.mode === 'model' && isEmptyDoc(),
    teaching: ui.mode === 'motion' && !!ui.selectedActionId && doc.scenario.actions.some((a) => a.id === ui.selectedActionId && a.type === 'point'),
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

/** 値が変わらない間は同じ物を返し、再生中に毎フレーム描き直さないようにする。 */
function cached<T extends object>(read: () => T): () => T {
  let last: T | null = null;
  return () => {
    const next = read();
    if (last && (Object.keys(next) as (keyof T)[]).every((k) => next[k] === last![k])) return last;
    return (last = next);
  };
}

function subscribe(cb: () => void) {
  const off = [useUi.subscribe(cb), useDocument.subscribe(cb)];
  window.addEventListener('resize', cb);
  return () => {
    off.forEach((f) => f());
    window.removeEventListener('resize', cb);
  };
}

const state = cached(dockState);
export const useDockState = () => useSyncExternalStore(subscribe, state);
const insets = cached<Insets>(() => dockInsets(state()));
export const useDock = () => useSyncExternalStore(subscribe, insets);
/** 幅の狭い画面か。文字の一部を省く。 */
export const useNarrow = () => useDockState().width < NARROW_W;
