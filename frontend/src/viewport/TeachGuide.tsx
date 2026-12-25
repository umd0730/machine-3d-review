// ロボットの登録位置：手先を動かした姿を半透明で示し、ハンドルのドラッグで位置と向きを変える。
import { Html, Line, TransformControls } from '@react-three/drei';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MathUtils, Matrix4, Vector3, type BufferGeometry, type Group } from 'three';
import { updatePoint } from '../app/robotCommands';
import { solidWorldMatrix } from '../domain/interference';
import { matrixToTransform, ownMatrix, ownMotion, withPose } from '../domain/pose';
import { motionToPose, pointPose, poseProblem, poseToMotion } from '../domain/robot';
import { nodeMap } from '../domain/tree';
import type { Action, RobotPoint } from '../domain/types';
import { dragKey, useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { collect, ownMovingSolids, subtree } from './assembly';
import { gizmoSettings, SNAP } from './Gizmo';
import { robotBase, robotOf } from './teach';

const noRaycast = () => null;
const mm = (v: number) => Math.round(v * 10) / 10 + 0;

interface Ghost {
  geometry: BufferGeometry;
  matrix: Matrix4;
}
interface Guide {
  key: string;
  base: Matrix4;
  ghosts: Ghost[];
  /** 手先の通り道（ワールド座標） */
  path: Vector3[];
  problem: string | null;
}

/** 工程（なければ画面の時刻）で、手先を位置 p に動かした姿。 */
function makeGuide(p: RobotPoint, action: Action | undefined): Guide | null {
  const robot = robotOf(p.nodeId);
  const { doc, poseIndex, schedule } = useDocument.getState();
  if (!robot) return null;
  const nodes = nodeMap(doc.nodes);
  const s = action && schedule.items.get(action.id);
  if (action && (!s || s.error || !s.move)) return null;
  const t = s ? s.end : useUi.getState().time;
  const base = robotBase(robot, t);
  const pose = pointPose(p, action?.approach);
  // 工程の終わりの姿は、運ぶワークも含めて示す
  const index = s ? poseIndex : withPose(poseIndex, robot.id, poseToMotion(robot, pose));
  const works = new Set(action?.carry.flatMap((id) => [...subtree(doc.nodes, id)]));
  const solids = [...ownMovingSolids(robot.id), ...collect((id) => works.has(id))];
  const path: Vector3[] = [];
  if (s?.move && s.move.distance > 1) {
    const from = ownMotion(robot.id, poseIndex, s.start);
    for (let i = 0; i <= 40; i++) {
      const m = motionToPose(robot, from.clone().multiply(ownMatrix(s, s.start + (s.duration * i) / 40)));
      path.push(new Vector3().setFromMatrixPosition(robotBase(robot, s.start + (s.duration * i) / 40).multiply(m)));
    }
  }
  return { key: `${p.id}:${action?.id ?? ''}`, base, ghosts: solids.map((x) => ({ geometry: x.geometry, matrix: solidWorldMatrix(x, nodes, index, t) })), path, problem: poseProblem(robot, pose) };
}

/** 手先に付けるハンドル。移動ツールでは位置、回転ツールでは向きを変える。 */
function PoseHandle({ point, approach, base, upright }: { point: RobotPoint; approach: number; base: Matrix4; upright: boolean }) {
  const rotate = useUi((s) => s.tool === 'rotate');
  const [obj, setObj] = useState<Group | null>(null);
  const drag = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!obj || drag.current) return;
    base.clone().multiply(pointPose(point, approach)).decompose(obj.position, obj.quaternion, obj.scale);
    obj.scale.setScalar(1);
  }, [obj, base, point, approach]);
  useEffect(() => () => useUi.getState().setLiveEdit(null), []);

  const onChange = () => {
    if (!obj || !drag.current) return;
    const world = new Matrix4().compose(obj.position, obj.quaternion, new Vector3(1, 1, 1));
    const next = matrixToTransform(base.clone().invert().multiply(world).multiply(new Matrix4().makeTranslation(0, 0, -approach)));
    updatePoint(point.id, rotate ? '登録位置の向きを変更' : '登録位置を移動', (p) => Object.assign(p, rotate ? next : { position: next.position }), drag.current);
    const robot = robotOf(point.nodeId);
    const problem = robot && poseProblem(robot, pointPose(next, approach));
    const [x, y, z] = (rotate ? next.rotation : next.position).map(mm);
    useUi.getState().setLiveEdit(`${point.name} ・ ${rotate ? `X ${x}° / Y ${y}° / Z ${z}°` : `X ${x} / Y ${y} / Z ${z} mm`}${problem ? ' ・ 手先が届きません' : ''}`);
  };
  return (
    <>
      <group ref={setObj} />
      {obj ? (
        <TransformControls
          object={obj}
          mode={rotate ? 'rotate' : 'translate'}
          space={rotate ? 'local' : 'world'}
          size={0.85}
          showX={!rotate || !upright}
          showY={!rotate || !upright}
          translationSnap={gizmoSettings.snap ? SNAP.move : null}
          rotationSnap={gizmoSettings.snap ? MathUtils.degToRad(SNAP.rotateDeg) : null}
          onMouseDown={() => (drag.current = dragKey('teach'))}
          onObjectChange={onChange}
          onMouseUp={() => {
            drag.current = null;
            useUi.getState().setLiveEdit(null);
          }}
        />
      ) : null}
    </>
  );
}

