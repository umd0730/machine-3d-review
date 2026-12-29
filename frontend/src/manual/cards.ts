// アプリの外で行うことを見せる絵の寸法と手順。見た目は ui/ManualCard.tsx が描く。
import type { CardName, StageRect } from './types';

/** 絵を出す範囲（再生画面の座標）。下に、説明文を出すすき間を残す */
export const CARD: StageRect = { x: 280, y: 76, w: 1040, h: 540 };

/** 絵の中の場所（絵の左上から）。カーソルと囲み枠を合わせるため、描く側と同じ値を使う */
export const CHAT = {
  input: { x: 36, y: 424, w: 968, h: 84 },
  send: { x: 936, y: 442, w: 48, h: 48 },
  copy: { x: 60, y: 334, w: 132, h: 36 },
} satisfies Record<string, StageRect>;

/** press があれば、その場所を押した後の絵になる */
export interface CardStep {
  press?: StageRect;
}

export const CARDS: Record<CardName, readonly CardStep[]> = {
  // 0：全体、1：アプリで頼むことを選ぶ、2：指示をAIへ、3：回答をアプリへ、4：2つの受け渡し
  'ai-flow': [{}, {}, {}, {}, {}],
  // 0：開いたところ、1：指示を貼り付けた、2：送った、3：回答が返ってきた、4：回答をコピーした
  'ai-chat': [{}, { press: CHAT.input }, { press: CHAT.send }, {}, { press: CHAT.copy }],
};

/** 絵の中の場所を、再生画面の座標にする。 */
export const onStage = (r: StageRect): StageRect => ({ ...r, x: r.x + CARD.x, y: r.y + CARD.y });
