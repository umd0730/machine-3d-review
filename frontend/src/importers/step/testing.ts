// テスト用：Worker を使わずに、アプリと同じ読込部品と手順で STEP を読む（Node で動かす）。
// @ts-expect-error Node の型定義は入れていない（テストの実行環境は Node）
import { readFileSync } from 'node:fs';
import { ignoreCurveColors } from './colors';
import { openStep, type StepWasmFactory } from './session';
import { mergeStep, type StepModel } from './shape';
import { splitStep, unionBoxes } from './split';

const prebuilt = (name: string) => new URL(`../../../occt/prebuilt/${name}`, import.meta.url);
let loaded: Promise<{ create: StepWasmFactory; module: WebAssembly.Module }> | undefined;

/** parts は分担する Worker の数。実際に分けた数も返す（分けられなければ1）。 */
export async function readStepForTest(bytes: Uint8Array, parts = 1): Promise<StepModel & { parts: number }> {
  // 読込部品は Worker 用に作ってあり、自分の置き場所を self から調べる
  (globalThis as { self?: unknown }).self ??= { location: { href: prebuilt('').href } };
  loaded ??= (async () => ({
    create: ((await import(/* @vite-ignore */ prebuilt('occt-step.js').href)) as { default: StepWasmFactory }).default,
    module: await WebAssembly.compile(readFileSync(prebuilt('occt-step.wasm'))),
  }))();
  const { create, module } = await loaded;
  const data = new Uint8Array(bytes);
  ignoreCurveColors(data);
  const split = splitStep(data, parts);
  const files = split ? Array.from({ length: split.parts }, (_, q) => split.write(q)) : [data];
  const sessions = await Promise.all(files.map((f) => openStep(create, module, f)));
  const boxes = unionBoxes(sessions.map((s) => s.boxes));
  return { ...mergeStep(sessions.map((s) => s.mesh(boxes, 1))), parts: files.length };
}
