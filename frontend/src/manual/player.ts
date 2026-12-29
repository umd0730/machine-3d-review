// マニュアルの再生。操作を、カーソルの移動 → 一呼吸 → 実行 → 結果を見せる、の順に組み立てて再生画面で動かす。
// 録画ではないため、途中から見るときは、近くの場面の始まりへ戻し、そこまでの操作を見せずに続けて行う。
import { CARD, CARDS, onStage } from './cards';
import { AIM_MS, CARRY_MS, gestureOf, HOVER_MS, KEYCAP_MS, KEY_MS, LOOK_MS, MOVE_MS, ORBIT_MS, PRESS_MS, sceneAt, SETTLE_MS, timelineOf, TYPED_MS, typingMs, WHEEL_MS, type Timeline } from './timeline';
import { STAGE_H, STAGE_W, type CardName, type Manual, type Op, type StageApi, type StageRect, type StageSnapshot, type Target } from './types';

export interface Point {
  x: number;
  y: number;
}

/** 近づいて見せるときの中心と倍率。 */
export interface Focus extends Point {
  k: number;
}

/** 再生画面に重ねて描くもの。 */
export interface Mark {
  /** 操作する場所・変わった場所を囲む枠 */
  ring: StageRect | null;
  cursor: Point | null;
  /** 説明文を添える場所。文はこの範囲に重ねず、すぐ横に出す。null なら画面の下に出す */
  about: StageRect | null;
  /** about が3Dの部品か */
  solid: boolean;
  pressed: boolean;
  /** 動きをつけずに、すぐその位置へ置く（毎フレーム位置を渡すときと、途中から見るとき） */
  instant: boolean;
  /** 今している操作の名前（右クリック・Space キーなど） */
  gesture: string | null;
  /** null なら画面全体を見せる */
  focus: Focus | null;
  /** 画面に重ねる絵 */
  card: { name: CardName; step: number } | null;
  /** 説明文で隠さないもの。ui は1つも隠さず、parts はできれば隠さない */
  ui: StageRect[];
  parts: StageRect[];
  /** カーソルがこれから通る道。ここにも文を出さない */
  path: StageRect[];
  /** この場面で後から出るもの・示す場所。始めから空けておき、同じ文の間は動かさずに済ませる */
  later: View[];
  /** 場面を始めた回数。同じ間は、文を動かさない。0 は、まだ場面を始めていない */
  opened: number;
}

/** ある近づき方で見せる間に、隠さないもの。 */
export interface View {
  focus: Focus | null;
  ui: StageRect[];
  /** 示す3Dの部品 */
  solids: StageRect[];
  /** 操作する・示す場所。運ぶときは、つかむ場所 */
  targets: StageRect[];
  /** カーソルが止まる場所 */
  cursors: Point[];
}
/** 操作1つの間に、画面に出ているものと、操作する・示す場所。 */
interface Step {
  op: Op;
  at: StageRect[];
  ui: StageRect[];
}

export interface PlayerState {
  scene: number;
  /** ready：再生できる、preparing：見せる画面を作っている、failed：操作する場所が見つからない */
  status: 'preparing' | 'ready' | 'failed';
  paused: boolean;
  /** 最後まで見せ終えた */
  finished: boolean;
  /** 前の操作の結果が出そろってから、次に操作するまでの間。ここで画面が変わるのは、マニュアルの不具合（e2e/manual-audit.spec.ts で見つける） */
  still: boolean;
  mark: Mark;
}

/** 近づくときの倍率 */
const ZOOM = 1.75;
const FIND_TIMEOUT_MS = 15_000;
/** 位置が決まるのを待つ、最も長い時間 */
const SETTLE_LIMIT_MS = 1500;
/** 干渉の調べ直しを待つ上限。調べ始めるまでに 0.6 秒ほどあり、遅いPCでは結果が出るまで数秒かかる */
const CHECK_LIMIT_MS = 10_000;
/** 説明文で隠さないものを、見直す間隔。操作の直後は、開いた欄や伸びた表をすぐに避ける */
const LOOK_AROUND_MS = { still: 200, changing: 40 };

