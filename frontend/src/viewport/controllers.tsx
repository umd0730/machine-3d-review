// 毎フレームの処理：再生時刻の進行、動作変位の反映、選択枠、視点の移動。
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Box3, Box3Helper, Color, Group, PerspectiveCamera, Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { linkPose } from '../domain/linkage';
import { motionMatrix, ownMotion, type PoseIndex } from '../domain/pose';
import { nodeMap } from '../domain/tree';
import type { CameraView, SceneNode, Vec3 } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { useDockState } from './dock';
import { focusBox, meshBoxes } from './focus';
import { computeSafeInsets, computeViewOffset } from './placement';
import { baseGroups, linkGroups, motionFrames, sceneRoot } from './registry';

/** 再生中は時刻を進める。繰り返しがオフなら最後で止める。 */
export function advancePlayback(dt: number, cycle: number) {
  const ui = useUi.getState();
  if (!ui.playing) return;
  if (cycle <= 0) {
    ui.setPlaying(false);
    return;
  }
  let t = ui.time + Math.min(dt, 0.1) * ui.speed;
  if (t >= cycle) {
    if (ui.loop) t = t % cycle;
    else {
      t = cycle;
      ui.setPlaying(false);
    }
  }
  ui.setTime(t);
}

export function PlaybackDriver() {
  useFrame((_, dt) => advancePlayback(dt, useDocument.getState().schedule.cycleTime));
  return null;
}

/** 3D 上の部品を、時刻 t の姿勢にする。 */
export function applyPoses(t: number) {
  const { doc, poseIndex } = useDocument.getState();
  poseGroups(doc.nodes, poseIndex, t, motionFrames, linkGroups);
}

/** 部品ごとの「子が付く座標系」frames と、部品の中で動く部分 linked を、時刻 t の姿勢にする。 */
export function poseGroups(nodeList: SceneNode[], index: PoseIndex, t: number, frames: Map<string, Group>, linked: Map<string, Group[]>) {
  const nodes = nodeMap(nodeList);
  for (const [id, g] of frames) {
    motionMatrix(nodes, id, index, t, g.matrix);
    g.matrixWorldNeedsUpdate = true;
  }
  for (const [id, groups] of linked) {
    const node = nodes.get(id);
    const links = node && linkPose(node, ownMotion(id, index, t))?.links;
    links?.forEach((m, i) => {
      if (!groups[i]) return;
      groups[i].matrix.copy(m);
      groups[i].matrixWorldNeedsUpdate = true;
    });
  }
}

/** 各部品の動作変位を、現在の再生時刻で更新する。 */
export function PoseUpdater() {
  useFrame(() => applyPoses(useUi.getState().time), -1);
  return null;
}

/** 選択中の部品を枠で囲む（動作中も追従）。 */
export function SelectionBoxes() {
  const selection = useUi((s) => s.selection);
  const accent = useUi((s) => (s.theme === 'dark' ? '#4f8cff' : '#0f6cbd'));
  const group = useRef<Group>(null);
  const helpers = useMemo(() => selection.map(() => new Box3Helper(new Box3(), new Color(accent))), [selection, accent]);
  useEffect(() => () => helpers.forEach((h) => h.dispose()), [helpers]);
  useFrame(() => {
    selection.forEach((id, i) => {
      const g = baseGroups.get(id);
      const h = helpers[i];
      if (!h) return;
      // 「元に戻す」でなくなった部品の枠を残さない
      if (!g) {
        h.visible = false;
        return;
      }
      h.box.setFromObject(g, true);
      h.visible = !h.box.isEmpty();
      if (h.box.isEmpty()) return;
      // 形状のないグループなどでも見えるよう、最小サイズを確保する
      const size = h.box.getSize(new Vector3());
      if (Math.max(size.x, size.y, size.z) < 20) h.box.expandByScalar(15);
    });
  });
  return (
    <group ref={group}>
      {helpers.map((h, i) => (
        <primitive key={i} object={h} />
      ))}
    </group>
  );
}

// ---- 視点 ----

interface CameraAnim {
  fromPos: Vector3;
  toPos: Vector3;
  fromTarget: Vector3;
  toTarget: Vector3;
  start: number;
  duration: number;
}

/** 通常の装置で視点を離せる距離（mm）。 */
export const MAX_DISTANCE = 40_000;

export type ViewName = 'iso' | 'front' | 'top' | 'right';

export const VIEW_DIRS: Record<ViewName, Vec3> = { iso: [1, -1.1, 0.85], front: [0, -1, 0.0001], top: [0, -0.0001, 1], right: [1, 0, 0.0001] };

