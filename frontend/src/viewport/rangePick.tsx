// 範囲選択：3Dの上でドラッグした四角で、部品をまとめて選ぶ。
// CADと同じく、左から右へ囲むと全体が入った部品、右から左へ囲むと一部でも入った部品を選ぶ。
import { useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { Matrix4 } from 'three';
import { solidWorldMatrix } from '../domain/interference';
import { geometryInRange, type ScreenRange } from '../domain/rangeSelect';
import { nodeMap, pickTargets } from '../domain/tree';
import { useDocument } from '../store/documentStore';
import { rangeSelecting, useUi } from '../store/uiStore';
import { collect } from './assembly';

/** 3Dの描画の外（ドラッグのイベント）から、範囲に入った部品を求める。 */
const rangePick: { at: (range: ScreenRange, crossing: boolean) => string[] } = { at: () => [] };

export function RangePickBridge() {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  useEffect(() => {
    rangePick.at = (range, crossing) => {
      const { doc, poseIndex } = useDocument.getState();
      const { time, selection } = useUi.getState();
      const nodes = nodeMap(doc.nodes);
      const targetOf = pickTargets(doc.nodes, selection);
      camera.updateMatrixWorld();
      const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const hit = new Map<string, boolean>();
      for (const s of collect(() => true)) {
        const id = targetOf(s.nodeId);
        // 全体で選ぶときは1つでも外れたら、一部で選ぶときは1つでも入ったら、残りは調べなくてよい
        if (hit.get(id) === crossing) continue;
        hit.set(id, geometryInRange(s.geometry, view.clone().multiply(solidWorldMatrix(s, nodes, poseIndex, time)), size.width, size.height, range, crossing));
      }
      return doc.nodes.filter((n) => hit.get(n.id)).map((n) => n.id);
    };
    return () => {
      rangePick.at = () => [];
    };
  }, [camera, size]);
  return null;
}

interface Drag {
  x: number;
  y: number;
  toX: number;
  toY: number;
}
/** これより小さい動きは、クリックとして扱う（部品のクリックの判定と同じ）。 */
const CLICK_PX = 4;
const moved = (d: Drag) => Math.hypot(d.toX - d.x, d.toY - d.y) > CLICK_PX;

export function RangeSelect() {
  const active = useUi(rangeSelecting);
  return active ? <RangeDrag /> : null;
}

function RangeDrag() {
  const [drag, setDrag] = useState<Drag | null>(null);

  useEffect(() => {
    let now: Drag | null = null;
    const show = (next: Drag | null) => {
      now = next;
      setDrag(next);
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (!(e.target instanceof HTMLCanvasElement) || !e.target.closest('[data-testid="viewport"]')) return;
      show({ x: e.clientX, y: e.clientY, toX: e.clientX, toY: e.clientY });
    };
    const move = (e: PointerEvent) => {
      if (now) show({ ...now, toX: e.clientX, toY: e.clientY });
    };
    const up = (e: PointerEvent) => {
      if (e.button !== 0 || !now) return;
      const d = { ...now, toX: e.clientX, toY: e.clientY };
      show(null);
      if (!moved(d)) return;
      const range = { left: Math.min(d.x, d.toX), right: Math.max(d.x, d.toX), top: Math.min(d.y, d.toY), bottom: Math.max(d.y, d.toY) };
      const ids = rangePick.at(range, d.toX < d.x);
      const ui = useUi.getState();
      ui.select(e.ctrlKey || e.metaKey || e.shiftKey ? [...new Set([...ui.selection, ...ids])] : ids);
    };
    const cancel = () => show(null);
    // Esc は、まず囲みかけの範囲だけをやめる
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !now) return;
      e.stopPropagation();
      cancel();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key, true);
    };
  }, []);

  if (!drag || !moved(drag)) return null;
  const crossing = drag.toX < drag.x;
  return (
    <div
      data-testid="range-box"
      className={`pointer-events-none fixed z-10 border-[1.5px] border-accent bg-accent-soft ${crossing ? 'border-dashed' : ''}`}
      style={{ left: Math.min(drag.x, drag.toX), top: Math.min(drag.y, drag.toY), width: Math.abs(drag.toX - drag.x), height: Math.abs(drag.toY - drag.y) }}
    >
      <span className="absolute left-0 top-full mt-1 whitespace-nowrap rounded-md border border-line-2 bg-panel-solid px-2 py-0.5 text-note text-text shadow-(--shadow)">{crossing ? '一部でも入った部品を選ぶ' : '全体が入った部品を選ぶ'}</span>
    </div>
  );
}
