// Copilot などの対話型 AI に貼り付ける指示文を作る。文書と入力から文字列を作るだけの純関数。
import { DEFAULT_PARAMS, KIND_INFO } from '../domain/factory';
import { stripMark } from '../domain/hits';
import type { Interference } from '../domain/interference';
import { isRobot } from '../domain/linkage';
import { frameWorldMatrix, type PoseIndex } from '../domain/pose';
import type { Schedule } from '../domain/schedule';
import { childrenOf, descendantIds, nodeMap } from '../domain/tree';
import type { Action, NodeKind, ProjectDoc, Review, RobotPoint, SceneNode, Vec3 } from '../domain/types';
import { Vector3 } from 'three';
import { boundsSize, partBounds, type PartLookup } from './shapeText';

export const RESULT_FORMAT = 'machine-review-ai-result';
/** 2：Z が上の座標系と、運ぶワーク（carry） */
export const RESULT_VERSION = 2;
export const SHAPE_INPUT_FILE = 'ai-shape.txt';

const pad2 = (n: number) => String(n).padStart(2, '0');
/** ファイル名に使う日時（端末の時刻）。例：20261223-1405 */
export const fileStamp = (d: Date) => `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;

/** AI が作るファイルの名前の決まり。種類は末尾の語と拡張子で区別する。 */
function fileNameGuide(now: Date, example: string, suffixes: string[], source: string): string {
  const stamp = fileStamp(now);
  return `ファイル名の決まり：
