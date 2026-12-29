import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/project-v1.json';
import { createAction, createNode, KIND_INFO } from './factory';
import { handPosition, linkPose, mountTransform, type Robot } from './linkage';
import { Y_UP_TO_Z_UP } from './migrate';
import { buildPoseIndex, frameWorldMatrix, ownMatrix, transformMatrix } from './pose';
import { makeProfile, positionAt, timeAt } from './profile';
import { pointPose, poseProblem } from './robot';
import { createEmptyProject } from './sample';
import { computeSchedule } from './schedule';
import { parseProject, serializeProject } from './serialize';
import { nodeMap, removeNodes, transferBindings } from './tree';
import type { Action, NodeKind, RobotPoint, SceneNode, Vec3 } from './types';

const near = (a: number, b: number, eps = 1e-3) => expect(Math.abs(a - b)).toBeLessThan(eps);
const origin = (m: Matrix4) => new Vector3().setFromMatrixPosition(m);

function simulate(nodes: SceneNode[], actions: Action[], points: RobotPoint[] = []) {
  const schedule = computeSchedule({ nodes, scenario: { actions, points } });
  const index = buildPoseIndex(schedule, nodes);
  const at = (id: string, t: number) => frameWorldMatrix(nodeMap(nodes), id, index, t);
  return { schedule, at, pos: (id: string, t: number) => origin(at(id, t)) };
}

describe('旧形式（Yが上）からの変換', () => {
  const { doc, migrated } = parseProject(JSON.stringify(fixture.project));
  const index = buildPoseIndex(computeSchedule(doc), doc.nodes);
  it('変換したことを知らせ、新しい形式で保存すると変換は1回だけになる', () => {
    expect(migrated).toBe(true);
    const again = parseProject(serializeProject(doc));
    expect(again.migrated).toBe(false);
    expect(again.doc.nodes).toEqual(doc.nodes);
  });
  it('どの時刻でも、部品の位置と向きが換算前と一致する', () => {
    const cylinder = new Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1);
    for (const [t, poses] of Object.entries(fixture.world))
      for (const [id, elements] of Object.entries(poses as Record<string, number[]>)) {
        const basis = doc.nodes.find((n) => n.id === id)!.kind === 'airCylinder' ? cylinder : Y_UP_TO_Z_UP;
        const expected = Y_UP_TO_Z_UP.clone().multiply(new Matrix4().fromArray(elements)).multiply(basis.clone().invert());
        const actual = frameWorldMatrix(nodeMap(doc.nodes), id, index, Number(t));
        expected.elements.forEach((v, i) => {
          if (Math.abs(v - actual.elements[i]) > (i >= 12 ? 0.02 : 1e-4)) throw new Error(`${id} t=${t} [${i}] ${v} != ${actual.elements[i]}`);
        });
      }
  });
  it('エアシリンダの前進は +X、回転軸は上向きの +Z になる', () => {
    expect(doc.scenario.actions.find((a) => a.id === 'b2')!.axis).toBe('+x');
    expect(doc.scenario.actions.find((a) => a.id === 'b1')).toMatchObject({ axis: '+z', pivot: [10, -20, 0] });
  });
});

describe('位置から時刻を求める', () => {
  it('positionAt の逆になる', () => {
    for (const p of [makeProfile(260, 520, 0.1), makeProfile(10, 500, 0.5), makeProfile(100, 50, 0)])
      for (const k of [0, 0.05, 0.3, 0.5, 0.8, 0.99]) near(positionAt(p, timeAt(p, p.distance * k)), p.distance * k, 1e-6);
  });
});

