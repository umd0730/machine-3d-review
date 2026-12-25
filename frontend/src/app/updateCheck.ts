// 新しいバージョンの確認。起動時に GitHub の公開情報を読み、新しいバージョンがあれば知らせる。導入は利用者がインストーラーで行う。
// 装置の情報は送らない。オフラインや社内の通信制限で確認できないのは普通のことなので、失敗は知らせない。
import { version } from '../../package.json';
import { backend, errorMessage } from '../backend';
import { getSetting, setSetting } from '../store/settings';
import { notify } from '../ui/feedback';

const LATEST = 'https://api.github.com/repos/umd0730/machine-3d-review/releases/latest';
/** 開くページは固定する。応答に含まれる URL は使わない。 */
const DOWNLOAD_PAGE = 'https://github.com/umd0730/machine-3d-review/releases/latest';
const TIMEOUT = 10_000;

export const updateCheckEnabled = () => getSetting('updateCheck') !== false;
export const setUpdateCheckEnabled = (v: boolean) => setSetting('updateCheck', v);

function parse(v: unknown): [number, number, number] | null {
  const m = typeof v === 'string' ? /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** tag が current より新しい正式なリリースなら、その番号（先頭の v なし）を返す。 */
export function newerVersion(tag: unknown, current: string): string | null {
  const a = parse(tag);
  const b = parse(current);
  if (!a || !b) return null;
  const i = a.findIndex((x, k) => x !== b[k]);
  return i >= 0 && a[i] > b[i] ? a.join('.') : null;
}

/** 新しいバージョンを確かめる。確認しない設定・対応しない環境・失敗のときは何もしない。 */
export async function checkForUpdate(): Promise<void> {
  const { openUrl } = backend;
  if (!openUrl || !updateCheckEnabled()) return;
  let latest: string | null;
  try {
    const res = await fetch(LATEST, { signal: AbortSignal.timeout(TIMEOUT), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) return;
    latest = newerVersion(((await res.json()) as { tag_name?: unknown } | null)?.tag_name, version);
  } catch {
    return;
  }
  // 確認している間に設定がオフになった場合も知らせない
  if (!latest || !updateCheckEnabled() || getSetting('skippedVersion') === latest) return;
  const found = latest;
  notify('info', `新しいバージョン ${found} があります`, `今のバージョンは ${version} です。作業を保存し、アプリを終了してからインストールしてください。`, {
    timeout: -1,
    key: 'update',
    actions: [
      {
        label: 'ダウンロードページを開く',
        primary: true,
        run: () => void openUrl(DOWNLOAD_PAGE).catch((e: unknown) => notify('error', 'ダウンロードページを開けませんでした', `${errorMessage(e)}。ブラウザで ${DOWNLOAD_PAGE} を開いてください。`)),
      },
      { label: 'このバージョンは知らせない', run: () => setSetting('skippedVersion', found) },
    ],
  });
}
