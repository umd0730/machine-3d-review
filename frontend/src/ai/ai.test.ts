// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { readFileSync } from 'node:fs';
import { BoxGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { createNode } from '../domain/factory';
import { withMark } from '../domain/hits';
import { buildPoseIndex } from '../domain/pose';
import { createEmptyProject, createSampleProject } from '../domain/sample';
import { computeSchedule } from '../domain/schedule';
import { parseProject, serializeProject } from '../domain/serialize';
import type { AssetRef, ProjectDoc } from '../domain/types';
import { parseModel, type ImportedModel } from '../importers/loadModel';
import { buildNewMachinePrompt, buildReviewPrompt, emptyNewMachineForm, MAX_CONTEXT_NODES, type ReviewRequest } from './prompt';
import { buildAiPlan, parseAiJson, planDiff, splitAiText, type AiShapeSource } from './result';
import { boundsSize, buildShapeText, partBounds, partLookup } from './shapeText';

const none = () => null;
const now = new Date(2026, 11, 3, 9, 5);
const asset = (file: string, format: AssetRef['format']): AssetRef => ({ file, name: file, format, size: 1, sha256: '', imported: '', unitScale: format === 'glb' ? 1000 : 1 });
const result = (o: object) => ({ format: 'machine-review-ai-result', version: 2, mode: 'update', ...o });
const obj = async (text: string): Promise<AiShapeSource> => ({
  type: 'obj',
  asset: asset('shape.obj', 'obj'),
  model: await parseModel(new TextEncoder().encode(text).buffer, 'obj', 1, 'ai-shape.obj'),
});

function withCad(): { doc: ProjectDoc; models: Record<string, ImportedModel> } {
  const doc = createSampleProject();
  const part = { path: '0/0', name: 'BRACKET', transform: { position: [0, 0, 0], rotation: [0, 0, 0] }, meshes: [{ geometry: new BoxGeometry(80, 40, 20), color: null }], children: [] } as ImportedModel['root'];
  doc.nodes.push(createNode('importPart', { id: 'cad', name: 'ブラケット CAD', parentId: 'frame', params: { assetFile: 'old.glb', sourcePath: '0/0' } }));
  return { doc, models: { 'old.glb': { root: part, parts: new Map([['0/0', part]]), partCount: 1, triangleCount: 12 } } };
}

function reviewPrompt(doc: ProjectDoc, requests: ReviewRequest[], policy: 'ask' | 'guess' = 'ask', lookup: Parameters<typeof buildReviewPrompt>[0]['lookup'] = none) {
  const schedule = computeSchedule(doc);
  return buildReviewPrompt({ doc, schedule, poseIndex: buildPoseIndex(schedule, doc.nodes), requests, policy, lookup, now });
}

describe('指示文', () => {
  const req: ReviewRequest = { reviewId: 'r1', nodeIds: ['chute'], scope: 'model', note: '' };

  it('指摘の部品名・位置・そのとき動いている工程を載せる', () => {
    const p = reviewPrompt(createSampleProject(), [req]);
    expect(p).toContain('対象部品：排出シュート（id: chute）');
    expect(p).toContain('X190 Y-125 Z825');
    expect(p).toContain('「押出し 前進」の動作中');
    expect(p).toContain('おまかせ（周囲に合わせる）');
    expect(p).not.toContain('actionChanges：');
  });
  it('返信と補足を載せ、動作だけの依頼では部品の変え方を省く', () => {
    const p = reviewPrompt(createSampleProject(), [{ reviewId: 'r2', nodeIds: ['stopper'], scope: 'motion', note: '速度は変えない' }], 'guess');
    expect(p).toContain('電磁弁の応答');
    expect(p).toContain('依頼者の補足（最優先）：速度は変えない');
    expect(p).toContain('質問せずに作成する');
    expect(p).not.toContain('partChanges の例');
  });
  it('干渉は、部品・時間・位置を載せ、指摘の目印は本文に出さない', () => {
    const doc = createSampleProject();
    doc.reviews[0].body = withMark('当たりを避けたい', 'chute|stopper', 'linked');
    const schedule = computeSchedule(doc);
    const hit = { a: 'stopper', b: 'chute', periods: [{ from: 0.5, to: 0.8 }], firstTime: 0.5, point: [10, 20, 30] as [number, number, number] };
    const p = buildReviewPrompt({ doc, schedule, poseIndex: buildPoseIndex(schedule, doc.nodes), requests: [req], hits: [{ hit, nodeIds: ['stopper'], scope: 'auto', note: '' }], extras: [{ text: '配色は変えない', nodeIds: ['chute'], scope: 'model' }], policy: 'ask', lookup: none, now });
    expect(p).toContain('下のレビュー指摘・干渉の確認結果・要望に沿って');
    expect(p).toContain('# 干渉 1（変更する対象：内容から判断する）');
    expect(p).toContain('「排出シュート」（id: chute）が、動作中に重なっています');
    expect(p).toContain('重なる時間：0.50〜0.80秒');
    expect(p).toContain('X10 Y20 Z30');
    expect(p).toContain('# 要望（最優先。変更する対象：モデル）\n配色は変えない\n変えてよい部品：排出シュート（id: chute）');
    expect(p).toContain('詳細：当たりを避けたい');
    expect(p).not.toContain('［干渉の');
  });

  it('要望だけでも指示を作り、モデルと動作のどちらも変えられる', () => {
    const doc = createSampleProject();
    const schedule = computeSchedule(doc);
    const p = buildReviewPrompt({ doc, schedule, poseIndex: buildPoseIndex(schedule, doc.nodes), requests: [], extras: [{ text: '全体を低くしたい', nodeIds: [], scope: 'auto' }], policy: 'guess', lookup: none, now });
    expect(p).toContain('下の要望に沿って修正してください。\n依頼に関係のない');
    expect(p).toContain('全体を低くしたい');
    expect(p).toContain('_shape.txt');
  });

  it('要望の範囲に合わせて、変更データの説明を絞る', () => {
    const doc = createSampleProject();
    const schedule = computeSchedule(doc);
    const p = buildReviewPrompt({ doc, schedule, poseIndex: buildPoseIndex(schedule, doc.nodes), requests: [], extras: [{ text: '速くしたい', nodeIds: ['pusher'], scope: 'motion' }], policy: 'guess', lookup: none, now });
    expect(p).toContain('# 要望（最優先。変更する対象：動作）\n速くしたい\n変えてよい部品：');
    expect(p).toContain('actionChanges：');
    expect(p).not.toContain('partChanges の例');
  });

  it('要望にIDで書かれた部品は、部品が多くても部品の一覧に含める', () => {
    const doc = createSampleProject();
    for (let i = 0; i < 300; i++) doc.nodes.push(createNode('box', { id: `x${i}`, name: `X${i}` }));
    const schedule = computeSchedule(doc);
    const p = buildReviewPrompt({ doc, schedule, poseIndex: buildPoseIndex(schedule, doc.nodes), requests: [], extras: [{ text: 'x299、x298を低くする', nodeIds: ['pusher'], scope: 'auto' }], policy: 'guess', lookup: none, now });
    expect(p).toContain('- id: x299／');
    expect(p).toContain('- id: x298／');
    expect(p).not.toContain('- id: x297／');
  });

  it('部品が多くても、対象部品は残して件数を制限する', () => {
    const doc = createSampleProject();
    for (let i = 0; i < 300; i++) doc.nodes.unshift(createNode('box', { id: `x${i}`, name: `X${i}`, parentId: 'frame' }));
    const p = reviewPrompt(doc, [req]);
    expect(p.match(/^- id: /gm)).toHaveLength(MAX_CONTEXT_NODES);
    expect(p).toContain('- id: chute／');
    expect(p).toContain('- id: chute_plate／');
    expect(p).toMatch(/関係の薄い部品 \d+ 個は省いています/);
  });
  it('AIが作るファイルの名前に、機械名と日時を入れさせる', () => {
    const p = buildNewMachinePrompt(emptyNewMachineForm(), now);
    expect(p).toContain('ワーク搬送機_20261203-0905_model.glb、ワーク搬送機_20261203-0905_data.json');
    expect(p).toContain('空白と \\ / : *');
    expect(reviewPrompt(createSampleProject(), [req])).toContain('_20261203-0905_shape.txt');
    expect(reviewPrompt(createSampleProject(), [{ ...req, scope: 'motion' }])).not.toContain('shape.txt');
  });
  it('新規GLBだけに標準名と親子関係を示し、工程例も可動部の名前にそろえる', () => {
    const p = buildNewMachinePrompt(emptyNewMachineForm(), now);
    expect(p).toContain('base（ベース）> base-right（右ベース）');
    expect(p).toContain('cover（カバー）> cover-front（前面カバー）');
    expect(p).toContain('連番だけの区別は禁止');
    expect(p).toContain('「主な部品」で指定された日本語名を優先');
    expect(p.match(/"partId":\s*"pusher-cylinder-rod"/g)).toHaveLength(2);
    expect(reviewPrompt(createSampleProject(), [req])).not.toContain('# 部品名と階層の決まり');
  });
  it('新規作成：空欄は未定の項目になり、入力した値は載る', () => {
    expect(buildNewMachinePrompt(emptyNewMachineForm(), now)).toContain('- どんな装置か');
    const p = buildNewMachinePrompt({ ...emptyNewMachineForm(), overview: '搬送機', width: '1400', height: '700くらい', parts: [{ name: 'シュート', size: '', note: '' }] }, now);
    expect(p).toContain('設置範囲の幅：1400 mm');
    expect(p).toContain('設置範囲の高さ：700くらい');
    expect(p).toContain('- シュートの寸法');
    expect(p).not.toContain('- どんな装置か');
  });
});

describe('回答の仕分け', () => {
  const json = JSON.stringify(result({}));
  it('説明文に混ざったJSONと形状を取り出す', () => {
    const t = splitAiText(`直しました。\n\`\`\`json\n${json}\n\`\`\`\n形状：\n\`\`\`\no cad\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n\`\`\`\n以上`);
    expect(parseAiJson(t.json!)).toMatchObject({ mode: 'update' });
    expect(t.obj).toContain('o cad');
    expect(splitAiText(`結果です ${json} 以上`).json).toBe(json);
    expect(splitAiText('こんにちは')).toEqual({ json: null, obj: null });
  });
  it('別形式や壊れたJSONは理由を示して拒否し、末尾のカンマは許す', () => {
    expect(() => parseAiJson('{"format":"x"}')).toThrow('format');
    expect(() => parseAiJson('{"format":')).toThrow('読めません');
    expect(parseAiJson('{"format":"machine-review-ai-result","version":2,"partChanges":[],}')).toBeTruthy();
  });
});

describe('壊れた回答', () => {
  it.each([
    ['改行だけが続く', `回答です${'\n'.repeat(50_000)}おわり`],
    ['閉じない囲みが続く', '```a'.repeat(50_000)],
  ])('%sと、画面を止めずに読み終える', (_, text) => {
    const started = performance.now();
    expect(splitAiText(text)).toEqual({ json: null, obj: null });
    expect(performance.now() - started).toBeLessThan(500); // 直す前は1秒以上かかった
  });
  it('文字列の場所にオブジェクトがあっても、例外にせず誤りとして示す', () => {
    const bad = { toString: 1 };
    const { errors } = buildAiPlan(createSampleProject(), result({
      partAdditions: [{ partId: 'b', kind: bad }],
      actionChanges: [{ id: 'a1', type: bad, axis: bad }, { id: 'n', type: 'point', pointId: bad, path: bad }],
      actionRemovals: [bad],
      pointRemovals: [bad],
    }), [], none);
    for (const key of ['kind', 'type', 'axis', 'pointId', 'path']) expect(errors.some((e) => e.includes(`${key}「{"toString":1}」`))).toBe(true);
    expect(errors.filter((e) => /の1件目の(工程|位置)「\{"toString":1\}」/.test(e))).toHaveLength(2);
  });
});

describe('結果の反映', () => {
  it('部品と工程を変え、変更前後とサイクルタイムを示す。元の文書は変えない', () => {
    const doc = createSampleProject();
    const snapshot = JSON.stringify(doc);
    const plan = buildAiPlan(doc, result({
      partChanges: [{ partId: 'chute', position: [190, -300, 705], reviewNos: [1] }, { partId: 'pusher', params: { stroke: 300 } }],
      actionChanges: [{ id: 'a1', speed: 1000 }],
      assumptions: ['仮定'],
    }), [], none);
    expect(plan.errors).toEqual([]);
    expect(JSON.stringify(doc)).toBe(snapshot);
    expect(plan.doc.nodes.find((n) => n.id === 'chute')!.transform.position).toEqual([190, -300, 705]);
    expect(plan.doc.scenario.actions.find((a) => a.id === 'a1')).toMatchObject({ speed: 1000, distance: 610, nodeId: 'conveyor' });
    expect(plan.changes[0]).toMatchObject({ name: '排出シュート', reviewNos: [1], details: [{ before: '190, -300, 715', after: '190, -300, 705' }] });
    expect(plan.cycleAfter).toBeLessThan(plan.cycleBefore);
    expect(plan.doc.reviews).toEqual(doc.reviews);
  });

  it('部品を追加し、その部品を動かす工程を部品名で対応付ける', () => {
    const plan = buildAiPlan(createSampleProject(), result({
      partAdditions: [
        { partId: 'pad', name: 'パッド', kind: 'box', parentId: 'arm', params: { width: 10 } },
        { partId: 'arm', name: 'アーム', kind: 'group', parentId: 'frame', position: [0, 0, 800] },
      ],
      actionChanges: [{ id: 'a8', name: 'アーム移動', type: 'linear', partId: 'arm', axis: '-x', distance: 50, speed: 100, start: { type: 'afterEnd', refs: ['a6'] } }],
      actionRemovals: ['a5'],
    }), [], none);
    expect(plan.errors).toEqual([]);
    const arm = plan.doc.nodes.find((n) => n.name === 'アーム')!;
    expect(plan.doc.nodes.find((n) => n.name === 'パッド')).toMatchObject({ parentId: arm.id, params: { width: 10, height: 100 } });
    expect(plan.doc.scenario.actions.find((a) => a.id === 'a8')!.nodeId).toBe(arm.id);
    expect(plan.doc.scenario.actions.some((a) => a.id === 'a5')).toBe(false);
    expect(parseProject(serializeProject(plan.doc)).warnings).toEqual([]);
  });

  it('運ぶワークを部品名で対応付け、変更前後を部品名で示す', () => {
    const plan = buildAiPlan(createSampleProject(), result({
      partAdditions: [{ partId: 'w2', name: '小物', kind: 'box' }],
      actionChanges: [{ id: 'a4', carry: ['work', 'w2'], carryAfter: 15 }],
    }), [], none);
    expect(plan.errors).toEqual([]);
    const added = plan.doc.nodes.find((n) => n.name === '小物')!;
    expect(plan.doc.scenario.actions.find((a) => a.id === 'a4')).toMatchObject({ carry: ['work', added.id], carryAfter: 15 });
    expect(plan.changes.find((c) => c.kind === '工程')!.details).toEqual([
      expect.objectContaining({ label: '運ぶワーク', before: 'ワーク 120角', after: 'ワーク 120角、小物' }),
      expect.objectContaining({ label: '空走距離' }),
    ]);
  });

  it('ロボットの位置と、そこへ動かす工程を追加・変更できる。使用中の位置は消せない', () => {
    const doc = createEmptyProject();
    const plan = buildAiPlan(
      doc,
      result({
        partAdditions: [{ partId: 'rb', kind: 'robotArm', name: 'ロボット' }],
        pointChanges: [{ id: 'p_pick', name: '取る位置', partId: 'rb', position: [500, 200, 300], rotation: [0, 0, 90] }, { id: 'p_far', partId: 'rb', position: [3000, 0, 0] }],
        actionChanges: [
          { id: 'a1', name: '上へ', type: 'point', partId: 'rb', pointId: 'p_pick', approach: 100, speed: 500, start: { type: 'cycleStart' } },
          { id: 'a2', name: '下降', type: 'point', partId: 'rb', pointId: 'p_pick', path: 'line', speed: 100, accelTime: 0, start: { type: 'afterEnd', refs: ['a1'] } },
        ],
      }),
      [],
      none,
    );
    expect(plan.errors).toEqual([]);
    expect(plan.warnings.join()).toMatch(/「p_far」：手先が届きません/);
    expect(computeSchedule(plan.doc).items.get('a2')!.duration).toBeCloseTo(1, 5);
    const robot = plan.created[0].id;
    expect(plan.doc.scenario.points[0]).toEqual({ id: 'p_pick', name: '取る位置', nodeId: robot, position: [500, 200, 300], rotation: [0, 0, 90] });
    expect(plan.changes.find((c) => c.name === '下降')!.details).toContainEqual({ label: '動かす先', before: undefined, after: '取る位置' });

    // 指示文にも載り、返ってきた変更を同じ id で反映できる
    const review = { ...createSampleProject().reviews[0], anchor: { nodeId: robot, local: [0, 0, 0] as [number, number, number] } };
    const p = reviewPrompt({ ...plan.doc, reviews: [review] }, [{ reviewId: review.id, nodeIds: [robot], scope: 'both', note: '' }]);
    expect(p).toContain('"pointId":"p_pick","path":"line"');
    expect(p).toContain('# ロボットの登録位置\n{"id":"p_pick"');
    expect(p).toContain('pointChanges：');
    const moved = buildAiPlan(plan.doc, result({ pointChanges: [{ id: 'p_pick', position: [500, 200, 250] }], pointRemovals: ['p_far'] }), [], none);
    expect(moved.errors).toEqual([]);
    expect(moved.changes.map((c) => `${c.kind}${c.op}${c.name}`)).toEqual(['位置変更取る位置', '位置削除p_far']);
    const bad = buildAiPlan(plan.doc, result({ pointRemovals: ['p_pick'], pointChanges: [{ id: 'x', partId: 'none', position: [0, 0, 0] }], actionChanges: [{ id: 'a2', pointId: 'zzz' }] }), [], none).errors.join('\n');
    expect(bad).toMatch(/「上へ」で使っているため削除できません/);
    expect(bad).toMatch(/pointId「zzz」が見つかりません/);
    expect(bad).toMatch(/部品「none」が見つかりません/);
  });
  it('Y が上だったころの指示で作られた結果は、作り直しを案内して拒否する', () => {
    expect(() => parseAiJson('{"format":"machine-review-ai-result","version":1}')).toThrow('作り直して');
  });

  it.each([
    ['存在しない部品', { partChanges: [{ partId: 'nope', position: [0, 0, 0] }] }, '見つかりません'],
    ['使えない寸法項目', { partChanges: [{ partId: 'chute_plate', params: { assetFile: 1 } }] }, 'params.assetFile'],
    ['負の寸法', { partChanges: [{ partId: 'chute_plate', params: { width: -1 } }] }, '0より大きい'],
    ['数値でない位置', { partChanges: [{ partId: 'chute', position: ['1', 2, 3] }] }, '数値'],
    ['負の移動量', { actionChanges: [{ id: 'a1', distance: -5 }] }, '0以上'],
    ['循環する開始条件', { actionChanges: [{ id: 'a3', start: { type: 'afterEnd', refs: ['a6'] } }] }, '循環'],
    ['存在しない基準工程', { actionChanges: [{ id: 'a3', start: { type: 'afterEnd', refs: ['zz'] } }] }, '削除されています'],
    ['項目が足りない新工程', { actionChanges: [{ id: 'n1', type: 'linear', partId: 'chute' }] }, 'speed がありません'],
    ['継承プロパティ名の種類', { partAdditions: [{ partId: 'q', kind: 'constructor' }] }, '使えません'],
    ['循環する親子', { partAdditions: [{ partId: 'p', kind: 'box', parentId: 'q' }, { partId: 'q', kind: 'box', parentId: 'p' }] }, '循環'],
    ['運べない部品', { actionChanges: [{ id: 'a1', carry: ['frame'] }] }, '入っています'],
    ['動かす部品自身を運ぶ', { actionChanges: [{ id: 'a4', carry: ['pusher'] }] }, '運'],
    ['存在しない運ぶ部品', { actionChanges: [{ id: 'a1', carry: ['nope'] }] }, '見つかりません'],
    ['配列でない carry', { actionChanges: [{ id: 'a1', carry: 'work' }] }, '配列'],
    ['負の空走距離', { actionChanges: [{ id: 'a4', carryAfter: -1 }] }, '0以上'],
    ['変更なし', {}, '反映する変更がありません'],
  ])('誤りを検出する：%s', (_n, o, message) => {
    expect(buildAiPlan(createSampleProject(), result(o), [], none).errors.join('\n')).toContain(message);
  });
});

describe('形状のテキスト化と差し替え', () => {
  it('取込CADをテキストにして戻すと同じ大きさで、id・動作・レビューが残る', async () => {
    const { doc, models } = withCad();
    doc.scenario.actions[0].nodeId = 'cad';
    doc.reviews[0].anchor.nodeId = 'cad';
    const lookup = partLookup(models);
    const shape = buildShapeText(doc.nodes, lookup)!;
    expect(shape).toMatchObject({ partCount: 1, triangleCount: 12 });
    expect(shape.text.match(/^v /gm)).toHaveLength(8);

    const src = await obj(shape.text.replaceAll('40 ', '60 '));
    const plan = buildAiPlan(doc, null, [src], lookup);
    expect(plan.errors).toEqual([]);
    const n = plan.doc.nodes.find((x) => x.id === 'cad')!;
    expect(n.params).toEqual({ assetFile: 'shape.obj', sourcePath: '0/0' });
    expect(boundsSize(partBounds(partLookup({ 'shape.obj': src.model })(n))!)).toEqual([120, 40, 20]);
    expect(plan.doc.scenario.actions[0].nodeId).toBe('cad');
    expect(plan.doc.reviews[0].anchor.nodeId).toBe('cad');
    expect(plan.doc.assets.map((a) => a.file)).toContain('shape.obj');
  });
  it('指示文に添付ファイルの扱いを載せるのは、形状を渡すときだけ', () => {
    const { doc, models } = withCad();
    const req: ReviewRequest = { reviewId: 'r1', nodeIds: ['cad'], scope: 'model', note: '' };
    expect(reviewPrompt(doc, [req], 'ask', partLookup(models))).toContain('添付の ai-shape.txt');
    expect(reviewPrompt(doc, [{ ...req, scope: 'motion' }], 'ask', partLookup(models))).not.toContain('ai-shape.txt');
  });
  it('新しい複雑形状を追加できる', async () => {
    const plan = buildAiPlan(createSampleProject(), result({ partAdditions: [{ partId: 'rib', name: 'リブ', kind: 'shape', parentId: 'chute' }] }), [await obj('o rib\nv 0 0 0\nv 9 0 0\nv 0 9 0\nf 1 2 3\n')], none);
    expect(plan.errors).toEqual([]);
    expect(plan.doc.nodes.find((n) => n.name === 'リブ')).toMatchObject({ kind: 'importPart', parentId: 'chute' });
  });
  it('対応しない部品・壊れた頂点番号・使われない形状は拒否する', async () => {
    const tri = (o: string, f = 'f 1 2 3') => `o ${o}\nv 0 0 0\nv 9 0 0\nv 0 9 0\n${f}\n`;
    const run = async (t: string) => buildAiPlan(createSampleProject(), null, [await obj(t)], none).errors.join('\n');
    expect(await run(tri('pusher'))).toContain('置き換えられません');
    expect(await run(tri('unknown'))).toContain('partAdditions にもありません');
    expect(await run(tri('chute_plate', 'f 1 2 99'))).toContain('存在しない頂点番号');
    expect(await run(tri('chute_plate', 'f 1 2 3\nf 1 2 99'))).toContain('存在しない頂点番号');
  });
  it('新規作成：GLBのノード名で工程を対応付ける', async () => {
    const buf = readFileSync(new URL('../../../samples/push-unit-cad.glb', import.meta.url));
    const model = await parseModel(new Uint8Array(buf).buffer, 'glb', 1000, 'machine.glb');
    const source: AiShapeSource = { type: 'glb', asset: asset('m.glb', 'glb'), model };
    const plan = buildAiPlan(createEmptyProject(), result({
      mode: 'new',
      project: { name: '新装置', targetCycleTime: 3 },
      partChanges: [{ partId: 'PUSHER_ROD_PAD', name: '押出しロッド' }],
      actionChanges: [{ id: 'a1', name: '前進', type: 'linear', partId: 'PUSHER_ROD_PAD', axis: '-y', distance: 100, speed: 200, accelTime: 0, start: { type: 'cycleStart', refs: [], delay: 0 } }],
    }), [source], none);
    expect(plan.errors).toEqual([]);
    expect(plan.doc.meta.name).toBe('新装置');
    expect(plan.doc.scenario.targetCycleTime).toBe(3);
    expect(plan.cycleAfter).toBeCloseTo(0.5);
    expect(plan.doc.nodes.find((n) => n.id === plan.doc.scenario.actions[0].nodeId)!.name).toBe('押出しロッド');
  });
});

describe('差分の反映', () => {
  it('変えていない部品・工程・レビューは、元のオブジェクトをそのまま使う', () => {
    const doc = createSampleProject();
    const planned = structuredClone(doc);
    planned.nodes.find((n) => n.id === 'chute')!.name = '変更後';
    const diff = planDiff(doc, planned);
    expect(diff.nodes!.filter((n, i) => n !== doc.nodes[i]).map((n) => n.id)).toEqual(['chute']);
    expect(diff.scenario!.actions.every((a, i) => a === doc.scenario.actions[i])).toBe(true);
    expect(diff.reviews!.every((r, i) => r === doc.reviews[i])).toBe(true);
  });
});
