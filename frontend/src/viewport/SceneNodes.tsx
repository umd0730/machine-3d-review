// 文書の部品構成を three.js のシーンへ展開する。
import { type ThreeEvent } from '@react-three/fiber';
import { memo, useLayoutEffect, useRef } from 'react';
import { MathUtils, Matrix3, Matrix4, type Group, type Mesh, type Object3D } from 'three';
import { useShallow } from 'zustand/react/shallow';
import { linkPose } from '../domain/linkage';
import { nodeMap, pickInner, pickTarget } from '../domain/tree';
import type { ProjectDoc, SceneNode, Vec3 } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { useUi, type CommentDraft } from '../store/uiStore';
import { rememberOperation } from '../store/repeatStore';
import { notify } from '../ui/feedback';
import { mateFaces } from './assembly';
import { baseGroups, linkGroups, motionFrames, sceneRoot } from './registry';
import { rightDown } from './rightDown';
import { LinkShape, MovingShape, StaticShape } from './shapes';

const childIndexCache = new WeakMap<ProjectDoc['nodes'], Map<string | null, SceneNode[]>>();
function childIndex(nodes: ProjectDoc['nodes']) {
  let idx = childIndexCache.get(nodes);
  if (!idx) {
    idx = new Map();
    for (const n of nodes) {
      const list = idx.get(n.parentId) ?? [];
      list.push(n);
      idx.set(n.parentId, list);
    }
    childIndexCache.set(nodes, idx);
  }
  return idx;
}
const EMPTY: SceneNode[] = [];
const useChildren = (id: string | null) => useDocument(useShallow((s) => childIndex(s.doc.nodes).get(id) ?? EMPTY));

/** クリック位置から、指摘位置を付ける座標系の部品を決める。 */
function anchorFrameFrom(obj: Object3D | null): { nodeId: string | null; frame: Object3D | null } {
  let o: Object3D | null = obj;
  while (o) {
    if (o.userData.motionOf) return { nodeId: o.userData.motionOf as string, frame: o };
    if (o.userData.baseOf) {
      // 動かない部分（シリンダ本体など）は、親部品の座標系に付ける
      const node = useDocument.getState().doc.nodes.find((n) => n.id === o!.userData.baseOf);
      const parentId = node?.parentId ?? null;
      return { nodeId: parentId, frame: parentId ? (motionFrames.get(parentId) ?? null) : sceneRoot.current };
    }
    o = o.parent;
  }
  return { nodeId: null, frame: sceneRoot.current };
}

/** クリックした面の位置と向き。角の丸みをクリックしても、隣の平らな面として扱う。 */
function faceFrom(e: ThreeEvent<MouseEvent>): { point: Vec3; normal: Vec3 } | null {
  if (!e.face) return null;
  const mesh = e.object as Mesh;
  const normal = e.face.normal.clone();
  const point = mesh.worldToLocal(e.point.clone());
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox!;
  const k = (['x', 'y', 'z'] as const).reduce((a, b) => (Math.abs(normal[b]) > Math.abs(normal[a]) ? b : a));
  if (Math.abs(normal[k]) > 0.7) {
    const side = normal[k] > 0 ? box.max[k] : box.min[k];
    if (Math.abs(side - point[k]) < 4) {
      point[k] = side;
      normal.set(0, 0, 0)[k] = Math.sign(e.face.normal[k]);
    }
  }
  const p = mesh.localToWorld(point);
  const n = normal.applyMatrix3(new Matrix3().getNormalMatrix(mesh.matrixWorld)).normalize();
  // 裏返しの面を持つ CAD でも、見えている側を表とする
  if (n.dot(e.ray.direction) > 0) n.negate();
  return { point: [p.x, p.y, p.z], normal: [n.x, n.y, n.z] };
}

/** 「面を合わせる」：動かす部品の面、相手の面の順にクリックする。 */
function pickMateFace(e: ThreeEvent<MouseEvent>, nodeId: string) {
  const ui = useUi.getState();
  const face = faceFrom(e);
  if (!face) return;
  const list = useDocument.getState().doc.nodes;
  const nodes = nodeMap(list);
  const within = (id: string, root: string) => {
    for (let p: string | null | undefined = id; p; p = nodes.get(p)?.parentId) if (p === root) return true;
    return false;
  };
  if (!ui.mateFrom) {
    // クリックした部品を含むグループを選んでいれば、グループごと動かす。取り込んだCADは組立ごと動かす
    const group = ui.selection.length === 1 && within(nodeId, ui.selection[0]) ? ui.selection[0] : pickTarget(list, nodeId, ui.selection);
    if (nodes.get(group)?.locked) {
      notify('warning', 'ロック中の部品は動かせません', 'ロックを解除するか、別の部品を選んでください。');
      return;
    }
    ui.select([group]);
    ui.setMateFrom({ moveId: group, nodeId, ...face });
    return;
  }
  if (within(nodeId, ui.mateFrom.moveId)) {
    notify('info', '別の部品の面を選んでください', '同じ部品の面どうしは合わせられません。');
    return;
  }
  const from = ui.mateFrom;
  mateFaces(from.moveId, from, { nodeId, ...face });
  rememberOperation('面合わせ', () => useUi.getState().setTool('mate'), false);
  ui.setMateFrom(null);
}

