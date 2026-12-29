// AI連携：頼むことを選ぶ → 指示を渡す → 回答を取り込む（または、直接操作の結果を確かめる）、を右の1枚のパネルで行う。
import { Add20Regular, Clipboard20Regular, Comment20Regular, Copy20Regular, Delete20Regular, Dismiss16Regular, Dismiss20Regular, DocumentAdd20Regular, Edit20Regular, ErrorCircle20Filled, Save20Regular, ShapeIntersect20Regular, TextDescription20Regular } from '@fluentui/react-icons';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { applyAiResult, currentLookup, prepareAiResult, previewAiResult, type AiInputFile, type PreparedAiResult } from '../app/aiCommands';
import { copySelectedIds, restoreReview } from '../app/commands';
import { hitTitle, runCheck, showHit, useCheck, useCheckSummary } from '../app/reviewCheck';
import { buildNewMachinePrompt, buildReviewPrompt, SCOPE_LABEL, SHAPE_INPUT_FILE, shapeNodes, writtenExtras, type ChangeScope, type NewMachineForm, type UnknownPolicy } from '../ai/prompt';
import { buildFixPrompt, type AiPlan } from '../ai/result';
import { buildShapeText } from '../ai/shapeText';
import { backend, errorMessage } from '../backend';
import { stampedName } from '../domain/fileName';
import type { Hit } from '../domain/hits';
import type { Review, Vec3 } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { buildMcpFixPrompt, buildMcpNewPrompt } from '../mcp/prompt';
import { useAi, type AiMethod, type ExtraItem, type ReviewDraft } from '../store/aiStore';
import { useDocument } from '../store/documentStore';
import { useSelectedNodes } from '../store/selection';
import { useMcp } from '../store/mcpStore';
import { useUi } from '../store/uiStore';
import { nearestParts } from '../viewport/assembly';
import { isEmptyDoc, useDock, useDockState } from '../viewport/dock';
import { confirm } from './feedback';
import { areaClass, Btn, Dock, Field, helpClass, IconBtn, inputClass, PanelHead, Sec, Tag } from './kit';
import { GroupHead, Item, periodText } from './listRows';
import { McpActivity, McpTag } from './mcpStatus';
import { MultiPick } from './MultiPick';
import { Note } from './Note';
import { DisclosureSection, MorphPillButton, SelectMenu, SlidingTabs } from './primitives';
import { StatusBadge } from './reviewStatus';

function StepHead({ no, title, aside }: { no: number; title: string; aside?: ReactNode }) {
  return (
    <div className="mb-2.5 flex items-center gap-2">
      <span className="num grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border border-line-2 text-note font-bold text-text-2">{no}</span>
      <h3 className="flex-1 text-ui font-semibold text-text">{title}</h3>
      {aside ? <span className="text-note text-text-3">{aside}</span> : null}
    </div>
  );
}

function Step({ no, title, aside, children }: { no: number; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Sec testId={`ai-step-${no}`}>
      <StepHead no={no} title={title} aside={aside} />
      {children}
    </Sec>
  );
}

// ---------------- ① AIに頼むこと ----------------

const hitDraft = (hit: Hit): ReviewDraft => ({ nodeIds: [hit.a, hit.b], scope: 'auto', note: '' });
const reviewDraft = (r: Review): ReviewDraft => ({ nodeIds: r.anchor.nodeId ? [r.anchor.nodeId] : [], scope: 'auto', note: '' });

/** 頼む対象の候補（対応が要る干渉と、完了していない指摘）と、そのうち選んでいるもの。 */
function useTargets() {
  const reviews = useDocument((s) => s.doc.reviews);
  const { stale, statuses } = useCheckSummary();
  const picked = useAi((s) => s.picked);
  const pickedHits = useAi((s) => s.pickedHits);
  return useMemo(() => {
    const comments = reviews.filter((r) => r.status !== 'done' || picked.includes(r.id)).sort((a, b) => a.no - b.no);
    const hits = statuses.filter((s) => (!s.accepted && !s.linked) || pickedHits.includes(s.hit.key)).map((s) => s.hit);
    return { stale, comments, hits, chosenHits: hits.filter((h) => pickedHits.includes(h.key)), chosenReviews: comments.filter((r) => picked.includes(r.id)) };
  }, [reviews, statuses, stale, picked, pickedHits]);
}

