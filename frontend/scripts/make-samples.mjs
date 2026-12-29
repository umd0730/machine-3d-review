// 設計段階のデモ用に「装置メーカーから受領した CAD」を想定したサンプルを生成する。
//   samples/push-unit-cad.glb  … 部品階層付きの組立（glTF なので m 単位）
//   samples/stopper-bracket.stl … 単品部品（mm）
//   samples/sensor-bracket.obj  … 単品部品（mm、複数オブジェクト）
// ここでの寸法は Y が上。GLB は仕様どおり Y が上のまま、STL と OBJ は機械CADで一般的な Z が上に直して書き出す。
// 寸法と位置はサンプル装置（構想モデル）に合わせ、シュートだけ指摘 #1 を反映して 10mm 下げている。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoxGeometry, CylinderGeometry, Euler, Matrix4, Quaternion, Vector3 } from 'three';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'samples');
mkdirSync(out, { recursive: true });

// ---------- 部品定義（mm） ----------
const C = {
  frame: [0.55, 0.58, 0.62],
  plate: [0.76, 0.78, 0.81],
  belt: [0.17, 0.18, 0.21],
  body: [0.84, 0.86, 0.88],
  rod: [0.93, 0.94, 0.96],
  pad: [0.29, 0.33, 0.39],
  motor: [0.23, 0.29, 0.39],
  sensor: [0.18, 0.49, 0.36],
  work: [0.88, 0.64, 0.23],
  chute: [0.65, 0.69, 0.73],
};

const box = (w, h, d, color, at = [0, 0, 0], rot) => ({ geo: new BoxGeometry(w, h, d), color, at, rot });
const cyl = (r, h, color, at = [0, 0, 0], rot) => ({ geo: new CylinderGeometry(r, r, h, 36), color, at, rot });
const RX = [Math.PI / 2, 0, 0];
const part = (name, translation, shapes, children = []) => ({ name, translation, shapes, children });

const TOP = 715;
const W = 1400;
const D = 1000;
const legs = [];
for (const [i, [x, z]] of [
  [-680, -480],
  [680, -480],
  [-680, 480],
  [680, 480],
].entries())
  legs.push(part(`LEG_${i + 1}`, [x, 350, z], [box(40, 700, 40, C.frame), cyl(22, 30, C.pad, [0, -335, 0])]));

const frame = part('FRAME_ASSY', [0, 0, 0], [], [
  ...legs,
  part('BEAM_UPPER_REAR', [0, 680, -480], [box(W - 80, 40, 40, C.frame)]),
  part('BEAM_UPPER_FRONT', [0, 680, 480], [box(W - 80, 40, 40, C.frame)]),
  part('BEAM_LOWER_REAR', [0, 150, -480], [box(W - 80, 40, 40, C.frame)]),
  part('BEAM_LOWER_FRONT', [0, 150, 480], [box(W - 80, 40, 40, C.frame)]),
  part('TOP_PLATE_t15', [0, 707.5, 0], [box(W, 15, D, C.plate)]),
]);

const conveyor = part('CONVEYOR_ASSY', [0, TOP, -60], [], [
  part('BELT_W200', [0, 90, 0], [box(1000, 20, 200, C.belt)]),
  part('SIDE_RAIL_REAR', [0, 85, -108], [box(1000, 40, 15, C.frame)]),
  part('SIDE_RAIL_FRONT', [0, 85, 108], [box(1000, 40, 15, C.frame)]),
  part('PULLEY_DRIVE', [500, 88, 0], [cyl(28, 210, C.rod, [0, 0, 0], RX)]),
  part('PULLEY_IDLE', [-500, 88, 0], [cyl(28, 210, C.rod, [0, 0, 0], RX)]),
  part('GEARED_MOTOR_40W', [500, 30, 180], [cyl(42, 130, C.motor, [0, 0, 0], RX), box(70, 70, 40, C.motor, [0, 0, -75])]),
  part('CONV_STAND_1', [-400, 40, 0], [box(30, 80, 30, C.frame)]),
  part('CONV_STAND_2', [0, 40, 0], [box(30, 80, 30, C.frame)]),
  part('CONV_STAND_3', [400, 40, 0], [box(30, 80, 30, C.frame)]),
]);