export function TeachGuide() {
  const active = useUi((s) => !s.playing && !s.presentation && !s.aiOpen);
  const teachId = useUi((s) => s.teachPointId);
  const time = useUi((s) => (s.teachPointId ? s.time : 0));
  const actionId = useUi((s) => (s.mode === 'motion' ? s.selectedActionId : null));
  const action = useDocument((s) => (teachId ? undefined : s.doc.scenario.actions.find((a) => a.id === actionId && a.type === 'point')));
  const point = useDocument((s) => s.doc.scenario.points.find((p) => p.id === (teachId ?? action?.pointId)));
  const locked = useDocument((s) => !!s.doc.nodes.find((n) => n.id === point?.nodeId)?.locked);
  const revision = useDocument((s) => s.revision);
  const [guide, setGuide] = useState<Guide | null>(null);

  useEffect(() => {
    const t = requestAnimationFrame(() => setGuide(active && point ? makeGuide(point, action) : null));
    return () => cancelAnimationFrame(t);
  }, [active, point, action, revision, time]);

  if (!active || !guide || !point || guide.key !== `${point.id}:${action?.id ?? ''}`) return null;
  const color = guide.problem ? '#ff5a68' : '#5b9bff';
  const approach = action?.approach ?? 0;
  const at = new Vector3().setFromMatrixPosition(guide.base.clone().multiply(pointPose(point, approach)));
  return (
    <>
      {guide.ghosts.map((g, i) => (
        <mesh key={i} geometry={g.geometry} matrix={g.matrix} matrixAutoUpdate={false} matrixWorldNeedsUpdate dispose={null} raycast={noRaycast} renderOrder={5}>
          <meshBasicMaterial color={color} transparent opacity={0.26} depthWrite={false} toneMapped={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
        </mesh>
      ))}
      {guide.path.length ? <Line points={guide.path} color="#2f7df6" lineWidth={2.5} dashed dashScale={0.12} depthTest={false} transparent renderOrder={20} raycast={noRaycast} /> : null}
      {locked ? null : <PoseHandle key={guide.key} point={point} approach={approach} base={guide.base} upright={robotOf(point.nodeId)?.kind === 'scaraRobot'} />}
      <Html position={at} zIndexRange={[4, 0]} style={{ pointerEvents: 'none', transform: 'translate(22px, 14px)' }}>
        <span data-testid="teach-label" className={`glass-pill block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${guide.problem ? 'text-err' : 'text-text'}`}>
          {point.name}
          {approach ? ` の ${mm(approach)} mm 手前` : ''}
        </span>
      </Html>
    </>
  );
}
