// 今の部品に付けた動き・指摘を、取り込んだCAD部品へ付け替えて差し替えるときの、対象の一覧と候補。
import { isRobot } from './linkage';
import { canReparent, childrenOf, descendantIds, nodeMap, reparent, transferBindings } from './tree';
import type { NodeKind, ProjectDoc, SceneNode, Vec3 } from './types';

export const isCad = (n: SceneNode) => n.kind === 'importRoot' || n.kind === 'importPart';

export interface CadSource {
  id: string;
  name: string;
  actions: number;
  reviews: number;
}

/** 付け替えられる動きか指摘が付いている仮部品。登録位置へ動かす工程は、ロボット以外へ移せないため数えない。 */
export function cadSources(doc: ProjectDoc): CadSource[] {
  return doc.nodes.flatMap((n) => {
    if (isCad(n)) return [];
    const actions = doc.scenario.actions.filter((a) => (a.nodeId === n.id && !(a.type === 'point' && isRobot(n))) || a.carry.includes(n.id)).length;
    const reviews = doc.reviews.filter((r) => r.anchor.nodeId === n.id).length;
    return actions + reviews ? [{ id: n.id, name: n.name, actions, reviews }] : [];
  });
}

/**
 * CAD部品ごとの、入れ替える今の部品。利用者が選んだCAD部品ではその内容を、ほかは候補を使う。
 * 1つの部品は1つのCAD部品にしか入れ替えられないため、利用者が選んだ方を優先する。
 */
export function assignParts(cadIds: string[], picks: Record<string, string[]>, suggested: Record<string, string>, usable: (id: string) => boolean): Record<string, string[]> {
  const chosen = new Set(cadIds.flatMap((id) => picks[id] ?? []));
  return Object.fromEntries(
    cadIds.map((id) => [id, (picks[id] ?? Object.keys(suggested).filter((from) => suggested[from] === id && !chosen.has(from))).filter(usable)]),
  );
}

/** CAD部品 cadId に入れ替える部品を選び直す。ほかのCAD部品で選んでいた部品は、こちらへ移す。 */
export function pickParts(picks: Record<string, string[]>, cadId: string, ids: string[]): Record<string, string[]> {
  return { ...Object.fromEntries(Object.entries(picks).map(([k, v]) => [k, v.filter((id) => !ids.includes(id))])), [cadId]: ids };
}

/** 部品 id が動くと、子の部品も一緒に動くか。チャックは爪だけが動く。 */
const carriesChildren = (doc: ProjectDoc, id: string) =>
  doc.nodes.find((n) => n.id === id)?.kind !== 'gripper' && doc.scenario.actions.some((a) => (a.nodeId === id && a.type !== 'wait') || a.carry.includes(id));

/**
 * 今の部品 from の動き・指摘をCAD部品 to へ付け替え、from を隠す。
 * from に載っている部品は、一緒に消えないよう付け直す。from が動く部品なら、同じ動きに付いていくよう to に、動かなければ from の親に付ける。
 * グループの中身は、動き・指摘やCADを含むものだけを残し、ほかはグループと一緒に隠す。
 */
export function replaceWithCad(doc: ProjectDoc, pairs: { from: string; to: string }[]) {
  const res = { actions: 0, reviews: 0, unaligned: 0, released: 0, kept: 0 };
  const swaps = new Map(pairs.map(({ from, to }) => [from, { to, carries: carriesChildren(doc, from) }]));
  for (const { from, to } of pairs) {
    const r = transferBindings(doc, from, to);
    res.actions += r.actions;
    res.reviews += r.reviews;
    res.unaligned += r.unaligned;
  }
  const inUse = new Set([...cadSources(doc).map((s) => s.id), ...doc.scenario.actions.flatMap((a) => a.nodeId ?? [])]);
  // 親もまとめて差し替えたときは、隠れる親の代わりになる部品まで上がる
  const homeOf = (id: string | null): string | null => {
    const s = id ? swaps.get(id) : undefined;
    if (!s || inUse.has(id!)) return id;
    return s.carries ? s.to : homeOf(nodeMap(doc.nodes).get(id!)!.parentId);
  };
  for (const { from } of pairs) {
    // ロボットに登録位置の工程が残っていれば、動きが見えなくならないよう残す
    if (inUse.has(from)) {
      res.kept++;
      continue;
    }
    const map = nodeMap(doc.nodes);
    const node = map.get(from)!;
    const needed = (id: string) => inUse.has(id) || isCad(map.get(id)!);
    for (const child of childrenOf(doc.nodes, from)) {
      if (!child.visible || swaps.has(child.id)) continue;
      if (node.kind === 'group' && ![child.id, ...descendantIds(doc.nodes, child.id)].some(needed)) continue;
      const home = homeOf(from);
      // 移し先のCADを中に持つ部品は、そのCADには付けられない
      reparent(doc, [child.id], canReparent(doc.nodes, child.id, home) ? home : node.parentId, from);
      if (!isCad(child)) res.released++;
    }
    doc.nodes.find((n) => n.id === from)!.visible = false;
  }
  return res;
}