describe('運ぶワーク', () => {
  const work = createNode('box', { id: 'w', transform: { position: [0, 0, 100] } });
  const conveyor = createNode('conveyor', { id: 'c' });
  const pusher = createNode('airCylinder', { id: 'p', transform: { position: [500, 300, 100], rotation: [0, 0, -90] } });
  const feed = createAction(conveyor, { id: 'a', axis: '+x', distance: 500, speed: 500, accelTime: 0, carry: ['w'] });
  const push = createAction(pusher, { id: 'b', axis: '+x', distance: 100, speed: 100, accelTime: 0, carry: ['w'], carryAfter: 30, start: { type: 'afterEnd', refs: ['a'], delay: 0 } });
  const back = createAction(pusher, { id: 'd', axis: '-x', distance: 100, speed: 100, accelTime: 0, start: { type: 'afterEnd', refs: ['b'], delay: 0 } });

  it('コンベアで送り、当たってから押し、戻るときはその場に残る', () => {
    const { pos } = simulate([conveyor, pusher, work], [feed, push, back]);
    near(pos('w', 0.5).x, 250);
    near(pos('w', 1.2).x, 500);
    near(pos('w', 1.2).y, 0); // まだ当たっていない
    near(pos('w', 1.8).y, -50);
    near(pos('w', 2).y, -70);
    near(pos('w', 3).y, -70);
    near(pos('w', 3).x, 500);
  });
  it('どの順に時刻を見ても同じ位置になる', () => {
    const a = simulate([conveyor, pusher, work], [feed, push, back]);
    const b = simulate([conveyor, pusher, work], [feed, push, back]);
    b.pos('w', 3);
    for (const t of [2.5, 0.3, 1.9, 1.1]) near(a.pos('w', t).distanceTo(b.pos('w', t)), 0, 1e-9);
  });
  it('回転台に載せると、位置も向きも一緒に回る', () => {
    const table = createNode('turntable', { id: 't' });
    const w = createNode('box', { id: 'w', transform: { position: [100, 0, 80] } });
    const turn = createAction(table, { id: 'a', distance: 90, speed: 90, accelTime: 0, carry: ['w'] });
    const { at, pos } = simulate([table, w], [turn]);
    near(pos('w', 1).x, 0);
    near(pos('w', 1).y, 100);
    near(new Vector3(1, 0, 0).transformDirection(at('w', 1)).y, 1);
  });
  it('ロボットの親子が同時に動くときは、先端側に付いていく', () => {
    const axis = createNode('linearAxis', { id: 'x' });
    const robot = createNode('scaraRobot', { id: 'r', parentId: 'x' });
    const w = createNode('box', { id: 'w', transform: { position: [300, 0, 0] } });
    const { pos } = simulate(
      [axis, robot, w],
      [createAction(axis, { id: 'a', distance: 100, speed: 100, accelTime: 0, carry: ['w'] }), createAction(robot, { id: 'b', axis: '+y', distance: 50, speed: 50, accelTime: 0, carry: ['w'] })],
    );
    near(pos('w', 1).x, 400);
    near(pos('w', 1).y, 50);
  });
  it('互いに運び合う指定や、自分の子部品の指定では壊れない', () => {
    const a = createNode('box', { id: 'a' });
    const b = createNode('box', { id: 'b' });
    const { pos } = simulate([a, b], [createAction(a, { id: '1', distance: 100, speed: 100, accelTime: 0, carry: ['b'] }), createAction(b, { id: '2', distance: 100, speed: 100, accelTime: 0, carry: ['a'] })]);
    expect(Number.isFinite(pos('a', 1).x)).toBe(true);
    expect(Number.isFinite(pos('b', 1).x)).toBe(true);
    const child = createNode('box', { id: 'k', parentId: 'c' });
    const s = simulate([conveyor, child], [createAction(conveyor, { id: 'a', distance: 100, speed: 100, accelTime: 0, carry: ['k'] })]);
    near(s.pos('k', 1).x, 100);
  });
});

describe('ロボットの関節', () => {
  it('アームの先が、手先の位置に届く', () => {
    const arm = createNode('robotArm') as Extract<SceneNode, { kind: 'robotArm' }>;
    const [x, y, z] = handPosition(arm);
    for (const d of [[0, 0, 0], [100, 200, -150], [-250, -300, 100]] as const) {
      const pose = linkPose(arm, new Matrix4().makeTranslation(d[0], d[1], d[2]))!;
      expect(pose.problem).toBeNull();
      const wrist = new Vector3(0.46 * 900, 0, 0).applyMatrix4(pose.links[2]);
      near(wrist.distanceTo(new Vector3(x + d[0], y + d[1], z + d[2] + 90)), 0);
      near(new Vector3(0.46 * 900, 0, 0).applyMatrix4(pose.links[1]).distanceTo(origin(pose.links[2])), 0);
    }
  });
  it('届かない位置では、その理由を返す', () => {
    expect(linkPose(createNode('robotArm'), new Matrix4().makeTranslation(900, 0, 0))!.problem).toMatch(/届きません/);
    expect(linkPose(createNode('scaraRobot'), new Matrix4().makeTranslation(0, 0, -200))!.problem).toMatch(/ストローク/);
    expect(linkPose(createNode('gripper'), new Matrix4().makeTranslation(-40, 0, 0))!.problem).toMatch(/閉じ/);
  });
});

describe('極端な寸法', () => {
  it.each([
    createNode('lifter', { params: { width: 0.001 } }),
    createNode('conveyor', { params: { length: 1e12 } }),
  ])('動く部分の数を抑え、画面を固めない：$kind', (node) => {
    expect(linkPose(node, new Matrix4())!.links.length).toBeLessThanOrEqual(800);
  });
});

