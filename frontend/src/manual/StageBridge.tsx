// マニュアルの再生画面の内側。親のプレーヤー（player.ts）から受けた操作を、実際の画面のボタンや欄に伝える。
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { BoxGeometry, CylinderGeometry, Vector3, type BufferGeometry, type Camera } from 'three';
import { useCheck } from '../app/reviewCheck';
import type { CameraView } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import type { ImportedPart } from '../importers/loadModel';
import { useAi } from '../store/aiStore';
import { useCadTransfer } from '../store/cadTransferStore';
import { useCompare } from '../store/compareStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { refreshContacts, useContacts } from '../viewport/assembly';
import { applyPoses, cameraApi } from '../viewport/controllers';
import { dockState } from '../viewport/dock';
import { focusBox, meshBoxes } from '../viewport/focus';
import { computeSafeInsets } from '../viewport/placement';
import { baseGroups } from '../viewport/registry';
import type { StageApi, StageCad, StageRect, StageShape, StageSnapshot, Target } from './types';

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

/** 一覧の外に隠れていれば、見えるところまで送る。 */
function reveal(el: HTMLElement): StageRect {
  const list = el.closest<HTMLElement>('.thin-scroll');
  if (list) {
    const [e, l] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
    if (e.top < l.top || e.bottom > l.bottom) el.scrollIntoView({ block: 'nearest' });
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
  if (box.isEmpty()) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const v = new Vector3(x, y, z).project(camera);
        xs.push(((v.x + 1) / 2) * innerWidth);
        ys.push(((1 - v.y) / 2) * innerHeight);
      }
  const area = viewArea();
  const [x, y] = [Math.max(area.x, Math.min(...xs)), Math.max(area.y, Math.min(...ys))];
  const [right, bottom] = [Math.min(area.x + area.w, Math.max(...xs)), Math.min(area.y + area.h, Math.max(...ys))];
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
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

function createApi(camera: Camera): StageApi {
  /** パネルを作り直させ、入力途中の内容が残らないようにしてから、覚えた画面にする。 */
  const show = (stores: Partial<Saved['stores']>) => {
    closePopups();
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
    snapshot: () => ({ stores: Object.fromEntries(Object.entries(STORES).map(([k, s]) => [k, s.getState()])), camera: cameraApi.get() }) as unknown as StageSnapshot,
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
    escape: closePopups,
    camera: () => cameraApi.get(),
    setCamera: (v) => cameraApi.set(v, false),
    viewArea,
    setPlaying: (on) => useUi.getState().setPlaying(on),
    isPlaying: () => useUi.getState().playing,
    seekEnd: () =>
      flushSync(() => {
        useUi.getState().setPlaying(false);
        useUi.getState().setTime(useDocument.getState().schedule.cycleTime);
      }),
    doc: () => useDocument.getState().doc,
  };
}

export function ManualStageBridge() {
  const camera = useThree((s) => s.camera);
  // 視点の操作（CameraBridge）は、操作用の部品ができてから使えるようになる
  const ready = useThree((s) => !!s.controls);
  useEffect(() => {
    if (!ready) return;
    window.__manualStage = createApi(camera);
    return () => void delete window.__manualStage;
  }, [camera, ready]);
  return null;
}
