// サンプル装置「ワーク押出し搬送ユニット」と動作シナリオ。
// コンベアでワークを運び、ストッパで止め、押出しシリンダで排出シュートへ押し出す。

import { createAction, createNode } from './factory';
import { firstProposal } from './proposals';
import { PROJECT_FORMAT, PROJECT_VERSION, type ProjectDoc, type Review, type SceneNode } from './types';

const now = () => new Date().toISOString();

export function createEmptyProject(name = '新しい装置'): ProjectDoc {
  const t = now();
  const proposal = firstProposal(t);
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    meta: { name, stage: 'concept', createdAt: t, updatedAt: t, author: '' },
    nodes: [],
    assets: [],
    scenario: { actions: [], points: [], targetCycleTime: 0 },
    reviews: [],
    proposals: [proposal],
    activeProposalId: proposal.id,
  };
}

export function createSampleProject(): ProjectDoc {
  const doc = createEmptyProject('ワーク押出し搬送ユニット');
  doc.meta.author = '生産技術';
  const TOP = 715; // 架台天板の上面
  const BELT = 100; // コンベア原点からベルト上面まで

  const frame = createNode('frame', { id: 'frame', name: '架台 1400×1000', params: { width: 1400, depth: 1000, height: 700, pipe: 40 } });
  const conveyor = createNode('conveyor', {
    id: 'conveyor',
    name: 'ベルトコンベア L1000',
    parentId: frame.id,
    transform: { position: [0, 60, TOP] },
    params: { length: 1000, width: 200, beltHeight: 90 },
  });
  const work = createNode('box', {
    id: 'work',
    name: 'ワーク 120角',
    parentId: frame.id,
    transform: { position: [-420, 60, TOP + BELT] },
    params: { width: 120, height: 90, depth: 120 },
    color: '#e0a33a',
  });
  const gate = createNode('group', { id: 'gate', name: 'ストッパ門型フレーム', parentId: frame.id, transform: { position: [275, 60, TOP] } });
  const gatePosts: SceneNode[] = [150, -150].map((y, i) =>
    createNode('box', {
      id: `gate_post_${i}`,
      name: i === 0 ? '支柱 奥' : '支柱 手前',
      parentId: gate.id,
      transform: { position: [0, y, 0] },
      params: { width: 40, height: 470, depth: 40 },
      color: '#8a929e',
    }),
  );
  const gateBeam = createNode('box', {
    id: 'gate_beam',
    name: '梁',
    parentId: gate.id,
    transform: { position: [0, 0, 470] },
    params: { width: 60, height: 40, depth: 340 },
    color: '#8a929e',
  });
  // 下向き：シリンダの +X を −Z に向ける
  const stopper = createNode('airCylinder', {
    id: 'stopper',
    name: 'ストッパシリンダ',
    parentId: gate.id,
    transform: { position: [0, 0, 470], rotation: [0, 90, 0] },
    params: { bore: 25, stroke: 100, rodLength: 60, padSize: 40 },
  });
  const bracket = createNode('box', {
    id: 'pusher_bracket',
    name: 'シリンダ取付ブラケット',
    parentId: frame.id,
    transform: { position: [190, 415, TOP] },
    params: { width: 90, height: 133, depth: 40 },
    color: '#8a929e',
  });
  // 手前向き：先端の面はワークの奥側の面から 10 mm 離れている
  const pusher = createNode('airCylinder', {
    id: 'pusher',
    name: '押出しシリンダ',
    parentId: frame.id,
    transform: { position: [190, 505, TOP + BELT + 55], rotation: [0, 0, -90] },
    params: { bore: 32, stroke: 260, rodLength: 40, padSize: 100 },
  });
  const chute = createNode('group', { id: 'chute', name: '排出シュート', parentId: frame.id, transform: { position: [190, -300, TOP] } });
  const chuteParts: SceneNode[] = [
    createNode('box', {
      id: 'chute_plate',
      name: 'シュート板',
      parentId: chute.id,
      transform: { position: [0, 0, 80], rotation: [15, 0, 0] },
      params: { width: 260, height: 10, depth: 380 },
      color: '#a7b0bb',
    }),
    ...[-135, 135].map((x, i) =>
      createNode('box', {
        id: `chute_wall_${i}`,
        name: i === 0 ? 'ガイド 左' : 'ガイド 右',
        parentId: chute.id,
        transform: { position: [x, 0, 80], rotation: [15, 0, 0] },
        params: { width: 10, height: 60, depth: 380 },
        color: '#a7b0bb',
      }),
    ),
    createNode('box', {
      id: 'chute_post',
      name: '支え',
      parentId: chute.id,
      transform: { position: [0, -120, 0] },
      params: { width: 40, height: 40, depth: 40 },
      color: '#8a929e',
    }),
  ];
  const sensor = createNode('sensor', {
    id: 'sensor',
    name: '光電センサ S1',
    parentId: frame.id,
    transform: { position: [130, -75, TOP + BELT + 20] },
  });

  doc.nodes = [frame, conveyor, work, sensor, gate, ...gatePosts, gateBeam, stopper, bracket, pusher, chute, ...chuteParts];

  const a1 = createAction(conveyor, { id: 'a1', name: 'コンベア搬送', axis: '+x', distance: 610, speed: 500, accelTime: 0.25, carry: [work.id] });
  const a2 = createAction(stopper, { id: 'a2', name: 'ストッパ下降', axis: '+x', distance: 100, speed: 400, accelTime: 0.05 });
  const a3 = createAction(null, { id: 'a3', name: 'センサ検知待ち', type: 'wait', waitTime: 0.2, start: { type: 'afterEnd', refs: ['a1'], delay: 0 } });
  const a4 = createAction(pusher, {
    id: 'a4',
    name: '押出し 前進',
    axis: '+x',
    distance: 260,
    speed: 520,
    accelTime: 0.1,
    carry: [work.id],
    carryAfter: 10,
    start: { type: 'afterEnd', refs: ['a3'], delay: 0 },
  });
  const a5 = createAction(pusher, {
    id: 'a5',
    name: '押出し 後退',
    axis: '-x',
    distance: 260,
    speed: 650,
    accelTime: 0.1,
    start: { type: 'afterEnd', refs: ['a4'], delay: 0 },
  });
  const a6 = createAction(stopper, {
    id: 'a6',
    name: 'ストッパ上昇',
    axis: '-x',
    distance: 100,
    speed: 400,
    accelTime: 0.05,
    start: { type: 'afterEnd', refs: ['a4'], delay: 0 },
  });
  doc.scenario = { actions: [a1, a2, a3, a4, a5, a6], points: [], targetCycleTime: 3.0 };

  const t = now();
  const review = (r: Partial<Review> & Pick<Review, 'id' | 'no' | 'title' | 'anchor' | 'camera' | 'time' | 'status'>): Review => ({
    body: '',
    author: '生産技術 山田',
    createdAt: t,
    updatedAt: t,
    replies: [],
    ...r,
  });
  doc.reviews = [
    review({
      id: 'r1',
      no: 1,
      title: '押出し時にワークがシュート縁へ接触する懸念',
      body: '前進端の手前でワーク下面がシュート板の縁に当たりそうです。シュート高さを 10mm 下げる案を検討してください。',
      status: 'open',
      anchor: { nodeId: 'chute', local: [0, 175, 110] },
      camera: { position: [1250, -1450, 1250], target: [150, -120, 800] },
      time: 2.1,
    }),
    review({
      id: 'r2',
      no: 2,
      title: 'ストッパ下降を 0.1s 早められるか確認',
      body: 'サイクル短縮のため、ストッパ下降をコンベア搬送の開始前に終えられるか確認したい。',
      author: '設備メーカー 担当',
      status: 'progress',
      anchor: { nodeId: 'stopper', local: [235, 0, 0] },
      camera: { position: [1400, -900, 1350], target: [275, 60, 900] },
      time: 0.3,
      replies: [{ id: 'rr1', author: '生産技術 山田', text: '電磁弁の応答を含めて 0.05s 程度なら可能と見込んでいます。', createdAt: t }],
    }),
    review({
      id: 'r3',
      no: 3,
      title: 'センサ取付ブラケットの寸法確認',
      status: 'done',
      anchor: { nodeId: 'sensor', local: [0, 0, 40] },
      camera: { position: [700, -1100, 1150], target: [130, -60, 830] },
      time: 1.5,
    }),
  ];
  return doc;
}
