// このアプリと、同梱するソフトウェア・フォントのライセンス。
// LGPL の部品を使っていることは、区分を開かなくても見える場所に書く。
import { useEffect, useState } from 'react';
import { useUi } from '../store/uiStore';
import { Modal } from './HelpDialog';
import { DisclosureSection } from './primitives';

// 本文は copy-vendor.mjs と license-notices.mjs が licenses/ に置く。
const GROUPS: { id: string; title: string; summary: string; files: string[] }[] = [
  { id: 'app', title: 'このアプリ', summary: 'Apache 2.0', files: ['LICENSE.txt', 'NOTICE.txt'] },
  {
    id: 'step',
    title: 'STEP の読み込み部品',
    summary: 'LGPL-2.1 ほか',
    files: ['occt-import-js-LGPL-2.1.txt', 'occt-LGPL-2.1.txt', 'occt-LGPL-exception.txt', 'emscripten.txt'],
  },
  { id: 'screen', title: '画面で使うライブラリ', summary: 'MIT ほか', files: ['npm.txt', 'tailwindcss-MIT.txt'] },
  { id: 'host', title: 'アプリの土台で使うライブラリ', summary: 'MIT・BSD ほか', files: ['go-modules.txt'] },
  { id: 'fonts', title: 'フォント', summary: 'SIL OFL 1.1', files: ['geist-OFL-1.1.txt', 'noto-sans-jp-OFL-1.1.txt'] },
];

async function readLicense(file: string) {
  const res = await fetch(new URL(`licenses/${file}`, new URL(import.meta.env.BASE_URL, location.href)));
  // 開発用サーバーは、無いファイルにも画面の HTML を返す
  if (!res.ok || res.headers.get('content-type')?.includes('text/html')) throw new Error(`${file} がありません`);
  return res.text();
}

function LicenseText({ title, files }: { title: string; files: string[] }) {
  const [text, setText] = useState('読み込んでいます…');
  useEffect(() => {
    let alive = true;
    void Promise.all(files.map(readLicense))
      .then((texts) => texts.join('\n\n'))
      .catch((e: unknown) => {
        console.warn('ライセンス文を読み込めません', e);
        return '読み込めませんでした。閉じて、もう一度開いてください。';
      })
      .then((next) => alive && setText(next));
    return () => {
      alive = false;
    };
  }, [files]);
  return (
    <pre tabIndex={0} aria-label={`${title}のライセンス全文`} className="focus-ring thin-scroll max-h-[40vh] select-text overflow-y-auto whitespace-pre-wrap rounded-lg bg-panel-2 p-3 font-mono text-note text-text-2 [overflow-wrap:anywhere]">
      {text}
    </pre>
  );
}

function Dialog() {
  return (
    <Modal title="ライセンス" width={720} testId="license-dialog" onClose={() => useUi.getState().setLicenseOpen(false)}>
      <div className="space-y-2 px-4 py-4 text-read text-text-2">
        <p className="text-ui text-text">Machine Review は Apache License 2.0 で公開しています。© 2026 yumd</p>
        <p>
          STEP の読み込みには Open CASCADE Technology（© OPEN CASCADE SAS）と occt-import-js（© Viktor Kovacs）を使っています。この部品とその利用には LGPL-2.1 が適用されます。
        </p>
        <p className="select-text [overflow-wrap:anywhere]">ソースコードは https://github.com/umd0730/machine-3d-review/releases で配っています。</p>
      </div>
      {GROUPS.map((g) => (
        <DisclosureSection key={g.id} title={g.title} summary={g.summary} testId={`license-${g.id}`}>
          <LicenseText title={g.title} files={g.files} />
        </DisclosureSection>
      ))}
    </Modal>
  );
}

export function LicenseDialog() {
  return useUi((s) => s.licenseOpen) ? <Dialog /> : null;
}
