// ui-moments 準拠のマイクロインタラクション UI プリミティブ。
import { Checkmark16Regular, Checkmark20Regular, ChevronDown16Regular, ChevronRight16Regular } from '@fluentui/react-icons';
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
import { isManualStage } from '../manual/stageMode';
import { moveInList, usePopup } from './usePopup';

export interface SlidingTabItem<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  testId?: string;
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
  appearance = 'default',
  arrowSelects = false,
}: {
  items: readonly SlidingTabItem<T>[];
  value: T;
  onChange: (v: T) => void;
  role?: 'tablist' | 'radiogroup';
  ariaLabel?: string;
  size?: 'xs' | 'sm' | 'md';
  fullWidth?: boolean;
  appearance?: 'default' | 'business';
  /**
   * 矢印キーで移った項目をそのまま選ぶ（business の radiogroup だけ）。
   * 指定しない場合はフォーカスだけを移し、Space・Enter・クリックで決める。装置の内容を変える欄では指定しない。
   */
  arrowSelects?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef(new Map<string, HTMLButtonElement>());
  const [leaf, setLeaf] = useState<{ left: number; width: number; ready: boolean }>({ left: 0, width: 0, ready: false });
  const business = appearance === 'business';
  const radioKeys = business && role === 'radiogroup';
  // Tab で止まるのは1項目だけ。欄の中にいる間はフォーカスのある項目、外にいる間は選択中の項目
  const [focused, setFocused] = useState<T | null>(null);
  const focusedIndex = items.findIndex((item) => item.value === focused);
  const tabStop = focusedIndex >= 0 ? focusedIndex : Math.max(items.findIndex((item) => item.value === value), 0);

  // 元に戻すなど欄の外の操作で選択が変わったら、フォーカスも合わせる。古い項目に残ると、Space で変更し直してしまう
  useLayoutEffect(() => {
    if (radioKeys && wrapRef.current?.contains(document.activeElement)) btnRefs.current.get(value)?.focus();
  }, [radioKeys, value]);

  useLayoutEffect(() => {
    const update = () => {
      const wrap = wrapRef.current;
      const active = btnRefs.current.get(value);
      if (!wrap) return;
      if (!active) {
        setLeaf({ left: 0, width: 0, ready: false });
        return;
      }
      // ダイアログを開くときの拡大の影響を受けないよう、画面上の見た目ではなくレイアウト上の位置で測る
      setLeaf({ left: active.offsetLeft, width: active.offsetWidth, ready: true });
    };
    update();
    const wrap = wrapRef.current;
    const active = btnRefs.current.get(value);
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(wrap);
    if (active) ro.observe(active);
    return () => ro.disconnect();
  }, [value, items]);

  const pad = size === 'xs' ? 'p-[2px] rounded-[9px]' : size === 'sm' ? 'p-[3px] rounded-[11px]' : 'p-[3px] rounded-full';
  const btnPad =
    size === 'xs'
      ? 'h-6 px-2 text-note rounded-[7px]'
      : size === 'sm'
        ? 'h-7 px-2.5 text-note rounded-[7px]'
        : 'h-8 px-3.5 text-ui rounded-full';
  const leafRadius = size === 'xs' ? 'rounded-[7px]' : size === 'sm' ? 'rounded-[8px]' : 'rounded-full';

  const onRadioKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const index = items.findIndex((item) => btnRefs.current.get(item.value) === event.target);
    if (index < 0) return;
    if (event.key === 'Enter') {
      // 押したままの繰り返しでは決めない
      if (event.repeat) event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === ' ') {
      // 未選択の項目では決定だけを行い、背後の再生は動かさない。選択中の項目では、ほかのボタンと同じく再生・一時停止にする
      if (items[index].value !== value) event.stopPropagation();
      return;
    }
    const directions: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    if (!Object.hasOwn(directions, event.key)) return;
    event.preventDefault();
    const next = items[(index + directions[event.key] + items.length) % items.length];
    btnRefs.current.get(next.value)?.focus();
    if (arrowSelects && next.value !== value) onChange(next.value);
  };

  return (
    <div
      ref={wrapRef}
      role={role}
      aria-label={ariaLabel}
      onKeyDown={radioKeys ? onRadioKey : undefined}
      onBlur={radioKeys ? (e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(null) : undefined}
      className={`relative inline-flex items-center ${business ? 'business-segments' : `border border-line bg-rail ${pad}`} ${fullWidth ? 'w-full' : ''}`}
    >
      {leaf.ready ? (
        <span
          aria-hidden
          data-slot="indicator"
          className={`pointer-events-none absolute bottom-[2px] top-[2px] left-0 ${business ? 'business-segments-indicator' : `bg-raised shadow-[0_1px_2px_rgb(0_0_0/0.28),inset_0_0_0_1px_var(--line-2)] ${leafRadius}`}`}
          style={{
            width: leaf.width,
            transform: `translateX(${leaf.left}px)`,
            transition: business ? undefined : 'transform 320ms var(--spring), width 320ms var(--spring)',
          }}
        />
      ) : null}
      {items.map((item, index) => {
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
            tabIndex={radioKeys ? (index === tabStop ? 0 : -1) : undefined}
            data-testid={item.testId}
            onFocus={radioKeys ? () => setFocused(item.value) : undefined}
            // 選択中の項目を押し直しても、変更しない（登録位置の動き方が既定に戻るのを防ぐ）
            onClick={() => (radioKeys && active ? undefined : onChange(item.value))}
            className={`focus-ring relative z-10 inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${fullWidth ? 'flex-1' : ''} ${
              business ? 'business-segments-button text-ui-lg' : `font-medium transition-colors duration-150 ${btnPad} ${active ? 'text-text font-semibold' : 'text-text-3 hover:text-text-2'}`
            }`}
            style={active && item.activeColor ? { color: item.activeColor } : undefined}
          >
            {item.icon}
            <span>{item.label}</span>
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
  ariaLabel,
  disabled,
  testId,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button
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
}

/** 折りたたみの行。閉じている間も、今の値を右端に出す。 */
export function DisclosureSection({
  title,
  summary,
  defaultOpen = false,
  aside,
  testId,
  children,
}: {
  title: ReactNode;
  summary?: ReactNode;
  defaultOpen?: boolean;
  aside?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const sectionRef = useRef<HTMLElement>(null);
  const toggle = () => {
    const next = !isOpen;
    setIsOpen(next);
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
          className="focus-ring flex h-10 min-w-0 flex-1 items-center gap-2 px-4 text-left text-ui text-text hover:bg-panel-2"
        >
          <ChevronRight16Regular
            className="shrink-0 text-text-2 transition-transform duration-200"
            style={{ transform: isOpen ? 'rotate(90deg)' : 'rotate(0deg)', transitionTimingFunction: 'var(--spring)' }}
          />
          <span className={`shrink-0 ${isOpen ? 'font-semibold' : ''}`}>{title}</span>
          {!isOpen && summary ? <span className="ml-auto min-w-0 truncate text-note text-text-3">{summary}</span> : null}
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

/** ui-moments 着想：完了状態を垂直スライドで伝える高コントラストピルボタン。完了の表示は、マウスを外すと onReset で戻す。 */
export function MorphPillButton({
  state = 'idle',
  idleLabel,
  busyLabel,
  doneLabel,
  idleIcon,
  onClick,
  onReset,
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
  onClick?: () => void;
  onReset?: () => void;
  disabled?: boolean;
  testId?: string;
  title?: string;
  className?: string;
  variant?: 'primary' | 'secondary' | 'subtle';
}) {
  const styles =
    variant === 'primary'
      ? 'primary-action-button'
      : variant === 'secondary'
        ? 'bg-panel-2 text-text border-line-2 hover:bg-panel-3'
        : 'bg-transparent text-text-2 border-transparent hover:bg-panel-2 hover:text-text';
  const ref = useRef<HTMLButtonElement>(null);
  const reset = useRef(onReset);
  useEffect(() => {
    reset.current = onReset;
  });
  // キーボードやタッチで押したときは、外すマウスがないため、少し見せてから戻す。動画マニュアルでは、操作していないのに画面が変わるため戻さない
  useEffect(() => {
    if (isManualStage || state !== 'done' || ref.current?.matches(':hover')) return;
    const t = setTimeout(() => reset.current?.(), 2500);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button
      ref={ref}
      type="button"
      onPointerLeave={state === 'done' ? onReset : undefined}
      data-testid={testId}
      data-state={state}
      title={title}
      disabled={disabled || state === 'busy'}
      onClick={onClick}
      className={`focus-ring tactile h-8 rounded-lg inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border px-3 text-ui font-semibold disabled:opacity-45 disabled:pointer-events-none ${styles} ${className}`}
    >
      <span className="swap-stack">
        <span data-slot="idle" className="inline-flex items-center justify-center gap-1.5">
          {idleIcon}
          <span>{state === 'busy' && busyLabel ? busyLabel : idleLabel}</span>
        </span>
        <span data-slot="done" className="inline-flex items-center justify-center gap-1.5" aria-hidden={state !== 'done'}>
          <Checkmark20Regular className="h-[18px] w-[18px]" />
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
  const items = [...root.querySelectorAll<HTMLElement>('button, input, textarea, summary, pre[tabindex]')].filter((x) => !x.hasAttribute('disabled') && !x.closest('[inert]') && x.offsetParent && x.tabIndex >= 0);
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
}

/** パネルの外に重ねて表示する選択欄。 */
export function SelectMenu({
  value,
  options,
  onChange,
  placeholder = '選択してください',
  ariaLabel,
  disabled,
  testId,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  testId?: string;
}) {
  const { open, setOpen, close, triggerRef, popupRef, style } = usePopup<HTMLDivElement>();
  const listId = useId();

  const current = options.find((o) => o.value === value);

  // 開いたら選択中の項目へ移り、上下キーで選べるようにする
  useEffect(() => {
    const list = popupRef.current;
    if (open) (list?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list?.querySelector<HTMLElement>('[role="option"]'))?.focus();
  }, [open, popupRef]);
  const onListKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      close();
    }
    if (moveInList(popupRef.current, e.key)) e.preventDefault();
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
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        data-testid={testId}
        onClick={() => setOpen((v) => !v)}
        className="business-select focus-ring flex w-full items-center justify-between gap-2 border text-left text-ui-lg disabled:opacity-45"
      >
        <span className={`min-w-0 flex-1 truncate ${current ? '' : 'text-text-3'}`}>{current?.label ?? placeholder}</span>
        <ChevronDown16Regular className={`shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open
        ? createPortal(
            <div
              ref={popupRef}
              id={listId}
              role="listbox"
              aria-label={ariaLabel}
              onKeyDown={onListKey}
              className="business-select-list raised-surface thin-scroll fixed z-[120] overflow-auto p-1"
              style={style}
            >
              {options.map((opt) => {
                const selected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onChange(opt.value);
                      close();
                    }}
                    className="business-select-option focus-ring focus-inset flex w-full items-center gap-2 text-left text-ui-lg transition-colors"
                  >
                    <span className="grid w-4 place-items-center">{selected ? <Checkmark16Regular /> : null}</span>
                    <span className="min-w-0 flex-1 truncate">{opt.label}</span>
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
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="num inline-flex h-5 items-center rounded border border-line-2 bg-panel-2 px-1.5 text-note font-medium text-text-3">
      {children}
    </kbd>
  );
}
