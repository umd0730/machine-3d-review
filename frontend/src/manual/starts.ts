// マニュアルごとの、始まりの装置。どれも「基本マニュアル」で作る、箱を運ぶ装置をもとにする。
import { createAction, createNode } from '../domain/factory';
import { createEmptyProject, createSampleProject } from '../domain/sample';
import type { NodeKind, NodeParamsMap, ProjectDoc, Review, SceneNode, Vec3 } from '../domain/types';
import type { ManualStart, StageCad } from './types';

export const DECK = 715; // 架台の天板の上面
export const BELT = 100; // コンベアの底からベルトの上面まで

function part<K extends NodeKind>(id: string, name: string, kind: K, parentId: string | null, position: Vec3, params: Partial<NodeParamsMap[K]> = {}, more: { rotation?: Vec3; color?: string } = {}): SceneNode {
  return createNode(kind, { id, name, parentId, transform: { position, rotation: more.rotation }, params, color: more.color });
}

const BOX_COLOR = '#e0a33a';
const FIXTURE_COLOR = '#8a929e';

/** 基本マニュアルを終えた状態の装置。 */
export function transferUnit(speed = 800, target = 1.5): ProjectDoc {
  const doc = createEmptyProject('箱を運ぶ装置');
  const conveyor = part('conveyor', 'ベルトコンベア 1', 'conveyor', 'frame', [0, 0, DECK]);
  doc.nodes = [part('frame', '架台 1', 'frame', null, [0, 0, 0]), conveyor, part('box', '直方体 1', 'box', 'conveyor', [-400, 0, BELT])];
  doc.scenario.actions = [createAction(conveyor, { id: 'feed', distance: 800, speed, carry: ['box'] })];
  doc.scenario.targetCycleTime = target;
  return doc;
}

export const sampleStart = (): ManualStart => ({ doc: createSampleProject(), mode: 'model' });

/** 架台から浮き、コンベアからも離れているセンサ。 */
export function floatingSensor(): ManualStart {
  const doc = transferUnit();
  doc.nodes.push(part('stand', 'センサ台', 'box', 'frame', [250, -230, DECK + 60], { width: 80, depth: 60, height: 110 }, { color: FIXTURE_COLOR }), part('sensor', '光電センサ 1', 'sensor', 'stand', [0, 0, 110]));
  return { doc, mode: 'model' };
}

/** センサとセンサ台が、架台とは別々に置かれている。 */
export function looseSensor(): ManualStart {
  const doc = transferUnit();
  doc.nodes.push(part('stand', 'センサ台', 'box', null, [250, -200, DECK], { width: 80, depth: 60, height: 110 }, { color: FIXTURE_COLOR }), part('sensor', '光電センサ 1', 'sensor', null, [250, -200, DECK + 110]));
  return { doc, mode: 'model' };
}

function withPusher(): ProjectDoc {
  const doc = transferUnit(800, 0);
  (doc.nodes[0].params as NodeParamsMap['frame']).depth = 1000;
  doc.nodes.push(
    part('pusher_base', 'シリンダ台', 'box', 'frame', [400, 415, DECK], { width: 90, depth: 60, height: 128 }, { color: FIXTURE_COLOR }),
    part('pusher', 'エアシリンダ 1', 'airCylinder', 'frame', [400, 505, DECK + 150], { stroke: 250, padSize: 80 }, { rotation: [0, 0, -90] }),
    part('receiver', '受け台', 'box', 'frame', [400, -245, DECK], { width: 260, depth: 260, height: BELT }, { color: '#a7b0bb' }),
  );
  return doc;
}
export const pusherStart = (): ManualStart => ({ doc: withPusher(), mode: 'motion' });

export function robotStart(): ManualStart {
  const doc = createEmptyProject('箱を移す装置');
  doc.nodes = [
    part('frame', '架台 1', 'frame', null, [0, 0, 0], { width: 1400, depth: 900, height: 600 }),
    part('robot', 'ロボット', 'robotArm', 'frame', [-180, 0, 615]),
    part('hand', '吸着ハンド', 'vacuumPad', 'robot', [540, 0, 450]),
    part('work', '箱', 'box', 'frame', [360, -200, 615], { width: 110, depth: 110, height: 80 }, { color: BOX_COLOR }),
    part('tray', 'コンテナ', 'tray', 'frame', [340, 220, 615]),
  ];
  return { doc, mode: 'motion' };
}

/** センサの取付板がベルトの上へ張り出していて、通る箱に当たる。 */
function withObstacle(): ProjectDoc {
  const doc = transferUnit();
  doc.nodes.push(
    part('stand', 'センサ台', 'box', 'frame', [150, -160, DECK], { width: 80, depth: 60, height: 150 }, { color: FIXTURE_COLOR }),
    part('plate', '取付板', 'box', 'stand', [0, 50, 150], { width: 80, depth: 160, height: 10 }, { color: '#a7b0bb' }),
    part('sensor', '光電センサ 1', 'sensor', 'plate', [0, 40, 10]),
  );
  return doc;
}
export const obstacleStart = (): ManualStart => ({ doc: withObstacle(), mode: 'model' });

