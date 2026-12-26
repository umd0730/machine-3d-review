// 初回収録する11本の動画マニュアルのシナリオ定義。
// すべてのシナリオを「1.0× の全体導入オーバービュー（ゴール・場所）」から開始し、
// 開いたメニュー／プルダウン項目も明示的にハイライトし、人間の目で追える速度と段階入力で構成する。
import { createAction, createNode } from '../domain/factory';
import { pairKey } from '../domain/hits';
import { createEmptyProject, createSampleProject } from '../domain/sample';
import type { ProjectDoc } from '../domain/types';
import { clamp, easeInOutCubic, mix } from './choreography';
import type { ManualGroup, ManualId, ManualScenario, ProceduralPartSpec } from './types';

export const MANUAL_GROUPS: readonly ManualGroup[] = ['基本・モデル', '動作', 'レビュー・AI・比較'];

const ISO_SAMPLE = { position: [1420, -1820, 1480] as [number, number, number], target: [20, 30, 810] as [number, number, number] };
const FRAME_CAM = { position: [1280, -1580, 1340] as [number, number, number], target: [0, 0, 650] as [number, number, number] };
const CAD_CAM = { position: [1420, -1720, 1500] as [number, number, number], target: [-20, 70, 730] as [number, number, number] };
const MOTION_CAM = { position: [1260, -1540, 1320] as [number, number, number], target: [0, 20, 720] as [number, number, number] };
const CARRY_CAM = { position: [1460, -1740, 1540] as [number, number, number], target: [20, 110, 740] as [number, number, number] };
const ROBOT_CAM = { position: [1480, -1620, 1460] as [number, number, number], target: [80, 0, 820] as [number, number, number] };
const REVIEW_CAM = { position: [1100, -1420, 1360] as [number, number, number], target: [110, -70, 810] as [number, number, number] };

const AI_SAMPLE_RESULT = [
  '修正案を作成しました。',
  '```json',
  JSON.stringify({
    format: 'machine-review-ai-result',
    version: 2,
    mode: 'update',
    partChanges: [{ partId: 'chute', position: [190, -300, 705], reviewNos: [1] }],
    actionChanges: [{ id: 'a1', speed: 750, reviewNos: [2] }],
  }),
  '```',
].join('\n');

function sampleDoc(): ProjectDoc {
  return structuredClone(createSampleProject());
}

/** モデル作成の基本用：架台だけの最小構成。 */
function makeFrameOnlyDoc(): ProjectDoc {
  const doc = createEmptyProject('基本モデル作成');
  const frame = createNode('frame', { id: 'f_frame', name: '架台', params: { width: 1400, depth: 900, height: 600, pipe: 40 } });
  doc.nodes = [frame];
  return doc;
}

/** 動作・サイクルタイム用：工程0件のコンベア＋ワーク（目標 1.10s で初期速度 400mm/s だと超過が出る）。 */
function makeConveyorMotionDoc(): ProjectDoc {
  const doc = createEmptyProject('コンベア速度調整');
  const frame = createNode('frame', { id: 'm_frame', name: '架台', params: { width: 1400, depth: 900, height: 600, pipe: 40 } });
  const conv = createNode('conveyor', {
    id: 'm_conv',
    name: 'ベルトコンベア',
    parentId: frame.id,
    transform: { position: [0, 0, 615] },
    params: { length: 1000, width: 220, beltHeight: 90 },
  });
  const work = createNode('box', {
    id: 'm_work',
    name: 'ワーク',
    parentId: frame.id,
    transform: { position: [-360, 0, 715] },
    params: { width: 120, depth: 120, height: 80 },
    color: '#e0a33a',
  });
  doc.nodes = [frame, conv, work];
  doc.scenario = { actions: [], points: [], targetCycleTime: 1.1 };
  return doc;
}

/** ワーク運搬用：工程0件のコンベア＋ワーク＋押出しシリンダ（コンベア→シリンダ受け渡しを最初から組む）。 */
function makeCarryCellDoc(): ProjectDoc {
  const doc = createEmptyProject('ワーク受け渡し');
  const frame = createNode('frame', { id: 'cw_frame', name: '架台', params: { width: 1400, depth: 900, height: 600, pipe: 40 } });
  const conv = createNode('conveyor', {
    id: 'cw_conv',
    name: 'ベルトコンベア',
    parentId: frame.id,
    transform: { position: [0, 60, 615] },
    params: { length: 1000, width: 220, beltHeight: 90 },
  });
  const work = createNode('box', {
    id: 'cw_work',
    name: 'ワーク',
    parentId: frame.id,
    transform: { position: [-320, 60, 715] },
    params: { width: 120, depth: 120, height: 80 },
    color: '#e0a33a',
  });
  const bracket = createNode('box', {
    id: 'cw_bracket',
    name: 'シリンダ台',
    parentId: frame.id,
    transform: { position: [180, 420, 615] },
    params: { width: 90, depth: 60, height: 140 },
    color: '#8a929e',
  });
  const pusher = createNode('airCylinder', {
    id: 'cw_pusher',
    name: '押出しシリンダ',
    parentId: frame.id,
    transform: { position: [180, 420, 755], rotation: [0, 0, -90] },
    params: { bore: 28, stroke: 240, rodLength: 40, padSize: 90 },
    color: '#8a929e',
  });
  doc.nodes = [frame, conv, work, bracket, pusher];
  doc.scenario = { actions: [], points: [], targetCycleTime: 3.0 };
  return doc;
}

/** CAD 差し替え用：簡易箱と簡易シリンダだけで作った動き・指摘から開始する。 */
function makeCadTransferDoc(): ProjectDoc {
  const doc = createEmptyProject('CAD差し替えサンプル');
  const TOP = 615;
  const BELT_TOP = 715;
  const frame = createNode('frame', { id: 'c_frame', name: '架台', params: { width: 1400, depth: 900, height: 600, pipe: 40 } });
  const conveyor = createNode('conveyor', {
    id: 'c_conv',
    name: 'ベルトコンベア',
    parentId: frame.id,
    transform: { position: [0, 40, TOP] },
    params: { length: 1000, width: 220, beltHeight: 90 },
  });
  const work = createNode('box', {
    id: 'c_work',
    name: '仮ワーク（箱）',
    parentId: frame.id,
    transform: { position: [-340, 40, BELT_TOP] },
    params: { width: 120, depth: 120, height: 80 },
    color: '#e0a33a',
  });
  const bracket = createNode('box', {
    id: 'c_bracket',
    name: 'シリンダ台',
    parentId: frame.id,
    transform: { position: [160, 420, TOP] },
    params: { width: 90, depth: 60, height: 140 },
    color: '#8a929e',
  });
  const pusher = createNode('airCylinder', {
    id: 'c_pusher',
    name: '仮プッシャ',
    parentId: frame.id,
    transform: { position: [160, 420, 755], rotation: [0, 0, -90] },
    params: { bore: 28, stroke: 220, rodLength: 40, padSize: 80 },
    color: '#8a929e',
  });
  doc.nodes = [frame, conveyor, work, bracket, pusher];

  const aWork = createAction(work, {
    id: 'ca_work',
    name: '仮ワーク横送り',
    type: 'linear',
    axis: '+x',
    distance: 480,
    speed: 480,
    accelTime: 0.15,
    start: { type: 'cycleStart', refs: [], delay: 0 },
  });
  const aPush = createAction(pusher, {
    id: 'ca_push',
    name: 'プッシャ前進',
    type: 'linear',
    axis: '+x',
    distance: 200,
    speed: 450,
    accelTime: 0.08,
    start: { type: 'afterEnd', refs: ['ca_work'], delay: 0 },
  });
  const aBack = createAction(pusher, {
    id: 'ca_back',
    name: 'プッシャ後退',
    type: 'linear',
    axis: '-x',
    distance: 200,
    speed: 550,
    accelTime: 0.08,
    start: { type: 'afterEnd', refs: ['ca_push'], delay: 0 },
  });
  doc.scenario = { actions: [aWork, aPush, aBack], points: [], targetCycleTime: 3.0 };

  const now = new Date().toISOString();
  doc.reviews = [
    {
      id: 'cr1',
      no: 1,
      title: '高さを確認',
      body: '差し替え後もこの指摘ピンが CAD 部品に付いて動きます。',
      author: '生産技術',
      status: 'open',
      createdAt: now,
      updatedAt: now,
      anchor: { nodeId: 'c_work', local: [0, 0, 88] },
      camera: CAD_CAM,
      time: 0.5,
      replies: [],
    },
  ];
  return doc;
}

