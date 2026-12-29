// 動作作成の下のパネル：再生と、工程の表（始まり・動き・速度と、時間の帯を1つの表にまとめる）。
import { Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip } from '@fluentui/react-components';
import { Add16Regular, ArrowMove20Regular, Bot20Regular, ChevronUp16Regular, ErrorCircle16Filled, Hourglass20Regular, Warning16Filled } from '@fluentui/react-icons';
import { useMemo, useRef, useState } from 'react';
import { addAction, seek } from '../app/commands';
import { moveActionTo } from '../app/operations';
import { ACTION_TYPE_LABEL } from '../domain/factory';
import { isRobot } from '../domain/linkage';
import { describeStart, type ScheduledAction } from '../domain/schedule';
import type { Action, RobotPoint } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { useDock, useNarrow } from '../viewport/dock';
import { notify } from './feedback';
import { Btn, PanelClose, Tag } from './kit';
import { CycleJudge, PlayButton, PlayOptions, Scrubber, TimeReadout } from './PlayBar';

function useScale(narrow: boolean) {
  const cycle = useDocument((s) => s.schedule.cycleTime);
  const target = useDocument((s) => s.doc.scenario.targetCycleTime);
  return useMemo(() => {
    const span = Math.max(1, Math.max(cycle, target) * 1.07);
    const step = [0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 60].find((s) => span / s <= 8) ?? 60;
    const ticks: number[] = [];
    for (let t = 0; t <= span + 1e-9; t += step) ticks.push(Math.round(t * 1000) / 1000);
    // 目標の目盛りと重なる数字は出さない
    const shown = target > 0 ? ticks.filter((t) => Math.abs(t - target) / span > (narrow ? 0.17 : 0.09)) : ticks;
    return { span, ticks: shown, target, digits: step < 0.2 || step === 0.25 ? 2 : step < 1 ? 1 : 0 };
  }, [cycle, target, narrow]);
}

function barStyle(a: Action, error: boolean): React.CSSProperties {
  if (error) return { background: 'var(--err-soft)', border: '1px dashed var(--err)' };
  if (a.type === 'wait') return { background: 'repeating-linear-gradient(45deg,var(--bar-wait),var(--bar-wait) 4px,transparent 4px,transparent 8px)', border: '1px dashed var(--bar-wait-line)' };
  if (a.type === 'rotary') return { background: 'var(--bar-rot)', border: '1px solid var(--bar-rot-line)' };
  return { background: 'var(--bar-move)', border: '1px solid var(--bar-move-line)' };
}

const num = (v: number) => `${Math.round(v * 10) / 10}`;

/** 動きの量。登録位置へ動かす工程は、行き先の名前を出す。 */
function amountOf(a: Action, points: RobotPoint[]): string {
  if (a.type === 'wait') return `${a.waitTime.toFixed(2)} s`;
  if (a.type === 'point') return `→ ${points.find((p) => p.id === a.pointId)?.name ?? '未選択'}`;
  return `${num(a.distance)} ${a.type === 'rotary' ? '°' : 'mm'}`;
}

export function selectStep(a: Action) {
  const ui = useUi.getState();
  ui.select(a.nodeId ? [a.nodeId] : []);
  ui.selectAction(a.id);
}

function Playhead({ span }: { span: number }) {
  const time = useUi((s) => s.time);
  return <div className="absolute bottom-0 top-0 w-0.5 bg-(--playhead)" style={{ left: `${(time / span) * 100}%` }} />;
}

