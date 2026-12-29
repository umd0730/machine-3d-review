// 全面の 3D ビューと、その上に浮かべるツール・視点ボタン・指摘のピン・登録フォーム。
import { GizmoHelper, GizmoViewport, OrbitControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Menu, MenuDivider, MenuItem, MenuItemCheckbox, MenuList, MenuPopover, MenuTrigger, Spinner, Tooltip } from '@fluentui/react-components';
import { ArrowFitIn20Regular, Cube20Regular, ZoomFit20Regular } from '@fluentui/react-icons';
import { useEffect, useState } from 'react';
import { MOUSE, Object3D, PCFShadowMap } from 'three';
import { addNode, addReview, getAuthor, restoreReview } from '../app/commands';
import { isResizable } from '../domain/resize';
import { isManualStage } from '../manual/stageMode';
import { ManualStageBridge } from '../manual/StageBridge';
import { useAi } from '../store/aiStore';
import { useDocument } from '../store/documentStore';
import { useManual } from '../store/manualStore';
import { rangeSelecting, useUi, type Tool } from '../store/uiStore';
import { areaClass, Btn, Field, IconBtn, inputClass } from '../ui/kit';
import { STATUS } from '../ui/reviewStatus';
import { TOOLS } from '../ui/tools';
import { nodeName } from './assembly';
import { ContactPatches, ContactWatcher, MateMarker } from './AssemblyAids';
import { CaptureBridge, EDITING_AID } from './capture';
import { warnOnContextLost } from './contextLost';
import { CameraBridge, PlaybackDriver, PoseUpdater, SelectionBoxes, cameraApi, MAX_DISTANCE, type ViewName } from './controllers';
import { useDock, useDockState, useNarrow } from './dock';
import { Gizmo, SNAP, gizmoSettings } from './Gizmo';
import { MotionGuide } from './MotionGuide';
import { TeachGuide } from './TeachGuide';
import { DRAFT_FORM, DRAFT_PIN, HIT_RING, PinProjector, pinElements } from './pins';
import { RangePickBridge, RangeSelect } from './rangePick';
import { SceneNodes } from './SceneNodes';
import { SelectedParts } from './SelectedParts';
import { Stage } from './Stage';
import { PART_MIME, PartDropGhost, partDrop, spotText, useDropSpot } from './partDrop';
import { ViewportBoundary } from './ViewportBoundary';
import { visibleOnlyEvents } from './visibility';

// 座標は Z が上。カメラや部品を作る前に決めておく
Object3D.DEFAULT_UP.set(0, 0, 1);

function Scene() {
  const theme = useUi((s) => s.theme);
  const presentation = useUi((s) => s.presentation);
  const showGrid = useUi((s) => s.showFloorGrid);
  const hasParts = useDocument((s) => s.doc.nodes.length > 0);
  const ranging = useUi(rangeSelecting);
  const dock = useDock();
  const dark = theme === 'dark';

  return (
    <>
      <Stage dark={dark} grid={showGrid} />
      <SceneNodes />
      <PlaybackDriver />
      <PoseUpdater />
      <ContactWatcher />
      <group userData={EDITING_AID}>
        {presentation ? null : <SelectionBoxes />}
        <Gizmo />
        <ContactPatches />
        <MateMarker />
        <MotionGuide />
        <TeachGuide />
        <PartDropGhost />
      </group>
      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.12}
        minDistance={50}
        maxDistance={MAX_DISTANCE}
        mouseButtons={{ LEFT: ranging ? undefined : MOUSE.ROTATE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.PAN }}
      />
      <CameraBridge />
      <CaptureBridge />
      <PinProjector />
      <RangePickBridge />
      {isManualStage ? <ManualStageBridge /> : null}
      {hasParts && !presentation && (
        <GizmoHelper alignment="bottom-right" margin={[dock.right + 49, dock.bottom + 104]}>
          <GizmoViewport axisColors={['#f87171', '#34d399', '#60a5fa']} labelColor="#0b0b0c" />
        </GizmoHelper>
      )}
    </>
  );
}

