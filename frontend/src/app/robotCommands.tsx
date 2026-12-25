// ロボットの登録位置と、「取って置く」工程の操作。
import { createAction } from '../domain/factory';
import { ownMotion } from '../domain/pose';
import { newId, removePoint } from '../domain/tree';
import type { Action, PathType, RobotPoint, Transform, Vec3 } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { confirm, notify } from '../ui/feedback';
import { currentPose, graspPose, gripTravel, placePose, pointProblem, pointsOf, rimHeight, robotOf, toolOf } from '../viewport/teach';
import { addAction, updateAction } from './commands';

const st = () => useDocument.getState();
const ui = () => useUi.getState();
const round = (v: Vec3) => v.map((x) => Math.round(x * 100) / 100 + 0) as Vec3;

/** 重ならない名前。同じ名前があれば番号を付ける。 */
function freeName(robotId: string, base: string, always = false): string {
  const used = new Set(pointsOf(robotId).map((p) => p.name));
  if (!always && !used.has(base)) return base;
  let n = always ? 1 : 2;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

const makePoint = (robotId: string, name: string, pose: Transform): RobotPoint => ({ id: newId('p'), name, nodeId: robotId, position: round(pose.position), rotation: round(pose.rotation) });

/** 画面の時刻での手先の位置を登録し、3D で直せる状態にする。 */
export function addPoint(robotId: string) {
  const robot = robotOf(robotId);
  if (!robot) return;
  const p = makePoint(robotId, freeName(robotId, '位置', true), currentPose(robot, ui().time));
  st().apply('手先の位置を登録', (d) => void d.scenario.points.push(p));
  ui().setTeachPoint(p.id);
}

export function updatePoint(id: string, label: string, recipe: (p: RobotPoint) => void, mergeKey?: string) {
  st().apply(
    label,
    (d) => {
      const p = d.scenario.points.find((x) => x.id === id);
      if (p) recipe(p);
    },
    mergeKey && `${mergeKey}:${id}`,
  );
}

/** 登録位置を、部品を上からつかむ位置に合わせる。 */
export function alignPoint(id: string, partId: string, t = ui().time) {
  const robot = robotOf(st().doc.scenario.points.find((p) => p.id === id)?.nodeId);
  const pose = robot && graspPose(robot, partId, t);
  if (!pose) return notify('warning', '位置を合わせられません', '形のある部品を選んでください。');
  updatePoint(id, '登録位置を部品に合わせる', (p) => Object.assign(p, { position: round(pose.position), rotation: round(pose.rotation) }));
}

export const actionsAt = (actions: Action[], pointId: string) => actions.filter((a) => a.type === 'point' && a.pointId === pointId);

export async function deletePoint(id: string) {
  const { doc } = st();
  const p = doc.scenario.points.find((x) => x.id === id);
  if (!p) return;
  const count = actionsAt(doc.scenario.actions, id).length;
  if (count) {
    const r = await confirm('登録した位置を削除しますか？', <p>「{p.name}」へ動かす工程 {count} 件も削除し、後続の工程の開始条件はつなぎ直します。「元に戻す」で戻せます。</p>, [
      { value: 'delete', label: '削除する', appearance: 'primary', danger: true },
    ]);
    if (r !== 'delete') return;
  }
  st().apply('登録位置を削除', (d) => removePoint(d, id));
  const { selectedActionId, teachPointId } = ui();
  if (teachPointId === id) ui().setTeachPoint(null);
  if (selectedActionId && !st().doc.scenario.actions.some((a) => a.id === selectedActionId)) ui().selectAction(null);
}

/** 登録した位置へ動かす工程を、最後に追加する。 */
export function addPointAction(pointId: string) {
  const p = st().doc.scenario.points.find((x) => x.id === pointId);
  if (p) addAction(p.nodeId, 'point', { name: `${p.name}へ`, pointId });
}

/** 工程を「登録位置へ」に変える。位置がまだ無ければ、いまの移動先を登録して使う。 */
export function switchToPoint(a: Action) {
  const robot = robotOf(a.nodeId);
  if (!robot) return;
  const known = pointsOf(robot.id);
  const added = known.length ? null : makePoint(robot.id, freeName(robot.id, '位置', true), currentPose(robot, st().schedule.items.get(a.id)?.end ?? 0));
  st().apply('動きの種類を変更', (d) => {
    if (added) d.scenario.points.push(added);
    const x = d.scenario.actions.find((y) => y.id === a.id);
    if (!x) return;
    // 直動だった工程は、まっすぐな動きのままにする
    x.path = x.type === 'linear' ? 'line' : 'joint';
    x.type = 'point';
    if (!known.some((p) => p.id === x.pointId)) x.pointId = added?.id ?? known[known.length - 1].id;
  });
}

/** 工程の終わりの手先の位置を新しく登録し、動かす先にする。 */
export function addPointForAction(a: Action) {
  const robot = robotOf(a.nodeId);
  const s = st().schedule.items.get(a.id);
  if (!robot) return;
  const p = makePoint(robot.id, freeName(robot.id, '位置', true), currentPose(robot, s && !s.error ? s.end : 0));
  st().apply('手先の位置を登録', (d) => {
    d.scenario.points.push(p);
    const x = d.scenario.actions.find((y) => y.id === a.id);
    if (x) Object.assign(x, { pointId: p.id, approach: 0 });
  });
}

export const setPath = (id: string, path: PathType) => updateAction(id, '動き方を変更', (a) => void (a.path = path));

// ---------------- 取って置く ----------------

export interface PickPlaceForm {
  robotId: string;
  workId: string;
  /** 登録位置の id。空ならワークの真上から決める */
  pick: string;
  /** 登録位置の id か、置き先の部品（part:id） */
  place: string;
  /** 上で待つ高さ mm */
  lift: number;
  speed: number;
  /** 下降・上昇の速度 */
  slowSpeed: number;
}

/** 取って置くのに使う、手先の位置を求める。決められなければ、その理由。 */
function planPickPlace(f: PickPlaceForm, t: number) {
  const { doc } = st();
  const robot = robotOf(f.robotId);
  const name = (id: string) => doc.nodes.find((n) => n.id === id)?.name ?? '部品';
  const point = (id: string) => doc.scenario.points.find((p) => p.id === id && p.nodeId === f.robotId);
  if (!robot) return '動かすロボットが見つかりません';
  if (!f.workId) return '運ぶワークを選んでください';
  if (!f.place) return '置く位置を選んでください';
  const created: RobotPoint[] = [];
  const add = (base: string, pose: Transform) => {
    const p = makePoint(robot.id, freeName(robot.id, base), pose);
    created.push(p);
    return p;
  };
  let pick = point(f.pick);
  if (!pick) {
    const pose = graspPose(robot, f.workId, t);
    if (!pose) return 'ワークの形が分からないため、取る位置を決められません';
    pick = add(`${name(f.workId)}を取る`, pose);
  }
  let place = point(f.place);
  if (!place) {
    const target = f.place.replace(/^part:/, '');
    const pose = placePose(robot, f.workId, pick, target, t);
    if (!pose) return '置き先の形が分からないため、置く位置を決められません';
    place = add(`${name(target)}に置く`, pose);
  }
  return { robot, pick, place, created, workName: name(f.workId) };
}

/** 上へ → 下降 → つかむ → 持ち上げ → 置く位置の上へ → 下降 → 放す → 退避 の工程を、最後に続けて作る。作れなければその理由。 */
export function createPickPlace(f: PickPlaceForm): string | null {
  const { schedule, doc, poseIndex, apply } = st();
  const last = schedule.timeline.reduce<(typeof schedule.timeline)[number] | null>((a, b) => (a && a.end >= b.end ? a : b), null);
  const t = last?.end ?? 0;
  const plan = planPickPlace(f, t);
  if (typeof plan === 'string') return plan;
  const { robot, pick, place, created, workName } = plan;
  const tool = toolOf(robot);
  const grip = gripTravel(robot, pick, f.workId, t);
  if (grip?.problem) return grip.problem;

  // コンテナから出し入れするときは、縁を 30 mm 以上越える高さまで上げる
  const liftAt = (p: RobotPoint) => {
    const rim = rimHeight(robot, f.workId, pick, p, t);
    return rim ? Math.max(f.lift, Math.ceil((rim + 30) / 10) * 10) : f.lift;
  };
  const [liftPick, liftPlace] = [liftAt(pick), liftAt(place)];
  const raised = Math.max(liftPick, liftPlace);

  const list: Action[] = [];
  const push = (a: Action, start?: Action['start']) => {
    const prev = list.at(-1);
    a.start = start ?? (prev ? { type: 'afterEnd', refs: [prev.id], delay: 0 } : last ? { type: 'afterEnd', refs: [last.action.id], delay: 0 } : { type: 'cycleStart', refs: [], delay: 0 });
    list.push(a);
    return a;
  };
  const go = (name: string, p: RobotPoint, approach: number, carry: boolean, slow: boolean) =>
    push(createAction(robot, { name, type: 'point', pointId: p.id, approach, path: slow ? 'line' : 'joint', speed: slow ? f.slowSpeed : f.speed, carry: carry ? [f.workId] : [] }));
  const hold = (name: string, axis: '-x' | '+x') =>
    grip && tool ? push(createAction(tool.node, { name, axis, distance: grip.distance })) : push(createAction(null, { name, waitTime: 0.2 }));

  const first = go(`${workName}の上へ`, pick, liftPick, false, false);
  // 前の工程で閉じたままなら、近づく間に開いておく
  const closed = grip && tool ? -ownMotion(tool.node.id, poseIndex, t).elements[12] : 0;
  const opening = closed > 0.05 && tool ? createAction(tool.node, { name: '爪を開く', axis: '+x', distance: Math.round(closed * 100) / 100, start: { type: 'withStart', refs: [first.id], delay: 0 } }) : null;
  const down = go(`${workName}へ下降`, pick, 0, false, true);
  if (opening) down.start = { type: 'afterEnd', refs: [first.id, opening.id], delay: 0 };
  hold(grip ? 'つかむ' : '吸着', '-x');
  go('持ち上げ', pick, liftPick, true, true);
  go('置く位置の上へ', place, liftPlace, true, false);
  go('置く位置へ下降', place, 0, true, true);
  hold('放す', '+x');
  go('退避', place, liftPlace, false, true);
  if (opening) list.splice(1, 0, opening);

  apply('取って置く工程を作成', (d) => {
    d.scenario.points.push(...created);
    d.scenario.actions.push(...list);
  });
  ui().setTeachPoint(null);
  ui().setMode('motion');
  ui().selectAction(first.id);
  const problem = [[pick, liftPick] as const, [place, liftPlace] as const].flatMap(([p, lift]) => {
    const [at, above] = [pointProblem(p), pointProblem(p, lift)];
    return at ? [`「${p.name}」：${at}。`] : above ? [`「${p.name}」の ${lift} mm 上：${above}。持ち上げる高さを下げるか、配置を見直してください。`] : [];
  })[0];
  const before = doc.scenario.actions.length;
  notify(
    problem ? 'warning' : 'success',
    `工程 ${before + 1}〜${before + list.length} を作りました`,
    problem ?? `${raised > f.lift ? `コンテナの縁を越えるよう、持ち上げる高さを ${raised} mm にしました。` : ''}登録した位置を直すと、使っている工程がすべて変わります。${tool ? '' : 'ハンドが付いていないため、手先の面で吸着するものとして作りました。'}`,
    problem ? { timeout: 12000 } : undefined,
  );
  return null;
}
