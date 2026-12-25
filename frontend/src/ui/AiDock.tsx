// AI：頼むことを選ぶ → 指示を渡す → 回答を取り込む（または、直接操作の結果を確かめる）、を右の1枚のパネルで行う。
import { ArrowLeft20Regular, Copy20Regular, Dismiss16Regular, Dismiss20Regular, DocumentAdd20Regular, Save20Regular, TextDescription20Regular } from '@fluentui/react-icons';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { applyAiResult, currentLookup, prepareAiResult, previewAiResult, type AiInputFile, type PreparedAiResult } from '../app/aiCommands';
import { newProject } from '../app/commands';
import { hitTitle, runCheck, useCheck, useCheckSummary } from '../app/reviewCheck';
import { buildNewMachinePrompt, buildReviewPrompt, SCOPE_LABEL, SHAPE_INPUT_FILE, shapeNodes, type ChangeScope, type NewMachineForm, type UnknownPolicy } from '../ai/prompt';
import { buildFixPrompt, type AiPlan } from '../ai/result';
import { buildShapeText } from '../ai/shapeText';
import { backend, errorMessage } from '../backend';
import type { Hit } from '../domain/hits';
import type { Review } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { buildMcpFixPrompt, buildMcpNewPrompt } from '../mcp/prompt';
import { useAi, type AiMethod, type AiTask, type ReviewDraft } from '../store/aiStore';
import { useDocument } from '../store/documentStore';
import { useMcp } from '../store/mcpStore';
import { useUi } from '../store/uiStore';
import { isEmptyDoc, useDock, useDockState } from '../viewport/dock';
import { areaClass, Btn, Dock, Field, helpClass, IconBtn, inputClass, PanelHead, Sec, Tag } from './kit';
import { McpActivity, McpTag } from './mcpStatus';
import { Note } from './Note';
import { DisclosureSection, MorphPillButton, SelectMenu, SlidingTabs } from './primitives';

function Step({ no, title, aside, children }: { no: number; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Sec testId={`ai-step-${no}`}>
      <div className="mb-2.5 flex items-center gap-2">
        <span className="num grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border border-line-2 text-[12px] font-bold text-text-2">{no}</span>
        <h3 className="flex-1 text-[13px] font-semibold text-text">{title}</h3>
        {aside ? <span className="text-[12px] text-text-3">{aside}</span> : null}
      </div>
      {children}
    </Sec>
  );
}

// ---------------- ① 直してほしいこと ----------------

type Target = { id: string; title: string; note: string } & ({ hit: Hit } | { review: Review });

const defaultDraft = (t: Target): ReviewDraft => ({ nodeIds: 'hit' in t ? [t.hit.a, t.hit.b] : t.review.anchor.nodeId ? [t.review.anchor.nodeId] : [], scope: 'auto', note: '' });

/** 直す対象の候補（完了していない指摘と、対応が要る干渉）と、そのうち選んでいるもの。 */
function useTargets() {
  const reviews = useDocument((s) => s.doc.reviews);
  const { stale, statuses } = useCheckSummary();
  const picked = useAi((s) => s.picked);
  const pickedHits = useAi((s) => s.pickedHits);
  return useMemo(() => {
    const comments: Target[] = reviews
      .filter((r) => r.status !== 'done' || picked.includes(r.id))
      .sort((a, b) => a.no - b.no)
      .map((review) => ({ id: review.id, review, title: `#${review.no} ${review.title}`, note: `${review.time.toFixed(2)} s` }));
    const hits: Target[] = statuses.filter((s) => (!s.accepted && !s.linked) || pickedHits.includes(s.hit.key)).map(({ hit }) => ({ id: hit.key, hit, title: `${hitTitle(hit)} の干渉`, note: `${hit.periods[0].from.toFixed(2)}–${hit.periods[hit.periods.length - 1].to.toFixed(2)} s` }));
    const on = (t: Target) => ('hit' in t ? pickedHits : picked).includes(t.id);
    return { stale, comments, hits, chosen: [...hits, ...comments].filter(on), on };
  }, [reviews, statuses, stale, picked, pickedHits]);
}

const toggle = (t: Target) => {
  const ai = useAi.getState();
  const flip = (list: string[]) => (list.includes(t.id) ? list.filter((x) => x !== t.id) : [...list, t.id]);
  if ('hit' in t) ai.setPickedHits(flip(ai.pickedHits));
  else ai.setPicked(flip(ai.picked));
};

