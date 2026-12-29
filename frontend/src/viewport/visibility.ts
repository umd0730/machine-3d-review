// 3D 上で実際に見えているものだけを、クリックなどの操作対象にする。
import { events as createPointerEvents, type RootStore } from '@react-three/fiber';
import type { Object3D } from 'three';

/** 自身と親がすべて表示中か。three.js の visible は描画だけを止め、当たり判定には影響しない。 */
export function isShown(obj: Object3D): boolean {
  for (let o: Object3D | null = obj; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** 非表示の部品を当たり判定から外す。何も残らなければ「何もない場所のクリック」として扱われる。 */
export const visibleOnlyEvents = (store: RootStore) => ({
  ...createPointerEvents(store),
  filter: <T extends { object: Object3D }>(hits: T[]) => hits.filter((h) => isShown(h.object)),
});
