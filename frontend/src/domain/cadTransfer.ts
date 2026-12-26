// 仮部品に付けた動き・指摘を、取り込んだCAD部品へ付け替えて差し替えるときの、対象の一覧と差し替え先の候補。
import { isRobot } from './linkage';
import { descendantIds, nodeMap } from './tree';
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

/** 差し替え終えた仮部品のうち、隠してよいもの。まだ差し替えていない仮部品やCADを子に持つ間は、一緒に消えないよう残す。 */
export function hideable(doc: ProjectDoc, moved: string[]): string[] {
  const map = nodeMap(doc.nodes);
  const left = new Set(cadSources(doc).map((s) => s.id));
  // ロボットに登録位置の工程が残っていれば、動きが見えなくならないよう残す
  for (const a of doc.scenario.actions) if (a.nodeId && !isCad(map.get(a.nodeId)!)) left.add(a.nodeId);
  return moved.filter((id) => map.has(id) && !left.has(id) && [...descendantIds(doc.nodes, id)].every((c) => !left.has(c) && !isCad(map.get(c)!)));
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