/** 簡易の直方体・シリンダと一目で区別できる詳細 CAD モデル仕様（形状生成は iframe 側）。 */
const PROCEDURAL_CAD: {
  file: string;
  rootName: string;
  rootId: string;
  partIds: { work: string; pusher: string };
  parts: ProceduralPartSpec[];
} = {
  file: 'manual-unit.glb',
  rootName: 'detailed_unit.step',
  rootId: 'cad_root',
  partIds: { work: 'cad_work', pusher: 'cad_pusher' },
  parts: [
    {
      path: '0/0',
      name: '詳細ワーク_CAD',
      position: [-340, -155, 615],
      color: '#38bdf8',
      boxes: [
        { size: [132, 132, 20], offset: [0, 0, 0], color: '#0284c7' },
        { size: [108, 108, 56], offset: [0, 0, 20], color: '#38bdf8' },
        { size: [92, 92, 18], offset: [0, 0, 76], color: '#0ea5e9' },
        { size: [44, 44, 24], offset: [0, 0, 94], color: '#7dd3fc' },
      ],
    },
    {
      path: '0/1',
      name: '詳細プッシャ_CAD',
      position: [160, 230, 615],
      color: '#34d399',
      boxes: [
        { size: [110, 64, 96], offset: [0, 56, 0], color: '#059669' },
        { size: [16, 130, 16], offset: [-32, -20, 40], color: '#a7f3d0' },
        { size: [16, 130, 16], offset: [32, -20, 40], color: '#a7f3d0' },
        { size: [124, 26, 72], offset: [0, -86, 20], color: '#34d399' },
      ],
    },
  ],
};

function makeRobotCellDoc(): ProjectDoc {
  const doc = createEmptyProject('ロボットセル');
  const base = createNode('frame', { id: 'rc_frame', name: '架台', params: { width: 1400, depth: 900, height: 600, pipe: 40 } });
  const robot = createNode('robotArm', { id: 'rc_robot', name: 'ロボット 1', parentId: base.id, transform: { position: [-180, 0, 615] } });
  const hand = createNode('vacuumPad', { id: 'rc_suction', name: '吸着ハンド', parentId: robot.id });
  const work = createNode('box', { id: 'rc_work', name: 'ワーク', parentId: base.id, transform: { position: [360, -180, 615] }, params: { width: 90, depth: 90, height: 70 }, color: '#e0a33a' });
  const bin = createNode('tray', { id: 'rc_bin', name: '置き箱', parentId: base.id, transform: { position: [340, 220, 615] } });
  doc.nodes = [base, robot, hand, work, bin];
  doc.scenario = { actions: [], points: [], targetCycleTime: 5.0 };
  doc.reviews = [];
  return doc;
}

