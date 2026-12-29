// 設定画面：画面の明るさ・自動保存・自分の名前・新しいバージョンの確認・外部 AI との接続（MCP）。
import { useEffect, useRef, useState } from 'react';
import { AUTO_SAVE_CHOICES, autoSaveMinutes, setAutoSaveMinutes } from '../app/autoSave';
import { version } from '../../package.json';
import { getAuthor, setAuthor } from '../app/commands';
import { checkForUpdate, setUpdateCheckEnabled, updateCheckEnabled } from '../app/updateCheck';
import { backend, errorMessage, type McpStatus } from '../backend';
import { CLIENTS, findClient } from '../mcp/clients';
import { useMcp } from '../store/mcpStore';
import { getSetting, setSetting } from '../store/settings';
import { useUi } from '../store/uiStore';
import { confirm } from './feedback';
import { Modal } from './HelpDialog';
import { Btn, inputClass } from './kit';
import { McpActivity, McpTag } from './mcpStatus';
import { Note } from './Note';
import { DisclosureSection, InkToggle, MorphPillButton, SelectMenu, SlidingTabs } from './primitives';

const HIDDEN = '••••••••••••';
const HEADING = 'text-ui font-semibold text-text';
const ROW = 'border-t border-line px-5 py-3.5 first:border-t-0';

function StatusLine() {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-note text-text-3">
      <span role="status" data-testid="mcp-status">
        <McpTag />
      </span>
      <span data-testid="mcp-activity">
        <McpActivity />
      </span>
    </div>
  );
}

function PortField({ status }: { status: McpStatus }) {
  const pending = useMcp((s) => s.pending);
  const [text, setText] = useState(String(status.port));
  const port = Number(text);
  const valid = /^\d+$/.test(text) && port >= 1024 && port <= 65535;
  const changed = text !== String(status.port);
  const commit = () => {
    if (valid && changed) void useMcp.getState().run(() => backend.mcp.setPort(port));
  };
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
      <label htmlFor="mcp-port" className="w-[92px] shrink-0 text-note text-text-2">ポート番号</label>
      <input
        id="mcp-port"
        data-testid="mcp-port"
        inputMode="numeric"
        value={text}
        aria-invalid={!valid}
        aria-describedby="mcp-port-note"
        onChange={(e) => setText(e.target.value.trim())}
        onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && commit()}
        className={`num w-[110px] ${inputClass} ${valid ? '' : '!border-err'}`}
      />
      {changed ? (
        <Btn testId="mcp-port-apply" disabled={!valid || pending} onClick={commit}>
          変更
        </Btn>
      ) : null}
      <p id="mcp-port-note" className={`w-full text-read ${valid ? 'text-text-3' : 'text-err'}`}>
        {!valid ? '1024〜65535 の数字で入力してください' : changed ? '変更すると、AI側の設定も作り直しが必要です' : ''}
      </p>
    </div>
  );
}

function TokenField({ status }: { status: McpStatus }) {
  const pending = useMcp((s) => s.pending);
  const [shown, setShown] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const regenerate = async () => {
    const answer = await confirm(
      '接続トークンを作り直しますか？',
      <p>いま接続しているAIは、すべて接続できなくなります。続けて使うAIには、新しい設定を入れ直してください。</p>,
      [{ value: 'regenerate', label: '作り直す', danger: true }],
    );
    button.current?.focus();
    if (answer === 'regenerate') await useMcp.getState().run(() => backend.mcp.regenerateToken());
  };
  return (
    <div className="flex items-center gap-2.5">
      <span id="mcp-token-label" className="w-[92px] shrink-0 text-note text-text-2">トークン</span>
      <output
        aria-labelledby="mcp-token-label"
        data-testid="mcp-token"
        className={`num thin-scroll control-height control-radius flex min-w-0 flex-1 select-text items-center whitespace-nowrap border border-control-border bg-work-surface px-2.5 text-note text-text-2 ${shown ? 'overflow-x-auto' : 'overflow-hidden'}`}
      >
        {shown ? status.token : HIDDEN}
      </output>
      <Btn aria-pressed={shown} testId="mcp-token-show" onClick={() => setShown(!shown)}>
        {shown ? '隠す' : '表示'}
      </Btn>
      <Btn ref={button} testId="mcp-token-new" disabled={pending} onClick={() => void regenerate()}>
        作り直す
      </Btn>
    </div>
  );
}