export function reviewedStart(): ManualStart {
  const doc = withObstacle();
  const at = '2026-01-01T00:00:00.000Z';
  const review: Review = {
    id: 'review',
    no: 1,
    title: 'センサの取付板が箱に当たる',
    body: '',
    author: '生産技術',
    status: 'open',
    createdAt: at,
    updatedAt: at,
    // 直してもらう部品に付ける。AI連携では、付けた部品が「変えてよい部品」になる
    anchor: { nodeId: 'stand', local: [0, 130, 155] },
    camera: { position: [1500, -1650, 2000], target: [0, 0, 750] },
    time: 0.5,
    replies: [],
  };
  doc.reviews = [review];
  return { doc, mode: 'review' };
}

/** 「AIに直してもらう」で貼り付ける回答。センサ台をコンベアの外へ出す。 */
export const AI_ANSWER = [
  'センサ台を手前へ 80 mm ずらしました。',
  '```json',
  JSON.stringify({ format: 'machine-review-ai-result', version: 2, mode: 'update', partChanges: [{ partId: 'stand', position: [150, -240, DECK], reviewNos: [1] }] }),
  '```',
].join('\n');

const CAD: StageCad = {
  file: 'manual-cad.step',
  name: '押し出しユニット.step',
  parts: [
    {
      path: '0/0',
      name: '製品ケース',
      position: [-300, -40, 0],
      color: '#d9a441',
      shapes: [
        { size: [160, 160, 76] },
        { size: [172, 172, 10], offset: [0, 0, 76], color: '#c48f2f' },
        { size: [70, 14, 14], offset: [0, 0, 86], color: '#5b616b' },
      ],
    },
    {
      path: '0/1',
      name: '押し板',
      position: [150, 127, 0],
      color: '#4b525d',
      shapes: [{ size: [84, 10, 78], offset: [0, 0, 6] }, { size: [18, 240, 18], offset: [0, 127, 39], color: '#e8ebef', round: 'y' }],
    },
    {
      path: '0/2',
      name: 'シリンダ本体',
      position: [150, 300, 0],
      color: '#c3c9d1',
      shapes: [{ size: [62, 280, 62], offset: [0, 0, 17] }, { size: [68, 18, 68], offset: [0, -133, 14], color: '#4b525d' }, { size: [90, 200, 117], offset: [0, 30, -100], color: '#8a929e' }],
    },
  ],
};

export function cadStart(): ManualStart {
  const doc = createEmptyProject('押し出し装置');
  const work = part('work', '仮の箱', 'box', 'frame', [-300, -40, DECK + BELT], { width: 160, depth: 160, height: 90 }, { color: '#c3c8cf' });
  const pusher = part('pusher', '仮の押し板', 'box', 'frame', [150, 127, DECK + BELT], { width: 90, depth: 14, height: 90 });
  doc.nodes = [
    part('frame', '架台 1', 'frame', null, [0, 0, 0], { depth: 1000 }),
    part('conveyor', 'ベルトコンベア 1', 'conveyor', 'frame', [0, -40, DECK]),
    work,
    pusher,
    createNode('importRoot', { id: 'cad', name: CAD.name, parentId: null, transform: { position: [0, 0, DECK + BELT] }, params: { assetFile: CAD.file, sourcePath: '0' } }),
    ...CAD.parts.map((p) => createNode('importPart', { id: `cad${p.path}`, name: p.name, parentId: 'cad', transform: { position: p.position }, params: { assetFile: CAD.file, sourcePath: p.path }, color: p.color })),
  ];
  doc.assets = [{ file: CAD.file, name: CAD.name, format: 'step', size: 1, sha256: '', imported: '', unitScale: 1 }];
  doc.scenario.actions = [
    createAction(work, { id: 'carry', name: '箱を運ぶ', distance: 450, speed: 500 }),
    createAction(pusher, { id: 'push', name: '押し出す', axis: '-y', distance: 200, speed: 400, carry: ['work'], carryAfter: 80, start: { type: 'afterEnd', refs: ['carry'], delay: 0 } }),
    createAction(pusher, { id: 'back', name: '戻る', axis: '+y', distance: 200, speed: 400, start: { type: 'afterEnd', refs: ['push'], delay: 0 } }),
  ];
  return { doc, mode: 'model', cad: CAD };
}

/** 目標の 1.5 秒を超えている、速度を上げる前の装置。 */
export const slowStart = (): ManualStart => ({ doc: transferUnit(400), mode: 'motion' });
export const finishedStart = (): ManualStart => ({ doc: transferUnit(), mode: 'model' });