export const MANUAL_SCENARIOS: readonly ManualScenario[] = [
  // 1. 3Dの視点操作（13.6s）
  {
    id: 'view-3d',
    group: '基本・モデル',
    title: '3Dの視点操作',
    keywords: ['カメラ', '回転', '移動', '拡大', 'ズーム', '全体', '視点', 'ホイール', 'ドラッグ'],
    duration: 13.6,
    steps: [
      { at: 0, chip: '① まわす', label: 'ドラッグで見回す' },
      { at: 6.0, chip: '② 横移動', label: '右ドラッグで横移動' },
      { at: 9.7, chip: '③ もどす', label: '「全体を映す」で戻す' },
    ],
    setup: (s) => {
      s.loadFixture(sampleDoc(), { mode: 'model', selection: [], leftOpen: true, rightOpen: true }, ISO_SAMPLE);
    },
    events: [{ at: 12.2, run: (s) => s.click('[data-testid="fit-all"]') }],
    onFrame: (s, t) => {
      if (t >= 2.3 && t < 6.0) {
        const k = easeInOutCubic(clamp((t - 2.7) / 2.7));
        const ang = mix(-0.92, -0.2, k);
        s.cam.set({ position: [Math.cos(ang) * 2250, Math.sin(ang) * 2250, 1460], target: [20, 30, 810] }, false);
      } else if (t >= 6.0 && t < 9.7) {
        const k = easeInOutCubic(clamp((t - 6.4) / 2.7));
        const shift = mix(0, 380, k);
        s.cam.set({ position: [2220 + shift, -340, 1460], target: [20 + shift, 30, 810] }, false);
      } else if (t < 2.3) {
        s.cam.set(ISO_SAMPLE, false);
      }
    },
    cues: [
      {
        from: 0,
        to: 2.3,
        highlight: { kind: 'selector', selector: '[data-testid="viewport"]' },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: '3D画面の向き・位置を変え、全体表示に戻す',
          sub: '使う場所：中央の3D画面と右下の視点ボタン',
        },
      },
      {
        from: 2.3,
        to: 6.0,
        dragTrail: { from: { kind: 'point', x: 520, y: 360 }, to: { kind: 'point', x: 760, y: 340 } },
        mouseAction: { kind: 'left-drag', sub: 'おしながら動かす' },
      },
      {
        from: 6.0,
        to: 9.7,
        dragTrail: { from: { kind: 'point', x: 740, y: 360 }, to: { kind: 'point', x: 500, y: 360 } },
        mouseAction: { kind: 'right-drag', sub: 'おしながら動かす' },
      },
      {
        from: 9.7,
        to: 12.2,
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="fit-all"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="fit-all"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="fit-all"]' }, clickAt: 11.96 },
        mouseAction: { kind: 'left-click', sub: '全体へ戻す' },
      },
      {
        from: 12.2,
        to: 13.6,
        label: '装置全体が正面に戻った！',
        callout: { target: { kind: 'part', nodeId: 'conveyor', radius: 64 }, badge: '全体表示に戻った！' },
      },
    ],
  },

  // 2. 部品を置く・動かす（17.8s・導入＋段階入力）
  {
    id: 'add-and-move',
    group: '基本・モデル',
    title: '部品を置く・動かす',
    keywords: ['追加', '配置', '作成', '移動', '回転', 'サイズ', '寸法', 'ハンドル', '箱', '直方体'],
    duration: 17.8,
    steps: [
      { at: 0, chip: '① 追加', label: '「部品を追加」を押す' },
      { at: 5.1, chip: '② 配置', label: '「直方体」で架台に置く' },
      { at: 7.9, chip: '③ 動かす', label: '矢印をドラッグして移動' },
      { at: 11.6, chip: '④ 調整', label: '位置の数値で整える' },
    ],
    setup: (s) => {
      s.loadFixture(makeFrameOnlyDoc(), { mode: 'model', modelPanel: 'tree', selection: ['f_frame'], leftOpen: true, rightOpen: true }, FRAME_CAM);
    },
    events: [
      { at: 5.1, run: (s) => s.click('[data-testid="add-palette"]') },
      {
        at: 7.9,
        run: (s) => {
          s.click('[data-testid="add-box"]');
          const sel = s.ui.getState().selection[0];
          if (sel) {
            s.ops.updateNode(sel, '色を付ける', (n) => void (n.color = '#38bdf8'));
          }
        },
      },
      {
        at: 10.9,
        run: (s) => {
          const sel = s.ui.getState().selection[0];
          if (sel) {
            s.ops.updateNode(sel, '移動デモ', (n) => void (n.transform.position[0] = 165));
          }
        },
      },
      { at: 13.2, run: (s) => s.focusInput('[data-testid="pos-x"]') },
      { at: 13.7, run: (s) => s.typeInput('[data-testid="pos-x"]', '2', false) },
      { at: 14.1, run: (s) => s.typeInput('[data-testid="pos-x"]', '20', false) },
      { at: 14.5, run: (s) => s.typeInput('[data-testid="pos-x"]', '200', false) },
      {
        at: 14.85,
        run: (s) => {
          s.typeInput('[data-testid="pos-x"]', '200', true);
          const sel = s.ui.getState().selection[0];
          if (sel) {
            s.ops.updateNode(sel, '位置を揃える', (n) => void (n.transform.position[0] = 200));
          }
        },
      },
    ],
    onFrame: (s, t) => {
      if (t >= 8.4 && t < 10.9) {
        const sel = s.ui.getState().selection[0];
        if (sel) {
          const k = easeInOutCubic(clamp((t - 8.4) / 2.2));
          s.ops.updateNode(sel, '移動デモ', (n) => {
            n.transform.position[0] = mix(0, 165, k);
          });
        }
      }
    },
    cues: [
      {
        from: 0,
        to: 2.3,
        highlight: { kind: 'selector', selector: '[data-testid="left-panel"]', pad: 2 },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: '架台の上に部品を置き、ドラッグと数値で位置を揃える',
          sub: '使う場所：左上「部品を追加」→ 中央3D → 右パネル「位置 mm」',
        },
      },
      {
        from: 2.3,
        to: 5.1,
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[data-testid="add-palette"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="add-palette"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="add-palette"]' }, clickAt: 4.86 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 5.1,
        to: 7.9,
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[data-testid="add-box"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="add-box"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="add-box"]' }, clickAt: 7.66 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 7.9,
        to: 11.6,
        dragTrail: { from: { kind: 'point', x: 580, y: 390 }, to: { kind: 'point', x: 720, y: 390 } },
        mouseAction: { kind: 'left-drag', sub: '矢印をひっぱる' },
      },
      {
        from: 11.6,
        to: 13.4,
        label: 'X座標の入力欄をクリック',
        zoom: { scale: 1.48, focus: { kind: 'selector', selector: '[data-testid="pos-x"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="pos-x"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="pos-x"]' }, clickAt: 13.16 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 13.4,
        to: 16.2,
        label: '位置を 200 mm に整える',
        zoom: { scale: 1.48, focus: { kind: 'selector', selector: '[data-testid="pos-x"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="pos-x"]', pad: 6 },
        mouseAction: { kind: 'type', sub: '200 と入力して Enter' },
      },
      {
        from: 16.2,
        to: 17.8,
        label: 'X 200 mm に配置完了！',
        callout: { target: { kind: 'point', x: 660, y: 370, w: 120, h: 100 }, badge: '配置完了！' },
      },
    ],
  },

  // 3. すき間をなくして付ける（14.4s）
  {
    id: 'close-gap',
    group: '基本・モデル',
    title: 'すき間をなくして付ける',
    keywords: ['すき間', '隙間', '密着', '付ける', '面合わせ', '吸着', '重なり', 'スナップ'],
    duration: 14.4,
    steps: [
      { at: 0, chip: '① 選ぶ', label: '浮いた部品を選ぶ' },
      { at: 5.5, chip: '② 付ける', label: '「付ける」で密着' },
      { at: 9.5, chip: '③ 密着！', label: 'ピタッと密着！' },
    ],
    setup: (s) => {
      const doc = sampleDoc();
      const work = doc.nodes.find((n) => n.id === 'work');
      if (work) work.transform.position = [-120, 60, 715 + 100 + 45];
      s.loadFixture(doc, { mode: 'model', selection: [], leftOpen: true, rightOpen: true }, { position: [1200, -1720, 1520], target: [-10, 40, 820] });
    },
    events: [
      {
        at: 5.5,
        run: (s) => {
          s.ui.getState().select(['work']);
          s.ops.refreshContacts();
        },
      },
      {
        at: 9.5,
        run: (s) => {
          s.click('[data-testid="contacts"] button');
          s.ops.refreshContacts();
        },
      },
    ],
    cues: [
      {
        from: 0,
        to: 2.3,
        highlight: { kind: 'selector', selector: '[data-testid="viewport"]' },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: '浮いている部品をワンクリックで下の面へ密着させる',
          sub: '使う場所：中央3Dで部品を選択 → 右パネル「まわりとのすき間」',
        },
      },
      {
        from: 2.3,
        to: 5.5,
        label: '浮いている部品をクリック',
        highlight: { kind: 'part', nodeId: 'work', radius: 52 },
        callout: { target: { kind: 'part', nodeId: 'work', local: [0, 0, -25], radius: 40 }, badge: 'すき間 45mm をクリック', caliper: true },
        cursor: { to: { kind: 'part', nodeId: 'work' }, clickAt: 5.26 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 5.5,
        to: 9.5,
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="contacts"] button' } },
        highlight: { kind: 'selector', selector: '[data-testid="contacts"] button', pad: 6 },
        arrow: { from: { kind: 'part', nodeId: 'work', local: [0, 0, -25] }, to: { kind: 'selector', selector: '[data-testid="contacts"] button' } },
        cursor: { to: { kind: 'selector', selector: '[data-testid="contacts"] button' }, clickAt: 9.26 },
        mouseAction: { kind: 'left-click', sub: 'すき間 45mm を詰める' },
      },
      {
        from: 9.5,
        to: 11.8,
        label: '「密着」に変わった！',
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[data-testid="contacts"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="contacts"]', pad: 6 },
      },
      {
        from: 11.8,
        to: 14.4,
        label: 'コンベア上面にピタッと密着！',
        zoom: { scale: 1.2, focus: { kind: 'part', nodeId: 'work' } },
        callout: { target: { kind: 'part', nodeId: 'work', radius: 52 }, badge: 'ピタッと密着！' },
      },
    ],
  },

  // 4. 親子・グループ・ロック（18.4s・開いたメニュー項目も明示ハイライト）
  {
    id: 'tree-and-lock',
    group: '基本・モデル',
    title: '親子・グループ・ロック',
    keywords: ['親子', 'ツリー', 'グループ', 'ロック', '固定', '誤操作', '名前', '複製', '削除', '一覧'],
    duration: 18.4,
    steps: [
      { at: 0, chip: '① 親子化', label: 'ツリーへ重ねて親子化' },
      { at: 5.8, chip: '② グループ化', label: '右クリックでグループ化' },
      { at: 11.6, chip: '③ ロック', label: '右クリックでロック' },
    ],
    setup: (s) => {
      s.loadFixture(sampleDoc(), { mode: 'model', selection: ['sensor'], leftOpen: true, rightOpen: true }, ISO_SAMPLE);
    },
    events: [
      {
        at: 5.0,
        run: (s) => {
          s.ops.moveNodes(['sensor'], 'conveyor');
          s.ui.getState().setExpanded('conveyor', true);
          s.ui.getState().select(['sensor']);
        },
      },
      {
        at: 5.85,
        run: (s) => {
          s.ui.getState().select(['sensor', 'pusher_bracket']);
        },
      },
      { at: 8.6, run: (s) => s.contextMenu('[data-testid="tree-sensor"]') },
      { at: 11.6, run: (s) => s.click('[role="menuitem"]', 'グループ化') },
      { at: 14.2, run: (s) => s.contextMenu('[data-testid="left-panel"] [aria-selected="true"]') },
      { at: 17.0, run: (s) => s.click('[role="menuitem"]', 'ロック（誤操作を防ぐ）') },
    ],
    cues: [
      {
        from: 0,
        to: 2.3,
        highlight: { kind: 'selector', selector: '[data-testid="left-panel"]', pad: 2 },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: '部品を親子化・グループ化・ロックで整理し誤操作を防ぐ',
          sub: '使う場所：左パネルの「部品ツリー」（ドラッグと右クリック）',
        },
      },
      {
        from: 2.3,
        to: 5.8,
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="tree-conveyor"]' } },
        dragTrail: { from: { kind: 'selector', selector: '[data-testid="tree-sensor"]' }, to: { kind: 'selector', selector: '[data-testid="tree-conveyor"]' } },
        mouseAction: { kind: 'left-drag', sub: 'コンベアの上へ重ねる' },
      },
      {
        from: 5.8,
        to: 8.6,
        label: '選んだ部品の上で右クリック',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="tree-sensor"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="tree-sensor"]', pad: 4 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="tree-sensor"]' }, clickAt: 8.35 },
        mouseAction: { kind: 'right-click', sub: 'メニューを開く' },
      },
      {
        from: 8.6,
        to: 11.6,
        label: '「グループ化」を押す',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[role="menuitem"]', text: 'グループ化' } },
        highlight: { kind: 'selector', selector: '[role="menuitem"]', text: 'グループ化', pad: 4 },
        cursor: { to: { kind: 'selector', selector: '[role="menuitem"]', text: 'グループ化' }, clickAt: 11.35 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 11.6,
        to: 14.2,
        label: '作ったグループを右クリック',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="left-panel"] [aria-selected="true"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="left-panel"] [aria-selected="true"]', pad: 4 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="left-panel"] [aria-selected="true"]' }, clickAt: 13.95 },
        mouseAction: { kind: 'right-click', sub: 'メニューを開く' },
      },
      {
        from: 14.2,
        to: 17.0,
        label: '「ロック」を押す',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[role="menuitem"]', text: 'ロック（誤操作を防ぐ）' } },
        highlight: { kind: 'selector', selector: '[role="menuitem"]', text: 'ロック（誤操作を防ぐ）', pad: 4 },
        cursor: { to: { kind: 'selector', selector: '[role="menuitem"]', text: 'ロック（誤操作を防ぐ）' }, clickAt: 16.75 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 17.0,
        to: 18.4,
        label: '鍵マークが付き誤操作を防止！',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="left-panel"] [aria-selected="true"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="left-panel"] [aria-selected="true"]', pad: 5 },
      },
    ],
  },

  // 5. CAD取込と仮部品の差し替え（20.2s・仮部品の前段とメリット明示）
  {
    id: 'cad-transfer',
    group: '基本・モデル',
    title: 'CAD取込と仮部品の差し替え',
    keywords: ['CAD', 'STEP', 'GLB', 'STL', 'OBJ', '取込', '差し替え', '差し替える', '仮部品', '置き換え', '引き継ぎ'],
    duration: 20.2,
    steps: [
      { at: 0, chip: '① 仮部品の確認', label: '仮部品で動きと指摘' },
      { at: 5.6, chip: '② CAD取込', label: '本番CADを取り込む' },
      { at: 8.6, chip: '③ 差し替え画面', label: '差し替え画面を開く' },
      { at: 11.4, chip: '④ まとめて差し替え', label: 'まとめて差し替える' },
      { at: 16.0, chip: '⑤ 本番CADで再生', label: '本番CADで動く！' },
    ],
    setup: (s) => {
      s.registerProceduralAsset(PROCEDURAL_CAD.file, PROCEDURAL_CAD.rootName, PROCEDURAL_CAD.parts);
      s.loadFixture(makeCadTransferDoc(), { mode: 'model', modelPanel: 'tree', leftOpen: true, rightOpen: false }, CAD_CAM);
    },
    events: [
      {
        at: 8.6,
        run: (s) => {
          s.doc.getState().apply('詳細CADを取り込み', (d) => {
            if (d.nodes.some((n) => n.id === PROCEDURAL_CAD.rootId)) return;
            d.assets.push({
              file: PROCEDURAL_CAD.file,
              name: PROCEDURAL_CAD.rootName,
              format: 'glb',
              size: 4096,
              sha256: 'manual-cad',
              imported: '2026-01-01T00:00:00Z',
              unitScale: 1,
            });
            d.nodes.push(
              createNode('importRoot', { id: PROCEDURAL_CAD.rootId, name: PROCEDURAL_CAD.rootName, params: { assetFile: PROCEDURAL_CAD.file, sourcePath: '0' } }),
              createNode('importPart', {
                id: PROCEDURAL_CAD.partIds.work,
                name: '詳細ワーク_CAD',
                parentId: PROCEDURAL_CAD.rootId,
                transform: { position: [-340, -155, 615] },
                params: { assetFile: PROCEDURAL_CAD.file, sourcePath: '0/0' },
                color: '#38bdf8',
              }),
              createNode('importPart', {
                id: PROCEDURAL_CAD.partIds.pusher,
                name: '詳細プッシャ_CAD',
                parentId: PROCEDURAL_CAD.rootId,
                transform: { position: [160, 230, 615] },
                params: { assetFile: PROCEDURAL_CAD.file, sourcePath: '0/1' },
                color: '#34d399',
              }),
            );
          });
          s.cadTransfer.setState({ picks: { c_work: 'cad_work', c_pusher: 'cad_pusher' }, moved: {} });
        },
      },
      { at: 11.4, run: (s) => s.click('[data-testid="open-cad"]') },
      { at: 16.0, run: (s) => s.click('[data-testid="cad-move-all"]') },
      {
        at: 16.05,
        run: (s) => {
          s.ui.getState().setModelPanel('tree');
          s.ui.getState().setMode('review');
          s.ui.getState().setLeftOpen(false);
          s.ui.getState().setRightOpen(false);
        },
      },
    ],
    onFrame: (s, t) => {
      if (t >= 2.6 && t < 5.6) {
        const k = easeInOutCubic(clamp((t - 2.6) / 2.2));
        s.ui.getState().setTime(mix(0, 0.7, k));
      } else if (t >= 16.0) {
        const k = easeInOutCubic(clamp((t - 16.0) / 3.2));
        s.ui.getState().setTime(mix(0, 2.2, k));
      } else {
        s.ui.getState().setTime(0);
      }
    },
    cues: [
      {
        from: 0,
        to: 2.6,
        highlight: { kind: 'selector', selector: '[data-testid="left-panel"]', pad: 2 },
        sceneCard: {
          kind: 'intro',
          badge: 'ゴールとメリット',
          title: '本番CADを取り込み、仮部品で作った動き・指摘を差し替える',
          sub: '元のCADファイルは変わりません。動きや指摘を1から作り直す手間がなくなります',
        },
      },
      {
        from: 2.6,
        to: 5.6,
        label: '先に仮の箱で作った動きと指摘①',
        callout: { target: { kind: 'part', nodeId: 'c_work', radius: 56 }, badge: '仮の箱に付いた動きと指摘①' },
      },
      {
        from: 5.6,
        to: 8.6,
        label: 'STEP等の詳細CADを取り込む',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="import-cad"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="import-cad"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="import-cad"]' }, clickAt: 8.35 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 8.6,
        to: 11.4,
        label: '「仮部品をCAD部品に差し替える」を開く',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="open-cad"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="open-cad"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="open-cad"]' }, clickAt: 11.15 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 11.4,
        to: 13.5,
        label: '仮部品→CAD部品の対応を確認',
        zoom: { scale: 1.36, focus: { kind: 'selector', selector: '[data-testid="cad-row"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="cad-row"]', pad: 5 },
      },
      {
        from: 13.5,
        to: 16.0,
        label: 'まとめてCAD部品に差し替える',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="cad-move-all"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="cad-move-all"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="cad-move-all"]' }, clickAt: 15.75 },
        mouseAction: { kind: 'left-click', sub: '元のCADファイルは変わりません' },
      },
      {
        from: 16.0,
        to: 20.2,
        zoom: { scale: 1.28, focus: { kind: 'part', nodeId: 'cad_work' } },
        callout: { target: { kind: 'part', nodeId: 'cad_work', radius: 56 }, badge: '作り直しゼロで本番CADが動く！' },
      },
    ],
  },

  // 6. 動作とサイクルタイム（18.2s・クリック直後ワープ解消＋段階入力）
  {
    id: 'motion-cycle',
    group: '動作',
    title: '動作とサイクルタイム',
    keywords: ['動作', '工程', '速度', 'サイクルタイム', '目標', '超過', '再生', 'ガント', '時間'],
    duration: 18.2,
    steps: [
      { at: 0, chip: '① 工程を作る', label: '動きの工程を作る' },
      { at: 5.3, chip: '② 超過を確認', label: '赤い時間超過を確認' },
      { at: 8.4, chip: '③ 速度を上げる', label: '速度を上げて短縮' },
      { at: 13.8, chip: '④ 再生確認', label: '目標内で再生確認！' },
    ],
    setup: (s) => {
      s.loadFixture(makeConveyorMotionDoc(), { mode: 'motion', selection: ['m_conv'], leftOpen: true, rightOpen: true }, MOTION_CAM);
    },
    events: [
      { at: 5.3, run: (s) => s.click('[data-testid="make-motion"]') },
      { at: 10.0, run: (s) => s.focusInput('[data-testid="action-speed"]') },
      { at: 10.5, run: (s) => s.typeInput('[data-testid="action-speed"]', '8', false) },
      { at: 10.9, run: (s) => s.typeInput('[data-testid="action-speed"]', '80', false) },
      { at: 11.3, run: (s) => s.typeInput('[data-testid="action-speed"]', '800', false) },
      {
        at: 11.7,
        run: (s) => {
          s.typeInput('[data-testid="action-speed"]', '800', true);
          const id = s.ui.getState().selectedActionId;
          if (id) s.ops.updateAction(id, '速度を上げる', (a) => void (a.speed = 800));
        },
      },
    ],
    onFrame: (s, t) => {
      if (t >= 15.6) {
        const k = easeInOutCubic(clamp((t - 15.6) / 2.2));
        s.ui.getState().setTime(mix(0, 0.85, k));
      } else {
        s.ui.getState().setTime(0);
      }
    },
    cues: [
      {
        from: 0,
        to: 2.3,
        highlight: { kind: 'selector', selector: '[data-testid="right-panel"]', pad: 2 },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: '動きの工程を作り、目標時間を超えたら速度を上げて収める',
          sub: '使う場所：右パネル「工程の設定」と中央下のサイクル時間表示',
        },
      },
      {
        from: 2.3,
        to: 5.3,
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[data-testid="make-motion"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="make-motion"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="make-motion"]' }, clickAt: 5.05 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 5.3,
        to: 8.4,
        label: '目標 1.10秒を超過（赤表示）',
        zoom: { scale: 1.48, focus: { kind: 'selector', selector: '[data-testid="cycle-judge"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="cycle-judge"]', pad: 6 },
      },
      {
        from: 8.4,
        to: 10.2,
        label: '「速度」の入力欄をクリック',
        zoom: { scale: 1.48, focus: { kind: 'selector', selector: '[data-testid="action-speed"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="action-speed"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="action-speed"]' }, clickAt: 9.96 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 10.2,
        to: 13.8,
        label: '速度を 800 に上げて時間短縮',
        zoom: { scale: 1.48, focus: { kind: 'selector', selector: '[data-testid="action-speed"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="action-speed"]', pad: 6 },
        mouseAction: { kind: 'type', sub: '800 と入力して確定' },
      },
      {
        from: 13.8,
        to: 15.6,
        label: '再生して動きを確認',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="play"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="play"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="play"]' }, clickAt: 15.35 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 15.6,
        to: 18.2,
        label: '目標時間内（0.72秒）で再生！',
        highlight: { kind: 'selector', selector: '[data-testid="cycle-judge"]', pad: 6 },
      },
    ],
  },

  // 7. ワークを運ぶ（21.4s・操作飛びを解消し全選択と一覧項目クリックを表示）
  {
    id: 'carry-work',
    group: '動作',
    title: 'ワークを運ぶ',
    keywords: ['ワーク', '運ぶ', '搬送', 'carry', '空走', 'コンベア', '押し出し', 'シリンダ'],
    duration: 21.4,
    steps: [
      { at: 0, chip: '① コンベア工程', label: 'コンベア工程を作る' },
      { at: 7.0, chip: '② シリンダ工程', label: '押出し工程を作る' },
      { at: 11.8, chip: '③ ワークを追加', label: '「ワーク」を追加' },
      { at: 17.2, chip: '④ 受け渡し再生', label: '受け渡して押し出す！' },
    ],
    setup: (s) => {
      s.loadFixture(makeCarryCellDoc(), { mode: 'motion', selection: [], leftOpen: true, rightOpen: true }, CARRY_CAM);
    },
    events: [
      { at: 4.7, run: (s) => s.ui.getState().select(['cw_conv']) },
      { at: 7.0, run: (s) => s.click('[data-testid="make-motion"]') },
      {
        at: 9.4,
        run: (s) => {
          s.ui.getState().selectAction(null);
          s.ui.getState().select(['cw_pusher']);
        },
      },
      {
        at: 11.8,
        run: (s) => {
          s.click('[data-testid="make-motion"]');
          const id = s.ui.getState().selectedActionId;
          if (id) {
            s.ops.updateAction(id, '押し出し量を調整', (a) => {
              if (a.type === 'linear') a.distance = 200;
            });
          }
        },
      },
      { at: 14.5, run: (s) => s.click('[data-testid="carry-section"] button[role="combobox"]') },
      { at: 17.2, run: (s) => s.click('[role="option"]', 'ワーク') },
    ],
    onFrame: (s, t) => {
      if (t >= 18.8) {
        const k = easeInOutCubic(clamp((t - 18.8) / 2.2));
        s.ui.getState().setTime(mix(0, 2.0, k));
      } else {
        s.ui.getState().setTime(0);
      }
    },
    cues: [
      {
        from: 0,
        to: 2.4,
        highlight: { kind: 'selector', selector: '[data-testid="viewport"]' },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: 'コンベアで運んだワークを、シリンダで受け取って押し出す',
          sub: '使う場所：中央3Dで動かす部品を選択 → 右パネル「いっしょに運ぶワーク」',
        },
      },
      {
        from: 2.4,
        to: 4.7,
        label: 'まずコンベアをクリックして選ぶ',
        highlight: { kind: 'part', nodeId: 'cw_conv', radius: 60 },
        cursor: { to: { kind: 'part', nodeId: 'cw_conv' }, clickAt: 4.45 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 4.7,
        to: 7.0,
        label: 'コンベアの送り工程を作る',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="make-motion"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="make-motion"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="make-motion"]' }, clickAt: 6.75 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 7.0,
        to: 9.4,
        label: '次に押出しシリンダを選ぶ',
        highlight: { kind: 'part', nodeId: 'cw_pusher', radius: 56 },
        cursor: { to: { kind: 'part', nodeId: 'cw_pusher' }, clickAt: 9.15 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 9.4,
        to: 11.8,
        label: 'シリンダの押出し工程を作る',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="make-motion"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="make-motion"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="make-motion"]' }, clickAt: 11.55 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 11.8,
        to: 14.5,
        label: '「いっしょに運ぶワーク」を開く',
        zoom: { scale: 1.42, focus: { kind: 'selector', selector: '[data-testid="carry-section"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="carry-section"] button[role="combobox"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="carry-section"] button[role="combobox"]' }, clickAt: 14.25 },
        mouseAction: { kind: 'left-click', sub: '一覧を開く' },
      },
      {
        from: 14.5,
        to: 17.2,
        label: '一覧の「ワーク」を押して追加',
        zoom: { scale: 1.42, focus: { kind: 'selector', selector: '[role="option"]', text: 'ワーク' } },
        highlight: { kind: 'selector', selector: '[role="option"]', text: 'ワーク', pad: 4 },
        cursor: { to: { kind: 'selector', selector: '[role="option"]', text: 'ワーク' }, clickAt: 16.95 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 17.2,
        to: 18.8,
        label: '再生して受け渡しを確認',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="play"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="play"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="play"]' }, clickAt: 18.55 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 18.8,
        to: 21.4,
        label: '受け渡して一緒に押し出す！',
        callout: { target: { kind: 'part', nodeId: 'cw_work', radius: 56 }, badge: '受け渡して一緒に押し出す！' },
      },
    ],
  },

  // 8. ロボットで取って置く（22.4s・プルダウン項目を1つずつハイライト）
  {
    id: 'robot-pick-place',
    group: '動作',
    title: 'ロボットで取って置く',
    keywords: ['ロボット', '取って置く', 'ピック', 'プレース', 'ハンド', '吸着', 'チャック', '登録位置'],
    duration: 22.4,
    steps: [
      { at: 0, chip: '① ロボット選択', label: 'ロボットを選ぶ' },
      { at: 5.1, chip: '② 設定を開く', label: '取って置くを開く' },
      { at: 8.0, chip: '③ ワークと置き先', label: 'ワークと置き先を選ぶ' },
      { at: 17.2, chip: '④ 作成して再生', label: '8工程を作成して再生' },
    ],
    setup: (s) => {
      s.loadFixture(makeRobotCellDoc(), { mode: 'motion', selection: [], leftOpen: true, rightOpen: true }, ROBOT_CAM);
    },
    events: [
      { at: 5.1, run: (s) => s.ui.getState().select(['rc_robot']) },
      { at: 8.0, run: (s) => s.click('[data-testid="open-pick-place"]') },
      { at: 10.3, run: (s) => s.click('[data-testid="pp-work"]') },
      { at: 12.6, run: (s) => s.click('[role="option"]', 'ワーク') },
      { at: 14.9, run: (s) => s.click('[data-testid="pp-place"]') },
      { at: 17.2, run: (s) => s.click('[role="option"]', '置き箱') },
      { at: 19.6, run: (s) => s.click('[data-testid="pp-create"]') },
    ],
    onFrame: (s, t) => {
      if (t >= 19.6) {
        const k = easeInOutCubic(clamp((t - 19.6) / 2.5));
        s.ui.getState().setTime(mix(0, 4.2, k));
      } else {
        s.ui.getState().setTime(0);
      }
    },
    cues: [
      {
        from: 0,
        to: 2.4,
        highlight: { kind: 'selector', selector: '[data-testid="right-panel"]', pad: 2 },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: 'ロボットがワークをつかんで箱に置く一連の工程を自動で作る',
          sub: '使う場所：中央3Dでロボットを選択 → 右パネル「取って置く工程を作る」',
        },
      },
      {
        from: 2.4,
        to: 5.1,
        highlight: { kind: 'part', nodeId: 'rc_robot', radius: 60 },
        cursor: { to: { kind: 'part', nodeId: 'rc_robot' }, clickAt: 4.85 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 5.1,
        to: 8.0,
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[data-testid="open-pick-place"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="open-pick-place"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="open-pick-place"]' }, clickAt: 7.75 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 8.0,
        to: 10.3,
        label: '「運ぶワーク」の欄を開く',
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[data-testid="pp-work"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="pp-work"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="pp-work"]' }, clickAt: 10.05 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 10.3,
        to: 12.6,
        label: '「ワーク」を選ぶ',
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[role="option"]', text: 'ワーク' } },
        highlight: { kind: 'selector', selector: '[role="option"]', text: 'ワーク', pad: 4 },
        cursor: { to: { kind: 'selector', selector: '[role="option"]', text: 'ワーク' }, clickAt: 12.35 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 12.6,
        to: 14.9,
        label: '「置く位置」の欄を開く',
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[data-testid="pp-place"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="pp-place"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="pp-place"]' }, clickAt: 14.65 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 14.9,
        to: 17.2,
        label: '「置き箱の上」を選ぶ',
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[role="option"]', text: '置き箱' } },
        highlight: { kind: 'selector', selector: '[role="option"]', text: '置き箱', pad: 4 },
        cursor: { to: { kind: 'selector', selector: '[role="option"]', text: '置き箱' }, clickAt: 16.95 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 17.2,
        to: 19.6,
        label: '「工程を作る」を押す',
        zoom: { scale: 1.4, focus: { kind: 'selector', selector: '[data-testid="pp-create"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="pp-create"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="pp-create"]' }, clickAt: 19.35 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 19.6,
        to: 22.4,
        label: '8工程を自動作成して運搬！',
        callout: { target: { kind: 'part', nodeId: 'rc_work', radius: 56 }, badge: '8工程を自動作成して運搬！' },
      },
    ],
  },

  // 9. 干渉確認と指摘ピン（18.8s・段階メモ入力＋拡大追従ピン）
  {
    id: 'review-and-pin',
    group: 'レビュー・AI・比較',
    title: '干渉確認と指摘ピン',
    keywords: ['レビュー', '干渉', '当たり', '衝突', '指摘', 'ピン', 'コメント', '要対応'],
    duration: 18.8,
    steps: [
      { at: 0, chip: '① 干渉を見る', label: '干渉行で位置を表示' },
      { at: 5.3, chip: '② 指摘にする', label: '「指摘にする」を押す' },
      { at: 8.3, chip: '③ 指摘を書く', label: '内容を入力して付ける' },
      { at: 14.5, chip: '④ 追従確認', label: '指摘文付きで追従！' },
    ],
    setup: (s) => {
      const doc = sampleDoc();
      doc.reviews = [];
      s.loadFixture(doc, { mode: 'review', selection: [], leftOpen: true, rightOpen: false }, REVIEW_CAM);
      s.check.setState({
        progress: null,
        key: null,
        complete: true,
        checkedUntil: 2.77,
        unread: 0,
        error: null,
        hits: [
          {
            key: pairKey('work', 'chute_plate'),
            a: 'work',
            b: 'chute_plate',
            firstTime: 2.1,
            point: [190, -140, 825],
            periods: [{ from: 2.05, to: 2.25 }],
          },
        ],
        always: [],
      });
    },
    events: [
      {
        at: 5.3,
        run: (s) => {
          s.click('[data-testid="hit-item"]');
          s.ui.getState().setTime(2.1);
        },
      },
      { at: 8.3, run: (s) => s.click('[data-testid="hit-comment"]') },
      { at: 9.3, run: (s) => s.focusInput('[data-testid="draft-body"]') },
      { at: 9.8, run: (s) => s.typeInput('[data-testid="draft-body"]', 'センサ位置を', false) },
      { at: 10.3, run: (s) => s.typeInput('[data-testid="draft-body"]', 'センサ位置を 20mm 後ろへ', false) },
      { at: 10.8, run: (s) => s.typeInput('[data-testid="draft-body"]', 'センサ位置を 20mm 後ろへずらして回避', false) },
      { at: 14.5, run: (s) => s.click('[data-testid="draft-submit"]') },
    ],
    onFrame: (s, t) => {
      if (t >= 14.5) {
        const k = easeInOutCubic(clamp((t - 14.5) / 3.4));
        s.ui.getState().setTime(mix(1.75, 2.35, k));
      } else if (t >= 5.3) {
        s.ui.getState().setTime(2.1);
      } else {
        s.ui.getState().setTime(0);
      }
    },
    cues: [
      {
        from: 0,
        to: 2.3,
        highlight: { kind: 'selector', selector: '[data-testid="left-panel"]', pad: 2 },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: '自動検出された干渉箇所を確認し、3D指摘ピンを付けて残す',
          sub: '使う場所：左パネル「動作中の干渉」→ 指摘ダイアログ → 3Dピン',
        },
      },
      {
        from: 2.3,
        to: 5.3,
        zoom: { scale: 1.48, focus: { kind: 'selector', selector: '[data-testid="hit-item"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="hit-item"]', pad: 4 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="hit-item"]' }, clickAt: 5.05 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 5.3,
        to: 8.3,
        zoom: { scale: 1.48, focus: { kind: 'selector', selector: '[data-testid="hit-comment"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="hit-comment"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="hit-comment"]' }, clickAt: 8.05 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 8.3,
        to: 12.0,
        label: '詳しい対策メモを入力',
        zoom: { scale: 1.56, focus: { kind: 'selector', selector: '[role="dialog"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="draft-body"]', pad: 6 },
        mouseAction: { kind: 'type', sub: '対策メモを入力' },
      },
      {
        from: 12.0,
        to: 14.5,
        label: '「付ける」を押して登録',
        zoom: { scale: 1.56, focus: { kind: 'selector', selector: '[role="dialog"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="draft-submit"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="draft-submit"]' }, clickAt: 14.25 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 14.5,
        to: 18.8,
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="pin-1"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="pin-1"]', pad: 6 },
      },
    ],
  },

  // 10. AIで直す・作る（21.0s・外部AI作業の独立ステップを明示）
  {
    id: 'ai-assist',
    group: 'レビュー・AI・比較',
    title: 'AIで直す・作る',
    keywords: ['AI', 'Copilot', 'MCP', '指示', 'プロンプト', '回答', '取込', '自動', '直す'],
    duration: 21.0,
    steps: [
      { at: 0, chip: '① AIを開く', label: '右上の「AI」を押す' },
      { at: 5.0, chip: '② 指示コピー', label: '指示文をコピー' },
      { at: 8.0, chip: '③ 外部AIで作成', label: '外部AIで回答を作る' },
      { at: 11.5, chip: '④ 回答を貼付', label: '回答を貼って確認' },
      { at: 16.6, chip: '⑤ 差分を反映', label: '差分を見て反映する' },
    ],
    setup: (s) => {
      s.loadFixture(sampleDoc(), { mode: 'review', aiOpen: false, leftOpen: true, rightOpen: false }, ISO_SAMPLE);
    },
    events: [
      { at: 5.0, run: (s) => s.click('[data-testid="ai-open"]') },
      { at: 7.3, run: (s) => s.ai.getState().setMethod('paste') },
      { at: 12.6, run: (s) => s.focusInput('[data-testid="ai-import-text"]') },
      { at: 12.9, run: (s) => s.setInput('[data-testid="ai-import-text"]', AI_SAMPLE_RESULT) },
      { at: 16.6, run: (s) => s.click('[data-testid="ai-check"]') },
      { at: 19.4, run: (s) => s.click('[data-testid="ai-apply"]') },
    ],
    cues: [
      {
        from: 0,
        to: 2.3,
        highlight: { kind: 'selector', selector: '[data-testid="ai-open"]', pad: 6 },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: '干渉や指摘の修正案を外部AIに作らせ、差分を確認して反映する',
          sub: '使う場所：右上の「AI」ボタン → 右のAIパネル（外部AIとコピペ連携）',
        },
      },
      {
        from: 2.3,
        to: 5.0,
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="ai-open"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="ai-open"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="ai-open"]' }, clickAt: 4.75 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 5.0,
        to: 8.0,
        zoom: { scale: 1.42, focus: { kind: 'selector', selector: '[data-testid="ai-copy"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="ai-copy"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="ai-copy"]' }, clickAt: 7.2 },
        mouseAction: { kind: 'left-click', sub: '指示文をコピー' },
      },
      {
        from: 8.0,
        to: 11.5,
        sceneCard: {
          kind: 'external-ai',
          badge: 'ステップ③ アプリの外での作業（外部AI）',
          flow: ['① コピーした指示文', '② ChatGPT / Copilot 等に貼って回答を作成', '③ AIが出した回答をコピー'],
          title: '普段お使いの外部AIに指示を貼り付け、返ってきた回答をコピーします',
          sub: '※ アプリ自体はAIと通信しないため、社内AIや各種チャットAIを安全に選んで使えます',
        },
      },
      {
        from: 11.5,
        to: 14.1,
        label: 'AIの回答欄に貼り付け',
        zoom: { scale: 1.42, focus: { kind: 'selector', selector: '[data-testid="ai-import-text"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="ai-import-text"]', pad: 6 },
        mouseAction: { kind: 'type', sub: 'Ctrl+V で回答を貼り付け' },
      },
      {
        from: 14.1,
        to: 16.6,
        label: '「変更内容を確認」を押す',
        zoom: { scale: 1.42, focus: { kind: 'selector', selector: '[data-testid="ai-check"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="ai-check"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="ai-check"]' }, clickAt: 16.35 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 16.6,
        to: 19.4,
        label: '変更点を確認して反映する',
        zoom: { scale: 1.38, focus: { kind: 'selector', selector: '[data-testid="ai-apply"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="ai-apply"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="ai-apply"]' }, clickAt: 19.15 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 19.4,
        to: 21.0,
        label: '修正案が装置に反映された！',
        callout: { target: { kind: 'part', nodeId: 'chute', radius: 60 }, badge: '修正案を反映完了！' },
      },
    ],
  },

  // 11. 案の分岐と比較（20.8s・ポップオーバー手順＋1.0× 2画面比較）
  {
    id: 'proposal-compare',
    group: 'レビュー・AI・比較',
    title: '案の分岐と比較',
    keywords: ['案', '分岐', '比較', '並べる', '別案', 'サイクル差', '違い', '提案'],
    duration: 20.8,
    steps: [
      { at: 0, chip: '① 案2に分ける', label: '今の案から案2を作る' },
      { at: 11.4, chip: '② 速度を変える', label: '案2の速度を750へ' },
      { at: 15.6, chip: '③ 案を比べる', label: '「案を比べる」を開く' },
      { at: 18.0, chip: '④ 並べて再生', label: '並べて差を比較！' },
    ],
    setup: (s) => {
      s.loadFixture(sampleDoc(), { mode: 'motion', selection: ['conveyor'], leftOpen: true, rightOpen: true }, ISO_SAMPLE);
    },
    events: [
      { at: 4.7, run: (s) => s.click('[data-testid="proposal-menu"]') },
      { at: 7.1, run: (s) => s.click('[data-testid="proposal-branch"]') },
      { at: 7.8, run: (s) => s.focusInput('[data-testid="proposal-name-input"]') },
      { at: 8.2, run: (s) => s.typeInput('[data-testid="proposal-name-input"]', '高速', false) },
      { at: 8.6, run: (s) => s.typeInput('[data-testid="proposal-name-input"]', '高速化案', false) },
      { at: 11.4, run: (s) => s.click('[data-testid="branch-submit"]') },
      {
        at: 11.45,
        run: (s) => {
          const a1 = s.doc.getState().doc.scenario.actions.find((a) => a.id === 'a1');
          if (a1) s.ops.selectStep(a1);
        },
      },
      { at: 12.3, run: (s) => s.focusInput('[data-testid="action-speed"]') },
      { at: 12.7, run: (s) => s.typeInput('[data-testid="action-speed"]', '7', false) },
      { at: 13.1, run: (s) => s.typeInput('[data-testid="action-speed"]', '75', false) },
      { at: 13.5, run: (s) => s.typeInput('[data-testid="action-speed"]', '750', false) },
      {
        at: 13.85,
        run: (s) => {
          s.typeInput('[data-testid="action-speed"]', '750', true);
          s.ops.updateAction('a1', 'コンベア高速化', (a) => void (a.speed = 750));
        },
      },
      { at: 18.0, run: (s) => s.click('[data-testid="mode-compare"]') },
    ],
    onFrame: (s, t) => {
      if (t >= 18.7) {
        const k = easeInOutCubic(clamp((t - 18.7) / 1.9));
        s.ui.getState().setTime(mix(0, 2.77, k));
      } else {
        s.ui.getState().setTime(0);
      }
    },
    cues: [
      {
        from: 0,
        to: 2.3,
        highlight: { kind: 'selector', selector: '[data-testid="proposal-menu"]', pad: 6 },
        sceneCard: {
          kind: 'intro',
          badge: 'これからやること',
          title: '今の案を残したまま別案（案2）を作り、2画面で並べて比べる',
          sub: '使う場所：左上の「案1」メニュー → 右パネル「速度」→ 上バー「案を比べる」',
        },
      },
      {
        from: 2.3,
        to: 4.7,
        label: '左上の「案1」を押す',
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="proposal-menu"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="proposal-menu"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="proposal-menu"]' }, clickAt: 4.45 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 4.7,
        to: 7.1,
        label: '「今の案から分ける」を押す',
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="proposal-branch"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="proposal-branch"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="proposal-branch"]' }, clickAt: 6.85 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 7.1,
        to: 9.5,
        label: '名前「高速化案」を入力',
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="proposal-name-input"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="proposal-name-input"]', pad: 5 },
        mouseAction: { kind: 'type', sub: '案の名前を入力' },
      },
      {
        from: 9.5,
        to: 11.4,
        label: '「分ける」を押して案2を作成',
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="branch-submit"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="branch-submit"]', pad: 5 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="branch-submit"]' }, clickAt: 11.15 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 11.4,
        to: 15.6,
        label: '案2の速度を 750 に上げる',
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="action-speed"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="action-speed"]', pad: 6 },
        mouseAction: { kind: 'type', sub: '750 と入力して確定' },
      },
      {
        from: 15.6,
        to: 18.0,
        label: '「案を比べる」を開く',
        zoom: { scale: 1.45, focus: { kind: 'selector', selector: '[data-testid="mode-compare"]' } },
        highlight: { kind: 'selector', selector: '[data-testid="mode-compare"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="mode-compare"]' }, clickAt: 17.75 },
        mouseAction: { kind: 'left-click' },
      },
      {
        from: 18.0,
        to: 20.8,
        label: '2案を並べて 0.41秒の差を確認！',
        highlight: { kind: 'selector', selector: '[data-testid="play"]', pad: 6 },
        cursor: { to: { kind: 'selector', selector: '[data-testid="play"]' }, clickAt: 18.7 },
        mouseAction: { kind: 'left-click', sub: '同時再生' },
      },
    ],
  },
];

export const MANUAL_BY_ID: Record<ManualId, ManualScenario> = Object.fromEntries(
  MANUAL_SCENARIOS.map((s) => [s.id, s]),
) as Record<ManualId, ManualScenario>;
