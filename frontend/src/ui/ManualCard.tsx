// 動画マニュアルで、アプリの外で行うことを見せる絵。AI連携の流れと、外部のAIの画面の例。寸法は manual/cards.ts と揃える。
// アプリの画面ではなく絵なので、文字の大きさ・行間は共通の役割を使わず、枠の寸法に合わせて直接書く。
import { ArrowUp20Filled, Checkmark20Filled, Copy20Regular, Sparkle20Filled } from '@fluentui/react-icons';
import type { CSSProperties, ReactNode } from 'react';
import { CARD, CHAT } from '../manual/cards';
import type { Mark } from '../manual/player';
import { AI_ANSWER } from '../manual/starts';
import { STAGE_H, STAGE_W, type StageRect } from '../manual/types';

const GREEN = '#12624b';
const BLUE = '#3451b2';
const at = (r: StageRect): CSSProperties => ({ position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h });

/** 流れの中の1つの手順。今の説明に当たるものだけを濃くする */
function Task({ no, on, color, children }: { no: number; on: boolean; color: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border-2 bg-white px-4 py-3.5 transition-[border-color,opacity] duration-300" style={{ borderColor: on ? color : 'rgb(24 24 27 / 0.12)', opacity: on ? 1 : 0.45 }}>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[19px] font-bold text-white" style={{ background: color }}>
        {no}
      </span>
      <span className="text-[20px] font-semibold leading-[1.375] text-[#18181b]">{children}</span>
    </div>
  );
}

function Side({ x, color, icon, name, note, children }: { x: number; color: string; icon: ReactNode; name: string; note: string; children: ReactNode }) {
  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border-2 bg-[#f7f7f8]" style={{ ...at({ x, y: 36, w: 384, h: 468 }), borderColor: color }}>
      <header className="flex h-[76px] shrink-0 items-center gap-3 px-5 text-white" style={{ background: color }}>
        {icon}
        <span>
          <span className="block text-[22px] font-bold leading-[1.25]">{name}</span>
          <span className="block text-[15px] leading-[1.375]">{note}</span>
        </span>
      </header>
      <div className="relative flex flex-1 flex-col justify-between px-4 py-6">{children}</div>
    </section>
  );
}

/** 2つの画面の間で、利用者がコピーして渡すもの */
function Pass({ y, back, on, color, children }: { y: number; back?: boolean; on: boolean; color: string; children: ReactNode }) {
  return (
    <div className="text-center transition-opacity duration-300" style={{ ...at({ x: 428, y, w: 184, h: 100 }), opacity: on ? 1 : 0.3 }}>
      <div className="text-[22px] font-bold" style={{ color }}>
        {children}
      </div>
      <svg width="184" height="24" viewBox="0 0 184 24" className="block" style={{ transform: back ? 'scaleX(-1)' : undefined }}>
        <path d="M10 12H158" stroke={color} strokeWidth="6" strokeLinecap="round" />
        <path d="M154 2 174 12 154 22z" fill={color} stroke={color} strokeWidth="3" strokeLinejoin="round" />
      </svg>
      <div className="mt-1 text-[16px] font-medium text-[#3f3f46]">コピーして貼り付け</div>
    </div>
  );
}

function Flow({ step }: { step: number }) {
  const on = (...steps: number[]) => step === 0 || steps.includes(step);
  return (
    <>
      <Side x={36} color={GREEN} icon={<img src="/appicon.svg" alt="" className="h-10 w-10" />} name="Machine Review" note="このアプリ">
        <Task no={1} on={on(1)} color={GREEN}>
          AIに頼むことを選び、指示をコピーする
        </Task>
        <Task no={3} on={on(3)} color={GREEN}>
          回答を貼り付け、変更内容を確かめて反映する
        </Task>
      </Side>
      <Pass y={150} on={on(2, 4)} color={GREEN}>
        指示
      </Pass>
      <Pass y={376} back on={on(3, 4)} color={BLUE}>
        回答
      </Pass>
      <Side x={620} color={BLUE} icon={<Sparkle20Filled className="h-9 w-9" />} name="外部のAI" note="Copilotなど">
        <div className="absolute inset-x-4 top-1/2 -translate-y-1/2">
          <Task no={2} on={on(2)} color={BLUE}>
            指示を貼り付けて送り、返ってきた回答をコピーする
          </Task>
        </div>
      </Side>
    </>
  );
}

