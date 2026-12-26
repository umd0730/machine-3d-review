// ui-moments 準拠のマイクロインタラクション UI プリミティブ。
import { Checkmark16Regular, ChevronDown16Regular, ChevronRight16Regular } from '@fluentui/react-icons';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

export interface SlidingTabItem<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  testId?: string;
  title?: string;
  activeColor?: string;
}

/** ui-moments の Sliding Tab Leafs：選択インジケータがバネ物理で滑らかに追従するタブ／ラジオ切替。 */
export function SlidingTabs<T extends string>({
  items,
  value,
  onChange,
  role = 'tablist',
  ariaLabel,
  size = 'md',
  fullWidth = false,
  className = '',
}: {
  items: readonly SlidingTabItem<T>[];
  value: T;
  onChange: (v: T) => void;
  role?: 'tablist' | 'radiogroup';
  ariaLabel?: string;
  size?: 'xs' | 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef(new Map<string, HTMLButtonElement>());
  const [leaf, setLeaf] = useState<{ left: number; width: number; ready: boolean }>({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const update = () => {
      const wrap = wrapRef.current;
      const active = btnRefs.current.get(value);
      if (!wrap || !active) return;
      const wr = wrap.getBoundingClientRect();
      const ar = active.getBoundingClientRect();
      setLeaf({ left: ar.left - wr.left, width: ar.width, ready: true });
    };
    update();
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [value, items]);

  const pad = size === 'xs' ? 'p-[2px] rounded-[9px]' : size === 'sm' ? 'p-[3px] rounded-[11px]' : 'p-[3px] rounded-full';
  const btnPad =
    size === 'xs'
      ? 'h-6 px-2 text-[12px] rounded-[7px]'
      : size === 'sm'
        ? 'h-7 px-2.5 text-[12px] rounded-[7px]'
        : 'h-8 px-3.5 text-[13px] rounded-full';
  const leafRadius = size === 'xs' ? 'rounded-[7px]' : size === 'sm' ? 'rounded-[8px]' : 'rounded-full';

  return (
    <div
      ref={wrapRef}
      role={role}
      aria-label={ariaLabel}
      className={`relative inline-flex items-center border border-line bg-rail ${pad} ${fullWidth ? 'w-full' : ''} ${className}`}
    >
      {leaf.ready ? (
        <span
          aria-hidden
          className={`pointer-events-none absolute bottom-[2px] top-[2px] left-0 bg-raised shadow-[0_1px_2px_rgb(0_0_0/0.28),inset_0_0_0_1px_var(--line-2)] ${leafRadius}`}
          style={{
            width: leaf.width,
            transform: `translateX(${leaf.left}px)`,
            transition: 'transform 320ms var(--spring), width 320ms var(--spring)',
          }}
        />
      ) : null}
      {items.map((item) => {
        const active = item.value === value;
        const itemRole = role === 'tablist' ? 'tab' : 'radio';
        const ariaProps = role === 'tablist' ? { 'aria-selected': active } : { 'aria-checked': active };
        return (
          <button
            key={item.value}
            ref={(el) => {
              if (el) btnRefs.current.set(item.value, el);
              else btnRefs.current.delete(item.value);
            }}
            type="button"
            role={itemRole}
            {...ariaProps}
            title={item.title}
            data-testid={item.testId}
            onClick={() => onChange(item.value)}
            className={`focus-ring relative z-10 inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-colors duration-150 ${btnPad} ${
              fullWidth ? 'flex-1' : ''
            } ${active ? 'text-text font-semibold' : 'text-text-3 hover:text-text-2'}`}
            style={active && item.activeColor ? { color: item.activeColor } : undefined}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge}
          </button>
        );
      })}
    </div>
  );
}

/** ui-moments 着想の Ink Switch（インクの広がりとバネノブによる状態切替）。 */
export function InkToggle({
  checked,
  onChange,
  label,
  ariaLabel,
  disabled,
  testId,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
  testId?: string;
}) {
  const id = useId();
  const btn = (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={`ink-switch focus-ring ${disabled ? 'opacity-45 cursor-not-allowed' : ''}`}
    >
      <span className="ink-switch-fill" aria-hidden />
      <span className="ink-switch-knob" aria-hidden />
    </button>
  );
  if (!label) return btn;
  return (
    <label htmlFor={id} className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-text-2 select-none">
      {btn}
      <span>{label}</span>
    </label>
  );
}

/** 折りたたみの行。閉じている間も、今の値を右端に出す。 */
export function DisclosureSection({
  title,
  summary,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  aside,
  testId,
  children,
}: {
  title: ReactNode;
  summary?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  aside?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const sectionRef = useRef<HTMLElement>(null);
  const isOpen = controlledOpen ?? uncontrolledOpen;
  const toggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
    if (next) {
      window.setTimeout(() => sectionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 180);
    }
  };
  return (
    <section ref={sectionRef} className="border-t border-line" data-testid={testId}>
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={isOpen}
          data-testid={testId ? `${testId}-toggle` : undefined}
          onClick={toggle}
          className="focus-ring flex h-10 min-w-0 flex-1 items-center gap-2 px-4 text-left text-[13px] text-text hover:bg-panel-2"
        >
          <ChevronRight16Regular
            className="shrink-0 text-text-2 transition-transform duration-200"
            style={{ transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)', transitionTimingFunction: 'var(--spring)' }}
          />
          <span className={`shrink-0 ${isOpen ? 'font-semibold' : ''}`}>{title}</span>
          {!isOpen && summary ? <span className="ml-auto min-w-0 truncate text-[12px] text-text-3">{summary}</span> : null}
        </button>
        {aside}
      </div>
      <div className="disclosure-body" data-open={isOpen ? 'true' : 'false'}>
        <div className="disclosure-inner" inert={!isOpen || undefined}>
          <div className="px-4 pb-4 pt-1">{children}</div>
        </div>
      </div>
    </section>
  );
}

/** ui-moments 着想：完了状態を垂直スライドで伝える高コントラストピルボタン。 */
export function MorphPillButton({
  state = 'idle',
  idleLabel,
  busyLabel,
  doneLabel,
  idleIcon,
  doneIcon,
  onClick,
  disabled,
  testId,
  title,
  className = '',
  variant = 'primary',
}: {
  state?: 'idle' | 'busy' | 'done';
  idleLabel: string;
  busyLabel?: string;
  doneLabel?: string;
  idleIcon?: ReactNode;
  doneIcon?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
  title?: string;
  className?: string;
  variant?: 'primary' | 'secondary' | 'subtle';
}) {
  const styles =
    variant === 'primary'
      ? 'bg-accent text-on-accent border-accent hover:opacity-90'
      : variant === 'secondary'
        ? 'bg-panel-2 text-text border-line-2 hover:bg-panel-3'
        : 'bg-transparent text-text-2 border-transparent hover:bg-panel-2 hover:text-text';
  return (
    <button
      type="button"
      data-testid={testId}
      data-state={state}
      title={title}
      disabled={disabled || state === 'busy'}
      onClick={onClick}
      className={`focus-ring tactile inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-[13px] font-semibold disabled:opacity-45 disabled:pointer-events-none ${styles} ${className}`}
    >
      <span className="swap-stack">
        <span data-slot="idle" className="inline-flex items-center justify-center gap-1.5">
          {idleIcon}
          <span>{state === 'busy' && busyLabel ? busyLabel : idleLabel}</span>
        </span>
        <span data-slot="done" className="inline-flex items-center justify-center gap-1.5" aria-hidden={state !== 'done'}>
          {doneIcon ?? idleIcon}
          <span>{doneLabel ?? idleLabel}</span>
        </span>
      </span>
    </button>
  );
}

/** ダイアログの中のキー操作。背後のショートカットを動かさず、Esc で閉じ、Tab の移動を中に留める。 */
export function trapDialogKeys(e: KeyboardEvent, root: HTMLElement | null, onClose: () => void) {
  e.stopPropagation();
  if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose();
  if (e.key !== 'Tab' || !root) return;
  const items = [...root.querySelectorAll<HTMLElement>('button, input, textarea, summary')].filter((x) => !x.hasAttribute('disabled') && x.offsetParent && x.tabIndex >= 0);
  const [first, last] = [items[0], items[items.length - 1]];
  // Fluent UI は画面の端の要素で Tab を先に受けてフォーカスを移すため、今のフォーカスではなく押された要素で判断する
  const active = e.target;
  if (e.shiftKey && (active === first || active === root)) {
    e.preventDefault();
    last?.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first?.focus();
  }
}

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

/** ガラス質感の軽量セレクトメニュー（overflow-auto 内でも切れない Portal 表示）。 */
export function SelectMenu({
  value,
  options,
  onChange,
  placeholder = '選択してください',
  ariaLabel,
  disabled,
  compact,
  testId,
  className = '',
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  compact?: boolean;
  testId?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxH: number }>({ top: 0, left: 0, width: 200, maxH: 240 });

  const current = options.find((o) => o.value === value);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const place = () => {
      if (!triggerRef.current) return;
      const r = triggerRef.current.getBoundingClientRect();
      const below = window.innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const flip = below < 160 && above > below;
      const maxH = Math.max(120, Math.min(320, flip ? above : below));
      const width = Math.max(r.width, 160);
      const left = Math.min(r.left, window.innerWidth - width - 10);
      const top = flip ? Math.max(8, r.top - Math.min(maxH, options.length * 34 + 12) - 4) : r.bottom + 4;
      setPos({ top, left, width, maxH });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !listRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  // 開いたら選択中の項目へ移り、上下キーで選べるようにする
  useEffect(() => {
    if (open) (listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? listRef.current?.querySelector<HTMLElement>('[role="option"]'))?.focus();
  }, [open]);
  const onListKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]:not(:disabled)') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      items[Math.max(0, Math.min(items.length - 1, to))]?.focus();
    }
    // Enter・Space での決定を含め、背後の画面のショートカットを動かさない
    e.stopPropagation();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        data-testid={testId}
        onClick={() => setOpen((v) => !v)}
        className={`focus-ring tactile flex w-full items-center justify-between gap-2 rounded-lg border border-line-2 bg-panel-2 px-2.5 text-left text-[13px] text-text hover:bg-panel-3 disabled:opacity-45 ${
          compact ? 'h-7' : 'h-[34px]'
        } ${className}`}
      >
        <span className={`min-w-0 flex-1 truncate ${current ? '' : 'text-text-3'}`}>{current?.label ?? placeholder}</span>
        <ChevronDown16Regular className={`shrink-0 text-text-3 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open
        ? createPortal(
            <div
              ref={listRef}
              role="listbox"
              aria-label={ariaLabel}
              onKeyDown={onListKey}
              className="glass-island thin-scroll fixed z-[100] overflow-auto rounded-xl p-1"
              style={{ top: pos.top, left: pos.left, minWidth: pos.width, maxWidth: 320, maxHeight: pos.maxH, background: 'var(--panel-solid)' }}
            >
              {options.map((opt) => {
                const selected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    disabled={opt.disabled}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                      triggerRef.current?.focus();
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                      selected ? 'bg-accent-soft font-semibold text-text' : 'text-text-2 hover:bg-panel-2 hover:text-text'
                    } disabled:opacity-40 disabled:pointer-events-none`}
                  >
                    <span className="grid w-4 place-items-center text-text">{selected ? <Checkmark16Regular /> : null}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {opt.label}
                      {opt.description ? <span className="ml-1.5 text-[12px] font-normal text-text-3">{opt.description}</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** キーボードショートカットバッジ。 */
export function Kbd({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={`num inline-flex h-5 items-center rounded border border-line-2 bg-panel-2 px-1.5 text-[12px] font-medium text-text-3 ${className}`}>
      {children}
    </kbd>
  );
}
