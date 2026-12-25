// project.json の読み書き。読み込み時は形式を確かめ、欠けた値を既定値で補う。
import { DEFAULT_PARAMS, KIND_INFO } from './factory';
import { migrateToZUp } from './migrate';
import { firstProposal } from './proposals';
import { PROJECT_FORMAT, PROJECT_VERSION, type Action, type NodeKind, type ProjectDoc, type Proposal, type ProposalContent, type Review, type RobotPoint, type SceneNode, type Vec3 } from './types';

export class ProjectFormatError extends Error {}

export function serializeProject(doc: ProjectDoc): string {
  return JSON.stringify({ ...doc, version: doc.proposals.length > 1 ? 3 : 2, meta: { ...doc.meta, updatedAt: new Date().toISOString() } }, null, 1);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);
const vec = (v: unknown, d: Vec3): Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? (v as Vec3) : d;

export interface ParseResult {
  doc: ProjectDoc;
  warnings: string[];
  /** 旧形式（Yが上）から換算したか */
  migrated: boolean;
}

/** 1案分の内容を読む。raw は stage・nodes・scenario・reviews を持つ。 */
function parseContent(raw: Record<string, unknown>, version: number, warnings: string[]): ProposalContent {
  const nodes: SceneNode[] = [];
  const ids = new Set<string>();
  for (const n of Array.isArray(raw.nodes) ? raw.nodes : []) {
    if (!isObj(n) || typeof n.id !== 'string' || ids.has(n.id) || !(String(n.kind) in KIND_INFO)) {
      warnings.push('読み取れない部品データを1件スキップしました');
      continue;
    }
    const kind = n.kind as NodeKind;
    const t = isObj(n.transform) ? n.transform : {};
    ids.add(n.id);
    nodes.push({
      id: n.id,
      name: str(n.name, KIND_INFO[kind].label),
      kind,
      parentId: typeof n.parentId === 'string' ? n.parentId : null,
      transform: { position: vec(t.position, [0, 0, 0]), rotation: vec(t.rotation, [0, 0, 0]) },
      color: /^#[0-9a-fA-F]{6}$/.test(String(n.color)) ? String(n.color) : '#b8c0ca',
      visible: n.visible !== false,
      locked: n.locked === true,
      params: { ...DEFAULT_PARAMS[kind], ...(isObj(n.params) ? n.params : {}) },
    } as SceneNode);
  }
  for (const n of nodes) {
    if (n.parentId && !ids.has(n.parentId)) {
      n.parentId = null;
      warnings.push(`部品「${n.name}」の親が見つからないため、最上位に移しました`);
    }
  }
  // 親子関係の循環を断つ
  for (const n of nodes) {
    const seen = new Set<string>([n.id]);
    let p = n.parentId;
    while (p) {
      if (seen.has(p)) {
        n.parentId = null;
        warnings.push(`部品「${n.name}」の親子関係が循環していたため、最上位に移しました`);
        break;
      }
      seen.add(p);
      p = nodes.find((x) => x.id === p)?.parentId ?? null;
    }
  }

  const scenario = isObj(raw.scenario) ? raw.scenario : {};
  const points: RobotPoint[] = (Array.isArray(scenario.points) ? scenario.points : []).filter(isObj).flatMap((p, i) => {
    if (typeof p.id !== 'string' || typeof p.nodeId !== 'string' || !ids.has(p.nodeId)) return [];
    return [{ id: p.id, name: str(p.name, `位置 ${i + 1}`), nodeId: p.nodeId, position: vec(p.position, [0, 0, 0]), rotation: vec(p.rotation, [0, 0, 0]) }];
  });
  const actions: Action[] = (Array.isArray(scenario.actions) ? scenario.actions : []).filter(isObj).map((a) => {
    const s = isObj(a.start) ? a.start : {};
    const type = ['linear', 'rotary', 'point', 'wait'].includes(String(a.type)) ? (a.type as Action['type']) : 'linear';
    return {
      id: str(a.id, crypto.randomUUID()),
      name: str(a.name, '工程'),
      type,
      nodeId: typeof a.nodeId === 'string' ? a.nodeId : null,
      axis: ['+x', '-x', '+y', '-y', '+z', '-z'].includes(String(a.axis)) ? (a.axis as Action['axis']) : '+x',
      distance: num(a.distance, 0),
      speed: num(a.speed, 100),
      accelTime: num(a.accelTime, 0),
      pivot: vec(a.pivot, [0, 0, 0]),
      pointId: typeof a.pointId === 'string' ? a.pointId : null,
      path: a.path === 'line' ? 'line' : 'joint',
      approach: Math.max(0, num(a.approach, 0)),
      waitTime: num(a.waitTime, 0),
      carry: Array.isArray(a.carry) ? [...new Set(a.carry.filter((c): c is string => typeof c === 'string' && ids.has(c)))] : [],
      carryAfter: Math.max(0, num(a.carryAfter, 0)),
      start: {
        type: ['cycleStart', 'afterEnd', 'withStart'].includes(String(s.type)) ? (s.type as Action['start']['type']) : 'cycleStart',
        refs: Array.isArray(s.refs) ? s.refs.filter((r): r is string => typeof r === 'string') : [],
        delay: num(s.delay, 0),
      },
    };
  });

  const reviews: Review[] = (Array.isArray(raw.reviews) ? raw.reviews : []).filter(isObj).map((r, i) => {
    const anchor = isObj(r.anchor) ? r.anchor : {};
    const cam = isObj(r.camera) ? r.camera : {};
    const nodeId = typeof anchor.nodeId === 'string' && ids.has(anchor.nodeId) ? anchor.nodeId : null;
    return {
      id: str(r.id, crypto.randomUUID()),
      no: num(r.no, i + 1),
      title: str(r.title, '（無題）'),
      body: str(r.body, ''),
      author: str(r.author, ''),
      status: ['open', 'progress', 'done'].includes(String(r.status)) ? (r.status as Review['status']) : 'open',
      createdAt: str(r.createdAt, ''),
      updatedAt: str(r.updatedAt, ''),
      anchor: { nodeId, local: vec(anchor.local, [0, 0, 0]) },
      camera: { position: vec(cam.position, version < 2 ? [1500, 1500, 1500] : [1500, -1500, 1500]), target: vec(cam.target, version < 2 ? [0, 500, 0] : [0, 0, 500]) },
      time: num(r.time, 0),
      replies: (Array.isArray(r.replies) ? r.replies : []).filter(isObj).map((x) => ({
        id: str(x.id, crypto.randomUUID()),
        author: str(x.author, ''),
        text: str(x.text, ''),
        createdAt: str(x.createdAt, ''),
      })),
    };
  });

  return {
    stage: raw.stage === 'design' ? 'design' : 'concept',
    nodes,
    scenario: { actions, points, targetCycleTime: num(scenario.targetCycleTime, 0) },
    reviews,
  };
}