describe('取り付け位置', () => {
  it('ハンドはロボットの手先に、取付面を合わせて付く', () => {
    const robot = createNode('robotArm') as Extract<SceneNode, { kind: 'robotArm' }>;
    expect(mountTransform(robot, createNode('gripper'))).toEqual({ position: handPosition(robot), rotation: [0, 0, 0] });
    expect(mountTransform(createNode('frame'), createNode('box'))!.position).toEqual([0, 0, 715]);
    expect(mountTransform(createNode('sensor'), createNode('box'))).toBeNull();
  });
  it('追加できる部品には、AI に渡す寸法の説明がある', () => {
    for (const k of Object.keys(KIND_INFO) as NodeKind[]) if (KIND_INFO[k].addable && k !== 'group') expect(KIND_INFO[k].shape).toBeTruthy();
  });
});

describe('ロボットの登録位置', () => {
  const robot = createNode('robotArm', { id: 'r', transform: { position: [100, 200, 50], rotation: [0, 0, 30] } });
  const scara = createNode('scaraRobot', { id: 's' });
  const hand = (kind: 'robotArm' | 'scaraRobot') => {
    const n = kind === 'robotArm' ? robot : scara;
    return createNode('box', { id: 'h', parentId: n.id, transform: { position: handPosition(n as Robot) } });
  };
  const point = (id: string, nodeId: string, position: Vec3, rotation: Vec3 = [0, 0, 0]): RobotPoint => ({ id, name: id, nodeId, position, rotation });
  const go = (id: string, node: SceneNode, pointId: string, after: string | null, opts: Partial<Action> = {}) =>
    createAction(node, { id, type: 'point', pointId, speed: 400, accelTime: 0.1, start: after ? { type: 'afterEnd', refs: [after], delay: 0 } : undefined, ...opts });
  const inRobot = (n: SceneNode, world: Matrix4) => transformMatrix(n.transform).invert().multiply(world);

  it('関節・直線のどちらでも、登録した位置と向きにぴったり届く', () => {
    const points = [point('p1', 'r', [300, 400, 200], [0, 0, 90]), point('p2', 'r', [-450, 150, 350], [10, -20, 45])];
    for (const path of ['joint', 'line'] as const) {
      const { at, schedule } = simulate([robot, hand('robotArm')], [go('a', robot, 'p1', null, { path }), go('b', robot, 'p2', 'a', { path }), go('c', robot, 'p1', 'b', { path, approach: 80 })], points);
      expect(schedule.errorCount).toBe(0);
      const check = (t: number, expected: Matrix4) => expected.elements.forEach((v, i) => near(inRobot(robot, at('h', t)).elements[i], v, 1e-6));
      check(schedule.items.get('a')!.end, transformMatrix(points[0]));
      check(schedule.items.get('b')!.end, transformMatrix(points[1]));
      check(schedule.items.get('c')!.end + 1, transformMatrix({ position: [300, 400, 280], rotation: [0, 0, 90] }));
    }
  });
  it('途中で飛ばずに、指定した速さで動く', () => {
    const points = [point('p1', 'r', [-500, 200, 250])];
    const { pos, schedule } = simulate([robot, hand('robotArm')], [go('a', robot, 'p1', null)], points);
    const s = schedule.items.get('a')!;
    expect(s.duration).toBeGreaterThan(1);
    let fastest = 0;
    for (let t = 0; t < s.end; t += 0.01) fastest = Math.max(fastest, pos('h', t).distanceTo(pos('h', t + 0.01)) / 0.01);
    expect(fastest).toBeLessThan(400 * 1.02);
    expect(fastest).toBeGreaterThan(400 * 0.9);
  });
  it('関節の動きは土台を避けて回り込み、直線の動きは土台に近すぎると知らせる', () => {
    const points = [point('p1', 'r', [-540, 1, 200])];
    const problems = (path: 'joint' | 'line') => {
      const { schedule } = simulate([robot], [go('a', robot, 'p1', null, { path })], points);
      const s = schedule.items.get('a')!;
      return Array.from({ length: 21 }, (_, i) => linkPose(robot, ownMatrix(s, (s.end * i) / 20))!.problem).filter(Boolean);
    };
    expect(problems('joint')).toEqual([]);
    expect(problems('line').length).toBeGreaterThan(0);
  });
  it('スカラロボットも届き、傾けた向きと届かない位置は理由を返す', () => {
    const points = [point('p1', 's', [-100, 380, 260], [0, 0, 120])];
    const { at, schedule } = simulate([scara, hand('scaraRobot')], [go('a', scara, 'p1', null)], points);
    transformMatrix(points[0]).elements.forEach((v, i) => near(at('h', schedule.cycleTime).elements[i], v, 1e-6));
    expect(poseProblem(scara as Robot, pointPose(points[0]))).toBeNull();
    expect(poseProblem(scara as Robot, pointPose({ position: [-100, 380, 260], rotation: [30, 0, 0] }))).toMatch(/傾け/);
    expect(poseProblem(robot as Robot, pointPose({ position: [2000, 0, 200], rotation: [0, 0, 0] }))).toMatch(/届きません/);
  });
  it('一覧の順や、方向と距離で動かす工程が混ざっても、始まる時点の位置から動く', () => {
    const points = [point('p1', 'r', [400, 300, 300])];
    const down = createAction(robot, { id: 'd', axis: '-z', distance: 50, speed: 100, accelTime: 0, start: { type: 'afterEnd', refs: ['a'], delay: 0 } });
    const up = go('b', robot, 'p1', 'd', { path: 'line', speed: 100, accelTime: 0 });
    const { pos, schedule } = simulate([robot, hand('robotArm')], [up, down, go('a', robot, 'p1', null)], points);
    expect(schedule.errorCount).toBe(0);
    near(schedule.items.get('b')!.duration, 0.5);
    near(pos('h', schedule.items.get('d')!.end).z, 300 + 50 - 50);
    near(pos('h', schedule.cycleTime).z, 350);
  });
  it('ほかの動きと重なる・位置が無い・ロボットでない工程は、理由を示して止める', () => {
    const points = [point('p1', 'r', [400, 300, 300])];
    const error = (nodes: SceneNode[], list: Action[], id: string) => simulate(nodes, list, points).schedule.items.get(id)!.error;
    const slide = createAction(robot, { id: 'x', distance: 100, speed: 50 });
    expect(error([robot], [slide, go('a', robot, 'p1', null, { start: { type: 'withStart', refs: ['x'], delay: 0.1 } })], 'a')).toMatch(/「.+」が終わる前/);
    expect(error([robot], [go('a', robot, 'none', null)], 'a')).toMatch(/位置が選ばれていません/);
    expect(error([scara], [go('a', scara, 'p1', null)], 'a')).toMatch(/位置が選ばれていません/);
    const box = createNode('box', { id: 'b' });
    expect(error([box], [go('a', box, 'p1', null)], 'a')).toMatch(/ロボットだけ/);
    expect(error([robot], [go('a', robot, 'none', null), go('b', robot, 'p1', 'a')], 'b')).toMatch(/基準の工程/);
  });
  it('つかんだワークは手先に付いて動き、放した位置に残る', () => {
    const work = createNode('box', { id: 'w', transform: { position: [600, 300, 100] } });
    const points = [point('p1', 'r', [400, 300, 300]), point('p2', 'r', [-300, 400, 300])];
    const { at, schedule } = simulate([robot, hand('robotArm'), work], [go('a', robot, 'p1', null), go('b', robot, 'p2', 'a', { carry: ['w'] }), go('c', robot, 'p1', 'b')], points);
    const rel = (t: number) => at('h', t).invert().multiply(at('w', t));
    const [t1, t2] = [schedule.items.get('b')!.start, schedule.items.get('b')!.end];
    for (const t of [(t1 + t2) / 2, t2]) rel(t).elements.forEach((v, i) => near(v, rel(t1).elements[i], 1e-6));
    near(origin(at('w', t2)).distanceTo(origin(at('w', schedule.cycleTime))), 0, 1e-6);
  });
  it('保存して開き直しても残り、ロボットを消すと位置も消える', () => {
    const doc = createEmptyProject();
    doc.nodes = [robot, scara];
    doc.scenario = { actions: [go('a', robot, 'p1', null, { path: 'line', approach: 30 })], points: [point('p1', 'r', [400, 300, 300], [0, 0, 15]), point('p2', 's', [300, 0, 300])], targetCycleTime: 0 };
    const back = parseProject(serializeProject(doc)).doc;
    expect(back.scenario).toEqual(doc.scenario);
    const swapped = structuredClone(doc);
    expect(transferBindings(swapped, 'r', 's')).toMatchObject({ actions: 1, kept: 0 });
    const [a, b] = [swapped, doc].map((d) => transformMatrix(d.nodes.find((n) => n.id === d.scenario.points[0].nodeId)!.transform).multiply(transformMatrix(d.scenario.points[0])));
    a.elements.forEach((v, i) => near(v, b.elements[i], 0.01));
    const kept = structuredClone(doc);
    kept.nodes.push(createNode('box', { id: 'b' }));
    expect(transferBindings(kept, 'r', 'b')).toMatchObject({ actions: 0, kept: 1 });
    removeNodes(back, ['r']);
    expect(back.scenario).toMatchObject({ actions: [], points: [{ id: 'p2' }] });
  });
});
