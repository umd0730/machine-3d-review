// 3D 表示・再生の操作と、撮影・干渉確認のツール。
import { restoreReview, seek } from '../../app/commands';
import type { Interference } from '../../domain/interference';
import { useDocument } from '../../store/documentStore';
import { useUi } from '../../store/uiStore';
import { captureApi } from '../../viewport/capture';
import { cameraApi } from '../../viewport/controllers';
import { checkInterferences, yieldToUi } from '../../viewport/interferenceCheck';
import { partsOf, reviewOf } from '../lookup';
import { bool, int, list, num, obj, oneOf, opt, str, vec3 } from '../schema';
import { currentRevision, round, ToolError, viewTool } from '../tool';
import { clampTime } from './read';

const st = () => useDocument.getState();
const VIEWS = ['iso', 'front', 'top', 'right'] as const;
const camera = () => opt(obj({ position: vec3('カメラの位置 mm'), target: vec3('注視点 mm') }, '視点を直接指定する（ワールド座標）。view より優先'));

/** 干渉確認にかける時間の上限。Go 側の応答待ち（60 秒）より十分短くする。 */
const BUDGET_MS = 25_000;
const MAX_PAIRS = 100;
const MAX_SAMPLES = 1000;

export const viewTools = [
  viewTool('view', {
    name: 'set_view',
    title: '3D表示を操作',
    description: '利用者の画面の表示を変える：作業モード、部品の選択、視点、レビュー登録時の視点と時刻の復元。文書は変わらない。画像だけが必要なら、利用者の画面を動かさない capture_screenshot を使う。',
    input: {
      reviewId: opt(str('このレビューを開き、登録時の視点と再生時刻を復元する')),
      mode: opt(oneOf(['model', 'motion', 'review'], '作業モード')),
      selectPartIds: opt(list(str(), '選択する部品の id。空なら選択を外す')),
      view: opt(oneOf(VIEWS, '全体を映す向き。iso=等角、front=正面（手前の −Y 側から）、top=上面、right=右面（+X 側から）')),
      fitPartIds: opt(list(str(), 'この部品に視点を合わせる（向きは変えない）', { minItems: 1 })),
      camera: camera(),
    },
    run: ({ reviewId, mode, selectPartIds, view, fitPartIds, camera }) => {
      // 一部だけ変わらないよう、先にすべて確かめる
      if (reviewId) reviewOf(reviewId);
      if (selectPartIds) partsOf(selectPartIds);
      if (fitPartIds) partsOf(fitPartIds);
      const ui = useUi.getState();
      if (ui.mode === 'compare' && !mode && !reviewId && (selectPartIds || view || fitPartIds || camera)) {
        throw new ToolError('利用者が案の比較画面を見ているため、選択と視点を変えられません。編集画面へ移してよければ mode も指定してください。画像だけなら capture_screenshot を使えます');
      }
      if (reviewId) {
        ui.setMode('review');
        restoreReview(reviewId, false);
      }
      if (mode) ui.setMode(mode);
      if (selectPartIds) ui.select(selectPartIds);
      // 続けて撮影できるよう、移動の途中を作らず即座に切り替える
      if (camera) cameraApi.set(camera, false);
      else if (view) cameraApi.preset(view, false);
      if (fitPartIds) cameraApi.fit(fitPartIds, false);
      const now = useUi.getState();
      return { mode: now.mode, selectedPartIds: now.selection, time: round(now.time), camera: cameraApi.get() };
    },
  }),
  viewTool('view', {
    name: 'set_playback',
    title: '再生を操作',
    description: '利用者の画面の再生時刻・再生と停止・速度・繰り返しを変える。time だけを指定すると、その時刻で止まる。',
    input: { time: opt(num('再生時刻 s', { minimum: 0 })), playing: opt(bool('再生するか')), speed: opt(num('再生速度の倍率', { minimum: 0.1, maximum: 4 })), loop: opt(bool('繰り返すか')) },
    run: ({ time, playing, speed, loop }) => {
      const ui = useUi.getState();
      const { cycleTime } = st().schedule;
      if (playing && cycleTime <= 0) throw new ToolError('再生できる工程がありません');
      if (speed !== undefined) ui.setSpeed(speed);
      if (loop !== undefined) ui.setLoop(loop);
      if (time !== undefined) {
        ui.setPlaying(false);
        seek(time);
      }
      if (playing !== undefined) {
        if (playing && useUi.getState().time >= cycleTime) ui.setTime(0);
        ui.setPlaying(playing);
      }
      const now = useUi.getState();
      return { time: round(now.time), playing: now.playing, speed: now.speed, loop: now.loop, cycleTime: round(cycleTime) };
    },
  }),
  viewTool('read', {
    name: 'capture_screenshot',
    title: '3D表示を撮影',
    description: '指定した時刻と視点の3D画像（PNG）を返す。利用者が見ている視点と再生時刻は変わらない。変更した後の見た目の確認に使う。選択枠・操作パネル・レビューのピンは写らない。',
    input: {
      time: opt(num('再生時刻 s。省くと画面の時刻', { minimum: 0 })),
      view: opt(oneOf(['current', ...VIEWS], '向き（既定 current=今の視点）')),
      partIds: opt(list(str(), 'この部品が収まるように映す。省くと全体', { minItems: 1 })),
      camera: camera(),
      maxWidth: opt(int('画像の幅の上限 px（既定 1280）', { minimum: 200, maximum: 2560 })),
    },
    run: () => null,
    image: async ({ time, view = 'current', partIds, camera, maxWidth = 1280 }) => {
      if (partIds) partsOf(partIds);
      await yieldToUi(); // 直前の変更を3D表示へ反映させる
      const t = clampTime(time ?? useUi.getState().time);
      const { data, mimeType, ...info } = captureApi.capture({ time: t, view: camera ?? view, partIds, maxWidth });
      return { data: { revision: currentRevision(), time: round(t), ...info }, image: { data, mimeType } };
    },
  }),
  viewTool('read', {
    name: 'check_interference',
    title: '干渉を確認',
    description: `表示中の部品どうしのめり込みを、3D表示と同じ形状で調べる。時刻を省くとサイクル全体を step ごとに調べ、干渉した部品の組・時間帯・位置（ワールド座標 mm）を返す。
面が触れているだけの状態は含めない。alwaysOverlapping は調べた全時刻で重なっている組で、取り付け部など意図した重なりのことが多い。step より短い干渉は見落とすことがあるため、際どい時間帯は from・to・step を狭めて調べ直す。`,
    input: {
      partIds: opt(list(str(), 'この部品（子部品は含まない）が関わる組だけを調べる', { minItems: 1 })),
      time: opt(num('この時刻だけを調べる s', { minimum: 0 })),
      from: opt(num('調べ始める時刻 s（既定 0）', { minimum: 0 })),
      to: opt(num('調べ終わる時刻 s（既定はサイクルの終わり）', { minimum: 0 })),
      step: opt(num('調べる間隔 s（既定 0.05）', { minimum: 0.001 })),
      tolerance: opt(num('干渉とみなす重なりの下限 mm（既定 0.5）', { minimum: 0.01, maximum: 100 })),
    },
    run: async ({ partIds, time, from = 0, to, step = 0.05, tolerance = 0.5 }) => {
      if (partIds) partsOf(partIds);
      await yieldToUi();
      const { doc, schedule, poseIndex } = st();
      const revision = currentRevision();
      const [t0, t1] = time !== undefined ? [clampTime(time), clampTime(time)] : [clampTime(from), clampTime(to ?? schedule.cycleTime)];
      if (t1 < t0) throw new ToolError('to は from 以上にしてください');
      if ((t1 - t0) / step > MAX_SAMPLES) throw new ToolError(`調べる時刻が多すぎます（上限 ${MAX_SAMPLES} 回）。範囲を狭めるか step を大きくしてください`);
      const names = new Map(doc.nodes.map((n) => [n.id, n.name]));
      const { unread, ...res } = await checkInterferences({ nodes: doc.nodes, schedule, poseIndex, from: t0, to: t1, step, tolerance, focus: partIds ? new Set(partIds) : undefined, budgetMs: BUDGET_MS });
      const show = (p: Interference) => ({
        parts: [p.a, p.b].map((id) => ({ id, name: names.get(id) })),
        periods: p.periods.map((x) => ({ from: round(x.from), to: round(x.to) })),
        firstTime: round(p.firstTime),
        point: p.point,
      });
      const { moving, always: fixed } = res;
      return {
        revision,
        checked: { from: round(t0), to: round(res.checkedUntil), step, tolerance, samples: res.samples, shownParts: res.shown },
        ...(res.complete ? {} : { incomplete: `時間内に終わらず、${round(res.checkedUntil)} 秒までしか調べていません。partIds か時間の範囲を絞ってください` }),
        ...(unread.length ? { notChecked: `取込CADの形状を読み込めていない部品 ${unread.length} 個は調べていません：${unread.slice(0, 20).map((n) => `${n.name} [${n.id}]`).join('、')}` } : {}),
        interferenceCount: moving.length + fixed.length,
        interferences: moving.slice(0, MAX_PAIRS).map(show),
        alwaysOverlapping: fixed.slice(0, MAX_PAIRS).map(show),
        ...(moving.length > MAX_PAIRS || fixed.length > MAX_PAIRS ? { truncated: `それぞれ先頭の ${MAX_PAIRS} 組だけを返しています` } : {}),
      };
    },
  }),
];
