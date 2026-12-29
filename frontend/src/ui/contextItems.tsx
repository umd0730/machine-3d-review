// 右クリックメニューの項目。3Dと部品の一覧、右のパネルの「…」で同じ操作を並べる。
import { Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger } from '@fluentui/react-components';
import {
  ArrowRepeatAll20Regular,
  Clipboard20Regular,
  Color20Regular,
  Copy20Regular,
  Delete20Regular,
  Eye20Regular,
  EyeOff20Regular,
  Group20Regular,
  GroupDismiss20Regular,
  LockClosed20Regular,
  LockOpen20Regular,
  ZoomFit20Regular,
} from '@fluentui/react-icons';
import type { ReactNode } from 'react';
import { colorTargets, copySelectedIds, deleteSelection, duplicateSelection, groupSelection, lockParts, repeatLast, setNodesColor, showParts, ungroupSelection } from '../app/commands';
import type { SceneNode } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { useColors } from '../store/colorStore';
import { useDocument } from '../store/documentStore';
import { useRepeat } from '../store/repeatStore';
import { useSelectedNodes } from '../store/selection';
import { useUi } from '../store/uiStore';
import { cameraApi } from '../viewport/controllers';
import { MATERIAL_SWATCHES } from './swatches';
import { STAGES, TOOLS } from './tools';

/** 右クリックした位置の横に出し、画面の下に収まらなければ上へずらす。 */
export const CONTEXT_MENU_POSITION = { position: 'after', align: 'top' } as const;
/** 低い画面でも、すべての項目へスクロールで届くようにする。 */
export const contextMenuClass = 'thin-scroll max-h-[calc(100vh-8px)]! overflow-y-auto!';

/** 記号の下に名前を置いた、四角い項目。 */
function Tile({ on, label, title, icon, testId, onClick }: { on: boolean; label: string; title?: string; icon: ReactNode; testId: string; onClick: () => void }) {
  return (
    <MenuItem
      data-testid={testId}
      aria-current={on || undefined}
      title={title}
      onClick={onClick}
      className={`control-radius! h-[52px]! min-w-0! max-w-none! items-center! justify-center! border! border-solid! p-0! ${on ? 'border-accent! bg-selection! text-accent-text!' : 'border-line-2! bg-work-surface! text-text! hover:bg-control-hover!'}`}
    >
      <span className="flex flex-col items-center gap-0.5 whitespace-nowrap text-note">
        {icon}
        {label}
      </span>
    </MenuItem>
  );
}

const Tiles = ({ label, children }: { label: string; children: ReactNode }) => (
  <div role="group" aria-label={label} className="grid grid-cols-3 gap-1.5 p-1">
    {children}
  </div>
);

/** 作業の段を移る。 */
export function StageItems() {
  const mode = useUi((s) => s.mode);
  return (
    <Tiles label="作業の段">
      {STAGES.map((s, i) => (
        <Tile key={s.mode} testId={`context-mode-${s.mode}`} on={mode === s.mode} label={s.label} title={`${s.label}（Ctrl+${i + 1}）`} icon={s.icon} onClick={() => useUi.getState().setMode(s.mode)} />
      ))}
    </Tiles>
  );
}

/** 選択・移動などのツール。 */
export function ToolItems() {
  const tool = useUi((s) => s.tool);
  return (
    <Tiles label="3D ツール">
      {TOOLS.map((t) => (
        <Tile key={t.tool} testId={`context-tool-${t.tool}`} on={tool === t.tool} label={t.label} title={t.tip ?? `${t.label}（${t.key}）`} icon={t.icon} onClick={() => useUi.getState().setTool(t.tool)} />
      ))}
    </Tiles>
  );
}

/** 1つ前の操作を、選んでいる部品に繰り返す。 */
export function RepeatItem() {
  const last = useRepeat((s) => s.last);
  const none = !useSelectedNodes().length;
  return (
    <MenuItem data-testid="context-repeat" icon={<ArrowRepeatAll20Regular />} disabled={!last || (last.needsParts && none)} secondaryContent="F4" onClick={repeatLast}>
      {last ? `繰り返す：${last.label}` : '1つ前の操作を繰り返す'}
    </MenuItem>
  );
}

export function CopyIdItem() {
  const none = !useSelectedNodes().length;
  return (
    <MenuItem data-testid="context-copy-ids" icon={<Clipboard20Regular />} disabled={none} onClick={() => void copySelectedIds()}>
      選択した部品IDをコピー
    </MenuItem>
  );
}

function ColorItem({ nodes }: { nodes: SceneNode[] }) {
  const all = useDocument((s) => s.doc.nodes);
  const assets = useAssets((s) => s.entries);
  const recent = useColors((s) => s.recent);
  const targets = colorTargets(all, nodes.map((n) => n.id), assets).targets.map((n) => n.id);
  const icon = <Color20Regular />;
  if (!targets.length)
    return (
      <MenuItem icon={icon} disabled>
        色
      </MenuItem>
    );
  const colors = [...MATERIAL_SWATCHES, ...recent.slice(0, 6).map((hex) => ({ name: `最近の色 ${hex}`, hex }))];
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem data-testid="context-color" icon={icon}>
          色
        </MenuItem>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {colors.map((c) => (
            <MenuItem key={c.name} icon={<span className="h-4 w-4 rounded border border-line-2" style={{ background: c.hex }} />} onClick={() => setNodesColor(targets, c.hex)}>
              {c.name}
            </MenuItem>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/** 選んだ部品への操作。 */
export function PartItems({ nodes, color }: { nodes: SceneNode[]; color?: boolean }) {
  const ids = nodes.map((n) => n.id);
  const visible = nodes.some((n) => n.visible);
  const locked = nodes.every((n) => n.locked);
  return (
    <>
      <MenuItem icon={<ZoomFit20Regular />} secondaryContent="F" onClick={() => cameraApi.fit(ids)}>
        大きく映す
      </MenuItem>
      <MenuItem icon={<Copy20Regular />} secondaryContent="Ctrl+D" onClick={duplicateSelection}>
        複製
      </MenuItem>
      <MenuItem icon={<Group20Regular />} secondaryContent="Ctrl+G" onClick={groupSelection}>
        グループ化
      </MenuItem>
      {nodes.some((n) => n.kind === 'group') ? (
        <MenuItem icon={<GroupDismiss20Regular />} secondaryContent="Ctrl+Shift+G" onClick={ungroupSelection}>
          グループ解除
        </MenuItem>
      ) : null}
      {color ? <ColorItem nodes={nodes} /> : <MenuDivider />}
      <MenuItem icon={visible ? <EyeOff20Regular /> : <Eye20Regular />} onClick={() => showParts(ids, !visible)}>
        {visible ? '非表示にする' : '表示する'}
      </MenuItem>
      <MenuItem icon={locked ? <LockOpen20Regular /> : <LockClosed20Regular />} onClick={() => lockParts(ids, !locked)}>
        {locked ? 'ロックを解除' : 'ロック（誤操作を防ぐ）'}
      </MenuItem>
      {color ? null : <MenuDivider />}
      <MenuItem icon={<Delete20Regular />} secondaryContent="Delete" onClick={deleteSelection}>
        削除
      </MenuItem>
    </>
  );
}
