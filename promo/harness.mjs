// アプリを仮想時計で1コマずつ進めて撮影するための共通処理。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const FRONTEND = join(HERE, '..', 'frontend');
const require = createRequire(join(FRONTEND, 'package.json'));
export const { chromium } = require('@playwright/test');

export const FPS = 60;
export const URL_BASE = process.env.PROMO_URL ?? 'http://127.0.0.1:9310/?backend=browser';
export const WORK = process.env.PROMO_WORK ?? join(HERE, '.work');

/** Date・performance.now・rAF・タイマー・CSSアニメーションを仮想時計に差し替える。 */
export function installClock() {
  let now = 0;
  const epoch = 1766534400000;
  const RealDate = Date;
  let seq = 1;
  let rafs = new Map();
  const timers = new Map();
  performance.now = () => now;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(epoch + now); }
    static now() { return epoch + now; }
  }
  window.Date = FakeDate;
  window.requestAnimationFrame = (cb) => { const id = seq++; rafs.set(id, cb); return id; };
  window.cancelAnimationFrame = (id) => rafs.delete(id);
  window.setTimeout = (cb, ms = 0, ...args) => { const id = seq++; timers.set(id, { cb, at: now + Math.max(0, ms || 0), args }); return id; };
  window.setInterval = (cb, ms = 0, ...args) => { const id = seq++; timers.set(id, { cb, at: now + Math.max(1, ms), every: Math.max(1, ms), args }); return id; };
  window.clearTimeout = window.clearInterval = (id) => timers.delete(id);
  const anims = new Map(), done = new WeakSet(); // fill付きの完了済みアニメーションを再生し直さない
  const syncAnims = () => {
    for (const a of document.getAnimations()) {
      if (done.has(a)) continue;
      if (!anims.has(a)) { anims.set(a, now); a.pause(); }
      const t = now - anims.get(a);
      const end = a.effect?.getComputedTiming().endTime ?? 0;
      if (t >= end) { anims.delete(a); done.add(a); a.finish(); } else a.currentTime = t;
    }
  };
  window.__clock = {
    get now() { return now; },
    step(dt) {
      now += dt;
      for (const [id, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at > now || !timers.has(id)) continue;
        if (t.every) t.at = now + t.every; else timers.delete(id);
        if (typeof t.cb === 'function') t.cb(...t.args);
      }
      const q = rafs; rafs = new Map();
      for (const cb of q.values()) cb(now);
      syncAnims();
    },
    syncAnims,
  };
}

/** 画面の拡大率はブラウザの起動時に決める。ページ側の模擬だと、撮影が等倍に縮小される。 */
export const hiDpi = (w, h, dpr) => ['--font-render-hinting=none', '--hide-scrollbars', `--force-device-scale-factor=${dpr}`, `--window-size=${w},${h}`];

export async function openApp({ width = 1280, height = 720, dpr = 2 } = {}) {
  const browser = await chromium.launch({ args: (process.env.PROMO_GL ?? '--use-angle=gl-egl --ignore-gpu-blocklist').split(' ').concat(hiDpi(width, height, dpr)) });
  const ctx = await browser.newContext({ viewport: null, locale: 'ja-JP', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.addInitScript(installClock);
  await page.goto(URL_BASE);
  const pump = async (n = 30, dt = 1000 / FPS) => {
    for (let i = 0; i < n; i++) { await page.evaluate((d) => window.__clock.step(d), dt); await new Promise((r) => setTimeout(r, 4)); }
  };
  for (let i = 0; i < 100; i++) { await pump(5); if (await page.locator('[data-testid="viewport"] canvas').count()) break; await new Promise((r) => setTimeout(r, 200)); }
  await pump(60);
  await page.evaluate(async () => {
    const [ui, doc, ctl, reg, cmd, factory, ai, settings] = await Promise.all([
      import('/src/store/uiStore.ts'), import('/src/store/documentStore.ts'), import('/src/viewport/controllers.tsx'),
      import('/src/viewport/registry.ts'), import('/src/app/commands.tsx'), import('/src/domain/factory.ts'), import('/src/store/aiStore.ts'), import('/src/store/settings.ts'),
    ]);
    window.M = { ui: ui.useUi, doc: doc.useDocument, cam: ctl.cameraApi, reg, cmd, factory, ai: ai.useAi, settings };
  });
  return { browser, page, pump };
}

export function outDir(name) {
  const d = join(WORK, name);
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
  return d;
}
export const saveJson = (p, v) => writeFileSync(p, JSON.stringify(v));

/** 画面を実際の解像度（CSS px × dpr）のjpegで返す。縮小されていないか、寸法を必ず確かめる。 */
export async function screenshot(cdp, width, height, dpr, quality) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, optimizeForSpeed: true });
  const b = Buffer.from(data, 'base64');
  let i = 2;
  while (!(b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2)) i += 2 + b.readUInt16BE(i + 2);
  const w = b.readUInt16BE(i + 7), h = b.readUInt16BE(i + 5);
  if (w !== Math.round(width * dpr) || h !== Math.round(height * dpr)) throw new Error(`解像度が違います：${w}×${h}`);
  return b;
}