- 「機械名_日付-時刻_種類.拡張子」にする。例：${suffixes.map((x) => `${example}_${stamp}_${x}`).join('、')}
- 機械名：${source}、何の機械か分かる短い名前を考える（20文字以内）。空白と \\ / : * ? " < > | は使わない。
- 日付-時刻：ファイルを作った日本時間を YYYYMMDD-HHmm で書く。現在時刻が分からなければ ${stamp} を使う。
- 同じ回に作るファイルは、機械名と日付-時刻をそろえる。作り直すときは、機械名を変えず日付-時刻を新しくする。`;
}

export type ChangeScope = 'auto' | 'model' | 'motion' | 'both';
export type UnknownPolicy = 'ask' | 'guess';

export const SCOPE_LABEL: Record<ChangeScope, string> = {
  auto: 'AIにおまかせ',
  model: 'モデル',
  motion: '動作',
  both: 'モデルと動作の両方',
};

export interface ReviewRequest {
  reviewId: string;
  nodeIds: string[];
  scope: ChangeScope;
  note: string;
}

/** 直してほしい、動作中の干渉。 */
export interface HitRequest extends Omit<ReviewRequest, 'reviewId'> {
  hit: Interference;
}

/** 指摘にも干渉にもない依頼。 */
export interface ExtraRequest {
  text: string;
  nodeIds: string[];
  scope: ChangeScope;
}

/** 一度に載せる部品の上限。多すぎると指示が埋もれ、入力文字数の上限も超えやすい。 */
export const MAX_CONTEXT_NODES = 60;

const n1 = (v: number) => String(Math.round(v * 10) / 10);
const vec = (v: Vec3) => `[${v.map(n1).join(', ')}]`;
const orNone = (s: string) => s.trim() || 'なし';

function kindGuide(kinds: Iterable<NodeKind>): string {
  return [...new Set(kinds)]
    .filter((k) => KIND_INFO[k].shape)
    .map((k) => `- ${k}（${KIND_INFO[k].label}）：${KIND_INFO[k].shape}`)
    .join('\n');
}

const motionGuide = (partId: string, workId: string) => `工程1件の例：
{"id":"a4","name":"押出し 前進","type":"linear","partId":"${partId}","axis":"+x","distance":260,"speed":520,"accelTime":0.1,"pivot":[0,0,0],"carry":["${workId}"],"carryAfter":10,"waitTime":0,"start":{"type":"afterEnd","refs":["a3"],"delay":0}}
- type：linear=直動、rotary=回転、wait=待機（partId は書かず、waitTime に秒数）。
- axis：+x、-x、+y、-y、+z、-z のどれか。動かす部品自身の座標系での方向。
- distance：直動は mm、回転は度。必ず0以上にし、逆向きは axis で表す。
- speed：最高速度。直動は mm/秒、回転は度/秒。0より大きい値。
- accelTime：加速と減速それぞれにかける秒数。
- pivot：回転中心。部品自身の座標系、mm。
- start.type：cycleStart=サイクル開始（refs は空）、afterEnd=refs の全工程が終わった後、withStart=refs の先頭の工程と同時。
- start.refs は工程の id、start.delay は遅れの秒数（0以上）。工程どうしの参照を循環させない。
- 動いた部品はその位置に残る。元に戻すには、逆向きの工程を追加する。
- 子部品は親と一緒に動く。
- carry：この工程の間だけ一緒に運ぶ部品（ワークなど）の id の配列。搬送・押出し・持ち上げは、ワークの工程を別に作らず carry で表す。工程が終わるとワークはその場に残る。運ばなければ空にする。
- carryAfter：動き始めてからワークに当たるまでの距離（mm）。最初から触れていれば0。`;

const HOST_MOTION_GUIDE = `- airCylinder はロッドと子部品だけ、conveyor と rollerConveyor は子部品と carry の部品だけ、turntable・linearAxis・lifter は上に載る面と子部品だけが動く。
- robotArm と scaraRobot は、手先と子部品（ハンド）だけが動き、アームは自動で追従する。ハンド（gripper・vacuumPad）はロボットの子にして、position を手先の位置にする。
- gripper の工程は爪の開閉だけを表す（-x=閉じる、+x=開く、distance は片側の移動量）。つかんだワークは、ロボット側の工程の carry に書く。`;

/** 登録位置（ロボットの手先を動かす先）の説明。MCP の説明でも使う。 */
export const POINT_GUIDE = `- ロボットの手先を動かす先は、位置として登録して使う。position は手先の取付面の中心（ロボットの座標系、mm）、rotation は手先の向き（XYZオイラー角、度）で、[0,0,0] なら真下を向く。ハンドの先は、取付面からハンドの長さだけ先にある。
- type が point の工程は、partId のロボットの手先を pointId の位置へ動かす。axis・distance は書かない。移動量は、始まる時点の手先の位置から決まる。
- path：joint=関節を同時に動かして回り込む（離れた位置への移動）、line=まっすぐ動かす（下降・上昇）。
- approach：手先の軸に沿って手前で止める距離（mm）。同じ位置に approach を付けた工程と 0 の工程を並べると、真上へ移ってから下降する動きになる。
- point の工程は、同じロボットのほかの移動と時間を重ねない。`;

const GLB_GUIDE = `- GLB（バイナリ）1ファイル。外部ファイルを参照せず、圧縮拡張（Draco など）を使わない。
- 単位はm（1000mm=1.0）。GLBの仕様どおりYが上、床がY=0で作る。
- 取り込むとアプリの座標（X=右、Y=奥、Z=上、mm）に換算される。GLBの (x, y, z) は、アプリでは (x, −z, y) になる。JSON側の axis・pivot・position は、換算後のアプリの座標とmmで書く。例：GLBで上（+Y）へ動く部品は axis を "+z"、GLBで手前（+Z）へ動く部品は "-y" にする。
- 別々に動く部品はノードを分ける。一緒に動く部品は親ノードの下に入れる。
- 各ノードの原点は、直動部品は底面の中心、回転部品は回転軸上に置く。ノードに拡大縮小を残さない。
- 色はマテリアルの baseColorFactor で付け、画像は使わない。
- アニメーションはGLBに入れない。動作は動作データだけで表す。`;

const GLB_NAMING_GUIDE = `# 部品名と階層の決まり
- 「主な部品」で指定された日本語名を優先し、未指定の部品は次の標準名にそろえる。装置に必要なものだけ使い、該当しない部品は用途が伝わる名前を付ける。
- 標準名（GLB名／日本語名）：base／ベース、frame／架台、cover／カバー、door／扉、bracket／ブラケット、guide／ガイド、conveyor／コンベア、cylinder／シリンダ、pusher／押出しユニット、stopper／ストッパ、sensor／センサ、chute／シュート、work／ワーク。
- GLBの親子関係は、設備の機能や組付け単位で作る。親はユニット名、子は親名に役割や位置をハイフンでつなぐ。下の「>」は実際の親子関係を示し、名前には含めない。単体部品に空の親を作らない。
  - base（ベース）> base-right（右ベース）、base-left（左ベース）
  - cover（カバー）> cover-front（前面カバー）、cover-rear（背面カバー）
  - pusher（押出しユニット）> pusher-cylinder（押出しシリンダ）> pusher-cylinder-rod（押出しシリンダのロッド）
