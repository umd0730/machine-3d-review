// AI が返した変更データ・形状を検査し、文書へ反映した結果と変更点の一覧を作る。
// AI の出力は信頼しない：誤りが1つでもあれば全体を反映せず、理由を返す。
import { ACTION_TYPE_LABEL, createAction, createNode, KIND_INFO } from '../domain/factory';
import { isCarriable, isRobot } from '../domain/linkage';
import { pointPose, poseProblem } from '../domain/robot';
import { PARAM_DEFS } from '../domain/resize';
import { computeSchedule } from '../domain/schedule';
import { descendantIds, newId, removeActions, removePoint } from '../domain/tree';
import type { Action, ActionType, AssetRef, AxisKey, NodeKind, ProjectDoc, SceneNode, StartType, Vec3 } from '../domain/types';
import { nodesFromModel } from '../importers/assetStore';
import type { ImportedModel } from '../importers/loadModel';
import { paramKeys, RESULT_FORMAT, RESULT_VERSION } from './prompt';
import { boundsSize, partBounds, type PartLookup } from './shapeText';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface AiShapeSource {
  type: 'obj' | 'glb';
  asset: AssetRef;
  model: ImportedModel;
}

export interface AiChange {
  kind: '部品' | '形状' | '位置' | '工程' | '装置';
  op: '変更' | '追加' | '削除';
  name: string;
  details: { label: string; before?: string; after: string }[];
  reviewNos: number[];
}

export interface AiPlan {
  doc: ProjectDoc;
  changes: AiChange[];
  assumptions: string[];
  errors: string[];
  warnings: string[];
  cycleBefore: number;
  cycleAfter: number;
  /** 今回追加した部品。ref は変更データの中での呼び名、id は文書での id */
  created: { ref: string; id: string }[];
}

// ---------------- テキストの仕分け ----------------

export interface AiTextParts {
  json: string | null;
  obj: string | null;
}

// 行をまたぐ \s を使うと、改行が多い文章で極端に遅くなり画面が固まる
const looksLikeObj = (s: string) => /^[ \t]*v[ \t]+[-\d.]/m.test(s) && /^[ \t]*f[ \t]+\d/m.test(s);

