// 説明文を出す位置。操作する場所の近くで、囲み枠・カーソル・画面のボタンや文字のどれにも重ならないところを選ぶ。
import type { StageRect } from './types';

export interface Place {
  x: number;
  y: number;
}
interface Size {
  w: number;
  h: number;
}

/** 操作する場所と文の間 */
const GAP = 16;
/** 画面の端との間 */
const EDGE = 12;
/** これより離れていなければ、次の文も同じ位置に出す */
const NEAR = 60;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max));
const overlap = (a: StageRect, b: StageRect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const apart = (a: StageRect, b: StageRect) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));

/** b のまわりに by の余白をとっても重なるか */
const meets = (a: StageRect, b: StageRect, by = 0) => a.x < b.x + b.w + by && b.x - by < a.x + a.w && a.y < b.y + b.h + by && b.y - by < a.y + a.h;

/** 囲み枠の太さと余白の分と、ほかのボタンや文字との間 */
const RING = 8;
const CLEAR = 4;
/** すれすれに置くと窮屈に見えるため、ほかに空きがあれば選ばない */
const TIGHT = { within: 14, cost: 60 };
const grow = (r: StageRect, by: number): StageRect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });

/** 空いているところを探す間隔 */
const STEP = 20;
/** 3Dの部品を隠すことを、どれだけ遠くへ離れるのと同じに扱うか。指す場所がない再生中は、動きを見せるため重くする */
const COVER = { beside: 90, free: 900, target: 3000 };
/** 文を出している間に、これより多くのものを隠すことになれば、別の場所へ移す（3Dの部品なら3割） */
const HELD = 0.3 * COVER.target;
/** ボタンや文字を1つ隠すごとの重さ。これ以上なら、置ける場所がなかったことになる */
const HIDE = 1e4;

export interface Around {
  /** 操作する場所。null なら、画面の下の中央の近くに出す */
  about: StageRect | null;
  /** about が3Dの部品か。大きく映ると避けきれないため、ボタンや文字を隠すよりは、部品の一部を隠す */
  solid?: boolean;
  /** カーソルの絵の範囲 */
  cursor: StageRect | null;
  /** ボタン・欄・文字と、カーソルがこれから通る道。1つも隠さない */
  ui: StageRect[];
  /** 3Dの部品。できれば隠さない */
  parts: StageRect[];
  /** この場面で後から示す3Dの部品。parts より優先して避ける */
  laterParts?: StageRect[];
  /** この場面で操作する・示す場所すべて。どれからも遠くならないようにする */
  targets?: StageRect[];
}

/** 操作する場所の近くで、画面の部品を隠さないところを選ぶ。now は今出している位置で、そのままでよければ動かさない。座標はすべて同じ単位（px）。 */
export const placeCaption = (size: Size, view: Size, around: Around, now: Place | null): Place => search(size, view, around, now).place;

/** 今の位置のままで、何も隠さないか。同じ文を出している間は、そうである限り動かさない。 */
export const staysClear = (size: Size, view: Size, around: Around, now: Place) => fits(size, view, now) && hiddenBy({ ...now, ...size }, around, 0) < HELD;

/** 幅の違う置き方のうち、先に挙げたものから順に試し、何も隠さずに置けるものを選ぶ。 */
export function fitCaption(sizes: Size[], view: Size, around: Around, now: Place | null): { index: number; place: Place } {
  let best = { index: 0, place: { x: 0, y: 0 }, cost: Infinity };
  for (const [index, size] of sizes.entries()) {
    const found = search(size, view, around, index ? null : now);
    if (found.cost < best.cost) best = { index, ...found };
    if (best.cost < HIDE) break;
  }
  return best;
}

const fits = (size: Size, view: Size, p: Place) => p.x >= EDGE && p.y >= EDGE && p.x <= Math.max(EDGE, view.w - size.w - EDGE) && p.y <= Math.max(EDGE, view.h - size.h - EDGE);
const cover = (b: StageRect, part: StageRect) => (COVER.target * overlap(b, part)) / (part.w * part.h);

/** 隠してはいけないものを隠す分。操作する場所とカーソルは、ほかの部品より重くする */
function hiddenBy(b: StageRect, { about, solid, cursor, ui }: Around, clear = CLEAR) {
  const ring = about && grow(about, Math.min(RING, CLEAR + clear));
  let cost = 0;
  if (cursor && meets(b, cursor)) cost += 1e7 + overlap(b, cursor);
  if (ring && meets(b, ring)) cost += solid ? cover(b, ring) : 1e6 + overlap(b, ring);
  for (const r of ui) if (meets(b, r, clear)) cost += HIDE + overlap(b, r);
  return cost;
}