function Pins() {
  const reviews = useDocument((s) => s.doc.reviews);
  const picked = useAi((s) => s.picked);
  const asking = useUi((s) => s.aiOpen);
  const showPins = useUi((s) => s.mode === 'review' || s.tool === 'comment' || s.aiOpen);
  const hit = useUi((s) => (s.mode === 'review' || s.aiOpen ? s.selectedHit : null));
  const selectedId = useUi((s) => s.selectedReviewId);
  const showDone = useUi((s) => s.showDoneReviews);
  const draft = useUi((s) => s.commentDraft);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-label="レビュー指摘">
      {reviews.map((r) => {
        if (!showPins || (asking && !picked.includes(r.id) && r.id !== selectedId)) return null;
        if (r.status === 'done' && !showDone && !asking && r.id !== selectedId) return null;
        const st = STATUS[r.status];
        const sel = r.id === selectedId;
        return (
          <div
            key={r.id}
            ref={(el) => {
              if (el) pinElements.set(r.id, el);
              else pinElements.delete(r.id);
            }}
            className="absolute left-0 top-0"
            style={{ transform: 'translate(-9999px,-9999px)' }}
          >
            <button
              type="button"
              data-testid={`pin-${r.no}`}
              aria-label={`指摘 #${r.no}（${st.label}）：${r.title}`}
              onClick={() => {
                // AI連携では、頼む内容の一覧を開いたまま、その指摘を選ぶ
                if (!asking) useUi.getState().setMode('review');
                restoreReview(r.id);
              }}
              className="group focus-ring pointer-events-auto absolute bottom-0 left-0 flex -translate-x-[13px] items-center gap-1.5"
            >
              <span
                className="grid h-[26px] w-[26px] rotate-[-45deg] place-items-center rounded-[50%_50%_50%_5px] text-note font-bold text-on-status shadow-[0_2px_8px_rgba(0,0,0,0.45)] transition-transform group-hover:scale-110"
                style={{ background: st.color, outline: sel ? '2px solid var(--text)' : undefined, outlineOffset: 2 }}
              >
                <span className="num rotate-45">{r.no}</span>
              </span>
              <span
                className={`glass-pill items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-note text-text transition-opacity ${
                  sel ? 'flex max-w-[240px] opacity-100' : 'hidden max-w-[220px] group-hover:flex'
                }`}
              >
                <span style={{ color: st.color }} className="flex items-center gap-1 font-semibold">
                  {st.icon}
                  {st.label}
                </span>
                <span className="truncate">{r.title}</span>
              </span>
            </button>
          </div>
        );
      })}
      {hit ? (
        <div
          ref={(el) => {
            if (el) pinElements.set(HIT_RING, el);
            else pinElements.delete(HIT_RING);
          }}
          className="absolute left-0 top-0"
          style={{ transform: 'translate(-9999px,-9999px)' }}
        >
          <span data-testid="hit-ring" role="img" aria-label="干渉している位置" className="absolute -left-10 -top-10 h-20 w-20 rounded-full border-[3px] border-err bg-err-soft" />
        </div>
      ) : null}
      {draft ? (
        <div
          ref={(el) => {
            if (el) pinElements.set(DRAFT_PIN, el);
            else pinElements.delete(DRAFT_PIN);
          }}
          className="absolute left-0 top-0"
        >
          <span className="absolute -left-2 -top-2 h-4 w-4 animate-pulse rounded-full border-2 border-white bg-accent shadow-[0_0_0_4px_var(--accent-soft)]" />
        </div>
      ) : null}
      {draft ? (
        <div
          ref={(el) => {
            if (el) pinElements.set(DRAFT_FORM, el);
            else pinElements.delete(DRAFT_FORM);
          }}
          className="absolute left-0 top-0"
          style={{ visibility: 'hidden' }}
        >
          <CommentDraftForm />
        </div>
      ) : null}
    </div>
  );
}