export const NO_MARK: Mark = { ring: null, cursor: null, about: null, solid: false, pressed: false, instant: true, gesture: null, focus: null, card: null, ui: [], parts: [], path: [], later: [], opened: 0 };
class Stopped extends Error {}

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const center = (r: StageRect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/** 近づいて見せる範囲。画面の外がはみ出して見えないよう、端で止める。 */
export function focusOn(r: StageRect): Focus {
  const k = clamp(Math.min((STAGE_W * 0.9) / r.w, (STAGE_H * 0.85) / r.h), 1, ZOOM);
  const [w, h] = [STAGE_W / k / 2, STAGE_H / k / 2];
  const c = center(r);
  return { k, x: clamp(c.x, w, STAGE_W - w), y: clamp(c.y, h, STAGE_H - h) };
}
const near = (a: StageRect, b: StageRect) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 3;
const inFocus = (f: Focus, r: StageRect) => Math.abs(center(r).x - f.x) < (STAGE_W / f.k) * 0.46 && Math.abs(center(r).y - f.y) < (STAGE_H / f.k) * 0.46;

/** 次の場所を見せるときの近づき方。近づいているときは、映っている間だけそのままにする。 */
const focusFor = (now: Focus | null, r: StageRect, near?: boolean) => (now && inFocus(now, r) ? now : near ? focusOn(r) : null);
/** 操作するときの近づき方。 */
function focusOf(op: Op, now: Focus | null, r: StageRect | null): Focus | null {
  if (op.do === 'wait' || op.do === 'escape') return now;
  if (!r || op.do === 'orbit' || op.do === 'pan' || op.do === 'wheel' || (op.do === 'look' && !op.near)) return null;
  return focusFor(now, r, op.do === 'type' || op.do === 'look');
}

/** 場面の間に出るものを、近づき方ごとにまとめる。 */
function viewsOf(plan: Step[], from: Focus | null, cursor: Point | null): View[] {
  const views: View[] = [];
  let focus = from;
  for (const { op, at, ui } of plan) {
    focus = focusOf(op, focus, at[0] ?? null);
    let view = views.find((v) => v.focus === focus);
    if (!view) views.push((view = { focus, ui: [], solids: [], targets: [], cursors: [] }));
    if (isSolid(op)) view.solids.push(...at);
    view.targets.push(...at.slice(0, 1));
    // 結果を示す間も、カーソルは前の操作の場所に残る
    if (op.do === 'play') cursor = null;
    else if (op.do !== 'look' && op.do !== 'wait' && op.do !== 'escape' && at.length) cursor = center(at[at.length - 1]);
    if (cursor) view.cursors.push(cursor);
    for (const r of [...(isSolid(op) ? [] : at), ...ui]) if (!view.ui.some((u) => near(u, r))) view.ui.push(r);
  }
  return views;
}

/** 3Dの上でドラッグするときの、カーソルの始まりと終わり。 */
function dragPath(op: Extract<Op, { do: 'orbit' | 'pan' }>, area: StageRect): [Point, Point] {
  if (op.do === 'orbit') {
    // 戻す向きのときは左から始め、どちらに動かしても3Dの範囲に収める
    const from = { x: area.x + area.w * 0.68 - (op.degrees < 0 ? -op.degrees * 3 : 0), y: area.y + area.h * 0.24 };
    return [from, { x: from.x - op.degrees * 3, y: from.y }];
  }
  // 左に寄せて、右に文を出す場所を空ける
  const mid = { x: area.x + area.w * 0.3, y: area.y + area.h * 0.5 };
  return [
    { x: mid.x - op.x / 2, y: mid.y - op.y / 2 },
    { x: mid.x + op.x / 2, y: mid.y + op.y / 2 },
  ];
}
/** カーソルが通る範囲。小さいウィンドウで見るときの、カーソルの大きさの分だけ広げる。 */
const covering = (...points: Point[]): StageRect => {
  const [x, y] = [Math.min(...points.map((p) => p.x)) - 12, Math.min(...points.map((p) => p.y)) - 12];
  return { x, y, w: Math.max(...points.map((p) => p.x)) + 56 - x, h: Math.max(...points.map((p) => p.y)) + 56 - y };
};

const isSolid = (op: Op) => 'at' in op && !!op.at && 'part' in op.at;
/** カーソルが通る道。斜めに動くときに、使わないところまで避けないよう、細かく分ける。 */
const along = (from: Point, to: Point): StageRect[] => {
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 40));
  return Array.from({ length: n + 1 }, (_, i) => covering({ x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n }));
};

