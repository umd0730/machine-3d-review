import { beforeEach, expect, it } from 'vitest';
import { rangeSelecting, useUi } from './uiStore';

const S = () => useUi.getState();

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true);
});

it('動作作成では、部品を選び直すと以前の工程の設定を閉じる', () => {
  S().selectAction('a1');
  expect(S()).toMatchObject({ rightOpen: true, selectedActionId: 'a1' });
  S().select(['pusher']);
  expect(S()).toMatchObject({ selection: ['pusher'], selectedActionId: null });
});

it('段を移ると、隠したパネルを出し直し、前の段の選択を持ち込まない', () => {
  S().setMode('review');
  S().selectHit('a|b');
  S().setLeftOpen(false);
  S().setMode('model');
  expect(S()).toMatchObject({ leftOpen: true, rightOpen: true, modelPanel: 'tree', selectedHit: null });
  S().setMode('motion');
  S().selectAction('a1');
  S().setMode('review');
  expect(S().selectedActionId).toBeNull();
});

it('指摘と干渉は、どちらか一方だけを選ぶ', () => {
  S().setMode('review');
  S().selectHit('a|b');
  // 右の一覧を閉じていても、選んだ指摘を見せる
  S().setRightOpen(false);
  S().selectReview('r1');
  expect(S()).toMatchObject({ selectedReviewId: 'r1', selectedHit: null, rightOpen: true });
  S().selectHit('a|b');
  expect(S()).toMatchObject({ selectedReviewId: null, selectedHit: 'a|b' });
});

it('レビュー中とAIのパネルを開いている間は、部品を動かすツールを使えない', () => {
  S().setMode('model');
  S().setTool('move');
  S().setMode('review');
  expect(S().tool).toBe('select');
  S().setTool('rotate');
  expect(S().tool).toBe('select');
  S().setTool('comment');
  expect(S().tool).toBe('comment');
  S().setMode('model');
  S().setTool('move');
  S().setAiOpen(true);
  expect(S().tool).toBe('select');
  S().setTool('move');
  expect(S().tool).toBe('select');
});

it('段を移るとAIへの依頼を閉じ、比較からAIを開くとレビューへ移る', () => {
  S().setAiOpen(true);
  S().setMode('model');
  expect(S().aiOpen).toBe(false);
  S().setMode('compare');
  S().setAiOpen(true);
  expect(S()).toMatchObject({ mode: 'review', aiOpen: true, time: 0 });
});

it('範囲選択のドラッグは、モデル作成の間だけ使う', () => {
  S().setMode('model');
  S().setTool('range');
  expect(rangeSelecting(S())).toBe(true);
  S().setMode('motion');
  expect(rangeSelecting(S())).toBe(false);
  S().setMode('model');
  S().setPresentation(true);
  expect(rangeSelecting(S())).toBe(false);
  S().setPresentation(false);
  S().setAiOpen(true);
  expect(S().tool).toBe('select');
});
