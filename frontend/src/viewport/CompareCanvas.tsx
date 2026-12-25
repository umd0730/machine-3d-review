// 案を並べて映す 3D 表示。1つの Canvas を枠ごとに区切って描き、読み込んだ CAD の形状を案の間で共有する。
// 動きがないときは描画しない（frameloop="demand"）。
import { Canvas, createPortal, useFrame, useThree } from '@react-three/fiber';
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Box3, MathUtils, Matrix4, MOUSE, PCFShadowMap, PerspectiveCamera, Scene, Vector3, type Group } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Solid } from '../domain/interference';
import { linkPose } from '../domain/linkage';
import type { ProposalContent, SceneNode, Vec3 } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { useCompare, type ComparedProposal } from '../store/compareStore';
import { useUi } from '../store/uiStore';
import { warnOnContextLost } from './contextLost';
import { advancePlayback, MAX_DISTANCE, poseGroups, VIEW_DIRS, type ViewName } from './controllers';
import { focusBox, meshBoxes } from './focus';
import { LinkShape, MovingShape, StaticShape } from './shapes';
import { solidsIn } from './solids';
import { Stage } from './Stage';

/** 案ごとの 3D を映す枠。画面側（ComparePanel）が登録する。 */
export const paneElements = new Map<string, HTMLElement>();

export const compareView = {
  /** 全体を映す。name を省くと今の向きのまま合わせる */
  fit: (_name?: ViewName): void => {},
};

export type Tint = 'added' | 'changed';
const TINT: Record<Tint, string> = { added: '#34d399', changed: '#f59e0b' };

/** 枠の短い方の画角（度）。 */
const FOV = 35;

interface Pane {
  scene: Scene;
  camera: PerspectiveCamera;
  target: Vector3; // 注視点。controls を作り直しても残す
  bases: Map<string, Group>;
  frames: Map<string, Group>;
  links: Map<string, Group[]>; // 部品の中で個別に動く部分（ロボットのアームなど）
  root: Group | null;
  controls: OrbitControls | null;
}

// 案ごとの表示。毎フレームの描画で直接書き換えるため、React の外に置く。視点は比較画面を開き直しても残る
const panes = new Map<string, Pane>();
function paneOf(id: string): Pane {
  let p = panes.get(id);
  if (!p) panes.set(id, (p = { scene: new Scene(), camera: new PerspectiveCamera(FOV, 1, 5, 200_000), target: new Vector3(), bases: new Map(), frames: new Map(), links: new Map(), root: null, controls: null }));
  return p;
}

/** 案の3Dから、干渉確認に使う形状を取り出す。まだ描き終えていない部品があれば null。 */
export function compareSolids(id: string, nodes: SceneNode[]): ((nodeId: string) => Solid[]) | null {
  const p = panes.get(id);
  if (!p?.root || nodes.some((n) => !p.bases.has(n.id) || !p.frames.has(n.id))) return null;
  return (nodeId) => solidsIn(nodeId, p.bases.get(nodeId), p.frames.get(nodeId));
}

// 部品の配列が置き換わったかを、React の依存として比べられる値にする
const identities = new WeakMap<object, number>();
let lastIdentity = 0;
function identity(o: object): number {
  let id = identities.get(o);
  if (!id) identities.set(o, (id = ++lastIdentity));
  return id;
}

type Children = Map<string | null, SceneNode[]>;
const NONE: SceneNode[] = [];
const REST = new Matrix4();