// ストッパ（下向き）：本体上端 y=1185（ワールド）、ストローク100
const stopper = part('STOPPER_UNIT', [275, TOP, -60], [], [
  part('GATE_POST_REAR', [0, 235, -150], [box(40, 470, 40, C.frame)]),
  part('GATE_POST_FRONT', [0, 235, 150], [box(40, 470, 40, C.frame)]),
  part('GATE_BEAM', [0, 490, 0], [box(60, 40, 340, C.frame)]),
  part('STOPPER_CYL_BODY_D25', [0, 390, 0], [cyl(18.5, 136, C.body), box(43, 14, 43, C.frame, [0, 73, 0]), box(43, 14, 43, C.frame, [0, -73, 0])]),
  part('STOPPER_ROD_PAD', [0, 310 - 0, 0], [cyl(7.5, 160, C.rod, [0, 0, 0]), box(40, 15, 40, C.pad, [0, -87.5, 0])]),
]);

// 押出しシリンダ（+Z 方向）：後端 z=-560、本体 320、ロッド突出 40、パッド 100
const pusher = part('PUSHER_UNIT', [190, TOP, -560], [], [
  part('CYL_BRACKET', [0, 60, 90], [box(90, 120, 40, C.frame)]),
  part('PUSHER_CYL_BODY_D32_ST260', [0, 145, 160], [cyl(22, 296, C.body, [0, 0, 0], RX), box(50, 50, 14, C.frame, [0, 0, -153]), box(50, 50, 14, C.frame, [0, 0, 153])]),
  part('PUSHER_ROD_PAD', [0, 145, 0], [cyl(9.6, 300, C.rod, [0, 0, 210], RX), box(100, 100, 15, C.pad, [0, 0, 367.5])]),
]);

const tilt = [(15 * Math.PI) / 180, 0, 0];
const chute = part('CHUTE_ASSY_REV1', [190, TOP - 10, 300], [], [
  part('CHUTE_PLATE_t10', [0, 85, 0], [box(260, 10, 380, C.chute, [0, 0, 0], tilt)]),
  part('CHUTE_GUIDE_L', [-135, 110, 0], [box(10, 60, 380, C.chute, [0, 0, 0], tilt)]),
  part('CHUTE_GUIDE_R', [135, 110, 0], [box(10, 60, 380, C.chute, [0, 0, 0], tilt)]),
  part('CHUTE_SUPPORT', [0, 30, 120], [box(40, 60, 40, C.frame)]),
]);

const sensor = part('PHOTO_SENSOR_S1', [130, TOP + 120, 75], [box(30, 48, 24, C.sensor, [0, 24, 0]), cyl(6.6, 4, [1, 0.82, 0.3], [0, 33, -13], RX)]);
const work = part('WORK_DUMMY_120', [-420, TOP + 100 + 45, -60], [box(120, 90, 120, C.work)]);

const root = part('PUSH_UNIT_ASSY', [0, 0, 0], [], [frame, conveyor, stopper, pusher, chute, sensor, work]);