- 固定部は可動部の子にしない。例ではロッドだけを伸縮させ、本体は固定する。
- GLB名は半角英小文字・数字・ハイフンで全体で一意にする。base1、base2、base3 や部品1のような連番だけの区別は禁止。同じ役割の部品が繰り返す場合だけ、位置や用途の後に番号を付ける（例：conveyor-return-roller-01）。再生成時も同じ部品の名前を維持する。
- 出力前に、親を含む全ノードに日本語名が対応し、partChanges と actionChanges の partId がGLBのノード名と完全一致することを確認する。`;

function describeNode(node: SceneNode, lookup: PartLookup): string {
  const parts = [`- id: ${node.id}／${node.name}／種類 ${node.kind}`, `親 ${node.parentId ?? 'なし'}`, `position ${vec(node.transform.position)}`];
  if (node.transform.rotation.some((v) => v !== 0)) parts.push(`rotation ${vec(node.transform.rotation)}`);
  if (node.kind === 'importRoot' || node.kind === 'importPart') {
    const b = partBounds(lookup(node));
    if (b) {
      const s = boundsSize(b);
      parts.push(`取込CAD、外形 X${n1(s[0])}×Y${n1(s[1])}×Z${n1(s[2])}（部品座標で ${vec(b.min)} から ${vec(b.max)}）`);
    } else parts.push('取込CAD（この部品自体に形状なし）');
  } else if (node.kind !== 'group') {
    parts.push(
      Object.entries(node.params)
        .map(([k, v]) => `${k} ${n1(v as number)}`)
        .join('・'),
    );
  }
  parts.push(`色 ${node.color}`);
  if (!node.visible) parts.push('非表示');
  if (node.locked) parts.push('ロック中（変更しない）');
  return parts.join('／');
}

/** 対象部品と、その親・子・隣、動作に関わる部品を近い順に選ぶ。mentionedIds は、文章の中で指定された部品。 */
export function contextNodes(doc: ProjectDoc, targetIds: string[], mentionedIds: string[] = []): { nodes: SceneNode[]; omitted: number } {
  const map = nodeMap(doc.nodes);
  const picked = new Set<string>();
  const add = (id: string | null | undefined) => {
    if (id && map.has(id)) picked.add(id);
  };
  const targets = targetIds.filter((id) => map.has(id));
  targets.forEach(add);
  mentionedIds.forEach(add);
  for (const id of targets) {
    let p = map.get(id)!.parentId;
    while (p && !picked.has(p)) {
      add(p);
      p = map.get(p)?.parentId ?? null;
    }
  }
  for (const id of targets) descendantIds(doc.nodes, id).forEach(add);
  for (const id of targets) childrenOf(doc.nodes, map.get(id)!.parentId).forEach((n) => add(n.id));
  doc.scenario.actions.forEach((a) => [a.nodeId, ...a.carry].forEach(add));
  // 対象が決まっていない指摘だけのときは、全体を渡して AI に探させる
  if (targets.length === 0) doc.nodes.forEach((n) => add(n.id));
  const keep = new Set([...picked].slice(0, MAX_CONTEXT_NODES));
  return { nodes: doc.nodes.filter((n) => keep.has(n.id)), omitted: doc.nodes.length - keep.size };
}

/** 要望や補足に、部品IDで書かれた部品。 */
function mentionedIds(doc: ProjectDoc, requests: { text?: string; note?: string }[]): string[] {
  const words = new Set(requests.flatMap((r) => `${r.text ?? ''} ${r.note ?? ''}`.match(/[\w-]+/g) ?? []));
  return doc.nodes.filter((n) => words.has(n.id)).map((n) => n.id);
}

/** AI に形状テキストを渡す部品（対象とその子孫のうち、形状を持つ取込CAD）。 */
export function shapeNodes(doc: ProjectDoc, requests: Pick<ReviewRequest, 'nodeIds' | 'scope'>[], lookup: PartLookup): SceneNode[] {
  const ids = new Set<string>();
  for (const r of requests) {
    if (r.scope === 'motion') continue;
    for (const id of r.nodeIds) {
      ids.add(id);
      descendantIds(doc.nodes, id).forEach((d) => ids.add(d));
    }
  }
  return doc.nodes.filter((n) => ids.has(n.id) && (lookup(n)?.meshes.length ?? 0) > 0);
}

function actionJson(a: Action): string {
  const { id, name, type, nodeId, axis, distance, speed, accelTime, pivot, pointId, path, approach, waitTime, carry, carryAfter, start } = a;
  // 種類によって使わない項目は省き、文字数を抑える
  if (type === 'wait') return JSON.stringify({ id, name, type, waitTime, start });
  const load = carry.length ? { carry, carryAfter } : {};
  if (type === 'point') return JSON.stringify({ id, name, type, partId: nodeId, pointId, path, approach, speed, accelTime, ...load, start });
  return JSON.stringify({ id, name, type, partId: nodeId, axis, distance, speed, accelTime, ...(type === 'rotary' ? { pivot } : {}), ...load, start });
}
const pointJson = ({ id, name, nodeId, position, rotation }: RobotPoint) => JSON.stringify({ id, name, partId: nodeId, position, rotation });

export interface ReviewPromptInput {
  doc: ProjectDoc;
  schedule: Schedule;
  poseIndex: PoseIndex;
  requests: ReviewRequest[];
  hits?: HitRequest[];
  /** 指摘と干渉以外で頼むこと */
  extras?: ExtraRequest[];
  policy: UnknownPolicy;
  lookup: PartLookup;
  now: Date;
}

const scopeText = (scope: ChangeScope, from: string) => (scope === 'auto' ? `${from}から判断する` : scope === 'both' ? 'モデルと動作' : SCOPE_LABEL[scope]);
export const writtenExtras = <T extends ExtraRequest>(extras: T[] = []): T[] => extras.filter((e) => e.text.trim());
const targetText = (doc: ProjectDoc, ids: string[]) =>
  doc.nodes
    .filter((n) => ids.includes(n.id))
    .map((n) => `${n.name}（id: ${n.id}）`)
    .join('、');
const runningAt = (schedule: Schedule, t: number) => {
  const names = schedule.order.filter((s) => !s.error && s.start <= t && t < s.end).map((s) => `「${s.action.name}」`);
  return names.length ? `${names.join('')}の動作中` : '動作中の工程なし';
};

export function hitSection(req: HitRequest, no: number, { doc, schedule }: Pick<ReviewPromptInput, 'doc' | 'schedule'>): string {
  const { hit } = req;
  const name = (id: string) => doc.nodes.find((n) => n.id === id)?.name ?? '部品';
  return [
    `# 干渉 ${no}（変更する対象：${scopeText(req.scope, '内容')}）`,
    `「${name(hit.a)}」（id: ${hit.a}）と「${name(hit.b)}」（id: ${hit.b}）が、動作中に重なっています。重ならないように直してください。`,
    `重なる時間：${hit.periods.map((p) => `${p.from.toFixed(2)}〜${p.to.toFixed(2)}秒`).join('、')}`,
    `最初に重なる位置：装置全体の座標で X${n1(hit.point[0])} Y${n1(hit.point[1])} Z${n1(hit.point[2])}（${hit.firstTime.toFixed(2)}秒、${runningAt(schedule, hit.firstTime)}）`,
    `変えてよい部品：${targetText(doc, req.nodeIds) || '指定なし（内容から判断する）'}`,
    ...(req.note.trim() ? [`依頼者の補足（最優先）：${req.note.trim()}`] : []),
  ].join('\n');
}

