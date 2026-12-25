// CAD ファイル（STEP / GLB / glTF / STL / OBJ）を読み込み、部品階層と形状に変換する。
// 形状は mm 単位・部品の座標系に焼き込み、部品の位置と向きは階層ごとに保持する。

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  Matrix4,
  Mesh,
  MathUtils,
  Object3D,
  Quaternion,
  Vector3,
  type Material,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { Y_UP_TO_Z_UP } from '../domain/migrate';
import type { AssetRef, Transform } from '../domain/types';
import { collapseInvalidTriangles } from './invalidVertices';
import { repairShading } from './shading';

export interface ImportedMesh {
  geometry: BufferGeometry;
  color: string | null;
}

export interface ImportedPart {
  path: string; // 階層内の位置（例 "0/2/1"）
  name: string;
  /** ファイルに書かれた元の部品名。読込処理は空白や記号を変えるため、名前で対応付けるときに使う */
  sourceName?: string;
  transform: Transform; // 親部品に対する位置（mm）と向き（度）
  meshes: ImportedMesh[];
  /** 部品全体の色。面ごとに色が違うときの、色指定がない面に使う */
  color?: string | null;
  children: ImportedPart[];
}

export interface ImportedModel {
  root: ImportedPart;
  parts: Map<string, ImportedPart>;
  partCount: number;
  triangleCount: number;
  /** 座標が壊れていて除いた三角形の数 */
  invalidTriangles?: number;
}

/** 取込時に部品へ設定する色。部品の色がこれと違えば、利用者が色を変えたとみなせる。 */
export function importedColor(part: ImportedPart): string {
  return part.color ?? part.meshes[0]?.color ?? '#b8c0ca';
}

/** 形式ごとの既定の単位（元データ1単位あたりの mm）。glTF は仕様上 m。 */
export function defaultUnitScale(format: AssetRef['format']): number {
  return format === 'glb' || format === 'gltf' ? 1000 : 1;
}

const toHex = (c: Color) => `#${c.getHexString()}`;

function decomposeTR(m: Matrix4): { pos: Vector3; quat: Quaternion } {
  const pos = new Vector3();
  const quat = new Quaternion();
  m.decompose(pos, quat, new Vector3());
  return { pos, quat };
}

function trMatrix(pos: Vector3, quat: Quaternion) {
  return new Matrix4().compose(pos, quat, new Vector3(1, 1, 1));
}

function toTransform(m: Matrix4): Transform {
  const { pos, quat } = decomposeTR(m);
  const e = new Euler().setFromQuaternion(quat, 'XYZ');
  const r = (v: number) => Math.round(v * 1000) / 1000 + 0; // −0 を 0 にする
  return {
    position: [r(pos.x), r(pos.y), r(pos.z)],
    rotation: [r(MathUtils.radToDeg(e.x)), r(MathUtils.radToDeg(e.y)), r(MathUtils.radToDeg(e.z))],
  };
}

function materialColor(m: Material | Material[] | undefined): string | null {
  const mat = Array.isArray(m) ? m[0] : m;
  const c = (mat as unknown as { color?: Color } | undefined)?.color;
  return c instanceof Color ? toHex(c) : null;
}

/**
 * three.js のシーングラフから部品階層を作る（GLB / OBJ 共通）。
 * 拡大縮小は形状に焼き込み、部品の座標系は位置と回転だけにする。
 * up は、ファイルの座標系から Z が上の座標系への変換。部品の位置・向き・形状のすべてに反映する。
 */