const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
const mm = (d: number) => (d < 0.5 ? '接触・重なり' : d < 1000 ? `約 ${Math.round(d)} mm` : `約 ${(d / 1000).toFixed(1)} m`);

/** 変えてよい部品と範囲。origin は、部品を近い順に並べるときの基準。 */
function ChangeFields({ name, value, origin, scopeTestId, onChange }: { name: string; value: Pick<ReviewDraft, 'nodeIds' | 'scope'>; origin: { ids: string[]; time: number; point?: Vec3 }; scopeTestId: string; onChange: (patch: Partial<Pick<ReviewDraft, 'nodeIds' | 'scope'>>) => void }) {
  const nodes = useDocument((s) => s.doc.nodes);
  const nameOf = (id: string) => nodes.find((n) => n.id === id)?.name;
  const near = origin.ids.length > 0 || !!origin.point;
  return (
    <>
      <Field label={near ? '変えてよい部品（対象部品から近い順に表示）' : '変えてよい部品（選んだ部品から近い順に表示）'}>
        <MultiPick
          testId="ai-parts"
          label={`${name}：変えてよい部品`}
          placeholder="AIが内容から判断します"
          help={near ? '対象部品から近い順です。距離は外形どうしの目安です。' : value.nodeIds.length ? '選んだ部品から近い順です。距離は外形どうしの目安です。' : '部品を選ぶと、次に開いたときに、その部品から近い順に並びます。'}
          value={value.nodeIds}
          nameOf={nameOf}
          load={() => {
            const ids = near ? origin.ids : value.nodeIds;
            return nearestParts(ids, origin.time, origin.point).map(({ node, distance }) => ({ id: node.id, label: node.name, note: near && ids.includes(node.id) ? '対象部品' : distance === null ? undefined : mm(distance) }));
          }}
          onChange={(nodeIds) => onChange({ nodeIds })}
        />
      </Field>
      <Field label="AIが変更しても良い範囲">
        <SlidingTabs<ChangeScope>
          role="radiogroup"
          ariaLabel={`${name}：AIが変更しても良い範囲`}
          size="xs"
          fullWidth
          value={value.scope}
          onChange={(scope) => onChange({ scope })}
          items={(Object.keys(SCOPE_LABEL) as ChangeScope[]).map((v) => ({ value: v, label: SCOPE_LABEL[v], testId: `${scopeTestId}-${v}` }))}
        />
      </Field>
    </>
  );
}

/** 3Dで選んだ部品のIDをコピーして、すぐ上の入力欄に貼り付けられるようにする。 */
function CopyIds() {
  const none = !useSelectedNodes().length;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Btn small testId="ai-copy-ids" icon={<Clipboard20Regular />} disabled={none} onClick={() => void copySelectedIds()}>
        選択した部品IDをコピー
      </Btn>
      <span className="text-note text-text-3">{none ? '3Dで部品を選ぶと使えます' : '入力欄に貼り付けて、部品を指定できます'}</span>
    </div>
  );
}

