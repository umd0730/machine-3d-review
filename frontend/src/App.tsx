import { FluentProvider } from '@fluentui/react-components';
import { useEffect, useMemo } from 'react';
import {
  deleteSelection,
  duplicateSelection,
  groupSelection,
  importModels,
  installCloseGuard,
  newProject,
  openProject,
  redo,
  repeatLast,
  save,
  seek,
  startComment,
  startup,
  togglePlay,
  undo,
  ungroupSelection,
} from './app/commands';
import { startAutoSave } from './app/autoSave';
import { startRecoveryTimer } from './app/recovery';
import { useAutoCheck } from './app/reviewCheck';
import { checkForUpdate } from './app/updateCheck';
import { backend } from './backend';
import { startMcpHost } from './mcp/host';
import { isManualStage } from './manual/stageMode';
import { useCompare } from './store/compareStore';
import { isDirty, useDocument } from './store/documentStore';
import { useManual } from './store/manualStore';
import { useUi } from './store/uiStore';
import { makeTheme } from './theme/theme';
import { ActionPanel } from './ui/ActionPanel';
import { ActionTable } from './ui/ActionTable';
import { AiDock } from './ui/AiDock';
import { CadPanel } from './ui/CadPanel';
import { CommandPalette } from './ui/CommandPalette';
import { ContextMenu } from './ui/ContextMenu';
import { ConfirmHost, NotifyHost } from './ui/feedback';
import { Header } from './ui/Header';
import { ComparePanel } from './ui/ComparePanel';
import { HelpDialog } from './ui/HelpDialog';
import { LicenseDialog } from './ui/LicenseDialog';
import { LeftPanel } from './ui/LeftPanel';
import { ManualDialog } from './ui/ManualDialog';
import { ManualIntro } from './ui/ManualIntro';
import { PlayBar, PresentationBar } from './ui/PlayBar';
import { PropertiesPanel } from './ui/PropertiesPanel';
import { ReviewPanel } from './ui/ReviewPanel';
import { SettingsDialog } from './ui/SettingsDialog';
import { StartPanel } from './ui/StartPanel';
import { compareView } from './viewport/CompareCanvas';
import { cameraApi } from './viewport/controllers';
import { useDockState } from './viewport/dock';
import { ViewportPanel } from './viewport/ViewportPanel';

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.getAttribute('role') === 'combobox';
}

