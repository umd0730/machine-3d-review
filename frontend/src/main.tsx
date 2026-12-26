import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { backend } from './backend';
import { isManualStage } from './manual/stageMode';
import { initSettings } from './store/settings';
import './styles/index.css';

async function main() {
  if (isManualStage) {
    // 隔離ステージは利用者の設定・保存領域へ一切読み書きしない
    const theme = new URLSearchParams(location.search).get('theme') === 'light' ? 'light' : 'dark';
    initSettings({ theme, author: '生産技術' }, async () => {});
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
