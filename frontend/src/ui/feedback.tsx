// 通知（トースト）と確認ダイアログ。
import { type ToastIntent } from '@fluentui/react-components';
import {
  CheckmarkCircle16Filled,
  Dismiss16Regular,
  ErrorCircle16Filled,
  Info16Filled,
  Warning16Filled,
} from '@fluentui/react-icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isManualStage } from '../manual/stageMode';
import { useUi } from '../store/uiStore';
import { useDock } from '../viewport/dock';
import { Btn } from './kit';
import { trapDialogKeys } from './primitives';

interface NotifyOptions {
  /** 表示時間（ms）。-1 で閉じるまで表示。エラーは既定で閉じるまで表示する。 */
  timeout?: number;
  /** 同じ key の通知は1件だけにし、あとからの通知に押し出されないようにする。 */
  key?: string;
  /** 押すと通知を閉じて実行する。 */
  actions?: NotifyAction[];
}

interface NotifyAction {
  label: string;
  primary?: boolean;
  run: () => void;
}

interface ToastItem {
  id: number;
  intent: ToastIntent;
  title: string;
  body?: ReactNode;
  key?: string;
  actions?: NotifyAction[];
}

/** 同時に出す件数の上限（key 付きを除く）。 */
const MAX_ITEMS = 4;

let dismissKey: ((key: string) => void) | null = null;
/** key を付けた通知を閉じる。 */
export const dismissNotice = (key: string) => dismissKey?.(key);

let clear: (() => void) | null = null;
/** 出ている通知をすべて閉じる。動画マニュアルが、場面の切れ目で使う。 */
export const clearNotices = () => clear?.();

let dispatch: ((intent: ToastIntent, title: string, body?: ReactNode, opts?: NotifyOptions) => void) | null = null;
let seq = 1;

/**
 * 利用者へ結果を知らせる。エラーは「何が起きたか」をタイトルに、
 * 「原因・次にすること」を本文に書く。
 */
export function notify(intent: ToastIntent, title: string, body?: ReactNode, opts?: NotifyOptions) {
  dispatch?.(intent, title, body, opts);
}

const INTENT_META: Record<ToastIntent, { color: string; icon: ReactNode }> = {
  success: { color: 'var(--ok)', icon: <CheckmarkCircle16Filled /> },
  warning: { color: 'var(--warn)', icon: <Warning16Filled /> },
  error: { color: 'var(--err)', icon: <ErrorCircle16Filled /> },
  info: { color: 'var(--text-2)', icon: <Info16Filled /> },
};