const PartView = memo(function PartView({ node, index, tints, pane }: { node: SceneNode; index: Children; tints: Map<string, Tint> | null; pane: Pane }) {
  const base = useRef<Group>(null);
  const motion = useRef<Group>(null);
  const parts = useRef<Group[]>([]);
  const linkCount = linkPose(node, REST)?.links.length ?? 0;
  const { bases, frames, links } = pane;
  useLayoutEffect(() => {
    const list = parts.current;
    list.length = linkCount;
    if (!linkCount) return;
    links.set(node.id, list);
    return () => {
      if (links.get(node.id) === list) links.delete(node.id);
    };
  }, [links, node.id, linkCount]);
  useLayoutEffect(() => {
    const [b, m] = [base.current!, motion.current!];
    bases.set(node.id, b);
    frames.set(node.id, m);
    return () => {
      if (bases.get(node.id) === b) bases.delete(node.id);
      if (frames.get(node.id) === m) frames.delete(node.id);
    };
  }, [bases, frames, node.id]);
  const tint = tints?.get(node.id);
  const shown = useMemo(() => (tint ? { ...node, color: TINT[tint] } : node), [node, tint]);
  const [rx, ry, rz] = node.transform.rotation;
  return (
    <group ref={base} userData={{ baseOf: node.id }} position={node.transform.position} rotation={[MathUtils.degToRad(rx), MathUtils.degToRad(ry), MathUtils.degToRad(rz)]} visible={node.visible}>
      <StaticShape node={shown} />
      {Array.from({ length: linkCount }, (_, i) => (
        <group
          key={i}
          userData={{ link: i }}
          ref={(g) => {
            if (g) parts.current[i] = g;
          }}
          matrixAutoUpdate={false}
        >
          <LinkShape node={shown} index={i} />
        </group>
      ))}
      <group ref={motion} userData={{ motionOf: node.id }} matrixAutoUpdate={false}>
        <MovingShape node={shown} />
        {(index.get(node.id) ?? NONE).map((c) => (
          <PartView key={c.id} node={c} index={index} tints={tints} pane={pane} />
        ))}
      </group>
    </group>
  );
});

function Parts({ id, nodes, tints }: { id: string; nodes: ProposalContent['nodes']; tints: Map<string, Tint> | null }) {
  const index = useMemo(() => {
    const m: Children = new Map();
    for (const n of nodes) {
      const list = m.get(n.parentId);
      if (list) list.push(n);
      else m.set(n.parentId, [n]);
    }
    return m;
  }, [nodes]);
  return (
    <group
      ref={(g) => {
        paneOf(id).root = g;
      }}
    >
      {(index.get(null) ?? NONE).map((n) => (
        <PartView key={n.id} node={n} index={index} tints={tints} pane={paneOf(id)} />
      ))}
    </group>
  );
}

function poseAt(pane: Pane, item: ComparedProposal, t: number) {
  // 先に終わる案は、最も長い案が終わるまで最後の姿勢で待たせる
  poseGroups(item.content.nodes, item.poseIndex, Math.min(t, item.schedule.cycleTime), pane.frames, pane.links);
}

