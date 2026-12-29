// 接続する AI（ハーネス）ごとの設定の書き方。増やすときは CLIENTS に1件足す。
// 書式は 2026-12 時点の各ツールの公式資料に合わせている（Claude Code・Codex・OpenCode は CLI でも確認）。
export interface McpEndpoint {
  url: string;
  token: string;
}

export interface SetupItem {
  label?: string;
  text: string;
  copyLabel: string;
}

export interface McpClient {
  id: string;
  label: string;
  /** 設定する場所と方法 */
  howTo: string;
  items: (e: McpEndpoint) => SetupItem[];
}

export const SERVER_NAME = 'machine-review';
const json = (v: unknown) => JSON.stringify(v, null, 2);
const headers = (token: string) => ({ Authorization: `Bearer ${token}` });
const command = (text: string): SetupItem[] => [{ text, copyLabel: 'コマンドをコピー' }];
const config = (text: string): SetupItem[] => [{ text, copyLabel: '設定をコピー' }];
/** 名前・URL・ヘッダーを画面へ入力するツール向け */
const fields = ({ url, token }: McpEndpoint): SetupItem[] => [
  { label: '名前', text: SERVER_NAME, copyLabel: 'コピー' },
  { label: 'URL', text: url, copyLabel: 'コピー' },
  { label: 'ヘッダー名', text: 'Authorization', copyLabel: 'コピー' },
  { label: 'ヘッダーの値', text: `Bearer ${token}`, copyLabel: 'コピー' },
];

export const CLIENTS: readonly McpClient[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    howTo: 'ターミナルで1回だけ実行します。',
    items: ({ url, token }) => command(`claude mcp add --scope user --transport http ${SERVER_NAME} ${url} --header "Authorization: Bearer ${token}"`),
  },
  {
    id: 'codex',
    label: 'Codex',
    howTo: '設定ファイル %USERPROFILE%\\.codex\\config.toml の末尾に追記し、Codex を起動し直します。',
    items: ({ url, token }) => config(`[mcp_servers.${SERVER_NAME}]\nurl = ${JSON.stringify(url)}\nhttp_headers = { "Authorization" = ${JSON.stringify(`Bearer ${token}`)} }`),
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    howTo: 'ターミナルで1回だけ実行します。',
    items: ({ url, token }) => command(`opencode mcp add ${SERVER_NAME} --global --url ${url} --header "Authorization=Bearer ${token}"`),
  },
  {
    id: 'pi',
    label: 'Pi',
    howTo: '設定ファイル %USERPROFILE%\\.pi\\agent\\mcp.json に書きます。すでに mcpServers があれば、その中へ足します。',
    items: ({ url, token }) => config(json({ mcpServers: { [SERVER_NAME]: { url, headers: headers(token) } } })),
  },
  {
    id: 't3-code',
    label: 'T3 Code',
    howTo: 'T3 Code の Settings → Tools でサーバーを追加し、次の値を入れます。ヘッダーの値は Secret にします。',
    items: fields,
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot',
    howTo: '設定ファイル %USERPROFILE%\\.copilot\\mcp-config.json に書きます。すでに mcpServers があれば、その中へ足します。',
    items: ({ url, token }) => config(json({ mcpServers: { [SERVER_NAME]: { type: 'http', url, headers: headers(token), tools: ['*'] } } })),
  },
  {
    id: 'other',
    label: 'その他のツール',
    howTo: 'Streamable HTTP の MCP サーバーとして、次の値を登録します。',
    items: fields,
  },
];

export const findClient = (id: unknown): McpClient => CLIENTS.find((c) => c.id === id) ?? CLIENTS[0];