/** 案の一覧を読む。編集中の案の内容は文書の直下にあるため、ここでは content を null にする。 */
function parseProposals(raw: Record<string, unknown>, version: number, warnings: string[]): { proposals: Proposal[]; activeId: string } {
  const proposals: Proposal[] = [];
  const activeId = str(raw.activeProposalId, '');
  const ids = new Set<string>();
  const usedNo = new Set<number>();
  for (const p of Array.isArray(raw.proposals) ? raw.proposals : []) {
    const active = isObj(p) && p.id === activeId;
    if (!isObj(p) || typeof p.id !== 'string' || !p.id || ids.has(p.id) || (!active && !isObj(p.content))) {
      warnings.push('読み取れない案を1件スキップしました');
      continue;
    }
    let no = Math.round(num(p.no, 0));
    if (no < 1 || usedNo.has(no)) no = Math.max(0, ...usedNo) + 1;
    usedNo.add(no);
    ids.add(p.id);
    const own: string[] = [];
    const name = str(p.name, '') || '（名称なし）';
    proposals.push({
      id: p.id,
      no,
      name,
      note: str(p.note, ''),
      parentId: typeof p.parentId === 'string' ? p.parentId : null,
      source: str(p.source, ''),
      createdAt: str(p.createdAt, ''),
      content: active ? null : parseContent(p.content as Record<string, unknown>, version, own),
    });
    warnings.push(...own.map((w) => `案${no}「${name}」：${w}`));
  }
  if (!ids.has(activeId)) {
    // 案を持たない以前のファイル、または編集中の案の情報だけが欠けたファイル。内容は捨てずに案として残す
    const first = { ...firstProposal(isObj(raw.meta) ? str(raw.meta.createdAt, '') : ''), no: Math.max(0, ...usedNo) + 1 };
    if (proposals.length) warnings.push('編集中の案の情報がないため、新しい案として開きました');
    return { proposals: [first, ...proposals.map((p) => fixParent(p, ids))], activeId: first.id };
  }
  return { proposals: proposals.map((p) => fixParent(p, ids)), activeId };
}

const fixParent = (p: Proposal, ids: Set<string>): Proposal => (p.parentId && (!ids.has(p.parentId) || p.parentId === p.id) ? { ...p, parentId: null } : p);

export function parseProject(json: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new ProjectFormatError('プロジェクトの内容を読み取れません（JSON の形式が壊れています）');
  }
  if (!isObj(raw) || raw.format !== PROJECT_FORMAT) {
    throw new ProjectFormatError('このファイルは Machine Review のプロジェクトではありません');
  }
  const version = num(raw.version, 0);
  if (version > PROJECT_VERSION) {
    throw new ProjectFormatError(
      `新しいバージョンのアプリで保存されたファイルです（形式 v${version}）。アプリを更新してから開いてください`,
    );
  }
  const warnings: string[] = [];
  const meta = isObj(raw.meta) ? raw.meta : {};

  const content = parseContent({ ...raw, stage: meta.stage }, version, warnings);
  const { proposals, activeId } = parseProposals(raw, version, warnings);

  const assets = (Array.isArray(raw.assets) ? raw.assets : []).filter(isObj).map((a) => ({
    file: str(a.file, ''),
    name: str(a.name, ''),
    format: str(a.format, 'glb') as ProjectDoc['assets'][number]['format'],
    size: num(a.size, 0),
    sha256: str(a.sha256, ''),
    imported: str(a.imported, ''),
    unitScale: num(a.unitScale, 1),
  }));

  const doc: ProjectDoc = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    meta: {
      name: str(meta.name, '無題のプロジェクト'),
      stage: content.stage,
      createdAt: str(meta.createdAt, ''),
      updatedAt: str(meta.updatedAt, ''),
      author: str(meta.author, ''),
    },
    nodes: content.nodes,
    assets,
    scenario: content.scenario,
    reviews: content.reviews,
    proposals,
    activeProposalId: activeId,
  };
  const migrated = version < 2; // 他の案は version 3 からあるため、直下の内容だけを換算すればよい
  if (migrated) migrateToZUp(doc);
  return { doc, warnings: [...new Set(warnings)], migrated };
}