const WORDS: Partial<Record<NodeKind, string[]>> = {
  airCylinder: ['cylinder', 'cyl', 'rod', 'pusher', 'シリンダ'],
  linearAxis: ['actuator', 'slider', 'axis', '単軸'],
  conveyor: ['conveyor', 'belt', 'conv', 'コンベア'],
  rollerConveyor: ['conveyor', 'roller', 'conv', 'コンベア'],
  sensor: ['sensor', 'センサ'],
  bracket: ['bracket', 'brkt', 'ブラケット'],
  frame: ['frame', 'base', '架台', 'フレーム'],
};
/** シリンダの、動かない側と動く側 */
const FIXED = ['body', 'tube', 'bracket', 'brkt', '本体', 'チューブ'];
const ROD = ['rod', 'piston', 'ロッド'];
const WORK = ['work', 'dummy', 'product', 'ワーク'];

/** 名前を、記号・大文字小文字・文字種の切り替わりで区切る。 */
const tokens = (name: string): string[] => (name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z]{3,}|[ァ-ヶー]{2,}|[一-龠]{2,}/g) ?? []);

/** 名前と位置の近さから、仮部品ごとに差し替え先の候補を1つ選ぶ。確かな手がかりがなければ選ばない。 */
export function suggestTargets(doc: ProjectDoc, sources: CadSource[], center: (id: string) => Vec3 | null): Record<string, string> {
  const map = nodeMap(doc.nodes);
  const parts = doc.nodes.filter((n) => n.kind === 'importPart').map((n) => ({ id: n.id, words: tokens(n.name), at: center(n.id) }));
  const scored = sources.flatMap((s) => {
    const node = map.get(s.id)!;
    const own = tokens(s.name);
    // コンベアの搬送は、移し先の部品そのものを動かすため、運ばれるワークを候補にする（ワークの移し先と同じでよい）
    const conveys = (node.kind === 'conveyor' || node.kind === 'rollerConveyor') && s.actions > 0;
    const kind = conveys ? WORK : [...(WORDS[node.kind as NodeKind] ?? []), ...(own.includes('ワーク') ? WORK : [])];
    // 出し入れの工程で動くのはロッド側だけ
    const strokes = node.kind === 'airCylinder' && s.actions > 0;
    const at = center(s.id);
    return parts.map((p) => {
      const same = conveys ? 0 : p.words.filter((w) => own.includes(w)).length;
      const like = p.words.some((w) => kind.some((k) => w.includes(k))) ? 1 : 0;
      const has = (list: string[]) => p.words.some((w) => list.includes(w));
      const side = strokes ? (has(ROD) ? 1 : has(FIXED) ? -1.5 : 0) : 0;
      const far = at && p.at ? Math.hypot(...at.map((v, i) => v - p.at![i])) : Infinity;
      return { from: s.id, to: p.id, shared: conveys, score: Math.min(2, same) * 1.5 + like * 1.5 + side + Math.max(0, 1 - far / 500) };
    });
  });
  const out: Record<string, string> = {};
  const used = new Set<string>();
  for (const c of scored.filter((c) => c.score >= 0.8).sort((a, b) => b.score - a.score)) {
    if (out[c.from] || (!c.shared && used.has(c.to))) continue;
    out[c.from] = c.to;
    if (!c.shared) used.add(c.to);
  }
  return out;
}