const PROMPT = '# 依頼\n産業用設備の3Dモデルと動作を、下の指摘に沿って修正してください。…';
const [ANSWER, , JSON_TEXT] = AI_ANSWER.split('\n');

function Chat({ step }: { step: number }) {
  return (
    <>
      <header className="flex h-[52px] items-center gap-2.5 px-5 text-[18px] font-bold text-white" style={{ background: BLUE }}>
        <Sparkle20Filled />
        外部のAI（Copilotなど）の画面の例
      </header>
      {step >= 2 ? (
        <div className="absolute right-9 top-[72px] w-[560px] whitespace-pre-line rounded-2xl bg-[#e3e9fb] px-5 py-3 text-[17px] leading-[1.625] text-[#18181b]">{PROMPT}</div>
      ) : (
        <div className="absolute inset-x-0 top-[190px] text-center text-[20px] text-[#71717a]">AIに頼むことを入力してください</div>
      )}
      {step >= 3 ? (
        <div className="absolute left-9 top-[196px] h-[190px] w-[760px] rounded-2xl border border-[#18181b]/15 bg-[#f7f7f8] px-6 py-3.5 text-[17px] leading-[1.625] text-[#18181b]">
          {ANSWER}
          <div className="mt-2 line-clamp-3 rounded-lg bg-white px-3 py-2 font-mono text-[14px] leading-[1.375] text-[#3f3f46] [overflow-wrap:anywhere]">{JSON_TEXT}</div>
          <span className="flex items-center justify-center gap-1.5 rounded-lg border border-[#18181b]/20 bg-white text-[15px] font-semibold" style={{ ...at({ ...CHAT.copy, x: CHAT.copy.x - 37, y: CHAT.copy.y - 197 }), color: step >= 4 ? GREEN : undefined }}>
            {step >= 4 ? <Checkmark20Filled /> : <Copy20Regular />}
            {step >= 4 ? 'コピー済み' : 'コピー'}
          </span>
        </div>
      ) : null}
      <div className="whitespace-pre-line rounded-2xl border-2 border-[#18181b]/20 bg-white py-2.5 pl-5 pr-20 text-[17px] leading-[1.625]" style={at(CHAT.input)}>
        {step === 1 ? <span className="line-clamp-2 text-[#18181b]">{PROMPT}</span> : <span className="text-[#71717a]">メッセージを入力</span>}
      </div>
      <span className="grid place-items-center rounded-full text-white" style={{ ...at(CHAT.send), background: step === 1 ? BLUE : '#a1a1aa' }}>
        <ArrowUp20Filled />
      </span>
    </>
  );
}

/** アプリの画面を暗くし、その手前に絵を出す。アプリの操作ではないことが分かるようにする。 */
export function ManualCard({ card }: { card: NonNullable<Mark['card']> }) {
  return (
    <div data-testid="manual-card" data-card={card.name} data-step={card.step} className="absolute left-0 top-0 bg-[#18181b]/45" style={{ width: STAGE_W, height: STAGE_H }}>
      <div className="absolute overflow-hidden rounded-2xl bg-white shadow-[0_24px_70px_rgb(24_24_27/0.35)]" style={{ left: CARD.x, top: CARD.y, width: CARD.w, height: CARD.h }}>
        {card.name === 'ai-flow' ? <Flow step={card.step} /> : <Chat step={card.step} />}
      </div>
    </div>
  );
}