function search(size: Size, view: Size, around: Around, now: Place | null): { place: Place; cost: number } {
  const { about, ui, parts, laterParts = [], targets = [] } = around;
  const [right, bottom] = [Math.max(EDGE, view.w - size.w - EDGE), Math.max(EDGE, view.h - size.h - EDGE)];
  const home = { x: clamp((view.w - size.w) / 2, EDGE, right), y: bottom };
  const area = size.w * size.h;
  const mid = about && { x: about.x + about.w / 2, y: about.y + about.h / 2 };

  const hides = (b: StageRect) => laterParts.reduce((sum, r) => sum + cover(b, r), hiddenBy(b, around));
  const cost = (p: Place) => {
    const b = { ...p, ...size };
    // 小さい部品は、少し重なっただけで見えなくなる
    const covered = Math.min(2, parts.reduce((sum, r) => sum + overlap(b, r) / Math.min(area, r.w * r.h), 0));
    const far = targets.reduce((sum, r) => sum + apart(b, r), 0) / (targets.length || 1);
    const tight = ui.some((r) => meets(b, r, TIGHT.within)) ? TIGHT.cost : 0;
    if (!about || !mid) return hides(b) + COVER.free * covered + Math.hypot(p.x - home.x, p.y - home.y);
    const gap = apart(b, about);
    // 近すぎるところと、横にずれたところは、ほかに空きがあれば選ばない
    return hides(b) + COVER.beside * covered + tight + 0.7 * far + Math.max(GAP, gap) + 5 * Math.max(0, GAP - gap) + 0.1 * Math.hypot(p.x + size.w / 2 - mid.x, p.y + size.h / 2 - mid.y);
  };

  const spots: Place[] = [];
  if (about) {
    const xs = [about.x + (about.w - size.w) / 2, about.x, about.x + about.w - size.w];
    const ys = [about.y + (about.h - size.h) / 2, about.y, about.y + about.h - size.h];
    spots.push(...ys.flatMap((y) => [{ x: about.x + about.w + GAP, y }, { x: about.x - GAP - size.w, y }]), ...xs.flatMap((x) => [{ x, y: about.y + about.h + GAP }, { x, y: about.y - GAP - size.h }]));
  }
  for (let y = EDGE; y <= bottom; y += STEP) for (let x = EDGE; x <= right; x += STEP) spots.push({ x, y });
  let best = home;
  let least = cost(home);
  for (const s of spots) {
    const p = { x: clamp(s.x, EDGE, right), y: clamp(s.y, EDGE, bottom) };
    const c = cost(p);
    if (c < least - 1e-6) [best, least] = [p, c];
  }
  // 少し良くなるだけなら、前の文と同じ位置に出す
  const kept = now && fits(size, view, now) ? cost(now) : Infinity;
  return now && kept <= least + NEAR ? { place: now, cost: kept } : { place: best, cost: least };
}

/** 矢印の先が向く角度。左上の角が先になる四角を回す */
const TURN = { left: -45, up: 45, right: 135, down: 225 };
/** 角の丸みに重ならないよう、端から離す長さ */
const CORNER = 20;

/** 文の枠から操作する場所を指す、小さな矢印の位置（枠の左上から）。離れているときや、重なっているときは出さない。 */
export function caretOf(card: StageRect, about: StageRect | null): (Place & { turn: number }) | null {
  if (!about || apart(card, about) > NEAR) return null;
  const [cardR, cardB, aboutR, aboutB] = [card.x + card.w, card.y + card.h, about.x + about.w, about.y + about.h];
  // 向かい合う範囲の真ん中を指す
  const y = (Math.max(card.y, about.y) + Math.min(cardB, aboutB)) / 2 - card.y;
  const x = (Math.max(card.x, about.x) + Math.min(cardR, aboutR)) / 2 - card.x;
  const beside = Math.max(card.y, about.y) < Math.min(cardB, aboutB);
  const stacked = Math.max(card.x, about.x) < Math.min(cardR, aboutR);
  if (beside && aboutR <= card.x) return { x: 0, y: clamp(y, CORNER, card.h - CORNER), turn: TURN.left };
  if (beside && about.x >= cardR) return { x: card.w, y: clamp(y, CORNER, card.h - CORNER), turn: TURN.right };
  if (stacked && aboutB <= card.y) return { x: clamp(x, CORNER, card.w - CORNER), y: 0, turn: TURN.up };
  if (stacked && about.y >= cardB) return { x: clamp(x, CORNER, card.w - CORNER), y: card.h, turn: TURN.down };
  return null;
}
