// 動画マニュアルをすべて始めから終わりまで再生し、見る人が混乱する画面を自動で見つける。
// - 説明文が、画面のボタン・欄・文字や、カーソル・囲み枠に重なっている
// - 同じ文を出している間に、説明文が動く
// - 何も操作していないのに、画面の内容・視点が変わる
import { expect, test, type Page } from '@playwright/test';
import { MANUALS } from '../src/manual/manuals';
import { timelineOf } from '../src/manual/timeline';
import type { ManualId } from '../src/manual/types';
import { finished, open, openSample, ready, seek, stage, watchErrors } from './manualPage';

/** 再生の速さ。画面の中のタイマーも同じだけ速め、x1 で見たときと同じ場面で動くようにする */
const SPEED = 2;

/** 長いマニュアルは、この区切り（0 から数える）の前後に分け、CI の別のランナーで同時に調べる */
const SPLIT_BEFORE: Partial<Record<ManualId, number>> = { basics: 2, review: 2 };

/** 調べる範囲（ミリ秒）。前半は、次の区切りの最初の場面まで続け、区切りをまたぐときの画面も調べる。 */
function partsOf(id: ManualId): { name: string; from: number; until: number }[] {
  const { scenes, chapters, total } = timelineOf(MANUALS.find((m) => m.id === id)!);
  const split = SPLIT_BEFORE[id];
  if (split === undefined) return [{ name: '', from: 0, until: total }];
  return [
    { name: '（前半）', from: 0, until: scenes.find((s) => s.chapter === split)!.end },
    { name: '（後半）', from: chapters[split].start, until: total },
  ];
}

