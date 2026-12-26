// マニュアルの内容の決まりと、右クリックした場所からの選び方の確認。再生そのものは e2e/manual.spec.ts で確かめる。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createNode } from '../domain/factory';
import { computeSchedule } from '../domain/schedule';
import { MANUALS, manualOf } from './manuals';
import { resolveManual, topicOfNode, type ManualContext } from './resolveManual';
import { transferUnit } from './starts';

const texts = MANUALS.flatMap((m) => [m.title, ...m.steps.flatMap((s) => [s.title, s.text])]);

describe('マニュアルの内容', () => {
  it('10本あり、どの手順にも題名・文・操作がある', () => {
    expect(new Set(MANUALS.map((m) => m.id)).size).toBe(10);
    for (const m of MANUALS) {
      expect(m.steps.length, m.id).toBeGreaterThanOrEqual(3);
      for (const s of m.steps) expect([s.title, s.text, s.ops.length].every(Boolean), `${m.id} ${s.title}`).toBe(true);
      expect(new Set(m.steps.map((s) => s.title)).size, m.id).toBe(m.steps.length);
    }
  });

  it('文は短く、宣伝のような言い回しや飾りの記号を使わない', () => {
    for (const t of texts) expect(t).not.toMatch(/[！!★✨→●【】]|ピタッ|サクッ|だけで完了|作り直しゼロ|一発|簡単|スムーズ|ポイント|メリット|ゴール|しましょう|できちゃ|版|正本/);
    for (const m of MANUALS) for (const s of m.steps) expect(s.text.length, `${m.id} ${s.title}`).toBeLessThanOrEqual(100);
  });

  it('文に書いた数字は、始まりの装置で実際に出る値と同じ', () => {
    const time = (speed: number) => computeSchedule(transferUnit(speed)).cycleTime.toFixed(2);
    const [, , , , , target, faster] = manualOf('basics').steps;
    expect(target.text).toContain(`${time(400)}秒`);
    expect(faster.text).toContain(`${time(800)}秒`);
  });
});

describe('右クリックした場所のマニュアル', () => {
  const ctx: ManualContext = { mode: 'model', tool: 'select', aiOpen: false, modelPanel: 'tree', pickPlaceOpen: false, teachPointId: null, selected: [], node: null };

  // 単体テストには DOM がないため、選び方に使う分だけを代わりに用意する
  class FakeElement {
    constructor(
      readonly testId: string | null,
      readonly parentElement: FakeElement | null = null,
      readonly type = '',
    ) {}
    getAttribute = () => this.testId;
    closest = (selector: string): FakeElement | null => (selector === `[data-testid="${this.testId}"]` ? this : (this.parentElement?.closest(selector) ?? null));
  }
  class FakeInput extends FakeElement {}
  class FakeTextArea extends FakeElement {}
  beforeAll(() => {
    for (const [name, value] of Object.entries({ Element: FakeElement, HTMLElement: FakeElement, HTMLInputElement: FakeInput, HTMLTextAreaElement: FakeTextArea })) vi.stubGlobal(name, value);
  });
  afterAll(() => void vi.unstubAllGlobals());
  const at = (testId: string, Inner = FakeElement, type = '') => new Inner(null, new FakeElement(testId), type) as unknown as Element;

  it.each([
    ['contacts', 'attach'],
    ['contact--z', 'attach'],
    ['carry-section', 'push'],
    ['pp-work', 'robot'],
    ['import-cad', 'cad'],
    ['ai-dock', 'ai'],
    ['proposal-menu', 'compare'],
    ['hit-item', 'review'],
    ['review-list', 'review'],
    ['save', 'save'],
    ['step-1', 'basics'],
    ['add-frame', 'basics'],
  ])('%s では %s を選ぶ', (testId, id) => expect(resolveManual(at(testId), ctx)?.id).toBe(id));

  it('基本マニュアルは、その場所に合う手順から始める', () => {
    const title = (testId: string) => manualOf('basics').steps[resolveManual(at(testId), ctx)?.step ?? 0].title;
    expect(title('fit-all')).toBe('向きを変えて見る');
    expect(title('step-1')).toBe('コンベアを動かす');
    expect(title('cycle-judge')).toBe('目標の時間と比べる');
    expect(title('add-frame')).toBe('架台を置く');
  });

  it('文字の入力欄では、標準のメニューに任せる', () => {
    expect(resolveManual(at('review-list', FakeInput, 'text'), ctx)).toBeNull();
    expect(resolveManual(at('review-list', FakeTextArea), ctx)).toBeNull();
    expect(resolveManual(at('review-list', FakeInput, 'checkbox'), ctx)?.id).toBe('review');
  });

  it('3Dでは、押した部品と作業の段で決める', () => {
    const el = at('viewport');
    const node = createNode('box', { id: 'b' });
    const robot = createNode('robotArm', { id: 'r' });
    expect(resolveManual(el, ctx)).toEqual({ id: 'basics', step: 3 });
    expect(resolveManual(el, { ...ctx, node: robot })?.id).toBe('robot');
    expect(resolveManual(el, { ...ctx, mode: 'review', node })?.id).toBe('review');
    expect(resolveManual(el, { ...ctx, tool: 'mate', node })?.id).toBe('attach');
    expect(topicOfNode(node).id).toBe('organize');
  });
});
