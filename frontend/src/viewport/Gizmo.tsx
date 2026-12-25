// 選択中の部品をマウスで移動・回転・サイズ変更するギズモ。
import { TransformControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useRef, useState } from 'react';
import { Box3, MathUtils, Matrix4, Vector3, type Group, type PerspectiveCamera } from 'three';
import { findSnap, mergeByNode, neighborsOf, touches, type PartBox, type Snap } from '../domain/contact';
import { formatParams, isResizable, resizedParams } from '../domain/resize';
import type { SceneNode } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { nodeName, SIDE_LABEL, surroundings, useContacts } from './assembly';
import { baseGroups } from './registry';

/** スナップの設定。移動 10 mm・回転 15°・寸法 5 mm 単位。 */
export const gizmoSettings = { snap: true, magnet: true };
/** 面に吸い付く距離（画面上のピクセル）。 */
const MAGNET_PX = 10;
export const SNAP = { move: 10, rotateDeg: 15, size: 5 } as const;

const round1 = (v: number) => Math.round(v * 10) / 10 + 0;
const round2 = (v: number) => Math.round(v * 100) / 100;

interface ResizeDrag {
  base: Record<string, number>;
  key: string;
}

interface MoveDrag {
  start: Vector3;
  target: PartBox[];
  whole: Box3;
  others: PartBox[];
  parts: PartBox[];
}

const KEYS = ['x', 'y', 'z'] as const;
const AXIS_ALIGNED = (m: Matrix4) => m.elements.slice(0, 11).every((v) => Math.abs(v) < 1e-4 || Math.abs(Math.abs(v) - 1) < 1e-4);

