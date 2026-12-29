// 上の帯：装置とファイル・案、作業の3段（モデル作成 → 動作作成 → レビュー）、全体に関わる操作。
import { Menu, MenuDivider, MenuGroupHeader, MenuItem, MenuList, MenuPopover, MenuTrigger } from '@fluentui/react-components';
import {
  DocumentArrowUp20Regular,
  ArrowRedo20Regular,
  ArrowUndo20Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  DocumentAdd20Regular,
  DocumentText20Regular,
  ErrorCircle16Filled,
  FolderOpen20Regular,
  History20Regular,
  Keyboard20Regular,
  MoreHorizontal20Regular,
  QuestionCircle20Regular,
  Rename20Regular,
  Save20Regular,
  Search20Regular,
  Settings20Regular,
  SlidePlay20Regular,
  SlideMultiple20Regular,
  Sparkle20Regular,
  SquareMultiple20Regular,
  WeatherMoon20Regular,
  WeatherSunny20Regular,
} from '@fluentui/react-icons';
import { useEffect, useState } from 'react';
import { importModels, newProject, openProject, redo, save, undo } from '../app/commands';
import { setProjectName } from '../app/operations';
import { useCheck, useCheckSummary } from '../app/reviewCheck';
import { backend } from '../backend';
import { useAi } from '../store/aiStore';
import { isDirty, useDocument } from '../store/documentStore';
import { useManual } from '../store/manualStore';
import { useMcp } from '../store/mcpStore';
import { useUi } from '../store/uiStore';
import { useNarrow } from '../viewport/dock';
import { notify } from './feedback';
import { Btn, IconBtn, inputClass, Tag } from './kit';
import { ProposalMenu } from './ProposalMenu';

function useSaveState(): { text: string; tone: string; title: string } {
  const dirty = useDocument(isDirty);
  const state = useDocument((s) => s.save);
  const filePath = useDocument((s) => s.filePath);
  const hold = useDocument((s) => s.holdAutoSave);
  const narrow = useNarrow();
  const title = state.status === 'error' ? state.message : filePath ? `${filePath}${hold ? '（一度保存すると、自動保存を始めます）' : ''}` : '保存先はまだ決まっていません（Ctrl+S で保存）';
  if (state.status === 'saving') return { text: '保存中…', tone: 'text-text-2', title };
  if (state.status === 'error') return { text: '保存失敗', tone: 'text-err', title };
  if (dirty) return { text: '未保存の変更', tone: 'text-warn', title };
  if (!filePath) return { text: narrow ? '未保存' : 'まだ保存していません', tone: 'text-text-3', title };
  const at = state.status === 'saved' ? ` ${new Date(state.at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}` : '';
  return { text: `保存済み${at}`, tone: 'text-ok', title };
}

/** 最近使ったファイル。開く・保存で変わるため、パスが変わるたびに読み直す。 */
export function useRecent(): string[] {
  const filePath = useDocument((s) => s.filePath);
  const savedAt = useDocument((s) => (s.save.status === 'saved' ? s.save.at : 0));
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    backend
      .session()
      .then((s) => live && setRecent(s.recent))
      .catch(() => live && setRecent([]));
    return () => void (live = false);
  }, [filePath, savedAt]);
  return recent;
}
export const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;

