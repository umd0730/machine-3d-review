// Wails（Go）側の ProjectService を呼ぶ実装。
import { Browser, Clipboard, Events } from '@wailsio/runtime';
import * as MCP from '../../bindings/machinereview/services/mcpservice';
import * as PS from '../../bindings/machinereview/services/projectservice';
import type { Backend, ImportResult, McpRequest, OpenResult } from './backend';

function toImportResult(r: Awaited<ReturnType<typeof PS.ImportModels>>): ImportResult {
  return {
    cancelled: r.cancelled,
    workspaceId: r.workspaceId,
    assets: (r.assets ?? []).filter((a) => a !== null).map((a) => ({ ...a, format: a.format as ImportResult['assets'][number]['format'] })),
    failed: r.failed ?? [],
  };
}

function toBase64(data: Uint8Array): string {
  let bin = '';
  // 引数の数の上限を超えないよう分割する
  for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const desktopBackend: Backend = {
  kind: 'desktop',
  async session() {
    const s = await PS.Session();
    return { workspaceId: s.workspaceId, recent: s.recent ?? [] };
  },
  async loadSettings() {
    return JSON.parse(await PS.Settings()) as Record<string, unknown>;
  },
  async saveSetting(key, value) {
    await PS.SaveSetting(key, JSON.stringify(value));
  },
  async newProject() {
    const s = await PS.NewProject();
    return { workspaceId: s.workspaceId };
  },
  async importModels() {
    return toImportResult(await PS.ImportModels());
  },
  async importContent(name, data) {
    return toImportResult(await PS.ImportContent(name, toBase64(data)));
  },
  async saveText(text, suggestedName) {
    return PS.SaveText(text, suggestedName);
  },
  async copyText(text) {
    await Clipboard.SetText(text);
  },
  async save(projectJson, path, suggestedName) {
    return PS.Save(projectJson, path ?? '', suggestedName);
  },
  async autoSave(projectJson, path) {
    return PS.AutoSave(projectJson, path);
  },
  async open(): Promise<OpenResult> {
    return PS.Open();
  },
  async openPath(path) {
    return PS.OpenPath(path);
  },
  async cancelOpen() {
    await PS.CancelOpen();
  },
  async readForProposal() {
    return PS.ReadForProposal();
  },
  async writeRecovery(projectJson, path) {
    await PS.WriteRecovery(projectJson, path ?? '');
  },
  async checkRecovery() {
    return PS.CheckRecovery();
  },
  async restoreRecovery() {
    return PS.RestoreRecovery();
  },
  async discardRecovery() {
    await PS.DiscardRecovery();
  },
  assetUrl(workspaceId, file) {
    return `/ws/${encodeURIComponent(workspaceId)}/${encodeURIComponent(file)}`;
  },
  setDirty(dirty) {
    // 通知に失敗しても編集は続けられる。閉じる確認が出ない可能性だけが残るため記録する
    PS.SetDirty(dirty).catch((e: unknown) => console.warn('SetDirty に失敗しました', e));
  },
  onCloseRequested(cb) {
    return Events.On('app:close-requested', () => cb());
  },
  async confirmClose() {
    await PS.ConfirmClose();
  },
  async openUrl(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') throw new Error('https の URL 以外は開けません');
    await Browser.OpenURL(parsed.toString());
  },
  mcp: {
    status: () => MCP.Status(),
    register: (catalog) => MCP.Register(JSON.stringify(catalog)),
    setEnabled: (enabled) => MCP.SetEnabled(enabled),
    setPort: (port) => MCP.SetPort(port),
    regenerateToken: () => MCP.RegenerateToken(),
    onRequest: (cb) => Events.On('mcp:request', (e) => cb(e.data as McpRequest)),
    respond: async (id, res) => {
      await MCP.Respond(id, JSON.stringify(res));
    },
  },
};