export const cameraApi = {
  get: (): CameraView | null => null,
  set: (_v: CameraView, _animate = true): void => {},
  /** 視点を合わせる。極端に離れていて範囲から外した形状の数と、映した範囲の大きさ（mm）を返す */
  fit: (_ids?: string[], _animate = true): { ignored: number; size: Vec3 } => ({ ignored: 0, size: [0, 0, 0] }),
  preset: (_name: ViewName, _animate = true): void => {},
  /** 視点を動かさずに、対象が収まる視点だけを求める。view が null なら今の向きを使う */
  frame: (_view: ViewName | null, _ids?: string[]): CameraView | null => null,
};

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function CameraBridge() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const { width, height } = useThree((s) => s.size);
  const dock = useDockState();

  // 保存視点と操作の回転中心を動かさず、投影の中心を作業領域に合わせる。
  useLayoutEffect(() => {
    if (!width || !height) return;
    if (dock.presentation) {
      camera.clearViewOffset();
      return;
    }
    const o = computeViewOffset(width, height, computeSafeInsets(dock));
    camera.setViewOffset(o.fullWidth, o.fullHeight, o.x, o.y, width, height);
  }, [camera, width, height, dock]);

  const controls = useThree((s) => s.controls) as unknown as OrbitControlsImpl | null;
  const anim = useRef<CameraAnim | null>(null);
  const initialized = useRef(false);

  useEffect(() => {
    if (!controls) return;
    const r = (v: number) => Math.round(v);
    const toVec = (v: Vector3): Vec3 => [r(v.x), r(v.y), r(v.z)];
    const moveTo = (pos: Vector3, target: Vector3, animate: boolean) => {
      // 大きなモデルでも、全体が見える距離まで離れられるようにする
      controls.maxDistance = Math.max(controls.maxDistance, pos.distanceTo(target) * 4);
      if (!animate || reducedMotion()) {
        anim.current = null;
        camera.position.copy(pos);
        controls.target.copy(target);
        controls.update();
        return;
      }
      anim.current = {
        fromPos: camera.position.clone(),
        toPos: pos,
        fromTarget: controls.target.clone(),
        toTarget: target,
        start: performance.now(),
        duration: 450,
      };
    };
    const bounds = (ids?: string[]) => {
      const roots = ids?.length ? ids.map((id) => baseGroups.get(id)) : [sceneRoot.current];
      const res = focusBox(roots.flatMap((r) => (r ? meshBoxes(r) : [])));
      if (res.box.isEmpty()) res.box.set(new Vector3(-500, -500, 0), new Vector3(500, 500, 1000));
      return res;
    };
    const frameDir = (dir: Vector3, ids?: string[]) => {
      const { box, ignored } = bounds(ids);
      const center = box.getCenter(new Vector3());
      const size = box.getSize(new Vector3()).length() / 2;
      const fov = (camera.fov * Math.PI) / 180;
      const dist = (size / Math.sin(fov / 2)) * (ids ? 0.94 : 1.12);
      // 全体表示時は上部のツールバーと下部のタイムラインを避けて見通せるよう少し余裕を持たせる
      const target = ids ? center : center.clone().add(new Vector3(0, 0, -size * 0.08));
      return { position: target.clone().add(dir.clone().normalize().multiplyScalar(dist)), target, ignored, size: toVec(box.getSize(new Vector3())) };
    };
    const fitDir = (dir: Vector3, ids?: string[], animate = true) => {
      const { position, target, ignored, size } = frameDir(dir, ids);
      moveTo(position, target, animate);
      return { ignored, size };
    };
    const currentDir = () => {
      const dir = camera.position.clone().sub(controls.target);
      return dir.lengthSq() > 0 ? dir : new Vector3(1, -1, 0.8);
    };
    cameraApi.get = () => ({ position: toVec(camera.position), target: toVec(controls.target) });
    cameraApi.set = (v, animate = true) => moveTo(new Vector3(...v.position), new Vector3(...v.target), animate);
    cameraApi.fit = (ids, animate = true) => fitDir(currentDir(), ids, animate);
    cameraApi.preset = (name, animate = true) => {
      fitDir(new Vector3(...VIEW_DIRS[name]), undefined, animate);
    };
    cameraApi.frame = (view, ids) => {
      const { position, target } = frameDir(view ? new Vector3(...VIEW_DIRS[view]) : currentDir(), ids);
      return { position: toVec(position), target: toVec(target) };
    };
    if (!initialized.current) {
      initialized.current = true;
      // 初回マウント時、SwiftShader 環境でも確実に全体フレーミングが完了するようフレーム後に即時適用する
      requestAnimationFrame(() => fitDir(new Vector3(...VIEW_DIRS.iso), undefined, false));
    }
  }, [camera, controls]);

  useFrame(({ camera }) => {
    if (!controls || !(camera instanceof PerspectiveCamera)) return;
    // 遠くから見るときは描画範囲も広げる。通常の距離では near 5・far 200000 のまま
    const d = camera.position.distanceTo(controls.target);
    const near = Math.max(5, d / 8000);
    const far = Math.max(200_000, d * 10);
    if (Math.abs(camera.near - near) > near * 0.05 || Math.abs(camera.far - far) > far * 0.05) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  });

  useFrame(() => {
    const a = anim.current;
    if (!a || !controls) return;
    const k = Math.min(1, (performance.now() - a.start) / a.duration);
    const e = 1 - Math.pow(1 - k, 3);
    camera.position.lerpVectors(a.fromPos, a.toPos, e);
    controls.target.lerpVectors(a.fromTarget, a.toTarget, e);
    controls.update();
    if (k >= 1) anim.current = null;
  });
  return null;
}
