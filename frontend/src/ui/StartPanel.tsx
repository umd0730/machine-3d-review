// 部品のない新しい装置の画面：部品を置く・CADを取り込む・AIに作らせる・サンプルやファイルを開く。
import { DocumentArrowUp20Regular, ChevronRight16Regular, FolderOpen20Regular, History20Regular, PanelLeftExpand20Regular, PlugConnected20Regular, QuestionCircle20Regular, SlideMultiple20Regular, Sparkle20Regular } from '@fluentui/react-icons';
import type { ReactNode } from 'react';
import { importModels, newProject, openProject } from '../app/commands';
import { manualOf } from '../manual/manuals';
import { useAi, type AiMethod } from '../store/aiStore';
import { useManual } from '../store/manualStore';
import { useUi } from '../store/uiStore';
import { useDock } from '../viewport/dock';
import { AddPalette } from './AddPalette';
import { fileName, useRecent } from './Header';
import { Btn, Dock, PanelClose, PanelHead } from './kit';

function Way({ icon, title, note, testId, onClick }: { icon: ReactNode; title: string; note: string; testId: string; onClick: () => void }) {
  return (
    <button type="button" data-testid={testId} onClick={onClick} className="focus-ring tactile flex w-full items-center gap-3 rounded-[10px] border border-line-2 bg-panel-2 px-3.5 py-3 text-left text-text hover:bg-panel-3">
      <span className="shrink-0 text-text-2">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-ui-lg font-semibold">{title}</span>
        <span className="block text-note text-text-3">{note}</span>
      </span>
      <ChevronRight16Regular className="shrink-0 text-text-3" />
    </button>
  );
}

/** 選んだ受け取り方のまま、作りたい装置の入力へ進む。 */
const startWithAi = (method: AiMethod) => {
  const ai = useAi.getState();
  ai.setMethod(method);
  ai.open();
};

export function StartPanel() {
  const { left } = useDock();
  const recent = useRecent();
  const open = useUi((s) => s.leftOpen);
  const dragging = useUi((s) => !!s.draggingKind);
  return (
    <>
      {open ? (
        <Dock side="left" width={left} label="部品を追加" testId="left-panel">
          <PanelHead title="部品を置いて始める">
            <PanelClose side="left" name="部品の追加" shortcut="[" onClose={() => useUi.getState().setLeftOpen(false)} />
          </PanelHead>
          <AddPalette />
        </Dock>
      ) : (
        <Btn testId="open-left-panel" icon={<PanelLeftExpand20Regular />} title="部品の追加を出す（[）" className="fixed left-3 top-[72px] z-20 shadow-(--shadow)" onClick={() => useUi.getState().setLeftOpen(true)}>
          部品を置く
        </Btn>
      )}
      <section
        aria-label="ほかの始め方"
        data-testid="start-ways"
        // 部品をドラッグしている間は、3Dの置く場所を隠さない
        className={`thin-scroll fixed z-20 flex max-h-[calc(100vh-84px)] w-[min(440px,calc(100vw-288px))] -translate-1/2 flex-col gap-2.5 overflow-y-auto rounded-xl border border-line-2 bg-panel-solid p-5 shadow-(--shadow) transition-opacity ${dragging ? 'pointer-events-none opacity-0' : ''}`}
        style={{ left: `calc(${left}px + (100vw - ${left}px) / 2)`, top: 'calc(60px + (100vh - 60px) / 2)' }}
      >
        <h2 className="text-head font-semibold text-text">ほかの始め方</h2>
        <Way testId="empty-import" icon={<DocumentArrowUp20Regular />} title="CADを取り込む" note="STEP・GLB・STL・OBJ" onClick={() => importModels()} />
        <Way testId="empty-ai-new" icon={<Sparkle20Regular />} title="AIの回答から作る" note="Copilotなど向け。返ってきた回答を取り込みます" onClick={() => startWithAi('paste')} />
        <Way testId="empty-ai-mcp" icon={<PlugConnected20Regular />} title="AIに直接作らせる（MCP）" note="Claude Code・Codexなど向け。AIがこの画面に作ります" onClick={() => startWithAi('mcp')} />
        <Way testId="empty-sample" icon={<SlideMultiple20Regular />} title="サンプル装置を開く" note="押出し搬送ユニット。操作を試せます" onClick={() => newProject(true)} />
        <Way testId="empty-manual" icon={<QuestionCircle20Regular />} title="基本マニュアルを見る" note={manualOf('basics').title} onClick={() => useManual.getState().show({ id: 'basics' })} />
        <div className="mt-1.5 flex items-center">
          <h3 className="flex-1 text-ui font-semibold text-text">最近使ったファイル</h3>
          <Btn small icon={<FolderOpen20Regular />} onClick={() => openProject()}>
            開く…
          </Btn>
        </div>
        {recent.length ? (
          <div className="flex flex-col">
            {recent.slice(0, 4).map((p) => (
              <button key={p} type="button" title={p} onClick={() => openProject(p)} className="focus-ring tactile flex h-9 items-center gap-2.5 rounded-lg px-2 text-left text-ui text-text hover:bg-panel-3">
                <History20Regular className="shrink-0 text-text-3" />
                <span className="truncate">{fileName(p)}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-ui text-text-3">まだありません。</p>
        )}
      </section>
    </>
  );
}
