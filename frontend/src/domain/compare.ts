// 案どうしの比較。数値の要約と、同じ部品・工程（id が同じもの）の変更点を求める。
import { KIND_INFO } from './factory';
import { PARAM_DEFS } from './resize';
import { computeSchedule, describeStart, type Schedule } from './schedule';
import type { Action, ActionType, PathType, ProposalContent, RobotPoint, SceneNode, Vec3 } from './types';

export interface ProposalSummary {
  cycleTime: number;
  actions: number;
  errors: number;
  target: number;
  /** 目標 − サイクルタイム。目標か工程がなければ null */
  margin: number | null;
  parts: number;
  movingParts: number;
  openReviews: number;
}

export function summarize(c: ProposalContent, schedule: Schedule = computeSchedule(c)): ProposalSummary {
  const parents = new Set(c.nodes.map((n) => n.parentId));
  const target = c.scenario.targetCycleTime;
  const valid = schedule.order.filter((s) => !s.error);
  return {
    cycleTime: schedule.cycleTime,
    actions: c.scenario.actions.length,
    errors: schedule.errorCount,
    target,
    margin: target > 0 && schedule.cycleTime > 0 ? target - schedule.cycleTime : null,
    // グループと、部品をまとめるだけの取込の最上位は数えない
    parts: c.nodes.filter((n) => n.kind !== 'group' && !(n.kind === 'importRoot' && parents.has(n.id))).length,
    movingParts: new Set(valid.filter((s) => s.action.type !== 'wait').map((s) => s.action.nodeId)).size,
    openReviews: c.reviews.filter((r) => r.status !== 'done').length,
  };
}

export type ChangeKind = 'added' | 'removed' | 'changed';

export interface Change {
  kind: ChangeKind;
  target: 'part' | 'action' | 'point';
  id: string;
  name: string;
  details: string[];
}

const EPS = 1e-6;
const differs = (a: number, b: number) => Math.abs(a - b) > EPS;
const fmt = (v: number) => String(Math.round(v * 100) / 100).replace('-', '−');
const vecDetails = (label: string, a: Vec3, b: Vec3, unit: string) =>
  (['X', 'Y', 'Z'] as const).flatMap((axis, i) => (differs(a[i], b[i]) ? [`${label}${axis} ${fmt(a[i])} → ${fmt(b[i])} ${unit}`] : []));

function partDetails(a: SceneNode, b: SceneNode, nameA: (id: string | null) => string, nameB: (id: string | null) => string): string[] {
  const out: string[] = [];
  if (a.name !== b.name) out.push(`名前「${a.name}」→「${b.name}」`);
  if (a.kind !== b.kind) out.push(`種類 ${KIND_INFO[a.kind].label} → ${KIND_INFO[b.kind].label}`);
  if (a.parentId !== b.parentId) out.push(`親部品 ${nameA(a.parentId)} → ${nameB(b.parentId)}`);
  const pa = a.params as unknown as Record<string, unknown>;
  const pb = b.params as unknown as Record<string, unknown>;
  if (a.kind === b.kind) {
    for (const d of PARAM_DEFS[a.kind] ?? []) if (differs(Number(pa[d.key]), Number(pb[d.key]))) out.push(`${d.label} ${fmt(Number(pa[d.key]))} → ${fmt(Number(pb[d.key]))} ${d.unit}`);
    if (pa.assetFile !== pb.assetFile || pa.sourcePath !== pb.sourcePath) out.push('CAD形状を差し替え');
  }
  out.push(...vecDetails('位置', a.transform.position, b.transform.position, 'mm'), ...vecDetails('回転', a.transform.rotation, b.transform.rotation, '°'));
  if (a.color.toLowerCase() !== b.color.toLowerCase()) out.push(`色 ${a.color} → ${b.color}`);
  if (a.visible !== b.visible) out.push(b.visible ? '表示する' : '非表示にする');
  return out;
}

