import { isManualStage } from '../manual/stageMode';
import type { Backend } from './backend';
import { browserBackend } from './browserBackend';
import { desktopBackend } from './desktopBackend';
import { stageBackend } from './stageBackend';

/** Wails のウィンドウ内で動いているか（WebView2 / アセットサーバー経由）。 */
function isDesktop(): boolean {
  if (new URLSearchParams(location.search).get('backend') === 'browser') return false;
  const w = window as unknown as { chrome?: { webview?: unknown } };
  return location.hostname === 'wails.localhost' || location.protocol === 'wails:' || !!w.chrome?.webview;
}

export const backend: Backend = isManualStage ? stageBackend : isDesktop() ? desktopBackend : browserBackend;
export * from './backend';
