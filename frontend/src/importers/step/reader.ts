// STEP の読込。大きなファイルは立体ごとの組に分け、複数の Worker で同時に読む。
//
// 1. 1つめの Worker がファイルを組に分け、残りの Worker へ渡す
// 2. 全部の Worker が自分の組を開き、外形を返す。三角形の細かさは全体の外形で決まるため、ここで合わせる
// 3. 全部の Worker が、合わせた外形で三角形に分ける
//
// 分けられない・結果が食い違う・途中で失敗したときは、1つの Worker で分けずに読み直す。
// Worker は1ファイルごとに使い捨てる（WASM のメモリは縮められず、確実に返すには終了させるしかない）。
import { mergeStep, type StepModel } from './shape';
import { unionBoxes } from './split';
import type { StepReply, StepRequest } from './worker';

/** 同時に動かす Worker の上限。画面の処理のために1つ空ける。 */
const MAX_WORKERS = Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
/** Worker を1つ増やすのに必要なファイルの大きさ。小さいと、起動や受け渡しのほうが長くなる。 */
const BYTES_PER_WORKER = 250_000;
/** 使わなくなった読込部品を片付けるまでの時間（ミリ秒）。 */
const IDLE_MS = 60_000;

class StepWorker {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private replies: StepReply[] = [];
  private waiter: { resolve: (r: StepReply) => void; reject: (e: Error) => void } | null = null;
  private failure: Error | null = null;
  readonly ready: Promise<unknown>;

  constructor(module: Promise<WebAssembly.Module>) {
    this.worker.onmessage = (ev: MessageEvent<StepReply>) => this.push(ev.data);
    this.worker.onerror = (e) => this.fail(new Error(`STEP 読込部品を起動できません：${e.message ?? ''}`));
    this.ready = module.then((m) => {
      this.send({ op: 'load', url: `${occtUrl()}occt-step.js`, module: m });
      return this.receive('loaded');
    });
    this.ready.catch((e: Error) => this.fail(e)); // 使うときに改めて知らせる
  }

  get failed() {
    return this.failure !== null;
  }

  send(req: StepRequest, transfer: Transferable[] = []) {
    this.worker.postMessage(req, transfer);
  }

  /** 次の返事を待つ。 */
  async receive<T extends StepReply['type']>(type: T): Promise<Extract<StepReply, { type: T }>> {
    if (this.failure) throw this.failure;
    const r = this.replies.shift() ?? (await new Promise<StepReply>((resolve, reject) => (this.waiter = { resolve, reject })));
    if (r.type === 'error') throw new Error(r.message);
    if (r.type !== type) throw new Error(`STEP 読込部品の返事が想定と違います（${r.type}）`);
    return r as Extract<StepReply, { type: T }>;
  }

  private push(r: StepReply) {
    const w = this.waiter;
    this.waiter = null;
    if (w) w.resolve(r);
    else this.replies.push(r);
  }

  /** 待っている処理を失敗させ、Worker を終了する。 */
  fail(e: Error) {
    this.failure ??= e;
    this.worker.terminate();
    this.waiter?.reject(this.failure);
    this.waiter = null;
  }
}

const occtUrl = () => new URL('occt/', new URL(import.meta.env.BASE_URL, location.href)).href;

let modulePromise: Promise<WebAssembly.Module> | null = null;
let spares: StepWorker[] = [];
let idleTimer: ReturnType<typeof setTimeout> | undefined;

async function compile(): Promise<WebAssembly.Module> {
  const res = await fetch(`${occtUrl()}occt-step.wasm`);
  if (!res.ok) throw new Error(`STEP 読込部品を読めません（HTTP ${res.status}）`);
  return WebAssembly.compile(await res.arrayBuffer());
}

function startWorker(): StepWorker {
  modulePromise ??= compile().catch((e: unknown) => {
    modulePromise = null; // 次の取込でやり直せるようにする
    throw e;
  });
  return new StepWorker(modulePromise);
}

/**
 * 読込部品を先に起動しておく。ファイルを選んでいる間に済ませ、読込の待ち時間を減らす。
 * すぐに選ばれたときに読込と取り合わないよう、起動は1つずつ段階を踏む。
 */
