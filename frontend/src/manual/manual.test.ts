// 動画マニュアルのシナリオ整合性・座標計算・右クリック自動選択の単体テスト。
import { describe, expect, it, vi } from 'vitest';
import { createNode } from '../domain/factory';
import { createSampleProject } from '../domain/sample';
import { useDocument } from '../store/documentStore';
import { activeStepIndex, clampCursorPoint, computeCameraZoom, computeCursorState, fitZoomRect, toOverlayRect } from './choreography';
import { resolveManualForTreeNode, resolveManualFromContext, type ManualContextInfo } from './resolveManual';
import { MANUAL_SCENARIOS } from './scenarios';
import { STAGE_H, STAGE_W, type ManualCue, type ManualStageApi } from './types';

const baseCtx: ManualContextInfo = {
  mode: 'model',
  tool: 'select',
  aiOpen: false,
  modelPanel: 'tree',
  pickPlaceOpen: false,
  teachPointId: null,
  selectionNodes: [],
  rightClickedNode: null,
};

function makeFakeStage(): ManualStageApi {
  const noop = vi.fn();
  return {
    ready: true,
    setTheme: noop,
    registerProceduralAsset: noop,
    loadFixture: (doc) => {
      useDocument.getState().load(structuredClone(doc), { filePath: null, workspaceId: 'test', markSaved: true });
    },
    rectOf: () => [100, 100, 80, 32],
    project3D: () => [500, 360],
    partScreenRect: () => [450, 310, 100, 100],
    click: noop,
    contextMenu: noop,
    clickMenuItem: noop,
    setInput: noop,
    focusInput: noop,
    typeInput: noop,
    flush: (fn) => fn(),
    doc: useDocument,
    ui: {
      getState: () => ({
        selection: [],
        setPlaying: noop,
        setTime: noop,
        select: noop,
        selectAction: noop,
        selectReview: noop,
        selectHit: noop,
        setCommentDraft: noop,
        setMateFrom: noop,
        setTeachPoint: noop,
        setPickPlaceOpen: noop,
        setAiOpen: noop,
        setModelPanel: noop,
        setLeftOpen: noop,
        setRightOpen: noop,
        setTool: noop,
        setExpanded: noop,
        setMode: noop,
      }),
    } as unknown as ManualStageApi['ui'],
    ai: { getState: () => ({ open: noop, setMethod: noop, setNote: noop }) } as unknown as ManualStageApi['ai'],
    compare: { getState: () => ({ reset: noop }) } as unknown as ManualStageApi['compare'],
    cadTransfer: { setState: noop } as unknown as ManualStageApi['cadTransfer'],
    check: { getState: () => ({ hits: [] }), setState: noop } as unknown as ManualStageApi['check'],
    assets: { setState: noop } as unknown as ManualStageApi['assets'],
    contacts: { getState: () => ({ list: [] }) } as unknown as ManualStageApi['contacts'],
    cam: { preset: noop, set: noop, get: () => null, fit: () => ({ ignored: 0, size: [0, 0, 0] }), frame: () => null },
    ops: {
      addNode: noop,
      updateNode: noop,
      moveNodes: noop,
      groupSelection: noop,
      closeGap: noop,
      refreshContacts: noop,
      transferToCad: noop,
      addAction: noop,
      updateAction: noop,
      selectStep: noop,
      createPickPlace: noop,
      showHit: noop,
      addReview: noop,
      prepareAiResult: noop,
      applyAiResult: noop,
      createBranch: noop,
    },
  };
}

