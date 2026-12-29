// 「部品を追加」から3Dへドラッグした部品の、置く場所の計算と、置いたときの見た目の表示。
import { useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Box3, Matrix3, Matrix4, Plane, Raycaster, Vector2, Vector3, type Group, type Intersection, type Mesh, type Object3D } from 'three';
import { create } from 'zustand';
import { createNode } from '../domain/factory';
import { hangLength, linkPose, mountTransform } from '../domain/linkage';
import { frameWorldMatrix, matrixToTransform, transformMatrix } from '../domain/pose';
import { nodeMap } from '../domain/tree';
import type { NodeKind, SceneNode, Transform, Vec3 } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { isConveyor } from './assembly';
import { gizmoSettings, SNAP } from './Gizmo';
import { sceneRoot } from './registry';
import { LinkShape, MovingShape, StaticShape } from './shapes';
import { isShown } from './visibility';

/** ドラッグ中の部品の種類を渡すときの形式。 */
export const PART_MIME = 'application/x-node-kind';

export interface DropSpot {
  /** 載せる相手。床に置くなら null */
  parentId: string | null;
  /** 親の座標系での配置 */
  transform: Transform;
  /** 装置全体の座標での配置 */
  world: Matrix4;
}

/** 今の位置で放したときの置き場所。置けない位置なら null */
export const useDropSpot = create<{ spot: DropSpot | null }>(() => ({ spot: null }));

const UP = 0.7;
const FLOOR = new Plane(new Vector3(0, 0, 1), 0);
const DOWN = new Vector3(0, 0, -1);
/** 床の遠すぎる位置（地平線の近く）には置かない。 */
const MAX_FLOOR_DISTANCE = 60_000;

