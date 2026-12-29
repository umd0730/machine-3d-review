// マニュアルの時間割。操作ごとの長さは決まっているため、再生しなくても、全体の長さと各場面の位置が分かる。
import { CARDS } from './cards';
import type { Manual, ManualScene, Op } from './types';

/** カーソルが動く時間と、近づく・離れる時間。画面側の transition と揃える */
export const MOVE_MS = 650;
export const HOVER_MS = 300;
export const PRESS_MS = 180;
/** 操作した結果を見せる時間 */
export const SETTLE_MS = 700;
export const LOOK_MS = 1900;
export const KEY_MS = 170;
export const TYPED_MS = 450;
/** 3Dの上でドラッグする時間（向きを変える・位置をずらす） */
export const ORBIT_MS = 1600;
/** 部品をつかんで、3Dの上まで運ぶ時間と、置く前に形を見せる時間 */
export const CARRY_MS = 1500;
export const AIM_MS = 600;
export const WHEEL_MS = 1100;
/** 押すキーの名前を出しておく時間 */
export const KEYCAP_MS = 900;
/** 場面の始めに、文を読み始める時間 */
const LEAD_MS = 700;
/** 文を読む速さ。操作が短い場面でも、読み終わる前に次へ進まないようにする */
const READ_MS_PER_CHAR = 105;

export const typingMs = (op: Extract<Op, { do: 'type' }>) => (op.paste ? 0 : (op.text.length - 1) * KEY_MS);

export function opMs(op: Op): number {
  switch (op.do) {
    case 'press':
      return MOVE_MS + HOVER_MS + PRESS_MS + SETTLE_MS;
    case 'type':
      return MOVE_MS + HOVER_MS + typingMs(op) + TYPED_MS + SETTLE_MS;
    case 'drag':
      return 2 * (MOVE_MS + HOVER_MS) + PRESS_MS + SETTLE_MS;
    case 'place':
      return MOVE_MS + HOVER_MS + PRESS_MS + HOVER_MS + CARRY_MS + AIM_MS + SETTLE_MS;
    case 'orbit':
    case 'pan':
      return MOVE_MS + HOVER_MS + ORBIT_MS + SETTLE_MS;
    case 'wheel':
      return MOVE_MS + HOVER_MS + WHEEL_MS + SETTLE_MS;
    case 'escape':
      return KEYCAP_MS + SETTLE_MS;
    case 'play':
      return KEYCAP_MS + op.seconds * 1000 + SETTLE_MS;
    case 'look':
      return LOOK_MS;
    case 'wait':
      return 0;
    case 'card':
      return (CARDS[op.card][op.step].press ? MOVE_MS + HOVER_MS + PRESS_MS : 0) + LOOK_MS;
  }
}

/** カーソルの動きだけでは分からない操作の名前。ふつうのクリックと入力には付けない。 */
export function gestureOf(op: Op): string | null {
  switch (op.do) {
    case 'press':
      return op.button === 'right' ? '右クリック' : op.ctrl ? 'Ctrl を押しながらクリック' : null;
    case 'drag':
    case 'place':
    case 'orbit':
      return 'ドラッグ';
    case 'pan':
      return op.button === 'right' ? '右ドラッグ' : 'ホイールを押しながらドラッグ';
    case 'wheel':
      return 'ホイールを回す';
    case 'escape':
      return 'Esc キー';
    case 'play':
      return 'Space キー';
    default:
      return null;
  }
}

export interface TimedScene extends ManualScene {
  chapter: number;
  /** 全体の先頭からの時刻（ミリ秒） */
  start: number;
  /** 操作を始める前の間と、終わった後の間 */
  lead: number;
  tail: number;
  end: number;
  /** この場面で使う操作の名前。文と一緒に、場面の間ずっと出しておく */
  gestures: string[];
}

export interface Timeline {
  scenes: TimedScene[];
  /** 区切りの始まりの時刻 */
  chapters: { title: string; start: number }[];
  total: number;
}

export function timelineOf(manual: Manual): Timeline {
  let at = 0;
  const scenes: TimedScene[] = [];
  const chapters = manual.chapters.map((c, chapter) => {
    const start = at;
    for (const s of c.scenes) {
      const ops = s.ops.reduce((sum, op) => sum + opMs(op), 0);
      const tail = Math.max(600, s.text.length * READ_MS_PER_CHAR - LEAD_MS - ops);
      scenes.push({ ...s, chapter, start: at, lead: LEAD_MS, tail, end: at + LEAD_MS + ops + tail, gestures: [...new Set(s.ops.flatMap((op) => gestureOf(op) ?? []))] });
      at = scenes[scenes.length - 1].end;
    }
    return { title: c.title, start };
  });
  return { scenes, chapters, total: at };
}

/** その時刻に見せている場面。 */
export function sceneAt({ scenes }: Timeline, ms: number): number {
  const i = scenes.findIndex((s) => ms < s.end);
  return i < 0 ? scenes.length - 1 : i;
}