/** 再生が終わるか、until の時刻になるまで、画面を見張る。 */
const watch = (page: Page, until: number) =>
  page.evaluate(async (until) => {
    type Rect = { x: number; y: number; w: number; h: number };
    /** 縮小の端数で、縁が触れるだけの分 */
    const TOUCH = 2;
    /** 説明文は動きながら移るため、続けて重なっているときだけ数える */
    const LASTING_MS = 300;
    /** 操作する場所と説明文の間。画面の幅に対する割合 */
    const FAR = 0.3;
    const el = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    // ほぼ 0 の値は「-3.05e-14px」のように書かれるため、指数も含めて読む
    const numbers = (transform: string) => (transform.match(/-?[\d.]+(?:e[+-]?\d+)?(?=px|\)|,|$)/g) ?? []).map(Number);
    const meets = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > TOUCH && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > TOUCH;

    /** 場面と問題ごとの、当てはまる部品 */
    const found = new Map<string, Set<string>>();
    const since = new Map<string, number>();
    let calm: { ui: Map<string, number>; camera: string } | null = null;
    /** 今の文を、始めに出した位置 */
    let first = { text: '', x: 0, y: 0 };
    let settled = false;
    /** 操作の直後は、still の表示が画面の変化より少し遅れる。次に見たときも変わったままなら数える */
    let changed = false;
    const stage = el('manual-stage')!;
    const seekBar = el('manual-seek') as HTMLInputElement;
    while (Number(seekBar.value) < until && stage.dataset.finished !== 'true' && stage.dataset.status !== 'failed') {
      await new Promise((done) => setTimeout(done, 100));
      const frame = stage.querySelector('iframe')!;
      const api = frame.contentWindow?.__manualStage;
      const caption = el('manual-caption');
      if (!api || !caption || stage.dataset.status !== 'ready') continue;
      const text = el('manual-text')!.textContent!;
      const report = (what: string, name = '') => {
        const key = `「${text.slice(0, 24)}…」 ${what}`;
        found.set(key, (found.get(key) ?? new Set()).add(name));
      };

      // 動いている途中ではなく、移った先の位置で比べる
      const view = numbers((frame.parentElement as HTMLElement).style.transform);
      const [dx, dy, k] = view.length === 3 ? view : [0, 0, view[0]];
      const onScreen = (r: Rect): Rect => ({ x: dx + r.x * k, y: dy + r.y * k, w: r.w * k, h: r.h * k });
      const [x, y] = numbers(caption.style.transform);
      const words = { x, y, w: caption.offsetWidth, h: caption.offsetHeight };
      const ring = el('manual-ring');
      const cursor = el('manual-cursor')?.parentElement?.parentElement;
      const card = el('manual-card')?.firstElementChild as HTMLElement | null | undefined;
      const inStage = (e: HTMLElement): Rect => ({ x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight });
      const ui = api.ui();
      const others: { name: string; rect: Rect }[] = card ? [{ name: '絵', rect: onScreen(inStage(card)) }] : ui.map((r) => ({ name: `「${r.name}」`, rect: onScreen(r) }));
      if (ring) {
        const rect = onScreen(inStage(ring));
        // 3Dの部品は大きく映ると避けきれないため、文に隠れる分が3割までならよい
        const covered = Math.max(0, Math.min(x + words.w, rect.x + rect.w) - Math.max(x, rect.x)) * Math.max(0, Math.min(y + words.h, rect.y + rect.h) - Math.max(y, rect.y));
        if (ring.dataset.solid !== 'true' || covered > 0.3 * rect.w * rect.h) others.push({ name: '囲み枠', rect });
      }
      if (ring) {
        const rect = onScreen(inStage(ring));
        const away = Math.hypot(Math.max(0, x - rect.x - rect.w, rect.x - x - words.w), Math.max(0, y - rect.y - rect.h, rect.y - y - words.h));
        if (away > FAR * stage.clientWidth) report('操作する場所から、説明文が遠い', `${Math.round((100 * away) / stage.clientWidth)}%`);
      }
      if (cursor) {
        const [cx, cy] = numbers(cursor.style.transform);
        others.push({ name: 'カーソル', rect: { ...onScreen({ x: cx, y: cy, w: 0, h: 0 }), w: 22, h: 24 } });
      }
      const now = performance.now();
      const hidden = new Set(others.filter((o) => meets(o.rect, words)).map((o) => o.name));
      for (const name of hidden) {
        const first = since.get(name) ?? now;
        since.set(name, first);
        if (now - first > LASTING_MS) report('説明文が重なる', name);
      }
      for (const name of since.keys()) if (!hidden.has(name)) since.delete(name);
      const box = { w: stage.clientWidth, h: stage.clientHeight };
      if (first.text !== text) first = { text, x, y };
      const moved = Math.round(Math.hypot(x - first.x, y - first.y));
      if (moved > TOUCH) {
        const cause = others.filter((o) => meets(o.rect, { ...words, x: first.x, y: first.y })).map((o) => o.name);
        report('読んでいる途中で、説明文が動く', `${moved}px（${cause.length ? `${cause.slice(0, 3).join('')}を避けた` : '理由は不明'}）`);
        first = { text, x, y };
      }
      if (x < 0 || y < 0 || x + words.w > box.w || y + words.h > box.h) report('説明文が画面からはみ出す');

      // 前の操作の結果が出そろってから次に操作するまでは、始めに見た画面のまま変わらない
      if (stage.dataset.still !== 'true') {
        calm = null;
        settled = changed = false;
        continue;
      }
      if (!settled) {
        settled = true;
        continue;
      }
      const count = new Map<string, number>();
      for (const r of ui) {
        const key = `${r.name}${r.state && `（${r.state}）`}＠${[r.x, r.y, r.w, r.h].map((v) => Math.round(v / 2) * 2).join(',')}`;
        count.set(key, (count.get(key) ?? 0) + 1);
      }
      const camera = JSON.stringify(api.camera(), (_, v) => (typeof v === 'number' ? Math.round(v) : v));
      const seen = { ui: count, camera };
      calm ??= seen;
      const [out, gone] = [[...count.keys()].filter((n) => !calm!.ui.has(n)), [...calm.ui.keys()].filter((n) => !count.has(n))];
      const differs = calm.camera !== camera || out.length + gone.length > 0;
      if (differs && !changed) {
        changed = true;
        continue;
      }
      if (calm.camera !== camera) report('操作していないのに、3Dの視点が動く');
      for (const name of out) report('操作していないのに、画面が変わる（出た）', name);
      for (const name of gone) report('操作していないのに、画面が変わる（消えた）', name);
      changed = false;
      calm = seen;
    }
    return [...found].map(([what, names]) => {
      const all = [...names].filter(Boolean);
      return all.length ? `${what}：${all.slice(0, 4).join('、')}${all.length > 4 ? ` ほか${all.length - 4}件` : ''}` : what;
    });
  }, until);

test.use({ viewport: { width: 1280, height: 720 } });

for (const { id, title } of MANUALS)
  for (const { name, from, until } of partsOf(id))
    test(`マニュアル「${title}」に、重なりと勝手な動きがない${name}`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.addInitScript((speed) => {
        if (!location.search.includes('manualStage=1')) return;
        const { setTimeout: later, setInterval: every } = window;
        window.setTimeout = ((fn: () => void, ms = 0, ...rest: []) => later(fn, ms / speed, ...rest)) as typeof window.setTimeout;
        window.setInterval = ((fn: () => void, ms = 0, ...rest: []) => every(fn, ms / speed, ...rest)) as typeof window.setInterval;
      }, SPEED);
      const errors = watchErrors(page);
      const toEnd = until === timelineOf(MANUALS.find((m) => m.id === id)!).total;
      await openSample(page);
      await open(page, id);
      await ready(page);
      await page.getByTestId('manual-speed').click();
      await page.getByRole('option', { name: `x${SPEED}`, exact: true }).click();
      if (from) await seek(page, from);
      // 終わりは、シークバーの時刻ではなく、再生が終わった印で見分ける
      const found = await watch(page, toEnd ? Infinity : until);
      if (toEnd) await finished(page);
      else await expect(stage(page)).toHaveAttribute('data-status', 'ready');
      expect(found).toEqual([]);
      expect(errors).toEqual([]);
    });
