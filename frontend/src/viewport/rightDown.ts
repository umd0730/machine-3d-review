import type { CommentDraft } from '../store/uiStore';

interface RightDownHit {
  nodeId: string;
  /** 指摘を付ける位置 */
  anchor: CommentDraft;
}

/** 3D で右ボタンを押した部品と位置。押すたびに空にし、何もない場所なら null のまま。 */
export const rightDown: { hit: RightDownHit | null } = { hit: null };
