// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { readFileSync } from 'node:fs';
import { BoxGeometry, Vector3, type BufferGeometry } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { transformMatrix } from '../domain/pose';
import { nodesFromModel } from './assetStore';
import { fromStep, parseModel, type ImportedModel } from './loadModel';
import { ignoreCurveColors } from './step/colors';
import { finishShape } from './step/shape';
import { readStepForTest } from './step/testing';

const encode = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
interface GltfJson {
  nodes: Record<string, unknown>[];
  meshes: { primitives: { attributes: Record<string, number> }[] }[];
  accessors: { count: number }[];
}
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

/** 箱1つの GLB。change で中の JSON を書き換える。 */
function glb(opts: { zeroNormal?: boolean; mirrored?: boolean; change?: (json: GltfJson) => void }) {
  const g = new BoxGeometry(0.1, 0.06, 0.08);
  const n = g.attributes.normal.array;
  const source = {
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
  };
  opts.change?.(source as unknown as GltfJson);
  const json = JSON.stringify(source).replaceAll('"INF"', '1e999'); // JSON で無限大を書く方法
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
  const load = async (path: string) =>
    fromStep(await readStepForTest(readFileSync(new URL(`../../node_modules/occt-import-js/test/testfiles/${path}`, import.meta.url))), 'box');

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
  /** 三角形3つの形状。redFace は、赤い面の三角形の番号。 */
  const mesh = (positions: number[], redFace?: number) =>
    finishShape(
      {
        kind: 0,
        name: '',
        color: [0.5, 0.5, 0.5],
        position: new Float32Array(positions),
        normal: new Float32Array(positions.length),
        index: new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]),
        ...(redFace === undefined ? {} : { faceRanges: new Uint32Array([redFace, redFace + 1]), faceColors: new Float64Array([1, 0, 0]) }),
      },
      1,
    );
  const tri = (z: number) => [0, 0, z, 9, 0, z, 0, 9, z];
  const load = (shape: ReturnType<typeof mesh>) => fromStep({ root: { name: '', meshes: [0], children: [] }, shapes: [shape] }, 'a.stp');

  it.each([NaN, 1e100, Infinity])('%s を含む三角形だけを除き、外形を計算できる', (v) => {
    const m = load(mesh([v, ...tri(0).slice(1), ...tri(1), ...tri(2)]));
    expect([m.triangleCount, m.invalidTriangles]).toEqual([2, 1]);
    const g = geometries(m)[0];
    g.computeBoundingBox();
    expect([g.boundingBox!.min.toArray(), g.boundingBox!.max.toArray()]).toEqual([[0, 0, 0], [9, 9, 2]]);
  });
  it('除いた三角形があっても、後ろの面の色がずれない', () => {
    const m = load(mesh([NaN, ...tri(0).slice(1), ...tri(1), ...tri(2)], 2));
    const red = [...m.parts.values()].flatMap((p) => p.meshes).find((x) => x.color === '#ff0000')!;
    expect(red.geometry.attributes.position.getZ(red.geometry.index!.getX(0))).toBe(2);
  });
  it('すべて壊れていれば、表示できる面は0になる', () => {
    expect(load(mesh(new Array(27).fill(NaN)))).toMatchObject({ triangleCount: 0, invalidTriangles: 3 });
  });
});

