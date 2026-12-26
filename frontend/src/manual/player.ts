// マニュアルの再生。手順の操作を、カーソルの移動 → 一呼吸 → 実行 → 結果を見せる、の順に組み立てて再生画面で動かす。
// 「次へ」を押すまで同じ手順をくり返し、くり返すたびに、その手順の始まりの画面へ戻す。
import type { Manual, Op, StageApi, StageRect, StageSnapshot, Target } from './types';

export interface Point {
  x: number;
  y: number;
}

/** 再生画面に重ねて描くもの。 */
export interface Mark {
  /** 操作する場所・変わった場所を囲む枠 */
  ring: StageRect | null;
  cursor: Point | null;
  pressed: boolean;
  /** 毎フレーム位置を渡すとき。画面側で動きをなめらかにすると遅れるため、そのまま置く */
  follow: boolean;
  /** 見ただけでは分からない操作の名前（右クリック・ホイールなど） */
  hint: string | null;
}

export interface PlayerState {
  step: number;
  /** ready：再生中、preparing：始まりの画面を作っている、failed：操作する場所が見つからない */
  status: 'preparing' | 'ready' | 'failed';
  paused: boolean;
  /** 手順を最後まで見せ終えた */
  finished: boolean;
  mark: Mark;
}

/** カーソルが動く時間。画面側の transition と揃える */
export const MOVE_MS = 650;
const HOVER_MS = 300;
const PRESS_MS = 180;
const SETTLE_MS = 650;
const LOOK_MS = 1900;
const KEY_MS = 170;
const DRAG_MS = 1600;
/** くり返す前に、終わりの画面を見せておく時間 */
const HOLD_MS = 2200;
const FIND_TIMEOUT_MS = 15_000;

