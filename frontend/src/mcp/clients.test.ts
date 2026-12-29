import { describe, expect, it } from 'vitest';
import { CLIENTS, findClient } from './clients';

const endpoint = { url: 'http://127.0.0.1:50000/mcp', token: 'secret-token' };

describe('AI側の設定', () => {
  it.each(CLIENTS.map((c) => [c.label, c] as const))('%s の設定に、いまの URL とトークンが入る', (_label, client) => {
    const text = client.items(endpoint).map((i) => i.text).join('\n');
    expect(text).toContain(endpoint.url);
    expect(text).toContain(`Bearer ${endpoint.token}`);
  });
  it('設定ファイルに貼る JSON は、そのまま読める', () => {
    for (const id of ['pi', 'copilot']) {
      const parsed = JSON.parse(findClient(id).items(endpoint)[0].text) as { mcpServers: Record<string, { url: string }> };
      expect(parsed.mcpServers['machine-review'].url).toBe(endpoint.url);
    }
  });
  it('知らない選択値なら、先頭のツールにする', () => {
    expect(findClient('unknown')).toBe(CLIENTS[0]);
  });
  it('Codex の TOML 設定は引用符やバックスラッシュをエスケープする', () => {
    const text = findClient('codex').items({ url: endpoint.url, token: 'a"b\\c' })[0].text;
    expect(text).toContain('"Authorization" = "Bearer a\\"b\\\\c"');
  });
});