function CommentDraftForm() {
  const draft = useUi((s) => s.commentDraft);
  const [title, setTitle] = useState(draft?.title ?? '');
  const [body, setBody] = useState('');
  const [author, setAuthorName] = useState(getAuthor());
  const [naming, setNaming] = useState(!author);
  const target = useDocument((s) => (draft?.nodeId ? s.doc.nodes.find((n) => n.id === draft.nodeId)?.name : undefined));
  const time = useUi((s) => s.time);
  const submit = () => addReview(title, body, author);
  const cancel = () => useUi.getState().setCommentDraft(null);
  const isEnter = (e: React.KeyboardEvent) => e.key === 'Enter' && !e.nativeEvent.isComposing;
  return (
    <div
      className="pointer-events-auto flex max-h-[inherit] w-80 flex-col gap-2.5 overflow-y-auto rounded-xl border border-line-2 bg-panel-solid p-3.5 shadow-(--shadow)"
      role="dialog"
      aria-label="指摘を付ける"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) cancel();
      }}
    >
      <div className="flex items-center justify-between">
        <span className="text-head font-semibold text-text">指摘を付ける</span>
        <span className="num rounded-md bg-panel-3 px-2 py-0.5 text-note text-text-2">{time.toFixed(2)} s</span>
      </div>
      <div className="text-note text-text-3">対象：{target ? `${target}（動きに付いていきます）` : '空間上の位置'}</div>
      <Field label="要約">
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} aria-label="要約" data-testid="draft-title" onKeyDown={(e) => isEnter(e) && title.trim() && submit()} className={inputClass} />
      </Field>
      <Field label="詳しい内容（空欄可）">
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} aria-label="詳しい内容" data-testid="draft-body" className={areaClass} />
      </Field>
      {naming ? (
        <Field label="自分の名前（指摘と返信に付きます）">
          <input value={author} onChange={(e) => setAuthorName(e.target.value)} placeholder="例：生産技術 山田" aria-label="自分の名前" data-testid="draft-author" className={inputClass} />
        </Field>
      ) : null}
      <div className="flex items-center gap-2">
        {naming ? (
          <span className="flex-1" />
        ) : (
          <button type="button" title="名前を変える" onClick={() => setNaming(true)} className="focus-ring min-w-0 flex-1 truncate rounded text-left text-note text-text-3 hover:text-text">
            {author} として登録
          </button>
        )}
        <Btn small onClick={cancel}>
          やめる
        </Btn>
        <Btn small kind="primary" testId="draft-submit" disabled={!title.trim()} onClick={submit}>
          付ける
        </Btn>
      </div>
    </div>
  );
}

function Toolbar() {
  const tool = useUi((s) => s.tool);
  const narrow = useNarrow();
  const { left, right } = useDock();
  const [snap, setSnap] = useState(gizmoSettings.snap);
  const button = (on: boolean) => `focus-ring tactile flex h-7 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-note [&>svg]:h-4 [&>svg]:w-4 ${on ? 'border-accent-line bg-accent-soft text-accent-text' : 'border-transparent text-text-2 hover:bg-panel-3 hover:text-text'}`;

  return (
    <div
      role="toolbar"
      aria-label="3D ツール"
      className="fixed top-[72px] z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-line-2 bg-panel-solid p-1 shadow-(--shadow)"
      style={{ left: `calc(${left}px + (100vw - ${left + right}px) / 2)` }}
    >
      {TOOLS.map((t) => (
        <Tooltip key={t.tool} content={t.tip ?? `${t.label}（${t.key}）`} relationship="description" hideDelay={0}>
          <button
            type="button"
            data-testid={`tool-${t.tool}`}
            aria-pressed={tool === t.tool}
            aria-label={t.label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              if (e.detail > 0) e.currentTarget.blur();
              useUi.getState().setTool(t.tool);
            }}
            className={button(tool === t.tool)}
          >
            {t.icon}
            {narrow ? null : t.label}
          </button>
        </Tooltip>
      ))}
      <span className="mx-1 h-5 w-px bg-line-2" />
      <Tooltip content={`${snap ? '入' : '切'}：移動 ${SNAP.move} mm・回転 ${SNAP.rotateDeg}°・寸法 ${SNAP.size} mm の刻みと、近くの面への吸い付き`} relationship="description" hideDelay={0}>
        <button
          type="button"
          data-testid="snap-toggle"
          aria-pressed={snap}
          aria-label="吸着"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            gizmoSettings.snap = gizmoSettings.magnet = !snap;
            setSnap(!snap);
          }}
          className={button(narrow && snap)}
        >
          <ArrowFitIn20Regular />
          {narrow ? null : `吸着：${snap ? '入' : '切'}`}
        </button>
      </Tooltip>
    </div>
  );
}

const VIEWS: [ViewName, string][] = [
  ['iso', 'ななめ'],
  ['front', '正面'],
  ['top', '上'],
  ['right', '右'],
];

