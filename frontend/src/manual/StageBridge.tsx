// マニュアルの再生画面の内側。親のプレーヤー（player.ts）から受けた操作を、実際の画面のボタンや欄に伝える。
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { Box3, BoxGeometry, CylinderGeometry, Vector3, type BufferGeometry, type Camera, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { playbackEnd } from '../app/commands';
import { checkPending, useCheck } from '../app/reviewCheck';
import type { CameraView } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import type { ImportedPart } from '../importers/loadModel';
import { useAi } from '../store/aiStore';
import { useCadTransfer } from '../store/cadTransferStore';
import { useCompare } from '../store/compareStore';
import { useDocument } from '../store/documentStore';
import { clearNotices } from '../ui/feedback';
import { useUi } from '../store/uiStore';
import { refreshContacts, useContacts } from '../viewport/assembly';
import { applyPoses, cameraApi } from '../viewport/controllers';
import { dockState } from '../viewport/dock';
import { focusBox, meshBoxes } from '../viewport/focus';
import { GHOST } from '../viewport/partDrop';
import { computeSafeInsets, dockInsets } from '../viewport/placement';
import { baseGroups } from '../viewport/registry';
import type { StageApi, StageCad, StageItem, StageRect, StageShape, StageSnapshot, Target } from './types';

/** 始まりの画面として覚えておく store。どれも書き換えずに置き換える作りのため、参照を持つだけで戻せる。 */
const STORES = { doc: useDocument, ui: useUi, ai: useAi, compare: useCompare, cad: useCadTransfer, check: useCheck, contacts: useContacts, assets: useAssets };
type Saved = { stores: Record<keyof typeof STORES, object>; camera: CameraView | null };

const initial = Object.fromEntries(Object.entries(STORES).map(([k, s]) => [k, s.getState()])) as Saved['stores'];
const put = (stores: Partial<Saved['stores']>) => {
  for (const [k, v] of Object.entries(stores)) (STORES[k as keyof typeof STORES] as { setState: (s: object) => void }).setState(v);
};

const findNode = (name: string) => useDocument.getState().doc.nodes.find((n) => n.name === name);

const shown = (el: HTMLElement) => {
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0;
};

function element(t: Target): HTMLElement | null {
  if (!('css' in t)) return null;
  const all = [...document.querySelectorAll<HTMLElement>(t.css)].filter(shown);
  const { text } = t;
  if (text === undefined) return all[0] ?? null;
  return all.find((el) => el.textContent?.trim() === text) ?? all.find((el) => el.textContent?.includes(text)) ?? null;
}

const usable = (el: HTMLElement) => !(el as HTMLButtonElement).disabled && el.getAttribute('aria-disabled') !== 'true';

/** 一覧の外に隠れていれば、見えるところまで送る。端に寄せるとカーソルや次の欄が切れるため、真ん中に出す。 */
function reveal(el: HTMLElement): StageRect {
  const list = el.closest<HTMLElement>('.thin-scroll');
  if (list) {
    const [e, l] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
    if (e.top < l.top || e.bottom > l.bottom) el.scrollIntoView({ block: e.height < l.height ? 'center' : 'start' });
  }
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
}

/** 3Dを見せている範囲（パネルやツールの帯を除く）。 */
function viewArea(): StageRect {
  const i = computeSafeInsets(dockState());
  return { x: i.left, y: i.top, w: innerWidth - i.left - i.right, h: innerHeight - i.top - i.bottom };
}

function partRect(name: string, camera: Camera): StageRect | null {
  const node = findNode(name);
  const group = node && baseGroups.get(node.id);
  if (!group) return null;
  applyPoses(useUi.getState().time);
  const { box } = focusBox(meshBoxes(group));
  return box.isEmpty() ? null : boxRect(box, camera);
}

/** 装置全体の座標の点が、画面のどこに映るか。 */
function project(p: Vector3, camera: Camera) {
  const v = p.clone().project(camera);
  return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
}

/** 3Dの範囲が映る、画面の範囲。パネルに隠れる分は除く。 */
function boxRect(box: Box3, camera: Camera): StageRect | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const p = project(new Vector3(x, y, z), camera);
        xs.push(p.x);
        ys.push(p.y);
      }
  const area = viewArea();
  const [x, y] = [Math.max(area.x, Math.min(...xs)), Math.max(area.y, Math.min(...ys))];
  const [right, bottom] = [Math.min(area.x + area.w, Math.max(...xs)), Math.min(area.y + area.h, Math.max(...ys))];
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}