function Row({ s, no, columns, span, points, actions, drop, onDrag }: { s: ScheduledAction; no: number; columns: string; span: number; points: RobotPoint[]; actions: Action[]; drop: 'before' | 'after' | null; onDrag: { start: () => void; over: (e: React.DragEvent) => void; drop: () => void; end: () => void } }) {
  const a = s.action;
  const on = useUi((u) => u.selectedActionId === a.id);
  const pct = (t: number) => (t / span) * 100;
  const wide = pct(s.duration) > 7;
  return (
    <button
      type="button"
      draggable
      data-testid={`step-${no}`}
      aria-current={on || undefined}
      title={`${a.name}：${s.error ?? `${s.start.toFixed(2)}〜${s.end.toFixed(2)} s（${ACTION_TYPE_LABEL[a.type]}）`}\nドラッグ、または Alt+↑↓ で並べ替え`}
      onClick={() => selectStep(a)}
      onKeyDown={(e) => {
        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        moveActionTo(a.id, no - 1 + (e.key === 'ArrowUp' ? -1 : 1));
      }}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-action-id', a.id);
        onDrag.start();
      }}
      onDragOver={onDrag.over}
      onDrop={(e) => {
        e.preventDefault();
        onDrag.drop();
      }}
      onDragEnd={onDrag.end}
      className={`focus-ring focus-inset relative grid h-8 w-full shrink-0 items-center gap-x-2 border-b border-line text-left text-ui ${on ? 'selected-row' : 'hover:bg-control-hover'}`}
      style={{ gridTemplateColumns: columns }}
    >
      {drop ? <span className={`absolute inset-x-0 z-10 h-0.5 bg-accent ${drop === 'before' ? '-top-px' : '-bottom-px'}`} /> : null}
      <span className="num text-center text-note text-text-3">{no}</span>
      <span className="flex min-w-0 items-center gap-1.5">
        {s.error ? (
          <Tooltip content={s.error} relationship="description">
            <ErrorCircle16Filled className="shrink-0 text-err" aria-label="計算できません" />
          </Tooltip>
        ) : null}
        <span className={`truncate text-text ${on ? 'font-semibold' : ''}`}>{a.name}</span>
      </span>
      <span className="truncate text-text-2">{describeStart(a, actions)}</span>
      <span className={`truncate ${a.type === 'point' ? 'text-text-2' : 'num text-text'}`}>{amountOf(a, points)}</span>
      <span className="num truncate text-text">{a.type === 'wait' ? '—' : num(a.speed)}</span>
      <span className="relative h-full">
        <span
          data-testid={`bar-${a.id}`}
          className={`absolute inset-y-1.5 flex items-center rounded-[5px] px-1.5 ${on ? 'shadow-[0_0_0_1.5px_var(--accent)]' : ''}`}
          style={{ left: `${pct(s.start)}%`, width: `max(${pct(s.duration)}%, 5px)`, ...barStyle(a, !!s.error) }}
        >
          <span className={`num whitespace-nowrap text-note text-text ${wide ? '' : 'absolute left-full ml-1.5'}`}>{s.error ? '' : s.duration.toFixed(2)}</span>
        </span>
      </span>
    </button>
  );
}

