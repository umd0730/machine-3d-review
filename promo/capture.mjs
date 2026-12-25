// 各カットをアプリの実画面から連番画像として撮影する。
//   node promo/capture.mjs [カット名...]   DRAFT=1 で 12fps・等倍の下書き
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FPS, WORK, openApp, outDir, saveJson, screenshot } from './harness.mjs';
import * as machine from './machine.mjs';

const DRAFT = !!process.env.DRAFT;
const STRIDE = Number(process.env.STRIDE ?? (DRAFT ? 5 : 1));
const DPR = Number(process.env.DPR ?? (DRAFT ? 1 : 3));
const DPR_UI = Number(process.env.DPR ?? (DRAFT ? 1 : 4)); // 操作へ大きく寄るカットは、文字がぼけないよう高い解像度で撮る

/** 数値の入力欄（単位まで含む外枠） */
const field = (sel) => `div:has(> ${sel})`;

/** ページ内の補助関数。 */
function pageHelpers(lensN) {
  window.LENS_N = lensN;
  const ease = {
    lin: (x) => x,
    io: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
    out: (x) => 1 - Math.pow(1 - x, 4),
    in: (x) => x * x * x,
    sine: (x) => 0.5 - 0.5 * Math.cos(Math.PI * x),
    back: (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2),
  };
  /** キーフレーム [[時刻, 値|配列, イージング], …] を補間する。 */
  window.K = (t, keys) => {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [t1, v1, e = 'io'] = keys[i];
      const [t0, v0] = keys[i - 1];
      if (t <= t1) {
        const k = ease[e]((t - t0) / (t1 - t0));
        return Array.isArray(v0) ? v0.map((v, j) => v + (v1[j] - v) * k) : v0 + (v1 - v0) * k;
      }
    }
    return keys[keys.length - 1][1];
  };
  /** 球面座標のカメラ。th・ph は度（ph=0 が真上）。 */
  window.orbit = ([th, ph, r, shift = 0], tgt) => {
    const a = (th * Math.PI) / 180, p = (ph * Math.PI) / 180;
    // shift：被写体を画面の右へ寄せる量（mm）。左側をコピーの余白にする
    const target = [tgt[0] - shift * Math.cos(a), tgt[1], tgt[2] + shift * Math.sin(a)];
    return { position: [target[0] + r * Math.sin(p) * Math.sin(a), target[1] + r * Math.cos(p), target[2] + r * Math.sin(p) * Math.cos(a)], target };
  };
  window.UI = () => M.ui.getState();
  window.DOC = () => M.doc.getState();
  window.edit = (fn) => DOC().apply('撮影', fn);
  window.settle = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); }); };
  /** 映画的カット用にカメラを直接指定する（画角・投影中心も上書き）。 */
  window.FILM = null;
  const scene = window.SCENE;
  const base = scene.onBeforeRender;
  scene.onBeforeRender = (r, s, c) => {
    base(r, s, c);
    if (c.isPerspectiveCamera && window.SMOOTH && !window.FILM && c.view) {
      // パネル開閉で表示位置が一瞬で切り替わるのを、撮影時だけなめらかにつなぐ
      const g = (window.VT = { ...c.view }), v = (window.VC ??= { ...g });
      for (const k of ['fullWidth', 'fullHeight', 'offsetX', 'offsetY']) v[k] += (g[k] - v[k]) * (1 - Math.exp(-SMOOTH * 11));
      c.setViewOffset(v.fullWidth, v.fullHeight, v.offsetX, v.offsetY, innerWidth, innerHeight);
      return;
    }
    if (!c.isPerspectiveCamera || !window.FILM) return;
    const f = window.FILM;
    c.position.set(...f.position);
    c.up.set(0, 1, 0);
    c.lookAt(...f.target);
    if (f.roll) c.rotateZ((f.roll * Math.PI) / 180);
    c.fov = f.fov ?? 35;
    if (window.LENS) {
      const [lx, ly, z, jx, jy] = window.LENS, px = 1 / GLR.getPixelRatio(), h = 2 * Math.tan((c.fov * Math.PI) / 360) * z;
      c.translateX(lx); c.translateY(ly);
      c.setViewOffset(innerWidth, innerHeight, (-lx / h) * innerHeight + jx * px, (ly / h) * innerHeight + jy * px, innerWidth, innerHeight);
      c.updateProjectionMatrix(); c.updateMatrixWorld(true);
      return;
    }
    const k = f.offset ?? 0;
    if (!window.VIEW0 && c.view) window.VIEW0 = { ...c.view };
    const v = window.APPVIEW;
    if (k > 0 && v) {
      const W = innerWidth, H = innerHeight, L = (a, b) => a + (b - a) * k;
      c.setViewOffset(L(W, v.fullWidth), L(H, v.fullHeight), L(0, v.offsetX), L(0, v.offsetY), W, H);
    } else c.clearViewOffset();
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
  };
  scene.onAfterRender = (_r, _s, c) => { const g = window.VT; if (g) { c.setViewOffset(g.fullWidth, g.fullHeight, g.offsetX, g.offsetY, innerWidth, innerHeight); window.VT = null; } };
  /**
   * 被写界深度：レンズ上の位置を少しずつずらして何度も描き、明るさを平均する（縁がにじまない）。
   * FILM.lens = { focus: 合焦距離mm, r: レンズ半径mm, n: 描画回数 }
   */
  window.lensSetup = async () => {
    const url = performance.getEntriesByType('resource').map((e) => e.name).find((u) => /deps\/three\.js/.test(u));
    const T = await import(url), size = GLR.getDrawingBufferSize(new T.Vector2());
    const rt = (o) => new T.WebGLRenderTarget(size.x, size.y, { type: T.HalfFloatType, ...o });
    const one = rt({}), sum = rt({ depthBuffer: false, type: T.FloatType });
    const quad = (m) => { const sc = new T.Scene(); sc.add(new T.Mesh(new T.PlaneGeometry(2, 2), m)); return sc; };
    const add = new T.MeshBasicMaterial({ map: one.texture, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    const out = new T.MeshBasicMaterial({ map: sum.texture, depthTest: false, depthWrite: false });
    const cam2 = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), qa = quad(add), qo = quad(out), black = new T.Color(0, 0, 0), old = new T.Color();
    const draw = (window.GLR0 ??= GLR.render.bind(GLR));
    GLR.render = (s, c) => {
      const f = window.FILM;
      if (!c.isPerspectiveCamera) return;
      if (!f?.lens) return draw(s, c);
      const { focus, r, n } = f.lens, alpha = GLR.getClearAlpha();
      GLR.getClearColor(old);
      add.color.setScalar(1 / n);
      const shadow = GLR.shadowMap.autoUpdate;
      for (let i = 0; i < n; i++) {
        const a = i * 2.39996323, d = r * Math.sqrt((i + 0.5) / n);
        window.LENS = [Math.cos(a) * d, Math.sin(a) * d, focus, (((i + 0.5) * 0.7548777) % 1) - 0.5, (((i + 0.5) * 0.5698403) % 1) - 0.5]; // 後ろの2つは輪郭をなめらかにする1画素未満のずれ
        GLR.setRenderTarget(one); GLR.setClearColor(old, 1); GLR.clear();
        draw(s, c);
        GLR.shadowMap.autoUpdate = false;
        GLR.setRenderTarget(sum); GLR.setClearColor(black, 1); if (!i) GLR.clear();
        const ac = GLR.autoClear; GLR.autoClear = false; draw(qa, cam2); GLR.autoClear = ac;
      }
      GLR.shadowMap.autoUpdate = shadow; window.LENS = null;
      GLR.setRenderTarget(null); GLR.setClearColor(old, alpha);
      draw(qo, cam2);
    };
  };
  /** 座標軸の案内を消す（映画的カットのみ）。 */
  window.hideAxes = (on) => {
    if (!window.GLR0) { window.GLR0 = GLR.render.bind(GLR); }
    GLR.render = on ? (s, c) => { if (c.isPerspectiveCamera) window.GLR0(s, c); } : window.GLR0;
  };
  window.project = (nodeId, local) => {
    const g = M.reg.frameOf(nodeId);
    g.updateWorldMatrix(true, false);
    const v = CAM.position.clone().set(...local);
    g.localToWorld(v).project(CAM);
    return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight];
  };
}

