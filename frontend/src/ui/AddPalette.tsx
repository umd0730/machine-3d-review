// 部品を追加する一覧。新しい装置と、モデル作成の「部品を追加」で使う。
import { addNode } from '../app/commands';
import { ADD_GROUPS, KIND_INFO, shortLabel } from '../domain/factory';
import { useUi } from '../store/uiStore';
import { PART_MIME } from '../viewport/partDrop';
import { KIND_ICON } from './kindIcons';
import { helpClass } from './kit';

export function AddPalette() {
  return (
    <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3" data-testid="palette">
      <p className={`px-1 ${helpClass}`}>3Dへドラッグすると、好きな場所に置けます。クリックすると、選んだ部品の上（選んでいなければ中央）に置きます。</p>
      {ADD_GROUPS.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3 className="mb-1.5 mt-3 px-1 text-note font-semibold text-text-3">{g.title}</h3>
          <div className="grid grid-cols-3 gap-1.5">
            {g.kinds.map((k) => (
              <button
                key={k}
                type="button"
                data-testid={`add-${k}`}
                title={`${KIND_INFO[k].label}（ドラッグ：好きな場所に置く／クリック：追加）`}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(PART_MIME, k);
                  e.dataTransfer.effectAllowed = 'copy';
                  // 置いたときの見た目を3Dに出すため、手元には小さな記号だけを出す
                  const icon = e.currentTarget.querySelector('svg');
                  if (icon) e.dataTransfer.setDragImage(icon, 0, 0);
                  const ui = useUi.getState();
                  ui.setPlaying(false);
                  ui.setDraggingKind(k);
                }}
                onDragEnd={() => useUi.getState().setDraggingKind(null)}
                onClick={() => {
                  addNode(k);
                  // 最初の1個を置いた後も、続けて追加できるようにする
                  useUi.getState().setModelPanel('add');
                }}
                className="focus-ring tactile flex h-[58px] cursor-grab active:cursor-grabbing min-w-0 flex-col items-center justify-center gap-1 rounded-lg border border-line bg-panel-2 text-note text-text-2 hover:border-line-2 hover:bg-panel-3 hover:text-text"
              >
                {KIND_ICON[k]}
                <span className="max-w-full truncate px-0.5">{shortLabel(k)}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