/** 貼り付けられた回答やファイルの中身から、変更データ（JSON）と形状（OBJ）を取り出す。 */
export function splitAiText(text: string): AiTextParts {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const fences = [...src.matchAll(/```[^\n`]*\n([\s\S]*?)```/g)].map((m) => m[1]);
  const blocks = fences.length ? fences : [src];
  let json: string | null = null;
  const objs: string[] = [];
  for (const b of blocks) {
    if (b.includes(RESULT_FORMAT)) {
      // 後に書かれたものほど新しいとみなす（やり取りをまとめて貼り付けた場合）
      const body = b.slice(b.indexOf('{'), b.lastIndexOf('}') + 1);
      if (body) json = body;
      const rest = b.slice(b.lastIndexOf('}') + 1);
      if (looksLikeObj(rest)) objs.push(rest);
    } else if (looksLikeObj(b)) objs.push(b);
    else if (!json && b.trim().startsWith('{')) json = b.trim();
  }
  return { json, obj: objs.length ? objs[objs.length - 1] : null };
}

export class AiResultError extends Error {}

export function parseAiJson(json: string): Obj {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    try {
      raw = JSON.parse(json.replace(/,(\s*[}\]])/g, '$1')); // 末尾の余分なカンマだけは許す
    } catch (e) {
      throw new AiResultError(`変更データをJSONとして読めません（${e instanceof Error ? e.message : String(e)}）`);
    }
  }
  if (!isObj(raw) || raw.format !== RESULT_FORMAT) throw new AiResultError(`変更データの format が "${RESULT_FORMAT}" ではありません`);
  if (raw.version !== RESULT_VERSION) throw new AiResultError(raw.version === 1 ? '以前の指示文で作られたデータです。座標の向き（高さが Y から Z に変更）が違うため取り込めません。指示文を作り直して、もう一度AIに渡してください' : `変更データの version は ${RESULT_VERSION} にしてください`);
  return raw;
}

export const isNewMachine = (raw: Obj | null) => raw?.mode === 'new';

// ---------------- 検査と反映 ----------------

const AXES: AxisKey[] = ['+x', '-x', '+y', '-y', '+z', '-z'];
const TYPES: ActionType[] = ['linear', 'rotary', 'point', 'wait'];
const STARTS: StartType[] = ['cycleStart', 'afterEnd', 'withStart'];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_ABS = 1_000_000; // 1 km。単位の取り違えや桁の誤りを止める

const paramLabel = (kind: NodeKind, key: string) => PARAM_DEFS[kind]?.find((d) => d.key === key)?.label ?? key;
const ACTION_LABEL: Record<string, string> = {
  name: '名前', type: '種類', nodeId: '対象部品', axis: '方向', distance: '移動量', speed: '速度', accelTime: '加減速時間',
  pivot: '回転中心', pointId: '動かす先', path: '動き方', approach: '手前で止める距離', carry: '運ぶワーク', carryAfter: '空走距離', waitTime: '待機時間', start: '開始条件',
};

const fmt = (v: unknown): string =>
  Array.isArray(v) ? v.map(fmt).join(', ') : typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v);
/** 誤りの説明に入れる値。AI が書いたオブジェクトは String() にすると例外になることがある。 */
const quote = (v: unknown): string => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** GLTFLoader がノード名から空白と記号を変えるため、同じ規則でそろえて比べる。 */
const nameKey = (s: string) => s.replace(/\s/g, '_').replace(/[[\].:/]/g, '');

export function buildAiPlan(current: ProjectDoc, raw: Obj | null, sources: AiShapeSource[], lookupCurrent: PartLookup): AiPlan {
  const doc = structuredClone(current);
  const errors: string[] = [];
  const warnings: string[] = [];
  const changes: AiChange[] = [];
  const result = raw ?? {};
  const before = computeSchedule(current);

  const list = (key: string): unknown[] => {
    const v = result[key];
    if (v === undefined || v === null) return [];
    if (Array.isArray(v)) return v;
    errors.push(`${key} は配列で書いてください`);
    return [];
  };
  const number = (v: unknown, where: string, opts: { min?: number; positive?: boolean } = {}): number | null => {
    if (typeof v !== 'number' || !Number.isFinite(v)) errors.push(`${where} は数値で書いてください`);
    else if (Math.abs(v) > MAX_ABS) errors.push(`${where}の値 ${v} が大きすぎます。単位を確認してください`);
    else if (opts.positive && v <= 0) errors.push(`${where} は0より大きい値にしてください`);
    else if (opts.min !== undefined && v < opts.min) errors.push(`${where} は${opts.min}以上にしてください`);
    else return v;
    return null;
  };
  const vector = (v: unknown, where: string): Vec3 | null => {
    if (!Array.isArray(v) || v.length !== 3) {
      errors.push(`${where} は3つの数値の配列で書いてください`);
      return null;
    }
    const out = v.map((x, i) => number(x, `${where}[${i}]`));
    return out.every((x) => x !== null) ? (out as Vec3) : null;
  };
  const reviewNos = (o: Obj) => (Array.isArray(o.reviewNos) ? o.reviewNos.filter((x): x is number => typeof x === 'number') : []);

  // 部品の参照名 → 部品。既存の id を最優先し、次に今回追加した部品の名前で探す
  const added = new Map<string, string[]>();
  const alias = (name: string, id: string) => added.set(nameKey(name), [...(added.get(nameKey(name)) ?? []), id]);
  const existing = new Set(current.nodes.map((n) => n.id));
  const node = (id: string) => doc.nodes.find((n) => n.id === id);
  const resolve = (ref: unknown, where: string): SceneNode | null => {
    if (typeof ref !== 'string' || !ref.trim()) {
      errors.push(`${where} に部品の id がありません`);
      return null;
    }
    if (existing.has(ref)) return node(ref)!;
    const byAlias = added.get(nameKey(ref)) ?? [];
    if (byAlias.length === 1) return node(byAlias[0])!;
    if (byAlias.length > 1) errors.push(`${where}の「${ref}」と同じ名前の部品が複数あります。名前を重複させないでください`);
    else errors.push(`${where}の部品「${ref}」が見つかりません`);
    return null;
  };

  // --- GLB：新しい部品として追加 ---
  for (const s of sources.filter((x) => x.type === 'glb')) {
    const { nodes, rootId } = nodesFromModel(s.model, s.asset);
    if (!doc.assets.some((a) => a.file === s.asset.file)) doc.assets.push(s.asset);
    doc.nodes.push(...nodes);
    const names: string[] = [];
    for (const n of nodes) {
      if (n.id === rootId || n.kind !== 'importPart') continue;
      const part = s.model.parts.get(n.params.sourcePath)!;
      alias(part.sourceName ?? part.name, n.id);
      names.push(n.name);
      if (part.sourceName && existing.has(part.sourceName))
        warnings.push(`GLBの「${part.sourceName}」は既存部品と置き換えず、新しい部品として追加します`);
    }
    if (s.model.invalidTriangles || [...s.model.parts.values()].some((p) => p.meshes.length > 0 && !partBounds(p))) errors.push(`${s.asset.name} の形状に数値でない頂点があります`);
    changes.push({ kind: '形状', op: '追加', name: s.asset.name, details: [{ label: '部品', after: names.join('、') || 'なし' }], reviewNos: [] });
  }

  // --- OBJ：部品 id ごとの形状 ---
  const shapes = new Map<string, { path: string; asset: AssetRef; model: ImportedModel; used: boolean }>();
  for (const s of sources.filter((x) => x.type === 'obj')) {
    if (s.model.invalidTriangles) errors.push(`形状テキスト ${s.asset.name} に、数値でない頂点か存在しない頂点番号を使う面が ${s.model.invalidTriangles} 個あります`);
    for (const [path, part] of s.model.parts) {
      if (path === '0') {
        if (part.meshes.length) errors.push('形状テキストに「o 部品のid」の行がない形状があります');
        continue;
      }
      if (shapes.has(part.name)) errors.push(`形状テキストに「${part.name}」が複数あります`);
      if (!partBounds(part)) errors.push(`形状テキストの「${part.name}」に、数値でない頂点か存在しない頂点番号があります`);
      shapes.set(part.name, { path, asset: s.asset, model: s.model, used: false });
    }
  }
  const takeShape = (id: string) => {
    const s = shapes.get(id)!;
    s.used = true;
    if (!doc.assets.some((a) => a.file === s.asset.file)) doc.assets.push(s.asset);
    return { params: { assetFile: s.asset.file, sourcePath: s.path }, part: s.model.parts.get(s.path)! };
  };
  const sizeText = (v: Vec3) => `X${fmt(v[0])}×Y${fmt(v[1])}×Z${fmt(v[2])} mm`;

  for (const id of [...shapes.keys()]) {
    if (!existing.has(id)) continue;
    const n = node(id)!;
    if (!['importRoot', 'importPart', 'box', 'cylinder'].includes(n.kind)) {
      errors.push(`「${n.name}」（${KIND_INFO[n.kind].label}）の形状は置き換えられません。寸法は partChanges の params で変えてください`);
      shapes.get(id)!.used = true;
      continue;
    }
    const oldPart = lookupCurrent(n);
    const oldBounds = partBounds(oldPart);
    const { params, part } = takeShape(id);
    const newBounds = partBounds(part);
    if (n.kind === 'box' || n.kind === 'cylinder') {
      warnings.push(`「${n.name}」は形状データに置き換わり、アプリで寸法を変えられなくなります`);
      Object.assign(n, { kind: 'importPart' });
    }
    Object.assign(n, { params });
    if (new Set(oldPart?.meshes.map((m) => m.color)).size > 1) warnings.push(`「${n.name}」は複数の色を持つため、置き換え後は1色になります`);
    if (oldBounds && newBounds) {
      const [a, b] = [Math.max(...boundsSize(oldBounds)), Math.max(...boundsSize(newBounds))];
      if (b > a * 20 || b < a / 20) warnings.push(`「${n.name}」の大きさが元と大きく違います。単位がmmか確認してください`);
    }
    if (newBounds)
      changes.push({
        kind: '形状', op: '変更', name: n.name, reviewNos: [],
        details: [{ label: '外形', before: oldBounds ? sizeText(boundsSize(oldBounds)) : undefined, after: sizeText(boundsSize(newBounds)) }],
      });
  }

  const applyFields = (n: SceneNode, o: Obj, where: string, details: AiChange['details'], showBefore: boolean) => {
    const put = (label: string, old: unknown, next: unknown, write: () => void) => {
      if (showBefore && same(old, next)) return;
      details.push({ label, before: showBefore ? fmt(old) : undefined, after: fmt(next) });
      write();
    };
    if (o.name !== undefined) {
      if (typeof o.name !== 'string' || !o.name.trim()) errors.push(`${where}の name は文字列で書いてください`);
      else if (showBefore) {
        const name = o.name.trim();
        put('名前', n.name, name, () => (n.name = name));
      }
    }
    for (const key of ['position', 'rotation'] as const) {
      if (o[key] === undefined) continue;
      const v = vector(o[key], `${where}の ${key}`);
      if (v) put(key === 'position' ? '位置 mm' : '向き 度', n.transform[key], v, () => (n.transform[key] = v));
    }
    if (o.color !== undefined) {
      const color = o.color;
      if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) errors.push(`${where}の color は #rrggbb で書いてください`);
      else put('色', n.color, color, () => (n.color = color));
    }
    if (o.params !== undefined && o.params !== null) {
      if (!isObj(o.params)) {
        errors.push(`${where}の params の書き方が正しくありません`);
        return;
      }
      const keys = paramKeys(n.kind);
      const params = n.params as unknown as Record<string, number>;
      for (const [k, v] of Object.entries(o.params)) {
        if (!keys.includes(k)) {
          errors.push(`${where}の params.${k} は、${KIND_INFO[n.kind].label}では使えません${keys.length ? `（使える項目：${keys.join('、')}）` : ''}`);
          continue;
        }
        const num = number(v, `${where}の params.${k}`, { positive: true });
        if (num !== null) put(`${paramLabel(n.kind, k)} mm`, params[k], num, () => (params[k] = num));
      }
    }
  };

  // --- 部品の追加（親になる部品が後に書かれていてもよいよう、2回に分ける）---
  const created: AiPlan['created'] = [];
  const additions: { o: Obj; n: SceneNode; where: string }[] = [];
  list('partAdditions').forEach((o, i) => {
    const where = `partAdditions の${i + 1}件目`;
    if (!isObj(o)) return void errors.push(`${where}の書き方が正しくありません`);
    const ref = o.partId;
    if (typeof ref !== 'string' || !ID_RE.test(ref)) return void errors.push(`${where}の partId は半角英数字とアンダースコアで書いてください`);
    if (existing.has(ref) || added.has(nameKey(ref))) return void errors.push(`${where}の partId「${ref}」は使用済みです`);
    const isShape = o.kind === 'shape';
    if (!isShape && !(typeof o.kind === 'string' && Object.hasOwn(KIND_INFO, o.kind) && KIND_INFO[o.kind as NodeKind].addable))
      return void errors.push(`${where}の kind「${quote(o.kind)}」は使えません`);
    if (isShape && !shapes.has(ref)) return void errors.push(`${where}の「${ref}」の形状が、形状テキストにありません`);
    if (!isShape && shapes.has(ref)) return void errors.push(`${where}の「${ref}」は形状テキストがあるため、kind を "shape" にしてください`);
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim() : ref;
    const n = isShape ? createNode('importPart', { id: newId('n'), name, params: takeShape(ref).params }) : createNode(o.kind as NodeKind, { id: newId('n'), name });
    doc.nodes.push(n);
    alias(ref, n.id);
    additions.push({ o, n, where });
    created.push({ ref, id: n.id });
  });
  for (const { o, n, where } of additions) {
    if (o.parentId !== undefined && o.parentId !== null) n.parentId = resolve(o.parentId, `${where}の parentId`)?.id ?? null;
    const details: AiChange['details'] = [{ label: '親部品', after: n.parentId ? (node(n.parentId)?.name ?? '') : 'なし' }];
    applyFields(n, o, where, details, false);
    changes.push({ kind: '部品', op: '追加', name: n.name, details, reviewNos: reviewNos(o) });
  }
  for (const { n, where } of additions) {
    const seen = new Set<string>();
    for (let p: string | null = n.id; p; p = node(p)?.parentId ?? null) {
      if (seen.has(p)) {
        errors.push(`${where}の親子関係が循環しています`);
        break;
      }
      seen.add(p);
    }
  }
  for (const [id, s] of shapes) if (!s.used) errors.push(`形状テキストの「${id}」は、既存の部品にも partAdditions にもありません`);

  // --- 部品の変更 ---
  list('partChanges').forEach((o, i) => {
    const where = `partChanges の${i + 1}件目`;
    if (!isObj(o)) return void errors.push(`${where}の書き方が正しくありません`);
    const n = resolve(o.partId, where);
    if (!n) return;
    if (o.parentId !== undefined && o.parentId !== n.parentId) errors.push(`${where}：親部品は変更できません`);
    if (n.locked) warnings.push(`「${n.name}」はロック中の部品です`);
    const details: AiChange['details'] = [];
    applyFields(n, o, where, details, true);
    if (details.length) changes.push({ kind: '部品', op: '変更', name: n.name, details, reviewNos: reviewNos(o) });
  });

  const partName = (id: string | null) => (id ? (node(id)?.name ?? '不明') : 'なし');

  // --- ロボットの登録位置 ---
  const pointRefs = new Map(doc.scenario.points.map((p) => [p.id, p.id]));
  const changedPoints = new Set<string>();
  list('pointChanges').forEach((o, i) => {
    const where = `pointChanges の${i + 1}件目`;
    if (!isObj(o)) return void errors.push(`${where}の書き方が正しくありません`);
    if (typeof o.id !== 'string' || !ID_RE.test(o.id)) return void errors.push(`${where}の id は半角英数字とアンダースコアで書いてください`);
    if (changedPoints.has(o.id)) return void errors.push(`${where}の id「${o.id}」が重複しています`);
    changedPoints.add(o.id);
    let p = doc.scenario.points.find((x) => x.id === o.id);
    const old = p && structuredClone(p);
    if (!p) {
      const robot = resolve(o.partId, where);
      if (!robot) return;
      if (!isRobot(robot)) return void errors.push(`${where}の「${robot.name}」はロボットではありません`);
      if (o.position === undefined) errors.push(`${where}（新しい位置「${o.id}」）に position がありません`);
      p = { id: o.id, name: o.id, nodeId: robot.id, position: [0, 0, 0], rotation: [0, 0, 0] };
      doc.scenario.points.push(p);
      pointRefs.set(o.id, p.id);
    } else if (o.partId !== undefined && resolve(o.partId, where)?.id !== p.nodeId) errors.push(`${where}：位置のロボットは変更できません。新しい位置を追加してください`);
    if (typeof o.name === 'string' && o.name.trim()) p.name = o.name.trim();
    if (o.position !== undefined) p.position = vector(o.position, `${where}の position`) ?? p.position;
    if (o.rotation !== undefined) p.rotation = vector(o.rotation, `${where}の rotation`) ?? p.rotation;
    const robot = node(p.nodeId)!;
    const problem = isRobot(robot) ? poseProblem(robot, pointPose(p)) : null;
    if (problem) warnings.push(`「${robot.name}」の位置「${p.name}」：${problem}`);
    const details: AiChange['details'] = old ? [] : [{ label: 'ロボット', after: robot.name }];
    for (const [k, label] of [['name', '名前'], ['position', '手先の位置 mm'], ['rotation', '手先の向き 度']] as const)
      if ((old && !same(old[k], p[k])) || (!old && k !== 'name')) details.push({ label, before: old ? fmt(old[k]) : undefined, after: fmt(p[k]) });
    if (details.length) changes.push({ kind: '位置', op: old ? '変更' : '追加', name: p.name, details, reviewNos: reviewNos(o) });
  });

  // --- 工程 ---
  const startText = (a: Action) => {
    const name = (id: string) => doc.scenario.actions.find((x) => x.id === id)?.name ?? current.scenario.actions.find((x) => x.id === id)?.name ?? id;
    const base =
      a.start.type === 'cycleStart' ? 'サイクル開始' : `${a.start.refs.map((r) => `「${name(r)}」`).join('') || '基準なし'}${a.start.type === 'afterEnd' ? 'の完了後' : 'と同時'}`;
    return a.start.delay ? `${base} +${fmt(a.start.delay)}秒` : base;
  };
  const oldActions = new Map(current.scenario.actions.map((a) => [a.id, a]));
  const touched = new Map<string, number[]>();
  list('actionChanges').forEach((o, i) => {
    const where = `actionChanges の${i + 1}件目`;
    if (!isObj(o)) return void errors.push(`${where}の書き方が正しくありません`);
    if (typeof o.id !== 'string' || !o.id.trim()) return void errors.push(`${where}に id がありません`);
    if (touched.has(o.id)) return void errors.push(`${where}の id「${o.id}」が重複しています`);
    touched.set(o.id, reviewNos(o));
    const isNew = !oldActions.has(o.id);
    let a = doc.scenario.actions.find((x) => x.id === o.id);
    if (!a) {
      if (o.type === undefined) errors.push(`${where}（新しい工程「${o.id}」）に type がありません`);
      a = createAction(null, { id: o.id, name: o.id, type: TYPES.includes(o.type as ActionType) ? (o.type as ActionType) : 'wait' });
      doc.scenario.actions.push(a);
    }
    const act = a;
    if (typeof o.name === 'string' && o.name.trim()) act.name = o.name.trim();
    if (o.type !== undefined) {
      if (TYPES.includes(o.type as ActionType)) act.type = o.type as ActionType;
      else errors.push(`${where}の type「${quote(o.type)}」は使えません`);
    }
    const ref = o.partId ?? o.partName;
    if (act.type === 'wait') act.nodeId = null;
    else if (ref !== undefined && ref !== null) act.nodeId = resolve(ref, where)?.id ?? null;
    else if (!act.nodeId) errors.push(`${where}に、動かす部品の partId がありません`);
    if (o.axis !== undefined) {
      if (AXES.includes(o.axis as AxisKey)) act.axis = o.axis as AxisKey;
      else errors.push(`${where}の axis「${quote(o.axis)}」は使えません（+x、-x、+y、-y、+z、-z のどれか）`);
    }
    if (act.type === 'point') {
      if (o.pointId !== undefined) act.pointId = typeof o.pointId === 'string' ? (pointRefs.get(o.pointId) ?? null) : null;
      if (!act.pointId) errors.push(`${where}の pointId「${quote(o.pointId ?? 'なし')}」が見つかりません。登録位置の id を書いてください`);
      if (o.path !== undefined) {
        if (o.path === 'joint' || o.path === 'line') act.path = o.path;
        else errors.push(`${where}の path「${quote(o.path)}」は使えません（joint か line）`);
      }
    }
    if (isNew && act.type !== 'wait')
      for (const k of act.type === 'point' ? ['speed'] : ['axis', 'distance', 'speed']) if (o[k] === undefined) errors.push(`${where}（新しい工程「${act.name}」）に ${k} がありません`);
    if (isNew && act.type === 'wait' && o.waitTime === undefined) errors.push(`${where}（新しい工程「${act.name}」）に waitTime がありません`);
    for (const k of ['distance', 'speed', 'accelTime', 'waitTime', 'approach', 'carryAfter'] as const) {
      if (o[k] === undefined || o[k] === null) continue;
      const v = number(o[k], `${where}の ${k}`, k === 'speed' && act.type !== 'wait' ? { positive: true } : { min: 0 });
      if (v !== null) act[k] = v;
    }
    if (o.pivot !== undefined && o.pivot !== null) act.pivot = vector(o.pivot, `${where}の pivot`) ?? act.pivot;
    if (o.carry !== undefined && o.carry !== null) {
      if (!Array.isArray(o.carry)) errors.push(`${where}の carry は部品の id の配列で書いてください`);
      else act.carry = [...new Set(o.carry.flatMap((r) => resolve(r, `${where}の carry`)?.id ?? []))];
    }
    if (act.type === 'wait') act.carry = [];
    for (const id of act.nodeId ? act.carry : []) {
      const n = node(id);
      if (!n) continue;
      if (!isCarriable(n.kind)) errors.push(`${where}の carry の「${n.name}」（${KIND_INFO[n.kind].label}）は、運ぶ部品にできません`);
      else if (id === act.nodeId || descendantIds(doc.nodes, id).has(act.nodeId!)) errors.push(`${where}の carry に、動かす部品自身かその親「${n.name}」が入っています`);
    }
    if (o.start !== undefined) {
      if (!isObj(o.start) || !STARTS.includes(o.start.type as StartType)) errors.push(`${where}の start.type が正しくありません`);
      else {
        const refs = o.start.refs ?? [];
        if (!Array.isArray(refs) || refs.some((r) => typeof r !== 'string')) errors.push(`${where}の start.refs は工程の id の配列で書いてください`);
        else {
          const delay = o.start.delay === undefined ? 0 : number(o.start.delay, `${where}の start.delay`, { min: 0 });
          const type = o.start.type as StartType;
          act.start = { type, refs: type === 'cycleStart' ? [] : (refs as string[]), delay: delay ?? 0 };
        }
      }
    }
  });
  const removals = list('actionRemovals').filter((id, i): id is string => {
    const ok = typeof id === 'string' && oldActions.has(id);
    if (!ok) errors.push(`actionRemovals の${i + 1}件目の工程「${quote(id)}」が見つかりません`);
    else if (touched.has(id)) errors.push(`工程「${id}」が変更と削除の両方に入っています`);
    return ok;
  });
  removeActions(doc, removals);
  list('pointRemovals').forEach((id, i) => {
    const p = current.scenario.points.find((x) => x.id === id);
    if (!p) return void errors.push(`pointRemovals の${i + 1}件目の位置「${quote(id)}」が見つかりません`);
    const used = doc.scenario.actions.filter((a) => a.type === 'point' && a.pointId === p.id);
    if (used.length) return void errors.push(`位置「${p.name}」は、${used.map((a) => `工程「${a.name}」`).join('、')}で使っているため削除できません`);
    removePoint(doc, p.id);
    changes.push({ kind: '位置', op: '削除', name: p.name, details: [], reviewNos: [] });
  });

  // 変更した工程だけでなく、削除に伴って開始条件がつなぎ直された工程も一覧に出す
  for (const a of doc.scenario.actions) {
    const old = oldActions.get(a.id);
    const details: AiChange['details'] = [];
    const pointName = (id: string | null) => [...doc.scenario.points, ...current.scenario.points].find((p) => p.id === id)?.name ?? 'なし';
    const keys = a.type === 'wait' ? (['name', 'type', 'waitTime', 'start'] as const) : a.type === 'point' ? (['name', 'type', 'nodeId', 'pointId', 'path', 'approach', 'speed', 'accelTime', 'carry', 'carryAfter', 'start'] as const) : (['name', 'type', 'nodeId', 'axis', 'distance', 'speed', 'accelTime', 'pivot', 'carry', 'carryAfter', 'start'] as const);
    for (const k of keys) {
      if (old && same(old[k], a[k])) continue;
      if (!old && (k === 'name' || (k === 'pivot' && a.type !== 'rotary') || (k === 'approach' && !a.approach) || (k === 'carry' && !a.carry.length) || (k === 'carryAfter' && !a.carryAfter))) continue;
      const show = (x: Action) => (k === 'nodeId' ? partName(x.nodeId) : k === 'pointId' ? pointName(x.pointId) : k === 'path' ? (x.path === 'line' ? '直線' : '関節') : k === 'carry' ? x.carry.map(partName).join('、') || 'なし' : k === 'start' ? startText(x) : k === 'type' ? ACTION_TYPE_LABEL[x.type] : fmt(x[k]));
      details.push({ label: ACTION_LABEL[k], before: old ? show(old) : undefined, after: show(a) });
    }
    if (details.length) changes.push({ kind: '工程', op: old ? '変更' : '追加', name: a.name, details, reviewNos: touched.get(a.id) ?? [] });
  }
  for (const id of removals) changes.push({ kind: '工程', op: '削除', name: oldActions.get(id)!.name, details: [], reviewNos: [] });

  // --- 装置の情報（新規作成のときだけ）---
  if (isNewMachine(raw) && isObj(result.project)) {
    const p = result.project;
    if (typeof p.name === 'string' && p.name.trim()) doc.meta.name = p.name.trim();
    if (p.targetCycleTime !== undefined && p.targetCycleTime !== null) doc.scenario.targetCycleTime = number(p.targetCycleTime, 'project.targetCycleTime', { min: 0 }) ?? 0;
  }

  const after = computeSchedule(doc);
  for (const s of after.order) if (s.error && s.error !== before.items.get(s.action.id)?.error) errors.push(`工程「${s.action.name}」：${s.error}`);
  if (changes.length === 0 && errors.length === 0) errors.push('反映する変更がありません');

  return {
    doc,
    changes,
    assumptions: list('assumptions').filter((x): x is string => typeof x === 'string'),
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)],
    cycleBefore: before.cycleTime,
    cycleAfter: after.cycleTime,
    created,
  };
}