const CONTROLS = 'button, input, textarea, select, a, label, [role="option"], [role="menuitem"], [role="treeitem"], [role="radio"], [role="tab"], [role="combobox"], [role="slider"]';
/** 縦横の軸を示す印（描画の中に出るため、画面の部品としては見つからない）の半径と中心。ViewportPanel の GizmoHelper と同じ位置 */
const AXES = { r: 46, right: 49, bottom: 104 };

/** ボタンや欄に、今見えている文字と状態。「コピー」と「コピーしました」のように、重ねて入れ替える文字も見分ける。 */
function appearance(el: Element) {
  const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let text = (el as HTMLInputElement).value ?? '';
  while (texts.nextNode()) if (texts.currentNode.parentElement?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) text += texts.currentNode.textContent;
  const states = ['aria-checked', 'aria-selected', 'aria-pressed', 'aria-expanded', 'data-state'].flatMap((a) => (el.hasAttribute(a) ? `${a}=${el.getAttribute(a)}` : []));
  if ((el as HTMLInputElement).checked) states.push('checked');
  if ((el as HTMLButtonElement).disabled) states.push('disabled');
  return { text, state: states.join(' ') };
}

/** 出ているボタン・欄・文字の範囲。スクロールで隠れた分や、折りたたんだ中は除く。 */
function visibleItems(): StageItem[] {
  const items: StageItem[] = [];
  const add = (el: Element, r: DOMRect, clip: DOMRect, name: string, state = '') => {
    const [x, y] = [Math.max(r.x, clip.x), Math.max(r.y, clip.y)];
    const [w, h] = [Math.min(r.right, clip.right) - x, Math.min(r.bottom, clip.bottom) - y];
    if (w > 2 && h > 2) items.push({ x, y, w, h, state, name: (name || el.getAttribute('aria-label') || el.getAttribute('data-testid') || el.tagName).trim().slice(0, 40) });
  };
  const range = document.createRange();
  const walk = (el: Element, clip: DOMRect) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0' || el.tagName === 'CANVAS') return;
    const r = el.getBoundingClientRect();
    if (el.matches(CONTROLS)) {
      const { text, state } = appearance(el);
      return add(el, r, clip, text, state);
    }
    if (el instanceof SVGElement) return r.width < 80 && r.height < 80 ? add(el, r, clip, '') : undefined;
    let inner = cs.position === 'fixed' ? new DOMRect(0, 0, innerWidth, innerHeight) : clip;
    if (cs.overflow !== 'visible') {
      const [x, y] = [Math.max(r.x, inner.x), Math.max(r.y, inner.y)];
      inner = new DOMRect(x, y, Math.min(r.right, inner.right) - x, Math.min(r.bottom, inner.bottom) - y);
      if (inner.width <= 0 || inner.height <= 0) return;
    }
    if (el.matches(POPUPS)) add(el, r, clip, '');
    for (const child of el.childNodes) {
      if (child instanceof Element) walk(child, inner);
      else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
        range.selectNodeContents(child);
        add(el, range.getBoundingClientRect(), inner, child.textContent);
      }
    }
  };
  walk(document.body, new DOMRect(0, 0, innerWidth, innerHeight));
  if (useDocument.getState().doc.nodes.length && !useUi.getState().presentation && useUi.getState().mode !== 'compare') {
    const i = dockInsets(dockState());
    items.push({ x: innerWidth - i.right - AXES.right - AXES.r, y: innerHeight - i.bottom - AXES.bottom - AXES.r, w: 2 * AXES.r, h: 2 * AXES.r, state: '', name: '軸の向き' });
  }
  return items;
}

