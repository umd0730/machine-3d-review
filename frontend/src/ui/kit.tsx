// パネルを組み立てる小さな部品。寸法・角丸・文字の大きさをここで揃える。
import { Tooltip } from '@fluentui/react-components';
import { useState, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react';

export type BtnKind = 'plain' | 'primary' | 'quiet' | 'danger';

const KIND: Record<BtnKind, string> = {
  plain: 'border-line-2 bg-panel-2 text-text hover:bg-panel-3',
  primary: 'border-accent bg-accent font-semibold text-on-accent hover:opacity-90',
  quiet: 'border-transparent text-text-2 hover:bg-panel-3 hover:text-text',
  danger: 'border-err/40 bg-err-soft text-err hover:opacity-90',
};
const ON = 'border-accent-line bg-accent-soft text-accent-text';

export interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: BtnKind;
  small?: boolean;
  /** 選択中・開いている */
  on?: boolean;
  icon?: ReactNode;
  testId?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function Btn({ kind = 'plain', small, on, icon, testId, className = '', children, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      data-testid={testId}
      {...rest}
      className={`focus-ring tactile inline-flex min-w-0 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border [&>svg]:shrink-0 disabled:pointer-events-none disabled:opacity-40 aria-disabled:opacity-40 ${
        small ? 'h-7 px-2.5 text-[12px] [&>svg]:h-4 [&>svg]:w-4' : 'h-8 px-3 text-[13px] [&>svg]:h-[18px] [&>svg]:w-[18px]'
      } ${on ? ON : KIND[kind]} ${className}`}
    >
      {icon}
      {children}
    </button>
  );
}

/** 記号だけのボタン。名前は必ず付け、マウスを合わせると表示する。 */
export function IconBtn({ label, tip, kind = 'quiet', small, on, testId, className = '', children, ...rest }: Omit<BtnProps, 'icon' | 'title'> & { label: string; tip?: string }) {
  const button = (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      {...rest}
      className={`focus-ring tactile relative grid shrink-0 place-items-center rounded-lg border disabled:pointer-events-none disabled:opacity-40 ${small ? 'h-7 w-7 [&>svg]:h-4 [&>svg]:w-4' : 'h-8 w-8 [&>svg]:h-[18px] [&>svg]:w-[18px]'} ${on ? ON : KIND[kind]} ${className}`}
    >
      {children}
    </button>
  );
  return (
    <Tooltip content={tip ?? label} relationship="description" hideDelay={0}>
      {button}
    </Tooltip>
  );
}

export type Tone = 'ok' | 'warn' | 'err' | 'none';
const TONE: Record<Tone, string> = { ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', err: 'bg-err-soft text-err', none: 'bg-panel-3 text-text-2' };
export const tagClass = (tone: Tone) => `inline-flex h-[22px] shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[12px] font-semibold ${TONE[tone]}`;

export function Tag({ tone = 'none', testId, className = '', children }: { tone?: Tone; testId?: string; className?: string; children: ReactNode }) {
  return (
    <span data-testid={testId} className={`${tagClass(tone)} ${className}`}>
      {children}
    </span>
  );
}

/** パネルの区切り。 */
export function Sec({ title, aside, testId, className = '', children }: { title?: ReactNode; aside?: ReactNode; testId?: string; className?: string; children?: ReactNode }) {
  return (
    <section data-testid={testId} className={`border-t border-line px-4 py-3.5 first:border-t-0 ${className}`}>
      {title ? (
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-text">{title}</h3>
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** 見出し付きの入力欄。 */
export function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-[12px] text-text-3">{label}</span>
      {children}
    </div>
  );
}

const inputBase = 'rounded-lg border border-line-2 bg-panel-2 px-2.5 text-[13px] text-text placeholder:text-text-3 outline-none focus:border-accent';
export const inputClass = `h-[34px] min-w-0 ${inputBase}`;
export const areaClass = `block w-full resize-y py-2 leading-relaxed ${inputBase}`;
export const helpClass = 'text-[12px] leading-relaxed text-text-3';

/** クリックして変えられる名前。 */
export function EditableName({ value, label, onCommit }: { value: string; label: string; onCommit: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (!editing)
    return (
      <button type="button" aria-label={`${label}：${value}`} title={`${value}（クリックして名前を変える）`} onClick={() => setEditing(true)} className="focus-ring block max-w-full truncate rounded text-left hover:underline">
        {value}
      </button>
    );
  return (
    <input
      autoFocus
      defaultValue={value}
      aria-label={label}
      className={`${inputClass} w-full font-semibold`}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => {
        const v = e.target.value.trim();
        if (v && v !== value) onCommit(v);
        setEditing(false);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setEditing(false);
      }}
    />
  );
}

/** パネルの見出し。 */
export function PanelHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex shrink-0 items-start gap-2 px-4 pb-2.5 pt-3.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-semibold leading-snug text-text">{title}</div>
        {sub ? <div className="truncate text-[12px] text-text-3">{sub}</div> : null}
      </div>
      {children}
    </div>
  );
}

/** 画面の端に固定するパネル。 */
export function Dock({ side, width, bottom = 0, label, testId, children }: { side: 'left' | 'right'; width: number; bottom?: number; label: string; testId: string; children: ReactNode }) {
  return (
    <aside
      data-testid={testId}
      aria-label={label}
      className={`fixed top-[60px] z-20 flex flex-col bg-panel-solid ${side === 'left' ? 'left-0 border-r' : 'right-0 border-l'} border-line`}
      style={{ width, bottom }}
    >
      {children}
    </aside>
  );
}