function useShortcuts() {
  useEffect(() => {
    if (isManualStage) return;
    const onKey = (e: KeyboardEvent) => {
      if (useUi.getState().settingsOpen || useUi.getState().helpOpen || useUi.getState().licenseOpen || useManual.getState().open || useManual.getState().introOpen) return;
      // メニューを閉じる Esc で、ツールや選択まで解除しない
      if (e.target instanceof Element && e.target.closest('[role="menu"]')) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const ui = useUi.getState();
      // 入力中の値を確定させてから実行する
      const commitThen = (fn: () => void) => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        setTimeout(fn, 0);
      };
      if (ctrl) {
        if (k === 'k') {
          e.preventDefault();
          ui.setCommandOpen(!ui.commandOpen);
          return;
        }
        const map: Record<string, () => void> = {
          s: () => commitThen(() => save(e.shiftKey)),
          o: () => commitThen(() => openProject()),
          n: () => commitThen(() => newProject(false)),
          i: () => commitThen(() => importModels()),
          '1': () => ui.setMode('model'),
          '2': () => ui.setMode('motion'),
          '3': () => ui.setMode('review'),
          '4': () => ui.setMode('compare'),
        };
        if (!isTyping(e)) {
          Object.assign(map, {
            z: () => (e.shiftKey ? redo() : undo()),
            y: () => redo(),
          });
        }
        // 部品を変える操作は、部品を選んで確かめられるモデル作成だけで使う
        if (!isTyping(e) && ui.mode === 'model' && !ui.aiOpen) {
          Object.assign(map, {
            d: () => duplicateSelection(),
            g: () => (e.shiftKey ? ungroupSelection() : groupSelection()),
          });
        }
        const fn = map[k];
        if (fn) {
          e.preventDefault();
          fn();
        }
        return;
      }
      if (e.key === 'F11') {
        e.preventDefault();
        ui.setPresentation(!ui.presentation);
        return;
      }
      if (isTyping(e)) return;
      if (ui.mode === 'compare') {
        if (e.key === 'Escape') {
          if (ui.commandOpen) ui.setCommandOpen(false);
          else if (useCompare.getState().listId) useCompare.getState().setList(null);
          else if (ui.presentation) ui.setPresentation(false);
        } else if (e.key === ' ') {
          e.preventDefault();
          togglePlay();
        } else if (e.key === 'Home') seek(0);
        else if (k === 'f') compareView.fit();
        return;
      }
      switch (e.key) {
        case 'Escape':
          if (ui.commandOpen) ui.setCommandOpen(false);
          else if (ui.commentDraft) ui.setCommentDraft(null);
          else if (ui.mateFrom) ui.setMateFrom(null);
          else if (ui.teachPointId) ui.setTeachPoint(null);
          else if (ui.tool === 'comment') ui.setTool('select');
          else if (ui.presentation) ui.setPresentation(false);
          else if (ui.aiOpen) ui.setAiOpen(false);
          else if (ui.pickPlaceOpen) ui.setPickPlaceOpen(false);
          else if (ui.mode === 'model' && ui.modelPanel === 'add') ui.setModelPanel('tree');
          else if (ui.selectedHit) ui.selectHit(null);
          else if (ui.selectedReviewId) ui.selectReview(null);
          else if (ui.selectedActionId) ui.selectAction(null);
          else if (ui.tool !== 'select') ui.setTool('select');
          else ui.select([]);
          return;
        case ' ':
          e.preventDefault();
          togglePlay();
          return;
        case 'Home':
          seek(0);
          return;
      }
      if (ui.presentation && k !== 'f') return;
      // Alt+F4（ウィンドウを閉じる）とは分ける
      if (e.key === 'F4' && !e.altKey && ui.mode === 'model' && !ui.aiOpen) {
        e.preventDefault();
        if (!e.repeat) repeatLast();
        return;
      }
      switch (e.key) {
        case 'Delete':
        case 'Backspace':
          // 動作作成で工程を選んでいるときに、見えていない部品の選択を消さない
          if (ui.mode === 'model' && !ui.aiOpen && ui.selection.length) {
            e.preventDefault();
            deleteSelection();
          }
          return;
        case '[':
          // レビューのパネルは右の1枚だけなので、どちらのキーでも出し入れする
          if (ui.mode === 'review') ui.setRightOpen(!ui.rightOpen);
          else ui.setLeftOpen(!ui.leftOpen);
          return;
        case ']':
          ui.setRightOpen(!ui.rightOpen);
          return;
      }
      const tools: Record<string, () => void> = {
        q: () => ui.setTool('select'),
        ...(ui.mode === 'model' || ui.teachPointId
          ? {
              w: () => ui.setTool('move'),
              e: () => ui.setTool('rotate'),
            }
          : {}),
        ...(ui.mode === 'model'
          ? {
              b: () => ui.setTool('range'),
              r: () => ui.setTool('resize'),
              a: () => ui.setTool(ui.tool === 'mate' ? 'select' : 'mate'),
            }
          : {}),
        c: () => (ui.tool === 'comment' ? ui.setTool('select') : startComment()),
        f: () => cameraApi.fit(ui.selection.length ? ui.selection : undefined),
      };
      tools[k]?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** いまの段のパネル。 */
function Workspace() {
  const { mode, empty, aiOpen, modelPanel } = useDockState();
  const comparing = mode === 'compare';
  return (
    <>
      <Header />
      {comparing ? (
        <ComparePanel />
      ) : aiOpen ? (
        <AiDock />
      ) : empty ? (
        <StartPanel />
      ) : mode === 'model' ? (
        modelPanel === 'cad' ? (
          <CadPanel />
        ) : (
          <>
            <LeftPanel />
            <PropertiesPanel />
          </>
        )
      ) : mode === 'motion' ? (
        <>
          <ActionTable />
          <ActionPanel />
        </>
      ) : (
        <ReviewPanel />
      )}
      {comparing || empty || (mode === 'motion' && !aiOpen) ? null : <PlayBar />}
    </>
  );
}

export default function App() {
  const comparing = useUi((s) => s.mode === 'compare');
  const theme = useUi((s) => s.theme);
  const presentation = useUi((s) => s.presentation);
  const fluentTheme = useMemo(() => makeTheme(theme), [theme]);

  useShortcuts();
  useAutoCheck();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    if (isManualStage) return;
    void startup().then(() => useManual.getState().offerIntro());
    void checkForUpdate();
    const stop = startRecoveryTimer();
    const stopAutoSave = startAutoSave(() => void save(false));
    const uninstallCloseGuard = installCloseGuard();
    const stopMcpHost = startMcpHost();
    const beforeUnload = (e: BeforeUnloadEvent) => {
      // デスクトップ版はネイティブ側の確認（installCloseGuard）を使うため、ブラウザ版のみ
      if (backend.kind === 'browser' && isDirty(useDocument.getState())) e.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      stop();
      stopAutoSave();
      uninstallCloseGuard();
      stopMcpHost();
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);

  return (
    <FluentProvider theme={fluentTheme} style={{ height: '100%', background: 'var(--bg)' }}>
      <div className="relative h-full w-full overflow-hidden bg-bg">
        <ViewportPanel />
        {presentation ? comparing ? <ComparePanel /> : <PresentationBar /> : <Workspace />}
      </div>
      {isManualStage ? null : (
        <>
          <SettingsDialog />
          <HelpDialog />
          <LicenseDialog />
          <CommandPalette />
          <ManualDialog />
          <ContextMenu />
          <ManualIntro />
          <NotifyHost />
          <ConfirmHost />
        </>
      )}
    </FluentProvider>
  );
}
