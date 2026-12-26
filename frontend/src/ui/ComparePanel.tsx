// 案の比較画面。左で並べる案を選び、3Dを横に並べ、その下に同じ順で数値・変えたところ・メモをそろえて置く。
import { Add20Regular, BranchFork20Regular, Checkmark16Regular, Dismiss20Regular, Edit16Regular } from '@fluentui/react-icons';
import { useMemo, type ReactNode } from 'react';
import { compareKey, retryCompareCheck, useAutoCompareCheck, useCompareCheck } from '../app/compareCheck';
import { addProposalsFromFile, createBranch, openProposal, renameProposal, setProposalNote } from '../app/proposalCommands';
import { diffContents, highlightedParts, isComparable, summarize, type Change, type ChangeKind, type ProposalSummary } from '../domain/compare';
import { hitStatuses } from '../domain/hits';
import { proposalLabel, proposalTree } from '../domain/proposals';
import type { Vec3 } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { comparedProposals, MAX_COMPARE, scheduleOf, useCompare, type ComparedProposal } from '../store/compareStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { CompareCanvas, compareView, paneElements } from '../viewport/CompareCanvas';
import { useDockState, useNarrow } from '../viewport/dock';
import { HEADER_H, PLAYBAR_H } from '../viewport/placement';
import { ViewportBoundary } from '../viewport/ViewportBoundary';
import { ViewButtons } from '../viewport/ViewportPanel';
import { Btn, EditableName, helpClass, IconBtn, Tag } from './kit';
import { PlayButton, PlayOptions, Scrubber, TimeReadout } from './PlayBar';
import { originOf, ProposalNo } from './ProposalMenu';

const CHANGE: Record<ChangeKind, { mark: string; label: string; className: string }> = {
  added: { mark: '＋', label: '追加', className: 'text-ok' },
  removed: { mark: '−', label: '削除', className: 'text-err' },
  changed: { mark: '△', label: '変更', className: 'text-warn' },
};
const TARGET_LABEL: Record<Change['target'], string> = { part: '部品', action: '工程', point: '登録位置' };

const LIST_W = 320;
const HEAD_H = 52;

interface CellProps {
  item: ComparedProposal;
  summary: ProposalSummary;
  size: Vec3 | null | undefined;
  /** 左端の案。自分が左端なら null */
  base: { summary: ProposalSummary; size: Vec3 | null | undefined } | null;
}

function CycleCell({ summary: s, base }: CellProps) {
  if (s.cycleTime <= 0 && !s.errors) return <span className="text-text-3">工程なし</span>;
  const delta = base && base.summary.cycleTime > 0 && s.cycleTime > 0 ? s.cycleTime - base.summary.cycleTime : 0;
  return (
    <>
      <span className={`num font-semibold ${delta < -0.005 ? 'text-ok' : ''}`}>{s.cycleTime.toFixed(2)} s</span>
      {Math.abs(delta) >= 0.005 ? (
        <Tag tone={delta < 0 ? 'ok' : 'warn'}>
          {Math.abs(delta).toFixed(2)} s {delta < 0 ? '短い' : '長い'}
        </Tag>
      ) : null}
      {s.errors ? <Tag tone="err">計算できない工程 {s.errors}</Tag> : null}
    </>
  );
}

function MarginCell({ summary: s }: CellProps) {
  if (s.margin === null) return <span className="text-text-3">{s.target > 0 ? '—' : '目標なし'}</span>;
  const over = s.margin < -1e-9;
  return (
    <>
      <span className={over ? 'font-semibold text-err' : ''}>
        <span className="num">{Math.abs(s.margin).toFixed(2)} s</span> {over ? '超過' : '余裕'}
      </span>
      <span className="truncate text-[12px] text-text-3">目標 {s.target.toFixed(2)}</span>
    </>
  );
}