function FileMenu({ onRename }: { onRename: () => void }) {
  const name = useDocument((s) => s.doc.meta.name);
  const state = useSaveState();
  const recent = useRecent();
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <button type="button" data-testid="file-menu" title={`${name}（ファイル）`} className="focus-ring tactile flex h-11 min-w-0 items-center gap-2 rounded-lg px-2 text-left hover:bg-panel-3 aria-expanded:bg-panel-3">
          <span className="min-w-0">
            <span data-testid="project-name" className="block max-w-[190px] truncate text-ui leading-stack font-semibold text-text max-[1299px]:max-w-[120px]">
              {name}
            </span>
            <span data-testid="save-status" title={state.title} aria-live="polite" className={`block whitespace-nowrap text-note leading-stack ${state.tone}`}>
              {state.text}
            </span>
          </span>
          <ChevronDown16Regular className="shrink-0 text-text-2" />
        </button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem icon={<DocumentAdd20Regular />} onClick={() => newProject(false)} secondaryContent="Ctrl+N">
            新しい装置
          </MenuItem>
          <MenuItem icon={<FolderOpen20Regular />} onClick={() => openProject()} secondaryContent="Ctrl+O">
            開く…
          </MenuItem>
          <MenuItem icon={<Save20Regular />} onClick={() => save(true)} secondaryContent="Ctrl+Shift+S">
            名前を付けて保存…
          </MenuItem>
          <MenuItem icon={<Rename20Regular />} onClick={onRename}>
            装置の名前を変える
          </MenuItem>
          <MenuDivider />
          <MenuItem data-testid="import" icon={<DocumentArrowUp20Regular />} onClick={() => importModels()} secondaryContent="Ctrl+I">
            CADを取り込む…
          </MenuItem>
          <MenuItem icon={<SlideMultiple20Regular />} onClick={() => newProject(true)}>
            サンプル装置を開く
          </MenuItem>
          {recent.length > 0 ? (
            <>
              <MenuDivider />
              <MenuGroupHeader>最近使ったファイル</MenuGroupHeader>
              {recent.slice(0, 6).map((p) => (
                <MenuItem key={p} title={p} icon={<History20Regular />} onClick={() => openProject(p)}>
                  {fileName(p)}
                </MenuItem>
              ))}
            </>
          ) : null}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

function RenameField({ done }: { done: () => void }) {
  const name = useDocument((s) => s.doc.meta.name);
  const commit = (v: string) => {
    const next = v.trim();
    if (next && next !== name) setProjectName(next);
    done();
  };
  return (
    <input
      autoFocus
      defaultValue={name}
      aria-label="装置の名前"
      className={`${inputClass} w-52 font-semibold`}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') done();
      }}
    />
  );
}

type StepMode = 'model' | 'motion' | 'review';

function Step({ no, mode, label, sub, tone = 'text-text-3', mark }: { no: number; mode: StepMode; label: string; sub: string; tone?: string; mark?: React.ReactNode }) {
  const on = useUi((s) => s.mode === mode);
  const narrow = useNarrow();
  return (
    <button
      type="button"
      data-testid={`mode-${mode}`}
      aria-current={on ? 'step' : undefined}
      title={`${label}（Ctrl+${no}）：${sub}`}
      onClick={() => useUi.getState().setMode(mode)}
      className={`focus-ring tactile control-radius flex h-11 shrink-0 items-center gap-2.5 border whitespace-nowrap max-[1299px]:gap-2 max-[1299px]:px-2 min-[1300px]:pl-3 min-[1300px]:pr-4 ${on ? 'border-accent bg-selection' : 'border-transparent hover:bg-control-hover'}`}
    >
      <span className={`num grid h-6 w-6 shrink-0 place-items-center rounded-full border text-note font-bold ${on ? 'border-accent bg-accent text-on-accent' : 'border-line-2 text-text-2'}`}>{no}</span>
      <span className="text-left">
        <span className="block text-ui-lg leading-stack font-semibold text-text">{label}</span>
        <span data-testid={`step-${mode}-status`} className={`block text-note leading-stack ${tone} ${narrow ? 'sr-only' : ''}`}>
          {sub}
        </span>
      </span>
      {narrow ? mark : null}
    </button>
  );
}