const PATH_LABEL: Record<PathType, string> = { joint: '関節', line: '直線' };
const TYPE_LABEL: Record<ActionType, string> = { linear: '直動', rotary: '回転', point: '登録位置へ移動', wait: '待機' };

function actionDetails(a: Action, b: Action, from: ProposalContent, to: ProposalContent, nameA: (id: string | null) => string, nameB: (id: string | null) => string): string[] {
  const out: string[] = [];
  if (a.name !== b.name) out.push(`名前「${a.name}」→「${b.name}」`);
  if (a.type !== b.type) out.push(`種類 ${TYPE_LABEL[a.type]} → ${TYPE_LABEL[b.type]}`);
  if (b.type === 'wait') {
    if (a.type !== 'wait' || differs(a.waitTime, b.waitTime)) out.push(`待機時間 ${fmt(a.waitTime)} → ${fmt(b.waitTime)} s`);
  } else {
    const unit = b.type === 'rotary' ? '°' : 'mm';
    if (a.nodeId !== b.nodeId) out.push(`動かす部品 ${nameA(a.nodeId)} → ${nameB(b.nodeId)}`);
    if (b.type === 'point') {
      const point = (c: ProposalContent, id: string | null) => c.scenario.points.find((p) => p.id === id)?.name ?? '（なし）';
      if (a.pointId !== b.pointId) out.push(`動かす先 ${point(from, a.pointId)} → ${point(to, b.pointId)}`);
      if (a.path !== b.path) out.push(`動き方 ${PATH_LABEL[a.path]} → ${PATH_LABEL[b.path]}`);
      if (differs(a.approach, b.approach)) out.push(`手前で止める距離 ${fmt(a.approach)} → ${fmt(b.approach)} mm`);
    } else if (a.axis !== b.axis) out.push(`方向 ${a.axis.toUpperCase()} → ${b.axis.toUpperCase()}`);
    if (b.type !== 'point' && differs(a.distance, b.distance)) out.push(`${b.type === 'rotary' ? '回転角' : '移動量'} ${fmt(a.distance)} → ${fmt(b.distance)} ${unit}`);
    if (differs(a.speed, b.speed)) out.push(`速度 ${fmt(a.speed)} → ${fmt(b.speed)} ${unit}/s`);
    if (differs(a.accelTime, b.accelTime)) out.push(`加減速時間 ${fmt(a.accelTime)} → ${fmt(b.accelTime)} s`);
    if (b.type === 'rotary') out.push(...vecDetails('回転中心', a.pivot, b.pivot, 'mm'));
    const carried = (x: Action, name: typeof nameA) => x.carry.map(name).join('・') || 'なし';
    if ([...a.carry].sort().join() !== [...b.carry].sort().join()) out.push(`運ぶワーク ${carried(a, nameA)} → ${carried(b, nameB)}`);
    if (b.carry.length && differs(a.carryAfter, b.carryAfter)) out.push(`ワークに当たるまでの距離 ${fmt(a.carryAfter)} → ${fmt(b.carryAfter)} ${unit}`);
  }
  // 説明文の番号は並び順で変わるため、参照先の id で比べる
  if (a.start.type !== b.start.type || differs(a.start.delay, b.start.delay) || (b.start.type !== 'cycleStart' && a.start.refs.join() !== b.start.refs.join()))
    out.push(`開始条件 ${describeStart(a, from.scenario.actions)} → ${describeStart(b, to.scenario.actions)}`);
  return out;
}

function pointDetails(a: RobotPoint, b: RobotPoint): string[] {
  return [
    ...(a.name !== b.name ? [`名前「${a.name}」→「${b.name}」`] : []),
    ...vecDetails('位置', a.position, b.position, 'mm'),
    ...vecDetails('手先の向き', a.rotation, b.rotation, '°'),
  ];
}

