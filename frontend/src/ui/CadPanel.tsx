// 取り込んだCAD部品ごとに、今のどの部品と入れ替えるかを選び、動き・指摘を付け替えるパネル。
import { ArrowSwap20Regular, DocumentArrowUp20Regular, Checkmark16Regular, Search16Regular } from '@fluentui/react-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Vector3 } from 'three';
import { importModels } from '../app/commands';
import { setPartsVisible, transferToCad } from '../app/operations';
import { assignParts, cadSources, isCad, pickParts, suggestTargets, type CadSource } from '../domain/cadTransfer';
import type { ProjectDoc, Vec3 } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { useCadTransfer } from '../store/cadTransferStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { nearestParts } from '../viewport/assembly';
import { cameraApi } from '../viewport/controllers';
import { useDock } from '../viewport/dock';
import { focusBox, meshBoxes } from '../viewport/focus';
import { baseGroups } from '../viewport/registry';
import { notify } from './feedback';
import { Btn, Dock, helpClass, inputClass, PanelClose, PanelHead, Tag } from './kit';
import { MultiPick } from './MultiPick';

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

const bindText = (s?: CadSource) => (s ? [s.actions ? `工程 ${s.actions}` : '', s.reviews ? `指摘 ${s.reviews}` : ''].filter(Boolean).join('・') : '') || '動きなし';

/** 一度に並べるCAD部品の数。大きなCADでも、一覧の操作が重くならないようにする。 */
const PAGE = 60;

