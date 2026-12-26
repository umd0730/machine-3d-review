// レビューの左のパネル：サイクル・動作中の干渉・届かない工程・指摘を、1つの一覧で確かめて片付ける。
import {
  ArrowReset20Regular,
  ArrowSync20Regular,
  CheckmarkCircle20Filled,
  Comment20Regular,
  CommentAdd20Regular,
  Delete20Regular,
  ErrorCircle20Filled,
  PanelLeft20Regular,
  ShapeIntersect20Regular,
  Sparkle20Regular,
  Warning20Filled,
} from '@fluentui/react-icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { deleteReview, getAuthor, restoreReview, startComment } from '../app/commands';
import { addReply, updateReview } from '../app/operations';
import { acceptHit, commentHit, hitTitle, reopenHit, runCheck, showHit, useCheck, useCheckSummary, useMotionProblems } from '../app/reviewCheck';
import { editBody, readMark, stripMark, type Hit, type HitStatus } from '../domain/hits';
import { DEFAULT_TOLERANCE } from '../viewport/interferenceCheck';
import type { Review, ReviewStatus } from '../domain/types';
import { useAi } from '../store/aiStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { cameraApi } from '../viewport/controllers';
import { useDock } from '../viewport/dock';
import { areaClass, Btn, Dock, helpClass, IconBtn, inputClass, Tag, type Tone } from './kit';
import { Note } from './Note';
import { DisclosureSection, SlidingTabs } from './primitives';
import { STATUS, StatusBadge } from './reviewStatus';

function GroupHead({ icon, title, count, tone, aside }: { icon: ReactNode; title: string; count: number; tone: Tone; aside?: ReactNode }) {
  return (
    <div className="flex h-10 items-center gap-2 border-t border-line px-4 text-[13px] font-semibold text-text">
      <span aria-hidden className="text-text-2">
        {icon}
      </span>
      {title}
      {count ? (
        <Tag tone={tone}>
          <span className="num">{count}</span>
        </Tag>
      ) : null}
      <span className="flex-1" />
      {aside}
    </div>
  );
}

/** 一覧の1件。選ぶと、その場所を3Dに映して、下に操作を出す。 */
function Item({ on, icon, title, sub, testId, onClick, children }: { on?: boolean; icon: ReactNode; title: ReactNode; sub?: ReactNode; testId?: string; onClick?: () => void; children?: ReactNode }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [on]);
  return (
    <li ref={ref} className={`border-t border-line ${on ? 'bg-accent-soft shadow-[inset_3px_0_0_var(--accent)]' : ''}`}>
      <button type="button" data-testid={testId} aria-expanded={children !== undefined ? !!on : undefined} onClick={onClick} className={`focus-ring flex w-full items-start gap-2.5 px-4 py-2.5 text-left ${on ? '' : 'hover:bg-panel-2'}`}>
        <span className="mt-px shrink-0">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium leading-snug text-text">{title}</span>
          {sub ? <span className="num mt-0.5 block text-[12px] text-text-3">{sub}</span> : null}
        </span>
      </button>
      {on && children ? <div className="px-4 pb-3 pl-[46px]">{children}</div> : null}
    </li>
  );
}

const periodText = (h: Hit) => h.periods.map((p) => (p.to - p.from < 0.005 ? `${p.from.toFixed(2)} s` : `${p.from.toFixed(2)}–${p.to.toFixed(2)} s`)).join('、');