function Steps() {
  const parts = useDocument((s) => s.doc.nodes.length);
  const actions = useDocument((s) => s.doc.scenario.actions.length);
  const cycle = useDocument((s) => s.schedule.cycleTime);
  const errors = useDocument((s) => s.schedule.errorCount);
  const target = useDocument((s) => s.doc.scenario.targetCycleTime);
  const { stale, todo } = useCheckSummary();
  const checking = useCheck((s) => s.progress !== null);
  const failed = useCheck((s) => !!s.error);
  const complete = useCheck((s) => s.complete);
  const over = target > 0 && cycle > target + 1e-9;

  const motion = !actions
    ? { sub: '工程なし' }
    : errors
      ? { sub: `計算できない工程 ${errors}`, tone: 'text-err', mark: <ErrorCircle16Filled className="text-err" /> }
      : over
        ? { sub: `${cycle.toFixed(2)} s・${(cycle - target).toFixed(2)} s 超過`, tone: 'text-err', mark: <ErrorCircle16Filled className="text-err" /> }
        : { sub: `${cycle.toFixed(2)} s${target > 0 ? '・目標内' : ''}`, tone: target > 0 ? 'text-ok' : undefined };
  const review = !parts
    ? { sub: '—' }
    : checking
      ? { sub: '調べています…' }
      : stale || failed || !complete
        ? { sub: '要確認', tone: 'text-warn', mark: <Tag tone="warn">要確認</Tag> }
        : todo
          ? { sub: `要対応 ${todo}`, tone: 'text-err', mark: <Tag tone="err">{todo}</Tag> }
          : { sub: '要対応なし', tone: 'text-ok' };
  const arrow = <ChevronRight16Regular aria-hidden className="shrink-0 text-text-3" />;
  return (
    <nav aria-label="作業の順番" className="flex items-center gap-0.5 justify-self-center">
      <Step no={1} mode="model" label="モデル作成" sub={`部品 ${parts}`} />
      {arrow}
      <Step no={2} mode="motion" label="動作作成" {...motion} />
      {arrow}
      <Step no={3} mode="review" label="レビュー" {...review} />
    </nav>
  );
}

/** 外部 AI の接続を受け付けている間は、設定を閉じていても分かるよう印を付ける。 */
function AiButton() {
  const on = useUi((s) => s.aiOpen);
  const narrow = useNarrow();
  const status = useMcp((s) => s.status);
  const [state, color] = status?.running ? ['（外部AIの接続を受付中）', 'var(--ok)'] : status?.enabled ? ['（外部AIの接続を受付できません）', 'var(--err)'] : ['', null];
  return (
    <Btn
      kind="quiet"
      testId="ai-open"
      on={on}
      aria-label="AI連携"
      aria-pressed={on}
      title={`AI連携：指示を作って渡し、結果を取り込むか、直接操作させます${state}`}
      icon={<Sparkle20Regular />}
      className="relative"
      onClick={() => (on ? useAi.getState().close() : useAi.getState().open())}
    >
      {narrow ? null : 'AI連携'}
      {color ? <span aria-hidden data-testid="mcp-dot" className="absolute right-1 top-1 h-2 w-2 rounded-full" style={{ background: color }} /> : null}
    </Btn>
  );
}