export function CadPanel() {
  const { left } = useDock();
  const open = useUi((s) => s.leftOpen);
  const doc = useDocument((s) => s.doc);
  const { moved, picks } = useCadTransfer();
  const suggested = useSuggestions(doc);
  const selection = useUi((s) => s.selection);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const list = useRef<HTMLUListElement>(null);

  const nodes = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  const cads = useMemo(() => doc.nodes.filter((n) => n.kind === 'importPart'), [doc.nodes]);
  const rest = useMemo(() => new Map(cadSources(doc).map((s) => [s.id, s])), [doc]);
  // 元に戻すと動きが元の部品へ戻るため、差し替えた記録は今の文書と突き合わせる。動きのない部品は、隠れているかで見分ける
  const done = Object.values(moved).filter(({ source: s, to }) => nodes.has(to) && !rest.has(s.id) && (s.actions + s.reviews ? nodes.has(s.id) : nodes.get(s.id)?.visible === false));
  const finished = new Set(done.map((m) => m.source.id));
  const assigned = assignParts(
    cads.map((c) => c.id),
    picks,
    suggested,
    (id) => nodes.has(id) && !finished.has(id),
  );
  const ready = cads.filter((c) => assigned[c.id].length);
  const readyCount = ready.reduce((sum, c) => sum + assigned[c.id].length, 0);
  const placed = new Set(Object.values(assigned).flat());
  const undecided = [...rest.values()].filter((s) => !placed.has(s.id));
  const doneCount = done.filter((m) => m.source.actions + m.source.reviews).length;
  const total = doneCount + rest.size;
  const concept = doc.nodes.filter((n) => !isCad(n) && n.visible);

  // 相手の候補があるCAD部品を先に並べる。選ぶたびに行が動かないよう、手で選んだ内容では並べ替えない
  const likely = new Set([...Object.values(suggested), ...done.map((m) => m.to)]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = cads.filter((c) => words.every((w) => c.name.toLowerCase().includes(w))).sort((a, b) => Number(likely.has(b.id)) - Number(likely.has(a.id)));
  // 3Dで選んだCAD部品と、相手を選んであるCAD部品は、件数の上限を超えても見せる
  const rows = found.filter((c, i) => i < limit || selection.includes(c.id) || !!picks[c.id]?.length);

  const focused = selection.find((id) => nodes.get(id)?.kind === 'importPart');
  useEffect(() => {
    if (focused) list.current?.querySelector(`[data-cad="${focused}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focused]);

  if (!open)
    return (
      <Btn testId="open-left-panel" icon={<ArrowSwap20Regular />} title="CAD部品と入れ替えるパネルを出す（[）" className="fixed left-3 top-[72px] z-20 shadow-(--shadow)" onClick={() => useUi.getState().setLeftOpen(true)}>
        CAD部品と入れ替える
      </Btn>
    );

  const swap = (cadIds: string[]) => {
    const pairs = cadIds.flatMap((to) => assigned[to].map((from) => ({ from, to })));
    if (!pairs.length) return;
    const records = pairs.map(({ from, to }) => [from, { source: rest.get(from) ?? { id: from, name: nodes.get(from)!.name, actions: 0, reviews: 0 }, to }] as const);
    const res = transferToCad(pairs);
    useCadTransfer.setState({ moved: { ...moved, ...Object.fromEntries(records) } });
    // 隠れた元の部品ではなく、代わりに残ったCAD部品を選んで見せる
    if (cadIds.length === 1) useUi.getState().select(cadIds);
    notify(
      res.unaligned || res.kept ? 'warning' : 'success',
      `部品 ${pairs.length} 個をCAD部品と入れ替えました`,
      [
        res.kept < pairs.length ? '元の部品は隠しました。' : '',
        res.actions + res.reviews ? `工程 ${res.actions} 件・指摘 ${res.reviews} 件を引き継ぎました。` : '',
        res.released ? `元の部品に載っていた ${res.released} 個は、位置を変えずに残しています。` : '',
        res.unaligned ? `CADの部品の向きが傾いているため、動く向きを決められない工程が ${res.unaligned} 件あります。「動作作成」で向きを確かめてください。` : '',
        res.kept ? `登録位置へ動かす工程が残っているロボット ${res.kept} 個は、表示したままにしています。` : '',
        '「元に戻す」で取り消せます。',
      ].join(''),
      res.unaligned || res.kept ? { timeout: 12000 } : undefined,
    );
  };
  const show = (ids: string[]) => {
    useUi.getState().select(ids);
    cameraApi.fit(ids);
  };
  const nameOf = (id: string) => nodes.get(id)?.name;
  /** 選べる今の部品。取り違えないよう、このCAD部品に近い順に並べ、付いている動きと、ほかで選んでいるかを添える。 */
  const loadParts = (cadId: string) => {
    const owner = new Map(Object.entries(assigned).flatMap(([cad, ids]) => ids.map((id) => [id, cad] as const)));
    return nearestParts([cadId], useUi.getState().time)
      .filter(({ node }) => !isCad(node) && !finished.has(node.id))
      .map(({ node }) => {
        const other = owner.get(node.id);
        return { id: node.id, label: node.name, note: other && other !== cadId ? `「${nameOf(other)}」で選択中` : bindText(rest.get(node.id)) };
      });
  };

  return (
    <Dock side="left" width={left} label="CAD部品と今の部品を入れ替える" testId="cad-panel">
      <PanelHead title="CAD部品と今の部品を入れ替える" back={{ label: '部品の一覧に戻る（続きは一覧から開けます）', testId: 'close-cad', onClick: () => useUi.getState().setModelPanel('tree') }}>
        <PanelClose side="left" name="入れ替えのパネル" shortcut="[" onClose={() => useUi.getState().setLeftOpen(false)} />
      </PanelHead>
      <p className={`-mt-1 px-4 pb-3 ${helpClass}`} data-testid="cad-help">
        CADモデルをこのアプリで作成したモデルと入れ替えることができます。選んだモデルに登録されていた指摘や動作はCADモデルに引き継がれ、元のモデルは非表示になります。
      </p>
      {total ? (
        <div className="flex shrink-0 items-center gap-2.5 px-4 pb-3">
          <span className="text-note text-text-3">動き・指摘のある部品</span>
          <div role="progressbar" aria-label="入れ替えの進み具合" aria-valuenow={doneCount} aria-valuemax={total} className="h-1.5 flex-1 overflow-hidden rounded-full bg-panel-3">
            <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${(doneCount / total) * 100}%` }} />
          </div>
          <span className="num text-note text-text-3" data-testid="cad-progress">
            {doneCount} / {total}
          </span>
        </div>
      ) : null}
      {cads.length > 6 ? (
        <div className="relative shrink-0 px-4 pb-3">
          <Search16Regular className="pointer-events-none absolute left-[26px] top-2 text-text-3" />
          <input type="search" data-testid="cad-search" value={query} aria-label="CAD部品を名前で絞り込む" placeholder={`CAD部品 ${cads.length} 個を名前で絞り込む`} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className={`${inputClass} w-full pl-8`} />
        </div>
      ) : null}
      {cads.length ? (
        <p className="shrink-0 border-t border-line bg-panel-2 px-4 py-2 text-read text-text-2" data-testid="cad-list-head">
          取り込んだCAD部品ごとに、入れ替える今の部品を選びます。名前で探せて、いくつでも選べます。
        </p>
      ) : null}
      <ul ref={list} className="thin-scroll min-h-0 flex-1 overflow-y-auto">
        {rows.map((c) => {
          const on = selection.includes(c.id);
          const from = assigned[c.id];
          const swapped = done.filter((m) => m.to === c.id);
          return (
            <li key={c.id} data-testid="cad-row" data-cad={c.id} className={`border-t border-line px-4 py-2.5 ${on ? 'selected-row' : ''}`}>
              <div className="flex min-h-[22px] items-center gap-2 text-ui">
                <Tag>CAD</Tag>
                <button type="button" title={`${c.name}（3Dで、このCAD部品と入れ替える部品を選びます）`} onClick={() => show([c.id, ...from])} className="focus-ring min-w-0 flex-1 truncate rounded text-left font-semibold text-text hover:underline">
                  {c.name}
                </button>
                {swapped.length ? (
                  <Tag tone="ok" testId="cad-done">
                    <Checkmark16Regular />
                    入れ替え済
                  </Tag>
                ) : null}
              </div>
              {swapped.length ? <p className="mt-0.5 truncate text-note text-text-3">元の部品：{swapped.map((m) => m.source.name).join('・')}</p> : null}
              <div className="mt-1.5 flex items-center gap-2">
                <ArrowSwap20Regular aria-hidden className="shrink-0 text-text-2" />
                <div className="min-w-0 flex-1">
                  <MultiPick
                    label={`「${c.name}」と入れ替える今の部品`}
                    placeholder={swapped.length ? '今の部品をさらに選ぶ…' : '今の部品を選ぶ…'}
                    help="このCAD部品に近い順です。いくつでも選べます。"
                    value={from}
                    nameOf={nameOf}
                    load={() => loadParts(c.id)}
                    onChange={(ids) => {
                      useCadTransfer.setState((s) => ({ picks: pickParts(s.picks, c.id, ids) }));
                      useUi.getState().select([c.id, ...ids]);
                    }}
                  />
                </div>
                <Btn small kind={on && from.length ? 'primary' : 'plain'} disabled={!from.length} aria-label={`選んだ今の部品を「${c.name}」と入れ替える`} onClick={() => swap([c.id])}>
                  入れ替える
                </Btn>
              </div>
            </li>
          );
        })}
        {found.length > rows.length ? (
          <li className="border-t border-line px-4 py-3">
            <button type="button" onClick={() => setLimit(limit + PAGE)} className="focus-ring rounded text-note text-text-2 underline hover:text-text">
              ほかのCAD部品 {found.length - rows.length} 個も表示
            </button>
          </li>
        ) : null}
        {!rows.length ? <li className={`border-t border-line px-4 py-4 ${helpClass}`}>{cads.length ? '一致するCAD部品がありません。' : 'CAD部品がまだありません。取り込むと、ここで今の部品と入れ替えられます。'}</li> : null}
      </ul>
      <div className="flex shrink-0 flex-col gap-2 border-t border-line px-4 py-3.5">
        {!cads.length ? (
          <Btn kind="primary" icon={<DocumentArrowUp20Regular />} onClick={() => importModels()}>
            CADを取り込む
          </Btn>
        ) : (
          <>
            {undecided.length ? (
              <button type="button" data-testid="cad-undecided" title="3Dで、まだ決まっていない部品を選びます" onClick={() => show(undecided.map((s) => s.id))} className="focus-ring rounded text-left text-read text-warn hover:underline">
                入れ替え先が決まっていない、動き・指摘のある部品 {undecided.length} 個：{undecided.slice(0, 3).map((s) => s.name).join('・')}
                {undecided.length > 3 ? ' ほか' : ''}
              </button>
            ) : null}
            {ready.length || rest.size ? (
              <Btn kind="primary" testId="cad-move-all" disabled={!ready.length} onClick={() => swap(ready.map((c) => c.id))}>
                選んだ {readyCount} 個をまとめて入れ替える
              </Btn>
            ) : (
              <>
                {concept.length ? (
                  <Btn testId="cad-hide-rest" onClick={() => setPartsVisible(concept.map((n) => n.id), false)}>
                    残っている元の部品 {concept.length} 個も隠す
                  </Btn>
                ) : null}
                <Btn kind="primary" testId="cad-finish" onClick={() => useUi.getState().setModelPanel('tree')}>
                  部品の一覧に戻る
                </Btn>
              </>
            )}
          </>
        )}
      </div>
    </Dock>
  );
}