function HitItem({ status: { hit, linked } }: { status: HitStatus }) {
  const on = useUi((s) => s.selectedHit === hit.key);
  const target = useDocument((s) => s.doc.nodes.find((n) => n.id === hit.b)?.name ?? '部品');
  return (
    <Item
      on={on}
      testId="hit-item"
      icon={linked ? <Comment20Regular className="text-warn" aria-label="指摘あり" /> : <ErrorCircle20Filled className="text-err" aria-label="要対応" />}
      title={hitTitle(hit)}
      sub={`${periodText(hit)}${linked ? `・指摘 #${linked.no} で対応` : ''}`}
      onClick={() => (on ? useUi.getState().selectHit(null) : showHit(hit))}
    >
      <div className="flex flex-wrap gap-1.5">
        <Btn
          small
          kind="primary"
          testId="hit-fix"
          title={`「${target}」を選んで、モデル作成へ移ります`}
          onClick={() => {
            const ui = useUi.getState();
            ui.setMode('model');
            ui.select([hit.b]);
          }}
        >
          部品を直す
        </Btn>
        {linked ? (
          <Btn small onClick={() => restoreReview(linked.id)}>
            指摘 #{linked.no} を見る
          </Btn>
        ) : (
          <Btn small testId="hit-comment" onClick={() => commentHit(hit)}>
            指摘にする
          </Btn>
        )}
        <Btn small testId="hit-ai" icon={<Sparkle20Regular />} onClick={() => useAi.getState().open('fix', { hits: [hit.key] })}>
          AIで直す
        </Btn>
        {linked ? null : (
          <Btn small testId="hit-accept" title="実物では当たらない・許容できると確かめた干渉を、要対応から外します" onClick={() => acceptHit(hit)}>
            問題なし
          </Btn>
        )}
      </div>
    </Item>
  );
}

function ReviewItem({ review }: { review: Review }) {
  const on = useUi((s) => s.selectedReviewId === review.id);
  const place = useDocument((s) => (review.anchor.nodeId ? s.doc.nodes.find((n) => n.id === review.anchor.nodeId)?.name : undefined)) ?? '空間上の位置';
  const [reply, setReply] = useState('');
  const set = (label: string, fn: (r: Review) => void, key?: string) => updateReview(review.id, label, fn, key ? `${key}:${review.id}` : undefined);
  const send = () => {
    if (!reply.trim()) return;
    addReply(review.id, reply.trim(), getAuthor());
    setReply('');
  };
  return (
    <Item
      on={on}
      testId={`review-item-${review.no}`}
      icon={<StatusBadge status={review.status} />}
      title={`#${review.no} ${review.title}`}
      sub={[review.author || '名前なし', place, `${review.time.toFixed(2)} s`, ...(review.replies.length ? [`返信 ${review.replies.length}`] : [])].join('・')}
      onClick={() => (on ? useUi.getState().selectReview(null) : restoreReview(review.id))}
    >
      <div className="-ml-[30px] flex flex-col gap-2.5" data-testid="review-detail">
        <SlidingTabs<ReviewStatus>
          role="radiogroup"
          ariaLabel="対応状況"
          size="sm"
          fullWidth
          value={review.status}
          onChange={(s) => set(`対応状況を「${STATUS[s].label}」に変更`, (r) => void (r.status = s))}
          items={(Object.keys(STATUS) as ReviewStatus[]).map((s) => ({ value: s, label: STATUS[s].label, icon: STATUS[s].icon, testId: `status-${s}`, activeColor: STATUS[s].color }))}
        />
        <input value={review.title} aria-label="指摘の要約" onChange={(e) => set('指摘の要約を変更', (r) => void (r.title = e.target.value), 'title')} onKeyDown={(e) => e.stopPropagation()} className={`${inputClass} font-semibold`} />
        <textarea
          rows={3}
          placeholder="詳しい内容（状況・心配な点・提案など）"
          value={stripMark(review.body)}
          aria-label="詳しい内容"
          onChange={(e) => set('指摘の内容を変更', (r) => void (r.body = editBody(r.body, e.target.value)), 'body')}
          onKeyDown={(e) => e.stopPropagation()}
          className={areaClass}
        />
        {review.replies.length ? (
          <ul className="flex flex-col gap-1.5" aria-label="返信">
            {review.replies.map((r) => (
              <li key={r.id} className="rounded-lg border border-line bg-panel-2 px-2.5 py-2">
                <div className="flex justify-between gap-2 text-[12px] text-text-3">
                  <span className="truncate">{r.author || '名前なし'}</span>
                  <span className="num shrink-0">{r.createdAt ? new Date(r.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</span>
                </div>
                <p className="mt-0.5 whitespace-pre-wrap text-[13px] text-text">{r.text}</p>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex gap-2">
          <input
            placeholder="返信を書く"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            aria-label="返信"
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) send();
            }}
            className={`${inputClass} flex-1`}
          />
          <Btn testId="send-reply" disabled={!reply.trim()} onClick={send} className="h-[34px]">
            返信
          </Btn>
        </div>
        <div className="flex items-center gap-1.5">
          <Btn small testId="restore-view" icon={<ArrowReset20Regular />} title="指摘を付けたときの視点と時刻に戻します" onClick={() => restoreReview(review.id)}>
            視点を戻す
          </Btn>
          <Btn small testId="ai-from-review" icon={<Sparkle20Regular />} onClick={() => useAi.getState().open('fix', { reviews: [review.id] })}>
            AIで直す
          </Btn>
          <span className="flex-1" />
          <IconBtn small label="この指摘を削除" onClick={() => void deleteReview(review.id)}>
            <Delete20Regular />
          </IconBtn>
        </div>
      </div>
    </Item>
  );
}

/** サイクルタイムと目標の比較。 */
function CycleItem() {
  const cycle = useDocument((s) => s.schedule.cycleTime);
  const errors = useDocument((s) => s.schedule.errorCount);
  const target = useDocument((s) => s.doc.scenario.targetCycleTime);
  const over = target > 0 && cycle > target + 1e-9;
  const [icon, sub] =
    cycle <= 0
      ? [<Warning20Filled key="i" className="text-warn" />, '工程がないため、動作を確かめられません']
      : errors
        ? [<Warning20Filled key="i" className="text-warn" />, `計算できない工程 ${errors} 件を除いた時間です`]
        : target <= 0
          ? [<CheckmarkCircle20Filled key="i" className="text-text-3" />, '目標は決めていません']
          : over
            ? [<ErrorCircle20Filled key="i" className="text-err" />, `目標 ${target.toFixed(2)} s を ${(cycle - target).toFixed(2)} s 超えています`]
            : [<CheckmarkCircle20Filled key="i" className="text-ok" />, `目標 ${target.toFixed(2)} s 以内（余裕 ${(target - cycle).toFixed(2)} s）`];
  return (
    <div data-testid="review-cycle" className="flex items-start gap-2.5 border-t border-line px-4 py-2.5">
      <span className="mt-px shrink-0">{icon}</span>
      <div>
        <div className="text-[13px] font-medium text-text">
          サイクルタイム <b className="num">{cycle.toFixed(2)} s</b>
        </div>
        <div className="num mt-0.5 text-[12px] text-text-3">{sub}</div>
      </div>
    </div>
  );
}

export function ReviewPanel() {
  const { left } = useDock();
  const open = useUi((s) => s.leftOpen);
  const reviews = useDocument((s) => s.doc.reviews);
  const cycle = useDocument((s) => s.schedule.cycleTime);
  const commenting = useUi((s) => s.tool === 'comment');
  const showDone = useUi((s) => s.showDoneReviews);
  const selectedId = useUi((s) => s.selectedReviewId);
  const { progress, always, complete, checkedUntil, unread, error } = useCheck();
  const { stale, statuses } = useCheckSummary();
  const problems = useMotionProblems();

  if (!open)
    return (
      <Btn testId="open-left-panel" icon={<PanelLeft20Regular />} title="レビューの一覧を出す（[）" className="fixed left-3 top-[72px] z-20 shadow-(--shadow)" onClick={() => useUi.getState().setLeftOpen(true)}>
        一覧
      </Btn>
    );

  const hits = statuses.filter((s) => !s.accepted);
  const todo = hits.filter((s) => !s.linked).length;
  const accepted = reviews.filter((r) => r.status === 'done' && readMark(r.body)?.kind === 'accepted');
  const comments = reviews.filter((r) => !accepted.includes(r)).sort((a, b) => a.no - b.no);
  const undone = comments.filter((r) => r.status !== 'done');
  const done = comments.length - undone.length;
  // 完了を隠していても、選んでいる指摘は見せる
  const listed = comments.filter((r) => r.status !== 'done' || showDone || r.id === selectedId);
  const checking = progress !== null;

  return (
    <Dock side="left" width={left} label="レビュー" testId="left-panel">
      <div className="flex shrink-0 gap-2 px-3.5 py-3">
        <Btn
          kind="primary"
          testId="comment-tool"
          aria-pressed={commenting}
          icon={<CommentAdd20Regular />}
          className="flex-1"
          title={commenting ? 'Esc で中止' : '3Dの位置をクリックして、指摘を付けます（C）'}
          onClick={() => (commenting ? useUi.getState().setTool('select') : startComment())}
        >
          {commenting ? '位置をクリック' : '指摘を付ける'}
        </Btn>
        <Btn testId="check" icon={<ArrowSync20Regular />} disabled={checking} onClick={() => void runCheck()}>
          {checking ? '調べています…' : 'もう一度調べる'}
        </Btn>
      </div>
      <div className="h-[3px] shrink-0 bg-panel-3" role="progressbar" aria-label="干渉の確認" aria-valuenow={Math.round((progress ?? 0) * 100)} style={{ visibility: checking ? 'visible' : 'hidden' }}>
        <div className="h-full bg-accent transition-[width]" style={{ width: `${(progress ?? 0) * 100}%` }} />
      </div>
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto" data-testid="review-list" data-manual="review-and-pin">
        <CycleItem />

        {problems.length ? (
          <>
            <GroupHead icon={<Warning20Filled />} title="動かせない工程" count={problems.length} tone="err" />
            <ul>
              {problems.map((p) => (
                <Item
                  key={p.action.id}
                  testId="problem-item"
                  icon={<ErrorCircle20Filled className="text-err" aria-label="要対応" />}
                  title={`${p.no} ${p.action.name}`}
                  sub={p.text}
                  onClick={() => {
                    const ui = useUi.getState();
                    ui.setMode('motion');
                    ui.select(p.action.nodeId ? [p.action.nodeId] : []);
                    ui.selectAction(p.action.id);
                    if (p.time !== null) ui.setTime(p.time);
                  }}
                />
              ))}
            </ul>
          </>
        ) : null}

        <GroupHead icon={<ShapeIntersect20Regular />} title="動作中の干渉" count={todo} tone="err" aside={<span className="text-[12px] font-normal text-text-3">重なり {DEFAULT_TOLERANCE} mm 以上</span>} />
        {error ? (
          <div className="px-4 pb-3">
            <Note>干渉を調べられませんでした：{error}。「もう一度調べる」で、やり直せます。</Note>
          </div>
        ) : null}
        {!stale && !complete ? (
          <div className="px-4 pb-3">
            <Note>時間がかかるため、{checkedUntil.toFixed(2)} 秒までで止めました。「もう一度調べる」と、より長く調べます。</Note>
          </div>
        ) : null}
        {!stale && unread ? (
          <div className="px-4 pb-3">
            <Note>形を読み込めていないCADの部品 {unread} 個は、確認していません。</Note>
          </div>
        ) : null}
        {stale || !hits.length ? (
          <p data-testid="hits-empty" className={`px-4 pb-3 ${helpClass}`}>
            {stale ? (checking ? '動作の全体で、部品どうしの重なりを調べています。' : error ? '' : '装置が変わったため、まもなく調べ直します。') : cycle <= 0 ? '工程がないため、動作中の干渉はありません。' : complete ? '動作中に重なる部品はありません。' : '確認した範囲では、重なる部品はありません。'}
          </p>
        ) : (
          <ul data-testid="hits">
            {hits.map((s) => (
              <HitItem key={s.hit.key} status={s} />
            ))}
          </ul>
        )}

        <GroupHead
          icon={<Comment20Regular />}
          title="指摘"
          count={undone.length}
          tone="warn"
          aside={
            done ? (
              <button type="button" data-testid="toggle-done" aria-pressed={showDone} onClick={() => useUi.getState().setShowDoneReviews(!showDone)} className="focus-ring rounded px-1 text-[12px] font-normal text-text-2 underline hover:text-text">
                {showDone ? '完了を隠す' : `完了 ${done} 件も表示`}
              </button>
            ) : undefined
          }
        />
        {listed.length ? (
          <ul>
            {listed.map((r) => (
              <ReviewItem key={r.id} review={r} />
            ))}
          </ul>
        ) : (
          <p className={`px-4 pb-3 ${helpClass}`}>完了していない指摘はありません。</p>
        )}

        {accepted.length ? (
          <DisclosureSection title={`問題なし ${accepted.length} 件`} testId="accepted-hits">
            <ul className="flex flex-col gap-1.5">
              {accepted.map((r) => {
                const now = statuses.find((s) => s.accepted?.id === r.id);
                return (
                  <li key={r.id} className="flex items-center gap-2 text-[13px] text-text">
                    <button type="button" onClick={() => (now ? showHit(now.hit) : restoreReview(r.id))} className="focus-ring min-w-0 flex-1 rounded text-left hover:underline">
                      {r.title.replace(/^問題なし：/, '')}
                      <span className="num block text-[12px] text-text-3">
                        {r.author || '名前なし'}
                        {now || stale ? '' : '・今は重なっていません'}
                      </span>
                    </button>
                    <Btn small testId="hit-reopen" onClick={() => reopenHit(r.id)}>
                      要対応に戻す
                    </Btn>
                  </li>
                );
              })}
            </ul>
          </DisclosureSection>
        ) : null}

        {!stale && always.length ? (
          <DisclosureSection title={`ずっと重なっている部品 ${always.length} 組`} testId="always-hits">
            <p className={`mb-2 ${helpClass}`}>取り付けのように、動作の間ずっと重なっている組です。要対応には数えません。</p>
            <ul className="flex flex-col gap-1">
              {always.map((h) => (
                <li key={h.key}>
                  <button
                    type="button"
                    onClick={() => {
                      useUi.getState().select([h.a, h.b]);
                      cameraApi.fit([h.a, h.b]);
                    }}
                    className="focus-ring w-full rounded text-left text-[13px] text-text hover:underline"
                  >
                    {hitTitle(h)}
                  </button>
                </li>
              ))}
            </ul>
          </DisclosureSection>
        ) : null}
      </div>
    </Dock>
  );
}
