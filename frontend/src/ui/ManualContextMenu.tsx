// アプリ全体の右クリックメニュー（「マニュアルを再生」＋選択場所からの自動選択）。
// 3D ビューの右ドラッグ（平行移動）や、入力欄の標準コピー＆ペーストとは競合させない。
import { Menu, MenuItem, MenuList, MenuPopover, type PositioningVirtualElement } from '@fluentui/react-components';
import { SlideMultiple20Regular, VideoClip20Regular } from '@fluentui/react-icons';
import { useEffect, useMemo, useRef } from 'react';
import { consumeLastRightDownNode, resolveManualFromContext } from '../manual/resolveManual';
import { MANUAL_BY_ID } from '../manual/scenarios';
import { isManualStage } from '../manual/stageMode';
import { useDocument } from '../store/documentStore';
import { useManual } from '../store/manualStore';
import { useUi } from '../store/uiStore';

const DRAG_THRESHOLD_PX = 5;

interface RightDownState {
  x: number;
  y: number;
  maxMoved: number;
  inViewport: boolean;
  target: EventTarget | null;
}

export function ManualContextMenu() {
  const menu = useManual((s) => s.contextMenu);
  const downRef = useRef<RightDownState | null>(null);

  useEffect(() => {
    if (isManualStage) return;

    const openForTarget = (target: EventTarget | null, clientX: number, clientY: number, inViewport: boolean) => {
      const ui = useUi.getState();
      const nodes = useDocument.getState().doc.nodes;
      const rightNodeId = consumeLastRightDownNode();
      const rightClickedNode = inViewport && rightNodeId ? (nodes.find((n) => n.id === rightNodeId) ?? null) : null;
      const selectionNodes = nodes.filter((n) => ui.selection.includes(n.id));
      const manualId = resolveManualFromContext(target, {
        mode: ui.mode,
        tool: ui.tool,
        aiOpen: ui.aiOpen,
        modelPanel: ui.modelPanel,
        pickPlaceOpen: ui.pickPlaceOpen,
        teachPointId: ui.teachPointId,
        selectionNodes,
        rightClickedNode,
      });
      if (!manualId) return false; // テキスト入力欄などは標準メニューに任せる
      useManual.getState().openContextMenu(clientX, clientY, manualId);
      return true;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 2) return;
      const el = e.target instanceof Element ? e.target : null;
      const inDialog = !!el?.closest('[data-testid="manual-dialog"]');
      const inViewport = !inDialog && !!el?.closest('[data-testid="viewport"]');
      downRef.current = { x: e.clientX, y: e.clientY, maxMoved: 0, inViewport, target: e.target };
    };

    const onPointerMove = (e: PointerEvent) => {
      const down = downRef.current;
      if (!down) return;
      down.maxMoved = Math.max(down.maxMoved, Math.hypot(e.clientX - down.x, e.clientY - down.y));
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 2) return;
      const down = downRef.current;
      downRef.current = null;
      if (!down?.inViewport) return;
      // Linux の Chromium は右押下時点で contextmenu が発火するため、
      // 3D ビュー上では離した時点で移動距離を判定し、右ドラッグ（平行移動）では開かない。
      const moved = Math.max(down.maxMoved, Math.hypot(e.clientX - down.x, e.clientY - down.y));
      if (moved > DRAG_THRESHOLD_PX) {
        consumeLastRightDownNode();
        return;
      }
      openForTarget(down.target, e.clientX, e.clientY, true);
    };

    const onPointerCancel = () => {
      if (!downRef.current) return;
      downRef.current = null;
      consumeLastRightDownNode();
    };

    const onContextMenu = (e: MouseEvent) => {
      const target = e.target;
      // 部品ツリー等の独自右クリックメニューは e.stopPropagation() でここへ届かせない。
      // OrbitControls が canvas で e.preventDefault() を呼ぶため、defaultPrevented は見ない。
      if (target instanceof Element && target.closest('[data-testid="manual-dialog"]')) {
        e.preventDefault();
        consumeLastRightDownNode();
        return;
      }
      if (target instanceof Element && target.closest('[data-testid="viewport"]')) {
        // 3D ビュー上では標準メニューだけを抑止し、開閉は pointerup で判定する
        e.preventDefault();
        return;
      }
      if (openForTarget(target, e.clientX, e.clientY, false)) {
        e.preventDefault();
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('contextmenu', onContextMenu);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, []);

  const target = useMemo<PositioningVirtualElement | undefined>(() => {
    if (!menu) return undefined;
    const { x, y } = menu;
    return {
      getBoundingClientRect: () => ({ x, y, top: y, left: x, bottom: y, right: x, width: 0, height: 0 }) as DOMRect,
    };
  }, [menu]);

  if (isManualStage) return null;
  const scenario = menu ? MANUAL_BY_ID[menu.manualId] : null;

  return (
    <Menu open={!!menu} onOpenChange={(_, d) => !d.open && useManual.getState().closeContextMenu()} positioning={{ target }}>
      <MenuPopover>
        {scenario && menu ? (
          <MenuList>
            <MenuItem
              data-testid="context-play-manual"
              icon={<VideoClip20Regular />}
              secondaryContent={`${scenario.title}（自動選択）`}
              onClick={() => useManual.getState().playManual(menu.manualId, { autoSelected: true })}
            >
              マニュアルを再生
            </MenuItem>
            <MenuItem
              data-testid="context-all-manuals"
              icon={<SlideMultiple20Regular />}
              onClick={() => useManual.getState().playManual(menu.manualId, { autoSelected: false })}
            >
              すべてのマニュアルを見る…
            </MenuItem>
          </MenuList>
        ) : (
          <span />
        )}
      </MenuPopover>
    </Menu>
  );
}