/** 動作中の干渉。調べ終えていない間は、なしと見分けられるようにする。 */
function HitCell({ item }: CellProps) {
  const { id } = item.proposal;
  const entries = useAssets((s) => s.entries);
  const result = useCompareCheck((s) => s.results[id]);
  const running = useCompareCheck((s) => (s.running?.id === id ? s.running.progress : null));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- entries は、CADを読み終えたことを反映するため
  const key = useMemo(() => compareKey(item), [item, entries]);
  if (running !== null) return <span className="text-text-3">調べています… {Math.round(running * 100)}%</span>;
  if (!result || result.key !== key) return <span className="text-text-3">まだ調べていません</span>;
  const retry = (
    <button type="button" className="focus-ring shrink-0 rounded text-[12px] text-accent-text underline" onClick={() => retryCompareCheck(id)}>
      調べ直す
    </button>
  );
  if (result.error)
    return (
      <>
        <span className="truncate text-err" title={result.error}>
          調べられませんでした
        </span>
        {retry}
      </>
    );
  const statuses = hitStatuses(result.hits, item.content.reviews);
  const open = statuses.filter((s) => !s.accepted).length;
  const accepted = statuses.length - open;
  const partial = !result.complete || result.unread > 0;
  return (
    <>
      {open ? (
        <Tag tone="err">
          {open} 組{result.complete ? '' : '以上'}
        </Tag>
      ) : partial ? (
        <Tag tone="warn">確かめ終えていません</Tag>
      ) : (
        <Tag tone="ok">なし</Tag>
      )}
      {accepted ? <Tag>問題なし {accepted} 組</Tag> : null}
      {result.always.length ? (
        <span title="最初から最後まで重なっている組です。取り付け部など、意図した重なりのこともあります。">
          <Tag tone="warn">常時の重なり {result.always.length} 組</Tag>
        </span>
      ) : null}
      {!result.complete ? (
        <>
          <span className="text-[12px] text-text-3">{result.checkedUntil.toFixed(2)} s まで</span>
          {retry}
        </>
      ) : null}
      {result.unread ? <span className="text-[12px] text-warn">読めないCAD {result.unread} 個を除く</span> : null}
    </>
  );
}

function ReviewCell({ summary: s }: CellProps) {
  return (
    <span className={s.openReviews ? '' : 'text-text-3'}>
      <span className="num">{s.openReviews}</span> 件
    </span>
  );
}

/** CAD を読み込めないと、大きさは実際より小さく出る。 */
function SizeCell({ item, size, base }: CellProps) {
  const state = useAssets((s) => {
    const st = item.content.nodes.map((n) => ('assetFile' in n.params ? (s.entries[n.params.assetFile]?.status ?? 'loading') : 'ready'));
    return st.includes('error') ? 'error' : st.includes('loading') ? 'loading' : 'ready';
  });
  if (state === 'loading') return <span className="text-text-3">CADを読込中…</span>;
  if (state === 'error') return <span className="text-err">CADの一部を読めません</span>;
  if (!size) return <span className="text-text-3">—</span>;
  const text = `${size[0]} × ${size[1]} × ${size[2]} mm`;
  return (
    <span className="truncate" title={text}>
      <span className="num">{text}</span>
      {base && String(base.size) === String(size) ? <span className="ml-1.5 text-[12px] text-text-3">同じ</span> : null}
    </span>
  );
}

const ROWS: { id: string; label: string; sub?: string; Cell: (p: CellProps) => ReactNode }[] = [
  { id: 'cycle', label: 'サイクルタイム', Cell: CycleCell },
  { id: 'margin', label: '目標との差', Cell: MarginCell },
  { id: 'hits', label: '動作中の干渉', Cell: HitCell },
  { id: 'reviews', label: '未完了の指摘', Cell: ReviewCell },
  { id: 'size', label: '装置寸法', sub: '幅×奥行×高さ', Cell: SizeCell },
];