export class ManualPlayer {
  readonly timeline: Timeline;
  private run = 0;
  /** 場面の始まりの画面。一度作れば、戻るときに待たせない */
  private starts: (StageSnapshot | undefined)[] = [];
  private state: PlayerState = { scene: 0, status: 'preparing', paused: false, finished: false, still: false, mark: NO_MARK };
  /** 見せている時刻（ミリ秒） */
  private time = 0;
  /** 途中から見るときに、待たずに進める残りの時間 */
  private skip = 0;
  private opened = 0;
  /** 場面ごとの、操作の間に画面に出るもの。見せる前に一度行って調べる */
  private plans: Step[][] = [];
  /** 再生の速さ。1 が標準 */
  speed = 1;

  constructor(
    private readonly stage: StageApi,
    private readonly manual: Manual,
    private readonly onChange: (s: PlayerState) => void,
    private readonly onTime: (ms: number) => void,
  ) {
    this.timeline = timelineOf(manual);
  }

  private set(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }
  private mark(patch: Partial<Mark>) {
    this.set({ mark: { ...this.state.mark, instant: this.skip > 0, ...patch } });
  }
  /** 出ているボタンや文字を調べ直す。開いたメニューや知らせを、説明文で隠さないようにする。 */
  private lookAround(parts = false) {
    const { mark } = this.state;
    if (mark.card) return;
    const ui = this.stage.ui();
    const same = ui.length === mark.ui.length && ui.every((r, i) => near(r, mark.ui[i]));
    if (!same || parts) this.mark({ instant: mark.instant, ui: same ? mark.ui : ui, ...(parts ? { parts: this.stage.parts() } : {}) });
  }
  private setTime(ms: number) {
    this.time = ms;
    // 選んだ時刻まで進めている間の途中の値を伝えると、続けて ←→ を押したときに位置がずれる
    if (this.skip <= 0) this.onTime(ms);
  }

  /** その時刻から見せる。止めていれば、その時刻の画面で止めておく。 */
  seek(ms: number, paused = this.state.paused && !this.state.finished) {
    const run = ++this.run;
    const at = clamp(ms, 0, this.timeline.total);
    const scene = sceneAt(this.timeline, at);
    this.skip = 0;
    this.setTime(at);
    this.set({ scene, status: 'preparing', paused, finished: false, still: false, mark: NO_MARK });
    void this.play(run, scene, at).catch((e: unknown) => {
      if (e instanceof Stopped || run !== this.run) return;
      this.stage.draw(true);
      console.error('マニュアルを再生できません', e);
      this.set({ status: 'failed', mark: NO_MARK });
    });
  }

  /** 再生と一時停止を切り替える。最後まで見た後は、始めから見せる。 */
  toggle() {
    if (this.state.finished) this.seek(0, false);
    else if (this.state.status !== 'failed') this.set({ paused: !this.state.paused });
  }

  dispose() {
    this.run++;
  }

  private async play(run: number, from: number, at: number) {
    const { scenes, total } = this.timeline;
    this.skip = 0;
    this.stage.draw(false);
    await this.prepare(run, from);
    this.stage.draw(true);
    await this.frames(run, 1);
    this.skip = at - scenes[from].start;
    this.setTime(scenes[from].start);
    // 位置を決め終わるまでは準備中とし、途中の画面を見せない
    if (this.skip <= 0) this.set({ status: 'ready' });
    for (let i = from; i < scenes.length; i++) {
      const s = scenes[i];
      if (i > from) {
        this.set({ scene: i, still: false });
        this.stage.tidy();
      }
      // 文を、これから操作する場所の横に先に出し、カーソルを後から向かわせる
      this.open(s.ops[0], this.plans[i]);
      await this.rest(run, s.lead);
      for (const op of s.ops) await this.perform(run, op, true);
      this.mark({ gesture: null });
      await this.rest(run, s.tail);
      // 小数の端数がたまらないよう、場面の切れ目で合わせ直す
      this.setTime(s.end);
    }
    this.setTime(total);
    this.set({ status: 'ready', finished: true, paused: true, mark: { ...this.state.mark, instant: false, focus: null, ring: null, cursor: null, about: null } });
  }