export function reviewSection(r: Review, req: ReviewRequest, input: Pick<ReviewPromptInput, 'doc' | 'schedule' | 'poseIndex'>): string {
  const { doc, schedule, poseIndex } = input;
  const map = nodeMap(doc.nodes);
  const p = new Vector3(...r.anchor.local).applyMatrix4(frameWorldMatrix(map, r.anchor.nodeId, poseIndex, r.time));
  const lines = [
    `# 指摘 #${r.no}（変更する対象：${scopeText(req.scope, '指摘')}）`,
    `要約：${r.title}`,
    `詳細：${orNone(stripMark(r.body))}`,
    `対象部品：${targetText(doc, req.nodeIds) || '指定なし（指摘位置と内容から判断する）'}`,
    `指摘位置：装置全体の座標で X${n1(p.x)} Y${n1(p.y)} Z${n1(p.z)}`,
    `指摘時刻：${r.time.toFixed(2)}秒（${runningAt(schedule, r.time)}）`,
  ];
  if (r.replies.length) lines.push('返信：', ...r.replies.map((x) => `- ${x.author || '名前なし'}：${x.text}`));
  if (req.note.trim()) lines.push(`依頼者の補足（最優先）：${req.note.trim()}`);
  return lines.join('\n');
}

/** 指摘と干渉以外の依頼。何も書いていなければ空文字。 */
export function extraSections(doc: ProjectDoc, extras?: ExtraRequest[]): string[] {
  return writtenExtras(extras).map(
    (e, i, all) => `# 要望${all.length > 1 ? ` ${i + 1}` : ''}（最優先。変更する対象：${scopeText(e.scope, '内容')}）
${e.text.trim()}
変えてよい部品：${targetText(doc, e.nodeIds) || '指定なし（内容から判断する）'}`,
  );
}