/** 同じ部品か工程を持つか。分岐した案や、名前を付けて保存したファイルどうしなら true。 */
export function isComparable(a: ProposalContent, b: ProposalContent): boolean {
  const ids = new Set([...a.nodes.map((n) => n.id), ...a.scenario.actions.map((x) => x.id)]);
  return b.nodes.some((n) => ids.has(n.id)) || b.scenario.actions.some((x) => ids.has(x.id));
}

/** 取込CADを丸ごと加えた（消した）とき、中の部品を1件ずつ並べず、取込CADの1件にまとめる。 */
function foldImported(changes: Change[], nodes: SceneNode[], kind: ChangeKind): Change[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const own = new Map(changes.filter((c) => c.target === 'part' && c.kind === kind).map((c) => [c.id, c]));
  const inside = new Map<string, number>();
  const folded = new Set<string>();
  for (const id of own.keys()) {
    let top = byId.get(id)!;
    while (top.kind === 'importPart' && top.parentId && own.has(top.parentId)) top = byId.get(top.parentId)!;
    if (top.id === id) continue;
    folded.add(id);
    inside.set(top.id, (inside.get(top.id) ?? 0) + 1);
  }
  return changes
    .filter((c) => own.get(c.id) !== c || !folded.has(c.id))
    .map((c) => (own.get(c.id) === c && inside.has(c.id) ? { ...c, details: [`中の部品 ${inside.get(c.id)} 個を含む`] } : c));
}

/** base から見た target の変更点。追加・削除・変更の順に並べる。 */
export function diffContents(base: ProposalContent, target: ProposalContent): Change[] {
  const namer = (c: ProposalContent) => {
    const names = new Map(c.nodes.map((n) => [n.id, n.name]));
    return (id: string | null) => (id ? (names.get(id) ?? '（なし）') : '最上位');
  };
  const [nameA, nameB] = [namer(base), namer(target)];
  const changes: Change[] = [];
  const collect = <T extends { id: string; name: string }>(what: Change['target'], from: T[], to: T[], details: (a: T, b: T) => string[]) => {
    const old = new Map(from.map((x) => [x.id, x]));
    const now = new Set(to.map((x) => x.id));
    for (const x of to) {
      const prev = old.get(x.id);
      if (!prev) changes.push({ kind: 'added', target: what, id: x.id, name: x.name, details: [] });
      else if (prev !== x) {
        const d = details(prev, x);
        if (d.length) changes.push({ kind: 'changed', target: what, id: x.id, name: x.name, details: d });
      }
    }
    for (const x of from) if (!now.has(x.id)) changes.push({ kind: 'removed', target: what, id: x.id, name: x.name, details: [] });
  };
  collect('part', base.nodes, target.nodes, (a, b) => partDetails(a, b, nameA, nameB));
  collect('action', base.scenario.actions, target.scenario.actions, (a, b) => actionDetails(a, b, base, target, nameA, nameB));
  collect('point', base.scenario.points, target.scenario.points, pointDetails);
  const order: ChangeKind[] = ['added', 'removed', 'changed'];
  return foldImported(foldImported(changes, target.nodes, 'added'), base.nodes, 'removed').sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/**
 * 3D で色分けする部品。自身に形状がないグループなどが動いたときは、中の部品を対象にする。
 */
export function highlightedParts(nodes: SceneNode[], changes: Change[]): Map<string, 'added' | 'changed'> {
  const out = new Map<string, 'added' | 'changed'>();
  const kindOf = new Map(changes.filter((c) => c.target === 'part' && c.kind !== 'removed').map((c) => [c.id, c.kind as 'added' | 'changed']));
  const children = new Map<string | null, SceneNode[]>();
  for (const n of nodes) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
  const walk = (parentId: string | null, inherited: 'added' | 'changed' | undefined) => {
    for (const n of children.get(parentId) ?? []) {
      const own = kindOf.get(n.id) ?? inherited;
      if (own) out.set(n.id, own);
      walk(n.id, n.kind === 'group' || n.kind === 'importRoot' || n.kind === 'importPart' ? own : undefined);
    }
  };
  walk(null, undefined);
  return out;
}
