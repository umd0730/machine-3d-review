// 初めて起動したときに一度だけ出す、基本マニュアルの案内。
import { useEffect, useRef } from 'react';
import { useManual } from '../store/manualStore';
import { Btn } from './kit';
import { trapDialogKeys } from './primitives';

export function ManualIntro() {
  const open = useManual((s) => s.introOpen);
  return open ? <IntroBody /> : null;
}

function IntroBody() {
  const ref = useRef<HTMLDivElement>(null);
  const { closeIntro, show } = useManual.getState();
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="fixed inset-0 z-[110] grid place-items-center p-4" style={{ background: 'var(--scrim)' }} data-manual-ui>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-intro-title"
        tabIndex={-1}
        data-testid="manual-intro"
        onKeyDown={(e) => trapDialogKeys(e, ref.current, closeIntro)}
        className="animate-modal-in flex max-h-full w-[min(760px,100%)] overflow-hidden rounded-2xl border border-line-2 bg-panel-solid shadow-(--shadow) outline-none"
      >
        <img src="/manual-intro.png" alt="" draggable={false} className="w-[330px] shrink-0 border-r border-line object-cover" />
        <div className="flex min-h-[340px] flex-1 flex-col px-7 pb-6 pt-7">
          <h2 id="manual-intro-title" className="text-[21px] font-semibold text-text">
            基本マニュアル
          </h2>
          <p className="mt-2.5 text-[15px] leading-[1.85] text-text-2">架台・コンベア・箱を置いて動かし、かかる時間を目標に収めて保存するまでを、手順ごとに動画で見られます。</p>
          <div className="mt-auto flex flex-col gap-2 pt-5">
            <Btn
              kind="primary"
              testId="intro-show"
              className="!h-11 !text-[15px]"
              onClick={() => {
                closeIntro();
                show({ id: 'basics' });
              }}
            >
              基本マニュアルを見る
            </Btn>
            <Btn kind="quiet" testId="intro-skip" className="!h-10 !text-[14px]" onClick={closeIntro}>
              見ないで始める
            </Btn>
            <p className="text-center text-[13px] text-text-3">後から見るときは、右上の「使い方」を押します。</p>
          </div>
        </div>
      </div>
    </div>
  );
}
