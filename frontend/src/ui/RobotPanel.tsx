// ロボットの登録位置の一覧と編集、「取って置く」工程の作成、登録位置へ動かす工程の設定。
import { Tooltip } from '@fluentui/react-components';
import { Add16Regular, ArrowForward16Regular, Delete16Regular, Dismiss20Regular, Warning16Filled } from '@fluentui/react-icons';
import { useMemo, useState } from 'react';
import { actionsAt, addPoint, addPointAction, addPointForAction, alignPoint, createPickPlace, deletePoint, setPath, updatePoint, type PickPlaceForm } from '../app/robotCommands';
import { updateAction } from '../app/commands';
import { isCarriable, isRobot, type Robot } from '../domain/linkage';
import { pointPose, poseProblem } from '../domain/robot';
import { descendantIds } from '../domain/tree';
import type { Action, PathType, RobotPoint, SceneNode, Vec3 } from '../domain/types';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { useDock } from '../viewport/dock';
import { NumberField, Vec3Field } from './fields';
import { Btn, Dock, Field, helpClass, IconBtn, inputClass, PanelHead, Sec } from './kit';
import { Note } from './Note';
import { SelectMenu, SlidingTabs } from './primitives';

const NEW = '__new';

const useActions = () => useDocument((s) => s.doc.scenario.actions);
function usePoints(robotId: string | null | undefined): RobotPoint[] {
  const points = useDocument((s) => s.doc.scenario.points);
  return useMemo(() => points.filter((p) => p.nodeId === robotId), [points, robotId]);
}

/** つかむ・置く相手に選べる部品（ロボット自身と、その先に付いた部品・親を除く）。 */
function usePartners(robot: Robot): SceneNode[] {
  const nodes = useDocument((s) => s.doc.nodes);
  return useMemo(() => {
    const own = new Set([robot.id, ...descendantIds(nodes, robot.id)]);
    return nodes.filter((n) => !own.has(n.id));
  }, [nodes, robot.id]);
}

function PoseFields({ point, robot, disabled }: { point: RobotPoint; robot: Robot; disabled?: boolean }) {
  return (
    <>
      <Vec3Field label="手先の位置（ロボット基準）" unit="mm" step={5} disabled={disabled} testId="point-pos" value={point.position} onCommit={(v: Vec3) => updatePoint(point.id, '登録位置を変更', (p) => void (p.position = v), 'point-pos')} />
      {robot.kind === 'scaraRobot' ? (
        <NumberField label="手先の向き（Zまわり）" unit="°" step={15} disabled={disabled} value={point.rotation[2]} onCommit={(v) => updatePoint(point.id, '登録位置の向きを変更', (p) => void (p.rotation = [0, 0, v]), 'point-rot')} />
      ) : (
        <Vec3Field label="手先の向き（0は真下）" unit="°" step={15} disabled={disabled} testId="point-rot" value={point.rotation} onCommit={(v: Vec3) => updatePoint(point.id, '登録位置の向きを変更', (p) => void (p.rotation = v), 'point-rot')} />
      )}
    </>
  );
}

function PointEditor({ point, robot, shared }: { point: RobotPoint; robot: Robot; shared: number }) {
  const parts = usePartners(robot);
  return (
    <div className="flex flex-col gap-2.5 px-2.5 pb-3 pt-0.5" data-testid="point-editor">
      <Field label="名前">
        <input
          value={point.name}
          aria-label="登録位置の名前"
          onChange={(e) => updatePoint(point.id, '登録位置の名前を変更', (p) => void (p.name = e.target.value), 'point-name')}
          onKeyDown={(e) => e.stopPropagation()}
          className={inputClass}
        />
      </Field>
      <PoseFields point={point} robot={robot} disabled={robot.locked} />
      <SelectMenu
        testId="point-align"
        ariaLabel="部品をつかむ位置に合わせる"
        value=""
        disabled={robot.locked}
        placeholder="部品をつかむ位置に合わせる…"
        options={parts.filter((n) => isCarriable(n.kind)).map((n) => ({ value: n.id, label: n.name }))}
        onChange={(v) => v && alignPoint(point.id, v)}
      />
      <p className={helpClass}>3Dの矢印でも動かせます（W 位置・E 向き）。</p>
      {shared > 1 ? <p className="text-[12px] text-warn">使っている {shared} 工程がすべて変わります。</p> : null}
    </div>
  );
}

