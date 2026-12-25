// 入力欄の下に出す注意書き。
import { Warning16Filled } from '@fluentui/react-icons';
import type { ReactNode } from 'react';

export function Note({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-warn-soft px-2.5 py-2 text-[12px] leading-relaxed text-warn" role="alert">
      <Warning16Filled className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