function MoreMenu() {
  const dark = useUi((s) => s.theme === 'dark');
  const ui = useUi.getState();
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <button type="button" data-testid="more-menu" aria-label="検索・設定・ヘルプ" title="検索・設定・ヘルプ" className="focus-ring tactile grid h-8 w-8 shrink-0 place-items-center rounded-lg text-text-2 hover:bg-panel-3 hover:text-text aria-expanded:bg-panel-3">
          <MoreHorizontal20Regular />
        </button>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem data-testid="command-trigger" icon={<Search20Regular />} secondaryContent="Ctrl+K" onClick={() => ui.setCommandOpen(true)}>
            機能・部品を探す
          </MenuItem>
          <MenuDivider />
          <MenuItem data-testid="theme-toggle" icon={dark ? <WeatherSunny20Regular /> : <WeatherMoon20Regular />} onClick={() => ui.setTheme(dark ? 'light' : 'dark')}>
            {dark ? '明るい表示にする' : '暗い表示にする'}
          </MenuItem>
          <MenuItem data-testid="settings" icon={<Settings20Regular />} onClick={() => ui.setSettingsOpen(true)}>
            設定
          </MenuItem>
          <MenuItem data-testid="help" icon={<Keyboard20Regular />} onClick={() => ui.setHelpOpen(true)}>
            操作とショートカット
          </MenuItem>
          <MenuItem data-testid="license" icon={<DocumentText20Regular />} onClick={() => ui.setLicenseOpen(true)}>
            ライセンス
          </MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/** 部品のない装置で、まだ使えないボタンを押したとき。 */
const needParts = (title: string) => notify('info', title, '部品を置くか、CADを取り込むと使えます。');

export function Header() {
  const canUndo = useDocument((s) => s.past.length > 0);
  const canRedo = useDocument((s) => s.future.length > 0);
  const nothing = useDocument((s) => !s.doc.nodes.length && !s.doc.scenario.actions.length);
  const single = useDocument((s) => s.doc.proposals.length < 2);
  const comparing = useUi((s) => s.mode === 'compare');
  const narrow = useNarrow();
  const [renaming, setRenaming] = useState(false);
  // 入力中の値を確定させてから動かす
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  return (
    <header className="fixed inset-x-0 top-0 z-30 grid h-[60px] grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-line bg-work-surface px-3">
      <div className="flex min-w-0 items-center gap-2 max-[1299px]:gap-1">
        <img src="/appicon.svg" alt="" width={24} height={24} className="shrink-0 rounded-md" draggable={false} />
        {renaming ? <RenameField done={() => setRenaming(false)} /> : <FileMenu onRename={() => setTimeout(() => setRenaming(true), 0)} />}
        {/* 上書き保存・元に戻す・やり直しは、Office のクイックアクセスと同じ並びにする */}
        <div className="flex shrink-0 items-center">
          <IconBtn testId="save" label="上書き保存" tip="上書き保存（Ctrl+S）" onClick={() => save(false)}>
            <Save20Regular />
          </IconBtn>
          <IconBtn testId="undo" label="元に戻す" tip="元に戻す（Ctrl+Z）" disabled={!canUndo} onMouseDown={keepFocus} onClick={undo}>
            <ArrowUndo20Regular />
          </IconBtn>
          <IconBtn testId="redo" label="やり直し" tip="やり直し（Ctrl+Y）" disabled={!canRedo} onMouseDown={keepFocus} onClick={redo}>
            <ArrowRedo20Regular />
          </IconBtn>
        </div>
        <ProposalMenu />
      </div>

      <Steps />

      <div className="flex items-center justify-end gap-1">
        <Btn
          kind="quiet"
          testId="mode-compare"
          on={comparing}
          aria-pressed={comparing}
          aria-label="案を比べる"
          aria-disabled={(nothing && single) || undefined}
          title={nothing && single ? '案を比べる：部品を置くと使えます' : single ? '案を比べる（Ctrl+4）：案を2つ以上作ると、並べて比べられます' : '案を比べる（Ctrl+4）'}
          icon={<SquareMultiple20Regular />}
          onClick={() => (nothing && single ? needParts('案を比べられません') : useUi.getState().setMode('compare'))}
        >
          {narrow ? null : '案を比べる'}
        </Btn>
        <AiButton />
        <Btn
          kind="quiet"
          testId="presentation"
          aria-label="見せる"
          aria-disabled={nothing || undefined}
          title={nothing ? '見せる：部品を置くと使えます' : '見せる（F11）：パネルを隠して3Dだけを映します'}
          icon={<SlidePlay20Regular />}
          onClick={(e) => {
            if (nothing) return needParts('見せるものがありません');
            e.currentTarget.blur();
            useUi.getState().setPresentation(true);
          }}
        >
          {narrow ? null : '見せる'}
        </Btn>
        <Btn kind="quiet" testId="open-manuals" aria-label="使い方" title="使い方：操作を動画で見ます" icon={<QuestionCircle20Regular />} onClick={() => useManual.getState().show(null)}>
          {narrow ? null : '使い方'}
        </Btn>
        <MoreMenu />
      </div>
    </header>
  );
}
