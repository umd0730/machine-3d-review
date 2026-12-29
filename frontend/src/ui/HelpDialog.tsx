// 操作とショートカットの一覧。
import { Dismiss20Regular } from '@fluentui/react-icons';
import { useEffect, useRef, type ReactNode } from 'react';
import { useUi } from '../store/uiStore';
import { IconBtn } from './kit';
import { Kbd, trapDialogKeys } from './primitives';

const GROUPS: { title: string; items: [string, string[]][] }[] = [
  {
    title: '3Dの操作',
    items: [
      ['見回す', ['ドラッグ']],
      ['横へ動かす', ['右ドラッグ']],
      ['拡大・縮小', ['ホイール']],
      ['まとめて選ぶ', ['Ctrl＋クリック']],
      ['ツールや部品の操作を開く', ['右クリック']],
      ['取り込んだCADの中の部品を選ぶ', ['ダブルクリック']],
      ['全体・選んだ部品を映す', ['F']],
      ['選択をやめる・閉じる', ['Esc']],
    ],
  },
  {
    title: '作業の段',
    items: [
      ['モデル作成', ['Ctrl', '1']],
      ['動作作成', ['Ctrl', '2']],
      ['レビュー', ['Ctrl', '3']],
      ['案を比べる', ['Ctrl', '4']],
      ['見せる', ['F11']],
      ['左の一覧・工程表を閉じる・出す', ['[']],
      ['右の設定・レビューを閉じる・出す', [']']],
    ],
  },
  {
    title: 'モデル作成',
    items: [
      ['選択・移動・回転・サイズ', ['Q', 'W', 'E', 'R']],
      ['範囲選択', ['B']],
      ['面合わせ', ['A']],
      ['1つ前の操作を繰り返す', ['F4']],
      ['複製', ['Ctrl', 'D']],
      ['グループ化', ['Ctrl', 'G']],
      ['グループ解除', ['Ctrl', 'Shift', 'G']],
      ['名前を変える', ['F2']],
      ['削除', ['Delete']],
    ],
  },
  {
    title: '動作・レビュー',
    items: [
      ['再生・一時停止', ['Space']],
      ['先頭に戻る', ['Home']],
      ['工程を上へ・下へ', ['Alt', '↑ ↓']],
      ['指摘を付ける', ['C']],
    ],
  },
  {
    title: 'ファイル',
    items: [
      ['保存', ['Ctrl', 'S']],
      ['名前を付けて保存', ['Ctrl', 'Shift', 'S']],
      ['ファイルを開く', ['Ctrl', 'O']],
      ['新しい装置', ['Ctrl', 'N']],
      ['CADを取り込む', ['Ctrl', 'I']],
      ['元に戻す', ['Ctrl', 'Z']],
      ['やり直し', ['Ctrl', 'Y']],
      ['機能・部品を探す', ['Ctrl', 'K']],
      ['その場所の使い方を動画で見る', ['右クリック']],
    ],
  },
];

/** 画面中央のダイアログ。閉じたら、開く前の場所へフォーカスを戻す。 */
export function Modal({ title, width, testId, onClose, children }: { title: string; width: number; testId: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => prev?.focus?.();
  }, []);
  return (
    <div
      className="fixed inset-0 z-[100] grid place-items-center p-6"
      style={{ background: 'var(--scrim)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-testid={testId}
        className="animate-modal-in flex max-h-full w-full flex-col overflow-hidden rounded-xl border border-line-2 bg-panel-solid shadow-(--shadow) outline-none"
        style={{ maxWidth: width }}
        onKeyDown={(e) => trapDialogKeys(e, ref.current, onClose)}
      >
        <div className="flex shrink-0 items-center border-b border-line py-3 pl-5 pr-4">
          <h2 className="flex-1 text-head font-semibold text-text">{title}</h2>
          <IconBtn label="閉じる" onClick={onClose}>
            <Dismiss20Regular />
          </IconBtn>
        </div>
        <div className="thin-scroll min-h-0 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function HelpDialog() {
  const open = useUi((s) => s.helpOpen);
  if (!open) return null;
  return (
    <Modal title="操作とショートカット" width={720} testId="help-dialog" onClose={() => useUi.getState().setHelpOpen(false)}>
      <div className="gap-x-8 px-5 pt-4 sm:columns-2">
        {GROUPS.map((g) => (
          <section key={g.title} className="break-inside-avoid pb-5">
            <h3 className="mb-1.5 text-ui font-semibold text-text">{g.title}</h3>
            <dl>
              {g.items.map(([label, keys]) => (
                <div key={label} className="flex h-8 items-center justify-between gap-3 border-t border-line text-ui">
                  <dt className="text-text-2">{label}</dt>
                  <dd className="flex shrink-0 gap-1">
                    {keys.map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
