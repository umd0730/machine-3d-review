// 外部 AI との接続（MCP）の状態。設定の保存と待受は Go 側が行い、ここでは表示用に持つ。
import { create } from 'zustand';
import { backend, errorMessage, type McpStatus } from '../backend';

interface McpState {
  status: McpStatus | null;
  /** 切り替えの処理中か（連打による二重の切り替えを防ぐ） */
  pending: boolean;
  /** 設定の保存などに失敗した理由 */
  error: string | null;
  lastActivity: { title: string; at: number } | null;
  /** 接続の操作を行い、結果の状態を反映する */
  run: (op: () => Promise<McpStatus>) => Promise<void>;
  recordActivity: (title: string) => void;
}

export const useMcp = create<McpState>((set, get) => ({
  status: null,
  pending: false,
  error: null,
  lastActivity: null,
  run: async (op) => {
    if (get().pending) return;
    set({ pending: true, error: null });
    try {
      set({ status: await op() });
    } catch (e) {
      // 失敗しても、実際の待受の状態を表示する
      const status = await backend.mcp.status().catch(() => get().status);
      set({ status, error: errorMessage(e) });
    } finally {
      set({ pending: false });
    }
  },
  recordActivity: (title) => set({ lastActivity: { title, at: Date.now() } }),
}));