/** 依頼の内容の呼び方。topic は載せた内容の種類、subject は1件ごとの呼び名、each は報告をまとめる単位。 */
export function requestWords({ requests, hits = [], extras }: Pick<ReviewPromptInput, 'requests' | 'hits' | 'extras'>) {
  const wishes = writtenExtras(extras).length;
  const listed = requests.length + hits.length > 0;
  const topic = [requests.length && 'レビュー指摘', hits.length && '干渉の確認結果', (!listed || wishes) && '要望'].filter(Boolean).join('・');
  const each = [requests.length && '指摘番号', hits.length && '干渉の番号', (listed ? wishes > 0 : wishes > 1) && (wishes > 1 ? '要望の番号' : '要望')].filter(Boolean).join('と') || '変更';
  return { topic, each, subject: hits.length || !requests.length || wishes ? '依頼' : '指摘' };
}

export function buildReviewPrompt(input: ReviewPromptInput): string {
  const { doc, schedule, requests, hits = [], extras, policy, lookup, now } = input;
  const all = [...requests, ...hits, ...writtenExtras(extras)];
  const reviews = new Map(doc.reviews.map((r) => [r.id, r]));
  const targetIds = [...new Set(all.flatMap((r) => r.nodeIds))];
  const { nodes, omitted } = contextNodes(doc, targetIds, mentionedIds(doc, all));
  const shapes = shapeNodes(doc, all, lookup);
  const model = !all.length || all.some((r) => r.scope !== 'motion');
  const motion = !all.length || all.some((r) => r.scope !== 'model');
  const { topic, each, subject } = requestWords(input);
  const kinds = new Set<NodeKind>(nodes.map((n) => n.kind));
  if (model) (['box', 'cylinder'] as const).forEach((k) => kinds.add(k));
  const target = doc.scenario.targetCycleTime;
  const robots = doc.nodes.some(isRobot);

  const steps =
    policy === 'ask'
      ? `1. ${subject}ごとに、変更内容が1つに決まるか確認する。
2. 寸法・位置・向き・移動量・タイミングのうち、決められず結果が変わるものがあれば、作り始めずに質問する。
   - 質問は重要な順に最大5問。番号を付け、1問ごとに選択肢を示す。
   - どの質問にも「おまかせ（周囲に合わせる）」を入れ、その場合に使う具体的な値と根拠を書く。
   - 下の情報から読み取れることは質問しない。
3. すべて決まる場合、または回答を受け取った後は、質問を重ねずに作成する。
4. 「おまかせ」と回答された項目は、隣の部品の寸法・すき間・色・向き・動作速度に合わせる。`
      : `1. 質問せずに作成する。
2. 決まっていない寸法・位置・向き・移動量・タイミングは、隣の部品の寸法・すき間・色・向き・動作速度に合わせて決める。
3. 自分で決めた値は、すべて assumptions に根拠と一緒に書く。`;

  const sections = [
    `# 依頼
産業用設備の3Dモデルと動作を、下の${topic}に沿って修正してください。
${subject}に関係のない部品と工程は変えないでください。`,
    `# 装置
名前：${doc.meta.name}
サイクルタイム：現在 ${schedule.cycleTime.toFixed(2)}秒${target > 0 ? `／目標 ${target.toFixed(2)}秒` : ''}
座標：右手系で、Xが右、Yが奥、Zが上。床がZ=0。長さはmm、角度は度、時間は秒。`,
    ...requests.flatMap((q) => (reviews.has(q.reviewId) ? [reviewSection(reviews.get(q.reviewId)!, q, input)] : [])),
    ...hits.map((h, i) => hitSection(h, i + 1, input)),
    ...extraSections(doc, extras),
    `# 進め方
${steps}`,
    `# 関係する部品の現状
position と rotation は、親部品の座標系での値です。${omitted > 0 ? `\n関係の薄い部品 ${omitted} 個は省いています。必要なら質問してください。` : ''}
${nodes.map((n) => describeNode(n, lookup)).join('\n')}`,
    kinds.size ? `# 部品の種類ごとの寸法項目\n${kindGuide(kinds)}` : '',
    doc.scenario.actions.length ? `# 現在の動作（全工程。使わない項目は省略）\n${doc.scenario.actions.map(actionJson).join('\n')}` : '',
    doc.scenario.points.length ? `# ロボットの登録位置\n${doc.scenario.points.map(pointJson).join('\n')}` : '',
    shapes.length
      ? `# 取込CADの形状ファイル
添付の ${SHAPE_INPUT_FILE}（ファイル名の先頭に日時が付く）は、次の部品の形状をOBJ形式で書いたテキストです：${shapes.map((n) => `${n.name}（${n.id}）`).join('、')}
- 単位はmm。頂点は各部品自身の座標系での値で、「o 部品のid」の行から1部品が始まる。
- 大きいファイルはPythonで読み込み、頂点の座標を計算して編集する。
- 形状を変えた部品だけを、同じ形式で 形状ファイル（_shape.txt）に書き出す。変えた部品は、変えていない面も含めて全体を書く。
- 「o 部品のid」と座標系の原点は変えない。面は三角形にし、g・vn・vt・mtllib・usemtl は書かない。
- 部品全体の移動や回転は、頂点を動かさず partChanges の position・rotation で表す。`
      : '',
    `# 出力
1. 変更データ（_data.json）。ファイルにできなければ、JSONのコードブロック1つ。${model ? '\n2. 形状ファイル（_shape.txt）。取込CADの形状を変えた場合か、kind が "shape" の部品を追加した場合だけ作る。ファイルにできなければ、コードブロック1つ。' : ''}
${fileNameGuide(now, 'ワーク搬送機', model ? ['data.json', 'shape.txt'] : ['data.json'], '装置の名前をもとに')}
最後に、${each}ごとに変えた点、自分で決めた値、確認してほしい点を短く説明してください。`,
    `# 変更データの形式
{
  "format": "${RESULT_FORMAT}",
  "version": ${RESULT_VERSION},
  "mode": "update",
  "partChanges": [],
  "partAdditions": [],
  "actionChanges": [],
  "actionRemovals": [],
  "assumptions": []
}
- 変えるものだけを書く。変えない配列は空のままにする。コメントや説明文をJSONに入れない。
- partId と工程の id は、上の一覧の値をそのまま使う。
- reviewNos には、その変更で対応する指摘番号を書く。
- assumptions には、自分で決めた値と根拠を1件ずつ文字列で書く。${
      model
        ? `
- partChanges の例：{"partId":"${targetIds[0] ?? 'part_id'}","position":[0,0,0],"rotation":[0,0,0],"color":"#c3c8cf","params":{"height":90},"reviewNos":[1]}
  partId 以外は、変える項目だけを書く。params は種類ごとの寸法項目だけを使う。取込CADに params はない。
- partAdditions の例：{"partId":"new_guide","name":"ガイド","kind":"box","parentId":"親のid","position":[0,0,0],"rotation":[0,0,0],"color":"#a7b0bb","params":{"width":10,"depth":380,"height":60},"reviewNos":[1]}
  partId は半角英数字とアンダースコアで新しく付ける。kind は box、cylinder、group と、上の種類から選ぶ。
  これらで表せない形状は kind を "shape" にして params を省き、形状ファイル（_shape.txt）に「o 新しいpartId」で書く（OBJ形式、mm、部品自身の座標系、三角形の面）。
- 部品の削除は変更データで表せない。必要なら説明に書く。`
        : ''
    }${
      motion
        ? `
- actionChanges：既存の工程を変える場合は、元の id と変える項目だけを書く。新しい工程は、すべての項目を書く。
- actionRemovals：削除する工程の id を書く。${
            robots
              ? `
- pointChanges：ロボットの登録位置の変更・追加。既存の位置は元の id と変える項目だけ、新しい位置は {"id":"p_new","name":"置く位置","partId":"ロボットのid","position":[0,0,0],"rotation":[0,0,0]} のようにすべての項目を書く。
- pointRemovals：削除する登録位置の id。工程で使っている位置は、先にその工程を変えるか削除する。`
              : ''
          }`
        : ''
    }`,
    motion ? `# 動作データの決まり\n${motionGuide('pusher', 'work')}\n${HOST_MOTION_GUIDE}${robots ? `\n${POINT_GUIDE}` : ''}` : '',
  ];
  return sections.filter(Boolean).join('\n\n') + '\n';
}

