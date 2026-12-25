// 外部 AI との接続（MCP）の状態の表示。設定画面と AI のパネルで揃える。
import { useMcp } from '../store/mcpStore';
import { Tag } from './kit';

export function McpTag() {
  const status = useMcp((s) => s.status);
  return <Tag tone={status?.running ? 'ok' : status?.enabled ? 'err' : 'none'}>{status?.running ? '受付中' : status?.enabled ? '受付できません' : '停止中'}</Tag>;
}

export function McpActivity() {
  const last = useMcp((s) => s.lastActivity);
  return <>{last ? `最後の操作：${last.title}（${new Date(last.at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}）` : 'AIからの操作はまだありません'}</>;
}
