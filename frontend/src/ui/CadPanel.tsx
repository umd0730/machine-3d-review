// 仮部品に付けた動き・指摘を、取り込んだCAD部品へ付け替えて差し替えるパネル。
import { ArrowSwap20Regular, Checkmark16Regular, Dismiss20Regular } from '@fluentui/react-icons';
import { useEffect, useMemo, useState } from 'react';
import { Vector3 } from 'three';
import { importModels } from '../app/commands';
import { setPartsVisible, transferToCad } from '../app/operations';
import { cadSources, isCad, suggestTargets, type CadSource } from '../domain/cadTransfer';
import type { ProjectDoc, Vec3 } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { useCadTransfer } from '../store/cadTransferStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { cameraApi } from '../viewport/controllers';
import { useDock } from '../viewport/dock';
import { focusBox, meshBoxes } from '../viewport/focus';
import { baseGroups } from '../viewport/registry';
import { notify } from './feedback';
import { Btn, Dock, helpClass, IconBtn, PanelHead, Tag } from './kit';
import { SelectMenu } from './primitives';

/** 3Dに出ている形の中心。非表示の部品も、位置の手がかりとして使う。 */
function centerOf(id: string): Vec3 | null {
  const g = baseGroups.get(id);
  if (!g) return null;
  const boxes = meshBoxes(g);
  if (!boxes.length) return null;
  const c = focusBox(boxes).box.getCenter(new Vector3());
  return [c.x, c.y, c.z];
}

/** 名前と位置からの候補。形の読み込みが終わったら求め直す。 */
function useSuggestions(doc: ProjectDoc): Record<string, string> {
  const entries = useAssets((s) => s.entries);
  const [found, setFound] = useState<Record<string, string>>({});
  useEffect(() => {
    const t = setTimeout(() => setFound(suggestTargets(doc, cadSources(doc), centerOf)), 150);
    return () => clearTimeout(t);
  }, [doc, entries]);
  return found;
}

const bindText = (s: CadSource) => [s.actions ? `工程 ${s.actions}` : '', s.reviews ? `指摘 ${s.reviews}` : ''].filter(Boolean).join('・');

