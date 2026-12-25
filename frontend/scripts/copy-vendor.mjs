// オフラインで動かすため、STEP 読込用の WebAssembly を public/occt へ複製する。
// 同梱するフォント・ライブラリのライセンス文も public/licenses へ複製し、配布物に含める。
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const modules = join(root, 'node_modules');

const occtSrc = join(modules, 'occt-import-js', 'dist');
const occtDst = join(root, 'public', 'occt');
mkdirSync(occtDst, { recursive: true });
for (const f of ['occt-import-js.js', 'occt-import-js.wasm', 'license.occt-import-js.txt', 'license.occt.txt']) {
  copyFileSync(join(occtSrc, f), join(occtDst, f));
}

const licDst = join(root, 'public', 'licenses');
mkdirSync(licDst, { recursive: true });
copyFileSync(join(modules, 'geist', 'LICENSE.txt'), join(licDst, 'geist-OFL-1.1.txt'));
copyFileSync(join(occtSrc, 'license.occt-import-js.txt'), join(licDst, 'occt-import-js-LGPL-2.1.txt'));
copyFileSync(join(occtSrc, 'license.occt.txt'), join(licDst, 'occt-LGPL-2.1-exception.txt'));

console.log('copied occt-import-js and licenses to public/');