function Panes({ items, tints }: { items: ComparedProposal[]; tints: Map<string, Map<string, Tint>> }) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const dark = useUi((s) => s.theme === 'dark');
  const key = items.map((i) => i.proposal.id).join();

  // 取込CADを読み終えたら、大きさと視点を求め直す
  const assetState = useAssets((s) => items.flatMap((i) => i.content.nodes.map((n) => ('assetFile' in n.params ? s.entries[n.params.assetFile]?.status : ''))).join(''));
  const contentKey = items.map((i) => identity(i.content.nodes)).join();

  useEffect(() => {
    const shown = key.split(',').map((id) => ({ id, pane: paneOf(id) }));
    let syncing = false;
    const follow = (from: Pane) => {
      if (!syncing) {
        syncing = true;
        for (const { pane: p } of shown) {
          if (p === from || !p.controls || !from.controls) continue;
          p.controls.maxDistance = from.controls.maxDistance;
          p.camera.position.copy(from.camera.position);
          p.controls.target.copy(from.controls.target);
          p.controls.update();
        }
        syncing = false;
      }
      invalidate();
    };
    for (const { id, pane: p } of shown) {
      const el = paneElements.get(id);
      if (!el) continue;
      const c = new OrbitControls(p.camera, el);
      c.target = p.target;
      c.minDistance = 50;
      c.maxDistance = MAX_DISTANCE;
      c.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.PAN };
      c.addEventListener('change', () => follow(p));
      p.controls = c;
    }

    const fitTo = (targets: Pane[], box: Box3, dir: Vector3) => {
      const b = box.isEmpty() ? new Box3(new Vector3(-500, -500, 0), new Vector3(500, 500, 1000)) : box;
      const target = b.getCenter(new Vector3());
      const radius = b.getSize(new Vector3()).length() / 2;
      for (const p of targets) {
        const dist = (radius / Math.sin(MathUtils.degToRad(FOV / 2))) * 1.02;
        if (!p.controls) continue;
        p.controls.maxDistance = Math.max(MAX_DISTANCE, dist * 4);
        p.camera.position.copy(target).addScaledVector(dir.clone().normalize(), dist);
        p.controls.target.copy(target);
        syncing = true;
        p.controls.update();
        syncing = false;
      }
    };
    compareView.fit = (name) => {
      const all = shown.map((x) => x.pane);
      const boxes = all.map((p) => (p.root ? focusBox(meshBoxes(p.root, true)).box : new Box3()));
      const first = all[0];
      if (!first) return;
      const d = first.controls ? first.camera.position.clone().sub(first.controls.target) : new Vector3();
      // 同じ縮尺で映し、装置の大きさの違いも見比べられるようにする
      fitTo(all, boxes.reduce((a, b) => a.union(b), new Box3()), name || d.lengthSq() < 1 ? new Vector3(...VIEW_DIRS[name ?? 'iso']) : d);
      invalidate();
    };
    return () => {
      compareView.fit = () => {};
      for (const { pane: p } of shown) {
        p.controls?.dispose();
        p.controls = null;
      }
    };
  }, [key, invalidate]);

  // 装置の大きさを、動作前（0 秒）の姿勢で求める
  useEffect(() => {
    for (const item of items) {
      const pane = paneOf(item.proposal.id);
      if (!pane.root) continue;
      poseAt(pane, item, 0);
      const { box } = focusBox(meshBoxes(pane.root, true));
      useCompare.getState().setSize(item.proposal.id, box.isEmpty() ? null : (box.getSize(new Vector3()).toArray().map(Math.round) as Vec3));
    }
    compareView.fit();
    // 名前やメモの変更では求め直さない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, assetState, contentKey]);

  useEffect(() => useUi.subscribe(() => invalidate()), [invalidate]);
  useEffect(() => {
    // 枠の位置と大きさは CSS で決まるため、変わったら描き直す
    const ro = new ResizeObserver(() => invalidate());
    const els = key.split(',').map((id) => paneElements.get(id)).filter((e) => !!e);
    els.forEach((e) => ro.observe(e));
    return () => ro.disconnect();
  }, [key, invalidate]);

  useFrame((_, dt) => {
    advancePlayback(dt, Math.max(0, ...items.map((i) => i.schedule.cycleTime)));
    const t = useUi.getState().time;
    const canvas = gl.domElement.getBoundingClientRect();
    gl.setScissorTest(false);
    gl.setClearColor(0, 0);
    gl.clear();
    gl.setScissorTest(true);
    for (const item of items) {
      const el = paneElements.get(item.proposal.id);
      const pane = paneOf(item.proposal.id);
      if (!el || !pane.controls) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      poseAt(pane, item, t);
      const d = pane.camera.position.distanceTo(pane.controls.target);
      pane.camera.near = Math.max(5, d / 8000);
      pane.camera.far = Math.max(200_000, d * 10);
      // 縦長の枠では縦の画角を広げ、枠の幅が変わっても左右が切れないようにする
      pane.camera.aspect = r.width / r.height;
      pane.camera.fov = 2 * MathUtils.radToDeg(Math.atan(Math.tan(MathUtils.degToRad(FOV / 2)) / Math.min(1, pane.camera.aspect)));
      pane.camera.updateProjectionMatrix();
      gl.setViewport(r.left - canvas.left, canvas.bottom - r.bottom, r.width, r.height);
      gl.setScissor(r.left - canvas.left, canvas.bottom - r.bottom, r.width, r.height);
      gl.render(pane.scene, pane.camera);
    }
  }, 1);

  return items.map((item) => {
    const pane = paneOf(item.proposal.id);
    return (
      <group key={item.proposal.id}>
        {createPortal(
          <>
            <Stage dark={dark} shadowMapSize={1024} />
            <Parts id={item.proposal.id} nodes={item.content.nodes} tints={tints.get(item.proposal.id) ?? null} />
          </>,
          pane.scene,
          { camera: pane.camera },
        )}
      </group>
    );
  });
}

export function CompareCanvas({ items, tints }: { items: ComparedProposal[]; tints: Map<string, Map<string, Tint>> }) {
  return (
    <Canvas
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
      frameloop="demand"
      shadows={{ type: PCFShadowMap }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      onCreated={({ gl }) => warnOnContextLost(gl)}
    >
      <Panes items={items} tints={tints} />
    </Canvas>
  );
}