/** 頼む対象の1件。見た目と、選ぶと3Dに映す動きは、レビューの一覧と同じ。左のチェックで、指示に含めるかを決める。 */
function RequestItem({
  id,
  name,
  picked,
  draft,
  origin,
  testId,
  checkTestId,
  scopeTestId,
  onPick,
  ...item
}: { id: string; name: string; picked: boolean; draft: ReviewDraft; origin: { ids: string[]; time: number; point?: Vec3 }; testId: string; checkTestId: string; scopeTestId: string; onPick: () => void } & Pick<Parameters<typeof Item>[0], 'on' | 'icon' | 'title' | 'sub' | 'onClick'>) {
  const parts = useDocument((s) => draft.nodeIds.flatMap((x) => s.doc.nodes.find((n) => n.id === x)?.name ?? []).join('・'));
  // 内容を変えたら、頼むつもりの項目として指示に含める
  const set = (patch: Partial<ReviewDraft>) => {
    useAi.getState().setDraft(id, { ...draft, ...patch });
    if (!picked) onPick();
  };
  return (
    <Item
      {...item}
      testId={testId}
      sub={
        <>
          {item.sub}
          {picked && !item.on ? <span className="block">変えてよい部品：{parts || 'AIが判断'}</span> : null}
        </>
      }
      lead={
        <label className="flex shrink-0 cursor-pointer self-stretch py-3 pl-4 pr-0.5">
          <input type="checkbox" checked={picked} onChange={onPick} data-testid={checkTestId} aria-label={`${name}をAIに頼む`} className="h-4 w-4 accent-(--accent)" />
        </label>
      }
    >
      <div className="-ml-[30px] flex flex-col gap-2.5" data-testid={`${testId}-detail`}>
        <ChangeFields name={name} value={draft} origin={origin} scopeTestId={scopeTestId} onChange={set} />
        <Field label="補足">
          <input className={inputClass} value={draft.note} aria-label={`${name}の補足`} placeholder="空欄可" onChange={(e) => set({ note: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
        </Field>
        <CopyIds />
      </div>
    </Item>
  );
}

/** 指摘や干渉以外で頼む1件。指摘・干渉と同じ見た目の枠に、内容を書く。 */
function ExtraRequestItem({ item, on, onToggle }: { item: ExtraItem; on: boolean; onToggle: () => void }) {
  const { setExtra, removeExtra } = useAi.getState();
  const parts = useDocument((s) => item.nodeIds.flatMap((x) => s.doc.nodes.find((n) => n.id === x)?.name ?? []).join('・'));
  const title = item.text.trim().split('\n')[0];
  const set = (patch: Partial<ExtraItem>) => setExtra(item.id, { picked: true, ...patch });
  const remove = async () => {
    if (title && (await confirm('この指示を削除しますか？', <p>「{title}」を削除します。元には戻せません。</p>, [{ value: 'delete', label: '削除する', appearance: 'primary', danger: true }])) !== 'delete') return;
    removeExtra(item.id);
  };
  return (
    <Item
      on={on}
      testId="ai-extra-item"
      icon={<Edit20Regular className="text-text-2" />}
      title={title || '新しい指示'}
      sub={on ? undefined : title ? `変えてよい部品：${parts || 'AIが判断'}` : 'まだ内容がありません'}
      onClick={onToggle}
      lead={
        <label className="flex shrink-0 cursor-pointer self-stretch py-3 pl-4 pr-0.5">
          <input type="checkbox" checked={item.picked} onChange={() => setExtra(item.id, { picked: !item.picked })} data-testid="ai-pick-extra" aria-label={`${title || '新しい指示'}をAIに頼む`} className="h-4 w-4 accent-(--accent)" />
        </label>
      }
      action={
        <IconBtn small testId="ai-extra-delete" label="この指示を削除" onClick={() => void remove()}>
          <Delete20Regular />
        </IconBtn>
      }
    >
      <div className="-ml-[30px] flex flex-col gap-2.5" data-testid="ai-extra-detail">
        <Field label="AIに指示する内容">
          <textarea
            autoFocus
            rows={3}
            data-testid="ai-note"
            aria-label="AIに指示する内容"
            placeholder="例：シュートの幅を 50 mm 広げて、サイクルタイムを 0.5 秒短くする"
            value={item.text}
            onChange={(e) => set({ text: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
            className={areaClass}
          />
        </Field>
        <CopyIds />
        <ChangeFields name="この指示" value={item} origin={{ ids: [], time: useUi.getState().time }} scopeTestId="ai-scope-extra" onChange={set} />
      </div>
    </Item>
  );
}

const linkClass = 'focus-ring rounded text-note text-text-2 underline hover:text-text disabled:no-underline';
/** はじめに出す干渉の数。多いときに、指摘と自由な指示が下へ隠れないようにする。 */
const FIRST_HITS = 5;

function Requests({ targets }: { targets: ReturnType<typeof useTargets> }) {
  const { comments, hits, chosenHits, chosenReviews, stale } = targets;
  const { picked, pickedHits, drafts, extras, setPicked, setPickedHits, addExtra } = useAi();
  const selectedHit = useUi((s) => s.selectedHit);
  const selectedReviewId = useUi((s) => s.selectedReviewId);
  const checking = useCheck((s) => s.progress !== null);
  const names = useDocument((s) => s.doc.nodes);
  const [all, setAll] = useState(false);
  // 開くのは、干渉・指摘・自由な指示を通して1件だけにする。レビューへ戻ったときに続きを見られるよう、
  // 干渉・指摘の選択は変えずに閉じて見せ、ほかの干渉・指摘が選ばれたら自由な指示を閉じる
  const selected = `${selectedHit}/${selectedReviewId}`;
  const [extraOpen, setExtraOpen] = useState<{ id: string; selected: string } | null>(null);
  const openExtra = extraOpen?.selected === selected ? extraOpen.id : null;
  const showExtra = (id: string | null) => setExtraOpen(id ? { id, selected } : null);
  const shownHits = all ? hits : hits.filter((h, i) => i < FIRST_HITS || pickedHits.includes(h.key) || h.key === selectedHit);
  const count = chosenHits.length + chosenReviews.length + writtenExtras(extras).filter((e) => e.picked).length;
  return (
    <section data-testid="ai-step-1">
      <div className="px-4 pt-3.5">
        <StepHead no={1} title="AIに頼むこと" aside={count ? `${count} 件を選択中` : undefined} />
        <p className={`-mt-1 mb-3 ${helpClass}`}>チェックを付けた内容を、指示に含めます。行を選ぶと、変えてよい部品や範囲を決められます。</p>
      </div>

      <div data-testid="ai-hits">
        <GroupHead icon={<ShapeIntersect20Regular />} title="動作中の干渉" count={hits.length} tone="err" />
        {shownHits.length ? (
          <ul>
            {shownHits.map((h) => {
              const on = !openExtra && selectedHit === h.key;
              return (
                <RequestItem
                  key={h.key}
                  id={h.key}
                  on={on}
                  testId="ai-hit"
                  checkTestId="ai-pick-hit"
                  scopeTestId="ai-scope-hit"
                  name={`${hitTitle(h)}の干渉`}
                  icon={<ErrorCircle20Filled className="text-err" aria-label="要対応" />}
                  title={hitTitle(h)}
                  sub={periodText(h)}
                  picked={pickedHits.includes(h.key)}
                  draft={drafts[h.key] ?? hitDraft(h)}
                  origin={{ ids: [h.a, h.b], time: h.firstTime }}
                  onPick={() => setPickedHits(flip(pickedHits, h.key))}
                  onClick={() => {
                    showExtra(null);
                    if (on) useUi.getState().selectHit(null);
                    else showHit(h);
                  }}
                />
              );
            })}
          </ul>
        ) : null}
        {stale || hits.length > shownHits.length || !hits.length ? (
          <div className="px-4 pb-3 pt-1">
            {stale ? (
              <button type="button" data-testid="ai-check-hits" disabled={checking} onClick={() => void runCheck()} className={linkClass}>
                {checking ? '干渉を調べています…' : '動作中の干渉を調べる'}
              </button>
            ) : hits.length ? (
              <button type="button" data-testid="ai-more-hits" onClick={() => setAll(true)} className={linkClass}>
                ほかの干渉 {hits.length - shownHits.length} 件も表示
              </button>
            ) : (
              <p className={helpClass}>対応が要る干渉はありません。</p>
            )}
          </div>
        ) : null}
      </div>

      <div data-testid="ai-comments">
        <GroupHead icon={<Comment20Regular />} title="指摘" count={comments.length} tone="warn" />
        {comments.length ? (
          <ul>
            {comments.map((r) => {
              const on = !openExtra && selectedReviewId === r.id;
              return (
                <RequestItem
                  key={r.id}
                  id={r.id}
                  on={on}
                  testId={`ai-review-${r.no}`}
                  checkTestId={`ai-pick-${r.no}`}
                  scopeTestId={`ai-scope-${r.no}`}
                  name={`指摘 #${r.no}`}
                  icon={<StatusBadge status={r.status} />}
                  title={`#${r.no} ${r.title}`}
                  sub={[names.find((n) => n.id === r.anchor.nodeId)?.name ?? '空間上の位置', `${r.time.toFixed(2)} s`].join('・')}
                  picked={picked.includes(r.id)}
                  draft={drafts[r.id] ?? reviewDraft(r)}
                  // 部品に付いていない指摘では、付けた位置を基準にする
                  origin={{ ids: names.some((n) => n.id === r.anchor.nodeId) ? [r.anchor.nodeId!] : [], time: r.time, point: r.anchor.local }}
                  onPick={() => setPicked(flip(picked, r.id))}
                  onClick={() => {
                    showExtra(null);
                    if (on) useUi.getState().selectReview(null);
                    else restoreReview(r.id);
                  }}
                />
              );
            })}
          </ul>
        ) : (
          <p className={`px-4 pb-3 ${helpClass}`}>完了していない指摘はありません。</p>
        )}
      </div>

      <div data-testid="ai-extra">
        <GroupHead icon={<Edit20Regular />} title="そのほかの指示" count={extras.length} />
        {extras.length ? (
          <ul>
            {extras.map((e) => {
              const on = openExtra === e.id;
              return <ExtraRequestItem key={e.id} item={e} on={on} onToggle={() => showExtra(on ? null : e.id)} />;
            })}
          </ul>
        ) : null}
        <div className={`px-4 pb-3.5 ${extras.length ? 'border-t border-line pt-3' : ''}`}>
          <Btn testId="ai-extra-add" className="w-full" icon={<Add20Regular />} onClick={() => showExtra(addExtra())}>
            指摘や干渉以外でAIに指示する
          </Btn>
        </div>
      </div>
    </section>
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
      <span role="status" data-testid="ai-mcp-status" className="flex min-w-0 flex-1 items-center gap-2.5 text-ui text-text-2">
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
          onReset={() => setCopiedText(null)}
          onClick={() => void run('コピー', async () => backend.copyText(text).then(() => setCopiedText(text)))}
        />
        <Btn testId="ai-preview" on={open} aria-expanded={open} disabled={disabled} icon={<TextDescription20Regular />} onClick={() => setOpen(!open)}>
          中身を見る・直す
        </Btn>
        {method === 'paste' ? (
          <Btn testId="ai-save-prompt" disabled={disabled} icon={<Save20Regular />} onClick={() => void run('保存', () => backend.saveText(text, stampedName('ai-prompt.txt')))}>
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
          <textarea data-testid="ai-prompt" aria-label="AIへの指示" spellCheck={false} rows={14} value={text} onChange={(e) => setEdited(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className={`${areaClass} thin-scroll mt-2.5 font-mono !text-note`} />
          <p className={`mt-1 ${helpClass}`}>
            <span className="num">{text.length.toLocaleString()}</span> 文字
            {method === 'paste' && text.length > LONG_PROMPT ? '。入力欄に収まらないときは、テキストで保存して添付し「添付の指示に従ってください」と送ってください。' : ''}
          </p>
        </>
      ) : null}
      {method === 'paste' && shape && !disabled ? (
        <div data-testid="ai-shape" className="mt-2.5 rounded-lg border border-line-2 bg-panel-2 px-3 py-2.5">
          <p className="text-read text-text-2">
            取り込んだCADの部品 {shape.partCount} 個を含みます。形状ファイル（{formatSize(shape.text.length)}）も保存して、指示と一緒に渡してください。
          </p>
          {shape.text.length > 1e6 ? <p className="mt-1 text-read text-warn">大きいため、AIが読み切れないことがあります。変えてよい部品を絞ってください。</p> : null}
          <Btn small testId="ai-shape-save" className="mt-2" icon={<Save20Regular />} onClick={() => void run('保存', () => backend.saveText(shape.text, stampedName(SHAPE_INPUT_FILE)))}>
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
  const { drafts, policy, extras } = useAi();
  const targets = useTargets();
  const { chosenHits, chosenReviews } = targets;
  const [now] = useState(() => new Date());
  const { paste, mcp, shape } = useMemo(() => {
    void entries; // 形状の読込が終わったら作り直す
    const lookup = currentLookup();
    const requests = chosenReviews.map((r) => ({ reviewId: r.id, ...(drafts[r.id] ?? reviewDraft(r)) }));
    const hits = chosenHits.map((hit) => ({ hit, ...(drafts[hit.key] ?? hitDraft(hit)) }));
    const chosen = writtenExtras(extras).filter((e) => e.picked);
    const input = { doc, schedule, poseIndex, requests, hits, extras: chosen, policy };
    return {
      paste: buildReviewPrompt({ ...input, lookup, now }),
      mcp: buildMcpFixPrompt(input),
      shape: buildShapeText(shapeNodes(doc, [...requests, ...hits, ...chosen], lookup), lookup),
    };
  }, [doc, schedule, poseIndex, chosenHits, chosenReviews, drafts, policy, extras, entries, now]);
  const blocked = chosenHits.length || chosenReviews.length || writtenExtras(extras).some((e) => e.picked) ? undefined : '干渉か指摘を選ぶか、そのほかの指示を書くと、指示を作れます。';
  return (
    <>
      <Requests targets={targets} />
      <Policy
        title="AIが判断できない時の対応"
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

/** 部品のない新しい装置で、作りたい装置を伝える。 */
function NewTask() {
  const f = useAi((s) => s.newForm);
  const [now] = useState(() => new Date());
  const prompts = useMemo(() => ({ paste: { text: buildNewMachinePrompt(f, now) }, mcp: { text: buildMcpNewPrompt(f) } }), [f, now]);
  return (
    <>
      <NewForm />
      <GivePrompt prompts={prompts} />
    </>
  );
}

// ---------------- 変更内容の確認 ----------------

function Points({ title, items, tone, testId, alert }: { title: string; items: string[]; tone: string; testId?: string; alert?: boolean }) {
  if (!items.length) return null;
  return (
    <section role={alert ? 'alert' : undefined} data-testid={testId} className={`border-t border-line px-4 py-3 text-ui text-text ${tone}`}>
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
          <div className="text-note text-text-3">サイクルタイム</div>
          <div className="num flex items-center gap-2 text-figure font-semibold text-text">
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
      <h3 className="border-t border-line px-4 pb-2 pt-3.5 text-ui font-semibold text-text">変更点 {plan.changes.length} 件</h3>
      <ul data-testid="ai-changes">
        {plan.changes.map((c, i) => (
          <li key={i} className="border-t border-line px-4 py-2.5 text-ui">
            <div className="flex items-center gap-2">
              <Tag tone={c.op === '削除' ? 'err' : c.op === '追加' ? 'ok' : 'none'}>
                {c.kind}を{c.op}
              </Tag>
              <span className="min-w-0 flex-1 truncate font-semibold text-text" title={c.name}>
                {c.name}
              </span>
              {c.reviewNos.length ? <span className="num shrink-0 text-note text-text-3">{c.reviewNos.map((n) => `#${n}`).join(' ')}</span> : null}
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
      <PanelHead title="変更内容の確認" sub="まだ反映していません" back={{ label: '戻る', testId: 'ai-back', disabled: busy, onClick: onBack }}>
        <IconBtn label="閉じる" disabled={busy} onClick={onDone}>
          <Dismiss20Regular />
        </IconBtn>
      </PanelHead>
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
        <PlanView plan={plan} />
      </div>
      <div className="flex shrink-0 flex-col gap-2.5 border-t border-line px-4 py-3.5">
        {/* 装置を丸ごと作った回答だけ、今の装置に混ざらないよう反映する先を選ぶ */}
        {prepared.suggestNew ? (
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
        ) : null}
        {error ? <Note>{error}</Note> : null}
        {plan.errors.length ? (
          <MorphPillButton
            testId="ai-copy-fix"
            className="w-full"
            state={copied ? 'done' : 'idle'}
            idleLabel="AIへの修正依頼をコピー"
            doneLabel="コピーしました"
            onReset={() => setCopied(false)}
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
            <span key={f.name} className="inline-flex h-7 max-w-full items-center gap-1 rounded-lg border border-line-2 bg-panel-2 pl-2.5 pr-1 text-note text-text">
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
        <span className="min-w-0 truncate text-note text-text-3">JSON・TXT・OBJ・GLB</span>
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
      <p role="status" data-testid="ai-mcp-activity" className="text-ui text-text">
        <McpActivity />
      </p>
      <p className={`mt-1 ${helpClass}`}>変更はすぐ画面に反映され、1回ごとに「元に戻す」（Ctrl+Z）で戻せます。保存は、確かめてから自分で行ってください。</p>
    </Step>
  );
}

export function AiDock() {
  const { right } = useDock();
  // 新規作成の間にAIが部品を加えても、続きから渡せるよう、開いている間は切り替えない
  const [creating] = useState(isEmptyDoc);
  const method = useMethod();
  const [prepared, setPrepared] = useState<PreparedAiResult | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // 何も選ばずに開いたときは、いま見ている指摘・干渉か、完了していない指摘を選んでおく
  useEffect(() => {
    const ai = useAi.getState();
    const { selectedHit, selectedReviewId } = useUi.getState();
    if (!ai.picked.length && !ai.pickedHits.length && !ai.extras.some((e) => e.picked)) {
      if (selectedHit) ai.setPickedHits([selectedHit]);
      else if (selectedReviewId) ai.setPicked([selectedReviewId]);
      else ai.setPicked(useDocument.getState().doc.reviews.flatMap((r) => (r.status === 'done' ? [] : [r.id])));
    }
    root.current?.focus();
  }, []);

  const close = () => useAi.getState().close();
  if (prepared) return <PlanPanel prepared={prepared} onBack={() => setPrepared(null)} onDone={close} />;
  return (
    <Dock side="right" width={right} label="AI連携" testId="ai-dock">
      <div ref={root} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
        <PanelHead title="AI連携" sub={creating ? '新しい装置を作ってもらう' : '今の装置を直してもらう'}>
          <IconBtn testId="ai-close" label="閉じる" onClick={close}>
            <Dismiss20Regular />
          </IconBtn>
        </PanelHead>
        <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
          {creating ? <NewTask /> : <FixTask />}
          {/* 受け取り方を切り替えても、選んだファイルを残す */}
          <div hidden={method === 'mcp'} className="border-t border-line">
            <TakeAnswer onPrepared={setPrepared} />
          </div>
          {method === 'mcp' ? <WatchResult /> : null}
        </div>
      </div>
    </Dock>
  );
}