const NO_MARK: Mark = { ring: null, cursor: null, pressed: false, follow: false, hint: null };
class Stopped extends Error {}

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const center = (r: StageRect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export class ManualPlayer {
  private run = 0;
  /** 手順ごとの始まりの画面。一度作れば、戻るときやくり返すときに待たせない */
  private starts: (StageSnapshot | undefined)[] = [];
  private state: PlayerState = { step: 0, status: 'preparing', paused: false, finished: false, mark: NO_MARK };

  constructor(
    private readonly stage: StageApi,
    private readonly manual: Manual,
    private readonly onChange: (s: PlayerState) => void,
  ) {}

  private set(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }
  private mark(patch: Partial<Mark>) {
    this.set({ mark: { ...this.state.mark, ...patch } });
  }

  /** 手順を始めから見せる。 */
  show(step: number) {
    const run = ++this.run;
    this.set({ step, status: 'preparing', paused: false, finished: false, mark: NO_MARK });
    void this.play(run, step).catch((e: unknown) => {
      if (e instanceof Stopped || run !== this.run) return;
      console.error('マニュアルを再生できません', e);
      this.set({ status: 'failed', mark: NO_MARK });
    });
  }

  setPaused(paused: boolean) {
    this.set({ paused });
    if (this.running) this.stage.setPlaying(!paused);
  }

  dispose() {
    this.run++;
  }

  private running = false;

  private async play(run: number, step: number) {
    this.running = false;
    this.stage.setPlaying(false);
    await this.prepare(run, step);
    this.set({ status: 'ready' });
    for (;;) {
      await this.sleep(run, 500);
      for (const op of this.manual.steps[step].ops) await this.perform(run, op, true);
      this.set({ finished: true });
      await this.sleep(run, HOLD_MS);
      this.mark(NO_MARK);
      await this.prepare(run, step);
    }
  }

  /** 手順の始まりの画面を作る。前の手順を、見せずに続けて実行する。 */
  private async prepare(run: number, step: number) {
    const { steps } = this.manual;
    if (!this.starts[0]) {
      this.stage.load(this.manual.start());
      await this.frames(run, 3);
      this.stage.resetView();
      await this.frames(run, 2);
      this.starts[0] = this.stage.snapshot();
    }
    let from = step;
    while (!this.starts[from]) from--;
    this.stage.restore(this.starts[from]!);
    await this.frames(run, 2);
    for (let i = from; i < step; i++) {
      for (const op of steps[i].ops) await this.perform(run, op, false);
      await this.frames(run, 2);
      if (!steps[i + 1].resumes) this.starts[i + 1] = this.stage.snapshot();
    }
  }

  private check(run: number) {
    if (run !== this.run) throw new Stopped();
  }
  private frame = () => new Promise<number>((done) => requestAnimationFrame(done));
  private async frames(run: number, n: number) {
    for (let i = 0; i < n; i++) await this.frame();
    this.check(run);
  }
  /** 止めている間は進まない待ち時間。 */
  private async sleep(run: number, ms: number, each?: (at: number) => void) {
    let left = ms;
    let last = performance.now();
    while (left > 0) {
      const now = await this.frame();
      this.check(run);
      if (!this.state.paused) left -= Math.max(0, now - last);
      last = now;
      each?.(Math.min(1, 1 - left / ms));
    }
  }

  private async find(run: number, at: Target): Promise<StageRect> {
    const until = performance.now() + FIND_TIMEOUT_MS;
    for (;;) {
      const r = this.stage.rect(at);
      if (r) return r;
      if (performance.now() > until) throw new Error(`操作する場所がありません：${JSON.stringify(at)}`);
      await this.frame();
      this.check(run);
    }
  }

  /** カーソルを合わせ、押す場所を枠で示す。 */
  private async point(run: number, at: Target, hint: string | null = null): Promise<Point> {
    await this.find(run, at);
    // 開いたばかりのメニューなどは、位置が決まるまで1〜2フレームかかる
    await this.frames(run, 2);
    const ring = await this.find(run, at);
    const cursor = center(ring);
    this.mark({ ring, cursor, hint, pressed: false });
    await this.sleep(run, MOVE_MS + HOVER_MS);
    return cursor;
  }
  private async click(run: number, fn: () => void) {
    this.mark({ pressed: true });
    await this.sleep(run, PRESS_MS);
    fn();
    this.mark({ pressed: false, ring: null, hint: null });
  }

  /** shown が false なら、カーソルを出さずに操作だけを続けて行う。 */
  private async perform(run: number, op: Op, shown: boolean) {
    const { stage } = this;
    switch (op.do) {
      case 'press': {
        const go = () => stage.press(op.at, { right: op.button === 'right', ctrl: op.ctrl });
        if (!shown) {
          await this.find(run, op.at);
          await this.frames(run, 1);
          go();
          return this.frames(run, 1);
        }
        await this.point(run, op.at, op.button === 'right' ? '右クリック' : op.ctrl ? 'Ctrl を押しながら' : null);
        await this.click(run, go);
        return this.sleep(run, SETTLE_MS);
      }
      case 'type': {
        if (shown) {
          await this.point(run, op.at);
          this.mark({ pressed: false });
          if (!op.paste)
            for (let i = 1; i < op.text.length; i++) {
              stage.type(op.at, op.text.slice(0, i));
              await this.sleep(run, KEY_MS);
            }
        } else await this.find(run, op.at);
        stage.type(op.at, op.text);
        if (shown) await this.sleep(run, 450);
        else await this.frames(run, 1);
        if (op.enter) stage.enter(op.at);
        if (!shown) return this.frames(run, 1);
        this.mark({ ring: null });
        return this.sleep(run, SETTLE_MS);
      }
      case 'drag': {
        if (!shown) {
          await this.find(run, op.from);
          await stage.drag(op.from, op.to);
          return this.frames(run, 1);
        }
        await this.point(run, op.from, 'ドラッグ');
        this.mark({ pressed: true });
        await this.sleep(run, PRESS_MS);
        const ring = await this.find(run, op.to);
        this.mark({ ring, cursor: center(ring) });
        await this.sleep(run, MOVE_MS + HOVER_MS);
        await stage.drag(op.from, op.to);
        this.check(run);
        this.mark({ pressed: false, ring: null, hint: null });
        return this.sleep(run, SETTLE_MS);
      }
      case 'orbit': {
        const v = stage.camera();
        if (!v) return;
        const [dx, dy] = [v.position[0] - v.target[0], v.position[1] - v.target[1]];
        const turn = (at: number) => {
          const a = (op.degrees * at * Math.PI) / 180;
          stage.setCamera({ ...v, position: [v.target[0] + dx * Math.cos(a) - dy * Math.sin(a), v.target[1] + dx * Math.sin(a) + dy * Math.cos(a), v.position[2]] });
        };
        if (!shown) return turn(1);
        const area = stage.viewArea();
        // 戻す向きのときは左から始め、どちらに動かしても3Dの範囲に収める
        const from = { x: area.x + area.w * 0.68 - (op.degrees < 0 ? -op.degrees * 3 : 0), y: area.y + area.h * 0.24 };
        this.mark({ ring: null, cursor: from, hint: 'ドラッグ' });
        await this.sleep(run, MOVE_MS + HOVER_MS);
        this.mark({ pressed: true, follow: true });
        await this.sleep(run, DRAG_MS, (at) => {
          turn(ease(at));
          this.mark({ cursor: { ...from, x: from.x - op.degrees * 3 * ease(at) } });
        });
        this.mark({ pressed: false, follow: false, hint: null });
        return this.sleep(run, SETTLE_MS);
      }
      case 'wheel': {
        const v = stage.camera();
        if (!v) return;
        const zoom = (at: number) => {
          const k = 1 + (op.scale - 1) * at;
          stage.setCamera({ ...v, position: v.position.map((p, i) => v.target[i] + (p - v.target[i]) * k) as typeof v.position });
        };
        if (!shown) return zoom(1);
        this.mark({ ring: null, hint: 'ホイール', cursor: center(stage.viewArea()) });
        await this.sleep(run, MOVE_MS + HOVER_MS);
        await this.sleep(run, DRAG_MS * 0.7, (at) => zoom(ease(at)));
        this.mark({ hint: null });
        return this.sleep(run, SETTLE_MS);
      }
      case 'escape': {
        if (shown) {
          this.mark({ hint: 'Esc' });
          await this.sleep(run, 700);
        }
        stage.escape();
        this.mark({ hint: null, ring: null });
        return shown ? this.sleep(run, SETTLE_MS) : this.frames(run, 1);
      }
      case 'play': {
        const at: Target = { css: '[data-testid="play"]' };
        if (!shown) {
          await this.find(run, at);
          stage.seekEnd();
          return this.frames(run, 1);
        }
        await this.point(run, at);
        this.running = true;
        await this.click(run, () => stage.press(at, {}));
        while (this.state.paused || stage.isPlaying()) {
          await this.frame();
          this.check(run);
        }
        this.running = false;
        return this.sleep(run, SETTLE_MS);
      }
      case 'wait':
        await this.find(run, op.at);
        return;
      case 'look': {
        const ring = op.at ? await this.find(run, op.at) : null;
        if (!shown) return;
        this.mark({ ring, hint: null });
        await this.sleep(run, LOOK_MS);
      }
    }
  }
}