/** 面の向き（装置全体の座標）。裏返しの面を持つCADでも、見えている側を表とする。 */
function normalOf(hit: Intersection, direction: Vector3): Vector3 {
  const n = hit.face!.normal.clone().applyMatrix3(new Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
  return n.dot(direction) > 0 ? n.negate() : n;
}

const partHits = (ray: Raycaster) => (sceneRoot.current ? ray.intersectObject(sceneRoot.current, true) : []).filter((h) => h.face && (h.object as Mesh).isMesh && isShown(h.object));

/** 形状の持ち主。moving は、その部品の動く側に当たったか。 */
function ownerOf(obj: Object3D): { node: SceneNode; moving: boolean } | null {
  const { nodes } = useDocument.getState().doc;
  for (let o: Object3D | null = obj; o; o = o.parent) {
    const id = (o.userData.motionOf ?? o.userData.baseOf) as string | undefined;
    if (!id) continue;
    const node = nodes.find((n) => n.id === id);
    return node ? { node, moving: !!o.userData.motionOf } : null;
  }
  return null;
}

/** 載せる相手。動かない側（シリンダの本体・直動軸のベッド・リフターの台座など）に置いた物は、動きに付いていかせない。コンベアは形状が動かず、上の物を運ぶ。 */
function parentFor(owner: ReturnType<typeof ownerOf>): string | null {
  if (!owner) return null;
  return owner.moving || isConveyor(owner.node) ? owner.node.id : owner.node.parentId;
}

/** 画面の位置 (x, y) で放したときの置き場所。見えている上向きの面か床に、部品の底を合わせる。 */
function findSpot(ray: Raycaster, child: SceneNode, bounds: Box3): DropSpot | null {
  const { doc, poseIndex } = useDocument.getState();
  const frame = (id: string | null) => frameWorldMatrix(nodeMap(doc.nodes), id, poseIndex, useUi.getState().time);
  const at = new Vector3();
  let owner: ReturnType<typeof ownerOf> = null;

  const first = partHits(ray)[0];
  if (first) {
    owner = ownerOf(first.object);
    // ハンドは、ロボットの手先・シリンダの先に付ける
    if (owner && hangLength(child) !== null && ['robotArm', 'scaraRobot', 'airCylinder'].includes(owner.node.kind)) {
      const transform = mountTransform(owner.node, child);
      if (transform) return { parentId: owner.node.id, transform, world: frame(owner.node.id).multiply(transformMatrix(transform)) };
    }
    const normal = normalOf(first, ray.ray.direction);
    at.copy(first.point);
    if (normal.z < UP) {
      // 横の面では、その面に沿わせて、真下の面か床に置く
      const size = bounds.getSize(new Vector3());
      const flat = new Vector3(normal.x, normal.y, 0);
      if (flat.lengthSq() > 1e-6) at.addScaledVector(flat.normalize(), (Math.abs(flat.x) * size.x + Math.abs(flat.y) * size.y) / 2 + 1);
      const below = partHits(new Raycaster(at, DOWN)).find((h) => normalOf(h, DOWN).z >= UP);
      owner = below ? ownerOf(below.object) : null;
      at.z = below?.point.z ?? 0;
    }
  } else if (!ray.ray.intersectPlane(FLOOR, at) || at.distanceTo(ray.ray.origin) > MAX_FLOOR_DISTANCE) return null;

  const center = bounds.getCenter(new Vector3());
  const snap = (v: number) => (gizmoSettings.snap ? Math.round(v / SNAP.move) * SNAP.move : v);
  const world = new Matrix4().makeTranslation(snap(at.x - center.x), snap(at.y - center.y), at.z - bounds.min.z);
  const parentId = parentFor(owner);
  return { parentId, transform: matrixToTransform(frame(parentId).invert().multiply(world)), world };
}

/** 3Dの描画の外（ドラッグのイベント）から、置き場所を求める。 */
export const partDrop: { at: (x: number, y: number) => DropSpot | null } = { at: () => null };

const REST = new Matrix4();
/** 置いたときの形の名前。動画マニュアルで、映る範囲を調べるために使う */
export const GHOST = 'part-drop-ghost';

function Ghost({ kind }: { kind: NodeKind }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const spot = useDropSpot((s) => s.spot);
  const node = useMemo(() => createNode(kind), [kind]);
  const links = useMemo(() => linkPose(node, REST)?.links ?? [], [node]);
  const shape = useRef<Group>(null);
  const bounds = useRef(new Box3());

  useLayoutEffect(() => {
    // 置き場所へ動かす前の、部品自身の座標での大きさ
    const g = shape.current!;
    g.updateWorldMatrix(true, true);
    bounds.current.setFromObject(g).applyMatrix4(g.matrixWorld.clone().invert());
  }, [node]);

  useEffect(() => {
    partDrop.at = (x, y) => {
      const r = gl.domElement.getBoundingClientRect();
      const ray = new Raycaster();
      ray.setFromCamera(new Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), camera);
      const next = findSpot(ray, node, bounds.current);
      useDropSpot.setState({ spot: next });
      return next;
    };
    return () => {
      partDrop.at = () => null;
      useDropSpot.setState({ spot: null });
    };
  }, [camera, gl, node]);

  return (
    <group visible={!!spot} matrixAutoUpdate={false} matrix={spot?.world ?? REST} matrixWorldNeedsUpdate>
      <group ref={shape} name={GHOST}>
        <StaticShape node={node} />
        {links.map((m, i) => (
          <group key={i} matrixAutoUpdate={false} matrix={m}>
            <LinkShape node={node} index={i} />
          </group>
        ))}
        <MovingShape node={node} />
      </group>
    </group>
  );
}

/** ドラッグ中の部品を、置いたときの位置に出す。 */
export function PartDropGhost() {
  const kind = useUi((s) => s.draggingKind);
  return kind ? <Ghost key={kind} kind={kind} /> : null;
}

/** 置き場所の説明。 */
export function spotText(spot: DropSpot | null): string {
  if (!spot) return '置きたい場所まで動かしてください（Esc で中止）';
  const host = spot.parentId ? useDocument.getState().doc.nodes.find((n) => n.id === spot.parentId)?.name : null;
  const p: Vec3 = [spot.world.elements[12], spot.world.elements[13], spot.world.elements[14]];
  return `放すと、${host ? `「${host}」に載せます` : '置きます'}（X ${Math.round(p[0])} / Y ${Math.round(p[1])} / Z ${Math.round(p[2])} mm）`;
}