export function NotifyHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const dock = useDock();
  const presentation = useUi((s) => s.presentation);

  useEffect(() => {
    const timers = new Map<number, number>();
    dispatch = (intent, title, body, opts) => {
      const id = seq++;
      const timeout = opts?.timeout ?? (intent === 'error' ? -1 : intent === 'warning' ? 8000 : 3500);
      const key = opts?.key;
      setItems((prev) => {
        const next = [...prev.filter((t) => !key || t.key !== key), { id, intent, title, body, key, actions: opts?.actions }];
        const kept = new Set(next.filter((t) => !t.key).slice(-MAX_ITEMS));
        return next.filter((t) => t.key || kept.has(t));
      });
      // 動画マニュアルでは、読んでいる途中で消さず、場面の切れ目で消す
      if (timeout > 0 && !isManualStage) {
        timers.set(
          id,
          window.setTimeout(() => {
            setItems((prev) => prev.filter((t) => t.id !== id));
            timers.delete(id);
          }, timeout),
        );
      }
    };
    clear = () => setItems((prev) => (prev.length ? [] : prev));
    dismissKey = (key) => setItems((prev) => (prev.some((t) => t.key === key) ? prev.filter((t) => t.key !== key) : prev));
    return () => {
      dispatch = null;
      dismissKey = null;
      clear = null;
      for (const t of timers.values()) window.clearTimeout(t);
    };
  }, []);

  if (items.length === 0) return null;
  // 視点ボタンと、右のパネルの操作を隠さない
  const bottom = presentation ? 92 : dock.bottom + 66;

  return (
    <div
      className="pointer-events-none fixed z-[80] flex w-[min(360px,calc(100vw-24px))] flex-col gap-2 transition-[bottom,right] duration-200"
      style={{ bottom, right: dock.right + 12 }}
      aria-live="polite"
    >
      {items.map((t) => {
        const m = INTENT_META[t.intent];
        return (
          <div
            key={t.id}
            role={t.intent === 'error' ? 'alert' : 'status'}
            className="raised-surface animate-toast-in pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 text-ui"
          >
            <span className="mt-0.5 shrink-0" style={{ color: m.color }}>
              {m.icon}
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-text">{t.title}</div>
              {t.body ? <div className="mt-0.5 text-read text-text-2">{t.body}</div> : null}
              {t.actions ? (
                <div className="mt-2 flex gap-2">
                  {t.actions.map((a) => (
                    <Btn
                      key={a.label}
                      small
                      kind={a.primary ? 'primary' : 'plain'}
                      onClick={() => {
                        setItems((prev) => prev.filter((x) => x.id !== t.id));
                        a.run();
                      }}
                    >
                      {a.label}
                    </Btn>
                  ))}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="閉じる"
              onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}
              className="focus-ring -mr-1 grid h-6 w-6 shrink-0 place-items-center rounded-lg text-text-3 hover:bg-panel-2 hover:text-text"
            >
              <Dismiss16Regular />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export interface ConfirmAction<T extends string> {
  value: T;
  label: string;
  appearance?: 'primary' | 'secondary' | 'subtle';
  danger?: boolean;
}

interface ConfirmRequest {
  title: string;
  body: ReactNode;
  actions: ConfirmAction<string>[];
  resolve: (v: string) => void;
}

let openConfirm: ((r: ConfirmRequest) => void) | null = null;

/** 確認ダイアログを開き、押されたボタンの値を返す（閉じた場合は 'cancel'）。 */
export function confirm<T extends string>(title: string, body: ReactNode, actions: ConfirmAction<T>[]): Promise<T | 'cancel'> {
  return new Promise((resolve) => {
    if (!openConfirm) return resolve('cancel');
    openConfirm({ title, body, actions, resolve: resolve as (v: string) => void });
  });
}

export function ConfirmHost() {
  const [req, setReq] = useState<ConfirmRequest | null>(null);
  useEffect(() => {
    openConfirm = setReq;
    return () => {
      openConfirm = null;
    };
  }, []);

  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const dangerous = !!req?.actions.some((a) => a.danger);

  useEffect(() => {
    if (!req) return;
    const t = window.setTimeout(() => {
      if (dangerous) cancelRef.current?.focus();
      else (primaryRef.current ?? cancelRef.current)?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        req.resolve('cancel');
        setReq(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [req, dangerous]);

  if (!req) return null;

  const close = (v: string) => {
    req.resolve(v);
    setReq(null);
  };

  return (
    <div
      className="fixed inset-0 z-[110] grid place-items-center p-4"
      style={{ background: 'var(--scrim)', backdropFilter: 'blur(8px)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close('cancel');
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        tabIndex={-1}
        onKeyDown={(e) => trapDialogKeys(e, dialogRef.current, () => close('cancel'))}
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className="raised-surface animate-modal-in w-full max-w-[460px] p-5 outline-none"
      >
        <h2 id="confirm-dialog-title" className="text-head font-semibold text-text">
          {req.title}
        </h2>
        <div className="mt-2.5 flex flex-col gap-1.5 text-read text-text-2">{req.body}</div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          {/* 破壊的な操作を含む確認では、Enter の押し間違いで実行されないよう初期フォーカスをキャンセルに置く */}
          <button
            type="button"
            ref={cancelRef}
            data-testid="confirm-cancel"
            onClick={() => close('cancel')}
            className="focus-ring tactile h-8 rounded-lg border border-line bg-panel-2 px-4 text-ui font-medium text-text-2 hover:border-line-2 hover:text-text"
          >
            キャンセル
          </button>
          {req.actions.map((a, idx) => (
            <button
              key={a.value}
              type="button"
              ref={idx === 0 && !a.danger ? primaryRef : undefined}
              onClick={() => close(a.value)}
              className={`focus-ring tactile h-8 rounded-lg border px-4 text-ui font-semibold ${
                a.danger
                  ? 'border-err bg-err text-on-status hover:opacity-90'
                  : a.appearance === 'primary'
                    ? 'primary-action-button'
                    : 'border-line-2 bg-panel-2 text-text hover:bg-panel-3'
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
