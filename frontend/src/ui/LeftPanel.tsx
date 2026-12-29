// モデル作成の左のパネル：部品の一覧。「部品を追加」の間は、追加する部品の一覧に切り替わる。
import { Menu, MenuDivider, MenuGroupHeader, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip, type PositioningVirtualElement } from '@fluentui/react-components';
import {
  Add20Regular,
  ArrowCircleUp20Regular,
  ArrowSwap20Regular,
  DocumentArrowUp20Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Copy20Regular,
  Delete20Regular,
  Eye16Regular,
  EyeOff16Regular,
  Flow20Regular,
  Group20Regular,
  GroupList20Regular,
  GroupDismiss20Regular,
  LockClosed16Regular,
  LockOpen16Regular,
  PanelLeftExpand20Regular,
  QuestionCircle20Regular,
  Rename20Regular,
  Search16Regular,
  ZoomFit20Regular,
} from '@fluentui/react-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addAction,
  addToGroup,
  deleteSelection,
  duplicateSelection,
  groupSelection,
  importModels,
  lockParts,
  moveNodes,
  showParts,
  transferMotion,
  ungroupSelection,
  updateNode,
} from '../app/commands';
import { cadSources } from '../domain/cadTransfer';
import { groupCandidates } from '../domain/tree';
import type { SceneNode } from '../domain/types';
import { manualOf } from '../manual/manuals';
import { topicOfNode } from '../manual/resolveManual';
import { useDocument } from '../store/documentStore';
import { useManual } from '../store/manualStore';
import { useUi } from '../store/uiStore';
import { cameraApi } from '../viewport/controllers';
import { useDock } from '../viewport/dock';
import { AddPalette } from './AddPalette';
import { CONTEXT_MENU_POSITION, contextMenuClass, CopyIdItem, RepeatItem, StageItems } from './contextItems';
import { KIND_ICON } from './kindIcons';
import { Btn, Dock, inputClass, PanelClose, PanelHead } from './kit';

interface Row {
  node: SceneNode;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
}

function useRows(filter: string): Row[] {
  const nodes = useDocument((s) => s.doc.nodes);
  const expandedMap = useUi((s) => s.expanded);
  return useMemo(() => {
    const byParent = new Map<string | null, SceneNode[]>();
    for (const n of nodes) {
      const l = byParent.get(n.parentId) ?? [];
      l.push(n);
      byParent.set(n.parentId, l);
    }
    const rows: Row[] = [];
    const q = filter.trim().toLowerCase();
    if (q) {
      for (const n of nodes) if (n.name.toLowerCase().includes(q)) rows.push({ node: n, depth: 0, hasChildren: false, expanded: false });
      return rows;
    }
    const walk = (parent: string | null, depth: number) => {
      for (const n of byParent.get(parent) ?? []) {
        const hasChildren = (byParent.get(n.id)?.length ?? 0) > 0;
        const expanded = expandedMap[n.id] ?? depth < 1;
        rows.push({ node: n, depth, hasChildren, expanded });
        if (hasChildren && expanded) walk(n.id, depth + 1);
      }
    };
    walk(null, 0);
    return rows;
  }, [nodes, expandedMap, filter]);
}

type DropPos = 'before' | 'inside';
const closePanel = () => useUi.getState().setLeftOpen(false);

