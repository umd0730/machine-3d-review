// 選択中の部品をマウスで移動・回転・サイズ変更するギズモ。
import { TransformControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useMemo, useRef, useState } from 'react';
import { Box3, MathUtils, Matrix4, Quaternion, Vector3, type Group, type PerspectiveCamera } from 'three';
import { findSnap, mergeByNode, neighborsOf, touches, type PartBox, type Snap } from '../domain/contact';
import { formatParams, isResizable, resizedParams } from '../domain/resize';
import type { SceneNode } from '../domain/types';
import { dragKey, useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { matrixToTransform } from '../domain/pose';
import { nodeName, SIDE_LABEL, surroundings, useContacts } from './assembly';
import { baseGroups } from './registry';
import { movableIds, rememberMove, rememberResize, rememberTurn } from './repeatMove';

/** スナップの設定。移動 10 mm・回転 15°・寸法 5 mm 単位。 */
export const gizmoSettings = { snap: true, magnet: true };
/** 面に吸い付く距離（画面上のピクセル）。 */
const MAGNET_PX = 10;
export const SNAP = { move: 10, rotateDeg: 15, size: 5 } as const;

const round1 = (v: number) => Math.round(v * 10) / 10 + 0;
const signed = (v: number) => `${round1(v) > 0 ? '+' : ''}${round1(v)}`;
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

interface GroupDrag {
  pivot: Matrix4;
  parts: { id: string; obj: Group; local: Matrix4; parent: Matrix4 }[];
}

/** 複数の部品を、位置関係を保ったまままとめて移動・回転するギズモ。選んだ部品の中心に出す。 */
function MultiGizmo({ ids, tool }: { ids: string[]; tool: 'move' | 'rotate' }) {
  const [pivot, setPivot] = useState<Group | null>(null);
  const drag = useRef<GroupDrag | null>(null);

  // 動かしていない間は、元に戻した後や再生中も部品の中心に合わせ続ける
  useFrame(() => {
    if (!pivot || drag.current) return;
    const box = new Box3();
    const at = new Vector3();
    for (const id of ids) {
      const g = baseGroups.get(id);
      if (g) box.expandByPoint(g.getWorldPosition(at));
    }
    if (box.isEmpty()) return;
    box.getCenter(pivot.position);
    pivot.rotation.set(0, 0, 0);
  });

  const start = () => {
    if (!pivot) return;
    pivot.updateMatrix();
    const parts = ids.flatMap((id) => {
      const obj = baseGroups.get(id);
      if (!obj?.parent) return [];
      obj.updateMatrix();
      return [{ id, obj, local: obj.matrix.clone(), parent: obj.parent.matrixWorld.clone() }];
    });
    drag.current = { pivot: pivot.matrix.clone(), parts };
    change();
  };

  /** ドラッグの始めからの、ワールド座標での動きを各部品の親の座標系に直した配置。 */
  const moved = (d: GroupDrag, p: GroupDrag['parts'][number]) => {
    const world = pivot!.matrix.clone().multiply(d.pivot.clone().invert());
    return p.parent.clone().invert().multiply(world).multiply(p.parent).multiply(p.local);
  };

  const change = () => {
    const d = drag.current;
    if (!d || !pivot) return;
    const from = new Vector3().setFromMatrixPosition(d.pivot);
    // 中心は半端な位置にあるため、位置ではなく動かした量を刻みに合わせ、部品の並びを崩さない
    if (tool === 'move' && gizmoSettings.snap) pivot.position.sub(from).divideScalar(SNAP.move).round().multiplyScalar(SNAP.move).add(from);
    pivot.updateMatrix();
    for (const p of d.parts) moved(d, p).decompose(p.obj.position, p.obj.quaternion, p.obj.scale);
    const by = pivot.position.clone().sub(from);
    const turn = [pivot.rotation.x, pivot.rotation.y, pivot.rotation.z].map((v) => Math.round(MathUtils.radToDeg(v)));
    const amount = tool === 'move' ? `X ${signed(by.x)} / Y ${signed(by.y)} / Z ${signed(by.z)} mm` : `X ${turn[0]}° / Y ${turn[1]}° / Z ${turn[2]}°`;
    useUi.getState().setLiveEdit(`${d.parts.length} 個：${amount}`);
  };

  const commit = () => {
    const d = drag.current;
    drag.current = null;
    useUi.getState().setLiveEdit(null);
    if (!d || !pivot) return;
    pivot.updateMatrix();
    if (pivot.matrix.equals(d.pivot)) return;
    const next = new Map(d.parts.map((p) => [p.id, matrixToTransform(moved(d, p))]));
    useDocument.getState().apply(`部品 ${next.size} 個を${tool === 'move' ? '移動' : '回転'}`, (doc) => {
      for (const n of doc.nodes) {
        const t = next.get(n.id);
        // 移動だけなら、角度に計算の誤差を入れない
        if (t) n.transform = tool === 'move' ? { position: t.position, rotation: n.transform.rotation } : t;
      }
    });
    if (tool === 'move') rememberMove(pivot.position.clone().sub(new Vector3().setFromMatrixPosition(d.pivot)));
    else rememberTurn(pivot.quaternion);
  };

  return (
    <>
      <group ref={setPivot} />
      {pivot ? (
        <TransformControls
          object={pivot}
          mode={tool === 'move' ? 'translate' : 'rotate'}
          space="world"
          rotationSnap={gizmoSettings.snap ? MathUtils.degToRad(SNAP.rotateDeg) : null}
          size={0.85}
          onMouseDown={start}
          onObjectChange={change}
          onMouseUp={commit}
        />
      ) : null}
    </>
  );
}

/** 選択に合わせて、1個用か複数用のギズモを出す。 */
export function Gizmo() {
  const tool = useUi((s) => s.tool);
  const selection = useUi((s) => s.selection);
  // 部品を動かせるのは、モデル作成のときだけにする
  const editing = useUi((s) => s.mode === 'model' && !s.aiOpen && !s.presentation && !s.teachPointId);
  const nodes = useDocument((s) => s.doc.nodes);
  const ids = useMemo(() => (selection.length > 1 ? movableIds(nodes, selection) : []), [nodes, selection]);
  if (!editing) return null;
  if (selection.length === 1) return <SingleGizmo />;
  return ids.length && (tool === 'move' || tool === 'rotate') ? <MultiGizmo key={`${tool}:${ids.join()}`} ids={ids} tool={tool} /> : null;
}

function SingleGizmo() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const viewHeight = useThree((s) => s.size.height);
  const tool = useUi((s) => s.tool);
  const selection = useUi((s) => s.selection);
  const id = selection.length === 1 ? selection[0] : null;
  const node = useDocument((s) => (id ? s.doc.nodes.find((n) => n.id === id) : undefined));
  const [obj, setObj] = useState<Group | null>(null);
  const drag = useRef<ResizeDrag | null>(null);
  const move = useRef<MoveDrag | null>(null);
  /** ドラッグを始めたときの、装置全体の座標での配置 */
  const from = useRef<Matrix4 | null>(null);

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
      const now = useDocument.getState().doc.nodes.find((n) => n.id === id);
      if (now && drag.current) rememberResize(now, drag.current.base);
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
    if (!from.current) return;
    obj.updateWorldMatrix(true, false);
    const [start, end] = [from.current, obj.matrixWorld];
    from.current = null;
    if (tool === 'move') rememberMove(new Vector3().setFromMatrixPosition(end).sub(new Vector3().setFromMatrixPosition(start)));
    else rememberTurn(new Quaternion().setFromRotationMatrix(end).multiply(new Quaternion().setFromRotationMatrix(start).invert()));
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
          drag.current = { base: { ...(node.params as unknown as Record<string, number>) }, key: dragKey(`resize:${id}`) };
          useUi.getState().setLiveEdit(formatParams(node, drag.current.base));
        } else {
          obj.updateWorldMatrix(true, false);
          from.current = obj.matrixWorld.clone();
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
