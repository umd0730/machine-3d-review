// 動画マニュアル。実際の画面での操作を見せ、文は操作する場所の横に、再生バーは下に置く。画面は iframe で別に動かし、開いている装置には触れない。
import { Spinner } from '@fluentui/react-components';
import { ArrowCounterclockwise20Filled, ChevronLeft16Regular, Dismiss20Regular, Pause20Filled, Play20Filled } from '@fluentui/react-icons';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { caretOf, fitCaption, staysClear, type Place } from '../manual/captionPlace';
import { MANUAL_GROUPS, manualOf } from '../manual/manuals';
import { ManualPlayer, NO_MARK, type Focus, type Mark, type Point, type PlayerState } from '../manual/player';
import { stageUrl } from '../manual/stageMode';
import { MOVE_MS, sceneAt, timelineOf, type Timeline } from '../manual/timeline';
import { STAGE_H, STAGE_W, type Manual, type StageApi, type StageRect } from '../manual/types';
import { useManual, type ManualTopic } from '../store/manualStore';
import { Btn, IconBtn } from './kit';
import { ManualCard } from './ManualCard';
import { SelectMenu, trapDialogKeys } from './primitives';

const LOAD_TIMEOUT_MS = 30_000;
/** ← → で動かす時間 */
const JUMP_MS = 5000;
const TITLE_H = 28;
/** 文が移る時間。カーソルより先に着いて、押す場所を隠さないようにする */
const CAPTION_MS = 320;
/** 文の場所に何かが出ても、これより早く消えるなら文を動かさない（閉じる途中のメニューなど） */
const PASSING_MS = 200;
const MAX_SCALE = 1.5;
/** 後ろの画面が見えるように残す割合と、再生画面のまわり（見出し・枠・再生バー）の寸法 */
const FILL = { w: 0.88, h: 0.9 };
const AROUND = { w: 24, h: 48 + 24 + TITLE_H + 64 };
const SPEEDS = [0.5, 1, 1.5, 2].map((n) => ({ value: String(n), label: `x${n}` }));

type KeyHandler = (e: KeyboardEvent) => void;

