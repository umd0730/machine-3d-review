// ブラウザだけで動かす実装（開発・E2E・デモ用）。
// 取込ファイルはメモリに置き、保存は .m3r のダウンロード、読込はファイル選択で行う。
// .m3r の構成は Go 側（internal/project）と同じ。
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Backend, ImportedFile, McpBackend, McpRequest, McpResponse, McpStatus, OpenResult } from './backend';

const WORKSPACE = 'browser';
const RECOVERY_KEY = 'mr.recovery';
const SETTINGS_KEY = 'mr.settings';
const assets = new Map<string, Blob>();
const urls = new Map<string, string>();

const ASSET_RE = /^[a-f0-9]{16}\.(step|stp|glb|gltf|stl|obj)$/;

function formatOf(name: string): ImportedFile['format'] | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'step' || ext === 'stp') return 'step';
  if (ext === 'glb' || ext === 'gltf' || ext === 'stl' || ext === 'obj') return ext;
  return null;
}

async function sha256(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    input.dataset.testid = 'file-picker';
    document.body.appendChild(input);
    let settled = false;
    const done = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => done([...(input.files ?? [])]));
    input.addEventListener('cancel', () => done([]));
    input.click();
  });
}

function putAsset(file: string, blob: Blob) {
  assets.set(file, blob);
  const old = urls.get(file);
  if (old) URL.revokeObjectURL(old);
  urls.delete(file);
}

const MAX_ZIP_ENTRIES = 10_000;
const MAX_PROJECT_JSON = 64 * 1024 * 1024;
const MAX_ASSET_SIZE = 512 * 1024 * 1024;
const MAX_TOTAL_SIZE = 1024 * 1024 * 1024;

/** 取込ファイルを直接登録する（ドラッグ＆ドロップ用）。 */
export async function importBrowserFiles(files: File[]) {
  const out: ImportedFile[] = [];
  const failed: string[] = [];
  for (const f of files) {
    const format = formatOf(f.name);
    if (!format) {
      failed.push(`${f.name}：対応していない形式です。STEP・GLB・STL・OBJ を選んでください`);
      continue;
    }
    if (f.size > MAX_ASSET_SIZE) {
      failed.push(`${f.name}：ファイルが大きすぎます（上限 512 MiB）`);
      continue;
    }
    const buf = await f.arrayBuffer();
    const sum = await sha256(buf);
    const ext = format === 'step' ? 'step' : format;
    const file = `${sum.slice(0, 16)}.${ext}`;
    putAsset(file, new Blob([buf]));
    out.push({ file, name: f.name, format, size: f.size, sha256: sum, imported: new Date().toISOString() });
  }
  return { cancelled: files.length === 0, workspaceId: WORKSPACE, assets: out, failed };
}

async function openFile(f: File): Promise<OpenResult> {
  let entries: Record<string, Uint8Array>;
  let entryCount = 0;
  let totalSize = 0;
  let oversized = false;
  try {
    entries = unzipSync(new Uint8Array(await f.arrayBuffer()), {
      filter(file) {
        entryCount++;
        if (entryCount > MAX_ZIP_ENTRIES) {
          oversized = true;
          return false;
        }
        const isProject = file.name === 'project.json';
        const isAsset = file.name.startsWith('assets/') && ASSET_RE.test(file.name.slice('assets/'.length));
        if (!isProject && !isAsset) return false;
        const limit = isProject ? MAX_PROJECT_JSON : MAX_ASSET_SIZE;
        if (file.originalSize > limit || totalSize + file.originalSize > MAX_TOTAL_SIZE) {
          oversized = true;
          return false;
        }
        totalSize += file.originalSize;
        return true;
      },
    });
  } catch {
    throw new Error('プロジェクトファイルを開けません（zip 形式ではありません）。.m3r ファイルを選んでください');
  }
  if (oversized) throw new Error('プロジェクトファイルが大きすぎるか、含まれるファイルが多すぎます');
  const pj = entries['project.json'];
  if (!pj) throw new Error('project.json が含まれていません。Machine Review で保存したファイルか確認してください');
  if (pj.byteLength > MAX_PROJECT_JSON) throw new Error('project.json が大きすぎます');
  let actualTotal = pj.byteLength;
  for (const [name, data] of Object.entries(entries)) {
    if (!name.startsWith('assets/')) continue;
    const file = name.slice('assets/'.length);
    if (!ASSET_RE.test(file)) continue;
    if (data.byteLength > MAX_ASSET_SIZE || actualTotal + data.byteLength > MAX_TOTAL_SIZE) {
      throw new Error('プロジェクトの合計サイズが大きすぎます');
    }
    actualTotal += data.byteLength;
    putAsset(file, new Blob([data as BlobPart]));
  }
  return { cancelled: false, path: f.name, project: strFromU8(pj), workspaceId: WORKSPACE };
}

/**
 * ブラウザは待受ができないため、状態だけを再現する。
 * window.__machineReviewMcp から、外部 AI の代わりにツールを呼べる（E2E と、開発中の中継用）。
 */
function createBrowserMcp(): McpBackend {
  let status: McpStatus = { enabled: false, running: false, port: 47831, url: 'http://127.0.0.1:47831/mcp', token: 'browser-preview-token', error: '' };
  let listener: ((req: McpRequest) => void) | null = null;
  let seq = 0;
  const waiting = new Map<string, (res: McpResponse) => void>();
  const update = async (patch: Partial<McpStatus>) => (status = { ...status, ...patch });
  return {
    status: async () => status,
    register: async (catalog) => {
      const call = (tool: string, args: unknown = {}) =>
        new Promise<McpResponse>((resolve) => {
          const id = String(++seq);
          waiting.set(id, resolve);
          listener?.({ id, tool, arguments: args, expiresAt: Date.now() + 60_000 });
        });
      Object.assign(window, { __machineReviewMcp: { catalog, call } });
      return status;
    },
    setEnabled: (enabled) => update({ enabled, running: enabled }),
    setPort: (port) => update({ port, url: `http://127.0.0.1:${port}/mcp` }),
    regenerateToken: () => update({ token: crypto.randomUUID() }),
    onRequest: (cb) => {
      listener = cb;
      return () => {
        if (listener === cb) listener = null;
      };
    },
    respond: async (id, res) => {
      waiting.get(id)?.(res);
      waiting.delete(id);
    },
  };
}

