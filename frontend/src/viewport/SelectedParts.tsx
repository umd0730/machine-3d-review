// レビューとAI連携で、選んでいる部品の名前を3Dの右上に出す。
import { Clipboard20Regular } from '@fluentui/react-icons';
import { copySelectedIds } from '../app/commands';
import { useSelectedNodes } from '../store/selection';
import { useUi } from '../store/uiStore';
import { KIND_ICON } from '../ui/kindIcons';
import { IconBtn } from '../ui/kit';
import { useDock, useDockState } from './dock';

export function SelectedParts() {
  const { mode, aiOpen, rightOpen } = useDockState();
  const { right } = useDock();
  // 指摘の登録フォームには対象の名前が出るため、重ねて出さない
  const drafting = useUi((s) => !!s.commentDraft);
  const picked = useSelectedNodes();
  if ((mode !== 'review' && !aiOpen) || drafting || !picked.length) return null;
  const names = picked.map((n) => n.name).join('、');
  return (
    <div
      data-testid="selected-parts"
      className="fixed z-10 flex max-w-[360px] items-center gap-2 rounded-xl border border-line-2 bg-panel-solid py-1 pl-3 pr-1 text-ui text-text shadow-(--shadow)"
      // 右のパネルを閉じている間は、パネルを出すボタンの下に置く
      style={{ right: right + 12, top: !aiOpen && !rightOpen ? 112 : 72 }}
    >
      <span aria-hidden className="shrink-0 text-text-3">
        {KIND_ICON[picked[0].kind]}
      </span>
      <span role="status" className="flex min-w-0 gap-2" title={names}>
        {picked.length > 1 ? <span className="num shrink-0 text-text-3">{picked.length} 個</span> : null}
        <span className="truncate font-semibold">{names}</span>
      </span>
      <IconBtn small testId="selected-copy-ids" label="選択した部品IDをコピー" onClick={() => void copySelectedIds()}>
        <Clipboard20Regular />
      </IconBtn>
    </div>
  );
}
