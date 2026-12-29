// 選択中の工程の終点を半透明で示し、矢印のドラッグで移動量・回転角を変える。
import { Html, Line } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Box3, MathUtils, Matrix4, Plane, Quaternion, Ray, Vector3, type BufferGeometry, type Group, type PerspectiveCamera } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { updateAction } from '../app/commands';
import { partBoxes } from '../domain/contact';
import { solidWorldMatrix } from '../domain/interference';
import { axisVector, frameWorldMatrix } from '../domain/pose';
import { nodeMap } from '../domain/tree';
import type { Action } from '../domain/types';
import { dragKey, useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { isConveyor, movingSolids, nodeName, travelLimit, type TravelLimit } from './assembly';
import { gizmoSettings } from './Gizmo';

const noRaycast = () => null;

interface Guide {
  key: string;
  ghosts: { geometry: BufferGeometry; matrix: Matrix4 }[];
  /** 動く向き（回転なら回転軸）。ワールド座標 */
  dir: Vector3;
  /** 矢印の始点 */
  from: Vector3;
  /** 回転中心（直動では使わない） */
  pivot: Vector3;
}

function makeGuide(a: Action): Guide | null {
  const { doc, poseIndex, schedule } = useDocument.getState();
  const s = schedule.items.get(a.id);
  const nodes = nodeMap(doc.nodes);
  const node = a.nodeId ? nodes.get(a.nodeId) : undefined;
  if (!s || s.error || !node || a.type === 'wait' || a.type === 'point') return null;
  const solids = movingSolids(a);
  const frame = frameWorldMatrix(nodes, node.id, poseIndex, s.start);
  const dir = axisVector(a.axis).transformDirection(frame);
  const pivot = new Vector3(...a.pivot).applyMatrix4(frame);
  const box = new Box3();
  const boxes = partBoxes(solids, nodes, poseIndex, s.start);
  for (const b of boxes) box.union(b.box);
  let from: Vector3;
  if (box.isEmpty()) from = new Vector3(0, 0, isConveyor(node) ? node.params.beltHeight + 60 : 0).applyMatrix4(frame);
  else from = box.getCenter(new Vector3());
  if (a.type === 'linear') {
    // 先頭の面から矢印を出す
    let lead = 0;
    if (!box.isEmpty()) {
      const half = box.getSize(new Vector3()).multiplyScalar(0.5);
      lead = Math.abs(half.x * dir.x) + Math.abs(half.y * dir.y) + Math.abs(half.z * dir.z);
    }
    from.addScaledVector(dir, lead);
  } else {
    const radial = from.clone().sub(pivot);
    radial.addScaledVector(dir, -radial.dot(dir));
    const size = box.isEmpty() ? 200 : box.getSize(new Vector3()).length() / 2;
    if (radial.length() < size * 0.4) {
      radial.set(1, 0, 0).transformDirection(frame);
      radial.addScaledVector(dir, -radial.dot(dir));
      if (radial.length() < 0.1) radial.set(0, 1, 0).transformDirection(frame);
      radial.setLength(size * 0.75);
    }
    const height = box.isEmpty() ? 0 : box.getCenter(new Vector3()).sub(pivot).dot(dir);
    from = pivot.clone().addScaledVector(dir, height).add(radial);
  }
  return {
    key: a.id,
    ghosts: solids.map((x) => ({ geometry: x.geometry, matrix: solidWorldMatrix(x, nodes, poseIndex, s.end) })),
    dir,
    from,
    pivot,
  };
}

const tipOf = (g: Guide, a: Action, amount: number) => {
  if (a.type === 'linear') return g.from.clone().addScaledVector(g.dir, amount);
  return g.from.clone().sub(g.pivot).applyAxisAngle(g.dir, MathUtils.degToRad(amount)).add(g.pivot);
};

/** 視線に最も近い、矢印の線上の位置。 */
function alongLine(ray: Ray, origin: Vector3, dir: Vector3): number | null {
  const w = origin.clone().sub(ray.origin);
  const b = dir.dot(ray.direction);
  const den = 1 - b * b;
  if (den < 1e-4) return null; // 線を正面から見ている
  return (b * w.dot(ray.direction) - w.dot(dir)) / den;
}

function angleAround(ray: Ray, g: Guide): number | null {
  const hit = ray.intersectPlane(new Plane().setFromNormalAndCoplanarPoint(g.dir, g.from), new Vector3());
  if (!hit) return null;
  const u = g.from.clone().sub(g.pivot);
  u.addScaledVector(g.dir, -u.dot(g.dir));
  const v = hit.sub(g.pivot);
  v.addScaledVector(g.dir, -v.dot(g.dir));
  return MathUtils.radToDeg(Math.atan2(u.clone().cross(v).dot(g.dir), u.dot(v)));
}

function Handle({ action, guide }: { action: Action; guide: Guide }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const height = useThree((s) => s.size.height);
  const get = useThree((s) => s.get);
  const [hover, setHover] = useState(false);
  const group = useRef<Group>(null);
  const drag = useRef<{ offset: number; last: number; key: string; guide: Guide; limit: TravelLimit | null } | null>(null);
  const tip = tipOf(guide, action, action.distance);
  const rotary = action.type === 'rotary';
  const facing = rotary ? guide.dir.clone().cross(tip.clone().sub(guide.pivot)).normalize() : guide.dir;
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), facing);

  // 遠くても近くても、同じ大きさで見えるようにする
  useFrame(() => {
    if (!group.current) return;
    const pixel = (2 * camera.position.distanceTo(group.current.position) * Math.tan(MathUtils.degToRad(camera.fov / 2))) / height;
    group.current.scale.setScalar(pixel);
  });
  /** 矢印を操作している間は、視点を動かさない。 */
  const grab = useCallback(
    (on: boolean) => {
      const controls = get().controls as unknown as OrbitControlsImpl | null;
      if (controls) controls.enabled = !on;
      document.body.style.cursor = on ? 'grab' : '';
    },
    [get],
  );
  useEffect(() => () => grab(false), [grab]);

  const locked = (on: boolean) => {
    grab(on);
    setHover(on);
  };
  const amountAt = (ray: Ray, g: Guide) => (rotary ? angleAround(ray, g) : alongLine(ray, g.from, g.dir));

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const at = amountAt(e.ray, guide);
    if (at === null) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { offset: action.distance - at, last: action.distance, key: dragKey(action.id), guide, limit: travelLimit(action) };
  };
  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    const at = amountAt(e.ray, d.guide);
    if (at === null) return;
    let raw = at + d.offset;
    if (rotary) raw += Math.round((d.last - raw) / 360) * 360; // 1周を超えても続けて回せるようにする
    d.last = raw;
    const step = gizmoSettings.snap ? 5 : 1;
    let v = Math.max(0, Math.round(raw / step) * step);
    const pixel = group.current?.scale.x ?? 1;
    const hit = gizmoSettings.magnet && d.limit && Math.abs(d.limit.distance - raw) < Math.max(4, pixel * 10) ? d.limit : null;
    if (hit) v = hit.distance;
    useUi.getState().setLiveEdit([action.name, `${v} ${rotary ? '°' : 'mm'}`, hit?.nodeId ? `${nodeName(hit.nodeId)}に当たる位置` : ''].filter(Boolean).join(' ・ '));
    if (v !== action.distance) updateAction(action.id, '移動量を変更', (a) => void (a.distance = v), d.key);
  };
  const onUp = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    (e.target as Element).releasePointerCapture(e.pointerId);
    drag.current = null;
    useUi.getState().setLiveEdit(null);
    if (!hover) locked(false);
  };

  const color = hover ? '#ffb020' : '#2f7df6';
  const steps = Math.min(720, Math.max(2, Math.ceil(action.distance / 6)));
  const path = rotary ? Array.from({ length: steps + 1 }, (_, i) => tipOf(guide, action, (action.distance * i) / steps)) : [guide.from, tip];
  return (
    <>
      <Line points={path} color={color} lineWidth={2.5} dashed dashScale={0.12} depthTest={false} transparent renderOrder={20} raycast={noRaycast} />
      <group ref={group} position={tip} quaternion={q}>
        <mesh renderOrder={21} position={[0, 11, 0]} raycast={noRaycast}>
          <coneGeometry args={[9, 24, 28]} />
          <meshBasicMaterial color={color} depthTest={false} transparent toneMapped={false} />
        </mesh>
        <mesh
          name="motion-handle"
          position={[0, 10, 0]}
          onPointerOver={() => locked(true)}
          onPointerOut={() => {
            if (drag.current) setHover(false);
            else locked(false);
          }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onClick={(e) => e.stopPropagation()}
        >
          <sphereGeometry args={[20, 12, 10]} />
          <meshBasicMaterial transparent opacity={0} depthTest={false} depthWrite={false} />
        </mesh>
      </group>
      <Html position={tip} zIndexRange={[4, 0]} style={{ pointerEvents: 'none', transform: 'translate(18px, 10px)' }}>
        <span data-testid="motion-tip" className="glass-pill num block whitespace-nowrap rounded-full px-2 py-0.5 text-note font-semibold text-text">
          {Math.round(action.distance * 10) / 10} {rotary ? '°' : 'mm'}
        </span>
      </Html>
    </>
  );
}