const reuse = <T extends { id: string }>(old: T[], next: T[]): T[] => {
  const byId = new Map(old.map((x) => [x.id, x]));
  const out = next.map((x) => (same(byId.get(x.id), x) ? byId.get(x.id)! : x));
  return out.length === old.length && out.every((x, i) => x === old[i]) ? old : out;
};

/**
 * 計画の文書のうち、変わらなかった部品・工程・レビューを元の文書のものに置き換える。
 * 変わった部品だけを描き直し、履歴が文書全体の複製を抱えないようにする。
 */
export function planDiff(current: ProjectDoc, planned: ProjectDoc): Partial<ProjectDoc> {
  return {
    meta: planned.meta,
    assets: planned.assets,
    nodes: reuse(current.nodes, planned.nodes),
    scenario: { ...planned.scenario, actions: reuse(current.scenario.actions, planned.scenario.actions), points: reuse(current.scenario.points, planned.scenario.points) },
    reviews: reuse(current.reviews, planned.reviews),
  };
}

/** 誤りを AI に直させるための文面。 */
export function buildFixPrompt(errors: string[]): string {
  return `作成したデータをアプリに取り込めませんでした。次の誤りを直し、変更データ全体（形状を変えた場合は形状も）をもう一度出力してください。形式とファイル名の決まりは最初の指示のとおりです。\n\n${errors.map((e) => `- ${e}`).join('\n')}\n`;
}
