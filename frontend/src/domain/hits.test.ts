import { describe, expect, it } from 'vitest';
import { editBody, hitStatuses, openCount, pairKey, readMark, stripMark, withMark, type Hit } from './hits';
import { createSampleProject } from './sample';
import type { Review } from './types';

const hit = (a: string, b: string): Hit => ({ a, b, key: pairKey(a, b), periods: [{ from: 1, to: 2 }], firstTime: 1, point: [0, 0, 0] });
const review = (id: string, body: string, status: Review['status']): Review => ({ ...createSampleProject().reviews[0], id, body, status });

describe('干渉と指摘の対応付け', () => {
  it('本文の目印は画面に出さず、本文を書き換えても残る', () => {
    const body = withMark('シュートを下げる', 'n1|n2', 'linked');
    expect(stripMark(body)).toBe('シュートを下げる');
    expect(readMark(editBody(body, '別の直し方'))).toEqual({ key: 'n1|n2', kind: 'linked' });
    expect(stripMark(editBody(body, '別の直し方'))).toBe('別の直し方');
    expect(readMark(withMark('', 'n1|n2', 'accepted'))).toEqual({ key: 'n1|n2', kind: 'accepted' });
    expect(readMark('利用者の書いた［干渉］の話')).toBeNull();
  });

  it('問題なしは要対応から外し、指摘にした干渉は二重に数えない', () => {
    const hits = [hit('a', 'b'), hit('c', 'a'), hit('d', 'e')];
    const reviews = [review('r1', withMark('確認', 'b|a', 'accepted'), 'done'), review('r2', withMark('直す', 'a|c', 'linked'), 'open')];
    const st = hitStatuses(hits, reviews);
    expect(st.map((s) => [s.accepted?.id, s.linked?.id])).toEqual([['r1', undefined], [undefined, 'r2'], [undefined, undefined]]);
    expect(openCount(st, reviews)).toBe(2);
  });

  it('問題なしの記録を未完了へ戻すか、直した指摘を完了にしても干渉が残れば、要対応に戻る', () => {
    const hits = [hit('a', 'b')];
    for (const r of [review('r1', withMark('確認', 'a|b', 'accepted'), 'open'), review('r1', withMark('直す', 'a|b', 'linked'), 'done')]) {
      expect(hitStatuses(hits, [r])[0]).toMatchObject({ accepted: null, linked: null });
      expect(openCount(hitStatuses(hits, [r]), [r])).toBeGreaterThan(0);
    }
  });
});