function fromObject3D(root: Object3D, unitScale: number, rootName: string, up = new Matrix4()): ImportedModel {
  const scaleM = new Matrix4().makeScale(unitScale, unitScale, unitScale);
  root.updateMatrixWorld(true);
  const upInv = up.clone().invert();
  const parts = new Map<string, ImportedPart>();
  let triangleCount = 0;
  let invalidTriangles = 0;

  const build = (obj: Object3D, path: string, parentFrame: Matrix4): ImportedPart | null => {
    const local = scaleM.clone().multiply(obj.matrixWorld);
    const { pos, quat } = decomposeTR(local);
    const frame = up.clone().multiply(trMatrix(pos, quat)).multiply(upInv);
    const world = up.clone().multiply(local);
    const invFrame = frame.clone().invert();
    const meshes: ImportedMesh[] = [];
    const children: ImportedPart[] = [];
    let childIndex = 0;
    if ((obj as Mesh).isMesh) {
      const mesh = obj as Mesh;
      const g = mesh.geometry.clone();
      g.applyMatrix4(invFrame.clone().multiply(world));
      const invalid = collapseInvalidTriangles(g);
      invalidTriangles += invalid;
      repairShading(g);
      triangleCount += (g.index ? g.index.count : g.attributes.position.count) / 3 - (g.attributes.position.count ? invalid : 0);
      meshes.push({ geometry: g, color: materialColor(mesh.material) });
    }
    for (const child of obj.children) {
      // 子メッシュのうち、名前がなく子を持たないものは親部品の形状にまとめる（OBJ の小分割など）
      const c = build(child, `${path}/${childIndex}`, frame);
      childIndex++;
      if (!c) continue;
      if (!child.name && c.children.length === 0) {
        for (const m of c.meshes) {
          // c のメッシュは c の座標系なので、自分の座標系へ移す
          const cFrame = parentFrameOf(c, frame);
          m.geometry.applyMatrix4(invFrame.clone().multiply(cFrame));
          meshes.push(m);
        }
        parts.delete(c.path);
        continue;
      }
      children.push(c);
    }
    if (meshes.length === 0 && children.length === 0) return null;
    const part: ImportedPart = {
      path,
      name: obj.name || (path === '0' ? rootName : `部品 ${path.split('/').pop()}`),
      sourceName: typeof obj.userData.name === 'string' ? obj.userData.name : undefined,
      transform: toTransform(parentFrame.clone().invert().multiply(frame)),
      meshes,
      children,
    };
    parts.set(path, part);
    return part;
  };

  // 子部品の座標系（ワールド）を、親の座標系と相対姿勢から復元する
  const parentFrameOf = (c: ImportedPart, parentFrame: Matrix4) => {
    const e = new Euler(
      MathUtils.degToRad(c.transform.rotation[0]),
      MathUtils.degToRad(c.transform.rotation[1]),
      MathUtils.degToRad(c.transform.rotation[2]),
      'XYZ',
    );
    const local = new Matrix4().compose(new Vector3(...c.transform.position), new Quaternion().setFromEuler(e), new Vector3(1, 1, 1));
    return parentFrame.clone().multiply(local);
  };

  const rootPart = build(root, '0', new Matrix4());
  if (!rootPart) throw new Error('形状が含まれていません');
  rootPart.name = rootName;
  return { root: rootPart, parts, partCount: parts.size, triangleCount, invalidTriangles };
}

interface OcctMesh {
  name?: string;
  color?: [number, number, number];
  attributes: { position: { array: number[] }; normal?: { array: number[] } };
  index: { array: number[] };
  /** 面ごとの三角形の範囲（last を含む）と色 */
  brep_faces?: { first: number; last: number; color: [number, number, number] | null }[];
}
interface OcctNode {
  name?: string;
  meshes: number[];
  children: OcctNode[];
}
interface OcctResult {
  success: boolean;
  root: OcctNode;
  meshes: OcctMesh[];
}

let stepWorker: Worker | null = null;
let stepSeq = 0;
const stepWaiters = new Map<number, { resolve: (r: OcctResult) => void; reject: (e: Error) => void }>();

function readStep(buffer: ArrayBuffer): Promise<OcctResult> {
  if (!stepWorker) {
    stepWorker = new Worker(new URL('occt/step-worker.js', new URL(import.meta.env.BASE_URL, location.href)));
    stepWorker.onmessage = (ev: MessageEvent<{ id: number; result?: OcctResult; error?: string }>) => {
      const w = stepWaiters.get(ev.data.id);
      if (!w) return;
      stepWaiters.delete(ev.data.id);
      if (ev.data.error || !ev.data.result) w.reject(new Error(ev.data.error ?? 'STEP の読込に失敗しました'));
      else w.resolve(ev.data.result);
    };
    stepWorker.onerror = (e) => {
      for (const w of stepWaiters.values()) w.reject(new Error(`STEP 読込部品を起動できません：${e.message}`));
      stepWaiters.clear();
      stepWorker = null;
    };
  }
  const id = ++stepSeq;
  return new Promise((resolve, reject) => {
    stepWaiters.set(id, { resolve, reject });
    stepWorker!.postMessage({ id, buffer }, [buffer]);
  });
}

const occtHex = (c: [number, number, number] | null | undefined) => (c ? toHex(new Color(c[0], c[1], c[2])) : null);

/** 面ごとに色が違う形状を、色ごとの形状に分ける（頂点は共有する）。色指定のない面の色は baseColor。 */
function splitByFaceColor(g: BufferGeometry, faces: OcctMesh['brep_faces'], baseColor: string | null): ImportedMesh[] {
  if (!faces?.some((f) => f.color)) return [{ geometry: g, color: baseColor }];
  const index = g.index!;
  const colors = new Array<string | null>(index.count / 3).fill(baseColor);
  for (const f of faces) if (f.color) colors.fill(occtHex(f.color), f.first, f.last + 1);
  const groups = new Map<string | null, number[]>();
  colors.forEach((color, t) => {
    let list = groups.get(color);
    if (!list) groups.set(color, (list = []));
    list.push(index.getX(t * 3), index.getX(t * 3 + 1), index.getX(t * 3 + 2));
  });
  return [...groups].map(([color, idx]) => {
    const part = new BufferGeometry();
    part.setAttribute('position', g.attributes.position);
    part.setAttribute('normal', g.attributes.normal);
    part.setIndex(idx);
    return { geometry: part, color };
  });
}