function AddStep() {
  const selection = useUi((s) => s.selection);
  const selected = useDocument((s) => (selection.length === 1 ? s.doc.nodes.find((n) => n.id === selection[0]) : undefined));
  const robot = useDocument((s) => s.doc.nodes.some(isRobot));
  return (
    <Menu positioning={{ position: 'above', align: 'end' }}>
      <MenuTrigger disableButtonEnhancement>
        <button type="button" data-testid="add-step" className="focus-ring tactile inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-line-2 bg-panel-2 px-2.5 text-note text-text hover:bg-panel-3">
          <Add16Regular />
          工程を追加
        </button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem
            data-testid="add-step-move"
            icon={<ArrowMove20Regular />}
            secondaryContent={selected?.name}
            onClick={() => (selected ? addAction(selected.id) : notify('info', '動かす部品を選んでください', '3Dで部品をクリックしてから、もう一度「部品を動かす」を選びます。'))}
          >
            部品を動かす
          </MenuItem>
          <MenuItem data-testid="add-step-wait" icon={<Hourglass20Regular />} onClick={() => addAction(null, 'wait')}>
            待つ
          </MenuItem>
          <MenuItem data-testid="add-step-pick" icon={<Bot20Regular />} disabled={!robot} secondaryContent={robot ? undefined : 'ロボットがありません'} onClick={() => useUi.getState().setPickPlaceOpen(true)}>
            ロボットで取って置く
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

export function ActionTable() {
  const { bottom, right } = useDock();
  const open = useUi((s) => s.leftOpen);
  const narrow = useNarrow();
  const schedule = useDocument((s) => s.schedule);
  const actions = useDocument((s) => s.doc.scenario.actions);
  const points = useDocument((s) => s.doc.scenario.points);
  const { span, ticks, target, digits } = useScale(narrow);
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; at: number | null } | null>(null);

  const toPoints = actions.some((a) => a.type === 'point');
  const columns = narrow ? `22px 124px 96px ${toPoints ? 112 : 64}px 48px minmax(0,1fr)` : `24px 150px 120px ${toPoints ? 130 : 76}px 52px minmax(0,1fr)`;
  const pct = (t: number) => `${(t / span) * 100}%`;
  const seekFrom = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    seek(((clientX - r.left) / r.width) * span);
  };
  /** 並べ替え先（挿入する隙間の番号） */
  const place = () => {
    if (!drag || drag.at === null) return setDrag(null);
    const from = actions.findIndex((a) => a.id === drag.id);
    const to = drag.at > from ? drag.at - 1 : drag.at;
    if (from >= 0 && to !== from) moveActionTo(drag.id, to);
    setDrag(null);
  };

  return (
    <section data-testid="timeline" aria-label="工程" className="fixed bottom-0 left-0 z-20 flex flex-col border-t border-line bg-work-surface" style={{ right, height: bottom }}>
      <div className={`flex shrink-0 items-center gap-3 px-4 ${open ? 'pb-1.5 pt-2.5' : 'h-full'}`}>
        <PlayButton />
        <TimeReadout cycle={schedule.cycleTime} />
        <Scrubber cycle={schedule.cycleTime} />
        {schedule.errorCount ? (
          <Tag tone="warn">
            <Warning16Filled />
            <span role="alert">計算できない工程 {schedule.errorCount} 件</span>
          </Tag>
        ) : null}
        <CycleJudge />
        <PlayOptions schedule={schedule} />
        {open ? (
          <>
            <AddStep />
            <PanelClose side="bottom" name="工程表" shortcut="[" onClose={() => useUi.getState().setLeftOpen(false)} />
          </>
        ) : (
          <Btn small testId="open-left-panel" icon={<ChevronUp16Regular />} onClick={() => useUi.getState().setLeftOpen(true)}>
            工程表を出す
          </Btn>
        )}
      </div>
      {open ? (
        <div className="thin-scroll min-h-0 flex-1 overflow-auto px-4" data-testid="step-table" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDrag((d) => d && { ...d, at: null })}>
          <div className="sticky top-0 z-20 grid h-7 items-center gap-x-2 border-b border-line bg-work-surface text-note text-text-3" style={{ gridTemplateColumns: columns }}>
            <span />
            <span>工程</span>
            <span>始まり</span>
            <span>動き</span>
            <span>速度</span>
            <div
              ref={track}
              data-testid="time-track"
              className="relative h-full cursor-col-resize touch-none"
              onPointerDown={(e) => {
                useUi.getState().setPlaying(false);
                e.currentTarget.setPointerCapture(e.pointerId);
                seekFrom(e.clientX);
              }}
              onPointerMove={(e) => e.buttons === 1 && seekFrom(e.clientX)}
            >
              {ticks.map((t) => (
                <span key={t} className={`num pointer-events-none absolute top-1 ${t ? '-translate-x-1/2' : ''}`} style={{ left: pct(t) }}>
                  {t.toFixed(digits)}
                </span>
              ))}
              {target > 0 ? (
                <span className="num pointer-events-none absolute top-1 -translate-x-1/2 whitespace-nowrap text-ok" style={{ left: `min(${pct(target)}, 100% - 34px)` }}>
                  目標 {target.toFixed(2)}
                </span>
              ) : null}
            </div>
          </div>
          <div className="relative">
            {schedule.order.map((s, i) => (
              <Row
                key={s.action.id}
                s={s}
                no={i + 1}
                columns={columns}
                span={span}
                points={points}
                actions={actions}
                drop={drag?.at === i ? 'before' : drag?.at === actions.length && i === actions.length - 1 ? 'after' : null}
                onDrag={{
                  start: () => setDrag({ id: s.action.id, at: null }),
                  over: (e) => {
                    if (!drag) return;
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    const at = e.clientY < r.top + r.height / 2 ? i : i + 1;
                    if (at !== drag.at) setDrag({ ...drag, at });
                  },
                  drop: place,
                  end: () => setDrag(null),
                }}
              />
            ))}
            {actions.length ? (
              <div className="pointer-events-none absolute inset-0 grid gap-x-2" style={{ gridTemplateColumns: columns }}>
                <div className="relative" style={{ gridColumn: '-2 / -1' }}>
                  {target > 0 ? <div className="absolute bottom-0 top-0 border-l-2 border-dashed border-ok" style={{ left: pct(target) }} /> : null}
                  <Playhead span={span} />
                </div>
              </div>
            ) : (
              <p className="py-6 text-center text-read text-text-2">工程はまだありません。3Dで部品を選び、「工程を追加」から動きを作ります。</p>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