function PickTargets({ targets }: { targets: ReturnType<typeof useTargets> }) {
  const note = useAi((s) => s.note);
  const checking = useCheck((s) => s.progress !== null);
  const { comments, hits, chosen, on, stale } = targets;
  const [all, setAll] = useState(false);
  const shownHits = all ? hits : hits.filter(on);
  const rest = hits.length - shownHits.length;
  return (
    <Step no={1} title="直してほしいこと" aside={chosen.length ? `${chosen.length} 件を選択中` : undefined}>
      <div className="flex flex-col" data-testid="ai-targets">
        {[...shownHits, ...comments].map((t) => (
          <label key={t.id} className="flex min-h-8 cursor-pointer items-start gap-2.5 py-1.5 text-[13px] text-text">
            <input type="checkbox" checked={on(t)} onChange={() => toggle(t)} data-testid={'hit' in t ? 'ai-pick-hit' : `ai-pick-${t.review.no}`} className="mt-0.5 h-4 w-4 shrink-0 accent-(--accent)" />
            <span className="min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]">{t.title}</span>
            <span className="num shrink-0 text-[12px] text-text-3">{t.note}</span>
          </label>
        ))}
        {!hits.length && !comments.length && !stale ? <p className={helpClass}>干渉も、完了していない指摘もありません。直したいことを下に書いてください。</p> : null}
        <div className="mb-2 ml-[26px]">
          {stale ? (
            <button type="button" data-testid="ai-check-hits" disabled={checking} onClick={() => void runCheck()} className="focus-ring rounded text-[12px] text-text-2 underline hover:text-text disabled:no-underline">
              {checking ? '干渉を調べています…' : '動作中の干渉を調べて、候補に加える'}
            </button>
          ) : rest > 0 ? (
            <button type="button" data-testid="ai-more-hits" onClick={() => setAll(true)} className="focus-ring rounded text-[12px] text-text-2 underline hover:text-text">
              ほかの干渉 {rest} 件も表示
            </button>
          ) : null}
        </div>
      </div>
      <textarea rows={2} data-testid="ai-note" aria-label="補足" placeholder="補足（空欄可）　例：ワークの通り道は変えない" value={note} onChange={(e) => useAi.getState().setNote(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className={areaClass} />
    </Step>
  );
}

/** 選んだ対象ごとの、変えてよい部品と範囲。 */
function Scopes({ chosen }: { chosen: Target[] }) {
  const nodes = useDocument((s) => s.doc.nodes);
  const drafts = useAi((s) => s.drafts);
  if (!chosen.length) return null;
  const draftOf = (t: Target) => drafts[t.id] ?? defaultDraft(t);
  const names = [...new Set(chosen.flatMap((t) => draftOf(t).nodeIds))].flatMap((id) => nodes.find((n) => n.id === id)?.name ?? []);
  const scopes = new Set(chosen.map((t) => draftOf(t).scope));
  return (
    <DisclosureSection title="変えてよい部品と範囲" summary={`${names.slice(0, 2).join('・')}${names.length > 2 ? ` ほか ${names.length - 2}` : names.length ? '' : 'AIが判断'}・${scopes.size === 1 ? SCOPE_LABEL[[...scopes][0]] : '個別'}`} testId="ai-scopes">
      <div className="flex flex-col gap-4">
        {chosen.map((t) => {
          const d = draftOf(t);
          const set = (patch: Partial<ReviewDraft>) => useAi.getState().setDraft(t.id, { ...d, ...patch });
          return (
            <div key={t.id} className="flex flex-col gap-2" data-testid={'hit' in t ? 'ai-scope-hit' : `ai-review-${t.review.no}`}>
              <div className="text-[13px] font-medium leading-snug text-text">{t.title}</div>
              <div className="flex flex-wrap gap-1.5">
                {d.nodeIds.flatMap((id) => {
                  const n = nodes.find((x) => x.id === id);
                  return n
                    ? [
                        <span key={id} className="inline-flex h-7 max-w-full items-center gap-1 rounded-lg border border-line-2 bg-panel-2 pl-2.5 pr-1 text-[12px] text-text">
                          <span className="truncate">{n.name}</span>
                          <button type="button" aria-label={`${n.name}を外す`} onClick={() => set({ nodeIds: d.nodeIds.filter((x) => x !== id) })} className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded text-text-3 hover:text-text">
                            <Dismiss16Regular />
                          </button>
                        </span>,
                      ]
                    : [];
                })}
              </div>
              <SelectMenu ariaLabel="変えてよい部品を足す" value="" placeholder="変えてよい部品を足す…" options={nodes.filter((n) => !d.nodeIds.includes(n.id)).map((n) => ({ value: n.id, label: n.name }))} onChange={(id) => set({ nodeIds: [...d.nodeIds, id] })} />
              <SlidingTabs<ChangeScope>
                role="radiogroup"
                ariaLabel="変えてよい範囲"
                size="sm"
                fullWidth
                value={d.scope}
                onChange={(scope) => set({ scope })}
                items={(Object.keys(SCOPE_LABEL) as ChangeScope[]).map((value) => ({ value, label: SCOPE_LABEL[value], testId: 'hit' in t ? undefined : `ai-scope-${t.review.no}-${value}` }))}
              />
              <input className={inputClass} value={d.note} aria-label={`${t.title} の補足`} placeholder="この件だけの補足（空欄可）" onChange={(e) => set({ note: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
            </div>
          );
        })}
      </div>
    </DisclosureSection>
  );
}

function Policy({ title, value, options, onChange }: { title: string; value: UnknownPolicy; options: { value: UnknownPolicy; label: string }[]; onChange: (v: UnknownPolicy) => void }) {
  return (
    <DisclosureSection title={title} summary={options.find((o) => o.value === value)?.label} testId="ai-policy">
      <SelectMenu ariaLabel={title} testId="ai-policy-select" value={value} options={options} onChange={(v) => onChange(v as UnknownPolicy)} />
      {value === 'ask' ? <p className={`mt-1.5 ${helpClass}`}>どの質問にも「おまかせ」の選択肢を付けさせます。</p> : null}
    </DisclosureSection>
  );
}

// ---------------- 新しい装置 ----------------

function NewForm() {
  const f = useAi((s) => s.newForm);
  const { setNewForm, resetNewForm } = useAi.getState();
  type TextKey = { [K in keyof NewMachineForm]: NewMachineForm[K] extends string ? K : never }[keyof NewMachineForm];
  const field = (key: TextKey, label: string, placeholder?: string) => (
    <Field label={label}>
      <input className={inputClass} value={f[key]} placeholder={placeholder} aria-label={label} onChange={(e) => setNewForm({ [key]: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
    </Field>
  );
  const setPart = (i: number, patch: Partial<NewMachineForm['parts'][number]>) => setNewForm({ parts: f.parts.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const filled = (...v: string[]) => v.map((x) => x.trim()).filter(Boolean).join('・') || '未入力';
  const parts = f.parts.filter((p) => p.name || p.size || p.note).length;
  return (
    <>
      <Step
        no={1}
        title="作りたい装置"
        aside={
          <button type="button" onClick={resetNewForm} className="focus-ring rounded text-text-2 underline hover:text-text">
            入力を空にする
          </button>
        }
      >
        <textarea rows={3} className={areaClass} value={f.overview} aria-label="作りたい装置" data-testid="ai-overview" placeholder="例：コンベアで流れてくるワークを止めて、横のシュートへ押し出す装置" onChange={(e) => setNewForm({ overview: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
        <p className={`mt-1.5 ${helpClass}`}>分かる項目だけで構いません。</p>
      </Step>
      <DisclosureSection title="設置寸法・目標サイクル" summary={filled(f.width, f.depth, f.height, f.targetCycle)}>
        <div className="grid grid-cols-2 gap-2.5">
          {field('width', '設置範囲の幅 mm')}
          {field('depth', '設置範囲の奥行 mm')}
          {field('height', '設置範囲の高さ mm')}
          {field('targetCycle', '目標サイクル 秒')}
        </div>
      </DisclosureSection>
      <DisclosureSection title="ワークと流れる向き" summary={filled(f.workName, f.workSize, f.flow)}>
        <div className="grid gap-2.5">
          {field('workName', 'ワーク', '例：段ボール箱')}
          {field('workSize', 'ワークの幅×奥行×高さ mm', '例：120×120×90')}
          {field('flow', 'ワークの流れ', '例：左から右、手前へ排出')}
        </div>
      </DisclosureSection>
      <DisclosureSection title="主な部品" summary={`${parts} 件`}>
        <div className="flex flex-col gap-3">
          {f.parts.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_28px] gap-1.5">
              <input className={inputClass} value={p.name} aria-label={`部品${i + 1}の名前`} placeholder="名前" onChange={(e) => setPart(i, { name: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
              <input className={inputClass} value={p.size} aria-label={`部品${i + 1}の寸法`} placeholder="幅×奥行×高さ mm" onChange={(e) => setPart(i, { size: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
              <IconBtn small label={`部品${i + 1}を外す`} disabled={f.parts.length === 1} onClick={() => setNewForm({ parts: f.parts.filter((_, j) => j !== i) })} className="self-center">
                <Dismiss16Regular />
              </IconBtn>
              <input className={`${inputClass} col-span-2`} value={p.note} aria-label={`部品${i + 1}の位置・役割`} placeholder="位置・役割" onChange={(e) => setPart(i, { note: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
            </div>
          ))}
          <Btn small className="self-start" onClick={() => setNewForm({ parts: [...f.parts, { name: '', size: '', note: '' }] })}>
            部品を足す
          </Btn>
        </div>
      </DisclosureSection>
      <DisclosureSection title="動作の順番" summary={f.motion.trim() ? '入力済み' : '未入力'}>
        <textarea rows={4} className={areaClass} value={f.motion} aria-label="動作の順番" placeholder={'例：\n1. コンベアでワークを運ぶ\n2. シリンダでシュートへ押し出して戻る'} onChange={(e) => setNewForm({ motion: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
      </DisclosureSection>
      <Policy
        title="空欄の扱い"
        value={f.policy}
        options={[
          { value: 'ask', label: 'AIから質問させる' },
          { value: 'guess', label: '一般的な寸法で作らせる' },
        ]}
        onChange={(policy) => setNewForm({ policy })}
      />
    </>
  );
}

// ---------------- ② 指示を渡す ----------------

/** これより長い指示は、対話型AIの入力欄に収まらない可能性を案内する（上限は環境で異なる）。 */
const LONG_PROMPT = 7000;
const formatSize = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

/** 結果の受け取り方。選ぶまでは、直接操作を受け付けているかどうかで決める。 */
const useMethod = (): AiMethod => {
  const chosen = useAi((s) => s.method);
  const enabled = useMcp((s) => !!s.status?.enabled);
  return chosen ?? (enabled ? 'mcp' : 'paste');
};

/** 直接操作の受付の状態。止まっていれば、指示を渡す前に設定へ案内する。 */
function McpReady() {
  const status = useMcp((s) => s.status);
  return (
    <div className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-line-2 bg-panel-2 px-3 py-2">
      <span role="status" data-testid="ai-mcp-status" className="flex min-w-0 flex-1 items-center gap-2.5 text-[12px] leading-snug text-text-2">
        <McpTag />
        {status?.running ? 'このPCのAIからの接続' : status?.enabled ? '設定で理由を確かめてください。' : '先に受付を始め、使うAIに接続を登録してください。'}
      </span>
      <Btn small testId="ai-settings" onClick={() => useUi.getState().setSettingsOpen(true)}>
        接続の設定
      </Btn>
    </div>
  );
}

interface Prompt {
  text: string;
  /** 指示を渡せない理由と、その解消方法 */
  blocked?: ReactNode;
}

function GivePrompt({ prompts, shape }: { prompts: Record<AiMethod, Prompt>; shape?: { text: string; partCount: number } | null }) {
  const method = useMethod();
  const { text: generated, blocked } = prompts[method];
  const disabled = !!blocked;
  const [open, setOpen] = useState(false);
  // 手で直した後は、上の選択で上書きしない。受け取り方ごとに指示が違うため、別々に持つ
  const [edits, setEdits] = useState<Record<AiMethod, string | null>>({ paste: null, mcp: null });
  const edited = edits[method];
  const setEdited = (v: string | null) => setEdits((e) => ({ ...e, [method]: v }));
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const text = edited ?? generated;
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(`${what}できませんでした（${errorMessage(e)}）`);
    }
  };
  return (
    <Step no={2} title="指示をAIに渡す">
      <SlidingTabs<AiMethod>
        ariaLabel="結果の受け取り方"
        role="radiogroup"
        size="sm"
        fullWidth
        value={method}
        onChange={(m) => useAi.getState().setMethod(m)}
        items={[
          { value: 'paste', label: '回答を取り込む', testId: 'ai-method-paste' },
          { value: 'mcp', label: '直接操作させる（MCP）', testId: 'ai-method-mcp' },
        ]}
      />
      <p className={`mt-1.5 ${helpClass}`}>{method === 'mcp' ? 'Claude Code・Codexなど向け。AIが、開いている装置を直接変えます。' : 'Copilotなど向け。アプリはAIと通信しません。'}</p>
      {method === 'mcp' ? <McpReady /> : null}
      <div className="mt-2.5 flex flex-wrap gap-2">
        <MorphPillButton
          testId="ai-copy"
          disabled={disabled}
          // コピー後に内容が変わったら「コピーしました」を消す
          state={copiedText === text ? 'done' : 'idle'}
          idleLabel="指示をコピー"
          doneLabel="コピーしました"
          idleIcon={<Copy20Regular className="h-[18px] w-[18px]" />}
          onClick={() => void run('コピー', async () => backend.copyText(text).then(() => setCopiedText(text)))}
        />
        <Btn testId="ai-preview" on={open} aria-expanded={open} disabled={disabled} icon={<TextDescription20Regular />} onClick={() => setOpen(!open)}>
          中身を見る・直す
        </Btn>
        {method === 'paste' ? (
          <Btn testId="ai-save-prompt" disabled={disabled} icon={<Save20Regular />} onClick={() => void run('保存', () => backend.saveText(text, 'ai-prompt.txt'))}>
            テキストで保存
          </Btn>
        ) : null}
      </div>
      {blocked ? <div className={`mt-2 ${helpClass}`}>{blocked}</div> : null}
      {edited !== null ? (
        <Note>
          手で直した指示を使っています。上の選択を変えても反映されません。
          <button type="button" className="focus-ring ml-1 rounded underline" onClick={() => setEdited(null)}>
            手直しを捨てて作り直す
          </button>
        </Note>
      ) : null}
      {open && !disabled ? (
        <>
          <textarea data-testid="ai-prompt" aria-label="AIへの指示" spellCheck={false} rows={14} value={text} onChange={(e) => setEdited(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className={`${areaClass} thin-scroll mt-2.5 font-mono !text-[12px]`} />
          <p className={`mt-1 ${helpClass}`}>
            <span className="num">{text.length.toLocaleString()}</span> 文字
            {method === 'paste' && text.length > LONG_PROMPT ? '。入力欄に収まらないときは、テキストで保存して添付し「添付の指示に従ってください」と送ってください。' : ''}
          </p>
        </>
      ) : null}
      {method === 'paste' && shape && !disabled ? (
        <div data-testid="ai-shape" className="mt-2.5 rounded-lg border border-line-2 bg-panel-2 px-3 py-2.5">
          <p className="text-[12px] leading-relaxed text-text-2">
            取り込んだCADの部品 {shape.partCount} 個を含みます。形状ファイル（{formatSize(shape.text.length)}）も保存して、指示と一緒に渡してください。
          </p>
          {shape.text.length > 1e6 ? <p className="mt-1 text-[12px] text-warn">大きいため、AIが読み切れないことがあります。変えてよい部品を絞ってください。</p> : null}
          <Btn small testId="ai-shape-save" className="mt-2" icon={<Save20Regular />} onClick={() => void run('保存', () => backend.saveText(shape.text, SHAPE_INPUT_FILE))}>
            {SHAPE_INPUT_FILE} を保存
          </Btn>
        </div>
      ) : null}
      {error ? <Note>{error}</Note> : null}
    </Step>
  );
}

function FixTask() {
  const doc = useDocument((s) => s.doc);
  const schedule = useDocument((s) => s.schedule);
  const poseIndex = useDocument((s) => s.poseIndex);
  const entries = useAssets((s) => s.entries);
  const { drafts, policy, note } = useAi();
  const targets = useTargets();
  const { chosen } = targets;
  const [now] = useState(() => new Date());
  const { paste, mcp, shape } = useMemo(() => {
    void entries; // 形状の読込が終わったら作り直す
    const lookup = currentLookup();
    const draft = (t: Target) => drafts[t.id] ?? defaultDraft(t);
    const requests = chosen.flatMap((t) => ('review' in t ? [{ reviewId: t.id, ...draft(t) }] : []));
    const hits = chosen.flatMap((t) => ('hit' in t ? [{ hit: t.hit, ...draft(t) }] : []));
    const input = { doc, schedule, poseIndex, requests, hits, note, policy };
    return {
      paste: buildReviewPrompt({ ...input, lookup, now }),
      mcp: buildMcpFixPrompt(input),
      shape: buildShapeText(shapeNodes(doc, [...requests, ...hits], lookup), lookup),
    };
  }, [doc, schedule, poseIndex, chosen, drafts, policy, note, entries, now]);
  const blocked = chosen.length || note.trim() ? undefined : '直してほしいことを選ぶか、補足に書くと、指示を作れます。';
  return (
    <>
      <PickTargets targets={targets} />
      <Scopes chosen={chosen} />
      <Policy
        title="分からないとき"
        value={policy}
        options={[
          { value: 'ask', label: 'AIから質問させる' },
          { value: 'guess', label: '質問せず、周囲に合わせて作らせる' },
        ]}
        onChange={(p) => useAi.getState().setPolicy(p)}
      />
      <GivePrompt prompts={{ paste: { text: paste, blocked }, mcp: { text: mcp, blocked } }} shape={shape} />
    </>
  );
}

/** 新しい装置を開くとパネルは閉じるため、開けたときは続きから入力できるよう開き直す。 */
async function openEmpty() {
  await newProject();
  if (isEmptyDoc()) useAi.getState().open('new');
}

function NewTask() {
  const f = useAi((s) => s.newForm);
  const [now] = useState(() => new Date());
  // 直接操作では新しい装置を開けないため、今の装置に混ざらないよう、利用者に先に開いてもらう
  const occupied = useDocument((s) => s.doc.nodes.length + s.doc.scenario.actions.length > 0);
  const blocked = occupied ? (
    <>
      <p>直接操作では、開いている装置に部品が加わります。別の装置として作るには、先に新しい装置を開いてください。上の入力は残ります。</p>
      <Btn small testId="ai-open-empty" className="mt-2" icon={<DocumentAdd20Regular />} onClick={() => void openEmpty()}>
        新しい装置を開く
      </Btn>
    </>
  ) : undefined;
  const prompts = useMemo(() => ({ paste: buildNewMachinePrompt(f, now), mcp: buildMcpNewPrompt(f) }), [f, now]);
  return (
    <>
      <NewForm />
      <GivePrompt prompts={{ paste: { text: prompts.paste }, mcp: { text: prompts.mcp, blocked } }} />
    </>
  );
}

// ---------------- 変更内容の確認 ----------------

function Points({ title, items, tone, testId, alert }: { title: string; items: string[]; tone: string; testId?: string; alert?: boolean }) {
  if (!items.length) return null;
  return (
    <section role={alert ? 'alert' : undefined} data-testid={testId} className={`border-t border-line px-4 py-3 text-[13px] text-text ${tone}`}>
      <h3 className="mb-1 font-semibold">{title}</h3>
      <ul className="list-disc pl-5 text-text-2">
        {items.map((x, i) => (
          <li key={i} className="[overflow-wrap:anywhere]">
            {x}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PlanView({ plan }: { plan: AiPlan }) {
  const diff = plan.cycleAfter - plan.cycleBefore;
  return (
    <>
      {plan.errors.length ? (
        <Points alert testId="ai-errors" title="誤りがあるため反映できません。装置は変わっていません" items={plan.errors} tone="bg-err-soft" />
      ) : (
        <Sec>
          <div className="text-[12px] text-text-3">サイクルタイム</div>
          <div className="num flex items-center gap-2 text-[22px] font-semibold text-text">
            <span>
              {plan.cycleBefore.toFixed(2)} <span className="text-text-3">→</span> {plan.cycleAfter.toFixed(2)} s
            </span>
            {Math.abs(diff) >= 0.005 ? (
              <Tag tone={diff < 0 ? 'ok' : 'warn'}>
                {Math.abs(diff).toFixed(2)} s {diff < 0 ? '短い' : '長い'}
              </Tag>
            ) : null}
          </div>
        </Sec>
      )}
      <Points title="確認してください" items={plan.warnings} tone="bg-warn-soft" />
      <h3 className="border-t border-line px-4 pb-2 pt-3.5 text-[13px] font-semibold text-text">変更点 {plan.changes.length} 件</h3>
      <ul data-testid="ai-changes">
        {plan.changes.map((c, i) => (
          <li key={i} className="border-t border-line px-4 py-2.5 text-[13px]">
            <div className="flex items-center gap-2">
              <Tag tone={c.op === '削除' ? 'err' : c.op === '追加' ? 'ok' : 'none'}>
                {c.kind}を{c.op}
              </Tag>
              <span className="min-w-0 flex-1 truncate font-semibold text-text" title={c.name}>
                {c.name}
              </span>
              {c.reviewNos.length ? <span className="num shrink-0 text-[12px] text-text-3">{c.reviewNos.map((n) => `#${n}`).join(' ')}</span> : null}
            </div>
            {c.details.map((d, j) => (
              <div key={j} className="mt-1 text-text-2 [overflow-wrap:anywhere]">
                {d.label}{' '}{d.before !== undefined ? <span className="num text-text-3">{d.before} → </span> : null}
                <b className="num text-text">{d.after}</b>
              </div>
            ))}
          </li>
        ))}
      </ul>
      <Points title="AIが自分で決めた値" items={plan.assumptions} tone="bg-warn-soft" />
    </>
  );
}

/** 連打で二重に反映しないための、1つずつの実行。 */
function useGuarded() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guarded = async (fn: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, error, setError, guarded };
}

function PlanPanel({ prepared, onBack, onDone }: { prepared: PreparedAiResult; onBack: () => void; onDone: () => void }) {
  const { right } = useDock();
  const { empty } = useDockState();
  const [asNew, setAsNew] = useState(prepared.suggestNew);
  const [copied, setCopied] = useState(false);
  const revision = useDocument((s) => s.revision);
  // 確認中に装置が変わったら、今の装置に対する変更点を作り直す
  const plan = useMemo(() => (void revision, previewAiResult(prepared, asNew)), [prepared, asNew, revision]);
  const { busy, error, guarded } = useGuarded();
  return (
    <Dock side="right" width={right} label="変更内容の確認" testId="ai-plan">
      <PanelHead title="変更内容の確認" sub="まだ反映していません">
        <IconBtn testId="ai-back" label="戻る" disabled={busy} onClick={onBack} className="order-first">
          <ArrowLeft20Regular />
        </IconBtn>
        <IconBtn label="閉じる" disabled={busy} onClick={onDone}>
          <Dismiss20Regular />
        </IconBtn>
      </PanelHead>
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
        <PlanView plan={plan} />
      </div>
      <div className="flex shrink-0 flex-col gap-2.5 border-t border-line px-4 py-3.5">
        <SlidingTabs
          role="radiogroup"
          ariaLabel="反映する先"
          size="sm"
          fullWidth
          value={asNew ? 'new' : 'update'}
          onChange={(v) => {
            setAsNew(v === 'new');
            setCopied(false);
          }}
          items={[
            { value: 'update', label: empty ? 'この新しい装置に反映' : '今の装置に反映', testId: 'ai-target-update' },
            { value: 'new', label: '新しい装置にする', testId: 'ai-target-new' },
          ]}
        />
        {error ? <Note>{error}</Note> : null}
        {plan.errors.length ? (
          <MorphPillButton
            testId="ai-copy-fix"
            className="w-full"
            state={copied ? 'done' : 'idle'}
            idleLabel="AIへの修正依頼をコピー"
            doneLabel="コピーしました"
            onClick={() =>
              void guarded(async () => {
                await backend.copyText(buildFixPrompt(plan.errors));
                setCopied(true);
              })
            }
          />
        ) : (
          <MorphPillButton
            testId="ai-apply"
            className="w-full"
            state={busy ? 'busy' : 'idle'}
            idleLabel={asNew ? '新しい装置を作る' : 'この内容を反映する'}
            busyLabel="反映中…"
            onClick={() =>
              void guarded(async () => {
                if (!(await applyAiResult(prepared, asNew))) return;
                useAi.getState().setImportText('');
                onDone();
              })
            }
          />
        )}
        <p className={`text-center ${helpClass}`}>{plan.errors.length ? '修正依頼をAIに渡し、直した回答をもう一度取り込んでください。' : asNew ? '今の装置に保存していない変更があれば、先に確認します。' : '反映後も「元に戻す」で戻せます。'}</p>
      </div>
    </Dock>
  );
}

// ---------------- ③ 回答を取り込む ----------------

function TakeAnswer({ onPrepared }: { onPrepared: (p: PreparedAiResult) => void }) {
  const importText = useAi((s) => s.importText);
  const [files, setFiles] = useState<AiInputFile[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const { busy, error, guarded } = useGuarded();
  const addFiles = (list: FileList | null) => {
    const chosen = [...(list ?? [])];
    return guarded(async () => {
      const next = await Promise.all(chosen.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
      setFiles((prev) => [...prev.filter((p) => !next.some((n) => n.name === p.name)), ...next]);
    });
  };
  return (
    <Step no={3} title="AIの回答を取り込む">
      <textarea
        data-testid="ai-import-text"
        aria-label="AIの回答"
        spellCheck={false}
        rows={4}
        value={importText}
        onChange={(e) => useAi.getState().setImportText(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
        placeholder="回答をそのまま貼り付けます。説明文が混ざっていても構いません。"
        className={areaClass}
      />
      <input
        ref={picker}
        type="file"
        multiple
        accept=".json,.txt,.obj,.glb"
        className="hidden"
        data-testid="ai-import-files"
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {files.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {files.map((f) => (
            <span key={f.name} className="inline-flex h-7 max-w-full items-center gap-1 rounded-lg border border-line-2 bg-panel-2 pl-2.5 pr-1 text-[12px] text-text">
              <span className="truncate">{f.name}</span>
              <button type="button" aria-label={`${f.name}を外す`} onClick={() => setFiles((p) => p.filter((x) => x !== f))} className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded text-text-3 hover:text-text">
                <Dismiss16Regular />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="mt-2 flex items-center gap-2">
        <Btn disabled={busy} icon={<DocumentAdd20Regular />} title="JSON・TXT・OBJ・GLB" onClick={() => picker.current?.click()}>
          ファイルを選ぶ
        </Btn>
        <span className="min-w-0 truncate text-[12px] text-text-3">JSON・TXT・OBJ・GLB</span>
        <span className="flex-1" />
        <Btn testId="ai-check" disabled={busy || (!importText.trim() && !files.length)} onClick={() => void guarded(async () => onPrepared(await prepareAiResult(importText, files)))}>
          {busy ? '確認中…' : '変更内容を確認'}
        </Btn>
      </div>
      {error ? <Note>{error}</Note> : null}
    </Step>
  );
}

// ---------------- ③ 直接操作の結果を確かめる ----------------

function WatchResult() {
  return (
    <Step no={3} title="画面で結果を確かめる">
      <p role="status" data-testid="ai-mcp-activity" className="text-[13px] text-text">
        <McpActivity />
      </p>
      <p className={`mt-1 ${helpClass}`}>変更はすぐ画面に反映され、1回ごとに「元に戻す」（Ctrl+Z）で戻せます。保存は、確かめてから自分で行ってください。</p>
    </Step>
  );
}

export function AiDock() {
  const { right } = useDock();
  const { empty } = useDockState();
  const wanted = useAi((s) => s.task);
  const task: AiTask = empty ? 'new' : wanted;
  const method = useMethod();
  const [prepared, setPrepared] = useState<PreparedAiResult | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // 何も選ばずに開いたときは、いま見ている指摘・干渉か、完了していない指摘を選んでおく
  useEffect(() => {
    const ai = useAi.getState();
    const { selectedHit, selectedReviewId } = useUi.getState();
    if (!ai.picked.length && !ai.pickedHits.length) {
      if (selectedHit) ai.setPickedHits([selectedHit]);
      else if (selectedReviewId) ai.setPicked([selectedReviewId]);
      else ai.setPicked(useDocument.getState().doc.reviews.flatMap((r) => (r.status === 'done' ? [] : [r.id])));
    }
    root.current?.focus();
  }, []);

  const close = () => useAi.getState().close();
  if (prepared) return <PlanPanel prepared={prepared} onBack={() => setPrepared(null)} onDone={close} />;
  return (
    <Dock side="right" width={right} label="AI" testId="ai-dock">
      <div ref={root} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
        <PanelHead title="AI">
          <IconBtn testId="ai-close" label="閉じる" onClick={close}>
            <Dismiss20Regular />
          </IconBtn>
        </PanelHead>
        {empty ? null : (
          <div className="shrink-0 px-4 pb-3">
            <SlidingTabs<AiTask>
              ariaLabel="頼むこと"
              role="radiogroup"
              size="sm"
              fullWidth
              value={task}
              onChange={(t) => useAi.getState().setTask(t)}
              items={[
                { value: 'fix', label: '今の装置を直す', testId: 'ai-task-fix' },
                { value: 'new', label: '新しい装置を作る', testId: 'ai-task-new' },
              ]}
            />
          </div>
        )}
        <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
          {task === 'fix' ? <FixTask /> : <NewTask />}
          {/* 切り替えても、選んだファイルを残す */}
          <div hidden={method === 'mcp'} className="border-t border-line">
            <TakeAnswer onPrepared={setPrepared} />
          </div>
          {method === 'mcp' ? <WatchResult /> : null}
        </div>
      </div>
    </Dock>
  );
}
