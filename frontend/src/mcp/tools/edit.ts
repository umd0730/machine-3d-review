// 文書を変えるツール。部品と工程の変更は、AI の結果の取込と同じ検査（buildAiPlan）を通す。
import { Vector3 } from 'three';
import { commitPlan, currentLookup, prepareAiResult, storeShapes } from '../../app/aiCommands';
import * as ops from '../../app/operations';
import { POINT_GUIDE, RESULT_FORMAT, RESULT_VERSION } from '../../ai/prompt';
import { buildAiPlan, type AiPlan, type AiShapeSource } from '../../ai/result';
import { KIND_INFO } from '../../domain/factory';
import { frameWorldMatrix } from '../../domain/pose';
import { canReparent, nodeMap, removalImpact } from '../../domain/tree';
import type { NodeKind, ProjectDoc, Vec3 } from '../../domain/types';
import { useDocument } from '../../store/documentStore';
import { useUi } from '../../store/uiStore';
import { cameraApi } from '../../viewport/controllers';
import { actionOf, assertUnlocked, partOf, partsOf, reviewOf } from '../lookup';
import { bool, int, list, nullable, num, numbers, obj, oneOf, opt, str, text, vec3 } from '../schema';
import { editTool, round, ToolError } from '../tool';
import { clampTime, worldBounds } from './read';

const st = () => useDocument.getState();

const ADD_KINDS = [...(Object.keys(KIND_INFO) as NodeKind[]).filter((k) => KIND_INFO[k].addable), 'shape'] as const;
const KIND_GUIDE = Object.entries(KIND_INFO)
  .filter(([, i]) => i.addable && i.shape)
  .map(([k, i]) => `- ${k}（${i.label}）：${i.shape}`)
  .join('\n');
const partFields = {
  name: opt(str('部品名')),
  position: opt(vec3('親の座標系での位置 [x,y,z] mm')),
  rotation: opt(vec3('XYZ オイラー角 [x,y,z] 度')),
  color: opt(str('#rrggbb')),
  params: opt(numbers('寸法 mm。変える項目だけ書く')),
};

const changeFields = {
  partAdditions: opt(
    list(
      obj({
        partId: str('この呼び出しの中で使う呼び名（半角英数字・_・-）。文書での id は結果の created で返る'),
        kind: oneOf(ADD_KINDS, 'shape は obj に形状を書いた部品'),
        parentId: opt(nullable(str('親の部品の id か、今回追加する部品の呼び名。null なら最上位'))),
        ...partFields,
      }),
      '追加する部品',
    ),
  ),
  partChanges: opt(list(obj({ partId: str('部品の id'), ...partFields }), '既存の部品の変更。変える項目だけ書く')),
  actionChanges: opt(
    list(
      obj({
        id: str('工程の id。無い id を書くと新しい工程になる（新しい工程は type と、wait なら waitTime、point なら partId・pointId・speed、それ以外は partId・axis・distance・speed が必要）'),
        name: opt(str('工程名')),
        type: opt(oneOf(['linear', 'rotary', 'point', 'wait'], 'linear=直動、rotary=回転、point=ロボットを登録位置へ、wait=待機')),
        partId: opt(str('動かす部品の id か、今回追加する部品の呼び名')),
        axis: opt(oneOf(['+x', '-x', '+y', '-y', '+z', '-z'], '動かす部品自身の座標系での方向')),
        distance: opt(num('移動量。直動は mm、回転は度。逆向きは axis で表す', { minimum: 0 })),
        speed: opt(num('最高速度。mm/s または 度/s')),
        accelTime: opt(num('加速・減速それぞれの時間 s', { minimum: 0 })),
        pivot: opt(vec3('回転中心。部品自身の座標系 mm')),
        pointId: opt(str('動かす先の登録位置の id（point だけ）')),
        path: opt(oneOf(['joint', 'line'], 'joint=関節で回り込む、line=直線（point だけ）')),
        approach: opt(num('登録位置の手前で止める距離 mm（point だけ）', { minimum: 0 })),
        carry: opt(list(str(), 'この工程の間だけ一緒に運ぶ部品（ワークなど）の id。書いた配列で全体を置き換え、空なら運ばない')),
        carryAfter: opt(num('動き始めてからワークに当たるまでの距離。最初から触れていれば 0', { minimum: 0 })),
        waitTime: opt(num('待機時間 s', { minimum: 0 })),
        start: opt(
          obj(
            {
              type: oneOf(['cycleStart', 'afterEnd', 'withStart'], 'cycleStart=サイクル開始、afterEnd=refs の全工程の完了後、withStart=refs の先頭の工程と同時'),
              refs: opt(list(str(), '基準にする工程の id。cycleStart では空')),
              delay: opt(num('遅れ s', { minimum: 0 })),
            },
            '開始条件',
          ),
        ),
      }),
      '工程の追加・変更。変える項目だけ書く',
    ),
  ),
  actionRemovals: opt(list(str(), '削除する工程の id。後続の工程の開始条件はつなぎ直す')),
  pointChanges: opt(
    list(
      obj({
        id: str('登録位置の id。無い id を書くと新しい位置になる（partId と position が必要）'),
        name: opt(str('位置の名前')),
        partId: opt(str('ロボットの id か、今回追加するロボットの呼び名')),
        position: opt(vec3('手先の取付面の中心 [x,y,z] mm（ロボットの座標系）')),
        rotation: opt(vec3('手先の向き [x,y,z] 度。[0,0,0] は真下')),
      }),
      'ロボットの登録位置の追加・変更。変える項目だけ書く',
    ),
  ),
  pointRemovals: opt(list(str(), '削除する登録位置の id。工程で使っている位置は削除できない')),
  obj: opt(str('取込CADや shape の形状（OBJ テキスト、mm、Zが上、部品の座標系）。部品ごとに「o 部品のid」の行を付ける。既存の部品は形状が置き換わる')),
};