export function prepareStepReader() {
  scheduleCleanup();
  if (modulePromise) return;
  void warmUp().then(() => {
    if (busy === 0 && modulePromise) while (spares.length < MAX_WORKERS) spares.push(startWorker());
  });
}

/**
 * 小さな STEP を試しに読む。初回は WASM の関数を使うたびにコンパイルが入り、2倍ほど遅い。
 * コンパイルの結果は全部の Worker で共有されるため、専用の Worker で先に済ませておく。
 */
async function warmUp() {
  const w = startWorker();
  try {
    const res = await fetch(`${occtUrl()}warmup.step`);
    if (!res.ok) return;
    const bytes = new Uint8Array(await res.arrayBuffer());
    await w.ready;
    w.send({ op: 'warmUp', bytes }, [bytes.buffer]);
    await w.receive('warmed');
  } catch (e) {
    console.warn('STEP 読込部品の準備に失敗しました（読込は続けられます）', e);
  } finally {
    w.fail(new Error('STEP 読込部品の準備を終えました'));
  }
}

function scheduleCleanup() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (busy > 0) return scheduleCleanup();
    for (const w of spares) w.fail(new Error('STEP 読込部品を終了しました'));
    spares = [];
    modulePromise = null;
  }, IDLE_MS);
}

// ---- 複数ファイルを同時に読むときの、Worker の割り当て ----

let busy = 0;
const queue: (() => void)[] = [];

/** 空いている Worker を、多くても count だけ確保する。1つも空いていなければ待つ。 */
async function hire(count: number): Promise<StepWorker[]> {
  while (busy >= MAX_WORKERS) await new Promise<void>((resolve) => queue.push(resolve));
  spares = spares.filter((w) => !w.failed); // 起動に失敗したものは捨て、やり直す
  const crew = Array.from({ length: Math.min(count, MAX_WORKERS - busy) }, () => spares.pop() ?? startWorker());
  busy += crew.length;
  return crew;
}

function dismiss(crew: StepWorker[]) {
  if (crew.length === 0) return;
  for (const w of crew) w.fail(new Error('STEP の読込を終了しました'));
  busy -= crew.length;
  for (const next of queue.splice(0)) next();
  scheduleCleanup();
}

/** crew で分担して読む。使わない Worker は crew から外して返す。 */
async function readWith(crew: StepWorker[], bytes: Uint8Array<ArrayBuffer>, unitScale: number, transfer: Transferable[]): Promise<StepModel> {
  const lead = crew[0];
  await lead.ready;
  lead.send({ op: 'openFile', bytes, parts: crew.length }, transfer);
  const { others } = await lead.receive('split');
  dismiss(crew.splice(1 + others.length)); // 組が少なければ、余った Worker を次のファイルへ回す
  const opened = await Promise.all(
    crew.map(async (w, i) => {
      if (i > 0) {
        await w.ready;
        w.send({ op: 'openPart', bytes: others[i - 1] }, [others[i - 1].buffer]);
      }
      return (await w.receive('opened')).boxes;
    }),
  );
  const boxes = unionBoxes(opened);
  const models = await Promise.all(
    crew.map(async (w) => {
      w.send({ op: 'mesh', boxes, unitScale });
      return (await w.receive('meshed')).model;
    }),
  );
  return mergeStep(models);
}

/** STEP を読む。signal で中止すると、読んでいる途中の Worker も止める。 */
export async function readStep(buffer: ArrayBuffer, unitScale: number, signal?: AbortSignal): Promise<StepModel> {
  const run = async (count: number, transfer: Transferable[]) => {
    const crew = await hire(count);
    const stop = () => crew.forEach((w) => w.fail(new Error('読込を中止しました')));
    signal?.addEventListener('abort', stop);
    try {
      signal?.throwIfAborted();
      return await readWith(crew, new Uint8Array(buffer), unitScale, transfer);
    } finally {
      signal?.removeEventListener('abort', stop);
      dismiss(crew);
    }
  };
  const count = Math.floor(buffer.byteLength / BYTES_PER_WORKER);
  if (count >= 2 && MAX_WORKERS >= 2) {
    try {
      return await run(count, []); // やり直せるよう、元のデータは渡さずに写しを送る
    } catch (e) {
      signal?.throwIfAborted();
      console.warn('STEP を分けて読めなかったため、1つの Worker で読み直します', e);
    }
  }
  return run(1, [buffer]);
}