export function fromOcct(res: OcctResult, unitScale: number, rootName: string): ImportedModel {
  if (!res.success) throw new Error('STEP ファイルを解析できませんでした（形式が壊れているか、対応していない内容です）');
  const parts = new Map<string, ImportedPart>();
  let triangleCount = 0;
  let invalidTriangles = 0;
  const identity: Transform = { position: [0, 0, 0], rotation: [0, 0, 0] };

  const build = (n: OcctNode, path: string): ImportedPart | null => {
    const meshes: ImportedMesh[] = n.meshes.flatMap((mi) => {
      const m = res.meshes[mi];
      const g = new BufferGeometry();
      const pos = new Float32Array(m.attributes.position.array);
      if (unitScale !== 1) for (let i = 0; i < pos.length; i++) pos[i] *= unitScale;
      g.setAttribute('position', new BufferAttribute(pos, 3));
      if (m.attributes.normal) g.setAttribute('normal', new BufferAttribute(new Float32Array(m.attributes.normal.array), 3));
      const idx = m.index.array;
      g.setIndex(new BufferAttribute(pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
      const invalid = collapseInvalidTriangles(g);
      invalidTriangles += invalid;
      repairShading(g);
      triangleCount += idx.length / 3 - invalid;
      const split = splitByFaceColor(g, m.brep_faces, occtHex(m.color));
      // 部品が1つの形状なら、色指定のない面は部品の色に従わせ、画面で色を変えられるようにする
      if (n.meshes.length === 1 && split.length > 1) for (const s of split) if (s.color === occtHex(m.color)) s.color = null;
      return split;
    });
    const children: ImportedPart[] = [];
    n.children.forEach((c, i) => {
      const p = build(c, `${path}/${i}`);
      if (p) children.push(p);
    });
    // メッシュが1つだけの葉ノードで名前がないものは、メッシュ名を部品名に使う
    if (meshes.length === 0 && children.length === 0) return null;
    const meshName = n.meshes.length === 1 ? res.meshes[n.meshes[0]].name : undefined;
    const part: ImportedPart = {
      path,
      name: n.name || meshName || `部品 ${path.split('/').pop()}`,
      transform: identity,
      meshes,
      color: meshes.length > 1 && n.meshes.length === 1 ? occtHex(res.meshes[n.meshes[0]].color) : undefined,
      children,
    };
    parts.set(path, part);
    return part;
  };
  const root = build(res.root, '0');
  if (!root) throw new Error('STEP ファイルに形状が含まれていません');
  root.name = rootName;
  return { root, parts, partCount: parts.size, triangleCount, invalidTriangles };
}

/** 取込を続けてはいけない理由があるときの失敗。文面をそのまま利用者に見せる。 */
class ImportRefused extends Error {}

/** ネットワーク上の場所を指しているか。`//host/…` のような省略形も、ブラウザと同じ規則で見分ける。 */
function isExternalUri(uri: unknown): boolean {
  if (typeof uri !== 'string') return false;
  const base = 'http://asset.invalid/';
  try {
    const url = new URL(uri, base);
    return url.protocol !== 'data:' && url.origin !== new URL(base).origin;
  } catch {
    return true; // 接続先を判断できないものは読まない
  }
}

/**
 * 外部の URL を参照する glTF を、読み込みが始まる前に断る。
 * three はファイルに書かれた URL へそのまま接続するため、取り込んだことが接続先に伝わってしまう。
 */
function refuseExternal(json: { buffers?: { uri?: unknown }[]; images?: { uri?: unknown }[] }) {
  if (![...(json.buffers ?? []), ...(json.images ?? [])].some((x) => isExternalUri(x.uri))) return;
  throw new ImportRefused('インターネットなど外部の場所にあるデータを参照しているため、接続せずに取込を中止しました。元のCADソフトなどで、形状と画像をすべて含む GLB に変換してから取り込んでください');
}

export async function parseModel(buffer: ArrayBuffer, format: AssetRef['format'], unitScale: number, rootName: string): Promise<ImportedModel> {
  switch (format) {
    case 'step':
      return fromOcct(await readStep(buffer), unitScale, rootName);
    case 'glb':
    case 'gltf': {
      const loader = new GLTFLoader().register((parser) => {
        refuseExternal(parser.json);
        return { name: 'refuse-external' };
      });
      const gltf = await loader.parseAsync(buffer, '').catch((e: unknown) => {
        if (e instanceof ImportRefused) throw e;
        throw new Error(
          `glTF を解析できませんでした。外部ファイル（.bin・画像）を参照する .gltf は、GLB に変換してから取り込んでください（${String(e)}）`,
        );
      });
      return fromObject3D(gltf.scene, unitScale, rootName, Y_UP_TO_Z_UP); // glTF は Y が上と決まっている
    }
    case 'stl': {
      const g = new STLLoader().parse(buffer);
      if (!g.attributes.normal) g.computeVertexNormals();
      const mesh = new Mesh(g);
      mesh.name = rootName;
      return fromObject3D(mesh, unitScale, rootName);
    }
    case 'obj': {
      const text = new TextDecoder().decode(buffer);
      const group = new OBJLoader().parse(text);
      return fromObject3D(group, unitScale, rootName);
    }
  }
}
