// STEP を読む Web Worker。大きなファイルは複数の Worker で分担する（手順は reader.ts）。
import { ignoreCurveColors } from './colors';
import { openStep, type StepSession, type StepWasmFactory } from './session';
import type { StepModel } from './shape';
import { splitStep } from './split';

export type StepRequest =
  | { op: 'load'; url: string; module: WebAssembly.Module }
  /** 小さな STEP を試しに読む */
  | { op: 'warmUp'; bytes: Uint8Array<ArrayBuffer> }
  /** ファイル全体を受け取る。parts が2以上なら分け、2つめ以降の組を返してから、1つめの組を開く */
  | { op: 'openFile'; bytes: Uint8Array<ArrayBuffer>; parts: number }
  | { op: 'openPart'; bytes: Uint8Array<ArrayBuffer> }
  | { op: 'mesh'; boxes: Float64Array; unitScale: number };

export type StepReply =
  | { type: 'loaded' }
  | { type: 'warmed' }
  | { type: 'split'; others: Uint8Array<ArrayBuffer>[] }
  | { type: 'opened'; boxes: Float64Array }
  | { type: 'meshed'; model: StepModel }
  | { type: 'error'; message: string };

let create: StepWasmFactory;
let module: WebAssembly.Module;
let session: StepSession;

const reply = (message: StepReply, transfer: Transferable[] = []) => postMessage(message, { transfer });

async function handle(req: StepRequest) {
  switch (req.op) {
    case 'load':
      module = req.module;
      create = ((await import(/* @vite-ignore */ req.url)) as { default: StepWasmFactory }).default;
      return reply({ type: 'loaded' });
    case 'warmUp':
      for (let i = 0; i < 3; i++) {
        const trial = await openStep(create, module, req.bytes);
        trial.mesh(trial.boxes, 1);
      }
      return reply({ type: 'warmed' });
    case 'openFile': {
      let bytes = req.bytes;
      ignoreCurveColors(bytes);
      const split = splitStep(bytes, req.parts);
      const others = split ? Array.from({ length: split.parts - 1 }, (_, i) => split.write(i + 1)) : [];
      reply({ type: 'split', others }, others.map((o) => o.buffer));
      if (split) bytes = split.write(0);
      session = await openStep(create, module, bytes);
      return reply({ type: 'opened', boxes: session.boxes });
    }
    case 'openPart':
      session = await openStep(create, module, req.bytes);
      return reply({ type: 'opened', boxes: session.boxes });
    case 'mesh': {
      const model = session.mesh(req.boxes, req.unitScale);
      const transfer = model.shapes.flatMap((s) => [s.position.buffer, s.normal.buffer, ...s.groups.map((g) => g.index.buffer)]);
      return reply({ type: 'meshed', model }, transfer as ArrayBuffer[]);
    }
  }
}

onmessage = (ev: MessageEvent<StepRequest>) => {
  handle(ev.data).catch((e: unknown) => reply({ type: 'error', message: e instanceof Error ? e.message : 'STEP の内容を処理できませんでした' }));
};