export function CadPanel() {
  const { left } = useDock();
  const doc = useDocument((s) => s.doc);
  const { moved, picks } = useCadTransfer();
  const suggested = useSuggestions(doc);
  const selection = useUi((s) => s.selection);

  const names = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n.name])), [doc.nodes]);
  const parts = useMemo(() => doc.nodes.filter((n) => n.kind === 'importPart').map((n) => ({ value: n.id, label: n.name })), [doc.nodes]);
  const rest = useMemo(() => cadSources(doc), [doc]);
  // 元に戻すと動きが仮部品へ戻るため、差し替えた記録は今の文書と突き合わせる
  const done = Object.values(moved).filter((m) => names.has(m.source.id) && names.has(m.to) && !rest.some((s) => s.id === m.source.id));
  const total = done.length + rest.length;
  const targetOf = (id: string) => [picks[id], suggested[id]].find((t) => t && names.has(t)) ?? '';
  const ready = rest.filter((s) => targetOf(s.id));
  const files = doc.assets.map((a) => a.name);
  const concept = doc.nodes.filter((n) => !isCad(n) && n.visible);

  const move = (list: CadSource[]) => {
    const pairs = list.map((s) => ({ from: s.id, to: targetOf(s.id) })).filter((p) => p.to);
    if (!pairs.length) return;
    const res = transferToCad(pairs, done.map((m) => m.source.id));
    useCadTransfer.setState({ moved: { ...moved, ...Object.fromEntries(list.filter((s) => targetOf(s.id)).map((s) => [s.id, { source: s, to: targetOf(s.id) }])) } });
    notify(
      res.unaligned ? 'warning' : 'success',
      `工程 ${res.actions} 件・指摘 ${res.reviews} 件をCAD部品へ付け替えました`,
      res.unaligned ? `CADの部品の向きが傾いているため、動く向きを決められない工程が ${res.unaligned} 件あります。「動作作成」で向きを確かめてください。` : '元のCADファイルは変わりません。「元に戻す」で取り消せます。',
      res.unaligned ? { timeout: 12000 } : undefined,
    );
  };
  const show = (ids: string[]) => {
    useUi.getState().select(ids);
    cameraApi.fit(ids);
  };

  return (
    <Dock side="left" width={left} label="仮部品をCAD部品に差し替える" testId="cad-panel">
      <div data-manual="cad-transfer" className="flex min-h-0 flex-1 flex-col">
      <PanelHead title="仮部品をCAD部品に差し替える">
        <IconBtn testId="close-cad" label="閉じる" tip="部品の一覧に戻る（続きは一覧から開けます）" onClick={() => useUi.getState().setModelPanel('tree')}>
          <Dismiss20Regular />
        </IconBtn>
      </PanelHead>
      <p className={`-mt-1.5 px-4 pb-3 ${helpClass}`} data-testid="cad-help">
        {files.length ? `${files[files.length - 1]}${files.length > 1 ? ` ほか ${files.length - 1} 件` : ''}（部品 ${parts.length}）。` : ''}
        元のCADファイルは変わりません。仮部品に付けた動き・指摘を本番のCAD形状へ付け替えて、そのまま動作・干渉確認できます。
      </p>
      {total ? (
        <div className="flex shrink-0 items-center gap-2.5 px-4 pb-3">
          <div role="progressbar" aria-label="差し替えの進み具合" aria-valuenow={done.length} aria-valuemax={total} className="h-1.5 flex-1 overflow-hidden rounded-full bg-panel-3">
            <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${(done.length / total) * 100}%` }} />
          </div>
          <span className="num text-[12px] text-text-3" data-testid="cad-progress">
            {done.length} / {total}
          </span>
        </div>
      ) : null}
      <ul className="thin-scroll min-h-0 flex-1 overflow-y-auto">
        {done.map(({ source: s, to }) => (
          <li key={s.id} className="border-t border-line px-4 py-2.5" data-testid="cad-done">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate font-semibold text-text">{s.name}</span>
              <span className="num text-[12px] text-text-3">{bindText(s)}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-[12px] text-text-2">
              <ArrowSwap20Regular className="shrink-0" />
              <button type="button" onClick={() => show([to])} className="focus-ring min-w-0 flex-1 truncate rounded text-left hover:underline">
                {names.get(to)}
              </button>
              <Tag tone="ok">
                <Checkmark16Regular />
                差し替え済
              </Tag>
            </div>
          </li>
        ))}
        {rest.map((s) => {
          const to = targetOf(s.id);
          const on = selection.includes(s.id);
          return (
            <li key={s.id} data-testid="cad-row" className={`border-t border-line px-4 py-2.5 ${on ? 'bg-accent-soft shadow-[inset_3px_0_0_var(--accent)]' : ''}`}>
              <div className="flex items-center gap-2 text-[13px]">
                <button type="button" title="3Dで、この部品と移し先を選びます" onClick={() => show(to ? [s.id, to] : [s.id])} className="focus-ring min-w-0 flex-1 truncate rounded text-left font-semibold text-text hover:underline">
                  {s.name}
                </button>
                <span className="num shrink-0 text-[12px] text-text-3">{bindText(s)}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <ArrowSwap20Regular className="shrink-0 text-text-2" />
                <div className="min-w-0 flex-1">
                  <SelectMenu
                    ariaLabel={`「${s.name}」の差し替え先`}
                    value={to}
                    placeholder="CAD部品を選ぶ…"
                    options={parts}
                    onChange={(v) => {
                      useCadTransfer.setState({ picks: { ...picks, [s.id]: v } });
                      show([s.id, v]);
                    }}
                  />
                </div>
                <Btn small kind={on ? 'primary' : 'plain'} disabled={!to} aria-label={`「${s.name}」をCAD部品に差し替える`} onClick={() => move([s])}>
                  差し替える
                </Btn>
              </div>
            </li>
          );
        })}
        {!total ? (
          <li className={`border-t border-line px-4 py-4 ${helpClass}`}>{parts.length ? '動きや指摘の付いた仮部品はありません。' : 'CAD部品がまだありません。取り込むと、ここで仮部品の動きと指摘を付け替えられます。'}</li>
        ) : null}
      </ul>
      <div className="flex shrink-0 flex-col gap-2 border-t border-line px-4 py-3.5">
        {!parts.length ? (
          <Btn kind="primary" onClick={() => importModels()}>
            CADを取り込む
          </Btn>
        ) : rest.length ? (
          <>
            <Btn kind="primary" testId="cad-move-all" disabled={!ready.length} onClick={() => move(ready)}>
              {ready.length < rest.length ? `差し替え先の決まった ${ready.length} 件をまとめて差し替える` : `残り ${ready.length} 件をまとめて差し替える`}
            </Btn>
            <p className={`text-center ${helpClass}`}>候補は名前と位置から選んでいます。差し替えた仮部品は自動で隠します（「元に戻す」で戻せます）。</p>
          </>
        ) : (
          <>
            {concept.length ? (
              <Btn testId="cad-hide-rest" onClick={() => setPartsVisible(concept.map((n) => n.id), false)}>
                残っている仮部品 {concept.length} 個も隠す
              </Btn>
            ) : null}
            <Btn kind="primary" testId="cad-finish" onClick={() => useUi.getState().setModelPanel('tree')}>
              部品の一覧に戻る
            </Btn>
          </>
        )}
      </div>
      </div>
    </Dock>
  );
}