function shapeGeometry({ size: [w, d, h], offset: [x, y, z] = [0, 0, 0], round }: StageShape): BufferGeometry {
  let g: BufferGeometry;
  if (round) {
    const [length, a, b] = round === 'x' ? [w, d, h] : round === 'y' ? [d, w, h] : [h, w, d];
    g = new CylinderGeometry(a / 2, a / 2, length, 32);
    if (round === 'x') g.rotateZ(Math.PI / 2);
    if (round === 'z') g.rotateX(Math.PI / 2);
    if (a !== b) g.scale(...((round === 'x' ? [1, 1, b / a] : round === 'y' ? [1, 1, b / a] : [1, b / a, 1]) as [number, number, number]));
  } else g = new BoxGeometry(w, d, h);
  return g.translate(x, y, z + h / 2);
}

function cadAssets(cad: StageCad | undefined) {
  if (!cad) return {};
  const flat = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] };
  const children: ImportedPart[] = cad.parts.map((p) => ({
    path: p.path,
    name: p.name,
    transform: { ...flat, position: p.position },
    meshes: p.shapes.map((s) => ({ geometry: shapeGeometry(s), color: s.color ?? p.color })),
    color: p.color,
    children: [],
  }));
  const root: ImportedPart = { path: '0', name: cad.name, transform: flat, meshes: [], children };
  const parts = new Map([root, ...children].map((p) => [p.path, p]));
  return { [cad.file]: { status: 'ready' as const, model: { root, parts, partCount: children.length, triangleCount: 0 } } };
}

function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true }));

const POPUPS = '[role="menu"], [role="listbox"], .fui-PopoverSurface';
function closePopups() {
  for (const el of document.querySelectorAll(POPUPS)) flushSync(() => void key(el, 'Escape'));
}

