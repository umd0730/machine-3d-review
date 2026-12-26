import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { backend } from './backend';
import { isManualStage } from './manual/stageMode';
import { initSettings } from './store/settings';
import './styles/index.css';

async function main() {
  if (isManualStage) {
    // 明るい表示で、普段の設定とは別に動かす。設定の読み書きはしない
    initSettings({ theme: 'light', author: '生産技術' }, async () => {});
    // 入力欄を開くたびにカーソルを奪うと、マニュアルの画面を閉じるキーなどが使えなくなる
    HTMLElement.prototype.focus = () => {};
  } else {
    // 設定を読めなくても、既定の設定で起動する
    const settings = await backend.loadSettings().catch((e: unknown) => {
      console.warn('設定を読み込めません', e);
      return {};
    });
    initSettings(settings, (key, value) => backend.saveSetting(key, value));
  }
  // store は読み込んだ時点の設定で初期化されるため、設定の後に読み込む
  const { default: App } = await import('./App');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void main();
