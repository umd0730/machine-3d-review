// 再生の操作。モデル作成・動作作成・レビュー・比較・見せるで、同じ形を使う。
import { Popover, PopoverSurface, PopoverTrigger } from '@fluentui/react-components';
import {
  ArrowRepeatAll20Regular,
  CheckmarkCircle16Filled,
  ErrorCircle16Filled,
  Next20Regular,
  Options20Regular,
  Pause20Filled,
  Play20Filled,
  Previous20Regular,
} from '@fluentui/react-icons';
import { useMemo, useState, type CSSProperties } from 'react';
import { seek, togglePlay } from '../app/commands';
import { setTargetCycleTime } from '../app/operations';
import { useCheckSummary } from '../app/reviewCheck';
import type { Schedule } from '../domain/schedule';
import { isManualStage } from '../manual/stageMode';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { useDock, useNarrow } from '../viewport/dock';
import { NumberField } from './fields';
import { Btn, helpClass, tagClass } from './kit';
import { InkToggle, SlidingTabs } from './primitives';

const SPEEDS = ['0.25', '0.5', '1', '2'] as const;
export const surfaceStyle: CSSProperties = { background: 'var(--panel-solid)', border: '1px solid var(--line-2)', borderRadius: 12, padding: 14, boxShadow: 'var(--glass-shadow)', color: 'var(--text)' };

export function PlayButton() {
  const playing = useUi((s) => s.playing);
  // マニュアルの中では、マニュアル自体の再生ボタンと見分けがつかないため出さない（再生位置・再生のしかたも同じ）
  if (isManualStage) return null;
  return (
    <button
      type="button"
      data-testid="play"
      aria-label={playing ? '一時停止' : '再生'}
      title={`${playing ? '一時停止' : '再生'}（Space）`}
      onClick={togglePlay}
      className="focus-ring tactile grid h-9 w-9 shrink-0 place-items-center rounded-full primary-action-button"
    >
      {playing ? <Pause20Filled /> : <Play20Filled />}
    </button>
  );
}

export function TimeReadout({ cycle }: { cycle: number }) {
  const time = useUi((s) => s.time);
  return (
    <span className="num w-[104px] shrink-0 whitespace-nowrap text-ui text-text-3">
      <b className="font-semibold text-text" data-testid="time-readout">
        {time.toFixed(2)}
      </b>{' '}
      / <span data-testid="cycle-time">{cycle.toFixed(2)} s</span>
    </span>
  );
}

export interface Band {
  key: string;
  from: number;
  to: number;
  label: string;
  strong: boolean;
}

/** 再生位置。干渉している時間帯を帯で重ねる。 */
export function Scrubber({ cycle, bands }: { cycle: number; bands?: Band[] }) {
  const time = useUi((s) => s.time);
  const span = cycle || 1;
  // つまみの中心が動く範囲（左右 7px 内側）に、帯の位置を合わせる
  const at = (t: number) => `calc(7px + (100% - 14px) * ${Math.min(1, t / span)})`;
  if (isManualStage) return <span className="flex-1" />;
  return (
    <div className="relative flex h-7 min-w-[60px] flex-1 items-center">
      {bands?.map((b) => (
        <span
          key={b.key}
          title={`${b.label}（${b.from.toFixed(2)}–${b.to.toFixed(2)} s）`}
          data-testid="hit-band"
          className="absolute top-1.5 bottom-1.5 rounded-[3px] border border-err bg-err-soft"
          style={{ left: at(b.from), width: `max(3px, calc((100% - 14px) * ${Math.max(0, Math.min(span, b.to) - b.from) / span}))`, opacity: b.strong ? 1 : 0.35 }}
        />
      ))}
      <input
        type="range"
        min={0}
        max={span}
        step={0.01}
        value={Math.min(time, span)}
        disabled={cycle <= 0}
        aria-label="再生位置"
        aria-valuetext={`${time.toFixed(2)} 秒`}
        onChange={(e) => {
          useUi.getState().setPlaying(false);
          seek(Number(e.target.value));
        }}
        className="scrub-range relative w-full"
        style={{ '--at': at(time) } as CSSProperties}
      />
    </div>
  );
}

