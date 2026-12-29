// 選んでいる部品のうち、今の装置にあるもの。「元に戻す」でなくなった部品が選択に残っていても、操作の対象にしない。
import { useMemo } from 'react';
import type { SceneNode } from '../domain/types';
import { useDocument } from './documentStore';
import { useUi } from './uiStore';

const pick = (nodes: SceneNode[], selection: string[]) => {
  const ids = new Set(selection);
  return nodes.filter((n) => ids.has(n.id));
};

export const selectedNodes = () => pick(useDocument.getState().doc.nodes, useUi.getState().selection);

export function useSelectedNodes(): SceneNode[] {
  const nodes = useDocument((s) => s.doc.nodes);
  const selection = useUi((s) => s.selection);
  return useMemo(() => pick(nodes, selection), [nodes, selection]);
}