/** クリックした位置を、部品の動きに付いていく座標で表す。 */
function commentAnchor(e: ThreeEvent<MouseEvent>): CommentDraft {
  const { nodeId, frame } = anchorFrameFrom(e.object);
  const local = frame ? frame.worldToLocal(e.point.clone()) : e.point.clone();
  return { nodeId, local: [local.x, local.y, local.z] };
}

const isAdditive = ({ nativeEvent: e }: ThreeEvent<MouseEvent>) => e.ctrlKey || e.metaKey || e.shiftKey;

const REST = new Matrix4();

const NodeView = memo(function NodeView({ node }: { node: SceneNode }) {
  const base = useRef<Group>(null);
  const motion = useRef<Group>(null);
  const links = useRef<Group[]>([]);
  const linkCount = linkPose(node, REST)?.links.length ?? 0;
  const children = useChildren(node.id);

  useLayoutEffect(() => {
    links.current.length = linkCount;
    if (!linkCount) return;
    const list = links.current;
    linkGroups.set(node.id, list);
    return () => {
      if (linkGroups.get(node.id) === list) linkGroups.delete(node.id);
    };
  }, [node.id, linkCount]);

  useLayoutEffect(() => {
    const b = base.current!;
    const m = motion.current!;
    baseGroups.set(node.id, b);
    motionFrames.set(node.id, m);
    return () => {
      if (baseGroups.get(node.id) === b) baseGroups.delete(node.id);
      if (motionFrames.get(node.id) === m) motionFrames.delete(node.id);
    };
  }, [node.id]);

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return; // 視点操作のドラッグはクリックとして扱わない
    e.stopPropagation();
    const ui = useUi.getState();
    if (ui.tool === 'mate') {
      pickMateFace(e, node.id);
      return;
    }
    if (ui.tool === 'comment') {
      ui.setCommentDraft(commentAnchor(e));
      return;
    }
    ui.select([pickTarget(useDocument.getState().doc.nodes, node.id, ui.selection)], { additive: isAdditive(e) });
  };

  const onDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return;
    e.stopPropagation();
    const ui = useUi.getState();
    if (ui.tool === 'mate' || ui.tool === 'comment' || isAdditive(e)) return;
    ui.select([pickInner(useDocument.getState().doc.nodes, node.id, ui.selection)]);
  };

  const [rx, ry, rz] = node.transform.rotation;
  return (
    <group
      ref={base}
      position={node.transform.position}
      rotation={[MathUtils.degToRad(rx), MathUtils.degToRad(ry), MathUtils.degToRad(rz)]}
      visible={node.visible}
      userData={{ baseOf: node.id }}
      onPointerDown={(e) => {
        // stopPropagation しないことで、OrbitControls の右ドラッグ平行移動を妨げない
        // 奥の部品や親にも続けて届くため、最初に届いた手前の部品だけを覚える
        if (e.button === 2) rightDown.hit ??= { nodeId: node.id, anchor: commentAnchor(e) };
      }}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <StaticShape node={node} />
      {Array.from({ length: linkCount }, (_, i) => (
        <group
          key={i}
          ref={(g) => {
            if (g) links.current[i] = g;
          }}
          matrixAutoUpdate={false}
          userData={{ link: i }}
        >
          <LinkShape node={node} index={i} />
        </group>
      ))}
      <group ref={motion} matrixAutoUpdate={false} userData={{ motionOf: node.id }}>
        <MovingShape node={node} />
        {children.map((c) => (
          <NodeView key={c.id} node={c} />
        ))}
      </group>
    </group>
  );
});

export function SceneNodes() {
  const roots = useChildren(null);
  const ref = useRef<Group>(null);
  const nodes = useDocument((s) => s.doc.nodes);
  useLayoutEffect(() => {
    sceneRoot.current = ref.current;
  }, []);
  // 作り直した部品は、次の描画まで原点にあるものとしてクリックが判定されるため、先に位置を反映する
  useLayoutEffect(() => {
    ref.current?.updateMatrixWorld();
  }, [nodes]);
  return (
    <group ref={ref} name="scene-root">
      {roots.map((n) => (
        <NodeView key={n.id} node={n} />
      ))}
    </group>
  );
}
