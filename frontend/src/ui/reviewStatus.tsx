import { CheckmarkCircle16Filled, Clock16Filled, ErrorCircle16Filled } from '@fluentui/react-icons';
import type { ReactElement } from 'react';
import type { ReviewStatus } from '../domain/types';

/** 状態は色・アイコン・文字の3つで示す（色だけに頼らない）。 */
export const STATUS: Record<ReviewStatus, { label: string; color: string; soft: string; icon: ReactElement }> = {
  open: { label: '未対応', color: 'var(--err)', soft: 'var(--err-soft)', icon: <ErrorCircle16Filled /> },
  progress: { label: '対応中', color: 'var(--warn)', soft: 'var(--warn-soft)', icon: <Clock16Filled /> },
  done: { label: '完了', color: 'var(--ok)', soft: 'var(--ok-soft)', icon: <CheckmarkCircle16Filled /> },
};

export function StatusBadge({ status }: { status: ReviewStatus }) {
  const s = STATUS[status];
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 h-[22px] text-[12px] font-semibold" style={{ color: s.color, background: s.soft }}>
      {s.icon}
      {s.label}
    </span>
  );
}