// ---------------- 新規作成 ----------------

export interface NewMachineForm {
  overview: string;
  width: string;
  depth: string;
  height: string;
  targetCycle: string;
  workName: string;
  workSize: string;
  flow: string;
  parts: { name: string; size: string; note: string }[];
  motion: string;
  policy: UnknownPolicy;
}

export const emptyNewMachineForm = (): NewMachineForm => ({
  overview: '',
  width: '',
  depth: '',
  height: '',
  targetCycle: '',
  workName: '',
  workSize: '',
  flow: '',
  parts: [{ name: '', size: '', note: '' }],
  motion: '',
  policy: 'ask',
});

/** 入力された条件と、未定の項目。 */
export function newMachineBrief(f: NewMachineForm): string[] {
  const t = (s: string) => s.trim();
  const known: string[] = [];
  const unknown: string[] = [];
  const put = (label: string, value: string, unit = '') => {
    if (t(value)) known.push(`${label}：${t(value)}${unit && /^[\d.,．０-９]+$/.test(t(value)) ? unit : ''}`);
    else unknown.push(label);
  };
  if (!t(f.overview)) unknown.push('どんな装置か');
  put('設置範囲の幅', f.width, ' mm');
  put('設置範囲の奥行', f.depth, ' mm');
  put('設置範囲の高さ', f.height, ' mm');
  put('目標サイクルタイム', f.targetCycle, ' 秒');
  put('ワーク', f.workName);
  put('ワークの寸法 幅×奥行×高さ mm', f.workSize);
  put('ワークの流れ', f.flow);
  const parts = f.parts.filter((p) => t(p.name) || t(p.size) || t(p.note));
  if (parts.length === 0) unknown.push('主な部品');
  for (const p of parts) if (!t(p.size)) unknown.push(`${t(p.name) || '名前なしの部品'}の寸法`);
  if (!t(f.motion)) unknown.push('動作の順番');
  return [
    `# 装置\n${t(f.overview) || '未定'}`,
    known.length ? `# 決まっている条件\n${known.map((x) => `- ${x}`).join('\n')}` : '',
    parts.length
      ? `# 主な部品\n${parts
          .map((p) => `- ${t(p.name) || '名前なし'}${t(p.size) ? `：幅×奥行×高さ ${t(p.size)} mm` : ''}${t(p.note) ? `（${t(p.note)}）` : ''}`)
          .join('\n')}\n必要な部品が足りなければ追加してください。`
      : '',
    t(f.motion) ? `# 動作の順番\n${t(f.motion)}` : '',
    unknown.length ? `# 未定の項目\n${unknown.map((x) => `- ${x}`).join('\n')}` : '',
  ].filter(Boolean);
}

