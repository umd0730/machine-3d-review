// Ctrl+K / ⌘K コマンドパレット：部品検索・部品追加・モード切替・操作の即時実行。
import {
  ArrowImport20Regular,
  ArrowSwap20Regular,
  Comment20Regular,
  Cube20Regular,
  DocumentAdd20Regular,
  Flow20Regular,
  FolderOpen20Regular,
  Keyboard20Regular,
  Play20Regular,
  Save20Regular,
  SquareMultiple20Regular,
  Search20Regular,
  Settings20Regular,
  Shapes20Regular,
  SlidePlay20Regular,
  Sparkle20Regular,
  VideoClip20Regular,
  WeatherMoon20Regular,
  WeatherSunny20Regular,
  ZoomFit20Regular,
} from '@fluentui/react-icons';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { addNode, importModels, newProject, openProject, save, startComment, togglePlay } from '../app/commands';
import { openProposal } from '../app/proposalCommands';
import { cadSources } from '../domain/cadTransfer';
import { ADD_GROUPS, KIND_INFO } from '../domain/factory';
import { proposalLabel } from '../domain/proposals';
import { MANUAL_SCENARIOS } from '../manual/scenarios';
import { compareView } from '../viewport/CompareCanvas';
import { useAi } from '../store/aiStore';
import { useDocument } from '../store/documentStore';
import { useManual } from '../store/manualStore';
import { useUi } from '../store/uiStore';
import { cameraApi } from '../viewport/controllers';
import { KIND_ICON } from './kindIcons';
import { Kbd } from './primitives';

interface CommandEntry {
  id: string;
  group: string;
  label: string;
  hint?: string;
  shortcut?: string;
  icon: ReactNode;
  run: () => void;
}

const ADDABLE = ADD_GROUPS.flatMap((g) => g.kinds);

