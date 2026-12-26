// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { readFileSync } from 'node:fs';
// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { ignoreCurveColors } from './colors';
import { finishShape, mergeStep, type StepModel, type StepNode } from './shape';
import { splitStep, unionBoxes } from './split';
import { readStepForTest } from './testing';

const testfiles = (path: string) => new Uint8Array(readFileSync(new URL(`../../../node_modules/occt-import-js/test/testfiles/${path}`, import.meta.url)));
const text = (s: string) => new TextEncoder().encode(s);
const decode = (b: Uint8Array) => new TextDecoder().decode(b);

interface NpmMesh {
  name: string;
  color?: [number, number, number];
  attributes: { position: { array: number[] }; normal: { array: number[] } };
  index: { array: number[] };
  brep_faces: { first: number; last: number; color: [number, number, number] | null }[];
}
/** 改造していない occt-import-js で読む。自前の読込部品の正解として使う。 */
async function readWithOriginal(bytes: Uint8Array): Promise<StepModel> {
  const occt = await (createRequire(import.meta.url)('occt-import-js') as () => Promise<{ ReadFile(format: string, data: Uint8Array, params: object): { root: StepNode; meshes: NpmMesh[] } }>)();
  const data = new Uint8Array(bytes);
  ignoreCurveColors(data);
  const params = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.5 };
  const { root, meshes } = occt.ReadFile('step', data, params);
  const shapes = meshes.map((m) =>
    finishShape(
      {
        kind: 0,
        name: m.name,
        color: m.color,
        position: new Float32Array(m.attributes.position.array),
        normal: new Float32Array(m.attributes.normal.array),
        index: new Uint32Array(m.index.array),
        faceRanges: new Uint32Array(m.brep_faces.flatMap((f) => [f.first, f.last + 1])),
        faceColors: new Float64Array(m.brep_faces.flatMap((f) => f.color ?? [-1, -1, -1])),
      },
      1,
    ),
  );
  return { root, shapes };
}

/** 階層の順に、部品名と形状を並べる。形状の番号と、部品の中での並べ替えの違いは残さない。 */
function flatten({ root, shapes }: StepModel) {
  const walk = (n: StepNode): unknown => ({
    name: n.name,
    meshes: n.meshes
      .map((i) => shapes[i])
      .sort((a, b) => a.kind - b.kind)
      .map(({ kind: _kind, ...s }) => s),
    children: n.children.map(walk),
  });
  return walk(root);
}

describe('STEP の読込部品', () => {
  it.each([
    ['組立', 'cax-if/as1-tu-203.stp', 4],
    ['組立（別のCADの書き出し）', 'cax-if/as1_pe_203.stp', 4],
    ['面ごとの色', 'cube-fcstd/cube.step', 1],
    ['シェルだけの面', 'cax-if/io1-cm-214.stp', 1],
    ['色つきの組立', 'cax-if/dm1-id-214.stp', 3],
  ])('%s：元の occt-import-js と、頂点まで同じ結果になる。複数に分けて読んでも変わらない', async (_name, path, parts) => {
    const data = testfiles(path);
    const expected = flatten(await readWithOriginal(data));
    const whole = await readStepForTest(data, 1);
    expect(whole.shapes.some((s) => s.position.length > 0)).toBe(true);
    expect(flatten(whole)).toEqual(expected);
    const split = await readStepForTest(data, 4);
    expect(split.parts).toBe(parts);
    expect(flatten(split)).toEqual(expected);
  });

  it('STEP ではないファイルは、理由を付けて失敗にする', async () => {
    await expect(readStepForTest(text('fake'))).rejects.toThrow('解析できませんでした');
  });
});

/** 三角形1つのシェルを持つ立体が2つある、分割の確認用の STEP。 */
const twoSolids = (extra = '', data = '') =>
  `ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;${data}
#1=CARTESIAN_POINT('',(0.,0.,0.));
#10=CLOSED_SHELL('it''s; #99',(#11));
#11=ADVANCED_FACE('',(#12),#13,.T.);
#12=FACE_BOUND('',#14,.T.);
#13=PLANE('',#1);
#14=EDGE_LOOP('',(#15));
#15=VERTEX_POINT('',#1);
#20=CLOSED_SHELL($,(#21));
#21=ADVANCED_FACE('',(#22),#23,.T.);
#22=FACE_BOUND('',#24,.T.);
#23=PLANE('',#1);
#24=EDGE_LOOP('',(#25));
#25=VERTEX_POINT('',#1);
#30=MANIFOLD_SOLID_BREP('A',#10);
#31=MANIFOLD_SOLID_BREP('B',#20);
#40=STYLED_ITEM('',(#1),#11);
#41=STYLED_ITEM('',(#1),#21);
#42=STYLED_ITEM('',(#1),#30);
#50=MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('#40,',(#40,#41,
 #42),#1);
${extra}ENDSEC;
END-ISO-10303-21;
`;

