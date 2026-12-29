// 干渉（部品の組）と、それに対する指摘・「問題なし」の対応付け。
// ファイル形式を変えないため、対応付けは指摘の本文の末尾に目印として残し、画面では隠す。
import type { Interference } from './interference';
import type { Review } from './types';

export interface Hit extends Interference {
  key: string;
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** accepted=問題なしと確認した記録、linked=直すための指摘 */
export type MarkKind = 'accepted' | 'linked';
const WORD: Record<MarkKind, string> = { accepted: '確認', linked: '指摘' };
const MARK = /\n*［干渉の(確認|指摘)：([^|］\n]+)\|([^|］\n]+)］\s*$/;

export const withMark = (body: string, key: string, kind: MarkKind) => `${stripMark(body)}\n［干渉の${WORD[kind]}：${key}］`.trimStart();
export const stripMark = (body: string) => body.replace(MARK, '');
export function readMark(body: string): { key: string; kind: MarkKind } | null {
  const m = MARK.exec(body);
  return m ? { key: pairKey(m[2], m[3]), kind: m[1] === WORD.accepted ? 'accepted' : 'linked' } : null;
}
/** 本文を書き換えても、対応付けは残す。 */
export function editBody(old: string, text: string): string {
  const m = readMark(old);
  return m ? withMark(text, m.key, m.kind) : text;
}

export interface HitStatus {
  hit: Hit;
  /** 問題なしと確認した記録 */
  accepted: Review | null;
  /** この干渉を直すための、完了していない指摘 */
  linked: Review | null;
}

export function hitStatuses(hits: Hit[], reviews: Review[]): HitStatus[] {
  const marks = reviews.flatMap((review) => {
    const m = readMark(review.body);
    return m ? [{ review, ...m }] : [];
  });
  return hits.map((hit) => ({
    hit,
    // 完了から戻した記録は、確認済みとして扱わない
    accepted: marks.find((m) => m.key === hit.key && m.kind === 'accepted' && m.review.status === 'done')?.review ?? null,
    linked: marks.find((m) => m.key === hit.key && m.kind === 'linked' && m.review.status !== 'done')?.review ?? null,
  }));
}

/** 対応が要る件数。指摘にした干渉は、指摘の側だけで数える。 */
export const openCount = (statuses: HitStatus[], reviews: Review[]) => statuses.filter((s) => !s.accepted && !s.linked).length + reviews.filter((r) => r.status !== 'done').length;