describe('動画マニュアル シナリオ定義', () => {
  it('11本のシナリオIDが重複せず、ステップ見出しがすべて14文字以内である', () => {
    expect(MANUAL_SCENARIOS).toHaveLength(11);
    const ids = new Set(MANUAL_SCENARIOS.map((s) => s.id));
    expect(ids.size).toBe(11);

    for (const sc of MANUAL_SCENARIOS) {
      expect(sc.duration, sc.id).toBeGreaterThanOrEqual(7.5);
      expect(sc.steps.length, sc.id).toBeGreaterThanOrEqual(3);
      let prevAt = -1;
      for (const step of sc.steps) {
        expect(step.at, `${sc.id}:${step.chip}`).toBeGreaterThanOrEqual(0);
        expect(step.at, `${sc.id}:${step.chip}`).toBeGreaterThan(prevAt);
        expect(step.at, `${sc.id}:${step.chip}`).toBeLessThan(sc.duration);
        expect([...step.label].length, `${sc.id}:${step.label}`).toBeLessThanOrEqual(14);
        prevAt = step.at;
      }
      let prevEv = -1;
      for (const ev of sc.events) {
        expect(ev.at, `${sc.id} event`).toBeGreaterThanOrEqual(prevEv);
        expect(ev.at, `${sc.id} event`).toBeLessThanOrEqual(sc.duration);
        prevEv = ev.at;
      }
    }
  });

  it('全11シナリオの先頭キューは1.0×の導入オーバービューを持ち、AI連携には外部AI作業カードが含まれる', () => {
    for (const sc of MANUAL_SCENARIOS) {
      const first = sc.cues[0];
      expect(first, sc.id).toBeDefined();
      expect(first.from, sc.id).toBe(0);
      expect(first.zoom, sc.id).toBeUndefined();
      expect(first.sceneCard, sc.id).toBeDefined();
    }
    const ai = MANUAL_SCENARIOS.find((s) => s.id === 'ai-assist')!;
    expect(ai.cues.some((c) => c.sceneCard?.kind === 'external-ai')).toBe(true);
  });

  it('全シナリオの setup・events・onFrame がエラーなく実行できる', () => {
    const stage = makeFakeStage();
    for (const sc of MANUAL_SCENARIOS) {
      expect(() => {
        sc.setup(stage);
        for (const ev of sc.events) ev.run(stage);
        sc.onFrame?.(stage, 0);
        sc.onFrame?.(stage, sc.duration * 0.5);
        sc.onFrame?.(stage, sc.duration);
      }, sc.id).not.toThrow();
    }
    // 後片付け
    useDocument.getState().load(createSampleProject(), { filePath: null, workspaceId: '', markSaved: true });
  });
});

