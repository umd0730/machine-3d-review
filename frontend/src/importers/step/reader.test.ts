import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StepModel } from './shape';
import type { StepReply, StepRequest } from './worker';

/** 分担・やり直し・中止の手順だけを確かめるための、偽の Worker。 */
class FakeWorker {
  static all: FakeWorker[] = [];
  static maxAlive = 0;
  /** 読込の途中で失敗させる組（0 が1つめの Worker） */
  static failPart: number | null = null;
  static hang = false;
  onmessage: ((ev: { data: StepReply }) => void) | null = null;
  onerror: ((ev: { message: string }) => void) | null = null;
  alive = true;
  ops: StepRequest['op'][] = [];
  private part = 0;
  constructor() {
    FakeWorker.all.push(this);
    FakeWorker.maxAlive = Math.max(FakeWorker.maxAlive, FakeWorker.all.filter((w) => w.alive).length);
  }
  terminate() {
    this.alive = false;
  }
  postMessage(req: StepRequest) {
    this.ops.push(req.op);
    queueMicrotask(() => this.handle(req));
  }
  private reply(data: StepReply) {
    if (this.alive) this.onmessage?.({ data });
  }
  private handle(req: StepRequest) {
    if (req.op === 'load') return this.reply({ type: 'loaded' });
    if (req.op === 'openFile') {
      const others = Array.from({ length: req.parts - 1 }, (_, i) => new Uint8Array([i + 1]));
      this.reply({ type: 'split', others });
      if (req.parts === 1) this.part = -1;
    }
    if (req.op === 'openPart') this.part = req.bytes[0];
    if (FakeWorker.hang) return;
    if (this.part === FakeWorker.failPart) return this.reply({ type: 'error', message: '壊れています' });
    if (req.op === 'mesh') {
      const model: StepModel = { root: { name: `部品${this.part}`, meshes: [], children: [] }, shapes: [] };
      if (this.part >= 0) model.root.name = '分担';
      return this.reply({ type: 'meshed', model });
    }
    this.reply({ type: 'opened', boxes: new Float64Array(8) });
  }
}

let readStep: typeof import('./reader').readStep;
const MB = 1_000_000;

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('navigator', { hardwareConcurrency: 5 }); // 最大4つ
  vi.stubGlobal('location', { href: 'http://localhost/' });
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  Object.assign(FakeWorker, { all: [], maxAlive: 0, failPart: null, hang: false });
  ({ readStep } = await import('./reader'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('STEP の分担読込', () => {
  it('小さなファイルは1つ、大きなファイルは上限までの Worker で読み、終わったら全部止める', async () => {
    expect((await readStep(new ArrayBuffer(1000), 1)).root.name).toBe('部品-1');
    expect(FakeWorker.all).toHaveLength(1);
    expect((await readStep(new ArrayBuffer(10 * MB), 1)).root.name).toBe('分担');
    expect(FakeWorker.all).toHaveLength(5);
    expect(FakeWorker.all.some((w) => w.alive)).toBe(false);
  });

  it.each([0, 2])('%i 番目の組が失敗したら、新しい Worker 1つで分けずに読み直す', async (part) => {
    FakeWorker.failPart = part;
    expect((await readStep(new ArrayBuffer(10 * MB), 1)).root.name).toBe('部品-1');
    expect(FakeWorker.all).toHaveLength(5);
    expect(FakeWorker.all.some((w) => w.alive)).toBe(false);
  });

  it('分けずに読んでも失敗したら、理由を伝える', async () => {
    FakeWorker.failPart = -1;
    await expect(readStep(new ArrayBuffer(1000), 1)).rejects.toThrow('壊れています');
  });

  it('中止したら、読んでいる途中の Worker を止め、読み直しもしない', async () => {
    FakeWorker.hang = true;
    const abort = new AbortController();
    const reading = readStep(new ArrayBuffer(10 * MB), 1, abort.signal);
    await vi.waitFor(() => expect(FakeWorker.all[3]?.ops).toContain('openPart'));
    abort.abort();
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(FakeWorker.all).toHaveLength(4);
    expect(FakeWorker.all.some((w) => w.alive)).toBe(false);
  });

  it('何件同時に読んでも、動かす Worker は上限を超えない', async () => {
    const all = await Promise.all([10 * MB, 1000, 10 * MB, 1000, 1000, 1000].map((n) => readStep(new ArrayBuffer(n), 1)));
    expect(all).toHaveLength(6);
    expect(FakeWorker.maxAlive).toBe(4);
  });

  it('起動に失敗しても、次の読込でやり直せる', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
    await expect(readStep(new ArrayBuffer(1000), 1)).rejects.toThrow('HTTP 404');
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])));
    await expect(readStep(new ArrayBuffer(1000), 1)).resolves.toBeTruthy();
  });
});
