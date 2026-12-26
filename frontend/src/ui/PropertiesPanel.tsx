// モデル作成の右のパネル：選んだ部品の寸法・位置・すき間・色。よく使う項目だけを開いておく。
import { Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger } from '@fluentui/react-components';
import {
  ArrowRotateClockwise20Regular,
  Copy20Regular,
  Delete20Regular,
  Eye20Regular,
  EyeOff20Regular,
  Flow20Regular,
  Group20Regular,
  LockClosed20Regular,
  LockOpen20Regular,
  MoreHorizontal20Regular,
  PanelRight20Regular,
  Warning16Filled,
  ZoomFit20Regular,
} from '@fluentui/react-icons';
import { Fragment, useMemo, type ReactNode } from 'react';
import { addAction, deleteSelection, duplicateSelection, groupSelection, moveNodes, standUp, updateNode } from '../app/commands';
import { setPartsLocked, setPartsVisible } from '../app/operations';
import { touches } from '../domain/contact';
import { KIND_INFO } from '../domain/factory';
import { PARAM_DEFS } from '../domain/resize';
import { descendantIds } from '../domain/tree';
import type { SceneNode } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { closeGap, nodeName, SIDE_LABEL, useContacts } from '../viewport/assembly';
import { cameraApi } from '../viewport/controllers';
import { useDock } from '../viewport/dock';
import { ColorSection } from './ColorSection';
import { NumberField, Vec3Field } from './fields';
import { Btn, Dock, EditableName, Field, helpClass, PanelHead, Sec, Tag } from './kit';
import { DisclosureSection, SelectMenu } from './primitives';

/** 開いたまま見せる寸法。ここに無い寸法は「細かい寸法」にまとめる。 */
const PRIMARY_PARAM_KEYS: Partial<Record<SceneNode['kind'], string[]>> = {
  airCylinder: ['bore', 'stroke'],
  bracket: ['width', 'depth', 'height'],
  frame: ['width', 'depth', 'height'],
};
const SHORT_PARAM_LABEL: Record<string, string> = { rodLength: 'ロッド', padSize: 'パッド', pipe: '柱', thickness: '板厚' };

const mm = (v: number) => `${Math.round(v * 10) / 10} mm`;

