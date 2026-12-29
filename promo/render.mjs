// 素材とコピーを合成して連番画像にする。  node promo/render.mjs [出力フォルダ名] [fps]
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, hiDpi, HERE, WORK, outDir, screenshot } from './harness.mjs';

const fps = Number(process.argv[3] ?? 60), DUR = 60, N = DUR * fps, WORKERS = Number(process.env.WORKERS ?? 6);
const SCALE = Number(process.env.SCALE ?? 2); // 4Kで書き出し、1080p版は縮小して作る
/** README用のループ画像で使う区間：[60秒版での開始, 終了, 速さ] */
const LOOP = [[9.3, 11.9, 1], [22.4, 28.2, 1.3], [48.2, 51.2, 1]];
const only = process.env.LOOP ? LOOP.flatMap(([a, b, v]) => Array.from({ length: Math.round(((b - a) / v) * fps) }, (_, i) => a + (i * v) / fps)) : process.env.AT?.split(',').map(Number);
const dir = outDir(process.argv[2] ?? 'comp');
let next = 0;
async function worker() {
  const b = await chromium.launch({ args: ['--allow-file-access-from-files', ...hiDpi(1920, 1080, SCALE)] });
  const page = await b.newPage({ viewport: null });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.exposeFunction('readMeta', (n) => readFileSync(join(WORK, n.endsWith('.json') ? n : `${n}/meta.json`), 'utf8'));
  await page.goto('file://' + join(HERE, 'comp.html'));
  await page.evaluate((w) => init(w), 'file://' + WORK);
  if (process.env.LOOP) await page.addStyleTag({ content: '.cap{font-size:62px!important;top:20px!important}' }); // 縮小表示でも読める大きさ
  const cdp = await page.context().newCDPSession(page);
  for (;;) {
    const i = next++;
    if (i >= (only ? only.length : N)) break;
    await page.evaluate((t) => render(t), only ? only[i] : i / fps);
    await writeFile(join(dir, `${String(i).padStart(5, '0')}.jpg`), await screenshot(cdp, 1920, 1080, SCALE, 95));
    if (i % 200 === 0) console.log('合成', i);
  }
  await b.close();
}
await Promise.all(Array.from({ length: WORKERS }, worker));