export const browserBackend: Backend = {
  kind: 'browser',
  async session() {
    return { workspaceId: WORKSPACE, recent: [] };
  },
  async loadSettings() {
    const v: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  },
  async saveSetting(key, value) {
    const cur = await this.loadSettings().catch(() => ({}));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...cur, [key]: value }));
  },
  async newProject() {
    return { workspaceId: WORKSPACE };
  },
  async importModels() {
    const files = await pickFiles('.step,.stp,.glb,.gltf,.stl,.obj', true);
    return importBrowserFiles(files);
  },
  async importContent(name, data) {
    const res = await importBrowserFiles([new File([data as BlobPart], name)]);
    if (res.failed.length) throw new Error(res.failed[0]);
    return res;
  },
  async saveText(text, suggestedName) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = suggestedName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { cancelled: false, path: suggestedName, savedAt: new Date().toISOString() };
  },
  async copyText(text) {
    await navigator.clipboard.writeText(text);
  },
  async save(projectJson, _path, suggestedName) {
    const header = JSON.parse(projectJson) as { assets?: { file: string }[] };
    const projectBytes = strToU8(projectJson);
    if (projectBytes.byteLength > MAX_PROJECT_JSON) {
      throw new Error('プロジェクトの内容が大きすぎるため保存できません（上限 64 MiB）。使わない案や部品を減らしてください');
    }
    let totalSize = projectBytes.byteLength;
    const seen = new Set<string>();
    const zip: Record<string, Uint8Array> = { 'project.json': projectBytes };
    for (const a of header.assets ?? []) {
      if (seen.has(a.file)) continue;
      seen.add(a.file);
      if (seen.size + 1 > MAX_ZIP_ENTRIES) {
        throw new Error('取り込んだモデルが多すぎるため保存できません');
      }
      const blob = assets.get(a.file);
      if (!blob) throw new Error(`取込ファイル ${a.file} がありません。モデルを取り込み直してください`);
      if (blob.size > MAX_ASSET_SIZE) {
        throw new Error(`取込ファイル ${a.file} が大きすぎるため保存できません（上限 512 MiB）`);
      }
      totalSize += blob.size;
      if (totalSize > MAX_TOTAL_SIZE) {
        throw new Error('プロジェクトの合計サイズが大きすぎるため保存できません（上限 1 GiB）。使わないモデルを減らしてください');
      }
      zip[`assets/${a.file}`] = new Uint8Array(await blob.arrayBuffer());
    }
    const data = zipSync(zip, { level: 6 });
    const name = `${suggestedName || 'project'}.m3r`;
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    try {
      localStorage.removeItem(RECOVERY_KEY);
    } catch {
      /* 無視 */
    }
    return { cancelled: false, path: name, savedAt: new Date().toISOString() };
  },
  // 保存のたびにダウンロードになるため、自動では保存しない
  autoSave: null,
  // 開発・テスト用でインストールしないため、新しいバージョンを確認しない
  openUrl: null,
  async open() {
    const [f] = await pickFiles('.m3r', false);
    if (!f) return { cancelled: true, path: '', project: '', workspaceId: WORKSPACE };
    return openFile(f);
  },
  async openPath() {
    throw new Error('ブラウザ版ではパスを指定して開けません');
  },
  async cancelOpen() {
    // 取込ファイルの置き場は1つだけのため、戻すものはない
  },
  async readForProposal() {
    return this.open(); // 取込ファイルの置き場は1つだけのため、開くときと同じ
  },
  async writeRecovery(projectJson, path) {
    try {
      localStorage.setItem(RECOVERY_KEY, JSON.stringify({ savedAt: new Date().toISOString(), filePath: path ?? '', project: projectJson }));
    } catch {
      /* 容量超過などは無視（ブラウザ版の復旧は補助機能） */
    }
  },
  async checkRecovery() {
    try {
      const r = localStorage.getItem(RECOVERY_KEY);
      if (!r) return { available: false, savedAt: '', filePath: '' };
      const v = JSON.parse(r) as { savedAt: string; filePath: string };
      return { available: true, savedAt: v.savedAt, filePath: v.filePath };
    } catch {
      return { available: false, savedAt: '', filePath: '' };
    }
  },
  async restoreRecovery() {
    const r = localStorage.getItem(RECOVERY_KEY);
    if (!r) throw new Error('復旧データがありません');
    const v = JSON.parse(r) as { filePath: string; project: string };
    return { cancelled: false, path: v.filePath, project: v.project, workspaceId: WORKSPACE };
  },
  async discardRecovery() {
    try {
      localStorage.removeItem(RECOVERY_KEY);
    } catch {
      /* 無視 */
    }
  },
  assetUrl(_ws, file) {
    let u = urls.get(file);
    if (!u) {
      const blob = assets.get(file);
      if (!blob) return '';
      u = URL.createObjectURL(blob);
      urls.set(file, u);
    }
    return u;
  },
  // ブラウザでは beforeunload で確認するため、ネイティブへの通知は不要
  setDirty() {},
  onCloseRequested() {
    return () => {};
  },
  async confirmClose() {},
  mcp: createBrowserMcp(),
};