const HIDE_UI = '[data-testid=viewport]>:not(:first-child),.workspace>:not([data-testid=viewport]),[aria-live]{visibility:hidden!important}';
const NO_TOAST = '[aria-live]{display:none!important}[data-testid=save-status]{visibility:hidden!important}';

async function boot({ cad = false, fixed = true, css = '', empty = false, dpr = DPR }) {
  const app = await openApp({ dpr });
  const { page, pump } = app;
  await page.evaluate(() => { window.SAMPLE = structuredClone(M.doc.getState().doc); void M.cmd.newProject(false); });
  await pump(8, 50);
  await page.evaluate(machine.filmSetup);
  await page.evaluate(pageHelpers, DRAFT ? 24 : 40);
  await page.evaluate(machine.defineConcept);
  if (!empty) {
    await machine.buildConcept(page, { fixed });
    await page.evaluate(() => UI().select([]));
    if (cad) {
      await machine.importCad(page, pump);
      await machine.transferToCad(page);
      await machine.showOnly(page, 'cad');
    }
    await page.evaluate(() => { UI().select([]); UI().setMode('motion'); });
  }
  await page.addStyleTag({ content: `${NO_TOAST}${css}` });
  await pump(6, 60);
  await page.evaluate((d) => GLR.setPixelRatio(d), dpr); // アプリは3D描画を2倍までに抑えているため、撮影時だけ上げる
  await pump(2, 60);
  return app;
}