export function MotionGuide() {
  const id = useUi((s) => (s.mode === 'motion' && !s.playing && !s.presentation && !s.aiOpen ? s.selectedActionId : null));
  const action = useDocument((s) => s.doc.scenario.actions.find((a) => a.id === id && a.type !== 'point')); // 登録位置へ動かす工程は TeachGuide が示す
  const revision = useDocument((s) => s.revision);
  const [guide, setGuide] = useState<Guide | null>(null);

  useEffect(() => {
    // 形状が3Dに反映された後に求める
    const t = requestAnimationFrame(() => {
      const a = useDocument.getState().doc.scenario.actions.find((x) => x.id === id);
      setGuide(a ? makeGuide(a) : null);
    });
    return () => cancelAnimationFrame(t);
  }, [id, revision]);

  if (!action || !guide || guide.key !== action.id || action.type === 'wait') return null;
  return (
    <>
      {guide.ghosts.map((g, i) => (
        <mesh key={i} geometry={g.geometry} matrix={g.matrix} matrixAutoUpdate={false} matrixWorldNeedsUpdate dispose={null} raycast={noRaycast} renderOrder={5}>
          <meshBasicMaterial color="#5b9bff" transparent opacity={0.26} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
      <Handle action={action} guide={guide} />
    </>
  );
}
