// マニュアルの再生画面で使うバックエンド。保存・コピー・設定の変更を押しても、利用者のファイルやクリップボードには何もしない。
import type { Backend } from './backend';
import { browserBackend } from './browserBackend';

const WORKSPACE = 'manual-stage';
const unavailable = () => Promise.reject(new Error('マニュアルの再生中は使えません'));

export const stageBackend: Backend = {
  ...browserBackend,
  session: async () => ({ workspaceId: WORKSPACE, recent: [] }),
  loadSettings: async () => ({}),
  saveSetting: async () => {},
  newProject: async () => ({ workspaceId: WORKSPACE }),
  importModels: unavailable,
  importContent: unavailable,
  saveText: async (_text, name) => ({ cancelled: false, path: name, savedAt: new Date().toISOString() }),
  copyText: async () => {},
  save: async (_json, _path, name) => ({ cancelled: false, path: `${name || '装置'}.m3r`, savedAt: new Date().toISOString() }),
  autoSave: null,
  openUrl: null,
  open: unavailable,
  openPath: unavailable,
  readForProposal: unavailable,
  writeRecovery: async () => {},
  checkRecovery: async () => ({ available: false, savedAt: '', filePath: '' }),
  restoreRecovery: unavailable,
  discardRecovery: async () => {},
  assetUrl: () => '',
};