describe('壊れた GLB', () => {
  const read = (change: (json: GltfJson) => void) => parseModel(glb({ change }), 'glb', 1000, 'x');

  it.each([
    ['自分自身', [[0]]],
    ['孫が祖父を含む', [[1], [2], [0]]],
    ['最上位から離れた輪', [[1], [2], [1]]],
  ])('部品の親子関係が循環していれば、待ち続けずに中止する：%s', async (_, children) => {
    await expect(read((j) => (j.nodes = children.map((c, i) => ({ name: `N${i}`, mesh: 0, children: c }))))).rejects.toThrow('循環している');
  });
  it('存在しない頂点を使う三角形だけを除く', async () => {
    // 位置と法線を4点に減らし、残りの頂点番号を範囲外にする
    const m = await read((j) => j.accessors.slice(0, 2).forEach((a) => (a.count = 4)));
    const [g] = geometries(m);
    expect(m.invalidTriangles).toBe(10);
    expect(m.triangleCount).toBe(2);
    expect(Math.max(...g.index!.array)).toBeLessThan(4);
  });
  it('法線の数が合わなければ、面の向きから計算する', async () => {
    expectLit(geometries(await read((j) => (j.accessors[1].count = 4)))[0]);
  });
  it('頂点の位置がない形状だけを飛ばし、なければ理由を示す', async () => {
    await expect(read((j) => delete j.meshes[0].primitives[0].attributes.POSITION)).rejects.toThrow('形状が含まれていません');
  });
  it.each([
    ['位置', { translation: ['INF', 0, 0] }],
    ['拡大率', { scale: [1e300, 1, 1] }],
  ])('部品の%sが使えない値なら、違う位置に置かずに中止する', async (_, node) => {
    await expect(read((j) => Object.assign(j.nodes[0], node))).rejects.toThrow('位置か大きさ');
  });
});

describe('稜線の色だけが黒い STEP', () => {
  it('稜線の黒を部品の色として扱わない', async () => {
    const data = new Uint8Array(readFileSync(new URL('../../e2e/fixtures/black-edges.step', import.meta.url)));
    expect(ignoreCurveColors(new Uint8Array(data))).toBe(1);
    const { parts } = fromStep(await readStepForTest(data), 'a');
    expect([...parts.values()].flatMap((p) => p.meshes.map((m) => m.color))).toEqual([null]);
  });
  it('部品名などの文字列は書き換えない', () => {
    const text = "#1=PRODUCT('CURVE_STYLE(A)','CURVE_STYLE');\n#2 = CURVE_STYLE\n('',#3,#4,#5);";
    const data = new Uint8Array(encode(text));
    expect(ignoreCurveColors(data)).toBe(1);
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

  it.each([
    ['相対パスの形状', 'gltf', encode(JSON.stringify(doc('a.bin')))],
    ['同一オリジンのパス', 'gltf', encode(JSON.stringify(doc('/ws/test/0123456789abcdef.obj')))],
    ['Wails 内部パス', 'gltf', encode(JSON.stringify(doc('/wails/runtime')))],
    ['相対パスの画像', 'gltf', encode(JSON.stringify(doc(DATA, './tex.png')))],
    ['GLB の相対画像', 'glb', glbWithImage('../secret.png')],
  ] as const)('相対パスや同一オリジンの参照でも接続せずに中止する（%s）', async (_name, format, buffer) => {
    const fetch = vi.fn(() => Promise.reject(new Error('接続した')));
    vi.stubGlobal('fetch', fetch);
    await expect(parseModel(buffer, format, 1000, 'x')).rejects.toThrow(/外部ファイル.*GLB に変換/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('共有ノードの多段参照による指数的増殖（DAG 爆発）を中止する', async () => {
    // 25 段の菱形 DAG → 展開すると 2^25（3300 万超）ノードになる
    const depth = 25;
    const nodes = Array.from({ length: depth + 1 }, (_, i) => (i < depth ? { name: `N${i}`, children: [i + 1, i + 1] } : { name: 'LEAF', mesh: 0 }));
    await expect(parseModel(glb({ change: (j) => (j.nodes = nodes) }), 'glb', 1000, 'x')).rejects.toThrow('階層が異常に大きい');
  });

  it('ファイルの中に埋め込んだデータは、これまでどおり取り込める', async () => {
    vi.stubGlobal('ProgressEvent', Event); // three が読込の進み具合の通知に使うが、Node にはない
    const m = await parseModel(encode(JSON.stringify(doc(DATA))), 'gltf', 1000, 'x');
    expect(geometries(m)).toHaveLength(1);
  });
});