function CommandPaletteDialog() {
  const doc = useDocument((s) => s.doc);
  const nodes = doc.nodes;
  const proposals = doc.proposals;
  const activeId = doc.activeProposalId;
  const toMove = doc.nodes.some((n) => n.kind === 'importPart') ? cadSources(doc).length : 0;
  const comparing = useUi((s) => s.mode === 'compare');
  const theme = useUi((s) => s.theme);
  const playing = useUi((s) => s.playing);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, []);

  const commands = useMemo<CommandEntry[]>(() => {
    const ui = useUi.getState();
    const view = (name: 'iso' | 'front' | 'top' | 'right') => () => (comparing ? compareView.fit(name) : cameraApi.preset(name));
    return [
      { id: 'mode-model', group: '作業の段', label: 'モデル作成へ', shortcut: 'Ctrl+1', icon: <Shapes20Regular />, run: () => ui.setMode('model') },
      { id: 'mode-motion', group: '作業の段', label: '動作作成へ', shortcut: 'Ctrl+2', icon: <Flow20Regular />, run: () => ui.setMode('motion') },
      { id: 'mode-review', group: '作業の段', label: 'レビューへ', shortcut: 'Ctrl+3', icon: <Comment20Regular />, run: () => ui.setMode('review') },
      { id: 'mode-compare', group: '作業の段', label: '案を比べる', shortcut: 'Ctrl+4', icon: <SquareMultiple20Regular />, run: () => ui.setMode('compare') },
      { id: 'comment', group: '作業の段', label: '指摘を付ける', shortcut: 'C', icon: <Comment20Regular />, run: startComment },
      { id: 'ai-fix', group: 'AI', label: 'AIに今の装置を直してもらう', icon: <Sparkle20Regular />, run: () => useAi.getState().open('fix') },
      { id: 'ai-new', group: 'AI', label: 'AIに新しい装置を作ってもらう', icon: <Sparkle20Regular />, run: () => useAi.getState().open('new') },
      { id: 'play', group: '再生・視点', label: playing ? '再生を止める' : '動作を再生', shortcut: 'Space', icon: <Play20Regular />, run: togglePlay },
      { id: 'fit', group: '再生・視点', label: '全体・選んだ部品を映す', shortcut: 'F', icon: <ZoomFit20Regular />, run: () => (comparing ? compareView.fit() : cameraApi.fit(ui.selection.length ? ui.selection : undefined)) },
      { id: 'view-iso', group: '再生・視点', label: 'ななめから見る', icon: <Cube20Regular />, run: view('iso') },
      { id: 'view-front', group: '再生・視点', label: '正面から見る', icon: <Cube20Regular />, run: view('front') },
      { id: 'view-top', group: '再生・視点', label: '上から見る', icon: <Cube20Regular />, run: view('top') },
      { id: 'view-right', group: '再生・視点', label: '右から見る', icon: <Cube20Regular />, run: view('right') },
      ...proposals
        .filter((p) => p.id !== activeId)
        .map((p) => ({
          id: `proposal-${p.id}`,
          group: '案',
          label: `${proposalLabel(p)}に切替`,
          icon: <SquareMultiple20Regular />,
          run: () => {
            openProposal(p.id);
            if (comparing) ui.setMode('model');
          },
        })),
      ...ADDABLE.map((k) => ({
        id: `add-${k}`,
        group: '部品を追加',
        label: `${KIND_INFO[k].label}を追加`,
        hint: '選んだ部品の上に置く',
        icon: KIND_ICON[k],
        run: () => addNode(k),
      })),
      ...(!comparing && toMove > 0
        ? [
            {
              id: 'cad-replace',
              group: '部品',
              label: '仮部品をCAD部品に差し替える',
              hint: `残り ${toMove}`,
              icon: <ArrowSwap20Regular />,
              run: () => {
                ui.setMode('model');
                ui.setModelPanel('cad');
              },
            },
          ]
        : []),
      // 比較画面では部品を選んでも画面に出ない
      ...(comparing ? [] : nodes).map((n) => ({
        id: `node-${n.id}`,
        group: '部品',
        label: n.name,
        hint: KIND_INFO[n.kind].label,
        icon: KIND_ICON[n.kind],
        run: () => {
          ui.select([n.id]);
          cameraApi.fit([n.id]);
        },
      })),
      { id: 'import', group: 'ファイル・表示', label: 'CADを取り込む（STEP・GLB・STL・OBJ）', shortcut: 'Ctrl+I', icon: <ArrowImport20Regular />, run: () => importModels() },
      { id: 'settings', group: 'ファイル・表示', label: '設定（明るさ・自動保存・自分の名前・外部AIとの接続）', icon: <Settings20Regular />, run: () => ui.setSettingsOpen(true) },
      { id: 'help', group: 'ファイル・表示', label: '操作とショートカット', icon: <Keyboard20Regular />, run: () => ui.setHelpOpen(true) },
      { id: 'manuals', group: 'マニュアル', label: '動画マニュアルを開く', icon: <VideoClip20Regular />, run: () => useManual.getState().playManual('view-3d', { autoSelected: false }) },
      ...MANUAL_SCENARIOS.map((m) => ({
        id: `manual-${m.id}`,
        group: 'マニュアル',
        label: `マニュアル：${m.title}`,
        hint: m.keywords.slice(0, 3).join('・'),
        icon: <VideoClip20Regular />,
        run: () => useManual.getState().playManual(m.id, { autoSelected: false }),
      })),
      { id: 'save', group: 'ファイル・表示', label: '保存', shortcut: 'Ctrl+S', icon: <Save20Regular />, run: () => save(false) },
      { id: 'open', group: 'ファイル・表示', label: 'ファイルを開く…', shortcut: 'Ctrl+O', icon: <FolderOpen20Regular />, run: () => openProject() },
      { id: 'new', group: 'ファイル・表示', label: '新しい装置', shortcut: 'Ctrl+N', icon: <DocumentAdd20Regular />, run: () => newProject(false) },
      {
        id: 'theme',
        group: 'ファイル・表示',
        label: theme === 'dark' ? '明るい表示にする' : '暗い表示にする',
        icon: theme === 'dark' ? <WeatherSunny20Regular /> : <WeatherMoon20Regular />,
        run: () => ui.setTheme(theme === 'dark' ? 'light' : 'dark'),
      },
      { id: 'present', group: 'ファイル・表示', label: '見せる（3Dだけを映す）', shortcut: 'F11', icon: <SlidePlay20Regular />, run: () => ui.setPresentation(true) },
    ];
  }, [nodes, theme, playing, proposals, activeId, comparing, toMove]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands.slice(0, 14);
    // 名前が一致するものほど上に出し、Enter で別の機能を実行してしまわないようにする
    const rank = (c: CommandEntry) => {
      const label = c.label.toLowerCase();
      return label === q ? 0 : label.startsWith(q) ? 1 : label.includes(q) ? 2 : 3;
    };
    return commands
      .filter((c) => `${c.label} ${c.group} ${c.hint ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 16);
  }, [commands, query]);

  const exec = (item?: CommandEntry) => {
    if (!item) return;
    useUi.getState().setCommandOpen(false);
    item.run();
  };

  return (
    <div
      className="fixed inset-0 z-[105] flex items-start justify-center px-4 pt-[12vh]"
      style={{ background: 'var(--scrim)', backdropFilter: 'blur(8px)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) useUi.getState().setCommandOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="機能・部品を探す"
        data-testid="command-palette"
        className="glass-island animate-modal-in flex w-full max-w-[540px] flex-col overflow-hidden rounded-xl"
        style={{ background: 'var(--panel-solid)' }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            useUi.getState().setCommandOpen(false);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setCursor((c) => (filtered.length ? (c + 1) % filtered.length : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setCursor((c) => (filtered.length ? (c - 1 + filtered.length) % filtered.length : 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            exec(filtered[cursor]);
          }
        }}
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search20Regular className="shrink-0 text-text-3" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            placeholder="機能か部品の名前を入力…"
            aria-label="機能・部品の名前"
            data-testid="command-input"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-text placeholder:text-text-3 outline-none"
          />
          <Kbd>Esc</Kbd>
        </div>
        <div className="thin-scroll max-h-[340px] overflow-auto p-1.5" role="listbox" aria-label="候補">
          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-[13px] text-text-3">一致する機能や部品がありません</div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === cursor;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => exec(item)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] transition-colors ${
                    active ? 'bg-accent-soft text-text' : 'text-text-2 hover:bg-panel-2'
                  }`}
                >
                  <span className={`shrink-0 ${active ? 'text-text' : 'text-text-3'}`}>{item.icon}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                  {item.hint ? <span className="shrink-0 text-[12px] text-text-3">{item.hint}</span> : null}
                  <span className="shrink-0 rounded-md bg-panel-2 px-2 py-0.5 text-[12px] text-text-3">{item.group}</span>
                  {item.shortcut ? <Kbd>{item.shortcut}</Kbd> : null}
                </button>
              );
            })
          )}
        </div>
        <div className="flex items-center justify-between border-t border-line px-4 py-2 text-[12px] text-text-3">
          <span>↑↓ で選択・Enter で実行</span>
          <span>機能・部品・案の名前で探せます</span>
        </div>
      </div>
    </div>
  );
}

export function CommandPalette() {
  const open = useUi((s) => s.commandOpen);
  return open ? <CommandPaletteDialog /> : null;
}