describe('STEP の分割', () => {
  it('担当しない立体は、番号を残したまま中身を空にし、面の色も外す', () => {
    const s = splitStep(text(twoSolids()), 4)!;
    expect(s.parts).toBe(2);
    const [a, b] = [decode(s.write(0)), decode(s.write(1))];
    // 重いほう（#10）が1つめ
    expect(a).toContain("#10=CLOSED_SHELL('it''s; #99',(#11));");
    expect(a).toContain('#20=CLOSED_SHELL($,());');
    expect(a).not.toMatch(/#2[1-5]=|#41/);
    expect(a).toContain("PRESENTATION_REPRESENTATION('#40,',(#40,#42),#1);");
    expect(b).toContain("#10=CLOSED_SHELL('it''s; #99',());");
    expect(b).toContain('#20=CLOSED_SHELL($,(#21));');
    expect(b).not.toMatch(/#1[1-5]=|#40=/);
    expect(b).toContain("PRESENTATION_REPRESENTATION('#40,',(#41,#42),#1);");
    for (const t of [a, b]) {
      for (const common of ['#1=CARTESIAN_POINT', '#30=', '#31=', '#42=STYLED_ITEM']) expect(t).toContain(common);
      expect(t.endsWith('ENDSEC;\nEND-ISO-10303-21;\n')).toBe(true);
    }
  });

  it('面や稜線を共有する立体は、同じ組にする', () => {
    const shared = twoSolids().replace('(#25)', '(#15)');
    expect(splitStep(text(shared), 4)).toBeNull();
  });

  it.each([
    ['立体が1つ', twoSolids().replace('#20=CLOSED_SHELL', '#20=OTHER')],
    ['コメントを含む', twoSolids('/* 注記 */')],
    ['要素の途中にコメントを含む', twoSolids('#60=A(/* 注記 */#1);\n')],
    ['存在しない要素を参照する', twoSolids('#60=A(#999);\n')],
    ['番号が重複する', twoSolids('#1=A();\n')],
    ['立体の外から、想定しない要素が面を参照する', twoSolids('#60=A(#11);\n')],
    ['途中で切れている', twoSolids().slice(0, 300)],
    ['文字列が閉じていない', twoSolids("#60=A('x);\n")],
    ['STEP ではない', 'fake'],
  ])('分けずに読む：%s', (_name, data) => {
    expect(splitStep(text(data), 4)).toBeNull();
  });

  it('外形は、有無と余白を含めて合わせる', () => {
    const none = [0, 0, 0, 0, 0, 0, 0, 0];
    const a = new Float64Array([1, 0.1, 0, 0, 0, 5, 5, 5, ...none]);
    const b = new Float64Array([1, 0.2, -1, 2, 2, 3, 9, 3, 1, 0, 1, 1, 1, 2, 2, 2]);
    expect([...unionBoxes([a, b])]).toEqual([1, 0.2, -1, 0, 0, 5, 9, 5, 1, 0, 1, 1, 1, 2, 2, 2]);
    expect(() => unionBoxes([a, b.subarray(0, 8)])).toThrow();
  });

  it('組によって階層が違うか、同じ形状を重複して読んでいたら、合わせずに失敗にする', () => {
    const root = (name: string): StepNode => ({ name, meshes: [0], children: [] });
    const shape = finishShape({ kind: 0, name: '', position: new Float32Array(9), normal: new Float32Array(9), index: new Uint32Array([0, 1, 2]) }, 1);
    expect(() => mergeStep([{ root: root('a'), shapes: [shape] }, { root: root('b'), shapes: [shape] }])).toThrow('階層');
    expect(() => mergeStep([{ root: root('a'), shapes: [shape] }, { root: root('a'), shapes: [shape] }])).toThrow('複数の組');
  });
});
