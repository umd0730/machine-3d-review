// Go の依存モジュールと標準ライブラリのライセンス文を licenses/go-modules.txt にまとめる。
// go.mod の依存を変えたら実行する（Go が必要）： node frontend/scripts/make-go-licenses.mjs
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const env = { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' };
const go = (...args) => execFileSync('go', args, { cwd: root, env, encoding: 'utf8', maxBuffer: 1 << 26 });

const licenseFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /^(license|licence|copying|notice|patents)/i.test(e.name) && !/\.go$/.test(e.name))
    .map((e) => join(dir, e.name))
    .sort();

// Windows 版に含まれるパッケージのフォルダー。モジュールの下の階層に別のライセンスがあれば一緒に載せる。
// frontend/dist がなくても一覧を出せるように -e を付ける。
const packageDirs = go('list', '-e', '-deps', '-tags', 'production', '-f', '{{if .Module}}{{.Module.Path}}\t{{.Dir}}{{end}}', '.')
  .split('\n')
  .filter(Boolean)
  .map((line) => line.split('\t'));

const required = JSON.parse(go('mod', 'edit', '-json')).Require.sort((a, b) => (a.Path < b.Path ? -1 : 1));

const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
const sections = [`## Go standard library\n\n${read(join(go('env', 'GOROOT').trim(), 'LICENSE'))}`];
for (const { Path, Version } of required) {
  const { Dir } = JSON.parse(go('mod', 'download', '-json', `${Path}@${Version}`));
  const files = new Set(licenseFiles(Dir));
  for (const [modulePath, packageDir] of packageDirs) {
    if (modulePath !== Path) continue;
    for (let d = packageDir; d.startsWith(Dir) && d !== Dir; d = dirname(d)) licenseFiles(d).forEach((f) => files.add(f));
  }
  if (!files.size) throw new Error(`${Path}@${Version} のライセンス文が見つかりません`);
  const texts = [...files].map((f) => `--- ${relative(Dir, f).replaceAll('\\', '/')} ---\n\n${read(f)}`);
  sections.push(`## ${Path} ${Version}\n\n${texts.join('\n\n')}`);
}

writeFileSync(join(root, 'licenses', 'go-modules.txt'), `${sections.join('\n\n\n')}\n`);
console.log(`wrote licenses/go-modules.txt (${required.length} modules)`);
