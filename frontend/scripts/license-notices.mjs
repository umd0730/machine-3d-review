// ビルドした画面に含まれる npm パッケージのライセンス文を licenses/npm.txt にまとめる Vite プラグイン。
// Web Worker は別にビルドされるため、そちらで見つかったパッケージも main の一覧へ合わせる。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// パッケージにライセンス文がないものは、配布元から写した文をここに置く（例：@scope__name.txt）。
const extraDir = fileURLToPath(new URL('../../licenses/npm/', import.meta.url));

function packageDir(moduleId) {
  const id = moduleId.replaceAll('\\', '/');
  const at = id.lastIndexOf('/node_modules/');
  if (id.startsWith('\0') || at < 0) return null;
  const root = at + '/node_modules/'.length;
  const [first, second] = id.slice(root).split('/');
  return id.slice(0, root) + (first.startsWith('@') ? `${first}/${second}` : first);
}

function licenseText(dir, name) {
  const inPackage = readdirSync(dir).find((f) => /^(license|licence|copying)/i.test(f));
  const file = inPackage ? join(dir, inPackage) : join(extraDir, `${name.replace('/', '__')}.txt`);
  return existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim() : null;
}

export function licenseNotices() {
  const dirs = new Set();
  const collect = (bundle) => {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk') continue;
      for (const dir of chunk.moduleIds.map(packageDir)) if (dir) dirs.add(dir);
    }
  };
  return {
    worker: () => ({ name: 'license-notices:worker', generateBundle: (_, bundle) => collect(bundle) }),
    main: {
      name: 'license-notices',
      apply: 'build',
      generateBundle(_, bundle) {
        collect(bundle);
        const sections = new Map();
        const missing = [];
        for (const dir of dirs) {
          const { name, version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
          const text = licenseText(dir, name);
          if (!text) missing.push(`${name}@${version}`);
          sections.set(`${name} ${version}`, `## ${name} ${version} (${license})\n\n${text}`);
        }
        if (missing.length) this.error(`ライセンス文がありません。licenses/npm/ に追加してください：${missing.join(', ')}`);
        const source = [...sections.keys()].sort().map((k) => sections.get(k)).join('\n\n\n');
        this.emitFile({ type: 'asset', fileName: 'licenses/npm.txt', source: `${source}\n` });
      },
    },
  };
}
