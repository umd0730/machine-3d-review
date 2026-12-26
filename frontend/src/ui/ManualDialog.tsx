// 動画マニュアル。左に手順の文、右に実際の画面での操作を並べる。画面は iframe で別に動かし、開いている装置には触れない。
import { Spinner } from '@fluentui/react-components';
import { ArrowCounterclockwise20Regular, Checkmark16Regular, ChevronLeft16Regular, ChevronRight16Regular, Dismiss20Regular, Pause20Regular, Play20Regular } from '@fluentui/react-icons';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MANUALS, manualOf } from '../manual/manuals';
import { ManualPlayer, MOVE_MS, type Mark, type PlayerState } from '../manual/player';
import { stageUrl } from '../manual/stageMode';
import { STAGE_H, STAGE_W, type Manual, type StageApi } from '../manual/types';
import { useManual, type ManualTopic } from '../store/manualStore';
import { Btn, IconBtn } from './kit';
import { trapDialogKeys } from './primitives';

const LOAD_TIMEOUT_MS = 30_000;
const PAD = 8;

/** 操作する場所の枠と、カーソル。 */
function Overlay({ mark }: { mark: Mark }) {
  const { ring, cursor, pressed, follow, hint } = mark;
  const x = ring ? Math.max(2, ring.x - PAD / 2) : 0;
  const y = ring ? Math.max(2, ring.y - PAD / 2) : 0;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {ring ? (
        <div
          data-testid="manual-ring"
          className="absolute rounded-[10px] border-[2.5px] border-[#12624b]"
          style={{ left: x, top: y, width: Math.min(STAGE_W - 2, ring.x + ring.w + PAD / 2) - x, height: Math.min(STAGE_H - 2, ring.y + ring.h + PAD / 2) - y }}
        />
      ) : null}
      {cursor ? (
        <div className="absolute left-0 top-0 motion-reduce:!transition-none" style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)`, transition: follow ? undefined : `transform ${MOVE_MS}ms cubic-bezier(0.4, 0, 0.2, 1)` }}>
          <svg width="28" height="28" viewBox="0 0 24 24" className="-ml-1 -mt-0.5 block origin-top-left transition-transform duration-150" style={{ transform: pressed ? 'scale(0.8)' : undefined }}>
            <path d="M4 2.2 19.2 13l-6.7 1.1-3.6 5.9z" fill="#fff" stroke="#18181b" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
          {hint ? <span className={`absolute top-6 whitespace-nowrap rounded-md bg-[#18181b] px-2 py-0.5 text-[13px] font-semibold text-white ${cursor.x > STAGE_W - 180 ? 'right-0' : 'left-5'}`}>{hint}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

const IDLE: PlayerState = { step: 0, status: 'preparing', paused: false, finished: false, mark: { ring: null, cursor: null, pressed: false, follow: false, hint: null } };

/** 空いている幅と高さに収まる倍率。普段と同じ大きさより大きくはしない。 */
function useScale() {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setScale(Math.max(0.2, Math.min(1, el.clientWidth / STAGE_W, el.clientHeight / STAGE_H)));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, scale] as const;
}

function Viewer({ manual, topic }: { manual: Manual; topic: ManualTopic }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const player = useRef<ManualPlayer | null>(null);
  const step = useRef(topic.step ?? 0);
  const [state, setState] = useState<PlayerState>({ ...IDLE, step: topic.step ?? 0 });
  const [attempt, setAttempt] = useState(0);
  const [box, scale] = useScale();
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const until = performance.now() + LOAD_TIMEOUT_MS;
    const start = (stage: StageApi) => {
      player.current = new ManualPlayer(stage, manual, (s) => {
        step.current = s.step;
        setState(s);
      });
      player.current.show(step.current);
    };
    const timer = setInterval(() => {
      const stage = frame.current?.contentWindow?.__manualStage;
      if (!stage && performance.now() < until) return;
      clearInterval(timer);
      if (stage) start(stage);
      else setState({ ...IDLE, step: step.current, status: 'failed' });
    }, 60);
    return () => {
      clearInterval(timer);
      player.current?.dispose();
      player.current = null;
    };
  }, [manual, attempt]);

  useEffect(() => {
    list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [state.step]);

  const { steps } = manual;
  const go = (i: number) => {
    step.current = i;
    if (player.current) player.current.show(i);
    else setState((s) => ({ ...s, step: i }));
  };
  const next = steps[state.step + 1];
  const failed = state.status === 'failed';

  return (
    <>
      <aside className="flex w-[352px] shrink-0 flex-col border-r border-line max-[1500px]:w-[280px]">
        <div className="px-5 pt-4">
          <button type="button" data-testid="manual-list" onClick={() => useManual.getState().show(null)} className="focus-ring -ml-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] text-text-2 hover:bg-panel-3 hover:text-text">
            <ChevronLeft16Regular />
            マニュアル一覧
          </button>
          <h2 data-testid="manual-title" className="mb-3 mt-2 text-[18px] font-semibold leading-snug text-text [text-wrap:balance] [word-break:auto-phrase]">
            {manual.title}
          </h2>
        </div>
        <ol ref={list} className="thin-scroll flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-4">
          {steps.map((s, i) => {
            const on = i === state.step;
            return (
              <li key={s.title} aria-current={on ? 'step' : undefined} className={`rounded-[10px] ${on ? 'bg-accent-soft' : ''}`}>
                <button type="button" data-testid={`manual-step-${i + 1}`} onClick={() => go(i)} className={`focus-ring flex w-full items-start gap-2.5 rounded-[10px] px-2 py-2 text-left ${on ? '' : 'hover:bg-panel-2'}`}>
                  <span className={`num grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[12px] font-bold ${on ? 'border-accent bg-accent text-on-accent' : i < state.step ? 'border-accent-line text-accent-text' : 'border-line-2 text-text-2'}`}>
                    {i < state.step ? <Checkmark16Regular aria-label="見終わった手順" /> : i + 1}
                  </span>
                  <span className={`text-[14px] leading-6 ${on ? 'font-semibold text-text' : 'text-text-2'}`}>{s.title}</span>
                </button>
                {on ? (
                  <p data-testid="manual-text" className="pb-3 pl-[42px] pr-3 text-[14px] leading-[1.8] text-text">
                    {s.text}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col px-7 pb-4 pt-14 max-[1500px]:px-4">
        <div ref={box} className="grid min-h-0 flex-1 place-items-center overflow-hidden">
          <div data-testid="manual-stage" data-status={state.status} data-finished={state.finished} className="relative overflow-hidden rounded-lg bg-[#f4f4f6] outline outline-1 -outline-offset-1 outline-line-2" style={{ width: STAGE_W * scale, height: STAGE_H * scale }}>
            <div className="absolute left-0 top-0 origin-top-left" style={{ width: STAGE_W, height: STAGE_H, transform: scale === 1 ? undefined : `scale(${scale})` }}>
              <iframe key={attempt} ref={frame} src={stageUrl()} title={`${manual.title}の操作`} inert tabIndex={-1} width={STAGE_W} height={STAGE_H} className="pointer-events-none block border-0" />
              <Overlay mark={state.mark} />
            </div>
            {state.status === 'ready' ? null : (
              <div className="absolute inset-0 grid place-items-center bg-panel-solid" role="status">
                {failed ? (
                  <div className="flex flex-col items-center gap-3 px-6 text-center text-[14px] text-text">
                    この手順の画面を表示できませんでした。左の文は、そのまま読めます。
                    <Btn testId="manual-retry" onClick={() => setAttempt((n) => n + 1)}>
                      もう一度読み込む
                    </Btn>
                  </div>
                ) : (
                  <Spinner size="small" label="画面を準備しています" />
                )}
              </div>
            )}
          </div>
        </div>
        <div className="mt-4 flex shrink-0 items-center gap-2">
          <Btn kind="quiet" testId="manual-pause" disabled={state.status !== 'ready'} icon={state.paused ? <Play20Regular /> : <Pause20Regular />} onClick={() => player.current?.setPaused(!state.paused)}>
            {state.paused ? '続ける' : '止める'}
          </Btn>
          <Btn kind="quiet" testId="manual-again" disabled={state.status !== 'ready'} icon={<ArrowCounterclockwise20Regular />} onClick={() => go(state.step)}>
            この手順をもう一度
          </Btn>
          <span className="flex-1" />
          {state.step > 0 ? (
            <Btn testId="manual-prev" onClick={() => go(state.step - 1)}>
              前の手順
            </Btn>
          ) : null}
          {next ? (
            <Btn kind="primary" testId="manual-next" onClick={() => go(state.step + 1)}>
              次へ：{next.title}
            </Btn>
          ) : (
            <Btn kind="primary" testId="manual-finish" onClick={() => useManual.getState().close()}>
              閉じる
            </Btn>
          )}
        </div>
      </section>
    </>
  );
}

function ManualList() {
  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 pb-4 pt-4">
      <h2 className="px-3 pb-2 text-[18px] font-semibold text-text">使い方</h2>
      <ul className="thin-scroll min-h-0 flex-1 overflow-y-auto">
        {MANUALS.map((m) => (
          <li key={m.id}>
            <button type="button" data-testid={`manual-item-${m.id}`} onClick={() => useManual.getState().show({ id: m.id })} className="focus-ring flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[15px] text-text hover:bg-panel-2">
              <span className="min-w-0 flex-1">{m.title}</span>
              <ChevronRight16Regular className="shrink-0 text-text-3" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ManualDialog() {
  const open = useManual((s) => s.open);
  return open ? <DialogBody /> : null;
}

function DialogBody() {
  const topic = useManual((s) => s.topic);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => useManual.getState().close();

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, []);
  // 一覧と手順を行き来すると、押したボタンが消えてフォーカスを失う
  useEffect(() => ref.current?.focus(), [topic]);

  return (
    <div className="fixed inset-0 z-[110] grid place-items-center" style={{ background: 'var(--scrim)' }} data-manual-ui onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={topic ? manualOf(topic.id).title : '使い方'}
        tabIndex={-1}
        data-testid="manual-dialog"
        onKeyDown={(e) => trapDialogKeys(e, ref.current, close)}
        className={`animate-modal-in relative flex overflow-hidden rounded-2xl border border-line-2 bg-panel-solid shadow-(--shadow) outline-none ${topic ? 'h-[min(800px,calc(100vh-24px))] w-[min(1536px,calc(100vw-24px))]' : 'max-h-[calc(100vh-24px)] w-[min(560px,calc(100vw-24px))]'}`}
      >
        {topic ? <Viewer key={`${topic.id}:${topic.step ?? 0}`} manual={manualOf(topic.id)} topic={topic} /> : <ManualList />}
        <IconBtn testId="manual-close" label="閉じる" tip="閉じる（Esc）" className="!absolute right-3 top-3" onClick={close}>
          <Dismiss20Regular />
        </IconBtn>
      </div>
    </div>
  );
}