/**
 * 1カットを撮る。events は [時刻, 関数(ctx)]、cursor は [[時刻, x, y], …]（CSS px、関数可）。
 */
async function shoot(name, app, { dur, frame, events = [], cursor = null, from = 0 }) {
  events = [...events].sort((a, b) => a[0] - b[0]);
  const { page } = app;
  const dir = outDir(name);
  const cdp = await page.context().newCDPSession(page);
  const dpr = await page.evaluate(() => devicePixelRatio);
  const n = Math.round((dur * FPS) / STRIDE);
  const track = [], info = [], marks = [];
  let now = 0;
  let ei = 0;
  const cur = cursor ? { keys: [], at: null, down: false } : null;
  const ctx = {
    page,
    /** 操作対象の右下寄りを返す（カーソルで文字を隠さない）。編集で枠を付けるため、位置も記録する（クリックまで） */
    box: async (sel, fx = 0.86) => { const m = await ctx.mark(sel, null); return [m.rect[0] + m.rect[2] * fx, m.rect[1] + m.rect[3] * 0.74]; },
    /** 操作対象の枠を dur 秒だけ出す */
    mark: async (sel, dur) => { const b = await page.locator(sel).first().boundingBox(); const m = { sel, from: now, to: dur === null ? null : now + dur, rect: [b.x, b.y, b.width, b.height] }; marks.push(m); return m; },
    /** カーソルを dt 秒かけて動かす */
    move: (t, dt, to) => { cur.from = cur.at ?? to; cur.to = to; cur.t0 = t; cur.dt = dt; },
    down: async () => { const m = marks.at(-1); if (m && m.to === null) m.to = now; cur.at = cur.to; await page.mouse.move(...cur.at); await page.mouse.down(); cur.down = true; },
    up: async () => { await page.mouse.up(); cur.down = false; },
  };
  if (cur) { cur.at = cursor; cur.from = cur.to = cursor; cur.t0 = 0; cur.dt = 1; await page.mouse.move(...cursor); }
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    const t = (now = (i * STRIDE) / FPS);
    while (ei < events.length && events[ei][0] <= t + 1e-6) { await events[ei][1](ctx, t); ei++; }
    if (cur) {
      const k = Math.min(1, Math.max(0, (t - cur.t0) / cur.dt));
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
      cur.at = [cur.from[0] + (cur.to[0] - cur.from[0]) * e, cur.from[1] + (cur.to[1] - cur.from[1]) * e];
      await page.mouse.move(...cur.at);
      track.push([...cur.at.map((v) => Math.round(v * 100) / 100), cur.down ? 1 : 0]);
    }
    if (frame) await page.evaluate(frame, t);
    await page.evaluate(async (dt) => { await settle(); window.__clock.step(dt); await settle(); window.__clock.syncAnims(); }, (1000 * STRIDE) / FPS);
    // 出てくる途中の画面を測った場合に備え、枠の位置を0.4秒間は測り直す
    const mk = marks.at(-1);
    if (mk && t < mk.from + 0.4 && (mk.to === null || t < mk.to)) { const b = await page.locator(mk.sel).first().boundingBox({ timeout: 500 }).catch(() => null); if (b) mk.rect = [b.x, b.y, b.width, b.height]; }
    if (t + 1e-6 < from) continue;
    await writeFile(join(dir, `${String(i).padStart(4, '0')}.jpg`), await screenshot(cdp, 1280, 720, dpr, 95));
    info.push(await page.evaluate(() => [DOC().schedule.cycleTime, UI().time]));
    if (i % 60 === 0) console.log(name, i, '/', n, ((Date.now() - t0) / 1000).toFixed(0) + 's');
  }
  saveJson(join(dir, 'meta.json'), { fps: FPS / STRIDE, dur, cursor: track, info, marks });
  await app.browser.close();
  console.log(name, '完了', ((Date.now() - t0) / 1000).toFixed(0) + 's');
}

