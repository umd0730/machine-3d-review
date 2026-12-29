// マニュアルの内容の決まりと、右クリックした場所からの選び方の確認。再生そのものは e2e/manual.spec.ts で確かめる。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createNode } from '../domain/factory';
import { computeSchedule } from '../domain/schedule';
import { CARDS } from './cards';
import { MANUAL_GROUPS, MANUALS, manualOf } from './manuals';
import { resolveManual, topicOfNode, type ManualContext } from './resolveManual';
import { transferUnit } from './starts';
import { sceneAt, timelineOf } from './timeline';
import type { Manual } from './types';

const scenesOf = (m: Manual) => m.chapters.flatMap((c) => c.scenes);

describe('マニュアルの内容', () => {
  it('10本あり、どの区切りにも題名と場面、どの場面にも文と操作がある', () => {
    expect(new Set(MANUALS.map((m) => m.id)).size).toBe(10);
    for (const m of MANUALS) {
      expect(m.chapters.length, m.id).toBeGreaterThanOrEqual(2);
      expect(new Set(m.chapters.map((c) => c.title)).size, m.id).toBe(m.chapters.length);
      expect(new Set(scenesOf(m).map((s) => s.text)).size, m.id).toBe(scenesOf(m).length);
      for (const c of m.chapters) {
        expect(c.title && c.scenes.length, `${m.id} ${c.title}`).toBeTruthy();
        for (const s of c.scenes) expect(s.text && s.ops.length, `${m.id} ${s.text}`).toBeTruthy();
      }
    }
  });

  it('一覧では、どのマニュアルもちょうど1つのグループに入る', () => {
    expect(MANUAL_GROUPS.flatMap((g) => g.ids).sort()).toEqual(MANUALS.map((m) => m.id).sort());
  });

  it('文は短く、宣伝のような言い回しや飾りの記号を使わない', () => {
    const texts = MANUALS.flatMap((m) => [m.title, ...MANUAL_GROUPS.map((g) => g.title), ...m.chapters.map((c) => c.title), ...scenesOf(m).map((s) => s.text)]);
    for (const t of texts) {
      expect(t).not.toMatch(/[！!★✨→●【】]|ピタッ|サクッ|だけで完了|作り直しゼロ|一発|簡単|スムーズ|ポイント|メリット|ゴール|しましょう|できちゃ|版|正本/);
      // 操作を見ながら読むため、1枚は60文字・2文まで
      expect(t.length, t).toBeLessThanOrEqual(60);
      expect(t.split('。').filter(Boolean).length, t).toBeLessThanOrEqual(2);
    }
  });

  it('文に書いた時間は、始まりの装置で実際に出る値と同じ', () => {
    const time = (speed: number) => `${computeSchedule(transferUnit(speed)).cycleTime.toFixed(2)}秒`;
    const texts = manualOf('basics').chapters[2].scenes.map((s) => s.text).join('');
    expect(texts).toContain(time(400));
    expect(texts).toContain(time(800));
  });

  it('アプリの外を見せる絵は、アプリの操作と同じ場面に入れず、絵の手順にあるものだけを使う', () => {
    for (const s of MANUALS.flatMap(scenesOf)) {
      const cards = s.ops.flatMap((op) => (op.do === 'card' ? [op] : []));
      expect([0, s.ops.length], s.text).toContain(cards.length);
      for (const op of cards) expect(CARDS[op.card][op.step], `${op.card} ${op.step}`).toBeDefined();
    }
  });

  it('装置の動きを再生する場面では、ほかの操作をしない（文が動く部品を隠さないように、再生に合わせて位置を決めるため）', () => {
    for (const s of MANUALS.flatMap(scenesOf)) if (s.ops.some((op) => op.do === 'play')) expect(s.ops.length, s.text).toBe(1);
  });

  it('動作作成の画面から始めるのは、動きを作る・変えるマニュアルだけ', () => {
    expect(MANUALS.filter((m) => m.start().mode === 'motion').map((m) => m.id)).toEqual(['push', 'robot', 'compare']);
  });
});

describe('マニュアルの時間割', () => {
  it.each(MANUALS.map((m) => [m.id, m] as const))('%s は、場面がすき間なく並び、文を読む時間がある', (_, m) => {
    const { scenes, chapters, total } = timelineOf(m);
    expect(scenes[0].start).toBe(0);
    scenes.forEach((s, i) => expect(s.end, s.text).toBe(scenes[i + 1]?.start ?? total));
    chapters.forEach((c, i) => expect(c.start).toBe(scenes.find((s) => s.chapter === i)!.start));
    // 1秒に10文字より速く読ませない
    for (const s of scenes) expect(s.end - s.start, s.text).toBeGreaterThanOrEqual(s.text.length * 100);
  });

  it('時刻から場面を選ぶ。切れ目は次の場面、終わりは最後の場面にする', () => {
    const t = timelineOf(manualOf('basics'));
    expect(sceneAt(t, 0)).toBe(0);
    expect(sceneAt(t, t.scenes[1].start - 1)).toBe(0);
    expect(sceneAt(t, t.scenes[1].start)).toBe(1);
    expect(sceneAt(t, t.total)).toBe(t.scenes.length - 1);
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

  it('基本マニュアルは、その場所に合う区切りから始める', () => {
    const title = (testId: string) => manualOf('basics').chapters[resolveManual(at(testId), ctx)?.chapter ?? 0].title;
    expect(title('fit-all')).toBe('向きを変えて見る');
    expect(title('step-1')).toBe('コンベアを動かし、1.5秒に収める');
    expect(title('cycle-judge')).toBe('コンベアを動かし、1.5秒に収める');
    expect(title('add-frame')).toBe('架台・コンベア・箱を置く');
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
    expect(resolveManual(el, ctx)).toEqual({ id: 'basics', chapter: 1 });
    expect(resolveManual(el, { ...ctx, node: robot })?.id).toBe('robot');
    expect(resolveManual(el, { ...ctx, mode: 'review', node })?.id).toBe('review');
    expect(resolveManual(el, { ...ctx, tool: 'mate', node })?.id).toBe('attach');
    expect(topicOfNode(node).id).toBe('organize');
  });
});