/** 3Dの右下の、向きを変える・全体を映す。 */
export function ViewButtons({ right, bottom, onView, onFit }: { right: number; bottom: number; onView: (v: ViewName) => void; onFit: () => void }) {
  const grid = useUi((s) => s.showFloorGrid);
  return (
    <div role="group" aria-label="視点" className="fixed z-10 flex rounded-xl border border-line-2 bg-panel-solid p-1 shadow-(--shadow)" style={{ right: right + 12, bottom: bottom + 12 }}>
      <Menu positioning={{ position: 'above', align: 'end', offset: 8 }} checkedValues={{ grid: grid ? ['on'] : [] }} onCheckedValueChange={(_, d) => useUi.getState().setShowFloorGrid(d.checkedItems.includes('on'))}>
        <MenuTrigger disableButtonEnhancement>
          <button type="button" data-testid="view-menu" aria-label="向きを変える" title="向きを変える" className="focus-ring tactile grid h-8 w-8 place-items-center rounded-lg text-text-2 hover:bg-panel-3 hover:text-text">
            <Cube20Regular />
          </button>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {VIEWS.map(([v, l]) => (
              <MenuItem key={v} data-testid={`view-${v}`} onClick={() => onView(v)}>
                {l}
              </MenuItem>
            ))}
            <MenuDivider />
            <MenuItemCheckbox data-testid="floor-grid" name="grid" value="on">
              床の目盛りを表示
            </MenuItemCheckbox>
          </MenuList>
        </MenuPopover>
      </Menu>
      <IconBtn testId="fit-all" label="全体を映す" tip="全体を映す（F：選んだ部品に合わせる）" onClick={onFit}>
        <ZoomFit20Regular />
      </IconBtn>
    </div>
  );
}

/** 操作中の値と、使っているツールの次の操作。 */
function Hint() {
  const selection = useUi((s) => s.selection);
  const tool = useUi((s) => s.tool);
  const mode = useUi((s) => s.mode);
  const liveEdit = useUi((s) => s.liveEdit);
  const mateFrom = useUi((s) => s.mateFrom);
  const draft = useUi((s) => !!s.commentDraft);
  const teaching = useUi((s) => !!s.teachPointId);
  const dragging = useUi((s) => !!s.draggingKind);
  const spot = useDropSpot((s) => s.spot);
  const node = useDocument((s) => (selection.length === 1 ? s.doc.nodes.find((n) => n.id === selection[0]) : undefined));
  const lockedCount = useDocument((s) => s.doc.nodes.filter((n) => n.locked && selection.includes(n.id)).length);
  const { left, bottom } = useDock();

  const toolName: Partial<Record<Tool, string>> = { move: '移動', rotate: '回転', resize: 'サイズ' };
  let hint: string | null = null;
  if (dragging) hint = spotText(spot);
  else if (tool === 'comment') hint = draft ? null : '指摘したい部品の位置をクリックしてください（Esc で中止）';
  else if (teaching) hint = 'ハンドルをドラッグして手先を動かします（W 位置・E 向き・Esc で終了）';
  else if (mode !== 'model') hint = null;
  else if (tool === 'mate') hint = mateFrom ? `「${nodeName(mateFrom.moveId)}」を付ける相手の面をクリックしてください（Esc で選び直し）` : '動かす部品の、密着させたい面をクリックしてください（Esc で中止）';
  else if (tool === 'range') hint = '左から右へ囲むと全体が入った部品、右から左なら一部でも入った部品を選びます（Esc で終了）';
  else if (toolName[tool] && (!selection.length || (tool === 'resize' && selection.length > 1))) hint = `${toolName[tool]}：部品を1つ選ぶとハンドルが出ます`;
  else if (toolName[tool] && selection.length > 1 && lockedCount) hint = lockedCount === selection.length ? 'ロック中の部品は動かせません（右のパネルで解除できます）' : `ロック中の部品 ${lockedCount} 個は動きません`;
  else if (toolName[tool] && node?.locked) hint = 'ロック中の部品は動かせません（右のパネルで解除できます）';
  else if (tool === 'resize' && node && !isResizable(node)) hint = '取り込んだCADとグループは、寸法を変えられません';
  if (!liveEdit && !hint) return null;
  return (
    <div className="pointer-events-none fixed z-10 max-w-[min(560px,calc(100vw-120px))]" style={{ left: left + 12, bottom: bottom + 12 }}>
      {liveEdit ? (
        <span className="num inline-block rounded-lg border border-accent-line bg-panel-solid px-3 py-1.5 text-ui font-medium text-text shadow-(--shadow)" data-testid="live-edit">
          {liveEdit}
        </span>
      ) : (
        <span role="status" className="inline-block rounded-lg border border-line-2 bg-panel-solid px-3 py-1.5 text-ui text-text shadow-(--shadow)">
          {hint}
        </span>
      )}
    </div>
  );
}