/**
 * 登録した位置の一覧。選んだ位置は、その場で直せる。
 * 工程の設定では「動かす先」の選択、ロボットだけを選んでいるときは位置の確認・編集に使う。
 */
export function PointList({ robot, chosen, onChoose, onAdd }: { robot: Robot; chosen: string | null; onChoose: (id: string) => void; onAdd: () => void }) {
  const points = usePoints(robot.id);
  const actions = useActions();
  const forAction = useUi((s) => !!s.selectedActionId);
  return (
    <div data-manual="robot-pick-place">
    <Sec title={forAction ? '動かす先' : '登録した位置'} aside={points.length ? <span className="num text-[12px] text-text-3">登録した位置 {points.length}</span> : undefined} testId="robot-points">
      <div role={forAction ? 'radiogroup' : undefined} aria-label="登録した位置" className="flex flex-col gap-1.5">
        {points.map((p) => {
          const on = p.id === chosen;
          const problem = poseProblem(robot, pointPose(p));
          const used = actionsAt(actions, p.id).length;
          return (
            <div key={p.id} className={`rounded-lg border ${on ? 'border-accent-line bg-accent-soft' : 'border-line-2 bg-panel-2'}`}>
              <div className="flex h-[38px] items-center gap-1 pr-1.5">
                <button
                  type="button"
                  {...(forAction ? { role: 'radio', 'aria-checked': on } : { 'aria-expanded': on })}
                  data-testid={`point-${p.id}`}
                  title={forAction ? 'この位置へ動かす' : 'クリックして3Dで動かす'}
                  onClick={() => onChoose(p.id)}
                  className="focus-ring flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left text-[13px] text-text"
                >
                  <span aria-hidden className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border-2 ${on ? 'border-accent' : 'border-line-2'}`}>
                    {on ? <span className="h-2 w-2 rounded-full bg-accent" /> : null}
                  </span>
                  <span className={`min-w-0 flex-1 truncate ${on ? 'font-semibold' : ''}`}>{p.name}</span>
                  {used ? <span className="num shrink-0 text-[12px] text-text-3">{used} 工程</span> : null}
                </button>
                {problem ? (
                  <Tooltip content={problem} relationship="label">
                    <Warning16Filled className="shrink-0 text-warn" />
                  </Tooltip>
                ) : null}
                {forAction ? null : (
                  <IconBtn small label={`「${p.name}」へ動かす工程を追加`} tip="この位置へ動かす工程を追加" testId="point-to-action" onClick={() => addPointAction(p.id)}>
                    <ArrowForward16Regular />
                  </IconBtn>
                )}
                {on || !forAction ? (
                  <IconBtn small label={`「${p.name}」を削除`} tip="この位置を削除" disabled={robot.locked} onClick={() => void deletePoint(p.id)}>
                    <Delete16Regular />
                  </IconBtn>
                ) : null}
              </div>
              {on ? <PointEditor point={p} robot={robot} shared={used} /> : null}
            </div>
          );
        })}
        {points.length ? null : <p className={helpClass}>手先を3Dで動かして位置を登録すると、工程では行き先を選ぶだけで動かせます。</p>}
        <button
          type="button"
          data-testid="add-point"
          disabled={robot.locked}
          onClick={onAdd}
          className="focus-ring tactile flex h-[38px] items-center gap-2 rounded-lg border border-dashed border-line-2 px-2.5 text-left text-[13px] text-text-2 hover:bg-panel-3 hover:text-text disabled:pointer-events-none disabled:opacity-40"
        >
          <Add16Regular />
          いまの手先の位置を登録
        </button>
        {robot.locked ? <p className="text-[12px] text-warn">ロボットがロック中のため、位置は変えられません。</p> : null}
      </div>
    </Sec>
    </div>
  );
}

/** 工程を選んでいないときの、ロボットの登録位置。 */
export function RobotPoints({ robot }: { robot: Robot }) {
  const teachId = useUi((s) => s.teachPointId);
  return <PointList robot={robot} chosen={teachId} onChoose={(id) => !robot.locked && useUi.getState().setTeachPoint(id === teachId ? null : id)} onAdd={() => addPoint(robot.id)} />;
}

const STEPS = ['ワークの上へ', '下降', 'つかむ（吸着）', '持ち上げ', '置く位置の上へ', '下降', '放す', '退避'];

/** 「ロボットで取って置く」の入力。 */
export function PickPlacePanel() {
  const nodes = useDocument((s) => s.doc.nodes);
  const selection = useUi((s) => s.selection);
  const robots = useMemo(() => nodes.filter(isRobot), [nodes]);
  const [chosen, setChosen] = useState(() => robots.find((x) => selection.includes(x.id))?.id ?? robots[0]?.id);
  const { right } = useDock();
  const robot = robots.find((x) => x.id === chosen) ?? robots[0];
  const close = () => useUi.getState().setPickPlaceOpen(false);
  return (
    <Dock side="right" width={right} label="ロボットで取って置く" testId="right-panel">
      <div data-manual="robot-pick-place" className="flex min-h-0 flex-1 flex-col">
      <PanelHead title="ロボットで取って置く" sub="取る・置く・戻る工程をまとめて作ります">
        <IconBtn label="閉じる" onClick={close}>
          <Dismiss20Regular />
        </IconBtn>
      </PanelHead>
      {robot ? <PickPlace key={robot.id} robot={robot} robots={robots} onRobot={setChosen} /> : <p className="px-4 py-3 text-[13px] text-text-2">ロボットがありません。「モデル作成」でロボットを追加してください。</p>}
      </div>
    </Dock>
  );
}

function PickPlace({ robot, robots, onRobot }: { robot: Robot; robots: Robot[]; onRobot: (id: string) => void }) {
  const points = usePoints(robot.id);
  const parts = usePartners(robot);
  const nodes = useDocument((s) => s.doc.nodes);
  const [form, setForm] = useState<Omit<PickPlaceForm, 'robotId'>>({ workId: '', pick: '', place: '', lift: 100, speed: 500, slowSpeed: 200 });
  const [error, setError] = useState<string | null>(null);
  const put = (v: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...v }));
    setError(null);
  };
  const work = parts.some((n) => n.id === form.workId) ? form.workId : '';
  const inWork = useMemo(() => new Set(work ? [work, ...descendantIds(nodes, work)] : []), [nodes, work]);
  const known = points.map((p) => ({ value: p.id, label: p.name }));
  const places = [...known, ...parts.filter((n) => !inWork.has(n.id)).map((n) => ({ value: `part:${n.id}`, label: `「${n.name}」の上` }))];
  const pick = known.some((o) => o.value === form.pick) ? form.pick : '';
  const place = places.some((o) => o.value === form.place) ? form.place : '';
  return (
    <>
      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto">
        <Sec className="flex flex-col gap-2.5">
          <Field label="ロボット">
            <SelectMenu testId="pp-robot" ariaLabel="ロボット" value={robot.id} options={robots.map((n) => ({ value: n.id, label: n.name }))} onChange={onRobot} />
          </Field>
          <Field label="運ぶワーク">
            <SelectMenu testId="pp-work" ariaLabel="運ぶワーク" value={work} placeholder="部品を選ぶ…" options={parts.filter((n) => isCarriable(n.kind)).map((n) => ({ value: n.id, label: n.name }))} onChange={(v) => put({ workId: v })} />
          </Field>
          <Field label="取る位置">
            <SelectMenu testId="pp-pick" ariaLabel="取る位置" value={pick || NEW} options={[{ value: NEW, label: 'ワークの真上から（自動）' }, ...known]} onChange={(v) => put({ pick: v === NEW ? '' : v })} />
          </Field>
          <Field label="置く位置">
            <SelectMenu testId="pp-place" ariaLabel="置く位置" value={place} placeholder="置き先の部品か登録位置を選ぶ…" options={places} onChange={(v) => put({ place: v })} />
          </Field>
        </Sec>
        <Sec className="flex flex-col gap-2.5">
          <NumberField label="持ち上げる高さ" unit="mm" min={0} step={10} digits={0} value={form.lift} onCommit={(v) => put({ lift: v })} />
          <div className="grid grid-cols-2 gap-2.5">
            <NumberField label="移動の速度" unit="mm/s" min={1} step={50} digits={0} value={form.speed} onCommit={(v) => put({ speed: v })} />
            <NumberField label="下降・上昇の速度" unit="mm/s" min={1} step={10} digits={0} value={form.slowSpeed} onCommit={(v) => put({ slowSpeed: v })} />
          </div>
        </Sec>
        <Sec title="作られる工程">
          <ol className="num list-decimal columns-2 pl-5 text-[12px] leading-[1.9] text-text-3">
            {STEPS.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ol>
        </Sec>
      </div>
      <div className="flex shrink-0 flex-col gap-2 border-t border-line px-4 py-3.5">
        {error ? <Note>{error}</Note> : null}
        {work && place ? null : <p className={helpClass}>運ぶワークと置く位置を選ぶと、工程を作れます。</p>}
        <div className="flex gap-2">
          <Btn onClick={() => useUi.getState().setPickPlaceOpen(false)}>やめる</Btn>
          <Btn
            kind="primary"
            testId="pp-create"
            className="flex-1"
            disabled={!work || !place}
            onClick={() => {
              const problem = createPickPlace({ ...form, robotId: robot.id, workId: work, pick, place });
              if (problem) setError(problem);
            }}
          >
            工程を作る
          </Btn>
        </div>
      </div>
    </>
  );
}

/** 工程の設定のうち、登録位置へ動かす場合の項目。 */
export function PointMotionSection({ action, distance, problem }: { action: Action; distance: number | null; problem: string | null }) {
  const robot = useDocument((s) => s.doc.nodes.find((n) => n.id === action.nodeId));
  const set = (label: string, fn: (a: Action) => void, key?: string) => updateAction(action.id, label, fn, key ? `${key}:${action.id}` : undefined);
  return (
    <div data-manual="robot-pick-place">
      {robot && isRobot(robot) ? <PointList robot={robot} chosen={action.pointId} onChoose={(id) => id !== action.pointId && set('動かす先を変更', (a) => void (a.pointId = id))} onAdd={() => addPointForAction(action)} /> : null}
      <Sec testId="point-motion" className="flex flex-col gap-2.5">
        <Field label="動き方">
          <SlidingTabs<PathType>
            role="radiogroup"
            ariaLabel="動き方"
            size="sm"
            fullWidth
            value={action.path}
            onChange={(v) => setPath(action.id, v)}
            items={[
              { value: 'joint', label: '関節（回り込む）', testId: 'path-joint' },
              { value: 'line', label: '直線', testId: 'path-line' },
            ]}
          />
        </Field>
        <div className="grid grid-cols-2 gap-2.5">
          <NumberField label="手前で止める" unit="mm" min={0} step={10} value={action.approach} testId="action-approach" onCommit={(v) => set('手前で止める距離を変更', (a) => void (a.approach = v), 'approach')} />
          <NumberField label="手先の速度" unit="mm/s" min={0.001} step={10} digits={0} value={action.speed} testId="action-speed" onCommit={(v) => set('速度を変更', (a) => void (a.speed = v), 'speed')} />
        </div>
        <p className="num text-[12px] text-text-3">手先の移動量 {distance === null ? '—' : `${distance.toFixed(0)} mm`}</p>
        {problem ? <Note>{problem}</Note> : null}
      </Sec>
    </div>
  );
}