// ---------- GLB 書き出し ----------
function writeGlb(rootPart, file, scale) {
  const json = { asset: { version: '2.0', generator: 'machine-review sample' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [] };
  const chunks = [];
  let offset = 0;
  const matIndex = new Map();
  const pushView = (arr, target) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const pad = (4 - (bytes.byteLength % 4)) % 4;
    chunks.push(bytes, new Uint8Array(pad));
    json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength, target });
    offset += bytes.byteLength + pad;
    return json.bufferViews.length - 1;
  };
  const material = (c) => {
    const k = c.join(',');
    if (!matIndex.has(k)) {
      json.materials.push({ pbrMetallicRoughness: { baseColorFactor: [...c, 1], metallicFactor: 0.4, roughnessFactor: 0.5 } });
      matIndex.set(k, json.materials.length - 1);
    }
    return matIndex.get(k);
  };
  const addNode = (p) => {
    const idx = json.nodes.length;
    const node = { name: p.name, translation: p.translation.map((v) => v * scale) };
    json.nodes.push(node);
    if (p.shapes.length) {
      const primitives = p.shapes.map((s) => {
        const g = s.geo.clone();
        const m = new Matrix4().compose(new Vector3(...s.at), new Quaternion().setFromEuler(new Euler(...(s.rot ?? [0, 0, 0]))), new Vector3(1, 1, 1));
        g.applyMatrix4(m);
        g.scale(scale, scale, scale);
        const pos = new Float32Array(g.attributes.position.array);
        const nor = new Float32Array(g.attributes.normal.array);
        const ind = new Uint16Array(g.index.array);
        g.computeBoundingBox();
        const bb = g.boundingBox;
        json.accessors.push({ bufferView: pushView(pos, 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3', min: bb.min.toArray(), max: bb.max.toArray() });
        const pa = json.accessors.length - 1;
        json.accessors.push({ bufferView: pushView(nor, 34962), componentType: 5126, count: nor.length / 3, type: 'VEC3' });
        const na = json.accessors.length - 1;
        json.accessors.push({ bufferView: pushView(ind, 34963), componentType: 5123, count: ind.length, type: 'SCALAR' });
        return { attributes: { POSITION: pa, NORMAL: na }, indices: json.accessors.length - 1, material: material(s.color) };
      });
      json.meshes.push({ name: p.name, primitives });
      node.mesh = json.meshes.length - 1;
    }
    if (p.children.length) node.children = p.children.map(addNode);
    return idx;
  };
  addNode(rootPart);
  const bin = new Uint8Array(offset);
  let o = 0;
  for (const c of chunks) {
    bin.set(c, o);
    o += c.byteLength;
  }
  json.buffers.push({ byteLength: bin.byteLength });
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jpad = (4 - (jsonBytes.byteLength % 4)) % 4;
  jsonBytes = new Uint8Array([...jsonBytes, ...new Array(jpad).fill(0x20)]);
  const total = 12 + 8 + jsonBytes.byteLength + 8 + bin.byteLength;
  const buf = Buffer.alloc(total);
  buf.writeUInt32LE(0x46546c67, 0);
  buf.writeUInt32LE(2, 4);
  buf.writeUInt32LE(total, 8);
  buf.writeUInt32LE(jsonBytes.byteLength, 12);
  buf.writeUInt32LE(0x4e4f534a, 16);
  Buffer.from(jsonBytes).copy(buf, 20);
  const b = 20 + jsonBytes.byteLength;
  buf.writeUInt32LE(bin.byteLength, b);
  buf.writeUInt32LE(0x004e4942, b + 4);
  Buffer.from(bin).copy(buf, b + 8);
  writeFileSync(join(out, file), buf);
  console.log('wrote', file, total, 'bytes,', json.nodes.length, 'nodes');
}

writeGlb(root, 'push-unit-cad.glb', 0.001);

// ---------- STL（バイナリ、mm） ----------
function triangles(shapes) {
  const tris = [];
  for (const s of shapes) {
    const g = s.geo.clone().toNonIndexed();
    g.applyMatrix4(new Matrix4().compose(new Vector3(...s.at), new Quaternion().setFromEuler(new Euler(...(s.rot ?? [0, 0, 0]))), new Vector3(1, 1, 1)));
    g.rotateX(Math.PI / 2);
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 9) tris.push(p.slice(i, i + 9));
  }
  return tris;
}
{
  const shapes = [box(80, 10, 60, C.frame), box(10, 70, 60, C.frame, [-35, 40, 0]), box(30, 10, 20, C.frame, [10, 10, 0])];
  const tris = triangles(shapes);
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('machine-review sample stopper bracket', 0);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => {
    const o = 84 + i * 50;
    const a = new Vector3(t[0], t[1], t[2]);
    const b = new Vector3(t[3], t[4], t[5]);
    const c = new Vector3(t[6], t[7], t[8]);
    const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    [n.x, n.y, n.z, ...t].forEach((v, k) => buf.writeFloatLE(v, o + k * 4));
  });
  writeFileSync(join(out, 'stopper-bracket.stl'), buf);
  console.log('wrote stopper-bracket.stl', tris.length, 'triangles');
}

// ---------- OBJ（mm、複数オブジェクト） ----------
{
  const objs = {
    SENSOR_BRACKET_BASE: [box(60, 6, 40, C.frame)],
    SENSOR_BRACKET_ARM: [box(6, 80, 40, C.frame, [27, 43, 0])],
    SENSOR_BODY: [box(30, 48, 24, C.sensor, [0, 60, 0])],
  };
  let txt = '# machine-review sample sensor bracket (mm)\n';
  let base = 1;
  for (const [name, shapes] of Object.entries(objs)) {
    txt += `o ${name}\n`;
    const tris = triangles(shapes);
    for (const t of tris) for (let k = 0; k < 9; k += 3) txt += `v ${t[k].toFixed(3)} ${t[k + 1].toFixed(3)} ${t[k + 2].toFixed(3)}\n`;
    for (let i = 0; i < tris.length; i++) txt += `f ${base + i * 3} ${base + i * 3 + 1} ${base + i * 3 + 2}\n`;
    base += tris.length * 3;
  }
  writeFileSync(join(out, 'sensor-bracket.obj'), txt);
  console.log('wrote sensor-bracket.obj');
}
