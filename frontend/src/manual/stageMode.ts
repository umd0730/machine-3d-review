// 隔離再生ステージ（iframe 内 ?manualStage=1）の判定と URL 生成。
// main.tsx から軽く参照できるよう、Three.js / R3F 依存は持たせない。
import type { ThemeName } from '../store/uiStore';

export const isManualStage =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('manualStage') === '1';

export function buildStageUrl(theme: ThemeName): string {
  const params = new URLSearchParams();
  const cur = new URLSearchParams(window.location.search);
  if (cur.get('backend') === 'browser') params.set('backend', 'browser');
  params.set('manualStage', '1');
  params.set('theme', theme);
  return `${window.location.pathname}?${params.toString()}`;
}