/** まわりの部品との、方向ごとの密着・すき間・重なり。 */
function Gaps({ id, locked }: { id: string; locked: boolean }) {
  const { nodeId, list } = useContacts();
  const shown = nodeId === id ? list.filter((n) => n.gap <= 300) : [];
  return (
    <div data-manual="close-gap">
    <Sec title="まわりとのすき間">
      {nodeId === id && !shown.length ? <p className={helpClass}>300 mm 以内に向かい合う部品はありません。</p> : null}
      <ul className="-my-1" data-testid="contacts">
        {shown.map((n) => {
          const touching = touches(n);
          return (
            <li key={n.side} className="flex h-[34px] items-center gap-2 text-[13px]" data-testid={`contact-${n.side}`}>
              <span className="w-8 shrink-0 text-text-3">{SIDE_LABEL[n.side]}</span>
              <span className="min-w-0 flex-1 truncate text-text" title={nodeName(n.nodeId)}>
                {nodeName(n.nodeId)}
              </span>
              {touching ? (
                <Tag tone="ok">密着</Tag>
              ) : (
                <>
                  <span className={`num shrink-0 ${n.gap < 0 ? 'font-semibold text-err' : 'text-text'}`} title={n.tilted ? '斜めに置いた部品のため、外形からの目安です' : undefined}>
                    {n.tilted ? '約 ' : ''}
                    {n.gap < 0 ? `重なり ${mm(-n.gap)}` : mm(n.gap)}
                  </span>
                  {locked ? null : (
                    <Btn small aria-label={`${SIDE_LABEL[n.side]}の「${nodeName(n.nodeId)}」に付ける`} title={n.gap < 0 ? '重なりをなくして、面どうしを付けます' : 'すき間をなくして、面どうしを付けます'} onClick={() => closeGap(id, n)}>
                      付ける
                    </Btn>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </Sec>
    </div>
  );
}

function ImportInfo({ node }: { node: Extract<SceneNode, { kind: 'importRoot' | 'importPart' }> }) {
  const asset = useDocument((s) => s.doc.assets.find((a) => a.file === node.params.assetFile));
  const entry = useAssets((s) => s.entries[node.params.assetFile]);
  return (
    <div data-manual="cad-transfer">
    <Sec title="取り込んだCAD">
      <dl className="grid grid-cols-[64px_1fr] gap-y-1 text-[12px]">
        <dt className="text-text-3">ファイル</dt>
        <dd className="truncate text-text" title={asset?.name}>
          {asset?.name ?? '不明'}
        </dd>
        <dt className="text-text-3">形式</dt>
        <dd className="num uppercase text-text-2">{asset?.format ?? '—'}</dd>
        <dt className="text-text-3">状態</dt>
        <dd className="text-text-2">
          {entry?.status === 'ready' ? '表示中' : entry?.status === 'error' ? <span className="text-err">読込失敗：{entry.message}</span> : '読込中…'}
        </dd>
      </dl>
      {node.kind === 'importRoot' ? (
        <Btn
          small
          disabled={node.locked}
          onClick={() => standUp(node.id)}
          title="Yが上のデータは横倒しで表示されます。押すたびに、手前へ倒れた向きから90°起こします"
          icon={<ArrowRotateClockwise20Regular />}
          className="mt-2.5"
        >
          横倒しを90°起こす
        </Btn>
      ) : null}
    </Sec>
    </div>
  );
}

function PartMenu({ nodes }: { nodes: SceneNode[] }) {
  const ids = nodes.map((n) => n.id);
  const visible = nodes.some((n) => n.visible);
  const locked = nodes.every((n) => n.locked);
  return (
    <Menu positioning={{ position: 'below', align: 'end' }}>
      <MenuTrigger disableButtonEnhancement>
        <button type="button" data-testid="part-menu" aria-label="複製・ロック・非表示・削除" title="複製・ロック・非表示・削除" className="focus-ring tactile grid h-8 w-8 shrink-0 place-items-center rounded-lg text-text-2 hover:bg-panel-3 hover:text-text">
          <MoreHorizontal20Regular />
        </button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem icon={<ZoomFit20Regular />} secondaryContent="F" onClick={() => cameraApi.fit(ids)}>
            大きく映す
          </MenuItem>
          <MenuItem icon={<Copy20Regular />} secondaryContent="Ctrl+D" onClick={duplicateSelection}>
            複製
          </MenuItem>
          <MenuItem icon={<Group20Regular />} secondaryContent="Ctrl+G" onClick={groupSelection}>
            グループ化
          </MenuItem>
          <MenuDivider />
          <MenuItem icon={visible ? <EyeOff20Regular /> : <Eye20Regular />} onClick={() => setPartsVisible(ids, !visible)}>
            {visible ? '非表示にする' : '表示する'}
          </MenuItem>
          <MenuItem icon={locked ? <LockOpen20Regular /> : <LockClosed20Regular />} onClick={() => setPartsLocked(ids, !locked)}>
            {locked ? 'ロックを解除' : 'ロック（誤操作を防ぐ）'}
          </MenuItem>
          <MenuDivider />
          <MenuItem icon={<PanelRight20Regular />} secondaryContent="]" onClick={() => useUi.getState().setRightOpen(false)}>
            このパネルを隠す
          </MenuItem>
          <MenuItem icon={<Delete20Regular />} secondaryContent="Delete" onClick={deleteSelection}>
            削除
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

function Params({ node, keys }: { node: SceneNode; keys: (key: string) => boolean }) {
  const params = node.params as unknown as Record<string, number>;
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {(PARAM_DEFS[node.kind] ?? [])
        .filter((p) => keys(p.key))
        .map((p) => (
          <NumberField
            key={p.key}
            label={p.label}
            unit={p.unit}
            min={p.min}
            step={p.step ?? 1}
            disabled={node.locked}
            testId={`param-${p.key}`}
            value={params[p.key]}
            onCommit={(v) => updateNode(node.id, `${p.label}を変更`, (n) => void ((n.params as unknown as Record<string, number>)[p.key] = v), `param:${node.id}:${p.key}`)}
          />
        ))}
    </div>
  );
}

/** この部品を動かす・運ぶ工程。選ぶと、その工程へ移る。 */
function RelatedSteps({ node }: { node: SceneNode }) {
  const actions = useDocument((s) => s.doc.scenario.actions);
  const steps = actions.map((a, i) => ({ a, no: i + 1 })).filter(({ a }) => a.nodeId === node.id || (a.type !== 'wait' && a.carry.includes(node.id)));
  if (!steps.length) return null;
  return (
    <DisclosureSection title="この部品の動き" summary={`${steps.length} 工程`} testId="disclosure-steps">
      <ul className="flex flex-col gap-1">
        {steps.map(({ a, no }) => (
          <li key={a.id}>
            <button
              type="button"
              className="focus-ring tactile flex h-8 w-full items-center gap-2 rounded-lg border border-line bg-panel-2 px-2.5 text-left text-[13px] text-text hover:bg-panel-3"
              onClick={() => {
                useUi.getState().setMode('motion');
                useUi.getState().selectAction(a.id);
              }}
            >
              <span className="num shrink-0 text-[12px] text-text-3">{no}</span>
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              {a.nodeId === node.id ? null : <span className="shrink-0 text-[12px] text-text-3">運ばれる</span>}
            </button>
          </li>
        ))}
      </ul>
    </DisclosureSection>
  );
}

function Shell({ title, sub, menu, footer, children }: { title: ReactNode; sub?: ReactNode; menu?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  const { right } = useDock();
  return (
    <Dock side="right" width={right} label="部品の設定" testId="right-panel">
      <PanelHead title={title} sub={sub}>
        {menu}
      </PanelHead>
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer ? <div className="shrink-0 border-t border-line px-4 py-3.5">{footer}</div> : null}
    </Dock>
  );
}

const HOWTO = [
  ['見回す', 'ドラッグ'],
  ['横へ動かす', '右ドラッグ'],
  ['拡大・縮小', 'ホイール'],
  ['まとめて選ぶ', 'Ctrl を押しながらクリック'],
];

export function PropertiesPanel() {
  const open = useUi((s) => s.rightOpen);
  const selection = useUi((s) => s.selection);
  const nodes = useDocument((s) => s.doc.nodes);
  const actions = useDocument((s) => s.doc.scenario.actions);
  const selected = useMemo(() => nodes.filter((n) => selection.includes(n.id)), [nodes, selection]);

  if (!open)
    return (
      <Btn testId="open-right-panel" icon={<PanelRight20Regular />} title="部品の設定を出す（]）" className="fixed right-3 top-[72px] z-20 shadow-(--shadow)" onClick={() => useUi.getState().setRightOpen(true)}>
        設定
      </Btn>
    );
  if (!selected.length)
    return (
      <Shell title="部品を選んでください" sub="寸法・位置・色をここで変えられます。">
        <Sec title="3Dの操作">
          <dl className="grid grid-cols-[88px_1fr] gap-y-2 text-[13px]">
            {HOWTO.map(([k, v]) => (
              <Fragment key={k}>
                <dt className="text-text-3">{k}</dt>
                <dd className="text-text">{v}</dd>
              </Fragment>
            ))}
          </dl>
        </Sec>
      </Shell>
    );
  if (selected.length > 1) {
    const ids = selected.map((n) => n.id);
    const allLocked = selected.every((n) => n.locked);
    const anyVisible = selected.some((n) => n.visible);
    return (
      <Shell title={`${selected.length} 個の部品を選択中`} menu={<PartMenu nodes={selected} />}>
        <div className="grid grid-cols-2 gap-2 border-t border-line px-4 py-3.5">
          <Btn icon={<Group20Regular />} onClick={groupSelection}>
            グループ化
          </Btn>
          <Btn icon={<Copy20Regular />} onClick={duplicateSelection}>
            複製
          </Btn>
          <Btn testId="multi-lock" icon={allLocked ? <LockOpen20Regular /> : <LockClosed20Regular />} onClick={() => setPartsLocked(ids, !allLocked)}>
            {allLocked ? 'ロックを解除' : 'ロック'}
          </Btn>
          <Btn testId="multi-visible" icon={anyVisible ? <EyeOff20Regular /> : <Eye20Regular />} onClick={() => setPartsVisible(ids, !anyVisible)}>
            {anyVisible ? '非表示にする' : '表示する'}
          </Btn>
        </div>
        <ColorSection nodes={selected} defaultOpen />
      </Shell>
    );
  }

  const node = selected[0];
  const locked = node.locked;
  const defs = PARAM_DEFS[node.kind] ?? [];
  const primary = PRIMARY_PARAM_KEYS[node.kind];
  const isPrimary = (key: string) => !primary || primary.includes(key);
  const rest = defs.filter((p) => !isPrimary(p.key));
  const excluded = new Set([node.id, ...descendantIds(nodes, node.id)]);
  const parentOptions = [{ value: '__root', label: 'なし（最上位）' }, ...nodes.filter((n) => !excluded.has(n.id)).map((n) => ({ value: n.id, label: n.name }))];
  const parentName = nodes.find((n) => n.id === node.parentId)?.name ?? '親なし';
  const angles = node.transform.rotation.map((r) => Math.round(r));
  const overStroke = node.kind === 'airCylinder' && actions.some((a) => a.nodeId === node.id && a.type === 'linear' && a.distance > node.params.stroke + 1e-6);

  return (
    <Shell
      title={<EditableName key={node.id} value={node.name} label="部品名" onCommit={(v) => updateNode(node.id, '部品名を変更', (n) => void (n.name = v))} />}
      sub={KIND_INFO[node.kind].label}
      menu={<PartMenu nodes={selected} />}
      footer={
        <Btn testId="make-motion" icon={<Flow20Regular />} className="w-full" title={KIND_INFO[node.kind].motionNote} onClick={() => addAction(node.id)}>
          この部品の動きを作る
        </Btn>
      }
    >
      <div data-testid="properties">
        {locked ? (
          <div className="mx-4 mb-3 flex items-center justify-between gap-2 rounded-lg bg-warn-soft py-1.5 pl-3 pr-1.5 text-[12px] text-warn" role="note">
            <span>ロック中のため変えられません</span>
            <Btn small onClick={() => setPartsLocked([node.id], false)}>
              解除
            </Btn>
          </div>
        ) : null}
        {defs.length ? (
          <Sec>
            <Params node={node} keys={isPrimary} />
            {overStroke ? (
              <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-warn-soft px-2.5 py-1.5 text-[12px] text-warn" role="alert">
                <Warning16Filled className="mt-0.5 shrink-0" />
                ストロークを超えて動かす工程があります。
              </p>
            ) : null}
          </Sec>
        ) : null}
        {node.kind === 'importRoot' || node.kind === 'importPart' ? <ImportInfo node={node} /> : null}
        <Sec>
          <Vec3Field
            label="位置"
            unit="mm"
            step={5}
            disabled={locked}
            testId="pos"
            value={node.transform.position}
            onCommit={(v) => updateNode(node.id, '位置を変更', (n) => void (n.transform.position = v), `pos:${node.id}`)}
          />
        </Sec>
        <Gaps id={node.id} locked={locked} />
        <DisclosureSection title="回転・親の部品" summary={`${angles.some(Boolean) ? `${angles.filter(Boolean).join('・')}°` : '0°'}・${parentName}`} testId="disclosure-placement">
          <div className="flex flex-col gap-2.5">
            <Vec3Field
              label="回転"
              unit="°"
              step={15}
              disabled={locked}
              testId="rot"
              value={node.transform.rotation}
              onCommit={(v) => updateNode(node.id, '回転を変更', (n) => void (n.transform.rotation = v), `rot:${node.id}`)}
            />
            <Field label="親の部品（一緒に動く相手）">
              <SelectMenu ariaLabel="親の部品" disabled={locked} value={node.parentId ?? '__root'} options={parentOptions} onChange={(v) => moveNodes([node.id], v === '__root' ? null : v)} />
            </Field>
          </div>
        </DisclosureSection>
        {rest.length ? (
          <DisclosureSection
            title="細かい寸法"
            summary={rest.map((p) => `${SHORT_PARAM_LABEL[p.key] ?? p.label.replace(/（.*）/, '')} ${(node.params as unknown as Record<string, number>)[p.key]}`).join('・')}
            testId="disclosure-secondary-params"
          >
            <Params node={node} keys={(k) => !isPrimary(k)} />
          </DisclosureSection>
        ) : null}
        <ColorSection nodes={selected} />
        <RelatedSteps node={node} />
      </div>
    </Shell>
  );
}
