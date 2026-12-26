// 案A：シアター・スポットライト型の動画マニュアルプレーヤー。
// 隔離 iframe（?manualStage=1）で実アプリを別インスタンス起動し、決定的なタイムラインで再生・シークする。
import { Spinner } from '@fluentui/react-components';
import {
  ArrowRepeatAll20Regular,
  Dismiss20Regular,
  Next20Filled,
  Pause20Filled,
  Play20Filled,
  Previous20Filled,
  Search16Regular,
} from '@fluentui/react-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  activeCueAt,
  activeStepIndex,
  computeCameraZoom,
  computeCursorState,
  formatTimeSec,
  IDENTITY_ZOOM,
  resolveTargetRect,
  toOverlayRect,
} from '../manual/choreography';
import { MANUAL_BY_ID, MANUAL_GROUPS, MANUAL_SCENARIOS } from '../manual/scenarios';
import { buildStageUrl } from '../manual/stageMode';
import { STAGE_H, STAGE_W, type ManualId, type ManualScenario, type ManualStageApi, type StageRect, type TargetSpec } from '../manual/types';
import { useManual, type ManualSpeed } from '../store/manualStore';
import { useUi } from '../store/uiStore';
import { IconBtn, inputClass } from './kit';
import { ManualOverlay, type OverlayFrame } from './ManualOverlay';
import { trapDialogKeys } from './primitives';

const SPEEDS: readonly ManualSpeed[] = [0.5, 1, 1.5];
const COMMIT_INTERVAL_MS = 40;

const EMPTY_FRAME: OverlayFrame = {
  zoom: IDENTITY_ZOOM,
  stepIdx: 0,
  step: undefined,
  cue: null,
  hi: null,
  callout: null,
  arrowFrom: null,
  arrowTo: null,
  trailFrom: null,
  trailTo: null,
  cursor: null,
};

function targetCacheKey(spec: TargetSpec): string {
  if (spec.kind === 'selector') return `s:${spec.selector}:${spec.text ?? ''}:${spec.pad ?? 0}`;
  if (spec.kind === 'part') return `p:${spec.nodeId}:${spec.local?.join(',') ?? ''}:${spec.radius ?? ''}`;
  return `pt:${spec.x}:${spec.y}:${spec.w ?? 0}:${spec.h ?? 0}`;
}

function buildOverlayFrame(
  scenario: ManualScenario,
  t: number,
  stage: ManualStageApi,
  reducedMotion: boolean,
  lastRects: Map<string, StageRect>,
): OverlayFrame {
  const cache = new Map<string, StageRect | null>();
  const resolveCached = (spec: TargetSpec): StageRect | null => {
    const key = targetCacheKey(spec);
    if (cache.has(key)) return cache.get(key)!;
    const val = resolveTargetRect(spec, stage);
    if (val) {
      lastRects.set(key, val);
      cache.set(key, val);
      return val;
    }
    // 遷移直後の一時的なアンマウントで座標が消えてズームが跳ねるのを防ぐ
    const fallback = lastRects.get(key) ?? null;
    cache.set(key, fallback);
    return fallback;
  };
  const zoom = computeCameraZoom(t, scenario.cues, resolveCached, reducedMotion);
  const stepIdx = activeStepIndex(scenario.steps, t);
  const step = scenario.steps[stepIdx];
  const cue = activeCueAt(scenario.cues, t);
  const ov = (spec: TargetSpec | undefined) => {
    if (!spec) return null;
    const r = resolveCached(spec);
    return r ? toOverlayRect(r, zoom) : null;
  };
  return {
    zoom,
    stepIdx,
    step,
    cue,
    hi: ov(cue?.highlight),
    callout: ov(cue?.callout?.target),
    arrowFrom: ov(cue?.arrow?.from),
    arrowTo: ov(cue?.arrow?.to),
    trailFrom: ov(cue?.dragTrail?.from),
    trailTo: ov(cue?.dragTrail?.to),
    cursor: computeCursorState(t, scenario.cues, resolveCached, zoom),
  };
}

