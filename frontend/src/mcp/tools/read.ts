// 文書の内容を取得するツール。
import { Box3 } from 'three';
import { currentLookup } from '../../app/aiCommands';
import { buildShapeText, partBounds } from '../../ai/shapeText';
import { frameWorldMatrix, matrixToTransform, transformMatrix } from '../../domain/pose';
import { solidWorldMatrix } from '../../domain/interference';
import { isCarriable } from '../../domain/linkage';
import { childrenOf, descendantIds, nodeMap } from '../../domain/tree';
import type { NodeKind, SceneNode, Vec3 } from '../../domain/types';
import { KIND_INFO } from '../../domain/factory';
import { isDirty, useDocument } from '../../store/documentStore';
import { useUi } from '../../store/uiStore';
import { solidsOf } from '../../viewport/solids';
import { pointProblem } from '../../viewport/teach';
import { partsOf } from '../lookup';
import { bool, int, list, nullable, num, oneOf, opt, str } from '../schema';
import { currentRevision, documentState, round, ToolError, viewTool } from '../tool';

const st = () => useDocument.getState();
export const clampTime = (t: number) => Math.min(Math.max(0, t), st().schedule.cycleTime);
const KINDS = Object.keys(KIND_INFO) as [NodeKind, ...NodeKind[]];

function describePart(n: SceneNode) {
  const base = {
    id: n.id,
    name: n.name,
    kind: n.kind,
    parentId: n.parentId,
    position: n.transform.position,
    rotation: n.transform.rotation,
    color: n.color,
    ...(n.visible ? {} : { visible: false }),
    ...(n.locked ? { locked: true } : {}),
  };
  if (n.kind === 'importRoot' || n.kind === 'importPart') {
    const b = partBounds(currentLookup()(n));
    return { ...base, shape: b ? { min: b.min.map((v) => round(v)), max: b.max.map((v) => round(v)) } : null };
  }
  return n.kind === 'group' ? base : { ...base, params: n.params };
}

/** 時刻 t での、部品（子部品を含む）のワールド座標での外形。 */
export function worldBounds(ids: string[], t: number): { min: Vec3; max: Vec3 } | null {
  const { doc, poseIndex } = st();
  const nodes = nodeMap(doc.nodes);
  const box = new Box3();
  for (const id of ids)
    for (const s of solidsOf(id)) {
      if (!s.geometry.boundingBox) s.geometry.computeBoundingBox();
      box.union(s.geometry.boundingBox!.clone().applyMatrix4(solidWorldMatrix(s, nodes, poseIndex, t)));
    }
  if (box.isEmpty()) return null;
  return { min: box.min.toArray().map((v) => round(v, 1)) as Vec3, max: box.max.toArray().map((v) => round(v, 1)) as Vec3 };
}

export function describeSequence() {
  const { doc, schedule } = st();
  return {
    targetCycleTime: doc.scenario.targetCycleTime || null,
    actions: schedule.order.map(({ action: a, start, end, error, profile }) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      ...(a.type === 'wait'
        ? { waitTime: a.waitTime }
        : a.type === 'point'
        ? { partId: a.nodeId, pointId: a.pointId, path: a.path, approach: a.approach, speed: a.speed, accelTime: a.accelTime, travel: profile ? round(profile.distance, 1) : null, ...(a.carry.length ? { carry: a.carry, carryAfter: a.carryAfter } : {}) }
        : { partId: a.nodeId, axis: a.axis, distance: a.distance, speed: a.speed, accelTime: a.accelTime, ...(a.type === 'rotary' ? { pivot: a.pivot } : {}), ...(a.carry.length ? { carry: a.carry, carryAfter: a.carryAfter } : {}) }),
      start: a.start,
      ...(error ? { error } : { startTime: round(start), endTime: round(end) }),
    })),
    ...(doc.scenario.points.length ? { points: doc.scenario.points.map((p) => ({ id: p.id, name: p.name, partId: p.nodeId, position: p.position, rotation: p.rotation, ...(pointProblem(p) ? { problem: pointProblem(p) } : {}) })) } : {}),
  };
}

