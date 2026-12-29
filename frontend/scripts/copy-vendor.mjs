// オフラインで動かすため、STEP 読込用の WebAssembly（作り方は occt/README.md）を public/occt へ複製する。
// アプリ本体と同梱するもののライセンス文も public/licenses へ複製し、アプリの「ライセンス」で読めるようにする。
// npm パッケージの一覧はビルド時に license-notices.mjs が同じ場所へ加える。
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const modules = join(root, 'node_modules');

const occtSrc = join(root, 'occt', 'prebuilt');
const expectedHashes = new Map(
  readFileSync(join(occtSrc, 'SHA256SUMS'), 'utf8')
    .split(/\r?\n/)
    .map((line) => /^([a-f0-9]{64})\s+\*?(.+)$/.exec(line.trim()))
    .filter((m) => m !== null)
    .map((m) => [m[2], m[1]]),
);
const occtDst = join(root, 'public', 'occt');
mkdirSync(occtDst, { recursive: true });
for (const f of ['occt-step.js', 'occt-step.wasm']) {
  const srcPath = join(occtSrc, f);
  const expected = expectedHashes.get(f);
  if (!expected) throw new Error(`SHA256SUMS に ${f} の記録がありません`);
  const actual = createHash('sha256').update(readFileSync(srcPath)).digest('hex');
  if (actual !== expected) throw new Error(`${f} の SHA-256 が SHA256SUMS と一致しません（期待 ${expected}、実際 ${actual}）`);
  copyFileSync(srcPath, join(occtDst, f));
}
copyFileSync(join(root, 'occt', 'warmup.step'), join(occtDst, 'warmup.step'));

const licDst = join(root, 'public', 'licenses');
mkdirSync(licDst, { recursive: true });
copyFileSync(join(modules, 'geist', 'LICENSE.txt'), join(licDst, 'geist-OFL-1.1.txt'));
copyFileSync(join(modules, '@fontsource-variable', 'noto-sans-jp', 'LICENSE'), join(licDst, 'noto-sans-jp-OFL-1.1.txt'));
copyFileSync(join(occtSrc, 'license.occt-import-js.txt'), join(licDst, 'occt-import-js-LGPL-2.1.txt'));
copyFileSync(join(occtSrc, 'license.occt.txt'), join(licDst, 'occt-LGPL-2.1.txt'));
copyFileSync(join(occtSrc, 'license.occt-exception.txt'), join(licDst, 'occt-LGPL-exception.txt'));
copyFileSync(join(occtSrc, 'license.emscripten.txt'), join(licDst, 'emscripten.txt'));
copyFileSync(join(modules, 'tailwindcss', 'LICENSE'), join(licDst, 'tailwindcss-MIT.txt'));
copyFileSync(join(root, '..', 'LICENSE'), join(licDst, 'LICENSE.txt'));
copyFileSync(join(root, '..', 'NOTICE'), join(licDst, 'NOTICE.txt'));
copyFileSync(join(root, '..', 'licenses', 'go-modules.txt'), join(licDst, 'go-modules.txt'));

console.log('copied occt-step and licenses to public/');