/** サイクルタイムと目標の判定。押すと目標時間を変えられる。 */
export function CycleJudge() {
  const cycle = useDocument((s) => s.schedule.cycleTime);
  const target = useDocument((s) => s.doc.scenario.targetCycleTime);
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const diff = target - cycle;
  const ok = diff >= -1e-9;
  const none = target <= 0 || cycle <= 0;
  const result = `目標 ${target.toFixed(2)} s・${ok ? '余裕' : '超過'} ${Math.abs(diff).toFixed(2)} s`;
  return (
    <Popover open={open} onOpenChange={(_, d) => setOpen(d.open)} positioning={{ position: 'above', align: 'end', offset: 8 }} trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <button type="button" data-testid="cycle-judge" title={`${none ? '' : `${result}。`}クリックで目標時間を変えられます`} className={`focus-ring ${tagClass(none ? 'none' : ok ? 'ok' : 'err')} hover:brightness-110`}>
          {none ? null : ok ? <CheckmarkCircle16Filled /> : <ErrorCircle16Filled />}
          {none ? (
            <span>{target > 0 ? `目標 ${target.toFixed(2)} s` : '目標時間を決める'}</span>
          ) : (
            <span>
              <span className="num">{cycle.toFixed(2)} s</span>
              <span className={narrow ? 'sr-only' : ''}>／{result}</span>
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverSurface aria-label="目標サイクルタイム" style={surfaceStyle}>
        <div className="flex w-56 flex-col gap-2">
          <NumberField label="目標サイクルタイム" unit="s" digits={2} step={0.1} min={0} value={target} ariaLabel="目標サイクルタイム" onCommit={setTargetCycleTime} />
          <p className={helpClass}>0 にすると、目標と比べません。</p>
        </div>
      </PopoverSurface>
    </Popover>
  );
}

/** 前後の区切りへの移動・繰り返し・速度。 */
export function PlayOptions({ schedule }: { schedule: Schedule }) {
  const loop = useUi((s) => s.loop);
  const speed = useUi((s) => s.speed);
  const marks = useMemo(() => [...new Set(schedule.timeline.flatMap((s) => [s.start, s.end]))].sort((a, b) => a - b), [schedule]);
  const jump = (dir: 1 | -1) => {
    const t = useUi.getState().time;
    const next = dir > 0 ? marks.find((m) => m > t + 1e-3) : [...marks].reverse().find((m) => m < t - 1e-3);
    useUi.getState().setPlaying(false);
    seek(next ?? (dir > 0 ? schedule.cycleTime : 0));
  };
  if (isManualStage) return null;
  return (
    <Popover positioning={{ position: 'above', align: 'end', offset: 8 }} trapFocus>
      <PopoverTrigger disableButtonEnhancement>
        <button type="button" data-testid="play-options" aria-label="再生のしかた" title="再生のしかた（速度・繰り返し・工程の区切り）" className="focus-ring tactile relative grid h-8 w-8 shrink-0 place-items-center rounded-lg text-text-2 hover:bg-panel-3 hover:text-text">
          <Options20Regular />
          {speed !== 1 ? <span className="num absolute -top-1 -right-1 rounded bg-panel-3 px-0.5 text-note text-text">×{speed}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverSurface aria-label="再生のしかた" style={surfaceStyle}>
        <div className="flex w-60 flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            <Btn small icon={<Previous20Regular />} aria-label="前の区切りへ" onClick={() => jump(-1)}>
              前の区切り
            </Btn>
            <Btn small icon={<Next20Regular />} aria-label="次の区切りへ" onClick={() => jump(1)}>
              次の区切り
            </Btn>
          </div>
          <div className="flex items-center justify-between text-ui text-text">
            <span className="flex items-center gap-2">
              <ArrowRepeatAll20Regular className="text-text-2" />
              繰り返す
            </span>
            <InkToggle testId="loop" checked={loop} ariaLabel="繰り返し再生" onChange={(v) => useUi.getState().setLoop(v)} />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-note text-text-3">速度</span>
            <SlidingTabs
              appearance="business"
              arrowSelects
              role="radiogroup"
              ariaLabel="再生速度"
              fullWidth
              value={(SPEEDS.find((s) => Number(s) === speed) ?? '') as (typeof SPEEDS)[number]}
              onChange={(v) => useUi.getState().setSpeed(Number(v))}
              items={SPEEDS.map((s) => ({ value: s, label: `×${s}` }))}
            />
          </div>
        </div>
      </PopoverSurface>
    </Popover>
  );
}

/** 干渉している時間帯。最新の確認結果があるときだけ出す。 */
export function useHitBands(): Band[] {
  const { statuses } = useCheckSummary();
  const selected = useUi((s) => s.selectedHit);
  const nodes = useDocument((s) => s.doc.nodes);
  return useMemo(() => {
    const name = (id: string) => nodes.find((n) => n.id === id)?.name ?? '部品';
    return statuses
      .filter((s) => !s.accepted)
      .flatMap(({ hit }) => hit.periods.map((p, i) => ({ key: `${hit.key}:${i}`, from: p.from, to: p.to, label: `${name(hit.a)} と ${name(hit.b)}`, strong: hit.key === selected })))
      .sort((a, b) => Number(a.strong) - Number(b.strong));
  }, [statuses, selected, nodes]);
}

/** 画面の下端の再生バー（モデル作成・レビュー・AI）。 */
export function PlayBar() {
  const schedule = useDocument((s) => s.schedule);
  const reviewing = useUi((s) => s.mode === 'review');
  const bands = useHitBands();
  const { left, right } = useDock();
  if (isManualStage) return null;
  return (
    <section data-testid="playbar" aria-label="再生" className="fixed bottom-0 z-20 flex h-14 items-center gap-3 border-t border-line bg-work-surface px-4" style={{ left, right }}>
      <PlayButton />
      <TimeReadout cycle={schedule.cycleTime} />
      <Scrubber cycle={schedule.cycleTime} bands={reviewing ? bands : undefined} />
      {reviewing ? null : <CycleJudge />}
      <PlayOptions schedule={schedule} />
    </section>
  );
}

/** 「見せる」での再生バー。 */
export function PresentationBar() {
  const schedule = useDocument((s) => s.schedule);
  return (
    <div data-testid="presentation-bar" className="fixed bottom-5 left-1/2 z-30 flex w-[min(760px,calc(100vw-40px))] -translate-x-1/2 items-center gap-3 rounded-xl border border-line-2 bg-panel-solid px-3.5 py-2.5 shadow-(--shadow)">
      <PlayButton />
      <TimeReadout cycle={schedule.cycleTime} />
      <Scrubber cycle={schedule.cycleTime} />
      <CycleJudge />
      <PlayOptions schedule={schedule} />
      <Btn testId="presentation-end" onClick={() => useUi.getState().setPresentation(false)}>
        終わる <span className="num text-note text-text-3">Esc</span>
      </Btn>
    </div>
  );
}

