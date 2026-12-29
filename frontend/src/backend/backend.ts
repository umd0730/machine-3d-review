// デスクトップ（Wails/Go）とブラウザ（開発・E2E 用）で共通の保存・読込インターフェース。
import type { AssetRef } from '../domain/types';

export interface ImportedFile {
  file: string;
  name: string;
  format: AssetRef['format'];
  size: number;
  sha256: string;
  imported: string;
}

export interface ImportResult {
  cancelled: boolean;
  workspaceId: string;
  assets: ImportedFile[];
  failed: string[];
}

export interface SaveResult {
  cancelled: boolean;
  path: string;
  savedAt: string;
}

export interface OpenResult {
  cancelled: boolean;
  path: string;
  project: string;
  workspaceId: string;
}

export interface RecoveryInfo {
  available: boolean;
  savedAt: string;
  filePath: string;
}

/** 外部 AI との接続の状態。enabled は利用者の設定、running は実際に待ち受けているか。 */
export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  url: string;
  token: string;
  error: string;
}

export interface McpRequest {
  id: string;
  tool: string;
  arguments: unknown;
  /** Unix ミリ秒。過ぎていたら呼び出し元は待っていない */
  expiresAt: number;
}

export interface McpResponse {
  data?: unknown;
  image?: { data: string; mimeType: string };
  error?: string;
}

export interface McpBackend {
  status(): Promise<McpStatus>;
  /** ツールの一覧を登録する。有効に設定されていれば待受が始まる */
  register(catalog: object): Promise<McpStatus>;
  setEnabled(enabled: boolean): Promise<McpStatus>;
  setPort(port: number): Promise<McpStatus>;
  regenerateToken(): Promise<McpStatus>;
  onRequest(cb: (req: McpRequest) => void): () => void;
  respond(id: string, res: McpResponse): Promise<void>;
}

export interface Backend {
  kind: 'desktop' | 'browser';
  session(): Promise<{ workspaceId: string; recent: string[] }>;
  /** 利用者ごとの設定をすべて読む */
  loadSettings(): Promise<Record<string, unknown>>;
  saveSetting(key: string, value: unknown): Promise<void>;
  newProject(): Promise<{ workspaceId: string }>;
  importModels(): Promise<ImportResult>;
  /** 画面側が持つファイルの内容を作業フォルダへ保存する（AI の結果の取込用） */
  importContent(name: string, data: Uint8Array): Promise<ImportResult>;
  /** テキストを利用者が選んだ場所へ保存する */
  saveText(text: string, suggestedName: string): Promise<SaveResult>;
  copyText(text: string): Promise<void>;
  /** path が null なら保存先を尋ねる */
  save(projectJson: string, path: string | null, suggestedName: string): Promise<SaveResult>;
  /** 利用者の操作なしに path へ上書きする。ほかで変更されたファイルは上書きせずに失敗する。対応しない環境では null */
  autoSave: ((projectJson: string, path: string) => Promise<SaveResult>) | null;
  open(): Promise<OpenResult>;
  openPath(path: string): Promise<OpenResult>;
  /** 直前に開いた・復元した内容を画面で読めなかったとき、作業フォルダを開く前に戻す */
  cancelOpen(): Promise<void>;
  /** 案として加えるプロジェクトを選んで読む。取込ファイルは今の作業フォルダへ加わる */
  readForProposal(): Promise<OpenResult>;
  writeRecovery(projectJson: string, path: string | null): Promise<void>;
  checkRecovery(): Promise<RecoveryInfo>;
  restoreRecovery(): Promise<OpenResult>;
  discardRecovery(): Promise<void>;
  /** 取込ファイルを読むための URL */
  assetUrl(workspaceId: string, file: string): string;
  /** 未保存の変更の有無をネイティブ側へ伝える（ウィンドウを閉じる前の確認に使う） */
  setDirty(dirty: boolean): void;
  /** ウィンドウの×ボタンなどで閉じようとしたときの通知を受け取る。解除関数を返す */
  onCloseRequested(cb: () => void): () => void;
  /** 確認が済んだのでウィンドウを閉じる */
  confirmClose(): Promise<void>;
  /** 利用者の既定のブラウザで URL を開く。新しいバージョンを案内しない環境では null */
  openUrl: ((url: string) => Promise<void>) | null;
  /** 外部 AI（Codex・Claude Code など）との接続 */
  mcp: McpBackend;
}

/** Go から返るエラーを、利用者に見せる文字列にする。 */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return '原因不明のエラーです';
}