describe('カメラズームと座標変換', () => {
  it('ステージ外が見えないようにズーム位置をクランプする', () => {
    const leftEdge = fitZoomRect(1.5, 0, 0);
    expect(leftEdge.tx).toBe(0);
    expect(leftEdge.ty).toBe(0);

    const rightEdge = fitZoomRect(1.5, STAGE_W, STAGE_H);
    expect(rightEdge.tx).toBeCloseTo(STAGE_W * (1 - 1.5));
    expect(rightEdge.ty).toBeCloseTo(STAGE_H * (1 - 1.5));
  });

  it('prefers-reduced-motion のときはズーム倍率1を維持する', () => {
    const cues: ManualCue[] = [{ from: 0, to: 10, zoom: { scale: 1.8, focus: { kind: 'point', x: 1000, y: 500 } } }];
    const z = computeCameraZoom(5, cues, () => ({ x: 980, y: 480, w: 40, h: 40, cx: 1000, cy: 500 }), true);
    expect(z).toEqual({ z: 1, tx: 0, ty: 0 });
  });

  it('ズーム座標からオーバーレイ座標へ正確に変換できる', () => {
    const z = { z: 1.5, tx: -300, ty: -100 };
    const ov = toOverlayRect({ x: 400, y: 200, w: 100, h: 40, cx: 450, cy: 220 }, z);
    expect(ov.x).toBe(300);
    expect(ov.y).toBe(200);
    expect(ov.w).toBe(150);
    expect(ov.h).toBe(60);
  });

  it('clampCursorPoint が四隅のカーソル座標をステージ安全領域内に収める', () => {
    const tl = clampCursorPoint(-20, -15);
    expect(tl.x).toBeGreaterThanOrEqual(18);
    expect(tl.y).toBeGreaterThanOrEqual(14);

    const br = clampCursorPoint(STAGE_W + 40, STAGE_H + 40);
    expect(br.x).toBeLessThanOrEqual(STAGE_W - 56);
    expect(br.y).toBeLessThanOrEqual(STAGE_H - 60);

    const mid = clampCursorPoint(640, 360);
    expect(mid).toEqual({ x: 640, y: 360 });
  });

  it('連続するズームキュー間では倍率1.0へ戻らず直接パンする', () => {
    const cues: ManualCue[] = [
      { from: 0, to: 3, zoom: { scale: 1.5, focus: { kind: 'point', x: 200, y: 200 } } },
      { from: 3, to: 6, zoom: { scale: 1.5, focus: { kind: 'point', x: 1000, y: 500 } } },
    ];
    const zBoundary = computeCameraZoom(3.01, cues, (s) => {
      if (s.kind === 'point') return { x: s.x, y: s.y, w: 0, h: 0, cx: s.x, cy: s.y };
      return null;
    });
    expect(zBoundary.z).toBeCloseTo(1.5, 2);
  });

  it('カーソルは自然な速度（0.36〜0.56秒）で目標座標へ到達しクリック前にホバー余裕を持つ', () => {
    const cues: ManualCue[] = [
      { from: 0, to: 3, cursor: { to: { kind: 'point', x: 640, y: 360 }, clickAt: 2.2 } },
    ];
    const resolve = (s: { kind: string; x?: number; y?: number }) =>
      s.kind === 'point' ? { x: s.x ?? 0, y: s.y ?? 0, w: 0, h: 0, cx: s.x ?? 0, cy: s.y ?? 0 } : null;
    const mid = computeCursorState(0.25, cues, resolve, { z: 1, tx: 0, ty: 0 });
    expect(mid).not.toBeNull();
    expect(Math.hypot(mid!.x - 640, mid!.y - 360)).toBeGreaterThan(20);

    const arrived = computeCursorState(0.6, cues, resolve, { z: 1, tx: 0, ty: 0 });
    expect(arrived).not.toBeNull();
    expect(Math.hypot(arrived!.x - 640, arrived!.y - 360)).toBeLessThan(2);
    expect(arrived!.pressed).toBe(false);
  });

  it('activeStepIndex が時刻に対応するステップ番号を返す', () => {
    const steps = [
      { at: 0, chip: '1', label: 'a' },
      { at: 4, chip: '2', label: 'b' },
      { at: 8, chip: '3', label: 'c' },
    ];
    expect(activeStepIndex(steps, 0)).toBe(0);
    expect(activeStepIndex(steps, 3.9)).toBe(0);
    expect(activeStepIndex(steps, 4)).toBe(1);
    expect(activeStepIndex(steps, 9)).toBe(2);
  });
});