export function Gizmo() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const viewHeight = useThree((s) => s.size.height);
  const tool = useUi((s) => s.tool);
  const selection = useUi((s) => s.selection);
  // 部品を動かせるのは、モデル作成のときだけにする
  const editing = useUi((s) => s.mode === 'model' && !s.aiOpen && !s.presentation && !s.teachPointId);
  const id = selection.length === 1 && editing ? selection[0] : null;
  const node = useDocument((s) => (id ? s.doc.nodes.find((n) => n.id === id) : undefined));
  const [obj, setObj] = useState<Group | null>(null);
  const drag = useRef<ResizeDrag | null>(null);
  const move = useRef<MoveDrag | null>(null);

  // 部品オブジェクトは描画後に登録されるため、フレームごとに確認する
  useFrame(() => {
    const g = id ? (baseGroups.get(id) ?? null) : null;
    if (g !== obj) setObj(g);
  });

  if (!obj || !id || !node || node.locked) return null;
  if (tool !== 'move' && tool !== 'rotate' && tool !== 'resize') return null;
  if (tool === 'resize' && !isResizable(node)) return null;

  const showLive = () => {
    const ui = useUi.getState();
    if (tool === 'move') {
      const p = obj.position;
      ui.setLiveEdit(`X ${round1(p.x)} / Y ${round1(p.y)} / Z ${round1(p.z)} mm`);
    } else if (tool === 'rotate') {
      const e = obj.rotation;
      const d = (v: number) => Math.round(MathUtils.radToDeg(v));
      ui.setLiveEdit(`X ${d(e.x)}° / Y ${d(e.y)}° / Z ${d(e.z)}°`);
    }
  };

  const startMove = () => {
    const { target, others } = surroundings(id, useUi.getState().time);
    move.current = { start: obj.position.clone(), target, whole: target.reduce((b, p) => b.union(p.box), new Box3()), others, parts: mergeByNode(others) };
  };

  /** 近くの面に吸い付かせ、離れていればグリッドに合わせる。 */
  const onMoveChange = () => {
    const m = move.current;
    if (!m) return;
    const parent = new Matrix4().copy(obj.parent!.matrixWorld).setPosition(0, 0, 0);
    const delta = obj.position.clone().sub(m.start).applyMatrix4(parent);
    const distance = camera.position.distanceTo(m.whole.isEmpty() ? obj.getWorldPosition(new Vector3()) : m.whole.getCenter(new Vector3()));
    const pixel = (2 * distance * Math.tan(MathUtils.degToRad(camera.fov / 2))) / viewHeight;
    const threshold = MathUtils.clamp(pixel * MAGNET_PX, 3, 60);
    const aligned = AXIS_ALIGNED(parent);
    const back = parent.clone().invert();
    const startWorld = m.start.clone().applyMatrix4(parent);
    const shifted = (d: Vector3) => ({ target: m.target.map((p) => ({ ...p, box: p.box.clone().translate(d) })), whole: m.whole.clone().translate(d) });
    const hits: { k: (typeof KEYS)[number]; snap: Snap }[] = [];
    const out = delta.clone();
    for (const k of KEYS) {
      if (Math.abs(delta[k]) < 1e-6) {
        out[k] = 0;
        continue;
      }
      const rest = shifted(out.clone().setComponent(KEYS.indexOf(k), 0));
      const snap = gizmoSettings.magnet && !m.whole.isEmpty() ? findSnap(rest.target, rest.whole, m.others, m.parts, k, delta[k], threshold) : null;
      if (snap) {
        out[k] = snap.delta;
        hits.push({ k, snap });
      } else if (gizmoSettings.snap) {
        const base = aligned ? startWorld[k] : 0;
        out[k] = Math.round((base + delta[k]) / SNAP.move) * SNAP.move - base;
      }
    }
    obj.position.copy(m.start).add(out.clone().applyMatrix4(back));
    const list = neighborsOf(shifted(out).target, m.others);
    useContacts.setState({ nodeId: id, list });
    const p = obj.position;
    const notes = list.filter(touches).map((n) => `${SIDE_LABEL[n.side]}：${nodeName(n.nodeId)}に密着`);
    for (const h of hits) if (h.snap.kind === 'align') notes.push(`${h.k.toUpperCase()}：${nodeName(h.snap.nodeId)}とそろう`);
    useUi.getState().setLiveEdit([`X ${round1(p.x)} / Y ${round1(p.y)} / Z ${round1(p.z)} mm`, ...notes.slice(0, 2)].join('　'));
  };

  const onResizeChange = (current: SceneNode) => {
    const d = drag.current;
    if (!d) return;
    const s = obj.scale;
    if (s.x === 1 && s.y === 1 && s.z === 1) return;
    const params = resizedParams(current, d.base, [s.x, s.y, s.z], gizmoSettings.snap ? SNAP.size : 1);
    // 見た目の拡大はせず、寸法そのものを変えて形状を作り直す（子部品は変形させない）
    obj.scale.set(1, 1, 1);
    useUi.getState().setLiveEdit(formatParams(current, params));
    useDocument.getState().apply(
      `${current.name}のサイズを変更`,
      (doc) => {
        const n = doc.nodes.find((x) => x.id === current.id);
        if (n) Object.assign(n.params as unknown as Record<string, number>, params);
      },
      d.key,
    );
  };

  const commit = () => {
    useUi.getState().setLiveEdit(null);
    if (tool === 'resize') {
      drag.current = null;
      obj.scale.set(1, 1, 1);
      return;
    }
    move.current = null;
    const p = obj.position;
    const e = obj.rotation;
    useDocument.getState().apply(tool === 'move' ? '部品を移動' : '部品を回転', (d) => {
      const n = d.nodes.find((x) => x.id === id);
      if (!n) return;
      n.transform = {
        position: [round2(p.x), round2(p.y), round2(p.z)],
        rotation: [round2(MathUtils.radToDeg(e.x)), round2(MathUtils.radToDeg(e.y)), round2(MathUtils.radToDeg(e.z))],
      };
    });
  };

  return (
    <TransformControls
      object={obj}
      mode={tool === 'move' ? 'translate' : tool === 'rotate' ? 'rotate' : 'scale'}
      space={tool === 'move' ? 'world' : 'local'}
      rotationSnap={gizmoSettings.snap ? MathUtils.degToRad(SNAP.rotateDeg) : null}
      size={0.85}
      onMouseDown={() => {
        if (tool === 'resize') {
          drag.current = { base: { ...(node.params as unknown as Record<string, number>) }, key: `resize:${id}:${Date.now()}` };
          useUi.getState().setLiveEdit(formatParams(node, drag.current.base));
        } else {
          if (tool === 'move') startMove();
          showLive();
        }
      }}
      onObjectChange={() => {
        if (tool === 'resize') onResizeChange(node);
        else if (tool === 'move') onMoveChange();
        else showLive();
      }}
      onMouseUp={commit}
    />
  );
}