  /** 場面の始まり。文を出す場所と、絵を出すかどうかを決める。文は、場面が終わるまでここから動かさない。 */
  private open(first: Op, plan: Step[]) {
    const opened = ++this.opened;
    if (first.do === 'card') {
      const step = CARDS[first.card][first.step].press ? first.step - 1 : first.step;
      return this.mark({ ring: null, cursor: null, focus: null, about: CARD, solid: false, path: [], card: { name: first.card, step }, ui: [], parts: [], later: [], opened });
    }
    const fromCard = !!this.state.mark.card;
    this.mark({ ring: null, card: null, ...(fromCard ? { cursor: null, about: null } : {}) });
    const about = this.placeOf(first);
    this.lookAround(true);
    const before = this.state.mark;
    // 近づいたまま次の文へ移るのは、続けて近づいて見せるときだけにする。途中から見たときと同じ画面になる
    const focus = focusOf(first, first.do === 'type' || first.do === 'look' ? before.focus : null, about);
    // 近づいてから入力するときは、カーソルも一緒に移す。前の場所に残すと、近づいた画面の中で文とぶつかる
    const cursor = first.do === 'type' && about && focus !== before.focus ? center(about) : before.cursor;
    this.mark({ about, solid: isSolid(first), path: this.pathOf(first), focus, cursor, later: viewsOf(plan, focus, cursor), opened });
  }

  /** すべての場面の操作を、見せずに一度行う。後から出る欄やメニューの場所を先に知り、説明文が途中で動かないようにする。 */
  private async survey(run: number) {
    const { stage } = this;
    const { scenes } = this.timeline;
    let i = this.plans.length;
    if (i === scenes.length) return;
    if (!this.starts[0]) {
      stage.load(this.manual.start());
      await this.frames(run, 3);
      stage.resetView();
      await this.frames(run, 2);
      this.starts[0] = stage.snapshot();
    } else {
      // 途中で別の時刻を選ばれたときは、続きから調べる
      while (!this.starts[i]) i--;
      stage.restore(this.starts[i]!);
      await this.frames(run, 2);
    }
    for (; i < scenes.length; i++) {
      const steps: Step[] = [];
      for (const op of scenes[i].ops) {
        const at = await this.spotsOf(run, op);
        const see = () => void steps.push({ op, at, ui: stage.ui() });
        see();
        // メニューは、押した瞬間に中身が増えてから閉じることがある。描画の遅いPCではその間が長く見えるため、押した瞬間も調べる
        await this.perform(run, op, false, see);
        see();
      }
      await this.calm(run);
      steps.push({ ...steps[steps.length - 1], ui: stage.ui() });
      this.plans[i] = steps;
      stage.tidy();
      if (i + 1 < scenes.length && !scenes[i + 1].resumes) this.starts[i + 1] = stage.snapshot();
    }
  }
  /** 操作する・示す場所。運ぶときは、通る道も入れる。 */
  private async spotsOf(run: number, op: Op): Promise<StageRect[]> {
    const { stage } = this;
    if (op.do === 'wheel') return [covering(center(stage.viewArea()))];
    if (op.do === 'drag') return [await this.settled(run, op.from), await this.settled(run, op.to)];
    if (op.do === 'place') {
      const from = await this.settled(run, op.from);
      return [from, ...along(center(from), stage.spot(op.to))];
    }
    return 'at' in op && op.at ? [await this.settled(run, op.at)] : this.pathOf(op);
  }

  private pathOf(op: Op): StageRect[] {
    return op.do === 'orbit' || op.do === 'pan' ? along(...dragPath(op, this.stage.viewArea())) : [];
  }