function createApi(camera: Camera, scene: Scene, gl: WebGLRenderer): StageApi {
  const render = gl.render;
  /** つかんでいる部品 */
  let held: { from: Element; dataTransfer: DataTransfer } | null = null;
  /** パネルを作り直させ、入力途中の内容が残らないようにしてから、覚えた画面にする。 */
  const show = (stores: Partial<Saved['stores']>) => {
    closePopups();
    clearNotices();
    flushSync(() => put(initial));
    flushSync(() => put(stores));
  };
  return {
    load: (start) => {
      show({
        ui: { ...useUi.getInitialState(), mode: start.mode, loop: false },
        assets: { entries: cadAssets(start.cad) },
      });
      flushSync(() => useDocument.getState().load(start.doc, { filePath: null, workspaceId: 'manual-stage', markSaved: true }));
      useDocument.setState({ save: { status: 'idle' } });
    },
    resetView: () => {
      cameraApi.preset('iso', false);
      refreshContacts();
    },
    draw: (on) => {
      if (on) return void (gl.render = render);
      gl.render = (s, c) => {
        // 撮影（同じ装置を別のカメラで描く）と、画面に出さない下ごしらえは、いつもどおり描く
        if (gl.getRenderTarget() || (s === scene && c !== camera)) return render.call(gl, s, c);
        s.updateMatrixWorld();
        c.updateMatrixWorld();
      };
    },
    // 調べている途中の干渉の確認は、戻したときに続きがなく終わらなくなるため、調べる前の状態にして調べ直させる
    snapshot: () => ({ stores: { ...Object.fromEntries(Object.entries(STORES).map(([k, s]) => [k, s.getState()])), ...(useCheck.getState().runningKey ? { check: initial.check } : {}) }, camera: cameraApi.get() }) as unknown as StageSnapshot,
    restore: (s) => {
      const saved = s as unknown as Saved;
      show(saved.stores);
      if (saved.camera) cameraApi.set(saved.camera, false);
      refreshContacts();
    },
    rect: (t) => {
      if ('part' in t) return partRect(t.part, camera);
      const el = element(t);
      return el && usable(el) ? reveal(el) : null;
    },
    spot: (at) => project(new Vector3(...at), camera),
    press: (t, { right, ctrl }) => {
      if ('part' in t) {
        const node = findNode(t.part);
        if (node) flushSync(() => useUi.getState().select([node.id], { additive: ctrl }));
        return;
      }
      const el = element(t);
      if (!el) return;
      const r = el.getBoundingClientRect();
      const init = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, ctrlKey: !!ctrl };
      flushSync(() => void el.dispatchEvent(new MouseEvent(right ? 'contextmenu' : 'click', { ...init, button: right ? 2 : 0 })));
    },
    type: (t, text) => {
      const el = element(t);
      if (el) flushSync(() => setValue(el as HTMLInputElement, text));
    },
    enter: (t) => {
      const el = element(t);
      if (el) flushSync(() => void key(el, 'Enter'));
    },
    drag: async (from, to) => {
      const [a, b] = [element(from), element(to)];
      if (!a || !b) return;
      const dataTransfer = new DataTransfer();
      const r = b.getBoundingClientRect();
      const send = (el: Element, type: string) =>
        flushSync(() => void el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: r.x + r.width / 2, clientY: r.y + r.height * 0.7 })));
      send(a, 'dragstart');
      send(b, 'dragover');
      // 落とす先は dragover の次の描画で決まる（React が dragover をまとめて反映するため）
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      send(b, 'drop');
    },
    pick: (t) => {
      const from = element(t);
      if (!from) return;
      held = { from, dataTransfer: new DataTransfer() };
      flushSync(() => void from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: held!.dataTransfer })));
    },
    landing: ([x, y, z]) => {
      const ghost = scene.getObjectByName(GHOST);
      if (!ghost) return null;
      const box = meshBoxes(ghost).reduce((all, b) => all.union(b), new Box3());
      const [center, size] = [new Vector3(x, y, z), box.getSize(new Vector3())];
      const rect = boxRect(new Box3().setFromCenterAndSize(center.clone().setZ(z + size.z / 2), size), camera);
      return rect && { at: project(center, camera), rect };
    },
    carry: ({ x, y }, drop) => {
      const view = document.querySelector('[data-testid="viewport"]');
      if (!held || !view) return;
      const { from, dataTransfer } = held;
      const send = (el: Element, type: string) => flushSync(() => void el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: x, clientY: y })));
      // 一覧の上を通る間は、本物のドラッグと同じく置く場所を出さない
      const area = viewArea();
      if (x < area.x || y < area.y) return;
      send(view, 'dragover');
      if (!drop) return;
      send(view, 'drop');
      send(from, 'dragend');
      held = null;
    },
    escape: closePopups,
    camera: () => cameraApi.get(),
    setCamera: (v) => cameraApi.set(v, false),
    // OrbitControls の平行移動と同じ計算。カーソルの下にあるものが、カーソルに付いて動く
    panned: (v, x, y) => {
      const [position, target] = [new Vector3(...v.position), new Vector3(...v.target)];
      const forward = target.clone().sub(position);
      const mm = (2 * forward.length() * Math.tan(((camera as PerspectiveCamera).fov * Math.PI) / 360)) / innerHeight;
      const right = forward.clone().cross(camera.up).normalize();
      const up = right.clone().cross(forward).normalize();
      const move = right.multiplyScalar(-x * mm).add(up.multiplyScalar(y * mm));
      return { ...v, position: position.add(move).toArray(), target: target.add(move).toArray() };
    },
    viewArea,
    ui: visibleItems,
    checking: () => checkPending(useUi.getState().mode === 'review'),
    parts: () => {
      applyPoses(useUi.getState().time);
      return useDocument.getState().doc.nodes.flatMap((n) => {
        const group = baseGroups.get(n.id);
        const box = group && focusBox(meshBoxes(group)).box;
        return (box && !box.isEmpty() && boxRect(box, camera)) || [];
      });
    },
    tidy: () => flushSync(clearNotices),
    cycle: playbackEnd,
    setTime: (t) => flushSync(() => useUi.getState().setTime(t)),
    doc: () => useDocument.getState().doc,
  };
}

export function ManualStageBridge() {
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  // 視点の操作（CameraBridge）は、操作用の部品ができてから使えるようになる
  const ready = useThree((s) => !!s.controls);
  useEffect(() => {
    if (!ready) return;
    window.__manualStage = createApi(camera, scene, gl);
    return () => void delete window.__manualStage;
  }, [camera, scene, gl, ready]);
  return null;
}
