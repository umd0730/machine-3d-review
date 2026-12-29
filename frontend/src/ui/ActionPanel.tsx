// 動作作成の右のパネル：選んだ工程の設定。工程を選んでいなければ、選んだ部品と、その工程の一覧。
import { Add16Regular, ArrowUndo20Regular, Bot20Regular, Checkmark16Regular, Delete20Regular, Dismiss16Regular, ErrorCircle16Filled, Flow20Regular, PanelRightExpand20Regular } from '@fluentui/react-icons';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { addAction, addReturnAction, deleteAction, seek, updateAction } from '../app/commands';
import { switchToPoint } from '../app/robotCommands';
import { AXIS_LABEL, KIND_INFO } from '../domain/factory';
import { isCarriable, isRobot } from '../domain/linkage';
import { actionProblem } from '../domain/problems';
import { canReference, describeStart } from '../domain/schedule';
import { descendantIds } from '../domain/tree';
import type { Action, ActionType, AxisKey, SceneNode, StartCondition } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { approachDistance, carryCandidates, isConveyor, nodeName, travelLimit, travelToBeltEnd, type CarryCandidate, type TravelLimit } from '../viewport/assembly';
import { useDock } from '../viewport/dock';
import { selectStep } from './ActionTable';
import { NumberField, Vec3Field } from './fields';
import { Btn, Dock, EditableName, Field, helpClass, IconBtn, PanelClose, PanelHead, Sec } from './kit';
import { Note } from './Note';
import { DisclosureSection, SelectMenu, SlidingTabs } from './primitives';
import { PickPlacePanel, PointMotionSection, RobotPoints } from './RobotPanel';

const closePanel = <PanelClose side="right" name="工程の設定" shortcut="]" onClose={() => useUi.getState().setRightOpen(false)} />;

const AXES: AxisKey[] = ['+x', '-x', '+y', '-y', '+z', '-z'];

interface Assist {
  candidates: CarryCandidate[];
  /** 運ぶワークに当たるまでの距離。当たらなければ null */
  approach: number | null;
  limit: TravelLimit | null;
  beltEnd: number | null;
}
const NO_ASSIST: Assist = { candidates: [], approach: null, limit: null, beltEnd: null };

/** 3D の配置から、運ぶワークの候補と「当たるまで」の距離を求める。 */
function useAssist(action: Action): Assist | null {
  const revision = useDocument((s) => s.revision);
  const [assist, setAssist] = useState<Assist | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      const a = useDocument.getState().doc.scenario.actions.find((x) => x.id === action.id);
      setAssist(a && a.type !== 'wait' ? { candidates: carryCandidates(a), approach: approachDistance(a), limit: travelLimit(a), beltEnd: travelToBeltEnd(a) } : NO_ASSIST);
    }, 80);
    return () => clearTimeout(t);
  }, [action.id, revision]);
  return assist;
}

const sameDistance = (a: number, b: number) => Math.abs(a - b) < 0.05;
const fmt = (v: number) => `${Math.round(v * 10) / 10}`;

