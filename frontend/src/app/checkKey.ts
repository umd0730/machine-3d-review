// 干渉の確認結果が、今の装置のものかを見分けるキー。
import type { ProjectDoc } from '../domain/types';
import { useAssets } from '../importers/assetStore';

const nodeKeys = new WeakMap<object, string>();
const scenarioKeys = new WeakMap<object, string>();
const memo = (cache: WeakMap<object, string>, o: object, make: () => string) => {
  let k = cache.get(o);
  if (k === undefined) cache.set(o, (k = make()));
  return k;
};
/** 長い文字列を持ち続けないための要約。 */
function digest(s: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${s.length}:${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** 干渉の結果に関わる内容（形・配置・表示・動き）だけのキー。名前・色・指摘を変えても変わらない。 */
export function checkKey(doc: Pick<ProjectDoc, 'nodes' | 'scenario' | 'assets'>): string {
  const nodes = memo(nodeKeys, doc.nodes, () => digest(JSON.stringify(doc.nodes.map((n) => [n.id, n.kind, n.parentId, n.transform, n.params, n.visible]))));
  const scenario = memo(scenarioKeys, doc.scenario, () => digest(JSON.stringify([doc.scenario.actions.map(({ name: _name, ...a }) => a), doc.scenario.points.map(({ name: _name, ...p }) => p)])));
  const { entries } = useAssets.getState();
  return `${nodes}/${scenario}/${doc.assets.filter((a) => entries[a.file]?.status === 'ready').length}`;
}