function applyScenarioAt(
  stage: ManualStageApi,
  scenarioId: keyof typeof MANUAL_BY_ID,
  t: number,
  prevApplied: number | null,
) {
  const sc = MANUAL_BY_ID[scenarioId];
  if (prevApplied === null || t < prevApplied - 1e-4) {
    stage.flush(() => sc.setup(stage));
    for (const ev of sc.events) {
      if (ev.at <= t + 1e-4) stage.flush(() => ev.run(stage));
    }
  } else {
    for (const ev of sc.events) {
      if (ev.at > prevApplied + 1e-4 && ev.at <= t + 1e-4) stage.flush(() => ev.run(stage));
    }
  }
  sc.onFrame?.(stage, t);
}

function ManualDialogInner() {
  const manualId = useManual((s) => s.manualId);
  const autoSelected = useManual((s) => s.autoSelected);
  const playing = useManual((s) => s.playing);
  const time = useManual((s) => s.time);
  const speed = useManual((s) => s.speed);
  const loop = useManual((s) => s.loop);
  const theme = useUi((s) => s.theme);

  const scenario = MANUAL_BY_ID[manualId];
  const dialogRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const stageBoxRef = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState('');
  const [stageReady, setStageReady] = useState(false);
  const [stageError, setStageError] = useState<string | null>(null);
  const [stageSize, setStageSize] = useState({ w: 836, h: 470 });
  const [frame, setFrame] = useState<OverlayFrame>(EMPTY_FRAME);
  const [stageUrl, setStageUrl] = useState(() => buildStageUrl(useUi.getState().theme));
  const [retryKey, setRetryKey] = useState(0);

  const lastAppliedRef = useRef<{ id: string; t: number } | null>(null);
  const lastRectsRef = useRef<Map<string, StageRect>>(new Map());
  const playTimeRef = useRef(0);
  const lastCommitRef = useRef(0);
  const seekRafRef = useRef(0);
  const frameRef = useRef(0);
  const lastNowRef = useRef(0);

  const getStage = useCallback((): ManualStageApi | null => {
    try {
      const api = iframeRef.current?.contentWindow?.__manualStage;
      return api?.ready ? api : null;
    } catch {
      return null;
    }
  }, []);

  // ステージ適用・座標解決・React コミットを一元化（再生中は ~25fps に間引き、シーク等は即時反映）
  const syncStage = useCallback(
    (nextTime: number, nextManualId: ManualId, forceCommit: boolean) => {
      playTimeRef.current = nextTime;
      const stage = getStage();
      if (!stage) {
        if (forceCommit) useManual.getState().setTime(nextTime);
        return;
      }
      const prev = lastAppliedRef.current;
      const prevT = prev && prev.id === nextManualId ? prev.t : null;
      if (prevT === null || nextTime < prevT - 1e-4) {
        lastRectsRef.current.clear();
      }
      applyScenarioAt(stage, nextManualId, nextTime, prevT);
      lastAppliedRef.current = { id: nextManualId, t: nextTime };

      const now = performance.now();
      if (!forceCommit && now - lastCommitRef.current < COMMIT_INTERVAL_MS) return;
      lastCommitRef.current = now;
      const sc = MANUAL_BY_ID[nextManualId];
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      setFrame(buildOverlayFrame(sc, nextTime, stage, reduced, lastRectsRef.current));
      useManual.getState().setTime(nextTime);

      if (forceCommit) {
        cancelAnimationFrame(seekRafRef.current);
        const refresh = () => {
          const s = getStage();
          if (!s) return;
          const st = useManual.getState();
          if (st.manualId !== nextManualId) return;
          const red = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
          setFrame(buildOverlayFrame(MANUAL_BY_ID[nextManualId], playTimeRef.current, s, red, lastRectsRef.current));
        };
        // 1フレーム目で DOM 更新、2フレーム目で iframe 内 R3F（PinProjector）の投影完了後を拾う
        seekRafRef.current = requestAnimationFrame(() => {
          refresh();
          seekRafRef.current = requestAnimationFrame(refresh);
        });
      }
    },
    [getStage],
  );

  useEffect(() => () => cancelAnimationFrame(seekRafRef.current), []);

  // フォーカス管理と閉じた後の復帰
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => prev?.focus?.();
  }, []);

  // 利用領域から最大の 16:9 寸法を算出（モーダル出現アニメの scale(0.97) の影響を受けない clientWidth/clientHeight を使用）
  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const cw = el.clientWidth;
      const ch = el.clientHeight;
      if (cw <= 0 || ch <= 0) return;
      const wByH = (ch * 16) / 9;
      const w = Math.max(160, Math.floor(Math.min(cw, wByH)));
      const h = Math.floor((w * 9) / 16);
      setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 隔離 iframe 内の __manualStage 起動待ち（タイムアウトで復旧ボタンを表示）
  useEffect(() => {
    lastAppliedRef.current = null;
    lastCommitRef.current = 0;
    playTimeRef.current = useManual.getState().time;
    const started = performance.now();
    const id = window.setInterval(() => {
      let api: ManualStageApi | undefined;
      try {
        api = iframeRef.current?.contentWindow?.__manualStage;
      } catch {
        setStageError('再生画面の初期化に失敗しました。');
        window.clearInterval(id);
        return;
      }
      if (api?.ready) {
        api.setTheme(useUi.getState().theme);
        const st = useManual.getState();
        syncStage(st.time, st.manualId, true);
        setStageReady(true);
        window.clearInterval(id);
      } else if (performance.now() - started > 15_000) {
        setStageError('再生画面の準備に時間がかかっています。再読み込みをお試しください。');
        window.clearInterval(id);
      }
    }, 80);
    return () => window.clearInterval(id);
  }, [stageUrl, syncStage]);

  // 外部からの manualId 変更を即時反映
  useEffect(() => {
    if (!stageReady) return;
    return useManual.subscribe((st) => {
      if (lastAppliedRef.current?.id !== st.manualId) {
        syncStage(st.time, st.manualId, true);
      }
    });
  }, [stageReady, syncStage]);

  // テーマ変更をステージ側にも同期
  useEffect(() => {
    if (!stageReady) return;
    iframeRef.current?.contentWindow?.__manualStage?.setTheme(theme);
  }, [theme, stageReady]);

  // rAF 再生ループ
  useEffect(() => {
    if (!stageReady || !playing) return;
    lastNowRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.5, Math.max(0, (now - lastNowRef.current) / 1000));
      lastNowRef.current = now;
      const st = useManual.getState();
      if (!st.playing) return;
      const sc = MANUAL_BY_ID[st.manualId];
      let next = playTimeRef.current + dt * st.speed;
      let stopped = false;
      if (next >= sc.duration) {
        if (st.loop) next = next % sc.duration;
        else {
          next = sc.duration;
          stopped = true;
        }
      }
      if (stopped) {
        st.setPlaying(false);
        syncStage(next, st.manualId, true);
        return;
      }
      syncStage(next, st.manualId, false);
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameRef.current);
  }, [stageReady, playing, manualId, syncStage]);

  const handleSeek = (nextTime: number) => {
    syncStage(nextTime, useManual.getState().manualId, true);
  };

  const handleSelectManual = (id: ManualId) => {
    useManual.getState().selectManual(id);
    syncStage(0, id, true);
  };

  const jumpToStep = (delta: number) => {
    const idx = activeStepIndex(scenario.steps, playTimeRef.current);
    const nextIdx = Math.max(0, Math.min(scenario.steps.length - 1, idx + delta));
    handleSeek(scenario.steps[nextIdx].at);
  };

  const togglePlay = () => {
    const st = useManual.getState();
    if (!st.playing && playTimeRef.current >= scenario.duration - 0.05) {
      syncStage(0, st.manualId, true);
    }
    st.setPlaying(!st.playing);
  };

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MANUAL_GROUPS.map((group) => ({
      group,
      items: MANUAL_SCENARIOS.filter(
        (m) => m.group === group && (!q || `${m.title} ${m.group} ${m.keywords.join(' ')}`.toLowerCase().includes(q)),
      ),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  const curStep = activeStepIndex(scenario.steps, time);
  const scale = stageSize.w / STAGE_W;

  const onScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
    handleSeek(frac * scenario.duration);
  };

  return (
    <div
      className="fixed inset-0 z-[110] grid place-items-center p-4"
      style={{ background: 'var(--scrim)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) useManual.getState().closeManual();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="動画マニュアル"
        tabIndex={-1}
        data-testid="manual-dialog"
        className="animate-modal-in flex h-[min(680px,calc(100vh-24px))] w-[min(1120px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-line-2 bg-panel-solid shadow-(--shadow) outline-none"
        onKeyDown={(e) => {
          trapDialogKeys(e, dialogRef.current, () => useManual.getState().closeManual());
          if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
          if (e.key === ' ') {
            e.preventDefault();
            togglePlay();
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            jumpToStep(-1);
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            jumpToStep(1);
          }
        }}
      >
        {/* 左サイドバー：トピック一覧 */}
        <aside className="flex w-[236px] shrink-0 flex-col border-r border-line bg-panel-2 px-2.5 py-4 max-[1100px]:w-[200px] max-[820px]:w-[172px]">
          <div className="mb-2.5 flex items-center justify-between px-2.5">
            <span className="text-[14px] font-bold text-text">動画マニュアル</span>
            <span className="num text-[12px] text-text-3">{MANUAL_SCENARIOS.length}本</span>
          </div>
          <div className="relative mx-1 mb-2">
            <Search16Regular className="pointer-events-none absolute left-2.5 top-[9px] text-text-3" />
            <input
              type="search"
              data-testid="manual-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape' && query) {
                  e.preventDefault();
                  setQuery('');
                }
              }}
              placeholder="マニュアルを探す"
              aria-label="マニュアルを探す"
              className={`${inputClass} w-full pl-8 !text-[12px]`}
            />
          </div>
          <nav aria-label="マニュアル一覧" className="thin-scroll min-h-0 flex-1 overflow-y-auto px-0.5">
            {filteredGroups.length === 0 ? (
              <p className="px-2.5 py-6 text-center text-[12px] text-text-3">一致する項目がありません</p>
            ) : (
              filteredGroups.map(({ group, items }) => (
                <div key={group} className="mt-3 first:mt-1">
                  <div className="px-2.5 pb-1 text-[12px] font-semibold tracking-wide text-text-3">{group}</div>
                  {items.map((item) => {
                    const active = item.id === manualId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`manual-item-${item.id}`}
                        aria-current={active ? 'true' : undefined}
                        onClick={() => handleSelectManual(item.id)}
                        className={`focus-ring tactile flex min-h-8 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] ${
                          active
                            ? 'bg-accent-soft font-semibold text-text shadow-[inset_2px_0_0_var(--accent)]'
                            : 'text-text-2 hover:bg-panel-3 hover:text-text'
                        }`}
                      >
                        <Play20Filled className={`h-3 w-3 shrink-0 ${active ? 'text-accent' : 'text-text-3'}`} />
                        <span className="min-w-0 flex-1 truncate">{item.title}</span>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </nav>
          {autoSelected ? (
            <div className="mx-1 mt-2 rounded-[9px] border border-accent-line bg-accent-soft px-2.5 py-2 text-[12px] leading-snug text-accent-text">
              右クリックから自動選択中
            </div>
          ) : null}
        </aside>

        {/* 右シアター */}
        <section className="flex min-w-0 flex-1 flex-col px-5 pb-3.5 pt-3.5 max-[1260px]:px-3.5">
          <header className="mb-3 flex shrink-0 items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5">
                <h2 data-testid="manual-title" className="truncate text-[18px] font-bold text-text">
                  {scenario.title}
                </h2>
                {autoSelected ? (
                  <span
                    data-testid="manual-auto-badge"
                    className="shrink-0 rounded-md border border-accent-line bg-accent-soft px-2 py-0.5 text-[12px] font-semibold text-accent-text"
                  >
                    自動選択
                  </span>
                ) : null}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {scenario.steps.map((st, idx) => {
                  const isActive = idx === curStep;
                  const isDone = idx < curStep;
                  return (
                    <div key={st.chip} className="flex items-center gap-1.5">
                      {idx > 0 ? <span className="text-[12px] text-text-3">→</span> : null}
                      <button
                        type="button"
                        data-testid={`manual-step-chip-${idx}`}
                        aria-current={isActive ? 'step' : undefined}
                        onClick={() => handleSeek(st.at)}
                        className={`focus-ring tactile inline-flex h-7 items-center gap-1 rounded-full border px-3 text-[12px] font-semibold whitespace-nowrap ${
                          isActive
                            ? 'border-accent bg-accent text-on-accent'
                            : isDone
                              ? 'border-ok/40 bg-ok-soft text-text'
                              : 'border-line bg-panel-2 text-text-3 hover:text-text'
                        }`}
                      >
                        {st.chip}
                        {isDone ? ' ✓' : ''}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
            <IconBtn testId="manual-close" label="閉じる" tip="閉じる（Esc）" onClick={() => useManual.getState().closeManual()}>
              <Dismiss20Regular />
            </IconBtn>
          </header>

          {/* 16:9 ライブ再生ステージ */}
          <div ref={stageBoxRef} className="grid min-h-0 flex-1 place-items-center">
            <div
              data-testid="manual-stage"
              data-stage-ready={stageReady ? 'true' : 'false'}
              className="relative shrink-0 overflow-hidden rounded-[10px] border border-line-2 bg-[#090a0d]"
              style={{ width: stageSize.w, height: stageSize.h }}
            >
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: STAGE_W,
                  height: STAGE_H,
                  transformOrigin: '0 0',
                  transform: `scale(${scale})`,
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    transformOrigin: '0 0',
                    transform:
                      frame.zoom.z > 1.001 || frame.zoom.tx !== 0 || frame.zoom.ty !== 0
                        ? `translate(${frame.zoom.tx}px, ${frame.zoom.ty}px) scale(${frame.zoom.z})`
                        : undefined,
                  }}
                >
                  <iframe
                    key={retryKey}
                    ref={iframeRef}
                    src={stageUrl}
                    title="動画マニュアル再生ステージ"
                    data-testid="manual-stage-iframe"
                    width={STAGE_W}
                    height={STAGE_H}
                    style={{
                      width: STAGE_W,
                      height: STAGE_H,
                      border: 0,
                      display: 'block',
                      pointerEvents: 'none',
                    }}
                  />
                </div>
                {stageReady ? <ManualOverlay frame={frame} theme={theme} /> : null}
              </div>
              {!stageReady ? (
                <div className="absolute inset-0 grid place-items-center bg-panel-solid/95 px-6 text-center" role="status">
                  {stageError ? (
                    <div className="flex flex-col items-center gap-3">
                      <p className="text-[13px] text-err">{stageError}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setStageReady(false);
                          setStageError(null);
                          setFrame(EMPTY_FRAME);
                          setStageUrl(buildStageUrl(useUi.getState().theme));
                          setRetryKey((k) => k + 1);
                        }}
                        className="focus-ring tactile rounded-lg border border-accent bg-accent px-4 py-1.5 text-[13px] font-semibold text-on-accent"
                      >
                        再読み込み
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 text-[13px] text-text-2">
                      <Spinner size="small" />
                      <span>再生画面を準備しています…</span>
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </div>

          {/* 再生コントロールバー */}
          <footer className="mt-3 flex shrink-0 items-center gap-2.5 rounded-xl border border-line bg-panel-2 px-3.5 py-2">
            <button
              type="button"
              data-testid="manual-play"
              aria-label={playing ? '一時停止' : '再生'}
              title={`${playing ? '一時停止' : '再生'}（Space）`}
              onClick={togglePlay}
              className="focus-ring tactile grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-accent text-on-accent hover:opacity-90"
            >
              {playing ? <Pause20Filled /> : <Play20Filled />}
            </button>
            <IconBtn small testId="manual-prev-step" label="前のステップ" tip="前のステップ（←）" onClick={() => jumpToStep(-1)}>
              <Previous20Filled />
            </IconBtn>
            <IconBtn small testId="manual-next-step" label="次のステップ" tip="次のステップ（→）" onClick={() => jumpToStep(1)}>
              <Next20Filled />
            </IconBtn>

            {/* チャプター分割プログレスバー */}
            <div
              role="slider"
              tabIndex={0}
              aria-label="再生位置"
              aria-valuemin={0}
              aria-valuemax={scenario.duration}
              aria-valuenow={Math.round(time * 10) / 10}
              data-testid="manual-scrubber"
              onClick={onScrub}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  handleSeek(Math.max(0, playTimeRef.current - 1));
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  handleSeek(Math.min(scenario.duration, playTimeRef.current + 1));
                }
              }}
              className="focus-ring relative flex h-6 min-w-[80px] flex-1 cursor-pointer items-center gap-1 rounded"
            >
              {scenario.steps.map((st, idx) => {
                const start = st.at;
                const end = idx < scenario.steps.length - 1 ? scenario.steps[idx + 1].at : scenario.duration;
                const segLen = Math.max(0.1, end - start);
                const pct = Math.min(1, Math.max(0, (time - start) / segLen));
                const showThumb = time >= start && (idx === scenario.steps.length - 1 || time < end);
                return (
                  <div key={st.chip} className="relative h-1.5 rounded-full bg-line-2" style={{ flex: segLen }}>
                    <div className="h-full rounded-full bg-accent" style={{ width: `${pct * 100}%` }} />
                    {showThumb ? (
                      <span
                        className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-accent bg-text shadow-[0_2px_6px_rgba(0,0,0,0.45)]"
                        style={{ left: `${pct * 100}%` }}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            <span className="num shrink-0 whitespace-nowrap text-[12.5px] text-text-3" data-testid="manual-time">
              <b className="font-semibold text-text">{formatTimeSec(time)}</b> / {formatTimeSec(scenario.duration)}
            </span>

            <button
              type="button"
              data-testid="manual-speed"
              aria-label="再生速度"
              title="再生速度を切り替え"
              onClick={() => {
                const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
                useManual.getState().setSpeed(next);
              }}
              className="num focus-ring tactile h-7 shrink-0 rounded-lg border border-line-2 bg-panel-solid px-2.5 text-[12px] font-semibold text-text hover:bg-panel-3"
            >
              {speed}x
            </button>

            <button
              type="button"
              data-testid="manual-loop"
              aria-pressed={loop}
              onClick={() => useManual.getState().setLoop(!loop)}
              className={`focus-ring tactile inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[12px] font-semibold whitespace-nowrap ${
                loop ? 'border-accent-line bg-accent-soft text-accent-text' : 'border-line-2 bg-panel-solid text-text-2 hover:bg-panel-3'
              }`}
            >
              <ArrowRepeatAll20Regular className="h-3.5 w-3.5" />
              くり返し
            </button>
          </footer>

          <div className="mt-2 flex shrink-0 items-center justify-between gap-2 text-[12px] text-text-3">
            <span className="truncate">※ 実アプリの隔離画面で再生中（編集中の装置・Undo履歴には影響しません）</span>
            <span className="flex shrink-0 gap-3 max-[1260px]:hidden">
              <span>Space 再生／止める</span>
              <span>← → ステップ</span>
              <span>Esc 閉じる</span>
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}

export function ManualDialog() {
  const open = useManual((s) => s.open);
  return open ? <ManualDialogInner /> : null;
}