function CarrySection({ action, node, nodes, assist, set }: { action: Action; node: SceneNode; nodes: SceneNode[]; assist: Assist | null; set: (label: string, fn: (a: Action) => void, key?: string) => void }) {
  const own = useMemo(() => new Set([node.id, ...descendantIds(nodes, node.id)]), [nodes, node.id]);
  if (node.kind === 'gripper')
    return (
      <p className={helpClass}>チャックでつかんだワークは、ロボットなどチャックを動かす側の工程で「いっしょに運ぶワーク」に指定します。</p>
    );
  const add = (id: string, gap = 0) =>
    set('運ぶワークを追加', (a) => {
      a.carry = [...new Set([...a.carry, id])];
      if (a.carry.length === 1) a.carryAfter = Math.round(gap * 100) / 100;
    });
  const candidates = (assist?.candidates ?? []).filter((c) => !action.carry.includes(c.nodeId) && (c.gap === 0 || !action.carry.length)).slice(0, 4);
  const options = nodes.filter((n) => isCarriable(n.kind) && !own.has(n.id) && !action.carry.includes(n.id) && !descendantIds(nodes, n.id).has(node.id)).map((n) => ({ value: n.id, label: n.name }));
  const pushes = !isConveyor(node) && node.kind !== 'turntable' && action.type === 'linear';
  const approach = assist?.approach;
  return (
    <div data-testid="carry-section">
      {action.carry.length ? (
        <ul className="mb-2 flex flex-col gap-1">
          {action.carry.map((id) => (
            <li key={id} className="control-height control-radius flex items-center gap-2 border border-control-border bg-work-surface pl-2.5 pr-1 text-ui text-text">
              <span className="min-w-0 flex-1 truncate">{nodeName(id)}</span>
              <button
                type="button"
                aria-label={`「${nodeName(id)}」を運ぶワークから外す`}
                onClick={() => set('運ぶワークを外す', (a) => void (a.carry = a.carry.filter((x) => x !== id)))}
                className="focus-ring grid h-6 w-6 place-items-center rounded-md text-text-3 hover:bg-panel-3 hover:text-text"
              >
                <Dismiss16Regular />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {candidates.length ? (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {candidates.map((c) => (
            <button
              key={c.nodeId}
              type="button"
              data-testid="carry-candidate"
              onClick={() => add(c.nodeId, c.gap)}
              className="focus-ring tactile inline-flex h-7 max-w-full items-center gap-1 rounded-lg border border-line-2 bg-panel-2 px-2.5 text-note text-text hover:border-accent-line"
            >
              <Add16Regular className="shrink-0" />
              <span className="truncate">{nodeName(c.nodeId)}</span>
              <span className="num shrink-0 text-text-3">{c.gap === 0 ? '触れています' : `${fmt(c.gap)} mm 先`}</span>
            </button>
          ))}
        </div>
      ) : null}
      <SelectMenu ariaLabel="運ぶワークを追加" value="" placeholder={action.carry.length ? 'ほかの部品も運ぶ…' : '運ぶ部品を選ぶ…'} options={options} onChange={(v) => v && add(v)} />
      {action.carry.length && pushes ? (
        <div className="mt-2.5">
          <NumberField
            label="ワークに当たるまでの空走距離"
            unit="mm"
            min={0}
            step={1}
            value={action.carryAfter}
            testId="action-carry-after"
            onCommit={(v) => set('空走距離を変更', (a) => void (a.carryAfter = v), 'carryAfter')}
          />
          {approach === null && assist ? (
            <Note>この向きに動かしても、ワークに当たりません。位置か向きを確認してください。</Note>
          ) : typeof approach === 'number' && !sameDistance(approach, action.carryAfter) ? (
            <button
              type="button"
              onClick={() => set('空走距離を配置に合わせる', (a) => void (a.carryAfter = approach))}
              className="focus-ring tactile mt-1.5 w-full rounded-lg border border-warn/40 bg-warn-soft px-2.5 py-1.5 text-left text-ui text-warn"
            >
              いまの配置では {fmt(approach)} mm で当たります。<b className="underline">この値にする</b>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** 移動量を、ほかの部品やコンベアの端に合わせるボタン。 */
function TravelHelp({ action, assist, onSet }: { action: Action; assist: Assist | null; onSet: (v: number) => void }) {
  const { limit, beltEnd } = assist ?? NO_ASSIST;
  if (action.type !== 'linear') return null;
  const chip = (key: string, label: string, v: number) => {
    const on = sameDistance(v, action.distance);
    return (
      <button
        key={key}
        type="button"
        data-testid={`travel-${key}`}
        aria-pressed={on}
        onClick={() => !on && onSet(v)}
        className={`focus-ring tactile flex h-7 min-w-0 items-center gap-1.5 rounded-lg border px-2.5 text-note ${on ? 'border-accent-line bg-accent-soft text-text' : 'border-line-2 bg-panel-2 text-text hover:border-accent-line'}`}
      >
        {on ? <Checkmark16Regular className="shrink-0" /> : null}
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        <span className="num shrink-0 text-text-3">{fmt(v)} mm</span>
      </button>
    );
  };
  return (
    <div className="mt-2 flex flex-col gap-1">
      {limit ? chip('contact', `「${nodeName(limit.nodeId ?? '')}」に当たるまで`, limit.distance) : null}
      {beltEnd !== null ? chip('end', 'コンベアの端まで', beltEnd) : null}
      {limit && action.distance > limit.distance + 0.5 ? <p className={helpClass}>いまの移動量は、「{nodeName(limit.nodeId ?? '')}」に当たる位置を超えています。</p> : null}
      <p className={helpClass}>3D の矢印をドラッグしても変えられます。</p>
    </div>
  );
}

type SetAction = (label: string, fn: (a: Action) => void, key?: string) => void;

const MANY = 'many';
/** 始まりの条件。1つの工程を待つ・同時に始める場合は、1回の選択で決まる。 */
function StartField({ action, set }: { action: Action; set: SetAction }) {
  const actions = useDocument((s) => s.doc.scenario.actions);
  const { type, refs } = action.start;
  const [picking, setPicking] = useState(false);
  const many = type === 'afterEnd' && (refs.length > 1 || picking);
  const others = actions.map((a, i) => ({ a, no: i + 1, ok: canReference(actions, action.id, a.id) })).filter(({ a }) => a.id !== action.id);
  const usable = others.filter((o) => o.ok);
  const value = type === 'cycleStart' ? 'cycle' : many ? MANY : `${type}:${refs[0] ?? ''}`;
  const options = [
    { value: 'cycle', label: 'サイクルの始まり' },
    ...usable.map(({ a, no }) => ({ value: `afterEnd:${a.id}`, label: `「${no} ${a.name}」が終わったら` })),
    ...usable.map(({ a, no }) => ({ value: `withStart:${a.id}`, label: `「${no} ${a.name}」と同時` })),
    ...(usable.length > 1 ? [{ value: MANY, label: '複数の工程がすべて終わったら…' }] : []),
  ];
  const put = (start: Partial<StartCondition>) => set('始まりの条件を変更', (a) => void Object.assign(a.start, start));
  return (
    <Field label="始まり">
      <SelectMenu
        testId="action-start"
        ariaLabel="始まり"
        value={value}
        placeholder="待つ工程を選ぶ…"
        options={options}
        onChange={(v) => {
          setPicking(v === MANY);
          if (v === 'cycle') put({ type: 'cycleStart', refs: [] });
          else if (v === MANY) {
            if (type !== 'afterEnd') put({ type: 'afterEnd', refs: refs.filter((id) => usable.some((o) => o.a.id === id)) });
          } else {
            const [t, id] = v.split(':');
            put({ type: t as StartCondition['type'], refs: [id] });
          }
        }}
      />
      {many ? (
        <div role="group" aria-label="終わるのを待つ工程" data-testid="start-refs" className="thin-scroll mt-1 flex max-h-40 flex-col gap-0.5 overflow-auto rounded-lg border border-line-2 bg-panel-2 p-1">
          {others.map(({ a, no, ok }) => {
            const checked = refs.includes(a.id);
            return (
              <button
                key={a.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                disabled={!ok && !checked}
                title={ok ? undefined : 'この工程を待っている工程のため、選べません'}
                onClick={() => put({ refs: checked ? refs.filter((x) => x !== a.id) : [...refs, a.id] })}
                className={`focus-ring flex min-h-7 items-center gap-2 rounded-md px-2 text-left text-ui ${checked ? 'bg-accent-soft text-text' : 'text-text-2 hover:bg-panel-3'} disabled:opacity-40`}
              >
                <span aria-hidden className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${checked ? 'border-accent bg-accent text-on-accent' : 'border-line-2'}`}>
                  {checked ? <Checkmark16Regular className="h-3 w-3" /> : null}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {no} {a.name}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </Field>
  );
}

/** 向き・回す軸の選択。設備ごとに決まった向きがあれば、その言葉で選ぶ。 */
function AxisField({ action, directions, set }: { action: Action; directions: { axis: AxisKey; label: string }[] | undefined; set: SetAction }) {
  return (
    <>
      <div role="radiogroup" aria-label={action.type === 'rotary' ? '回す軸' : '動かす向き'} className={`grid gap-1 ${directions ? 'grid-cols-2' : 'grid-cols-6'}`}>
        {(directions ?? AXES.map((axis) => ({ axis, label: AXIS_LABEL[axis] }))).map((d) => {
          const on = action.axis === d.axis;
          return (
            <button
              key={d.axis}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => set('向きを変更', (a) => void (a.axis = d.axis))}
              className={`focus-ring tactile control-height control-radius border text-ui ${on ? 'border-accent bg-selection font-bold text-accent-text' : 'border-line-2 bg-work-surface text-text-2 hover:bg-control-hover hover:text-text'}`}
            >
              {d.label}
            </button>
          );
        })}
      </div>
      {directions && !directions.some((d) => d.axis === action.axis) ? <Note>この設備では使わない向き（{AXIS_LABEL[action.axis]}）になっています。上から選び直してください。</Note> : null}
    </>
  );
}

function ActionEditor({ action }: { action: Action }) {
  const actions = useDocument((s) => s.doc.scenario.actions);
  const nodes = useDocument((s) => s.doc.nodes);
  const s = useDocument((st) => st.schedule.items.get(action.id));
  const index = useDocument((st) => st.poseIndex);
  const { right } = useDock();
  const no = actions.indexOf(action) + 1;
  const node = nodes.find((n) => n.id === action.nodeId);
  const set: SetAction = (label, fn, key) => updateAction(action.id, label, fn, key ? `${key}:${action.id}` : undefined);
  const assist = useAssist(action);
  const problem = useMemo(() => actionProblem(action, node, s, index)?.text ?? null, [action, node, s, index]);
  const info = node && KIND_INFO[node.kind];
  const directions = info && action.type === info.defaultMotion.type ? info.directions : undefined;
  const robot = node && isRobot(node);
  const unit = action.type === 'rotary' ? '°' : 'mm';
  const slow = !!(s?.profile && s.profile.peakSpeed < action.speed - 1e-6);

  const types = [
    ...(action.type === 'point' || robot ? [{ value: 'point' as const, label: '登録位置', testId: 'motion-point' }] : []),
    { value: 'linear' as const, label: '直動', testId: 'motion-linear' },
    { value: 'rotary' as const, label: '回転', testId: 'motion-rotary' },
  ];
  const setType = (t: ActionType) => (t === 'point' ? switchToPoint(action) : set('動きの種類を変更', (a) => void (a.type = t)));
  // 動く向きが決まっている設備では、種類を変えることは少ないため、細かい調整に置く
  const fixedKind = !!directions || action.type === 'wait';
  // 動きの種類の欄にフォーカスがあるまま欄が消えたら、同じ場所の向きの選択へ移す。
  // 「待つ」では向きもなくなるため、種類の選択欄が入る「細かい調整」の見出しへ移す
  const editorRef = useRef<HTMLDivElement>(null);
  const kindFocused = useRef(false);
  useLayoutEffect(() => {
    if (!fixedKind || !kindFocused.current) return;
    kindFocused.current = false;
    const find = (selector: string) => editorRef.current?.querySelector<HTMLElement>(selector);
    (find('[data-motion] [aria-checked="true"]') ?? find('[data-motion] [role="radio"]') ?? find('[data-testid="disclosure-motion-advanced-toggle"]'))?.focus();
  }, [fixedKind]);

  const carry =
    action.type !== 'wait' && node ? (
      <Field label="いっしょに運ぶワーク">
        <CarrySection action={action} node={node} nodes={nodes} assist={assist} set={set} />
      </Field>
    ) : null;
  const start = <StartField action={action} set={set} />;

  return (
    <Dock side="right" width={right} label="工程の設定" testId="right-panel">
      <PanelHead
        title={
          <span className="flex min-w-0 items-center gap-2">
            <span className="num shrink-0">{no}</span>
            <span className="min-w-0 flex-1">
              <EditableName value={action.name} label="工程名" onCommit={(v) => set('工程名を変更', (a) => void (a.name = v))} />
            </span>
          </span>
        }
        sub={
          s && !s.error ? (
            <button type="button" data-testid="action-time" title="この工程の始まりへ" onClick={() => seek(s.start)} className="num focus-ring rounded hover:text-text hover:underline">
              {s.start.toFixed(2)} → {s.end.toFixed(2)} s（{s.duration.toFixed(2)} 秒）
            </button>
          ) : (
            '時間を計算できません'
          )
        }
        back={{ label: '工程の選択をやめて、部品の工程一覧に戻る（Esc）', testId: 'close-action', onClick: () => useUi.getState().selectAction(null) }}
      >
        {closePanel}
      </PanelHead>
      <div ref={editorRef} className="thin-scroll min-h-0 flex-1 overflow-y-auto" data-testid="action-editor">
        {s?.error ? (
          <p className="mx-4 mb-3 flex items-start gap-1.5 rounded-lg bg-err-soft px-3 py-2 text-read text-err" role="alert">
            <ErrorCircle16Filled className="mt-0.5 shrink-0" />
            <span>{s.error}</span>
          </p>
        ) : null}
        <Sec className="flex flex-col gap-2.5">
          {action.type === 'wait' ? (
            <NumberField label="待つ時間" unit="s" digits={2} step={0.05} min={0} value={action.waitTime} testId="action-wait" onCommit={(v) => set('待つ時間を変更', (a) => void (a.waitTime = v), 'wait')} />
          ) : (
            <>
              <Field label="動かす部品">
                <SelectMenu
                  testId="action-node"
                  ariaLabel="動かす部品"
                  value={action.nodeId ?? ''}
                  placeholder="部品を選ぶ…"
                  options={nodes.map((n) => ({ value: n.id, label: n.name }))}
                  onChange={(v) =>
                    set('動かす部品を変更', (a) => {
                      a.nodeId = v || null;
                      a.carry = a.carry.filter((id) => id !== v);
                      // 動く向きが決まっている設備では、その向きに合わせる
                      const next = nodes.find((n) => n.id === v);
                      const to = KIND_INFO[next?.kind ?? 'group'];
                      if (a.type === 'point' && !(next && isRobot(next))) a.type = to.defaultMotion.type;
                      if (to.directions && !(a.type === to.defaultMotion.type && to.directions.some((d) => d.axis === a.axis))) {
                        a.type = to.defaultMotion.type;
                        a.axis = to.defaultMotion.axis;
                      }
                    })
                  }
                />
              </Field>
              <Field label="動き">
                <div data-motion className="flex flex-col gap-1.5" title={info?.motionNote}>
                  {fixedKind ? null : (
                    <div onFocus={() => (kindFocused.current = true)} onBlur={() => (kindFocused.current = false)}>
                      <SlidingTabs<ActionType> appearance="business" role="radiogroup" ariaLabel="動きの種類" fullWidth value={action.type} onChange={setType} items={types} />
                    </div>
                  )}
                  {action.type === 'point' ? null : <AxisField action={action} directions={directions} set={set} />}
                </div>
              </Field>
              {action.type === 'point' ? null : (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <NumberField
                      label={action.type === 'rotary' ? '回す角度' : '移動量'}
                      unit={unit}
                      min={0}
                      step={action.type === 'rotary' ? 15 : 10}
                      value={action.distance}
                      testId="action-distance"
                      onCommit={(v) => set('移動量を変更', (a) => void (a.distance = v), 'dist')}
                    />
                    <NumberField label="速度" unit={`${unit}/s`} min={0.001} step={10} digits={0} value={action.speed} testId="action-speed" onCommit={(v) => set('速度を変更', (a) => void (a.speed = v), 'speed')} />
                  </div>
                  <TravelHelp action={action} assist={assist} onSet={(v) => set('移動量を変更', (a) => void (a.distance = v))} />
                  {problem ? <Note>{problem}</Note> : null}
                </>
              )}
            </>
          )}
        </Sec>
        {action.type === 'point' ? (
          <>
            <PointMotionSection action={action} distance={s?.profile?.distance ?? null} problem={problem} />
            <DisclosureSection
              title="始まりと運ぶワーク"
              summary={`${describeStart(action, actions)}${action.carry.length ? '・ワーク' : ''}`}
              testId="disclosure-start"
              // 計算できないときは、直す場所になりやすい始まりを開いておく
              defaultOpen={!!s?.error}
            >
              <div className="flex flex-col gap-2.5">
                {start}
                {carry}
              </div>
            </DisclosureSection>
          </>
        ) : (
          <Sec className="flex flex-col gap-2.5">
            {start}
            {carry}
          </Sec>
        )}
        <DisclosureSection
          title="細かい調整"
          summary={`${action.type === 'wait' ? '' : `加減速 ${action.accelTime.toFixed(2)}・`}遅れ ${action.start.delay.toFixed(2)} s${slow ? '・最高速度に届かない' : ''}`}
          testId="disclosure-motion-advanced"
        >
          <div className="flex flex-col gap-2.5">
            {fixedKind ? (
              <Field label="動きの種類">
                <SelectMenu ariaLabel="動きの種類" testId="action-type" value={action.type} options={[...types.map(({ value, label }) => ({ value, label })), { value: 'wait', label: '待つ' }]} onChange={(v) => setType(v as ActionType)} />
              </Field>
            ) : null}
            <div className="grid grid-cols-2 gap-2.5">
              {action.type !== 'wait' ? (
                <NumberField label="加減速の時間" unit="s" min={0} step={0.05} digits={2} value={action.accelTime} testId="action-accel" onCommit={(v) => set('加減速の時間を変更', (a) => void (a.accelTime = v), 'acc')} />
              ) : null}
              <NumberField label="始めるまでの遅れ" unit="s" min={0} digits={2} step={0.05} value={action.start.delay} testId="action-delay" onCommit={(v) => set('遅れを変更', (a) => void (a.start.delay = v), 'delay')} />
            </div>
            {s?.profile ? (
              <p className={`num ${helpClass}`}>
                実際の最高速度 {s.profile.peakSpeed.toFixed(0)} {unit}/s{slow ? '（移動量が短く、設定した速度に届く前に減速します）' : ''}
              </p>
            ) : null}
            {action.type === 'rotary' ? <Vec3Field label="回転の中心" unit="mm" value={action.pivot} onCommit={(v) => set('回転の中心を変更', (a) => void (a.pivot = v), 'pivot')} /> : null}
          </div>
        </DisclosureSection>
      </div>
      <div className="flex shrink-0 gap-2 border-t border-line px-4 py-3.5">
        {action.type === 'wait' ? (
          <span className="flex-1" />
        ) : action.type === 'point' ? (
          <Btn testId="open-pick-place" icon={<Bot20Regular />} className="flex-1" onClick={() => useUi.getState().setPickPlaceOpen(true)}>
            取って置く工程を作る
          </Btn>
        ) : (
          <Btn testId="add-return" icon={<ArrowUndo20Regular />} className="flex-1" onClick={() => addReturnAction(action.id)}>
            戻りの工程を足す
          </Btn>
        )}
        <IconBtn testId="delete-action" kind="plain" label="この工程を削除" onClick={() => deleteAction(action.id)}>
          <Delete20Regular />
        </IconBtn>
      </div>
    </Dock>
  );
}

/** 工程を選んでいないとき：選んだ部品と、その工程。部品も無ければ、動かせる設備の一覧。 */
function PartSteps() {
  const { right } = useDock();
  const selection = useUi((s) => s.selection);
  const nodes = useDocument((s) => s.doc.nodes);
  const actions = useDocument((s) => s.doc.scenario.actions);
  const points = useDocument((s) => s.doc.scenario.points);
  const node = selection.length === 1 ? nodes.find((n) => n.id === selection[0]) : undefined;
  const row = (key: string, no: ReactNode, name: string, note: ReactNode, onClick: () => void) => (
    <li key={key}>
      <button type="button" onClick={onClick} className="focus-ring tactile control-height control-radius flex w-full items-center gap-2 border border-control-border bg-work-surface px-2.5 text-left text-ui text-text hover:bg-control-hover">
        {no}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="num shrink-0 text-note text-text-3">{note}</span>
      </button>
    </li>
  );

  if (!node) {
    const movers = nodes.filter((n) => isRobot(n) || KIND_INFO[n.kind].directions || actions.some((a) => a.nodeId === n.id));
    return (
      <Dock side="right" width={right} label="工程の設定" testId="right-panel">
        <PanelHead title="動きを作る" sub="動かす部品を選ぶか、下の表の工程を選びます。">
          {closePanel}
        </PanelHead>
        <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
          <Sec>
            <Field label="動かす部品（3Dでクリックしても選べます）">
              <SelectMenu ariaLabel="動かす部品" testId="pick-part" value="" placeholder="部品を選ぶ…" options={nodes.map((n) => ({ value: n.id, label: n.name }))} onChange={(v) => useUi.getState().select([v])} />
            </Field>
          </Sec>
          {movers.length ? (
            <Sec title="動く設備">
              <ul className="flex flex-col gap-1.5">
                {movers.map((n) => {
                  const count = actions.filter((a) => a.nodeId === n.id).length;
                  return row(n.id, null, n.name, count ? `${count} 工程` : '動きなし', () => useUi.getState().select([n.id]));
                })}
              </ul>
            </Sec>
          ) : null}
        </div>
      </Dock>
    );
  }

  const steps = actions.map((a, i) => ({ a, no: i + 1 })).filter(({ a }) => a.nodeId === node.id || (a.type !== 'wait' && a.carry.includes(node.id)));
  return (
    <Dock side="right" width={right} label="工程の設定" testId="right-panel">
      <div className="flex shrink-0 items-center gap-2 px-4 pt-3.5">
        <Btn testId="make-motion" kind="primary" icon={<Flow20Regular />} className="flex-1" title={KIND_INFO[node.kind].motionNote} onClick={() => addAction(node.id)}>
          この部品の動きを作る
        </Btn>
        {closePanel}
      </div>
      <PanelHead title={node.name} sub={KIND_INFO[node.kind].label} />
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
        <Sec title="この部品の工程">
          {steps.length ? (
            <ul className="flex flex-col gap-1.5">
              {steps.map(({ a, no }) =>
                row(a.id, <span className="num shrink-0 text-note text-text-3">{no}</span>, a.name, a.nodeId === node.id ? (a.type === 'point' ? (points.find((p) => p.id === a.pointId)?.name ?? '') : `${fmt(a.distance)} ${a.type === 'rotary' ? '°' : 'mm'}`) : '運ばれる', () => selectStep(a)),
              )}
            </ul>
          ) : (
            <p className={helpClass}>まだありません。{KIND_INFO[node.kind].motionNote}。</p>
          )}
        </Sec>
        {isRobot(node) ? <RobotPoints key={node.id} robot={node} /> : null}
      </div>
      {isRobot(node) ? (
        <div className="flex shrink-0 flex-col border-t border-line px-4 py-3.5">
          <Btn testId="open-pick-place" icon={<Bot20Regular />} onClick={() => useUi.getState().setPickPlaceOpen(true)}>
            取って置く工程を作る
          </Btn>
        </div>
      ) : null}
    </Dock>
  );
}

export function ActionPanel() {
  const open = useUi((s) => s.rightOpen);
  const picking = useUi((s) => s.pickPlaceOpen);
  const selectedActionId = useUi((s) => s.selectedActionId);
  const action = useDocument((s) => s.doc.scenario.actions.find((a) => a.id === selectedActionId));
  if (!open)
    return (
      <Btn testId="open-right-panel" icon={<PanelRightExpand20Regular />} title="工程の設定を出す（]）" className="fixed right-3 top-[72px] z-20 shadow-(--shadow)" onClick={() => useUi.getState().setRightOpen(true)}>
        設定
      </Btn>
    );
  if (picking) return <PickPlacePanel />;
  return action ? <ActionEditor key={action.id} action={action} /> : <PartSteps />;
}
