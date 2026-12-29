// 数値入力。等幅数字・単位付き・ドラッグスクラブ対応。Enter / フォーカス移動で確定、Esc で取り消し、↑↓ で増減。
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

interface NumberFieldProps {
  value: number;
  onCommit: (v: number) => void;
  unit?: string;
  label?: ReactNode;
  axis?: 'x' | 'y' | 'z';
  step?: number;
  min?: number;
  max?: number;
  digits?: number;
  disabled?: boolean;
  ariaLabel?: string;
  testId?: string;
}

const AXIS_COLOR = { x: 'var(--axis-x)', y: 'var(--axis-y)', z: 'var(--axis-z)' } as const;

export function NumberField({ value, onCommit, unit, label, axis, step = 1, min, max, digits = 1, disabled, ariaLabel, testId }: NumberFieldProps) {
  const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(digits) : '');
  const [text, setText] = useState(fmt(value));
  const [error, setError] = useState<string | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const focused = useRef(false);
  const skipBlurCommit = useRef(false);
  const id = useId();

  useEffect(() => {
    if (!focused.current) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, digits]);

  const parse = (s: string): number | null => {
    const normalized = s.replace(/[０-９．－ー]/g, (c) => ({ '．': '.', '－': '-', 'ー': '-' })[c] ?? String.fromCharCode(c.charCodeAt(0) - 0xfee0)).trim();
    if (normalized === '') return null;
    const v = Number(normalized);
    return Number.isFinite(v) ? v : null;
  };

  const clampValue = (v: number) => {
    let out = v;
    if (min !== undefined) out = Math.max(min, out);
    if (max !== undefined) out = Math.min(max, out);
    return out;
  };

  const commit = (s = text) => {
    const v = parse(s);
    if (v === null) {
      setError('数値を入力してください');
      return;
    }
    if (min !== undefined && v < min) {
      setError(`${min} 以上で入力してください`);
      return;
    }
    if (max !== undefined && v > max) {
      setError(`${max} 以下で入力してください`);
      return;
    }
    setError(null);
    setText(fmt(v));
    if (Math.abs(v - value) > 1e-9) onCommit(v);
  };

  const startScrub = (e: React.PointerEvent) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startVal = parse(text) ?? value;
    let moved = false;
    setScrubbing(true);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      moved = true;
      const mult = ev.shiftKey ? 5 : 1;
      const raw = startVal + Math.round(dx / 4) * step * mult;
      const next = clampValue(Number(raw.toFixed(digits)));
      setError(null);
      setText(fmt(next));
      onCommit(next);
    };
    const onUp = () => {
      setScrubbing(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved) document.getElementById(id)?.focus();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const input = (
    <div
      className={`control-height control-radius flex min-w-0 items-center gap-1 border px-2.5 transition-colors ${
        error ? 'border-err bg-err-soft focus-within:ring-1 focus-within:ring-err' : scrubbing ? 'border-accent bg-selection' : 'border-control-border bg-work-surface focus-within:border-accent focus-within:ring-1 focus-within:ring-accent'
      } ${disabled ? 'opacity-45' : ''}`}
      title={error ?? undefined}
    >
      {axis ? (
        <span
          onPointerDown={startScrub}
          title="左右にドラッグして数値を調整"
          className={`num flex shrink-0 items-center gap-1 select-none text-note font-bold ${disabled ? '' : 'cursor-ew-resize'}`}
          style={{ color: AXIS_COLOR[axis] }}
          aria-hidden
        >
          {axis.toUpperCase()}
        </span>
      ) : null}
      <input
        id={id}
        data-testid={testId}
        className="num min-w-0 flex-1 bg-transparent text-right text-ui text-text outline-none"
        value={text}
        disabled={disabled}
        inputMode="decimal"
        aria-label={ariaLabel}
        aria-invalid={!!error}
        onFocus={(e) => {
          focused.current = true;
          e.currentTarget.select();
        }}
        onBlur={() => {
          focused.current = false;
          if (!skipBlurCommit.current) commit();
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' || e.key === 'Escape') {
            // 動画マニュアルも、フォーカスを移さず Enter で入力を確定する。
            if (e.key === 'Enter') commit();
            else {
              setText(fmt(value));
              setError(null);
            }
            skipBlurCommit.current = true;
            e.currentTarget.blur();
            skipBlurCommit.current = false;
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const cur = parse(text) ?? value;
            const k = e.shiftKey ? 10 : 1;
            const v = clampValue(cur + (e.key === 'ArrowUp' ? step : -step) * k);
            setText(fmt(v));
            commit(fmt(v));
          }
        }}
      />
      {unit ? <span className="shrink-0 text-note text-text-3">{unit}</span> : null}
    </div>
  );

  if (!label) return input;
  return (
    <label htmlFor={id} className="flex min-w-0 flex-col gap-1">
      <span
        onPointerDown={startScrub}
        title={disabled ? undefined : '左右にドラッグして数値を調整'}
        className={`truncate text-note text-text-3 select-none ${disabled ? '' : 'cursor-ew-resize hover:text-text-2'}`}
      >
        {label}
      </span>
      {input}
      {error ? (
        <span className="text-ui text-err" role="alert">
          {error}
        </span>
      ) : null}
    </label>
  );
}

export function Vec3Field({
  label,
  value,
  onCommit,
  unit,
  step,
  disabled,
  testId,
}: {
  label: string;
  value: [number, number, number];
  onCommit: (v: [number, number, number]) => void;
  unit: string;
  step?: number;
  disabled?: boolean;
  testId?: string;
}) {
  const axes = ['x', 'y', 'z'] as const;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-note text-text-3">
        {label} {unit}
      </span>
      <div className="grid grid-cols-3 gap-1.5">
        {axes.map((a, i) => (
          <NumberField
            key={a}
            axis={a}
            value={value[i]}
            step={step}
            disabled={disabled}
            ariaLabel={`${label} ${a.toUpperCase()}（${unit}）`}
            testId={testId ? `${testId}-${a}` : undefined}
            onCommit={(v) => {
              const next = [...value] as [number, number, number];
              next[i] = v;
              onCommit(next);
            }}
          />
        ))}
      </div>
    </div>
  );
}
