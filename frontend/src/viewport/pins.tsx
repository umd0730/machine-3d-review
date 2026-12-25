// 3D 上のレビュー指摘ピン。位置は部品の動作に追従し、毎フレーム画面座標へ投影する。
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { useCheck } from '../app/reviewCheck';
import { dockState } from './dock';
import { computeSafeInsets, computeViewButtonsAvoidRect, dockInsets, placeNear } from './placement';
import { frameOf } from './registry';

export const pinElements = new Map<string, HTMLElement>();
export const DRAFT_PIN = '__draft__';
/** 選んでいる干渉の位置を囲む輪。 */
export const HIT_RING = '__hit__';
/** 登録フォーム。ピンの近くで、パネル・ツールバー・視点ボタンにかからない位置へ置く。 */
export const DRAFT_FORM = '__draft_form__';

const _v = new Vector3();

export function PinProjector() {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  useFrame(() => {
    const reviews = useDocument.getState().doc.reviews;
    const ui = useUi.getState();
    const draft = ui.commentDraft;
    const place = (id: string, nodeId: string | null, local: [number, number, number]) => {
      const el = pinElements.get(id);
      if (!el) return;
      const frame = frameOf(nodeId);
      _v.set(...local);
      if (frame) {
        frame.updateWorldMatrix(true, false);
        frame.localToWorld(_v);
      }
      _v.project(camera);
      const visible = _v.z < 1 && Math.abs(_v.x) <= 1.05 && Math.abs(_v.y) <= 1.05;
      el.style.display = visible ? '' : 'none';
      if (!visible) return;
      const x = ((_v.x + 1) / 2) * size.width;
      const y = ((1 - _v.y) / 2) * size.height;
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    };
    for (const r of reviews) place(r.id, r.anchor.nodeId, r.anchor.local);
    const hit = ui.selectedHit && useCheck.getState().hits.find((h) => h.key === ui.selectedHit);
    if (hit) place(HIT_RING, null, hit.point);
    if (draft) {
      place(DRAFT_PIN, draft.nodeId, draft.local);
      const form = pinElements.get(DRAFT_FORM);
      if (form) {
        const state = dockState();
        const insets = computeSafeInsets(state);
        const avoidRects = computeViewButtonsAvoidRect(dockInsets(state), size.width, size.height);
        const maxH = Math.max(160, size.height - insets.top - insets.bottom);
        if (form.style.maxHeight !== `${maxH}px`) form.style.maxHeight = `${maxH}px`;
        const px = _v.z < 1 ? ((_v.x + 1) / 2) * size.width : size.width / 2;
        const py = _v.z < 1 ? ((1 - _v.y) / 2) * size.height : size.height / 2;
        const p = placeNear(px, py, form.offsetWidth, form.offsetHeight, size.width, size.height, insets, avoidRects);
        form.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
        form.style.visibility = 'visible';
      }
    }
  });
  return null;
}
