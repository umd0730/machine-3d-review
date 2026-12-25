// 部品を追加する一覧。新しい装置と、モデル作成の「部品を追加」で使う。
import { addNode } from '../app/commands';
import { ADD_GROUPS, KIND_INFO, shortLabel } from '../domain/factory';
import { useUi } from '../store/uiStore';
import { KIND_ICON } from './kindIcons';

export function AddPalette() {
  return (
    <div className="thin-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3" data-testid="palette">
      {ADD_GROUPS.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3 className="mb-1.5 mt-3 px-1 text-[12px] font-semibold text-text-3">{g.title}</h3>
          <div className="grid grid-cols-3 gap-1.5">
            {g.kinds.map((k) => (
              <button
                key={k}
                type="button"
                data-testid={`add-${k}`}
                title={`${KIND_INFO[k].label}を追加`}
                onClick={() => {
                  addNode(k);
                  // 最初の1個を置いた後も、続けて追加できるようにする
                  useUi.getState().setModelPanel('add');
                }}
                className="focus-ring tactile flex h-[58px] min-w-0 flex-col items-center justify-center gap-1 rounded-lg border border-line bg-panel-2 text-[12px] text-text-2 hover:border-line-2 hover:bg-panel-3 hover:text-text"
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
