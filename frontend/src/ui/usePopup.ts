// ボタンの上下に開く一覧の位置と、外側のクリック・Esc で閉じる動き。
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

/** 一覧は document.body に出すため、画面上の位置を求めて重ねる。minWidth より狭いボタンでは、一覧だけを広げる。 */
export function usePopup<T extends HTMLElement>({ minWidth = 160, maxWidth = 320, maxHeight = 320 }: { minWidth?: number; maxWidth?: number; maxHeight?: number } = {}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<T>(null);
  const [style, setStyle] = useState<CSSProperties>({ top: 0, left: 0 });

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = triggerRef.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const flip = below < Math.min(240, maxHeight) && above > below;
      const width = Math.max(r.width, minWidth);
      setStyle({
        left: Math.max(10, Math.min(r.left, window.innerWidth - width - 10)),
        ...(flip ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
        minWidth: width,
        maxWidth: Math.max(width, maxWidth),
        maxHeight: Math.max(120, Math.min(maxHeight, flip ? above : below)),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, minWidth, maxWidth, maxHeight]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !popupRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  /** 閉じて、開いたボタンへフォーカスを戻す。 */
  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  return { open, setOpen, close, triggerRef, popupRef, style };
}

/** 上下・Home・End キーで、一覧の項目を移る。移ったら true を返す。 */
export function moveInList(root: HTMLElement | null, key: string): boolean {
  const items = [...(root?.querySelectorAll<HTMLElement>('[role="option"]:not(:disabled)') ?? [])];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[key];
  if (to === undefined) return false;
  items[Math.max(0, Math.min(items.length - 1, to))]?.focus();
  return true;
}