const SCENES = {
  // 冒頭：圧入プレスの接写
  async hookA() {
    const app = await boot({ cad: true, css: HIDE_UI, dpr: Math.min(DPR, 3) });
    await app.page.evaluate(() => lensSetup());
    await shoot('hookA', app, {
      dur: 1.5,
      frame: (t) => {
        UI().setTime(0.2 + t * 0.95);
        FILM = { position: K(t, [[0, [-110, 1330, 190]], [1.6, [10, 1270, 70], 'lin']]), target: K(t, [[0, [300, 1060, -200]], [1.6, [350, 1085, -250], 'lin']]), fov: 34, lens: { focus: K(t, [[0, 700], [1.6, 640, 'lin']]), r: 4.5, n: LENS_N } };
      },
    });
  },
  // 冒頭：カバー組付ロボット
  async hookB() {
    const app = await boot({ cad: true, css: HIDE_UI, dpr: Math.min(DPR, 3) });
    await app.page.evaluate(() => lensSetup());
    await shoot('hookB', app, {
      dur: 1.5,
      frame: (t) => {
        UI().setTime(0.55 + t * 1.15);
        FILM = { position: K(t, [[0, [330, 1360, -1420]], [1.6, [170, 1280, -1310], 'lin']]), target: K(t, [[0, [-60, 1120, -470]], [1.6, [-60, 1100, -470], 'lin']]), fov: 36, lens: { focus: K(t, [[0, 720], [1.6, 860, 'lin']]), r: 4.5, n: LENS_N } };
      },
    });
  },
  // 真上 → 引き → アプリの画面が現れる
  async reveal() {
    const app = await boot({ cad: true });
    await app.page.evaluate(() => {
      // 引き継ぎが終わった構想部品は片付け、CADだけの状態にする
      const ids = new Set(CONCEPT.nodes.map((n) => n.id));
      edit((d) => { d.nodes = d.nodes.filter((n) => !ids.has(n.id)); });
      UI().setLeftOpen(false);
    });
    await app.pump(6, 60);
    await app.page.evaluate(() => { window.APPVIEW = { ...CAM.view }; hideAxes(true); });
    await shoot('reveal', app, {
      dur: 3.6,
      events: [[1.4, async ({ page }) => page.evaluate(() => hideAxes(false))]],
      frame: (t) => {
        if (t === 0) { UI().setTime(0.02); UI().setPlaying(true); }
        const o = orbit(K(t, [[0, [-24, 0.6, 2150, 0]], [0.9, [-10, 0.6, 2250, 0], 'lin'], [2.2, [40, 58, 3900, 0], 'io']]), K(t, [[0, [0, 950, 0]], [0.9, [0, 950, 0]], [2.2, [0, 1040, 0]]]));
        FILM = { ...o, fov: 35, offset: K(t, [[0.9, 0], [2.2, 1]]) };
        const p = (d) => K(t, [[1.1 + d, 0], [1.9 + d, 1, 'out']]);
        const set = (sel, dx, dy, d) => document.querySelectorAll(sel).forEach((el) => { const k = p(d); el.style.translate = `${dx * (1 - k)}px ${dy * (1 - k)}px`; el.style.opacity = Math.min(1, k * 1.6); el.style.transition = 'none'; });
        set('header', 0, -90, 0);
        set('[data-testid=open-left-panel]', -200, 0, 0.12);
        set('[data-testid=timeline]', 0, 280, 0.2);
        set('[role=toolbar]', 0, -120, 0.3);
        set('[role=group][aria-label="視点"]', 120, 0, 0.3);
        set('[data-testid=viewport]>.fixed:last-child', 0, 60, 0.35);
      },
    });
  },
  // 架台の寸法を決め、箱を並べて組む
  async build() {
    const app = await boot({ empty: true, dpr: DPR_UI });
    await app.page.evaluate((dt) => { UI().setMode('model'); UI().setLeftOpen(false); window.LAND = {}; window.SMOOTH = dt; }, STRIDE / FPS);
    const drop = (ids) => async ({ page }, t) => page.evaluate(([ids, t]) => {
      edit((d) => { for (const id of ids) for (const n of CONCEPT.nodes) { let p = n, root = n; while (p) { root = p; p = CONCEPT.nodes.find((x) => x.id === p.parentId); } if ((n.id === id || (root.id === id && root.kind === 'group')) && !d.nodes.some((x) => x.id === n.id)) d.nodes.push(structuredClone(n)); } });
      for (const id of ids) LAND[id] = t;
      UI().select([ids[ids.length - 1]]);
      UI().setTool('select');
      UI().setRightOpen(false);
    }, [ids, t]);
    const type = (sel, text, t) => [...text].map((_, i) => [t + i * 0.07, async ({ page }) => page.locator(sel).fill(text.slice(0, i + 1))]);
    const W = '[data-testid=param-width]';
    await shoot('build', app, {
      dur: 6.1,
      cursor: [900, 520],
      events: [
        [0.1, async (c, t) => c.move(t, 0.5, await c.box('[data-testid=add-frame]'))],
        [0.7, async (c) => c.down()],
        [0.76, async (c) => {
          await c.up();
          await c.page.evaluate(async () => { await settle(); edit((d) => { Object.assign(d.nodes[0], { id: 'frame', name: '架台', color: '#8a929e' }); Object.assign(d.nodes[0].params, { depth: 2000, height: 785, pipe: 60 }); }); UI().select(['frame']); UI().setTool('select'); UI().setRightOpen(true); });
        }],
        [1.05, async (c, t) => c.move(t, 0.5, await c.box(field(W), 0.3))],
        [1.62, async (c) => c.down()],
        [1.68, async (c) => c.up()],
        ...type(W, '2000', 1.8),
        [2.2, async (c) => c.page.keyboard.press('Enter')],
        [2.5, async (c, t) => { c.move(t, 0.5, [1130, 610]); }],
        [2.9, drop(['table'])],
        ...[1, 2, 3, 4, 5, 6].map((i) => [3.1 + (i - 1) * 0.0667, drop([`work_${i}`])]),
        [3.5, drop(['st2'])],
        [3.75, drop(['st3'])],
        [4.0, drop(['st4'])],
        [4.25, drop(['st5'])],
        [4.5, drop(['st6'])],
        [4.85, async ({ page }) => page.evaluate(() => UI().select([]))],
      ],
      frame: (t) => {
        const rp = document.querySelector('[data-testid=right-panel]');
        if (rp) { window.RP0 ??= t; const k = K(t - RP0, [[0, 0], [0.3, 1, 'out']]); rp.style.translate = `${60 * (1 - k)}px 0`; rp.style.opacity = Math.min(1, k * 3); }
        const ids = Object.keys(LAND).filter((id) => t - LAND[id] < 0.45);
        if (ids.length) edit((d) => {
          for (const id of ids) { const n = d.nodes.find((x) => x.id === id); const o = CONCEPT.nodes.find((x) => x.id === id); const k = K(t - LAND[id], [[0, 0], [0.32, 1, 'out']]); n.transform.position[1] = o.transform.position[1] + (id.startsWith('work') ? 260 : 620) * (1 - k); }
        });
        M.cam.set(orbit(K(t, [[2.45, [30, 60, 4300, 0]], [4.3, [50, 57, 3700, 0], 'io']]), K(t, [[2.45, [0, 640, 0]], [4.3, [0, 980, 0], 'io']])), false);
      },
    });
  },
  // 部品を選び、動作を付ける
  async make() {
    const app = await boot({ fixed: false, dpr: DPR_UI });
    await app.page.evaluate((dt) => { UI().setMode('motion'); UI().setLeftOpen(false); edit((d) => { d.scenario.actions = d.scenario.actions.filter((a) => a.id === 'a_idx'); }); window.SMOOTH = dt; }, STRIDE / FPS);
    const ADD = 'button:has-text("選択部品の動作を追加")', DIST = '[data-testid=action-distance]', SPEED = '[data-testid=action-speed]';
    const type = (sel, text, t, dt = 0.08) => [...text].map((_, i) => [t + i * dt, async ({ page }) => page.locator(sel).fill(text.slice(0, i + 1))]);
    const name = '圧入 下降';
    // プレスシリンダが手前の部品に隠れず押せる位置を探す
    await app.page.evaluate(() => M.cam.set(orbit([60, 56, 3300, 0], [0, 930, 0]), false));
    await app.pump(20);
    let hit = null;
    for (let z = 60; z <= 420 && !hit; z += 20) {
      const at = await app.page.evaluate((z) => project('press', [0, 0, z]), z);
      await app.page.mouse.click(...at); await app.pump(3);
      if (await app.page.evaluate(() => UI().selection[0]) === 'press') hit = at;
      await app.page.evaluate(() => UI().select([]));
    }
    if (!hit) throw new Error('プレスシリンダを選べる位置がありません');
    await app.pump(30);
    await shoot('make', app, {
      dur: 9.1,
      cursor: [560, 420],
      events: [
        [0.3, async (c, t) => c.move(t, 0.6, hit)],
        [1.0, async (c) => c.down()],
        [1.06, async (c) => c.up()],
        [1.6, async (c, t) => c.move(t, 0.65, await c.box(ADD))],
        [2.4, async (c) => c.down()],
        [2.46, async (c) => { await c.up(); await c.page.evaluate(async (name) => { await settle(); edit((d) => { d.scenario.actions.at(-1).name = name; }); }, name); }],
        [2.95, async (c, t) => c.move(t, 0.5, await c.box(field(DIST), 0.3))],
        [3.5, async (c) => c.down()],
        [3.56, async (c) => c.up()],
        ...type(DIST, '84', 3.7, 0.14),
        [4.1, async (c) => c.page.keyboard.press('Enter')],
        [4.35, async (c, t) => c.move(t, 0.4, await c.box(field(SPEED), 0.3))],
        [4.8, async (c) => c.down()],
        [4.86, async (c) => c.up()],
        ...type(SPEED, '35', 5.0, 0.14),
        [5.4, async (c) => c.page.keyboard.press('Enter')],
        [5.9, async (c, t) => c.move(t, 0.8, await c.box('[data-testid=play]'))],
        [6.85, async (c) => c.down()],
        [6.91, async (c) => c.up()],
        [7.2, async (c, t) => c.move(t, 0.7, [330, 480])],
      ],
      frame: (t) => {
        M.cam.set(orbit([60, 56, 3300, 0], [0, 930, 0]), false); // 操作と再生を見比べられるよう、視点は動かさない
        const rp = document.querySelector('[data-testid=right-panel]');
        if (rp) { window.RP0 ??= t; const k = K(t - RP0, [[0, 0], [0.3, 1, 'out']]); rp.style.translate = `${60 * (1 - k)}px 0`; rp.style.opacity = Math.min(1, k * 3); }
        const sc = document.querySelector('[data-testid=right-panel] .thin-scroll') ?? [...document.querySelectorAll('[data-testid=right-panel] *')].find((e) => e.scrollHeight > e.clientHeight + 20 && getComputedStyle(e).overflowY !== 'visible');
        if (sc && t > 2.5) sc.scrollTop = K(t, [[2.55, 0], [2.9, 150]]);
      },
    });
  },
  // 動作とサイクルタイム
  async motion() {
    const app = await boot({ fixed: false, dpr: DPR_UI });
    await app.page.evaluate(() => { UI().setMode('motion'); UI().setLeftOpen(false); edit((d) => { d.scenario.actions = d.scenario.actions.filter((a) => a.id === 'a_idx' || a.id === 'a_p1'); }); UI().selectAction('a_p1'); window.RP0 = -1; }); // 前のカットの終わりと同じ状態から始める
    await app.pump(20);
    await app.page.evaluate((dt) => { window.SMOOTH = dt; }, STRIDE / FPS);
    await shoot('motion', app, {
      dur: 7.1,
      cursor: [330, 480],
      events: [
        [0.15, async ({ page }) => page.evaluate(() => { UI().selectAction(null); UI().select([]); })],
        ...Array.from({ length: 16 }, (_, i) => [0.1 + i * 0.0417, async ({ page }) => page.evaluate((i) => edit((d) => { d.scenario.actions = structuredClone(CONCEPT.actions.filter((a, j) => j <= i || a.id === 'a_p1')); }), i)]),
        [0.8, async ({ page }) => page.evaluate(() => { UI().setTime(0); UI().setPlaying(true); })],
        [2.4, async (c, t) => c.move(t, 0.6, await c.box('[data-testid=gantt-label-3]', 0.5))],
        [3.1, async (c) => c.down()],
        [3.16, async (c) => c.up()],
        [3.75, async (c, t) => { const b = await c.page.locator('label:has([data-testid=action-speed]) > span').first().boundingBox(); c.lab = [b.x + 32, b.y + b.height * 0.7]; c.move(t, 0.5, c.lab); }],
        [4.1, async (c) => c.mark('label:has([data-testid=action-speed])', 1.4)],
        [4.4, async (c) => c.down()],
        [4.46, async (c, t) => c.move(t, 0.9, [c.lab[0] + 4 * Number(process.env.SCRUB ?? 9), c.lab[1] + 2])],
        [5.45, async (c) => c.up()],
        [5.6, async (c, t) => c.move(t, 0.8, [760, 470])],
      ],
      frame: (t) => {
        M.cam.set(orbit([60, 56, 3300, 0], [0, 930, 0]), false);
        const rp = document.querySelector('[data-testid=right-panel]');
        if (rp) { window.RP0 ??= t; const k = K(t - RP0, [[0, 0], [0.3, 1, 'out']]); rp.style.translate = `${60 * (1 - k)}px 0`; rp.style.opacity = Math.min(1, k * 3); } else window.RP0 = null;
        const sc = document.querySelector('[data-testid=right-panel] .thin-scroll') ?? [...document.querySelectorAll('[data-testid=right-panel] *')].find((e) => e.scrollHeight > e.clientHeight + 20 && getComputedStyle(e).overflowY !== 'visible');
        if (sc) sc.scrollTop = t < 1 ? 150 : K(t, [[3.25, 0], [3.65, 150]]);
      },
    });
  },
  // 3D上への指摘 → AIへの指示を作ってコピー
  async review() {
    const app = await boot({ dpr: DPR_UI });
    await app.page.evaluate((dt) => { UI().setMode('review'); UI().setRightOpen(false); UI().setLeftOpen(false); UI().setTime(0.35); M.settings.setSetting('author', '生産技術'); window.SMOOTH = dt; }, STRIDE / FPS);
    const title = '手が入りそう。柵がほしい';
    await shoot('review', app, {
      dur: 8.1,
      cursor: [820, 600],
      events: [
        [0, async (c) => c.page.evaluate(() => { UI().setTool('comment'); UI().setPlaying(false); })],
        [0.1, async (c, t) => c.move(t, 0.55, await c.page.evaluate(() => project('frame', [330, 785, 900])))],
        [0.75, async (c) => c.down()],
        [0.81, async (c) => c.up()],
        ...[...title].map((_, i) => [1.05 + i * 0.07, async ({ page }) => page.getByTestId('draft-title').fill(title.slice(0, i + 1))]),
        [2.0, async (c, t) => c.move(t, 0.45, await c.box('[data-testid=draft-submit]'))],
        [2.55, async (c) => c.down()],
        [2.61, async (c) => c.up()],
        [3.55, async (c, t) => c.move(t, 0.55, await c.box('[data-testid=ai-from-review]'))],
        [4.2, async (c) => c.down()],
        [4.26, async (c) => c.up()],
        [4.65, async (c, t) => c.move(t, 0.5, await c.box('[data-testid=ai-preview]'))],
        [5.25, async (c) => c.down()],
        [5.31, async (c) => c.up()],
        [6.0, async (c, t) => c.move(t, 0.6, await c.box('[data-testid=ai-copy]'))],
        [6.7, async (c) => { saveJson(join(WORK, 'prompt1.json'), await c.page.getByTestId('ai-prompt').inputValue()); await c.down(); }],
        [6.77, async (c) => c.up()],
      ],
      frame: (t) => {
        M.cam.set(orbit([28, 60, 3200, 0], [0, 960, 0]), false);
        const rp = document.querySelector('[data-testid=right-panel]');
        if (rp) { window.RP0 ??= t; const k = K(t - RP0, [[0, 0], [0.3, 1, 'out']]); rp.style.translate = `${60 * (1 - k)}px 0`; rp.style.opacity = Math.min(1, k * 3); }
        const pr = document.querySelector('[data-testid=ai-prompt]');
        if (pr) pr.scrollTop = 0;
      },
    });
  },
  // AIの回答を貼り付け、変更点を見て反映する
  async aiFix() {
    const app = await boot({ dpr: DPR_UI });
    await app.page.evaluate((dt) => { UI().setMode('review'); UI().setRightOpen(false); UI().setLeftOpen(false); UI().setTime(0.71); window.SMOOTH = dt; M.ai.getState().open('import'); }, STRIDE / FPS);
    await app.pump(30);
    const answer = await app.page.evaluate(() => JSON.stringify(FENCE.answer, null, 2));
    saveJson(join(WORK, 'answer1.json'), answer);
    await shoot('aiFix', app, {
      dur: 7.1,
      cursor: [1010, 420],
      events: [
        [0.1, async (c, t) => c.move(t, 0.4, [1010, 250])],
        [0.4, async (c) => c.mark('[data-testid=ai-import-text]', 0.65)],
        [0.55, async (c) => c.down()],
        [0.6, async (c) => c.up()],
        [0.85, async (c) => c.page.getByTestId('ai-import-text').fill(answer)],
        [1.1, async (c, t) => c.move(t, 0.5, await c.box('[data-testid=ai-check]'))],
        [1.75, async (c) => c.down()],
        [1.81, async (c) => c.up()],
        [2.9, async (c, t) => c.move(t, 0.7, await c.box('[data-testid=ai-apply]'))],
        [3.9, async (c) => c.down()],
        [3.95, async (c) => { await c.up(); await c.page.evaluate(async () => { for (let i = 0; i < 6; i++) await settle(); UI().select([]); UI().setRightOpen(false); UI().setPlaying(true); }); }],
        [4.3, async (c, t) => c.move(t, 0.9, [1000, 640])],
      ],
      frame: (t) => {
        M.cam.set(orbit(K(t, [[3.9, [28, 60, 3200, 0]], [5.0, [28, 62, 5100, 0], 'io']]), K(t, [[3.9, [0, 960, 0]], [5.0, [0, 1240, 0], 'io']])), false);
        const added = DOC().doc.nodes.filter((n) => /^(安全柵|中桟|開口)/.test(n.name));
        if (added.length && !window.BASE) { window.BASE = Object.fromEntries(added.map((n) => [n.id, structuredClone(n)])); window.T1 = t; }
        // 取り込んだ柵が下から立ち上がる（演出）
        if (window.BASE && t - T1 < 0.8) edit((d) => { for (const n of d.nodes) { const o = BASE[n.id]; if (!o) continue; const k = Math.max(0.03, K(t - T1, [[0, 0], [0.7, 1, 'out']])); n.transform.position[1] = 785 + (o.transform.position[1] - 785) * k; if (o.params.height > 100) n.params.height = Math.max(90, o.params.height * k); } });
      },
    });
  },
  // 構想 → CAD（同じ視点・同じ動きで2回撮り、編集で切り替える）
  async swapConcept() { await swap('swapConcept', 'concept', 2.3, 0); },
  async swapCad() { await swap('swapCad', 'cad', 5.2, 0.85); },
  // 完成機
  async finale() {
    const app = await boot({ cad: true, css: HIDE_UI });
    await app.page.evaluate(() => hideAxes(true));
    await shoot('finale', app, {
      dur: 7.6,
      frame: (t) => {
        if (t === 0) { UI().setTime(0.05); UI().setPlaying(true); }
        FILM = { ...orbit(K(t, [[0, [8, 58, 2500, 0]], [2.3, [30, 68, 6700, 1230], 'io'], [7.6, [46, 68, 6850, 1230], 'lin']]), K(t, [[0, [0, 1000, 0]], [2.3, [0, 1120, 0]]])), fov: 32 };
        const steps = [[0.75, ['guard_frame', 'cable_ducts']], [1.0, ['guard_rear', 'control_cabinet']], [1.25, ['guard_door_right', 'guard_door_left']], [1.5, ['guard_top', 'signal_tower']], [1.75, ['guard_front', 'light_curtain', 'guard_labels']], [2.0, ['front_apron', 'two_hand', 'hmi', 'press_monitor', 'ASM_']]];
        for (const [at, names] of steps) if (t >= at && !(window.SHOWN ??= {})[at]) { SHOWN[at] = 1; edit((d) => { for (const n of d.nodes) if (names.some((h) => n.name.startsWith(h))) n.visible = true; }); }
      },
    });
  },
};

async function swap(name, which, dur, from) {
  const app = await boot({ cad: true });
  await app.page.evaluate(() => edit((d) => { d.nodes.push(...structuredClone(FENCE.nodes)); for (const n of d.nodes) if (n.name === 'guard_frame') n.visible = true; }));
  await machine.showOnly(app.page, which);
  await app.page.evaluate(() => { UI().select([]); UI().setMode('review'); UI().setLeftOpen(false); UI().setRightOpen(false); });
  await app.pump(8, 60);
  await shoot(name, app, {
    dur, from,
    frame: (t) => {
      if (t === 0) { UI().setTime(1.425); UI().setPlaying(true); } // 前のカットの再生位置から続ける
      M.cam.set(orbit([28, 62, 5100, 0], [0, 1240, 0]), false);
    },
  });
}

const want = process.argv.slice(2);
for (const s of want.length ? want : Object.keys(SCENES)) await SCENES[s]();