/** 操作する場所の枠と、カーソル。unit は、縮めて見せても同じ大きさに見える 1px。 */
function Overlay({ mark, unit, move }: { mark: Mark; unit: number; move: string }) {
  const { ring, cursor, pressed, instant } = mark;
  const pad = 4 * unit;
  const x = ring ? Math.max(2, ring.x - pad) : 0;
  const y = ring ? Math.max(2, ring.y - pad) : 0;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {ring ? (
        <div
          data-testid="manual-ring"
          data-solid={mark.solid}
          className="absolute border-[#12624b]"
          style={{ left: x, top: y, width: Math.min(STAGE_W - 2, ring.x + ring.w + pad) - x, height: Math.min(STAGE_H - 2, ring.y + ring.h + pad) - y, borderWidth: 2.5 * unit, borderRadius: 9 * unit }}
        />
      ) : null}
      {cursor ? (
        <div className="absolute left-0 top-0 motion-reduce:!transition-none" style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)`, transition: instant ? undefined : `transform ${move}` }}>
          <div className="relative origin-top-left" style={{ transform: `scale(${unit})` }}>
            <svg data-testid="manual-cursor" width="28" height="28" viewBox="0 0 24 24" className="-ml-1 -mt-0.5 block origin-top-left transition-transform duration-150" style={{ transform: pressed ? 'scale(0.8)' : undefined }}>
              <path d="M4 2.2 19.2 13l-6.7 1.1-3.6 5.9z" fill="#fff" stroke="#18181b" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const IDLE: PlayerState = { scene: 0, status: 'preparing', paused: false, finished: false, still: false, mark: NO_MARK };

/** 画面に出ている名前（「」の中）を太くし、どこを押すかを拾い読みできるようにする。数字と単位の間では折り返さない。 */
const emphasized = (text: string) => text.replace(/(\d) (?=mm)/g, '$1\u00a0').split(/(「[^」]*」)/).map((part, i) => (i % 2 ? <strong key={i} className="font-bold text-[#0f5240]">{part}</strong> : part));

/** 操作の説明。操作する場所の近くで、囲み枠・カーソル・画面のボタンや文字に重ならないところに出す。再生画面と同じく、いつも白い紙に濃い文字で見せる。 */
function Caption({ text, gestures, mark, scale, speed }: { text: string; gestures: string[]; mark: Mark; scale: number; speed: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  const now = useRef<(Place & { scale: number; opened: number }) | null>(null);
  /** 今の文の幅。同じ文を出している間は、折り返しの位置が変わらないよう、なるべく同じ幅にする */
  const width = useRef({ text: '', scale: 0, narrow: false });
  /** 今の位置で何かを隠し始めた時刻。隠していなければ 0 */
  const hiding = useRef(0);
  const [, lookAgain] = useState(0);
  const { about, solid, cursor, focus, gesture, instant, ui, parts, path, later, opened } = mark;
  useLayoutEffect(() => {
    const [el, p, tip] = [ref.current, words.current, caret.current];
    if (!el || !p || !tip) return;
    /** 折り返した後の一番長い行に幅を合わせ、右側に空きを残さない */
    const fold = (narrow: boolean) => {
      el.style.maxWidth = `${Math.min(400, STAGE_W * scale * 0.4) * (narrow ? 0.68 : 1)}px`;
      p.style.width = '';
      const lines = document.createRange();
      lines.selectNodeContents(p);
      p.style.width = `${Math.ceil(lines.getBoundingClientRect().width) + 1}px`;
      return { w: el.offsetWidth, h: el.offsetHeight };
    };

    /** 再生画面の座標を、その近づき方で見せたときの位置にする */
    const seen = (f: Focus | null) => (r: StageRect): StageRect => {
      const k = (f?.k ?? 1) * scale;
      const [x, y] = f ? [(STAGE_W / 2) * scale + (r.x - f.x) * k, (STAGE_H / 2) * scale + (r.y - f.y) * k] : [r.x * k, r.y * k];
      return { x, y, w: r.w * k, h: r.h * k };
    };
    const screen = seen(focus);
    const target = about && screen(about);
    // カーソルの絵の大きさは、縮めても変わらず、近づいた分だけ大きくなる
    const pointer = (f: Focus | null) => (p: Point): StageRect => {
      const { x, y } = seen(f)({ ...p, w: 0, h: 0 });
      return { x: x - 6, y: y - 6, w: 36 * (f?.k ?? 1), h: 36 * (f?.k ?? 1) };
    };
    const { current: last } = width;
    const first = last.text === text && last.scale === scale && last.narrow;
    const sizes = [fold(first), fold(!first)];
    const before = opened && now.current?.opened && now.current.scale === scale ? now.current : null;
    // 場面の始めに、途中で出るものもすべて避けた位置に決め、読んでいる間は動かさない
    const held = before?.opened === opened;
    const around = { about: target, solid, cursor: cursor && pointer(focus)(cursor), ui: [...ui, ...path].map(screen), parts: parts.map(screen) };
    const box = { w: STAGE_W * scale, h: STAGE_H * scale };
    const clear = held && staysClear(sizes[0], box, around, before);
    if (clear || !held) hiding.current = 0;
    else hiding.current ||= performance.now();
    const passing = hiding.current > 0 && performance.now() - hiding.current < PASSING_MS;
    const timer = passing ? setTimeout(() => lookAgain((n) => n + 1), PASSING_MS) : undefined;
    const { index, place } = clear || (held && passing) ? { index: 0, place: before } : fitCaption(sizes, box, held ? around : { ...around, ui: [...around.ui, ...later.flatMap((v) => [...v.ui.map(seen(v.focus)), ...v.cursors.map(pointer(v.focus))])], laterParts: later.flatMap((v) => v.solids.map(seen(v.focus))), targets: later.flatMap((v) => v.targets.map(seen(v.focus))) }, before);
    const narrow = index ? !first : first;
    width.current = { text, scale, narrow };
    const card = fold(narrow);
    now.current = { ...place, scale, opened };
    el.style.transform = `translate(${place.x}px, ${place.y}px)`;
    const point = caretOf({ ...place, ...card }, target);
    tip.style.display = point ? '' : 'none';
    if (point) tip.style.transform = `translate(${point.x - 6}px, ${point.y - 6}px) rotate(${point.turn}deg)`;
    return () => clearTimeout(timer);
  });
  return (
    <div
      ref={ref}
      data-testid="manual-caption"
      className="manual-caption pointer-events-none absolute left-0 top-0 w-max rounded-xl bg-white px-5 py-4 text-[#18181b] motion-reduce:!transition-none"
      style={{ transition: instant ? undefined : `transform ${CAPTION_MS / speed}ms cubic-bezier(0.2, 0.8, 0.2, 1)` }}
    >
      <span ref={caret} data-testid="manual-caret" aria-hidden className="absolute left-0 top-0 h-3 w-3 rounded-tl-[3px] border-l border-t border-[#18181b]/20 bg-white" />
      {/* 操作の名前は、場面の途中で出し入れしない。文の位置がずれると、文が変わったように見えるため。2つ以上あるときは、今している方に色を付ける */}
      {gestures.length ? (
        <div data-testid="manual-gestures" className="mb-2 flex flex-wrap gap-1.5">
          {gestures.map((g) => (
            <kbd key={g} data-active={g === gesture} className={`rounded-md border border-b-2 px-2 py-0.5 text-ui-lg font-bold [font-family:inherit] ${gestures.length > 1 && g === gesture ? 'border-[#0f5240] bg-[#12624b] text-white' : 'border-[#18181b]/20 bg-[#f4f4f5]'}`}>
              {g}
            </kbd>
          ))}
        </div>
      ) : null}
      <p ref={words} data-testid="manual-text" aria-live="polite" className="text-read-lg font-medium">
        {emphasized(text)}
      </p>
    </div>
  );
}

/** ウィンドウに合わせた倍率。まわりに後ろの画面が見える大きさにする。 */
const fitScale = () => Math.max(0.2, Math.min(MAX_SCALE, (innerWidth * FILL.w - AROUND.w) / STAGE_W, (innerHeight * FILL.h - AROUND.h) / STAGE_H));
function useScale() {
  const [scale, setScale] = useState(fitScale);
  useEffect(() => {
    const fit = () => setScale(fitScale());
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return scale;
}

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** 再生位置。区切りの位置に印を付ける。動かしている間は位置だけを示し、離したところから見せる。 */
function SeekBar({ timeline, listenRef, onSeek }: { timeline: Timeline; listenRef: RefObject<((ms: number) => void) | null>; onSeek: (ms: number) => void }) {
  const [time, setTime] = useState(0);
  const [held, setHeld] = useState<number | null>(null);
  useEffect(() => {
    listenRef.current = setTime;
    return () => void (listenRef.current = null);
  }, [listenRef]);
  const { total, chapters, scenes } = timeline;
  const now = held ?? time;
  const at = (ms: number) => `calc(7px + (100% - 14px) * ${Math.min(1, ms / total)})`;
  const release = () => {
    if (held === null) return;
    onSeek(held);
    setHeld(null);
  };
  return (
    <>
      <div className="relative flex h-7 min-w-0 flex-1 items-center">
        {chapters.slice(1).map((c) => (
          <span key={c.title} title={c.title} className="pointer-events-none absolute h-3 w-0.5 -translate-x-1/2 rounded bg-text-3" style={{ left: at(c.start) }} />
        ))}
        <input
          type="range"
          data-testid="manual-seek"
          min={0}
          max={total}
          step={100}
          value={now}
          aria-label="マニュアルの再生位置"
          aria-valuetext={`${clock(now)}、${chapters[scenes[sceneAt(timeline, now)].chapter].title}`}
          onChange={(e) => setHeld(Number(e.target.value))}
          onPointerUp={release}
          onKeyUp={release}
          onBlur={release}
          className="scrub-range relative w-full"
          style={{ '--at': at(now) } as CSSProperties}
        />
      </div>
      <span data-testid="manual-time" className="num shrink-0 whitespace-nowrap text-ui text-text-2">
        {clock(now)} / {clock(total)}
      </span>
    </>
  );
}

function Viewer({ manual, topic, keysRef }: { manual: Manual; topic: ManualTopic; keysRef: RefObject<KeyHandler | null> }) {
  const timeline = useMemo(() => timelineOf(manual), [manual]);
  const first = timeline.chapters[topic.chapter ?? 0].start;
  const frame = useRef<HTMLIFrameElement>(null);
  const player = useRef<ManualPlayer | null>(null);
  /** 見せている時刻。読み込みを待つ間に選んだ位置と、読み込み直した後の位置にも使う */
  const time = useRef(first);
  const listenRef = useRef<((ms: number) => void) | null>(null);
  const [state, setState] = useState<PlayerState>({ ...IDLE, scene: sceneAt(timeline, first) });
  /** 一度でも画面を見せたか。それまでは、読み込み中の画面を隠す */
  const [shown, setShown] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const scale = useScale();
  const speed = useManual((s) => s.speed);

  // 説明文の位置は文字の幅から決めるため、使う文字のフォントを先に読み込む
  useEffect(() => void document.fonts.load(`500 16px ${getComputedStyle(document.body).fontFamily}`, timeline.scenes.map((s) => s.text).join('')).catch(() => {}), [timeline]);

  useEffect(() => {
    const until = performance.now() + LOAD_TIMEOUT_MS;
    const onTime = (ms: number) => {
      time.current = ms;
      listenRef.current?.(ms);
    };
    onTime(time.current);
    const start = (stage: StageApi) => {
      const onChange = (s: PlayerState) => {
        setState(s);
        if (s.status === 'ready') setShown(true);
      };
      player.current = new ManualPlayer(stage, manual, onChange, onTime);
      player.current.speed = useManual.getState().speed;
      player.current.seek(time.current);
    };
    const timer = setInterval(() => {
      const stage = frame.current?.contentWindow?.__manualStage;
      if (!stage && performance.now() < until) return;
      clearInterval(timer);
      if (stage) start(stage);
      else setState((s) => ({ ...IDLE, scene: s.scene, status: 'failed' }));
    }, 60);
    return () => {
      clearInterval(timer);
      player.current?.dispose();
      player.current = null;
    };
  }, [manual, attempt]);

  useEffect(() => {
    if (player.current) player.current.speed = speed;
  }, [speed]);

  const seek = (ms: number) => {
    const at = Math.min(Math.max(0, ms), timeline.total);
    time.current = at;
    if (player.current) return player.current.seek(at);
    listenRef.current?.(at);
    setState((s) => ({ ...s, scene: sceneAt(timeline, at) }));
  };
  const toggle = () => player.current?.toggle();
  useEffect(() => {
    keysRef.current = (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return;
      if (e.key === ' ' && (e.target as HTMLElement).tagName !== 'BUTTON') {
        e.preventDefault();
        toggle();
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        seek(time.current + (e.key === 'ArrowLeft' ? -JUMP_MS : JUMP_MS));
      }
    };
    return () => void (keysRef.current = null);
  });

  const { status, paused, finished, still, mark } = state;
  const { chapter, text, gestures } = timeline.scenes[state.scene];
  const move = `${MOVE_MS / speed}ms cubic-bezier(0.4, 0, 0.2, 1)`;
  const failed = status === 'failed';
  const label = finished ? '最初から見る' : paused ? '再生' : '一時停止';
  const { focus } = mark;
  const view = focus ? `translate(${(STAGE_W / 2 - focus.x * focus.k) * scale}px, ${(STAGE_H / 2 - focus.y * focus.k) * scale}px) scale(${focus.k * scale})` : `scale(${scale})`;

  return (
    <div className="flex flex-col" style={{ width: STAGE_W * scale + AROUND.w }}>
      <header className="flex h-12 shrink-0 items-center gap-3 pl-3 pr-14">
        <button type="button" data-testid="manual-list" onClick={() => useManual.getState().show(null)} className="focus-ring inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-ui text-text-2 hover:bg-panel-3 hover:text-text">
          <ChevronLeft16Regular />
          マニュアル一覧
        </button>
        <span aria-hidden className="h-4 w-px bg-line-2" />
        <h2 data-testid="manual-title" className="min-w-0 truncate text-head font-semibold text-text">
          {manual.title}
        </h2>
      </header>

      <div className="border-y border-line-2 bg-panel-3 px-3 py-[11px]">
        <div data-testid="manual-window" className="overflow-hidden rounded-[10px] bg-white shadow-[0_0_0_1px_rgb(24_24_27/0.22),0_6px_18px_rgb(24_24_27/0.18)]" style={{ width: STAGE_W * scale }}>
          <div className="flex items-center gap-2 border-b border-[#18181b]/15 bg-[#fafafa] px-3 text-note text-[#3f3f46]" style={{ height: TITLE_H }}>
            <img src="/appicon.svg" alt="" className="h-4 w-4" />
            Machine Review（動画マニュアル）
          </div>
          <div data-testid="manual-stage" data-status={status} data-finished={finished} data-zoomed={!!focus} data-still={still} className="relative cursor-pointer overflow-hidden bg-[#f4f4f6]" style={{ width: STAGE_W * scale, height: STAGE_H * scale }} onClick={toggle}>
            <div className="absolute left-0 top-0 origin-top-left motion-reduce:!transition-none" style={{ width: STAGE_W, height: STAGE_H, transform: view, transition: mark.instant ? undefined : `transform ${move}` }}>
              <iframe key={attempt} ref={frame} src={stageUrl()} title={`${manual.title}の操作`} inert tabIndex={-1} width={STAGE_W} height={STAGE_H} className="pointer-events-none block border-0" />
              {mark.card ? <ManualCard card={mark.card} /> : null}
              <Overlay mark={mark} unit={1 / scale} move={move} />
            </div>
            {status === 'ready' ? null : (
              <div className={`absolute inset-0 grid place-items-center ${shown && !failed ? 'manual-wait bg-white/70' : 'bg-white'}`} role="status" onClick={(e) => e.stopPropagation()}>
                {failed ? (
                  <div className="flex flex-col items-center gap-3 px-6 text-center text-read text-[#18181b]">
                    この画面を表示できませんでした。説明文だけを表示しています。
                    <Btn
                      testId="manual-retry"
                      onClick={() => {
                        setShown(false);
                        setAttempt((n) => n + 1);
                      }}
                    >
                      もう一度読み込む
                    </Btn>
                  </div>
                ) : (
                  <Spinner size="small" aria-label="画面を準備しています" />
                )}
              </div>
            )}
            <Caption text={text} gestures={gestures} mark={mark} scale={scale} speed={speed} />
          </div>
        </div>
      </div>

      <footer className="px-4 py-3">
        <div data-testid="manual-controls" className="flex items-center gap-3">
          <button type="button" data-testid="manual-toggle" aria-label={label} title={`${label}（Space）`} disabled={failed} onClick={toggle} className="focus-ring tactile grid h-10 w-10 shrink-0 place-items-center rounded-full primary-action-button disabled:opacity-40">
            {finished ? <ArrowCounterclockwise20Filled /> : paused ? <Play20Filled /> : <Pause20Filled />}
          </button>
          <SeekBar timeline={timeline} listenRef={listenRef} onSeek={seek} />
          <div className="w-[270px] shrink-0">
            <SelectMenu
              testId="manual-chapter"
              ariaLabel="見る区切り"
              value={String(chapter)}
              options={timeline.chapters.map((c, i) => ({ value: String(i), label: `${i + 1}. ${c.title}` }))}
              onChange={(v) => seek(timeline.chapters[Number(v)].start)}
            />
          </div>
          <div className="w-[72px] shrink-0">
            <SelectMenu testId="manual-speed" ariaLabel="再生の速さ" value={String(speed)} options={SPEEDS} onChange={(v) => useManual.setState({ speed: Number(v) })} />
          </div>
        </div>
      </footer>
    </div>
  );
}

function ManualList() {
  return (
    <div className="flex min-h-0 flex-1 flex-col pt-4">
      <h2 className="px-6 pb-3 text-head-lg font-semibold text-text">使い方</h2>
      <div className="thin-scroll grid min-h-0 flex-1 grid-cols-4 gap-3 overflow-y-auto px-6 pb-6">
        {MANUAL_GROUPS.map((g, i) => (
          <section key={g.title} aria-labelledby={`manual-group-${i}`} data-testid="manual-group" className="rounded-xl bg-panel-2 px-2 pb-3 pt-2.5" style={{ gridColumn: `span ${g.ids.length}` }}>
            <h3 id={`manual-group-${i}`} className="mb-2 truncate px-0.5 text-head font-semibold text-text">
              {g.title}
            </h3>
            {/* 間隔は、グループの余白（8px×2）と間（12px）の合計。どのグループでも絵が同じ大きさになる */}
            <ul className="grid gap-x-7" style={{ gridTemplateColumns: `repeat(${g.ids.length}, minmax(0, 1fr))` }}>
              {g.ids.map((id) => (
                <li key={id}>
                  <button type="button" data-testid={`manual-item-${id}`} onClick={() => useManual.getState().show({ id })} className="focus-ring group block w-full rounded-lg text-left">
                    <img src={`/manuals/${id}.jpg`} alt="" width={640} height={360} draggable={false} className="aspect-video h-auto w-full rounded-lg border border-line-2 bg-panel-3 object-cover group-hover:border-accent" />
                    <span className="mt-1.5 block px-0.5 text-ui-lg text-text [word-break:auto-phrase]">{manualOf(id).title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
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
  const keysRef = useRef<KeyHandler | null>(null);
  const close = () => useManual.getState().close();

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => before?.focus?.();
  }, []);
  // 一覧と手順を行き来すると、押したボタンが消えてフォーカスを失う
  useEffect(() => ref.current?.focus(), [topic]);

  return (
    <div className="fixed inset-0 z-[110] grid place-items-center" style={{ background: 'rgb(11 11 12 / 0.36)' }} data-manual-ui onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={topic ? manualOf(topic.id).title : '使い方'}
        tabIndex={-1}
        data-testid="manual-dialog"
        onKeyDown={(e) => {
          keysRef.current?.(e);
          trapDialogKeys(e, ref.current, close);
        }}
        className={`animate-modal-in relative flex overflow-hidden rounded-2xl border border-line-2 bg-panel-solid shadow-(--shadow) outline-none ${topic ? '' : 'max-h-[calc(100vh-24px)] w-[min(1160px,calc(100vw-24px))]'}`}
      >
        {topic ? <Viewer key={`${topic.id}:${topic.chapter ?? 0}`} manual={manualOf(topic.id)} topic={topic} keysRef={keysRef} /> : <ManualList />}
        <IconBtn testId="manual-close" label="閉じる" tip="閉じる（Esc）" className="!absolute right-3 top-2" onClick={close}>
          <Dismiss20Regular />
        </IconBtn>
      </div>
    </div>
  );
}