describe('右クリック場所からのマニュアル自動選択', () => {
  // vitest は node 環境のため、最小限の DOM クラスを補って判定関数を単体検証する
  function withFakeDom(fn: (make: (tag: string, attrs?: Record<string, string>) => Element) => void) {
    class FakeElement {
      tagName: string;
      type = '';
      isContentEditable = false;
      attrs = new Map<string, string>();
      parentElement: FakeElement | null = null;
      constructor(tag: string, attrs: Record<string, string> = {}) {
        this.tagName = tag.toUpperCase();
        for (const [k, v] of Object.entries(attrs)) {
          if (k === 'type') this.type = v;
          else this.attrs.set(k, v);
        }
      }
      getAttribute(name: string) {
        return this.attrs.get(name) ?? null;
      }
      closest(selector: string) {
        const m = selector.match(/^\[data-testid="(.+)"\]$/);
        if (m && this.getAttribute('data-testid') === m[1]) return this;
        let cur: FakeElement | null = this.parentElement;
        while (cur) {
          if (m && cur.getAttribute('data-testid') === m[1]) return cur;
          cur = cur.parentElement;
        }
        return null;
      }
      appendChild(child: FakeElement) {
        child.parentElement = this;
      }
    }
    class FakeHTMLElement extends FakeElement {}
    class FakeHTMLInputElement extends FakeHTMLElement {}
    class FakeHTMLTextAreaElement extends FakeHTMLElement {}

    const g = globalThis as Record<string, unknown>;
    const prev = {
      Element: g.Element,
      HTMLElement: g.HTMLElement,
      HTMLInputElement: g.HTMLInputElement,
      HTMLTextAreaElement: g.HTMLTextAreaElement,
    };
    g.Element = FakeElement;
    g.HTMLElement = FakeHTMLElement;
    g.HTMLInputElement = FakeHTMLInputElement;
    g.HTMLTextAreaElement = FakeHTMLTextAreaElement;
    try {
      fn((tag, attrs) => {
        const t = tag.toLowerCase();
        if (t === 'input') return new FakeHTMLInputElement(t, attrs) as unknown as Element;
        if (t === 'textarea') return new FakeHTMLTextAreaElement(t, attrs) as unknown as Element;
        return new FakeHTMLElement(t, attrs) as unknown as Element;
      });
    } finally {
      Object.assign(g, prev);
    }
  }

  it('ツリー部品の種類に応じて適切なマニュアルを選ぶ', () => {
    expect(resolveManualForTreeNode(createNode('robotArm'))).toBe('robot-pick-place');
    expect(resolveManualForTreeNode(createNode('importPart'))).toBe('cad-transfer');
    expect(resolveManualForTreeNode(createNode('box'))).toBe('tree-and-lock');
  });

  it('テキスト入力欄では標準メニューを妨げないよう null を返す', () => {
    withFakeDom((make) => {
      expect(resolveManualFromContext(make('input', { type: 'text' }), baseCtx)).toBeNull();
      expect(resolveManualFromContext(make('textarea'), baseCtx)).toBeNull();
      // range スライダーは標準コピペ不要なのでマニュアル判定対象になる
      expect(resolveManualFromContext(make('input', { type: 'range' }), { ...baseCtx, mode: 'motion' })).toBe('motion-cycle');
    });
  });

  it('data-manual や data-testid に応じて自動選択する', () => {
    withFakeDom((make) => {
      const parent = make('div', { 'data-manual': 'close-gap' });
      const child = make('div');
      parent.appendChild(child);
      expect(resolveManualFromContext(child, baseCtx)).toBe('close-gap');

      expect(resolveManualFromContext(make('div', { 'data-testid': 'carry-section' }), baseCtx)).toBe('carry-work');
      expect(resolveManualFromContext(make('div', { 'data-testid': 'review-list' }), baseCtx)).toBe('review-and-pin');
      expect(resolveManualFromContext(make('div', { 'data-testid': 'ai-step-1' }), baseCtx)).toBe('ai-assist');
      expect(resolveManualFromContext(make('div', { 'data-testid': 'proposal-menu' }), baseCtx)).toBe('proposal-compare');
    });
  });

  it('3Dビュー上ではツールや右クリック対象部品によって切り替える', () => {
    withFakeDom((make) => {
      const vp = make('div', { 'data-testid': 'viewport' });
      expect(resolveManualFromContext(vp, baseCtx)).toBe('view-3d');
      expect(resolveManualFromContext(vp, { ...baseCtx, tool: 'mate' })).toBe('close-gap');
      expect(resolveManualFromContext(vp, { ...baseCtx, tool: 'comment' })).toBe('review-and-pin');
      expect(resolveManualFromContext(vp, { ...baseCtx, rightClickedNode: createNode('robotArm') })).toBe('robot-pick-place');
      expect(resolveManualFromContext(vp, { ...baseCtx, rightClickedNode: createNode('importPart') })).toBe('cad-transfer');
    });
  });
});
