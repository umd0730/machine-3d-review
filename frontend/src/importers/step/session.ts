// STEP 読込部品（WASM）の呼び出し。Worker とテストの両方から使う。
import { finishShape, type RawStepMesh, type StepModel, type StepNode } from './shape';

/** 三角形に分ける細かさ。モデル全体の大きさに対する比と、面の角度（ラジアン）。 */
const DEFLECTION_RATIO = 0.001;
const DEFLECTION_ANGLE = 0.5;

interface StepWasm {
  OpenStep(bytes: Uint8Array): { success: false } | { success: true; boxes: Float64Array };
  MeshStep(boxes: Float64Array, ratio: number, angle: number): { root: StepNode; meshes: RawStepMesh[] };
}
/** occt-step.js（Emscripten の出力）の既定のエクスポート。 */
export type StepWasmFactory = (options: {
  instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void): object;
}) => Promise<StepWasm>;

export interface StepSession {
  /** 最上位の形状ごとの外形。組に分けて読むときは、全部の組を合わせてから mesh へ渡す */
  boxes: Float64Array;
  mesh(boxes: Float64Array, unitScale: number): StepModel;
}

/** 解析して形状に変換する。WASM のメモリは使い捨てにするため、ファイルごとに作り直す。 */
export async function openStep(create: StepWasmFactory, module: WebAssembly.Module, bytes: Uint8Array): Promise<StepSession> {
  const wasm = await new Promise<StepWasm>((resolve, reject) => {
    create({
      instantiateWasm(imports, done) {
        WebAssembly.instantiate(module, imports).then(done, reject);
        return {};
      },
    }).then(resolve, reject);
  });
  const opened = wasm.OpenStep(bytes);
  if (!opened.success) throw new Error('STEP ファイルを解析できませんでした（形式が壊れているか、対応していない内容です）');
  return {
    boxes: opened.boxes,
    mesh(boxes, unitScale) {
      const { root, meshes } = wasm.MeshStep(boxes, DEFLECTION_RATIO, DEFLECTION_ANGLE);
      return { root, shapes: meshes.map((m) => finishShape(m, unitScale)) };
    },
  };
}