  /** その操作をする場所。見つからなければ、今の場所のままにする。 */
  private placeOf(op: Op): StageRect | null {
    const area = this.stage.viewArea();
    const here = this.state.mark.about;
    if (op.do === 'orbit') return covering(...dragPath(op, area));
    if (op.do === 'pan') {
      // 右ドラッグでもホイールでも同じ場所にし、途中で文を動かさない
      const [a, b] = dragPath(op, area);
      return covering({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    }
    if (op.do === 'wheel') return covering(center(area));
    if (op.do === 'play') return null;
    if (op.do === 'drag' || op.do === 'place') return this.stage.rect(op.from) ?? here;
    return ('at' in op && op.at && this.stage.rect(op.at)) || here;
  }

  /** 場面の始まりの画面を作る。前の場面の続きから始めるときは、そこまでを見せずに行う。 */
  private async prepare(run: number, scene: number) {
    await this.survey(run);
    let from = scene;
    while (!this.starts[from]) from--;
    this.stage.restore(this.starts[from]!);
    await this.frames(run, 2);
    for (; from < scene; from++) {
      for (const op of this.timeline.scenes[from].ops) await this.perform(run, op, false);
      await this.frames(run, 2);
      this.stage.tidy();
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
  /** 止めている間は進まない待ち時間。途中から見るときは、その時刻までを待たずに進める。 */
  private async sleep(run: number, ms: number, each?: (at: number) => void) {
    const from = this.time;
    let done = 0;
    if (this.skip > 0) {
      done = Math.min(ms, this.skip);
      this.skip -= done;
      this.setTime(from + done);
      each?.(ms ? done / ms : 1);
      if (this.skip > 0) return;
    }
    if (this.state.status !== 'ready') {
      await this.frames(run, 2);
      this.set({ status: 'ready' });
    }
    let last = performance.now();
    let seen = last;
    while (done < ms) {
      const now = await this.frame();
      this.check(run);
      if (now - seen > (this.state.still ? LOOK_AROUND_MS.still : LOOK_AROUND_MS.changing)) {
        seen = now;
        this.lookAround();
      }
      if (!this.state.paused) {
        done = Math.min(ms, done + Math.max(0, now - last) * this.speed);
        this.setTime(from + done);
        each?.(done / ms);
      }
      last = now;
    }
  }

  /** 操作の後の動き（視点の移動、欄の開閉など）が終わるまで待つ。 */
  private async calm(run: number) {
    // 調べ始める前は画面が止まって見えるため、画面を見比べるだけでは終わりと区別できない
    for (const limit = performance.now() + CHECK_LIMIT_MS; this.stage.checking() && performance.now() < limit; ) await this.frames(run, 1);
    const until = performance.now() + SETTLE_LIMIT_MS;
    const seen = () => JSON.stringify([this.stage.camera(), this.state.mark.card ? null : this.stage.ui()], (_, v: unknown) => (typeof v === 'number' ? Math.round(v) : v));
    for (let last = seen(), same = 0; same < 3 && performance.now() < until; ) {
      await this.frames(run, 1);
      const now = seen();
      same = now === last ? same + 1 : 0;
      last = now;
    }
  }

  /** 何も操作せずに見せる時間。 */
  private async rest(run: number, ms: number) {
    if (!this.state.still) {
      if (this.skip <= 0) {
        await this.calm(run);
        this.lookAround();
      }
      this.set({ still: true });
    }
    await this.sleep(run, ms);
  }
  /** 画面を変える操作を始める。結果が出そろう（次の rest）までは、画面が変わってもよい。 */
  private act() {
    if (this.state.still) this.set({ still: false });
  }

  /** 止めている間は、次の動きを見せずに待つ。選んだ時刻まで進めている間は待たない。 */
  private async resumed(run: number) {
    if (this.skip <= 0) await this.sleep(run, 0);
    while (this.skip <= 0 && this.state.paused) await this.frames(run, 1);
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

  /** 位置が決まってからの場所。開いたばかりのメニュー、3Dに付く印、視点の移動中は、出てからもしばらく動く。 */
  private async settled(run: number, at: Target): Promise<StageRect> {
    const until = performance.now() + SETTLE_LIMIT_MS;
    let last = await this.find(run, at);
    for (let still = 0; still < 3 && performance.now() < until; ) {
      await this.frames(run, 1);
      const r = await this.find(run, at);
      still = Math.hypot(r.x - last.x, r.y - last.y, r.w - last.w, r.h - last.h) < 0.5 ? still + 1 : 0;
      last = r;
    }
    return last;
  }

  /** カーソルを合わせ、押す場所を枠で示す。 */
  private async point(run: number, at: Target, { gesture = null, near }: { gesture?: string | null; near?: boolean } = {}): Promise<void> {
    await this.settled(run, at);
    await this.resumed(run);
    const ring = await this.find(run, at);
    const focus = focusFor(this.state.mark.focus, ring, near);
    this.mark({ ring, about: ring, solid: 'part' in at, cursor: center(ring), gesture, pressed: false, focus, path: [] });
    this.lookAround();
    await this.rest(run, MOVE_MS + HOVER_MS);
  }
  private landing(op: Extract<Op, { do: 'place' }>) {
    const spot = this.stage.landing(op.to);
    if (!spot) throw new Error(`部品を置く場所が決まりません：${JSON.stringify(op)}`);
    return spot;
  }
  private async click(run: number, fn: () => void) {
    this.mark({ pressed: true });
    await this.sleep(run, PRESS_MS);
    if (!this.state.mark.card) this.act();
    fn();
    this.lookAround();
    this.mark({ pressed: false, ring: null, gesture: null });
  }
  private async key(run: number, op: Op) {
    this.mark({ gesture: gestureOf(op), ring: null });
    await this.sleep(run, KEYCAP_MS);
    this.mark({ gesture: null });
  }

  /** shown が false なら、カーソルを出さずに操作だけを続けて行う。pressed は、押した瞬間の画面を調べるときに使う。 */
  private async perform(run: number, op: Op, shown: boolean, pressed?: () => void) {
    const { stage } = this;
    // 絵の中の操作では、アプリの画面は変わらない
    if (shown && op.do !== 'card') this.act();
    switch (op.do) {
      case 'press': {
        const go = () => stage.press(op.at, { right: op.button === 'right', ctrl: op.ctrl });
        if (!shown) {
          await this.find(run, op.at);
          await this.frames(run, 1);
          go();
          pressed?.();
          return this.frames(run, 1);
        }
        await this.find(run, op.at);
        await this.point(run, op.at, { gesture: gestureOf(op) });
        await this.click(run, go);
        return this.sleep(run, SETTLE_MS);
      }
      case 'type': {
        if (shown) {
          await this.point(run, op.at, { near: true });
          this.act();
          let typed = 0;
          const typing = typingMs(op);
          if (typing)
            await this.sleep(run, typing, (at) => {
              const n = Math.min(op.text.length - 1, Math.floor((at * typing) / KEY_MS) + 1);
              if (n > typed) stage.type(op.at, op.text.slice(0, (typed = n)));
            });
        } else await this.find(run, op.at);
        stage.type(op.at, op.text);
        if (shown) await this.sleep(run, TYPED_MS);
        else await this.frames(run, 1);
        if (op.enter) stage.enter(op.at);
        pressed?.();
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
        await this.point(run, op.from, { gesture: gestureOf(op) });
        this.act();
        this.mark({ pressed: true });
        await this.sleep(run, PRESS_MS);
        const ring = await this.find(run, op.to);
        this.mark({ ring, about: ring, cursor: center(ring) });
        await this.sleep(run, MOVE_MS + HOVER_MS);
        await stage.drag(op.from, op.to);
        this.check(run);
        this.mark({ pressed: false, ring: null, gesture: null });
        return this.sleep(run, SETTLE_MS);
      }
      case 'place': {
        if (!shown) {
          await this.find(run, op.from);
          stage.pick(op.from);
          await this.frames(run, 3);
          stage.carry(this.landing(op).at, true);
          return this.frames(run, 1);
        }
        await this.point(run, op.from, { gesture: gestureOf(op) });
        this.act();
        this.mark({ pressed: true });
        await this.sleep(run, PRESS_MS);
        stage.pick(op.from);
        await this.frames(run, 3);
        const { at: to, rect } = this.landing(op);
        const from = this.state.mark.cursor ?? to;
        // 運ぶ途中のカーソルと、文を重ねない
        this.mark({ ring: null, about: rect, solid: true, path: along(from, to) });
        await this.sleep(run, HOVER_MS);
        await this.sleep(run, CARRY_MS, (at) => {
          const cursor = { x: from.x + (to.x - from.x) * ease(at), y: from.y + (to.y - from.y) * ease(at) };
          stage.carry(cursor);
          this.mark({ instant: true, cursor });
        });
        await this.sleep(run, AIM_MS);
        stage.carry(to, true);
        this.mark({ pressed: false, gesture: null });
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
        const [from, to] = dragPath(op, stage.viewArea());
        this.mark({ ring: null, about: this.placeOf(op), solid: false, path: this.pathOf(op), cursor: from, gesture: gestureOf(op), focus: null });
        await this.sleep(run, MOVE_MS + HOVER_MS);
        this.mark({ pressed: true });
        await this.sleep(run, ORBIT_MS, (at) => {
          turn(ease(at));
          this.mark({ instant: true, cursor: { ...from, x: from.x + (to.x - from.x) * ease(at) } });
        });
        this.mark({ pressed: false, gesture: null });
        return this.sleep(run, SETTLE_MS);
      }
      case 'pan': {
        const v = stage.camera();
        if (!v) return;
        const move = (at: number) => stage.setCamera(stage.panned(v, op.x * at, op.y * at));
        if (!shown) return move(1);
        const [from] = dragPath(op, stage.viewArea());
        this.mark({ ring: null, about: this.placeOf(op), solid: false, path: this.pathOf(op), cursor: from, gesture: gestureOf(op), focus: null });
        await this.sleep(run, MOVE_MS + HOVER_MS);
        this.mark({ pressed: true });
        await this.sleep(run, ORBIT_MS, (at) => {
          move(ease(at));
          this.mark({ instant: true, cursor: { x: from.x + op.x * ease(at), y: from.y + op.y * ease(at) } });
        });
        this.mark({ pressed: false, gesture: null });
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
        this.mark({ ring: null, about: this.placeOf(op), solid: false, path: [], gesture: gestureOf(op), cursor: center(stage.viewArea()), focus: null });
        await this.sleep(run, MOVE_MS + HOVER_MS);
        await this.sleep(run, WHEEL_MS, (at) => zoom(ease(at)));
        this.mark({ gesture: null });
        return this.sleep(run, SETTLE_MS);
      }
      case 'escape': {
        if (shown) await this.key(run, op);
        stage.escape();
        return shown ? this.sleep(run, SETTLE_MS) : this.frames(run, 1);
      }
      case 'play': {
        const cycle = stage.cycle();
        if (Math.abs(cycle - op.seconds) > 0.02) console.error(`マニュアルの秒数が、装置の動きと違います：${op.seconds} → ${cycle.toFixed(2)}`);
        if (!shown) {
          stage.setTime(cycle);
          return this.frames(run, 1);
        }
        this.mark({ cursor: null, about: null, path: [], focus: null });
        await this.key(run, op);
        await this.sleep(run, op.seconds * 1000, (at) => stage.setTime(at * cycle));
        return this.sleep(run, SETTLE_MS);
      }
      case 'wait':
        await this.find(run, op.at);
        return;
      case 'look': {
        if (shown) await this.resumed(run);
        if (!shown) return void (op.at && (await this.find(run, op.at)));
        const ring = op.at ? await this.settled(run, op.at) : null;
        this.lookAround(true);
        this.mark({ ring, about: ring ?? this.state.mark.about, solid: ring ? isSolid(op) : this.state.mark.solid, path: [], gesture: null, focus: ring && focusOf(op, this.state.mark.focus, ring) });
        return this.rest(run, LOOK_MS);
      }
      case 'card': {
        if (!shown) return;
        const { press } = CARDS[op.card][op.step];
        const next = () => this.mark({ card: { name: op.card, step: op.step } });
        if (press) {
          await this.resumed(run);
          this.mark({ ring: onStage(press), cursor: center(onStage(press)) });
          await this.rest(run, MOVE_MS + HOVER_MS);
          await this.click(run, next);
        } else next();
        return this.rest(run, LOOK_MS);
      }
    }
  }
}
