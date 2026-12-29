// 右クリックメニュー。作業の段の移動、3Dのツール、選んだ部品への操作、その場所の使い方を並べる。
// 3D ビューの右ドラッグ（平行移動）や、入力欄の標準コピー＆ペーストとは競合させない。
import { Menu, MenuDivider, MenuGroupHeader, MenuItem, MenuList, MenuPopover, type PositioningVirtualElement } from '@fluentui/react-components';
import { CommentAdd20Regular, QuestionCircle20Regular, TextBulletListLtr20Regular } from '@fluentui/react-icons';
import { useEffect, useMemo, useRef } from 'react';
import { commentAt, startComment } from '../app/commands';
import { ancestorIds, pickTarget } from '../domain/tree';
import { manualOf } from '../manual/manuals';
import { resolveManual } from '../manual/resolveManual';
import { useDocument } from '../store/documentStore';
import { useManual } from '../store/manualStore';
import { selectedNodes, useSelectedNodes } from '../store/selection';
import { rangeSelecting, useUi } from '../store/uiStore';
import { isEmptyDoc } from '../viewport/dock';
import { rightDown } from '../viewport/rightDown';
import { CONTEXT_MENU_POSITION, contextMenuClass, CopyIdItem, PartItems, RepeatItem, StageItems, ToolItems } from './contextItems';

const DRAG_THRESHOLD_PX = 5;

interface RightDownState {
  x: number;
  y: number;
  maxMoved: number;
  inViewport: boolean;
  target: EventTarget | null;
}

/** 右クリックした部品を選ぶ。選んでいる部品の上なら、まとめて操作できるよう選択を変えない。 */
function selectClicked(id: string) {
  const ui = useUi.getState();
  if (ui.presentation || ui.teachPointId || ui.tool === 'mate' || ui.tool === 'comment') return;
  // 範囲選択では、囲んだ部品から少し外れても選択を保つ
  if (rangeSelecting(ui) && selectedNodes().length) return;
  const { nodes } = useDocument.getState().doc;
  if ([id, ...ancestorIds(nodes, id)].some((x) => ui.selection.includes(x))) return;
  ui.select([pickTarget(nodes, id, ui.selection)]);
}

function Items() {
  const menu = useManual((s) => s.contextMenu)!;
  const mode = useUi((s) => s.mode);
  const aiOpen = useUi((s) => s.aiOpen);
  const presentation = useUi((s) => s.presentation);
  const nodes = useDocument((s) => s.doc.nodes);
  const picked = useSelectedNodes();
  const inViewport = menu.inViewport && !presentation;
  const modeling = inViewport && mode === 'model' && !aiOpen && !isEmptyDoc();
  const reviewing = inViewport && mode === 'review' && !aiOpen && nodes.length > 0;
  const manual = manualOf(menu.topic.id);
  return (
    <MenuList>
      {presentation ? null : (
        <>
          <StageItems />
          <MenuDivider />
        </>
      )}
      {modeling ? (
        <>
          <ToolItems />
          <RepeatItem />
          <CopyIdItem />
          <MenuDivider />
        </>
      ) : null}
      {modeling && picked.length ? (
        <>
          <MenuGroupHeader>
            <span className="block max-w-[240px] truncate">{picked.length > 1 ? `${picked.length} 個の部品をまとめて操作` : picked[0].name}</span>
          </MenuGroupHeader>
          <PartItems nodes={picked} color />
        </>
      ) : null}
      {reviewing ? (
        <MenuItem data-testid="context-comment" icon={<CommentAdd20Regular />} secondaryContent={menu.anchor ? undefined : '位置をクリック'} onClick={() => (menu.anchor ? commentAt(menu.anchor) : startComment())}>
          {menu.anchor ? 'ここに指摘を付ける' : '指摘を付ける'}
        </MenuItem>
      ) : null}
      {modeling || presentation || mode === 'compare' ? null : <CopyIdItem />}
      {(modeling && !picked.length) || presentation || mode === 'compare' ? null : <MenuDivider />}
      <MenuItem data-testid="context-play-manual" icon={<QuestionCircle20Regular />} onClick={() => useManual.getState().show(menu.topic)}>
        使い方：{menu.topic.chapter === undefined ? manual.title : manual.chapters[menu.topic.chapter].title}
      </MenuItem>
      <MenuItem data-testid="context-all-manuals" icon={<TextBulletListLtr20Regular />} onClick={() => useManual.getState().show(null)}>
        マニュアル一覧
      </MenuItem>
    </MenuList>
  );
}

export function ContextMenu() {
  const menu = useManual((s) => s.contextMenu);
  const downRef = useRef<RightDownState | null>(null);

  useEffect(() => {
    const openForTarget = (target: EventTarget | null, clientX: number, clientY: number, inViewport: boolean) => {
      const ui = useUi.getState();
      const nodes = useDocument.getState().doc.nodes;
      const hit = inViewport ? rightDown.hit : null;
      const topic = resolveManual(target, {
        mode: ui.mode,
        tool: ui.tool,
        aiOpen: ui.aiOpen,
        modelPanel: ui.modelPanel,
        pickPlaceOpen: ui.pickPlaceOpen,
        teachPointId: ui.teachPointId,
        selected: nodes.filter((n) => ui.selection.includes(n.id)),
        node: inViewport ? (nodes.find((n) => n.id === hit?.nodeId) ?? null) : null,
      });
      if (!topic) return false; // テキスト入力欄などは標準メニューに任せる
      if (hit && nodes.some((n) => n.id === hit.nodeId)) selectClicked(hit.nodeId);
      useManual.getState().setContextMenu({ x: clientX, y: clientY, topic, inViewport, anchor: hit?.anchor ?? null });
      return true;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 2) return;
      rightDown.hit = null;
      const el = e.target instanceof Element ? e.target : null;
      const inDialog = !!el?.closest('[data-manual-ui]');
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
      if (moved > DRAG_THRESHOLD_PX) return;
      openForTarget(down.target, e.clientX, e.clientY, true);
    };

    const onPointerCancel = () => {
      downRef.current = null;
    };

    const onContextMenu = (e: MouseEvent) => {
      const target = e.target;
      // 部品ツリー等の独自右クリックメニューは e.stopPropagation() でここへ届かせない。
      // OrbitControls が canvas で e.preventDefault() を呼ぶため、defaultPrevented は見ない。
      if (target instanceof Element && target.closest('[data-manual-ui]')) {
        e.preventDefault();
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

  return (
    <Menu open={!!menu} onOpenChange={(_, d) => !d.open && useManual.getState().setContextMenu(null)} positioning={{ target, ...CONTEXT_MENU_POSITION }}>
      <MenuPopover className={contextMenuClass}>
        {menu ? <Items /> : <span />}
      </MenuPopover>
    </Menu>
  );
}