export function LeftPanel() {
  const leftOpen = useUi((s) => s.leftOpen);
  const adding = useUi((s) => s.modelPanel === 'add');
  const { left } = useDock();
  const selection = useUi((s) => s.selection);
  const actions = useDocument((s) => s.doc.scenario.actions);
  const reviews = useDocument((s) => s.doc.reviews);
  const nodes = useDocument((s) => s.doc.nodes);

  const [filter, setFilter] = useState('');
  const rows = useRows(filter);
  const [menu, setMenu] = useState<{ target: PositioningVirtualElement; nodeId: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string | null; pos: DropPos } | null>(null);
  const [transferFrom, setTransferFrom] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastClicked = useRef<string | null>(null);

  const motionCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of actions) if (a.nodeId) m.set(a.nodeId, (m.get(a.nodeId) ?? 0) + 1);
    return m;
  }, [actions]);
  const reviewCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of reviews) if (r.anchor.nodeId && r.status !== 'done') m.set(r.anchor.nodeId, (m.get(r.anchor.nodeId) ?? 0) + 1);
    return m;
  }, [reviews]);

  useEffect(() => {
    if (selection.length !== 1) return;
    const map = new Map(nodes.map((n) => [n.id, n]));
    let p = map.get(selection[0])?.parentId ?? null;
    const ui = useUi.getState();
    while (p) {
      // 2段目以降は、開閉していなければ閉じている
      if (!ui.expanded[p]) ui.setExpanded(p, true);
      p = map.get(p)?.parentId ?? null;
    }
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-node="${selection[0]}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [selection, nodes]);

  const toMove = useDocument((s) => (s.doc.nodes.some((n) => n.kind === 'importPart') ? cadSources(s.doc).length : 0));

  if (!leftOpen) {
    return (
      <Btn testId="open-left-panel" icon={<PanelLeftExpand20Regular />} title="部品の一覧を出す（[）" className="fixed left-3 top-[72px] z-20 shadow-(--shadow)" onClick={() => useUi.getState().setLeftOpen(true)}>
        部品
        <span className="num text-note text-text-3">{nodes.length}</span>
      </Btn>
    );
  }
  if (adding) {
    return (
      <Dock side="left" width={left} label="部品を追加" testId="left-panel">
        <PanelHead title="部品を追加" back={{ label: '部品の一覧に戻る（Esc）', testId: 'close-palette', onClick: () => useUi.getState().setModelPanel('tree') }}>
          <PanelClose side="left" name="部品の追加" shortcut="[" onClose={closePanel} />
        </PanelHead>
        <AddPalette />
      </Dock>
    );
  }

  const onRowClick = (e: React.MouseEvent, id: string) => {
    const ui = useUi.getState();
    if (transferFrom) {
      if (id !== transferFrom) transferMotion(transferFrom, id);
      setTransferFrom(null);
      return;
    }
    if (e.shiftKey && lastClicked.current) {
      const a = rows.findIndex((r) => r.node.id === lastClicked.current);
      const b = rows.findIndex((r) => r.node.id === id);
      if (a >= 0 && b >= 0) {
        ui.select(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.node.id));
        return;
      }
    }
    lastClicked.current = id;
    ui.select([id], { additive: e.ctrlKey || e.metaKey });
  };

  const menuNode = menu ? nodes.find((n) => n.id === menu.nodeId) : undefined;
  const groups = menuNode ? groupCandidates(nodes, selection) : [];
  // 右クリックした部品は必ず選択に含まれるため、メニューの操作は選択した部品すべてに反映する
  const picked = menuNode ? nodes.filter((n) => selection.includes(n.id)) : [];
  const pickedIds = picked.map((n) => n.id);
  const many = picked.length > 1;
  const allLocked = picked.every((n) => n.locked);
  const anyVisible = picked.some((n) => n.visible);
  const single = many ? '1個ずつ' : undefined;
  const nothingToTransfer = !!menuNode && !motionCount.get(menuNode.id) && !reviews.some((r) => r.anchor.nodeId === menuNode.id);

  return (
    <Dock side="left" width={left} label="部品の一覧" testId="left-panel">
      <PanelHead
        title={
          <>
            部品 <span className="num text-ui font-normal text-text-3">{nodes.length}</span>
          </>
        }
      >
        <PanelClose side="left" name="部品の一覧" shortcut="[" onClose={closePanel} />
      </PanelHead>
      <div className="grid shrink-0 grid-cols-2 gap-2 px-3 pb-2">
        <Btn kind="primary" testId="add-palette" icon={<Add20Regular />} onClick={() => useUi.getState().setModelPanel('add')}>
          部品を追加
        </Btn>
        <Btn testId="import-cad" icon={<DocumentArrowUp20Regular />} title="CADファイル（STEP・GLB・STL・OBJ）を取り込む（Ctrl+I）" onClick={() => importModels()}>
          CAD取込
        </Btn>
      </div>
      <div className="relative shrink-0 px-3 pb-2">
        <Search16Regular className="pointer-events-none absolute left-[22px] top-2 text-text-3" />
        <input
          type="search"
          placeholder="部品名で絞り込む"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setFilter('');
          }}
          aria-label="部品名で絞り込む"
          className={`${inputClass} w-full pl-8`}
        />
      </div>
      {toMove > 0 ? (
        <button type="button" data-testid="open-cad" onClick={() => useUi.getState().setModelPanel('cad')} className="focus-ring mx-3 mb-2 flex min-h-8 shrink-0 items-center gap-2 rounded-lg border border-accent-line bg-accent-soft px-2.5 py-1 text-left text-ui text-accent-text">
          <ArrowSwap20Regular className="h-4 w-4 shrink-0" />
          <span className="flex-1">
            <span className="inline-block">CAD部品と今の部品を</span>
            <span className="inline-block">入れ替える</span>
          </span>
          <span className="num shrink-0">残り {toMove}</span>
        </button>
      ) : null}

      {transferFrom ? (
        <div className="mx-3 mb-2 flex items-center gap-2 rounded-lg border border-accent-line bg-accent-soft px-2.5 py-1.5 text-ui" role="status">
          <ArrowSwap20Regular className="h-4 w-4 shrink-0" />
          <span className="flex-1 [word-break:auto-phrase]">引き継ぎ先の部品をクリック</span>
          <Btn small onClick={() => setTransferFrom(null)}>
            中止
          </Btn>
        </div>
      ) : null}

      {/* 部品ツリー */}
      <div
        ref={listRef}
        role="tree"
        aria-label="部品"
        aria-multiselectable
        className="thin-scroll min-h-0 flex-1 overflow-auto px-2 pb-3"
        onDragOver={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            setDrop({ id: null, pos: 'inside' });
          }
        }}
        onDrop={(e) => {
          const ids = JSON.parse(e.dataTransfer.getData('application/x-node-ids') || '[]') as string[];
          if (e.target === e.currentTarget && ids.length) moveNodes(ids, null);
          setDrop(null);
        }}
      >
        {rows.length === 0 ? (
          <div className="px-3 py-8 text-center text-read text-text-3">
            {filter ? '一致する部品がありません' : '部品はまだありません。「部品を追加」か「CAD取込」から始めます。'}
          </div>
        ) : null}
        {rows.map(({ node, depth, hasChildren, expanded }) => {
          const sel = selection.includes(node.id);
          const mc = motionCount.get(node.id) ?? 0;
          const rc = reviewCount.get(node.id) ?? 0;
          const isDrop = drop?.id === node.id;
          return (
            <div
              key={node.id}
              data-node={node.id}
              data-testid={`tree-${node.id}`}
              role="treeitem"
              aria-selected={sel}
              aria-expanded={hasChildren ? expanded : undefined}
              aria-level={depth + 1}
              tabIndex={sel ? 0 : -1}
              draggable={!renaming}
              onDragStart={(e) => {
                const ids = sel ? selection : [node.id];
                e.dataTransfer.setData('application/x-node-ids', JSON.stringify(ids));
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                setDrop({ id: node.id, pos: e.clientY - r.top < r.height * 0.3 ? 'before' : 'inside' });
              }}
              onDragLeave={() => setDrop((d) => (d?.id === node.id ? null : d))}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const ids = JSON.parse(e.dataTransfer.getData('application/x-node-ids') || '[]') as string[];
                if (ids.length && drop) {
                  if (drop.pos === 'inside') moveNodes(ids, node.id);
                  else moveNodes(ids, node.parentId, node.id);
                }
                setDrop(null);
              }}
              onClick={(e) => onRowClick(e, node.id)}
              onDoubleClick={() => setRenaming(node.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!selection.includes(node.id)) useUi.getState().select([node.id]);
                const x = e.clientX;
                const y = e.clientY;
                setMenu({
                  nodeId: node.id,
                  target: { getBoundingClientRect: () => ({ x, y, top: y, left: x, bottom: y, right: x, width: 0, height: 0 }) as DOMRect },
                });
              }}
              onKeyDown={(e) => {
                if (e.key === 'F2') setRenaming(node.id);
                if (e.key === 'ArrowRight' && hasChildren) useUi.getState().setExpanded(node.id, true);
                if (e.key === 'ArrowLeft' && hasChildren) useUi.getState().setExpanded(node.id, false);
              }}
              className={`group focus-ring focus-inset control-radius relative flex h-8 cursor-default items-center gap-1 pr-1 text-ui transition-colors ${
                sel ? 'selected-row font-semibold text-text' : 'text-text-2 hover:bg-control-hover hover:text-text'
              } ${isDrop && drop?.pos === 'inside' ? 'ring-1 ring-accent' : ''} ${transferFrom && transferFrom !== node.id ? 'cursor-pointer' : ''}`}
              style={{ paddingLeft: 4 + depth * 16 }}
            >
              {isDrop && drop?.pos === 'before' ? <span className="absolute left-2 right-2 top-0 h-0.5 rounded bg-accent" /> : null}
              <span
                className="grid w-4 shrink-0 place-items-center text-text-3"
                onClick={(e) => {
                  e.stopPropagation();
                  if (hasChildren) useUi.getState().setExpanded(node.id, !expanded);
                }}
              >
                {hasChildren ? expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular /> : null}
              </span>
              <span className={`shrink-0 ${sel ? 'text-text' : 'text-text-3'}`} aria-hidden>
                {KIND_ICON[node.kind]}
              </span>
              {renaming === node.id ? (
                <input
                  autoFocus
                  defaultValue={node.name}
                  aria-label="部品名"
                  className="h-6 min-w-0 flex-1 rounded border border-accent-line bg-bg px-1.5 text-note text-text outline-none"
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== node.name) updateNode(node.id, '部品名を変更', (n) => void (n.name = v));
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <span className={`min-w-0 flex-1 truncate ${node.visible ? '' : 'text-text-3'}`}>{node.name}</span>
              )}
              {rc > 0 || mc > 0 ? (
                <span className="num flex shrink-0 gap-1.5 text-note font-normal">
                  {rc > 0 ? (
                    <span className="text-warn" title={`完了していない指摘 ${rc} 件`}>
                      指摘 {rc}
                    </span>
                  ) : null}
                  {mc > 0 ? <span className="text-text-3">{mc} 工程</span> : null}
                </span>
              ) : null}
              {node.locked ? (
                <Tooltip content="ロック中" relationship="label">
                  <LockClosed16Regular className="shrink-0 text-text-3" aria-label="ロック中" />
                </Tooltip>
              ) : null}
              <button
                type="button"
                className={`focus-ring h-5 w-5 shrink-0 place-items-center rounded text-text-3 hover:bg-panel-3 hover:text-text ${
                  node.visible ? 'hidden group-hover:grid' : 'grid text-text-3'
                }`}
                aria-label={`${node.name}${sel && selection.length > 1 ? `など ${selection.length} 個` : ''}を${node.visible ? '非表示' : '表示'}`}
                onClick={(e) => {
                  e.stopPropagation();
                  // 選んだ部品の1つなら、選択中の部品をすべて切り替える
                  showParts(sel ? selection : [node.id], !node.visible);
                }}
              >
                {node.visible ? <Eye16Regular /> : <EyeOff16Regular />}
              </button>
            </div>
          );
        })}
      </div>

      <Menu open={!!menu} onOpenChange={(_, d) => !d.open && setMenu(null)} positioning={{ target: menu?.target, ...CONTEXT_MENU_POSITION }}>
        <MenuPopover className={contextMenuClass}>
          {menuNode ? (
            <MenuList>
              <StageItems />
              <MenuDivider />
              <RepeatItem />
              <CopyIdItem />
              <MenuDivider />
              {many ? <MenuGroupHeader>{picked.length} 個の部品をまとめて操作</MenuGroupHeader> : null}
              <MenuItem icon={<Rename20Regular />} disabled={many} onClick={() => setRenaming(menuNode.id)} secondaryContent={single ?? 'F2'}>
                名前を変更
              </MenuItem>
              <MenuItem icon={<ZoomFit20Regular />} onClick={() => cameraApi.fit(useUi.getState().selection)} secondaryContent="F">
                {many ? '選んだ部品を大きく映す' : 'この部品を大きく映す'}
              </MenuItem>
              <MenuDivider />
              <MenuItem icon={<Copy20Regular />} onClick={duplicateSelection} secondaryContent="Ctrl+D">
                複製
              </MenuItem>
              <MenuItem icon={<Group20Regular />} onClick={groupSelection} secondaryContent="Ctrl+G">
                グループ化
              </MenuItem>
              {groups.length > 0 ? (
                <Menu>
                  <MenuTrigger disableButtonEnhancement>
                    <MenuItem icon={<GroupList20Regular />}>グループに追加</MenuItem>
                  </MenuTrigger>
                  <MenuPopover>
                    <MenuList className="thin-scroll max-h-72 overflow-y-auto">
                      {groups.map((g) => (
                        <MenuItem key={g.id} onClick={() => addToGroup(selection, g.id)} secondaryContent={nodes.find((n) => n.id === g.parentId)?.name}>
                          {g.name}
                        </MenuItem>
                      ))}
                    </MenuList>
                  </MenuPopover>
                </Menu>
              ) : (
                <MenuItem icon={<GroupList20Regular />} disabled secondaryContent="追加先なし">
                  グループに追加
                </MenuItem>
              )}
              {picked.some((n) => n.kind === 'group') ? (
                <MenuItem icon={<GroupDismiss20Regular />} onClick={ungroupSelection} secondaryContent="Ctrl+Shift+G">
                  グループ解除
                </MenuItem>
              ) : null}
              {picked.some((n) => n.parentId) ? (
                <MenuItem icon={<ArrowCircleUp20Regular />} onClick={() => moveNodes(pickedIds, null)}>
                  親子関係を解除（最上位へ）
                </MenuItem>
              ) : null}
              <MenuDivider />
              <MenuItem
                icon={<Flow20Regular />}
                disabled={many}
                secondaryContent={single}
                onClick={() => {
                  addAction(menuNode.id);
                }}
              >
                この部品の動きを作る
              </MenuItem>
              <MenuItem
                icon={<ArrowSwap20Regular />}
                secondaryContent={single ?? (nothingToTransfer ? '動きと指摘がありません' : undefined)}
                disabled={many || nothingToTransfer}
                onClick={() => setTransferFrom(menuNode.id)}
              >
                動きと指摘を別の部品へ引き継ぐ…
              </MenuItem>
              <MenuItem
                icon={allLocked ? <LockOpen16Regular /> : <LockClosed16Regular />}
                onClick={() => lockParts(pickedIds, !allLocked)}
              >
                {allLocked ? 'ロックを解除' : 'ロック（誤操作を防ぐ）'}
              </MenuItem>
              <MenuItem icon={anyVisible ? <EyeOff16Regular /> : <Eye16Regular />} onClick={() => showParts(pickedIds, !anyVisible)}>
                {anyVisible ? '非表示にする' : '表示する'}
              </MenuItem>
              <MenuDivider />
              <MenuItem
                data-testid="context-play-manual"
                icon={<QuestionCircle20Regular />}
                onClick={() => useManual.getState().show(topicOfNode(menuNode))}
              >
                使い方：{manualOf(topicOfNode(menuNode).id).title}
              </MenuItem>
              <MenuDivider />
              <MenuItem icon={<Delete20Regular />} onClick={deleteSelection} secondaryContent="Delete">
                削除
              </MenuItem>
            </MenuList>
          ) : null}
        </MenuPopover>
      </Menu>
    </Dock>
  );
}
