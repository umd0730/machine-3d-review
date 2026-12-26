// マニュアルの再生画面（iframe 内 ?manualStage=1）かどうかの判定と URL。
// main.tsx と backend から先に読むため、ほかの store や Three.js には依存しない。

export const isManualStage = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('manualStage') === '1';

export const stageUrl = () => `${window.location.pathname}?manualStage=1`;
