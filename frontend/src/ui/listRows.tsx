// 干渉・指摘の一覧の見た目。レビューとAI連携で同じ物を使い、同じ内容だと分かるようにする。
import { useEffect, useRef, type ReactNode } from 'react';
import type { Hit } from '../domain/hits';
import { Tag, type Tone } from './kit';

export function GroupHead({ icon, title, count, tone = 'none', aside }: { icon: ReactNode; title: string; count?: number; tone?: Tone; aside?: ReactNode }) {
  return (
    <div className="flex min-h-10 items-center gap-2 border-t border-line px-4 text-ui font-semibold text-text">
      <span aria-hidden className="text-text-2">
        {icon}
      </span>
      {title}
      {count ? (
        <Tag tone={tone}>
          <span className="num">{count}</span>
        </Tag>
      ) : null}
      <span className="flex-1" />
      {aside}
    </div>
  );
}

/** 一覧の1件。選ぶと、その場所を3Dに映して、下に操作を出す。lead は行の左端、action は選んだ行の右上に置く操作。 */
export function Item({
  on,
  icon,
  title,
  sub,
  testId,
  lead,
  action,
  onClick,
  children,
}: {
  on?: boolean;
  icon: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  testId?: string;
  lead?: ReactNode;
  action?: ReactNode;
  onClick?: () => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [on]);
  return (
    <li ref={ref} className={`border-t border-line ${on ? 'selected-row' : ''}`}>
      <div className="flex items-start">
        {lead}
        <button type="button" data-testid={testId} aria-expanded={children !== undefined ? !!on : undefined} onClick={onClick} className={`focus-ring focus-inset flex min-w-0 flex-1 items-start gap-2.5 py-2.5 text-left ${lead ? 'pl-2.5' : 'pl-4'} ${on && action ? 'pr-2' : 'pr-4'} ${on ? '' : 'hover:bg-control-hover'}`}>
          <span className="mt-px shrink-0">{icon}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-ui font-medium text-text">{title}</span>
            {sub ? <span className="num mt-0.5 block text-note text-text-3">{sub}</span> : null}
          </span>
        </button>
        {on && action ? <span className="shrink-0 pr-3 pt-2">{action}</span> : null}
      </div>
      {on && children ? <div className="px-4 pb-3 pl-[46px]">{children}</div> : null}
    </li>
  );
}

/** 干渉している時間帯。 */
export const periodText = (h: Hit) => h.periods.map((p) => (p.to - p.from < 0.005 ? `${p.from.toFixed(2)} s` : `${p.from.toFixed(2)}–${p.to.toFixed(2)} s`)).join('、');