export function buildNewMachinePrompt(f: NewMachineForm, now: Date): string {
  const steps =
    f.policy === 'ask'
      ? `1. 「未定の項目」のうち、装置の構成や大きさが変わるものを、作り始める前に質問する。
   - 質問は重要な順に最大5問。番号を付け、1問ごとに選択肢を示す。
   - どの質問にも「おまかせ」を入れ、その場合に使う具体的な値を書く。
2. 回答を受け取ったら、質問を重ねずに作成する。聞かなかった項目は、入力済みの寸法と釣り合う一般的な値にする。`
      : `1. 質問せずに作成する。「未定の項目」は、入力済みの寸法と釣り合う一般的な値にする。
2. 自分で決めた値は、すべて assumptions に書く。`;

  return (
    [
      `# 依頼
次の産業用設備の3Dモデルと動作データを作成してください。
構想検討用なので、ねじや配線などの細部は不要です。`,
      ...newMachineBrief(f),
      `# 進め方
${steps}
3. 作成前に、部品どうしが重なったり宙に浮いたりしないか、動作中にぶつからないかを座標で確認する。`,
      `# 出力
1. 3Dモデル（_model.glb）
2. 動作データ（_data.json）。ファイルにできなければ、JSONのコードブロック1つ。
${fileNameGuide(now, 'ワーク搬送機', ['model.glb', 'data.json'], '装置の内容から')}
最後に、自分で決めた値、確認してほしい点を短く説明してください。`,
      `# 3Dモデルの決まり\n${GLB_GUIDE}`,
      GLB_NAMING_GUIDE,
      `# 動作データの形式
{
  "format": "${RESULT_FORMAT}",
  "version": ${RESULT_VERSION},
  "mode": "new",
  "project": { "name": "ファイル名に使った機械名", "targetCycleTime": 0 },
  "partChanges": [{ "partId": "pusher-cylinder-rod", "name": "押出しシリンダのロッド" }],
  "actionChanges": [],
  "assumptions": []
}
- partChanges には、GLBの全ノードの名前と日本語の部品名の対応を書く。主な部品の名前は、上の表記のまま使う。
- actionChanges に全工程を書く。id は a1 から順に付ける。
- targetCycleTime は秒の数値。目標が未定なら0。
- assumptions には、自分で決めた値と根拠を1件ずつ文字列で書く。
- コメントや説明文をJSONに入れない。`,
      `# 動作データの決まり\n${motionGuide('pusher-cylinder-rod', 'work')}`,
    ]
      .filter(Boolean)
      .join('\n\n') + '\n'
  );
}

/** 部品の種類ごとの、変更できる寸法項目。 */
export const paramKeys = (kind: NodeKind): string[] =>
  kind === 'importRoot' || kind === 'importPart' ? [] : Object.keys(DEFAULT_PARAMS[kind]);