function ClientSetup({ status }: { status: McpStatus }) {
  const [clientId, setClientId] = useState(() => findClient(getSetting('mcpClient')).id);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const client = findClient(clientId);
  const items = client.items(status);
  const masked = client.items({ ...status, token: HIDDEN });

  const copy = async (text: string) => {
    setError(null);
    try {
      await backend.copyText(text);
      setCopied(text); // 内容が変わったら「コピーしました」を消すため、文面で覚える
    } catch (e) {
      setError(`コピーできませんでした（${errorMessage(e)}）`);
    }
  };

  return (
    <section aria-label="AI側の設定" className="mt-3.5">
      <div className="flex items-center gap-3">
        <h3 className="flex-1 text-ui text-text">使うAI</h3>
        <div className="w-[220px]">
          <SelectMenu
            ariaLabel="使うAI"
            testId="mcp-client"
            value={client.id}
            options={CLIENTS.map((c) => ({ value: c.id, label: c.label }))}
            onChange={(id) => {
              setClientId(id);
              setSetting('mcpClient', id);
            }}
          />
        </div>
      </div>
      <p className="mt-2 mb-2 text-read break-words text-text-3">{client.howTo}</p>
      <div className={status.enabled ? '' : 'opacity-45'}>
        {items.map((item, i) => {
          const done = copied === item.text;
          const button = (
            <MorphPillButton
              testId={`mcp-copy-${i}`}
              variant={item.label ? 'secondary' : 'primary'}
              state={done ? 'done' : 'idle'}
              idleLabel={item.copyLabel}
              doneLabel="コピーしました"
              title={item.label ? `${item.label}をコピー` : undefined}
              disabled={!status.enabled}
              onClick={() => void copy(item.text)}
              onReset={() => setCopied(null)}
            />
          );
          return item.label ? (
            <div key={item.label} className="mt-2 flex items-center gap-2.5">
              <span className="w-[84px] shrink-0 text-note text-text-2">{item.label}</span>
              <code className="min-w-0 flex-1 font-mono text-note break-all text-text">{masked[i].text}</code>
              {button}
            </div>
          ) : (
            <div key={client.id}>
              <pre data-testid="mcp-snippet" className="thin-scroll max-h-[200px] overflow-auto rounded-lg border border-line-2 bg-bg px-3 py-2.5 font-mono text-note break-all whitespace-pre-wrap text-text-2">
                {masked[i].text}
              </pre>
              <div className="mt-2.5 flex justify-end">{button}</div>
            </div>
          );
        })}
      </div>
      <p className="mt-2.5 text-read text-text-3">
        {status.enabled ? '接続トークンが含まれます。他の人に渡さないでください。' : '接続の受け付けを有効にすると、コピーできます。'}
      </p>
      {error ? <p role="alert" className="mt-2 text-read text-err">{error}</p> : null}
    </section>
  );
}

