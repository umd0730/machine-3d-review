// 名前で探しながら、いくつでも選べる一覧。
import { Checkmark16Regular, ChevronDown16Regular, Search16Regular } from '@fluentui/react-icons';
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Btn, helpClass, inputClass } from './kit';
import { moveInList, usePopup } from './usePopup';

export interface PickItem {
  id: string;
  label: string;
  /** 右端に小さく出す説明 */
  note?: string;
}

/** 一度に並べる件数。これより多いときは、名前で絞り込んでもらう。 */
const LIMIT = 200;

export function MultiPick({
  value,
  load,
  nameOf,
  onChange,
  label,
  placeholder,
  help,
  testId,
}: {
  value: string[];
  /** 選べる物の一覧。開いたときに一度だけ求め、開いている間は並びを変えない */
  load: () => PickItem[];
  nameOf: (id: string) => string | undefined;
  onChange: (ids: string[]) => void;
  label: string;
  placeholder: string;
  /** 一覧の上に出す説明（並び順など） */
  help?: string;
  testId?: string;
}) {
  const { open, setOpen, close, triggerRef, popupRef, style } = usePopup<HTMLDivElement>({ minWidth: 300, maxWidth: 420, maxHeight: 400 });
  const [items, setItems] = useState<PickItem[]>([]);
  const [query, setQuery] = useState('');

  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => words.every((w) => i.label.toLowerCase().includes(w)));
  }, [items, query]);
  const names = value.flatMap((id) => nameOf(id) ?? []);

  useEffect(() => {
    if (open) popupRef.current?.querySelector('input')?.focus();
  }, [open, popupRef]);

  const toggle = () => {
    if (open) return close();
    setItems(load());
    setQuery('');
    setOpen(true);
  };
  const flip = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const onKey = (e: KeyboardEvent) => {
    // 決定や文字の入力で、背後の画面のショートカットを動かさない
    e.stopPropagation();
    if (e.key === 'Tab') {
      e.preventDefault();
      close();
      return;
    }
    // 入力欄では、文字の編集に使うキーを取らない
    if (e.target instanceof HTMLInputElement && e.key !== 'ArrowDown') return;
    if (moveInList(popupRef.current, e.key)) e.preventDefault();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={names.length ? names.join('・') : undefined}
        data-testid={testId}
        onClick={toggle}
        className="business-select focus-ring flex w-full items-center gap-2 border text-left text-ui-lg"
      >
        <span className={`min-w-0 flex-1 truncate ${names.length ? '' : 'text-text-3'}`}>{names.length ? names.join('・') : placeholder}</span>
        {names.length > 1 ? <span className="num shrink-0 text-note text-text-3">{names.length} 個</span> : null}
        <ChevronDown16Regular className={`shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open
        ? createPortal(
            <div ref={popupRef} role="dialog" aria-label={label} data-testid="multi-pick" onKeyDown={onKey} className="fixed z-[100] flex flex-col rounded-xl border border-line-2 bg-panel-solid shadow-(--shadow)" style={style}>
              <div className="relative shrink-0 p-2 pb-1.5">
                <Search16Regular className="pointer-events-none absolute left-[18px] top-4 text-text-3" />
                <input type="search" value={query} aria-label="部品名で探す" placeholder="部品名で探す" onChange={(e) => setQuery(e.target.value)} className={`${inputClass} w-full pl-8`} />
              </div>
              {help ? <p className={`shrink-0 px-3 pb-1.5 ${helpClass}`}>{help}</p> : null}
              <div role="listbox" aria-multiselectable aria-label={label} className="thin-scroll min-h-0 flex-1 overflow-y-auto border-t border-line p-1">
                {found.slice(0, LIMIT).map((item) => {
                  const on = value.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={on}
                      title={item.label}
                      onClick={() => flip(item.id)}
                      className={`focus-ring flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ui ${on ? 'bg-accent-soft font-medium text-text' : 'text-text-2 hover:bg-panel-2 hover:text-text'}`}
                    >
                      <span aria-hidden className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${on ? 'border-accent bg-accent text-on-accent' : 'border-line-2'}`}>
                        {on ? <Checkmark16Regular className="h-3.5 w-3.5" /> : null}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.note ? <span className="num shrink-0 text-note font-normal text-text-3">{item.note}</span> : null}
                    </button>
                  );
                })}
                {found.length > LIMIT ? <p className={`px-2 py-1.5 ${helpClass}`}>ほか {found.length - LIMIT} 件。名前を入力して絞り込んでください。</p> : null}
                {!found.length ? <p className={`px-2 py-3 text-center ${helpClass}`}>{query ? '一致する部品がありません' : '選べる部品がありません'}</p> : null}
              </div>
              <div className="flex shrink-0 items-center gap-2 border-t border-line p-2">
                <span className="num flex-1 pl-1 text-note text-text-3">{names.length} 個を選択中</span>
                {names.length ? (
                  <Btn small kind="quiet" onClick={() => onChange([])}>
                    すべて外す
                  </Btn>
                ) : null}
                <Btn small kind="primary" testId="multi-pick-done" onClick={close}>
                  決定
                </Btn>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