function PickList({ items, left, tinted }: { items: ComparedProposal[]; left: number; tinted: boolean }) {
  const doc = useDocument((s) => s.doc);
  const ids = items.map((i) => i.proposal.id);
  const toggle = (id: string) => useCompare.getState().setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const contents = useMemo(() => new Map(doc.proposals.map((p) => [p.id, comparedProposals(doc, [p.id])[0]?.content])), [doc]);
  return (
    <section aria-label="比べる案" className="thin-scroll flex min-h-0 flex-col gap-2 overflow-y-auto border-r border-line bg-panel-solid px-4 py-3.5" style={{ width: left }}>
      <div>
        <h2 className="text-[15px] font-semibold text-text">案を比べる</h2>
        <p className={`mt-0.5 ${helpClass}`}>左端の案を基準に違いを出します。{doc.proposals.length > MAX_COMPARE ? `並べられるのは ${MAX_COMPARE} 案までです。` : ''}
          {ids.length === 1 && doc.proposals.length > 1 ? '最後の1案は外せません。' : ''}</p>
      </div>
      <div className="flex flex-col">
        {proposalTree(doc.proposals).map(({ proposal: p }) => {
          const on = ids.includes(p.id);
          const content = contents.get(p.id);
          const cycle = content ? scheduleOf(content).schedule.cycleTime : 0;
          return (
            <button
              key={p.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              aria-label={proposalLabel(p)}
              title={proposalLabel(p)}
              data-testid={`compare-pick-${p.no}`}
              disabled={on ? ids.length <= 1 : ids.length >= MAX_COMPARE}
              onClick={() => toggle(p.id)}
              className="focus-ring -mx-1.5 flex h-8 shrink-0 items-center gap-2 rounded-lg px-1.5 text-left text-[13px] text-text hover:bg-panel-2 disabled:opacity-50"
            >
              <span aria-hidden className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${on ? 'border-accent bg-accent text-on-accent' : 'border-line-2'}`}>
                {on ? <Checkmark16Regular className="h-3 w-3" /> : null}
              </span>
              <b className="num shrink-0 font-semibold">案{p.no}</b>
              <span className="min-w-0 flex-1 truncate text-[12px] text-text-3">{p.name}</span>
              <span className="num shrink-0 text-[12px] text-text-2">{cycle > 0 ? `${cycle.toFixed(2)} s` : '—'}</span>
            </button>
          );
        })}
      </div>
      <Btn testId="compare-branch" icon={<BranchFork20Regular />} onClick={() => createBranch('変更案')}>
        今の案から分ける
      </Btn>
      <Btn testId="compare-add-file" icon={<Add20Regular />} onClick={() => void addProposalsFromFile()}>
        別のファイルから
      </Btn>
      {tinted ? (
        <p className={helpClass}>
          3Dの色：<span className="font-semibold text-ok">緑</span>は追加、<span className="font-semibold text-warn">橙</span>は変更した部品です。
        </p>
      ) : null}
    </section>
  );
}

/** 案の名前と3Dの枠。 */
function Pane({ item, isBase, editable }: { item: ComparedProposal; isBase: boolean; editable: boolean }) {
  const { proposal: p, schedule } = item;
  const proposals = useDocument((s) => s.doc.proposals);
  const active = useDocument((s) => s.doc.activeProposalId === p.id);
  const edit = () => {
    openProposal(p.id);
    useUi.getState().setMode('model');
  };
  return (
    <section aria-label={proposalLabel(p)} data-testid={`compare-col-${p.no}`} className="@container flex min-w-0 flex-col border-r border-line last:border-r-0">
      <header className="flex shrink-0 items-center gap-2 border-b border-line bg-panel-solid px-3.5" style={{ height: HEAD_H }}>
        <ProposalNo no={p.no} active={active} />
        <h3 className="min-w-0 text-[13px] font-semibold text-text">
          {editable ? <EditableName value={p.name} label={`案${p.no}の名前`} onCommit={(v) => renameProposal(p.id, v)} /> : <span className="block truncate">{p.name}</span>}
        </h3>
        <span className="hidden min-w-0 shrink-[4] truncate text-[12px] text-text-3 @[300px]:inline" title={originOf(p, proposals)}>
          {isBase ? '基準' : originOf(p, proposals)}
        </span>
        {editable ? (
          <Btn small icon={<Edit16Regular />} className="ml-auto" testId={`compare-edit-${p.no}`} aria-label={`${proposalLabel(p)}を直す`} onClick={edit}>
            <span className="hidden @[260px]:inline">{active ? '直す' : 'この案を直す'}</span>
          </Btn>
        ) : (
          <span className="num ml-auto shrink-0 text-[13px] font-semibold text-text">{schedule.cycleTime > 0 ? `${schedule.cycleTime.toFixed(2)} s` : '工程なし'}</span>
        )}
      </header>
      <div
        ref={(el) => {
          if (el) paneElements.set(p.id, el);
          return () => {
            if (paneElements.get(p.id) === el) paneElements.delete(p.id);
          };
        }}
        role="img"
        aria-label={`${proposalLabel(p)}の3D表示`}
        className="min-h-0 flex-1 cursor-grab touch-none active:cursor-grabbing"
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
      />
    </section>
  );
}

const changeText = (c: Change) => (c.kind === 'changed' ? `${c.name}：${c.details[0]}${c.details.length > 1 ? ` ほか ${c.details.length - 1}` : ''}` : `${c.name}を${CHANGE[c.kind].label}`);

function ChangeCell({ id, no, isBase, changes, lines }: { id: string; no: number; isBase: boolean; changes: Change[] | null; lines: number }) {
  const open = useCompare((s) => s.listId === id);
  if (isBase) return <span className="text-text-3">—</span>;
  if (!changes) return <span className="text-text-3">基準の案と共通の部品がない、別の構想です。</span>;
  if (!changes.length) return <span className="text-text-3">基準の案と同じです。</span>;
  return (
    <div className="flex min-w-0 flex-col items-start">
      {changes.slice(0, lines).map((c) => (
        <span key={`${c.target}-${c.id}`} className="block w-full truncate leading-[22px]" title={[c.name, ...c.details].join('\n')}>
          <span aria-hidden className={`mr-1 font-semibold ${CHANGE[c.kind].className}`}>
            {CHANGE[c.kind].mark}
          </span>
          {changeText(c)}
        </span>
      ))}
      <button type="button" data-testid={`compare-list-${no}`} aria-expanded={open} onClick={() => useCompare.getState().setList(open ? null : id)} className="focus-ring rounded text-[12px] leading-[22px] text-accent-text underline">
        {open ? '一覧を閉じる' : `すべて見る（${changes.length} 件）`}
      </button>
    </div>
  );
}

function ChangeList({ base, target, changes }: { base: ComparedProposal; target: ComparedProposal; changes: Change[] }) {
  return (
    <aside aria-label="変えたところの一覧" data-testid="compare-changes" className="fixed right-0 z-10 flex flex-col border-l border-line bg-panel-solid" style={{ width: LIST_W, top: HEADER_H, bottom: PLAYBAR_H }}>
      <header className="flex shrink-0 items-center gap-2 border-b border-line pl-4 pr-3" style={{ height: HEAD_H }}>
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-text">
          案{base.proposal.no} から 案{target.proposal.no} で変えたところ
        </h2>
        <span className="num text-[12px] text-text-3">{changes.length} 件</span>
        <IconBtn label="一覧を閉じる" onClick={() => useCompare.getState().setList(null)}>
          <Dismiss20Regular />
        </IconBtn>
      </header>
      <ul className="thin-scroll min-h-0 flex-1 overflow-auto">
        {changes.map((c) => (
          <li key={`${c.target}-${c.id}`} className="border-b border-line px-4 py-2.5">
            <div className="flex items-baseline gap-2">
              <span className={`shrink-0 text-[12px] font-semibold ${CHANGE[c.kind].className}`}>
                {CHANGE[c.kind].mark}
                {CHANGE[c.kind].label}
              </span>
              <span className="min-w-0 break-words text-[13px] font-semibold text-text">{c.name}</span>
              <span className="ml-auto shrink-0 text-[12px] text-text-3">{TARGET_LABEL[c.target]}</span>
            </div>
            {c.details.map((d) => (
              <div key={d} className="mt-0.5 break-words text-[12px] text-text-2">
                {d}
              </div>
            ))}
          </li>
        ))}
      </ul>
    </aside>
  );
}

function CompareBar({ items, cycle }: { items: ComparedProposal[]; cycle: number }) {
  const presentation = useUi((s) => s.presentation);
  const narrow = useNarrow();
  const longest = items.find((i) => i.schedule.cycleTime === cycle) ?? items[0];
  return (
    <section
      role="group"
      aria-label="並べた案の再生"
      data-testid="compare-bar"
      className={
        presentation
          ? 'fixed bottom-5 left-1/2 z-30 flex w-[min(760px,calc(100vw-40px))] -translate-x-1/2 items-center gap-3 rounded-xl border border-line-2 bg-panel-solid px-3.5 py-2.5 shadow-(--shadow)'
          : 'fixed inset-x-0 bottom-0 z-20 flex h-14 items-center gap-3 border-t border-line bg-panel-solid px-4'
      }
    >
      <PlayButton />
      <TimeReadout cycle={cycle} />
      <Scrubber cycle={cycle} />
      {narrow && presentation ? null : <span className="shrink-0 whitespace-nowrap text-[12px] text-text-3">{items.length === 2 ? '両方の案' : 'すべての案'}を同時に再生</span>}
      <PlayOptions schedule={longest.schedule} />
      {presentation ? (
        <Btn testId="presentation-end" onClick={() => useUi.getState().setPresentation(false)}>
          終わる <span className="num text-[12px] text-text-3">Esc</span>
        </Btn>
      ) : null}
    </section>
  );
}

function OnlyOne() {
  return (
    <section aria-label="案の比較" className="absolute top-1/2 left-1/2 w-[460px] max-w-[calc(100%-24px)] -translate-1/2 rounded-xl border border-line-2 bg-panel-solid p-6 text-center">
      <h2 className="text-[18px] font-semibold text-text">比べる案がまだありません</h2>
      <p className="mt-2 text-[13px] leading-relaxed text-text-2">今の案を残したまま分けるか、別に作った装置のファイルを加えると、3Dと数値を並べて比べられます。</p>
      <div className="mt-5 flex justify-center gap-2">
        <Btn
          kind="primary"
          testId="compare-branch"
          icon={<BranchFork20Regular />}
          onClick={() => {
            createBranch('変更案');
            useUi.getState().setMode('model');
          }}
        >
          今の案から分ける
        </Btn>
        <Btn testId="compare-add-file" icon={<Add20Regular />} onClick={() => void addProposalsFromFile()}>
          別のファイルから
        </Btn>
      </div>
    </section>
  );
}

export function ComparePanel() {
  const doc = useDocument((s) => s.doc);
  const { ids: picked, listId, sizes } = useCompare();
  const presentation = useUi((s) => s.presentation);
  const { height } = useDockState();
  const narrow = useNarrow();

  const items = useMemo(() => comparedProposals(doc, picked), [doc, picked]);
  const base = items[0];
  const summaries = useMemo(() => new Map(items.map((i) => [i.proposal.id, summarize(i.content, i.schedule)])), [items]);
  const diffs = useMemo(() => new Map(items.slice(1).filter((i) => isComparable(items[0].content, i.content)).map((i) => [i.proposal.id, diffContents(items[0].content, i.content)])), [items]);
  const tints = useMemo(() => new Map([...diffs].map(([id, changes]) => [id, highlightedParts(items.find((i) => i.proposal.id === id)!.content.nodes, changes)])), [diffs, items]);
  const single = doc.proposals.length < 2;
  const checked = useMemo(() => (single ? [] : items), [single, items]);
  useAutoCompareCheck(checked);

  const listed = presentation ? undefined : items.find((i) => i.proposal.id === listId);
  const listChanges = listed && diffs.get(listed.proposal.id);
  const right = listChanges ? LIST_W : 0;
  const top = presentation ? 0 : HEADER_H;
  const bottom = presentation ? 0 : PLAYBAR_H;
  const left = presentation ? 0 : narrow ? 190 : 230;

  // 低い画面では行を詰め、それでも足りなければ表の中でスクロールして、3Dの高さを残す
  const low = height < 840;
  const [rowH, changeH, noteH] = low ? [32, 78, 46] : [38, 118, 60];
  const tableH = presentation ? 0 : Math.min(ROWS.length * rowH + changeH + noteH, Math.round((height - top - bottom - HEAD_H) * 0.6));
  const columns = { gridTemplateColumns: `${left}px repeat(${items.length}, minmax(0, 1fr))` };
  const cell = 'min-w-0 border-l border-line px-3.5';
  const head = 'px-4 text-left text-[12px] font-normal text-text-3';

  return (
    <main aria-label="案の比較" data-testid="compare" className="fixed inset-0 bg-bg">
      {single ? (
        <>
          <OnlyOne />
          {presentation ? (
            <div className="absolute bottom-5 left-1/2 -translate-x-1/2">
              <Btn testId="presentation-end" onClick={() => useUi.getState().setPresentation(false)}>
                終わる
              </Btn>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <ViewportBoundary>
            <CompareCanvas items={items} tints={tints} />
          </ViewportBoundary>
          <div className="absolute left-0 grid" style={{ top, right, bottom: bottom + tableH, gridTemplateColumns: `${left}px minmax(0, 1fr)` }}>
            {presentation ? <span /> : <PickList items={items} left={left} tinted={[...tints.values()].some((t) => t.size > 0)} />}
            <div className="grid min-h-0" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
              {items.map((item) => (
                <Pane key={item.proposal.id} item={item} isBase={item === base} editable={!presentation} />
              ))}
            </div>
          </div>
          {presentation ? null : (
            <div role="table" aria-label="案ごとの数値と変えたところ" className="thin-scroll absolute left-0 overflow-y-auto border-t border-line bg-panel-solid text-[13px] text-text" style={{ right, bottom, height: tableH }}>
              {ROWS.map(({ id, label, sub, Cell }) => (
                <div key={id} role="row" className="grid items-stretch border-b border-line" style={{ ...columns, height: rowH }}>
                  <div role="rowheader" className={`${head} flex items-center gap-1.5 whitespace-nowrap`}>
                    {label}
                    {sub && !narrow ? <span>{sub}</span> : null}
                  </div>
                  {items.map((item) => (
                    <div key={item.proposal.id} role="cell" data-testid={`compare-${id}-${item.proposal.no}`} className={`${cell} flex items-center gap-2 overflow-hidden whitespace-nowrap`}>
                      <Cell
                        item={item}
                        summary={summaries.get(item.proposal.id)!}
                        size={sizes[item.proposal.id]}
                        base={item === base ? null : { summary: summaries.get(base.proposal.id)!, size: sizes[base.proposal.id] }}
                      />
                    </div>
                  ))}
                </div>
              ))}
              <div role="row" className="grid border-b border-line" style={{ ...columns, height: changeH }}>
                <div role="rowheader" className={`${head} pt-2`}>
                  変えたところ
                </div>
                {items.map((item) => (
                  <div key={item.proposal.id} role="cell" data-testid={`compare-diff-${item.proposal.no}`} className={`${cell} overflow-hidden pt-1.5`}>
                    <ChangeCell id={item.proposal.id} no={item.proposal.no} isBase={item === base} changes={diffs.get(item.proposal.id) ?? null} lines={low ? 2 : 4} />
                  </div>
                ))}
              </div>
              <div role="row" className="grid" style={{ ...columns, height: noteH }}>
                <div role="rowheader" className={`${head} pt-2`}>
                  メモ
                </div>
                {items.map(({ proposal: p }) => (
                  <div key={p.id} role="cell" className="min-w-0 border-l border-line p-1">
                    <textarea
                      value={p.note}
                      onChange={(e) => setProposalNote(p.id, e.target.value)}
                      placeholder="良い点・心配な点など"
                      aria-label={`${proposalLabel(p)}のメモ`}
                      data-testid={`compare-note-${p.no}`}
                      className="thin-scroll block h-full w-full resize-none rounded-md border border-transparent bg-transparent px-2.5 py-0.5 text-[13px] leading-relaxed text-text outline-none placeholder:text-text-3 hover:border-line focus:border-accent"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
          {listed && listChanges ? <ChangeList base={base} target={listed} changes={listChanges} /> : null}
          {presentation ? null : <ViewButtons right={right} bottom={bottom + tableH} onView={(v) => compareView.fit(v)} onFit={() => compareView.fit()} />}
          <CompareBar items={items} cycle={Math.max(0, ...items.map((i) => i.schedule.cycleTime))} />
        </>
      )}
    </main>
  );
}