export function ViewportPanel() {
  const busy = useUi((s) => s.busy);
  const stopBusy = useUi((s) => s.stopBusy);
  const presentation = useUi((s) => s.presentation);
  const { empty, mode, aiOpen } = useDockState();
  const { right, bottom } = useDock();
  const comparing = useUi((s) => s.mode === 'compare');
  const manualOpen = useManual((s) => s.open);
  const tool = useUi((s) => s.tool);
  const ranging = useUi(rangeSelecting);
  const dragging = useUi((s) => !!s.draggingKind);

  useEffect(() => {
    const t = setTimeout(() => cameraApi.preset('iso'), 80);
    return () => clearTimeout(t);
  }, []);

  return (
    <main
      className="@container fixed inset-0 overflow-hidden"
      style={{ cursor: tool === 'comment' || tool === 'mate' || ranging ? 'crosshair' : undefined }}
      aria-label="3D ビュー"
      data-testid="viewport"
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onDragOver={(e) => {
        if (!dragging || !e.dataTransfer.types.includes(PART_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = partDrop.at(e.clientX, e.clientY) ? 'copy' : 'none';
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) useDropSpot.setState({ spot: null });
      }}
      onDrop={(e) => {
        const kind = useUi.getState().draggingKind;
        if (!kind || !e.dataTransfer.types.includes(PART_MIME)) return;
        e.preventDefault();
        const spot = partDrop.at(e.clientX, e.clientY);
        useUi.getState().setDraggingKind(null);
        if (!spot) return;
        addNode(kind, spot);
        // 続けて置けるよう、部品の一覧は開いたままにする
        useUi.getState().setModelPanel('add');
      }}
    >
      <ViewportBoundary>
        <Canvas
          onCreated={({ gl }) => warnOnContextLost(gl)}
          // 比較画面や動画マニュアル表示中で隠れている間は描画を止める。撮影は毎フレームの描画に頼らない
          frameloop={comparing || manualOpen ? 'never' : 'always'}
          shadows={isManualStage ? false : { type: PCFShadowMap }}
          dpr={isManualStage ? 1 : [1, 2]}
          gl={{ antialias: true, preserveDrawingBuffer: true }}
          camera={{ position: [2150, -2350, 1950], fov: 35, near: 5, far: 200000 }}
          events={visibleOnlyEvents}
          onPointerMissed={(e) => {
            if (e.button !== 0) return;
            const ui = useUi.getState();
            if (ui.tool === 'comment' || ui.tool === 'mate') return;
            ui.select([]);
          }}
        >
          <Scene />
        </Canvas>
      </ViewportBoundary>
      {comparing ? null : <Pins />}
      {comparing || presentation || empty ? null : (
        <>
          {mode === 'model' && !aiOpen ? <Toolbar /> : null}
          <ViewButtons right={right} bottom={bottom} onView={(v) => cameraApi.preset(v)} onFit={() => cameraApi.fit()} />
          <SelectedParts />
          <RangeSelect />
          <Hint />
        </>
      )}
      {empty && dragging ? <Hint /> : null}
      {busy ? (
        <div className="fixed inset-0 z-[95] grid place-items-center" style={{ background: 'var(--scrim)', backdropFilter: 'blur(6px)' }} role="alert" aria-busy>
          <div className="glass-island flex items-center gap-3 rounded-xl px-5 py-4">
            <Spinner size="small" />
            <span className="text-ui font-medium text-text">{busy}</span>
            {stopBusy ? (
              <Btn testId="busy-stop" onClick={stopBusy}>
                中止
              </Btn>
            ) : null}
          </div>
        </div>
      ) : null}
    </main>
  );
}
