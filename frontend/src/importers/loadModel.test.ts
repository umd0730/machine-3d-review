// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { readFileSync } from 'node:fs';
// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { createRequire } from 'node:module';
import { BoxGeometry, Vector3, type BufferGeometry } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { transformMatrix } from '../domain/pose';
import { nodesFromModel } from './assetStore';
import { fromOcct, parseModel, type ImportedModel } from './loadModel';

const encode = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const geometries = (m: ImportedModel) => [...m.parts.values()].flatMap((p) => p.meshes.map((x) => x.geometry));

/** 全三角形で法線の長さが1、かつ面の向きと一致し、原点中心の箱の外側を向いているか。 */
function expectLit(g: BufferGeometry) {
  const { position: p, normal: n } = g.attributes;
  const count = g.index ? g.index.count : p.count;
  expect(count).toBe(36);
  for (let i = 0; i < count; i += 3) {
    const v = [0, 1, 2].map((k) => (g.index ? g.index.getX(i + k) : i + k));
    const [a, b, c] = v.map((j) => [p.getX(j), p.getY(j), p.getZ(j)]);
    const u = b.map((x, k) => x - a[k]);
    const w = c.map((x, k) => x - a[k]);
    const face = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    for (const j of v) {
      const nv = [n.getX(j), n.getY(j), n.getZ(j)];
      expect(Math.hypot(...nv)).toBeCloseTo(1, 3);
      expect(nv.reduce((s, x, k) => s + x * face[k], 0)).toBeGreaterThan(0);
      expect(nv.reduce((s, x, k) => s + x * a[k], 0)).toBeGreaterThan(0);
    }
  }
}

function stl(opts: { zeroNormal?: boolean; reversed?: boolean }) {
  const g = new BoxGeometry(100, 60, 80).toNonIndexed();
  const { position: p, normal: n } = g.attributes;
  let s = 'solid box\n';
  for (let i = 0; i < p.count; i += 3) {
    s += `facet normal ${opts.zeroNormal ? '0 0 0' : `${n.getX(i)} ${n.getY(i)} ${n.getZ(i)}`}\nouter loop\n`;
    for (const k of opts.reversed ? [0, 2, 1] : [0, 1, 2]) s += `vertex ${p.getX(i + k)} ${p.getY(i + k)} ${p.getZ(i + k)}\n`;
    s += 'endloop\nendfacet\n';
  }
  return encode(`${s}endsolid box\n`);
}

/** 箱1つの GLB。 */
function glb(opts: { zeroNormal?: boolean; mirrored?: boolean }) {
  const g = new BoxGeometry(0.1, 0.06, 0.08);
  const n = g.attributes.normal.array;
  const json = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'BOX', mesh: 0, scale: [opts.mirrored ? -1 : 1, 1, 1] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }],
    buffers: [{ byteLength: 648 }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 288 },
      { buffer: 0, byteOffset: 288, byteLength: 288 },
      { buffer: 0, byteOffset: 576, byteLength: 72 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-0.05, -0.03, -0.04], max: [0.05, 0.03, 0.04] },
      { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
  });
  const text = new Uint8Array(encode(json.padEnd(Math.ceil(json.length / 4) * 4)));
  const bin = 20 + text.length + 8;
  const out = new ArrayBuffer(bin + 648);
  new Uint32Array(out, 0, 5).set([0x46546c67, 2, out.byteLength, text.length, 0x4e4f534a]);
  new Uint8Array(out, 20).set(text);
  new Uint32Array(out, bin - 8, 2).set([648, 0x004e4942]);
  new Float32Array(out, bin, 72).set(g.attributes.position.array);
  new Float32Array(out, bin + 288, 72).set(opts.zeroNormal ? new Float32Array(72) : n);
  new Uint16Array(out, bin + 576, 36).set(g.index!.array);
  return out;
}

function objWithZeroNormals() {
  const g = new BoxGeometry(100, 60, 80);
  const p = g.attributes.position;
  const idx = g.index!.array;
  let s = 'o BOX\n';
  for (let i = 0; i < p.count; i++) s += `v ${p.getX(i)} ${p.getY(i)} ${p.getZ(i)}\n`;
  s += 'vn 0 0 0\n';
  for (let i = 0; i < idx.length; i += 3) s += `f ${idx[i] + 1}//1 ${idx[i + 1] + 1}//1 ${idx[i + 2] + 1}//1\n`;
  return encode(s);
}

describe('取り込んだ形状が真っ黒にならない', () => {
  it.each([
    ['STL：正常', 'stl', stl({})],
    ['STL：法線が0', 'stl', stl({ zeroNormal: true })],
    ['STL：頂点の並びが法線と逆', 'stl', stl({ reversed: true })],
    ['OBJ：法線が0', 'obj', objWithZeroNormals()],
    ['GLB：正常', 'glb', glb({})],
    ['GLB：法線が0', 'glb', glb({ zeroNormal: true })],
    ['GLB：鏡像配置', 'glb', glb({ mirrored: true })],
  ] as const)('%s', async (_name, format, data) => {
    const model = await parseModel(data, format, format === 'glb' ? 1000 : 1, 'box');
    const gs = geometries(model);
    expect(gs).toHaveLength(1);
    expectLit(gs[0]);
    expect(model.triangleCount).toBe(12);
  });
});