/** 計画に誤りがあるか、ロック中の部品を変えるなら、何も変えずに失敗させる。 */
function assertPlan(plan: AiPlan) {
  if (plan.errors.length) throw new ToolError(`誤りがあるため、何も変更しませんでした。\n${plan.errors.map((e) => `- ${e}`).join('\n')}`);
  const next = new Map(plan.doc.nodes.map((n) => [n.id, n]));
  const points = (doc: ProjectDoc, robotId: string) => doc.scenario.points.filter((p) => p.nodeId === robotId);
  const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  assertUnlocked(st().doc.nodes.filter((n) => n.locked && (changed(next.get(n.id), n) || changed(points(plan.doc, n.id), points(st().doc, n.id)))).map((n) => n.id));
}

const summary = (plan: AiPlan) => {
  const [first] = plan.changes;
  return `${first.kind}「${first.name}」を${first.op}${plan.changes.length > 1 ? `（ほか ${plan.changes.length - 1} 件）` : ''}`;
};

export const editTools = [
  editTool({
    name: 'apply_changes',
    title: '部品と動作をまとめて変更',
    description: `部品の追加・変更と、工程の追加・変更・削除を差分で指定し、1回の操作として反映する（元に戻すのも1回）。全体を検査し、誤りが1つでもあれば何も変えずに理由を返す。関係する変更は1回にまとめる。
座標は X=右、Y=奥、Z=上。種類ごとの寸法（params）と原点：
${KIND_GUIDE}
動くのは、airCylinder はロッドと子部品だけ、conveyor と rollerConveyor は子部品だけ、turntable・linearAxis・lifter は上に載る面と子部品だけ、robotArm と scaraRobot は手先と子部品（ハンド）だけ。gripper の工程は爪の開閉だけを表す。
${POINT_GUIDE}
ワークの搬送・押出し・持ち上げは、ワーク用の工程を作らず、動かす側の工程の carry に書く。動いた部品はその位置に残るため、戻すには逆向きの工程を足す。
dryRun を true にすると、反映せずに変更点とサイクルタイムだけを返す。`,
    input: { ...changeFields, dryRun: opt(bool('反映せずに検査だけ行う')) },
    prepare: async ({ obj: shape, dryRun, revision: _r, ...changes }: { obj?: string; dryRun?: boolean; revision?: string } & Record<string, unknown>) => {
      const raw = { format: RESULT_FORMAT, version: RESULT_VERSION, mode: 'update', ...changes };
      const plan = (sources: AiShapeSource[]) => {
        const p = buildAiPlan(st().doc, raw, sources, currentLookup());
        assertPlan(p);
        return p;
      };
      if (!shape) return () => plan([]);
      if (!/^\s*o\s+\S/m.test(shape)) throw new ToolError('obj に「o 部品のid」の行がありません');
      const { shapes } = await prepareAiResult('', [{ name: 'ai-shape.obj', data: new TextEncoder().encode(shape) }]);
      const preview = shapes.map((s) => s.source);
      // 誤りのある形状を作業フォルダへ残さないよう、検査が済んでから保存する
      plan(preview);
      const stored = dryRun ? preview : await storeShapes(shapes);
      return () => plan(stored);
    },
    run: ({ dryRun }, makePlan) => {
      const plan = makePlan();
      const label = summary(plan);
      if (!dryRun) commitPlan(label, plan);
      return {
        ...(dryRun ? { dryRun: true } : {}),
        created: Object.fromEntries(plan.created.map((c) => [c.ref, c.id])),
        changes: plan.changes.map(({ reviewNos: _n, ...c }) => c),
        warnings: plan.warnings,
        cycleTimeBefore: round(plan.cycleBefore),
        cycleTimeAfter: round(plan.cycleAfter),
      };
    },
  }),
  editTool({
    name: 'delete_parts',
    title: '部品を削除',
    description: '部品を子部品ごと削除する。その部品を動かす工程も消え、レビューは位置を保って残る。子部品・工程・レビューに影響する場合は、件数を返して止まる。利用者の意図に合っていれば acknowledgeImpact を true にして実行し直す。',
    destructive: true,
    input: { partIds: list(str(), '部品の id', { minItems: 1 }), acknowledgeImpact: opt(bool('子部品・工程・レビューへの影響を承知して削除する')) },
    run: ({ partIds, acknowledgeImpact }) => {
      const ids = partsOf(partIds).map((n) => n.id);
      assertUnlocked(ids, true);
      const impact = removalImpact(st().doc, ids);
      if (!acknowledgeImpact && (impact.nodeCount > ids.length || impact.actionCount || impact.carryCount || impact.reviewCount))
        throw new ToolError(`影響があるため、まだ削除していません：部品 ${impact.nodeCount} 個（子部品を含む）と工程 ${impact.actionCount} 件が消え、${impact.carryCount} 件の工程で運ぶワークから外れ、レビュー ${impact.reviewCount} 件の対象部品がなくなります。問題なければ acknowledgeImpact を true にしてください`);
      return { deleted: ops.deleteParts(ids) };
    },
  }),
  editTool({
    name: 'duplicate_parts',
    title: '部品を複製',
    description: '部品を子部品ごと複製し、複製した部品の id を返す。工程とレビューは複製しない。',
    input: { partIds: list(str(), '部品の id', { minItems: 1 }), offset: opt(vec3('元の位置からのずらし量 mm（親の座標系、既定 [50,-50,0]）')) },
    run: ({ partIds, offset }) => ({ createdPartIds: ops.duplicateParts(partsOf(partIds).map((n) => n.id), offset) }),
  }),
  editTool({
    name: 'move_parts_to_parent',
    title: '部品の親を変更',
    description: '3D上の位置を保ったまま部品の親を変える。子部品は親と一緒に動く。',
    input: {
      partIds: list(str(), '移す部品の id', { minItems: 1 }),
      parentId: nullable(str('新しい親の id。null なら最上位')),
      beforePartId: opt(str('この部品の直前に並べる。省くと末尾')),
    },
    run: ({ partIds, parentId, beforePartId }) => {
      const ids = partsOf(partIds).map((n) => n.id);
      assertUnlocked(ids);
      if (parentId) partOf(parentId);
      if (beforePartId && partOf(beforePartId).parentId !== parentId) throw new ToolError('beforePartId には、新しい親の直下にある部品を指定してください');
      const bad = ids.filter((id) => !canReparent(st().doc.nodes, id, parentId));
      if (bad.length) throw new ToolError(`自分自身や自分の子部品の下へは移せません（${bad.join('、')}）`);
      return { movedPartIds: ops.moveParts(parentId ? '親子関係を設定' : '親子関係を解除', ids, parentId, beforePartId) };
    },
  }),
  editTool({
    name: 'group_parts',
    title: '部品をグループ化',
    description: '部品を新しいグループにまとめ、グループの id を返す。3D上の位置は変わらない。',
    input: { partIds: list(str(), '部品の id', { minItems: 1 }), name: opt(str('グループ名')) },
    run: ({ partIds, name }) => {
      const ids = partsOf(partIds).map((n) => n.id);
      assertUnlocked(ids);
      return { groupId: ops.groupParts(ids, name) };
    },
  }),
  editTool({
    name: 'ungroup_parts',
    title: 'グループを解除',
    description: 'グループを解除し、中の部品をグループの親へ移す。3D上の位置は変わらない。グループを動かす工程は消える。',
    destructive: true,
    input: { groupId: str('グループの id') },
    run: ({ groupId }) => {
      if (partOf(groupId).kind !== 'group') throw new ToolError(`「${partOf(groupId).name}」はグループではありません`);
      assertUnlocked([groupId, ...st().doc.nodes.filter((n) => n.parentId === groupId).map((n) => n.id)]);
      return { partIds: ops.ungroupParts([groupId]) };
    },
  }),
  editTool({
    name: 'set_part_visibility',
    title: '部品の表示を切り替え',
    description: '部品を3D上で表示・非表示にする。非表示の部品は干渉確認の対象からも外れる。文書に保存される。',
    input: { partIds: list(str(), '部品の id', { minItems: 1 }), visible: bool('表示するか') },
    run: ({ partIds, visible }) => {
      const ids = partsOf(partIds)
        .filter((n) => n.visible !== visible)
        .map((n) => n.id);
      if (ids.length) ops.setPartsVisible(ids, visible);
    },
  }),
  editTool({
    name: 'transfer_motion',
    title: '動作とレビューを引き継ぐ',
    description: '構想部品の工程とレビューを、取込CADなど別の部品へ移す。方向と回転中心は、見た目の動きが変わらないよう換算する。unaligned は、向きが座標軸に揃わず方向の確認が必要な工程の数。kept は、引き継ぎ先がロボットでないため元の部品に残した、登録位置へ動かす工程の数。',
    input: { fromPartId: str('引き継ぎ元の部品の id'), toPartId: str('引き継ぎ先の部品の id') },
    run: ({ fromPartId, toPartId }) => {
      partsOf([fromPartId, toPartId]);
      if (fromPartId === toPartId) throw new ToolError('引き継ぎ元と引き継ぎ先が同じです');
      return ops.transferParts(fromPartId, toPartId);
    },
  }),
  editTool({
    name: 'reorder_action',
    title: '工程の並び順を変更',
    description: '工程表での並び順だけを変える。実行の順序は開始条件（start）で決まるため、動作を変えるときは apply_changes を使う。',
    input: { actionId: str('工程の id'), index: int('移す先（先頭が 0）', { minimum: 0 }) },
    run: ({ actionId, index }) => {
      actionOf(actionId);
      if (index >= st().doc.scenario.actions.length) throw new ToolError(`index は ${st().doc.scenario.actions.length - 1} 以下にしてください`);
      ops.moveActionTo(actionId, index);
    },
  }),
  editTool({
    name: 'update_project',
    title: 'プロジェクト情報を変更',
    description: 'プロジェクト名・段階・目標サイクルタイムのどれか1つを変える。',
    input: {
      name: opt(str('プロジェクト名')),
      stage: opt(oneOf(['concept', 'design'], 'concept=構想、design=設計')),
      targetCycleTime: opt(num('目標サイクルタイム s（0 で目標なし）', { minimum: 0 })),
    },
    run: ({ name, stage, targetCycleTime }) => {
      if ([name, stage, targetCycleTime].filter((v) => v !== undefined).length !== 1) throw new ToolError('変える項目を1つだけ指定してください');
      if (name !== undefined) {
        if (!name.trim()) throw new ToolError('プロジェクト名が空です');
        ops.setProjectName(name.trim());
      }
      if (stage !== undefined) ops.setProjectStage(stage);
      if (targetCycleTime !== undefined) ops.setTargetCycleTime(targetCycleTime);
    },
  }),
  editTool({
    name: 'add_review',
    title: 'レビュー指摘を登録',
    description: '3D上の位置にレビュー指摘を登録する。partId を指定すると、指摘のピンが部品の動きに追従する。',
    input: {
      title: str('指摘の要約'),
      body: opt(text('状況・懸念・提案')),
      partId: opt(str('対象の部品の id')),
      position: opt(vec3('指摘位置（time の時点のワールド座標 mm）。省くと対象部品の中心')),
      time: opt(num('再生時刻 s。省くと画面の時刻', { minimum: 0 })),
      author: opt(str('登録者名（既定「AI」）')),
    },
    run: ({ title, body = '', partId, position, time, author = 'AI' }) => {
      const { doc, poseIndex } = st();
      const t = clampTime(time ?? useUi.getState().time);
      if (partId) partOf(partId);
      const b = partId ? worldBounds([partId], t) : null;
      const world = position ?? (b ? (b.min.map((v, i) => (v + b.max[i]) / 2) as Vec3) : null);
      if (!world && !partId) throw new ToolError('partId か position のどちらかを指定してください');
      const frame = frameWorldMatrix(nodeMap(doc.nodes), partId ?? null, poseIndex, t);
      const local = world ? new Vector3(...world).applyMatrix4(frame.invert()) : new Vector3();
      const review = ops.createReview({
        title,
        body,
        author,
        time: t,
        anchor: { nodeId: partId ?? null, local: [local.x, local.y, local.z] },
        camera: cameraApi.get() ?? { position: [1500, -1500, 1500], target: [0, 0, 500] },
      });
      return { reviewId: review.id, no: review.no };
    },
  }),
  editTool({
    name: 'update_review',
    title: 'レビュー指摘を更新',
    description: '指摘の要約・詳細・対応状況を変えるか、返信を付ける。指定した項目を1回の操作として反映する。',
    input: {
      reviewId: str('レビューの id'),
      title: opt(str('指摘の要約')),
      body: opt(text('詳細')),
      status: opt(oneOf(['open', 'progress', 'done'], 'open=未対応、progress=対応中、done=完了')),
      reply: opt(str('追加する返信')),
      author: opt(str('返信者名（既定「AI」）')),
    },
    run: ({ reviewId, title, body, status, reply, author = 'AI' }) => {
      const r = reviewOf(reviewId);
      if ([title, body, status, reply].every((v) => v === undefined)) throw new ToolError('変える項目がありません');
      if (reply !== undefined && [title, body, status].every((v) => v === undefined)) return ops.addReply(reviewId, reply, author);
      ops.updateReview(reviewId, `レビュー #${r.no} を更新`, (x) => {
        if (title !== undefined) x.title = title;
        if (body !== undefined) x.body = body;
        if (status !== undefined) x.status = status;
        if (reply !== undefined) x.replies.push(ops.newReply(reply, author));
      });
    },
  }),
  editTool({
    name: 'delete_review',
    title: 'レビュー指摘を削除',
    description: '指摘を返信ごと削除する。対応が済んだ指摘は、削除せず update_review で status を done にする。',
    destructive: true,
    input: { reviewId: str('レビューの id') },
    run: ({ reviewId }) => {
      const r = reviewOf(reviewId);
      ops.removeReview(reviewId);
      return { deleted: { no: r.no, title: r.title, replies: r.replies.length } };
    },
  }),
  editTool({
    name: 'undo',
    title: 'AIの操作を元に戻す',
    description: '直前の操作を1つ元に戻す。戻せるのは AI の操作だけで、直前が利用者の操作なら何もしない。',
    input: {},
    run: () => {
      const last = st().past.at(-1);
      if (!last) throw new ToolError('元に戻せる操作がありません');
      if (last.source !== 'ai') throw new ToolError(`直前の操作「${last.label}」は利用者によるものです。戻す場合は、利用者にアプリで操作してもらってください`);
      return { undone: st().undo() };
    },
  }),
  editTool({
    name: 'redo',
    title: 'AIの操作をやり直す',
    description: '元に戻した操作を1つやり直す。やり直せるのは AI の操作だけ。',
    input: {},
    run: () => {
      const next = st().future[0];
      if (!next) throw new ToolError('やり直せる操作がありません');
      if (next.source !== 'ai') throw new ToolError(`次の操作「${next.label}」は利用者によるものです。やり直す場合は、利用者にアプリで操作してもらってください`);
      return { redone: st().redo() };
    },
  }),
];