function NameField() {
  const [name, setName] = useState(getAuthor);
  const commit = () => {
    if (name.trim() !== getAuthor()) setAuthor(name.trim());
  };
  return (
    <input
      value={name}
      aria-label="自分の名前"
      data-testid="author-name"
      placeholder="例：生産技術 山田"
      maxLength={60}
      onChange={(e) => setName(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && commit()}
      className={`${inputClass} w-[220px]`}
    />
  );
}

function AutoSaveField() {
  const [minutes, setMinutes] = useState(autoSaveMinutes);
  return (
    <div className="w-[220px]">
      <SelectMenu
        ariaLabel="自動保存"
        testId="auto-save"
        value={String(minutes)}
        options={AUTO_SAVE_CHOICES.map((m) => ({ value: String(m), label: m ? `${m}分ごと` : 'しない' }))}
        onChange={(v) => {
          setMinutes(Number(v));
          setAutoSaveMinutes(Number(v));
        }}
      />
    </div>
  );
}

function UpdateCheckField() {
  const [on, setOn] = useState(updateCheckEnabled);
  return (
    <InkToggle
      testId="update-check"
      ariaLabel="新しいバージョンを知らせる"
      checked={on}
      onChange={(v) => {
        setOn(v);
        setUpdateCheckEnabled(v);
        void checkForUpdate();
      }}
    />
  );
}

function Dialog() {
  const theme = useUi((s) => s.theme);
  const status = useMcp((s) => s.status);
  const pending = useMcp((s) => s.pending);
  const error = useMcp((s) => s.error);

  useEffect(() => {
    // 起動時に状態を取れていない場合も、開くたびに今の状態を確かめる
    void useMcp.getState().run(() => backend.mcp.status());
  }, []);

  const problem = error || status?.error;
  return (
    <Modal title="設定" width={600} testId="settings-dialog" onClose={() => useUi.getState().setSettingsOpen(false)}>
      <div className={`${ROW} flex items-center gap-3`}>
        <h3 className="flex-1 text-ui-lg font-bold text-text">画面の明るさ</h3>
        <div className="w-[220px]">
          <SlidingTabs
            appearance="business"
            arrowSelects
            role="radiogroup"
            ariaLabel="画面の明るさ"
            fullWidth
            value={theme}
            onChange={(v) => useUi.getState().setTheme(v)}
            items={[
              { value: 'dark', label: '暗い', testId: 'theme-dark' },
              { value: 'light', label: '明るい', testId: 'theme-light' },
            ]}
          />
        </div>
      </div>
      <div className={`${ROW} flex items-center gap-3`}>
        <div className="flex-1">
          <h3 className="text-ui-lg font-bold text-text">自動保存</h3>
          <p className="text-read text-text-3">一度保存したファイルに上書きします。</p>
        </div>
        <AutoSaveField />
      </div>
      <div className={`${ROW} flex items-center gap-3`}>
        <div className="flex-1">
          <h3 className={HEADING}>自分の名前</h3>
          <p className="text-read text-text-3">指摘と返信に付きます。</p>
        </div>
        <NameField />
      </div>
      <div className={`${ROW} flex items-center gap-3`}>
        <div className="flex-1">
          <h3 className={HEADING}>新しいバージョンを知らせる</h3>
          <p className="text-read text-text-3">起動時に GitHub へ接続して確かめます。装置の情報は送りません。今のバージョンは {version} です。</p>
        </div>
        <UpdateCheckField />
      </div>
      <section aria-label="外部AIとの接続" className={ROW}>
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <h3 className={HEADING}>AIからの直接操作を受け付ける（MCP）</h3>
            <p className="mt-0.5 text-read text-text-3">接続できるのは、このPCで動くAIだけです。AIは装置の内容を読み取り、変更できます。</p>
          </div>
          <InkToggle testId="mcp-toggle" ariaLabel="AIからの直接操作を受け付ける" checked={!!status?.enabled} disabled={!status || pending} onChange={(v) => void useMcp.getState().run(() => backend.mcp.setEnabled(v))} />
        </div>
        {problem ? (
          <div data-testid="mcp-error">
            <Note>{problem}</Note>
          </div>
        ) : null}
        {status ? (
          <>
            <StatusLine />
            <ClientSetup status={status} />
          </>
        ) : null}
      </section>
      {status ? (
        <DisclosureSection title="接続の詳細" summary={`ポート番号 ${status.port}・トークン`} testId="mcp-details">
          <TokenField status={status} />
          <PortField key={status.port} status={status} />
        </DisclosureSection>
      ) : null}
    </Modal>
  );
}

export function SettingsDialog() {
  return useUi((s) => s.settingsOpen) ? <Dialog /> : null;
}