describe('STEP の色', () => {
  const require = createRequire(import.meta.url);
  type Occt = { ReadFile: (format: 'step', data: Uint8Array, params: null) => Parameters<typeof fromOcct>[0] };
  const load = async (path: string) => {
    const occt = await (require('occt-import-js') as () => Promise<Occt>)();
    const data = readFileSync(new URL(`../../node_modules/occt-import-js/test/testfiles/${path}`, import.meta.url));
    return fromOcct(occt.ReadFile('step', new Uint8Array(data), null), 1, 'box');
  };

  it('面ごとの色を保ち、色指定のない面は部品の色に従う', async () => {
    const model = await load('cube-fcstd/cube.step');
    const part = [...model.parts.values()].find((p) => p.meshes.length)!;
    expect(part.meshes.map((m) => m.color)).toEqual(expect.arrayContaining([null, '#ff0000', '#0000ff']));
    expect(part.meshes.reduce((s, m) => s + m.geometry.index!.count / 3, 0)).toBe(12);
    const { nodes } = nodesFromModel(model, { file: 'a.step', name: 'a', format: 'step', unitScale: 1 } as Parameters<typeof nodesFromModel>[1]);
    expect(nodes.at(-1)!.color).toBe('#cccccc');
  });

  it('Yが上のデータは、最上位の部品だけを90°起こし、形状と子部品は変えない', async () => {
    const model = await load('cube-fcstd/cube.step');
    const asset = { file: 'a.step', name: 'a', format: 'step', unitScale: 1 } as Parameters<typeof nodesFromModel>[1];
    const z = nodesFromModel(model, asset).nodes;
    const y = nodesFromModel(model, asset, 'y').nodes;
    expect(z[0].transform).toEqual({ position: [0, 0, 0], rotation: [0, 0, 0] });
    expect(y[0].transform).toEqual({ position: [0, 0, 0], rotation: [90, 0, 0] });
    expect(y.slice(1).map((n) => n.transform)).toEqual(z.slice(1).map((n) => n.transform));
    // ファイルの +Y が、画面の上（+Z）を向く
    const up = new Vector3(0, 1, 0).applyMatrix4(transformMatrix(y[0].transform));
    expect(up.toArray().map((v) => Math.round(v) + 0)).toEqual([0, 0, 1]);
  });

  it('面の色がなければ、部品の色の1形状のまま', async () => {
    const part = [...(await load('simple-basic-cube/cube.stp')).parts.values()].find((p) => p.meshes.length)!;
    expect(part.meshes).toHaveLength(1);
    expect(part.meshes[0].color).toMatch(/^#ff/);
  });
});

describe('壊れた座標', () => {
  const mesh = (positions: number[], faces: { first: number; last: number; color: [number, number, number] | null }[] = []) => ({
    name: '', color: [0.5, 0.5, 0.5] as [number, number, number], attributes: { position: { array: positions } },
    index: { array: [0, 1, 2, 3, 4, 5, 6, 7, 8] }, brep_faces: faces,
  });
  const tri = (z: number) => [0, 0, z, 9, 0, z, 0, 9, z];
  const load = (m: ReturnType<typeof mesh>) =>
    fromOcct({ success: true, meshes: [m], root: { name: '', meshes: [0], children: [] } } as Parameters<typeof fromOcct>[0], 1, 'a.stp');

  it.each([NaN, 1e100, Infinity])('%s を含む三角形だけを除き、外形を計算できる', (v) => {
    const m = load(mesh([v, ...tri(0).slice(1), ...tri(1), ...tri(2)]));
    expect([m.triangleCount, m.invalidTriangles]).toEqual([2, 1]);
    const g = geometries(m)[0];
    g.computeBoundingBox();
    expect([g.boundingBox!.min.toArray(), g.boundingBox!.max.toArray()]).toEqual([[0, 0, 0], [9, 9, 2]]);
  });
  it('除いた三角形があっても、後ろの面の色がずれない', () => {
    const m = load(mesh([NaN, ...tri(0).slice(1), ...tri(1), ...tri(2)], [{ first: 2, last: 2, color: [1, 0, 0] }]));
    const red = [...m.parts.values()].flatMap((p) => p.meshes).find((x) => x.color === '#ff0000')!;
    expect(red.geometry.attributes.position.getZ(red.geometry.index!.getX(0))).toBe(2);
  });
  it('すべて壊れていれば、表示できる面は0になる', () => {
    expect(load(mesh(new Array(27).fill(NaN)))).toMatchObject({ triangleCount: 0, invalidTriangles: 3 });
  });
});

describe('稜線の色だけが黒い STEP', () => {
  const ignoreCurveColors = () => {
    // Worker 用の通常スクリプトのため、import せずに評価する
    (0, eval)(readFileSync(new URL('../../public/occt/step-colors.js', import.meta.url), 'utf8'));
    return (globalThis as unknown as { ignoreCurveColors: (b: ArrayBuffer) => number }).ignoreCurveColors;
  };
  type Occt = { ReadFile: (format: 'step', data: Uint8Array, params: null) => Parameters<typeof fromOcct>[0] };

  it('稜線の黒を部品の色として扱わない', async () => {
    const occt = await (createRequire(import.meta.url)('occt-import-js') as () => Promise<Occt>)();
    const data = new Uint8Array(readFileSync(new URL('../../e2e/fixtures/black-edges.step', import.meta.url)));
    const color = () => fromOcct(occt.ReadFile('step', data, null), 1, 'a').parts;
    expect([...color().values()].some((p) => p.meshes[0]?.color === '#000000')).toBe(true);
    expect(ignoreCurveColors()(data.buffer)).toBe(1);
    expect([...color().values()].flatMap((p) => p.meshes.map((m) => m.color))).toEqual([null]);
  });
  it('部品名などの文字列は書き換えない', () => {
    const text = "#1=PRODUCT('CURVE_STYLE(A)','CURVE_STYLE');\n#2 = CURVE_STYLE\n('',#3,#4,#5);";
    const data = encode(text);
    expect(ignoreCurveColors()(data)).toBe(1);
    expect(new TextDecoder().decode(data)).toBe(text.replace('= CURVE', '= POINT'));
  });
});

describe('上の向き', () => {
  const size = (m: ImportedModel) => {
    const g = geometries(m)[0];
    g.computeBoundingBox();
    return g.boundingBox!.max.toArray().map((v, i) => Math.round(v - g.boundingBox!.min.toArray()[i]));
  };
  it('GLB は Y が上と決まっているため、Z が上へ換算する', async () => {
    // ファイル上は 幅100・高さ60・奥行80
    expect(size(await parseModel(glb({}), 'glb', 1000, 'box'))).toEqual([100, 80, 60]);
  });
  it('STL は向きの決まりが無いため、ファイルの座標のまま読む', async () => {
    expect(size(await parseModel(stl({}), 'stl', 1, 'box'))).toEqual([100, 60, 80]);
  });
  it('GLB の部品の位置も換算する：組立CADのシリンダは、奥（+Y）から手前へ押す', async () => {
    const buf = readFileSync(new URL('../../../samples/push-unit-cad.glb', import.meta.url));
    const m = await parseModel(new Uint8Array(buf).buffer, 'glb', 1000, 'm');
    const find = (name: string) => [...m.parts.values()].find((p) => p.name === name)!;
    expect(find('PUSHER_UNIT').transform).toEqual({ position: [190, 560, 715], rotation: [0, 0, 0] });
    expect(find('CHUTE_ASSY_REV1').transform.position).toEqual([190, -300, 705]);
  });
});

describe('外部の URL を参照する glTF', () => {
  afterEach(() => vi.unstubAllGlobals());

  const DATA = `data:application/octet-stream;base64,${btoa('\0'.repeat(36))}`;
  const doc = (bufferUri: string | undefined, imageUri?: string) => ({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [0, 0, 0] }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: bufferUri }],
    ...(imageUri ? { images: [{ uri: imageUri }] } : {}),
  });
  /** 形状は中に持ち、画像だけを外部に置いた GLB。 */
  const glbWithImage = (uri: string) => {
    const text = JSON.stringify(doc(undefined, uri));
    const json = new TextEncoder().encode(text.padEnd(Math.ceil(text.length / 4) * 4));
    const out = new Uint8Array(12 + 8 + json.length + 8 + 36);
    const v = new DataView(out.buffer);
    [0x46546c67, 2, out.length, json.length, 0x4e4f534a].forEach((x, i) => v.setUint32(i * 4, x, true));
    out.set(json, 20);
    v.setUint32(20 + json.length, 36, true);
    v.setUint32(24 + json.length, 0x004e4942, true);
    return out.buffer;
  };

  it.each([
    ['形状', 'gltf', encode(JSON.stringify(doc('https://example.com/a.bin')))],
    ['画像', 'gltf', encode(JSON.stringify(doc(DATA, 'http://example.com/a.png')))],
    ['省略形の URL', 'gltf', encode(JSON.stringify(doc('//example.com/a.bin')))],
    ['逆斜線の URL', 'gltf', encode(JSON.stringify(doc('\\\\example.com\\a.bin')))],
    ['GLB の画像', 'glb', glbWithImage('https://example.com/a.png')],
  ] as const)('接続せずに中止し、理由と直し方を伝える（%s）', async (_name, format, buffer) => {
    const fetch = vi.fn(() => Promise.reject(new Error('接続した')));
    vi.stubGlobal('fetch', fetch);
    await expect(parseModel(buffer, format, 1000, 'x')).rejects.toThrow(/^インターネットなど外部の場所.*GLB に変換/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ファイルの中に埋め込んだデータは、これまでどおり取り込める', async () => {
    vi.stubGlobal('ProgressEvent', Event); // three が読込の進み具合の通知に使うが、Node にはない
    const m = await parseModel(encode(JSON.stringify(doc(DATA))), 'gltf', 1000, 'x');
    expect(geometries(m)).toHaveLength(1);
  });
});