export const readTools = [
  viewTool('read', {
    name: 'get_project',
    title: 'プロジェクトの概要を取得',
    description: 'プロジェクト名・段階・案の一覧・件数・サイクルタイム・画面の状態（選択、再生時刻）・最近の操作履歴を返す。取得と編集の対象は active の案だけで、案の切替は利用者が行う。最初に呼び、編集ツールに渡す revision を得る。',
    input: {},
    run: () => {
      const s = st();
      const ui = useUi.getState();
      return {
        ...documentState(),
        name: s.doc.meta.name,
        stage: s.doc.meta.stage,
        // 取得と編集の対象は、常に編集中（active）の案だけ
        proposals: s.doc.proposals.map((p) => ({ no: p.no, name: p.name, ...(p.note ? { note: p.note } : {}), active: p.id === s.doc.activeProposalId })),
        unsavedChanges: isDirty(s),
        counts: { parts: s.doc.nodes.length, actions: s.doc.scenario.actions.length, reviews: s.doc.reviews.length, openReviews: s.doc.reviews.filter((r) => r.status !== 'done').length },
        targetCycleTime: s.doc.scenario.targetCycleTime || null,
        screen: { mode: ui.mode, time: round(ui.time), playing: ui.playing, selectedPartIds: ui.selection, selectedActionId: ui.selectedActionId, selectedReviewId: ui.selectedReviewId },
        history: {
          undo: s.past.slice(-10).reverse().map((h) => ({ label: h.label, by: h.source })),
          redo: s.future.slice(0, 10).map((h) => ({ label: h.label, by: h.source })),
        },
      };
    },
  }),
  viewTool('read', {
    name: 'list_parts',
    title: '部品の一覧を取得',
    description: '部品構成（親子関係・種類・位置・寸法・色）を返す。position と rotation は親の座標系で mm・度。visible と locked は既定と違うときだけ付く。件数が多い場合は offset で続きを取る。',
    input: {
      query: opt(str('名前か id に含まれる文字')),
      kind: opt(oneOf(KINDS, '部品の種類')),
      parentId: opt(nullable(str('この部品の直下だけを返す。null なら最上位だけ'))),
      offset: opt(int('先頭から飛ばす件数', { minimum: 0 })),
      limit: opt(int('返す件数（既定 200）', { minimum: 1, maximum: 500 })),
    },
    run: ({ query, kind, parentId, offset = 0, limit = 200 }) => {
      const { nodes } = st().doc;
      const q = query?.toLowerCase();
      const hits = (parentId === undefined ? nodes : childrenOf(nodes, parentId)).filter((n) => (!kind || n.kind === kind) && (!q || n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)));
      return { revision: currentRevision(), total: hits.length, offset, parts: hits.slice(offset, offset + limit).map(describePart) };
    },
  }),
  viewTool('read', {
    name: 'get_parts',
    title: '部品の詳細を取得',
    description: '指定した部品の、ある時刻でのワールド座標の姿勢と外形、子部品、動かす工程、運ばれる工程、付いているレビューを返す。一部だけが動く設備（シリンダなど）の position は、動かない本体の位置。bounds は部品自身の外形（グループは中の部品をまとめた外形）で、傾いた部品では実際より少し大きい。',
    input: { partIds: list(str(), '部品の id', { minItems: 1, maxItems: 50 }), time: opt(num('再生時刻 s。省くと画面の時刻', { minimum: 0 })) },
    run: ({ partIds, time }) => {
      const { doc, poseIndex } = st();
      const t = clampTime(time ?? useUi.getState().time);
      const nodes = nodeMap(doc.nodes);
      return {
        revision: currentRevision(),
        time: round(t),
        parts: partsOf(partIds).map((n) => {
          // 全体が動く部品は動いた後の位置、一部だけが動く設備（シリンダなど）は本体の位置
          const world = matrixToTransform(isCarriable(n.kind) ? frameWorldMatrix(nodes, n.id, poseIndex, t) : frameWorldMatrix(nodes, n.parentId, poseIndex, t).multiply(transformMatrix(n.transform)));
          return {
            ...describePart(n),
            motionNote: KIND_INFO[n.kind].motionNote,
            world: { position: world.position, rotation: world.rotation, bounds: worldBounds([n.id], t) ?? worldBounds([...descendantIds(doc.nodes, n.id)], t) },
            childIds: childrenOf(doc.nodes, n.id).map((c) => c.id),
            actionIds: doc.scenario.actions.filter((a) => a.nodeId === n.id).map((a) => a.id),
            carriedByActionIds: doc.scenario.actions.filter((a) => a.carry.includes(n.id)).map((a) => a.id),
            reviewIds: doc.reviews.filter((r) => r.anchor.nodeId === n.id).map((r) => r.id),
          };
        }),
      };
    },
  }),
  viewTool('read', {
    name: 'get_part_shapes',
    title: '取込CADの形状を取得',
    description: '取込CADの部品の形状を OBJ テキスト（mm、部品の座標系）で返す。大きいため、形状を直すときに必要な部品だけを指定する。',
    input: { partIds: list(str(), '取込CADの部品の id', { minItems: 1, maxItems: 20 }) },
    run: ({ partIds }) => {
      const shape = buildShapeText(partsOf(partIds), currentLookup());
      if (!shape) throw new ToolError('指定した部品には、取込CADの形状がありません。基本部品の寸法は list_parts の params で分かります');
      if (shape.text.length > 400_000) throw new ToolError(`形状が大きすぎます（三角形 ${shape.triangleCount.toLocaleString()} 個）。部品を減らして取得してください`);
      return { revision: currentRevision(), triangleCount: shape.triangleCount, obj: shape.text };
    },
  }),
  viewTool('read', {
    name: 'get_sequence',
    title: '動作シーケンスを取得',
    description: '全工程の動作（方向・移動量・速度・開始条件、一緒に運ぶ部品 carry）と、計算した開始・終了時刻、サイクルタイム、目標、ロボットの登録位置 points を返す。計算できない工程には error、手先が届かない位置には problem が付く。',
    input: {},
    run: () => ({ ...documentState(), ...describeSequence() }),
  }),
  viewTool('read', {
    name: 'list_reviews',
    title: 'レビュー指摘を取得',
    description: 'レビュー指摘の内容・対応状況・対象部品・登録時の時刻・返信を返す。status は open=未対応、progress=対応中、done=完了。',
    input: { status: opt(oneOf(['open', 'progress', 'done'], '対応状況で絞り込む')), includeReplies: opt(bool('返信を含めるか（既定 true）')) },
    run: ({ status, includeReplies = true }) => {
      const { doc } = st();
      const names = new Map(doc.nodes.map((n) => [n.id, n.name]));
      return {
        revision: currentRevision(),
        reviews: doc.reviews
          .filter((r) => !status || r.status === status)
          .map(({ anchor, replies, ...r }) => ({
            ...r,
            partId: anchor.nodeId,
            partName: anchor.nodeId ? (names.get(anchor.nodeId) ?? null) : null,
            localPosition: anchor.local,
            ...(includeReplies ? { replies: replies.map(({ id: _id, ...x }) => x) } : { replyCount: replies.length }),
          })),
      };
    },
  }),
];
