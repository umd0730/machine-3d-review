// 動画マニュアルのズーム・座標変換・カーソル補間の純関数群。
import { STAGE_H, STAGE_W, type CameraZoom, type ManualCue, type ManualStageApi, type ManualStep, type StageRect, type TargetSpec } from './types';

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
export const easeOutQuart = (x: number) => 1 - Math.pow(1 - x, 4);
export const easeOutBack = (x: number) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2);
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export const IDENTITY_ZOOM: CameraZoom = { z: 1, tx: 0, ty: 0 };
const ZOOM_TRANSITION = 0.48;

export function toStageRect(x: number, y: number, w: number, h: number): StageRect {
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}

export function resolveTargetRect(target: TargetSpec, stage: ManualStageApi | null): StageRect | null {
  if (target.kind === 'point') {
    const w = target.w ?? 0;
    const h = target.h ?? 0;
    return { x: target.x - w / 2, y: target.y - h / 2, w, h, cx: target.x, cy: target.y };
  }
  if (!stage) return null;
  if (target.kind === 'selector') {
    const r = stage.rectOf(target.selector, target.text);
    if (!r) return null;
    const pad = target.pad ?? 0;
    return toStageRect(r[0] - pad, r[1] - pad, r[2] + pad * 2, r[3] + pad * 2);
  }
  if (target.local) {
    const p = stage.project3D(target.nodeId, target.local);
    if (!p) return null;
    const rad = target.radius ?? 36;
    return toStageRect(p[0] - rad, p[1] - rad, rad * 2, rad * 2);
  }
  const box = stage.partScreenRect(target.nodeId);
  if (box) return toStageRect(box[0], box[1], box[2], box[3]);
  const center = stage.project3D(target.nodeId);
  if (!center) return null;
  const rad = target.radius ?? 44;
  return toStageRect(center[0] - rad, center[1] - rad, rad * 2, rad * 2);
}

/** 注目座標を中心に倍率 z でズームし、ステージ外（黒帯）が見えないよう平行移動をクランプする。 */
export function fitZoomRect(z: number, cx: number, cy: number): CameraZoom {
  const safeZ = Math.max(1, z);
  const tx = Math.min(0, Math.max(STAGE_W * (1 - safeZ), STAGE_W / 2 - cx * safeZ));
  const ty = Math.min(0, Math.max(STAGE_H * (1 - safeZ), STAGE_H / 2 - cy * safeZ));
  return { z: safeZ, tx, ty };
}

export function computeCameraZoom(
  t: number,
  cues: readonly ManualCue[],
  resolve: (target: TargetSpec) => StageRect | null,
  reducedMotion = false,
): CameraZoom {
  if (reducedMotion) return IDENTITY_ZOOM;
  const idx = cues.findIndex((c) => t >= c.from && t < c.to);
  if (idx < 0) return IDENTITY_ZOOM;
  const active = cues[idx];
  if (!active.zoom) return IDENTITY_ZOOM;

  const targetRect = resolve(active.zoom.focus);
  if (!targetRect) return IDENTITY_ZOOM;

  const goal = fitZoomRect(active.zoom.scale, targetRect.cx, targetRect.cy);
  const prevCue = idx > 0 ? cues[idx - 1] : null;
  const nextCue = idx < cues.length - 1 ? cues[idx + 1] : null;

  // 直前キューもズームしていた場合は 1.0× に戻さず直接パンする
  let startZoom = IDENTITY_ZOOM;
  if (prevCue?.zoom) {
    const prevRect = resolve(prevCue.zoom.focus);
    if (prevRect) startZoom = fitZoomRect(prevCue.zoom.scale, prevRect.cx, prevRect.cy);
  }

  const dur = Math.max(0.05, active.to - active.from);
  const enter = easeInOutCubic(clamp((t - active.from) / Math.min(ZOOM_TRANSITION, dur * 0.45)));
  const cur: CameraZoom = {
    z: mix(startZoom.z, goal.z, enter),
    tx: mix(startZoom.tx, goal.tx, enter),
    ty: mix(startZoom.ty, goal.ty, enter),
  };

  if (nextCue?.zoom) return cur;

  const exit = easeInOutCubic(clamp((active.to - t) / Math.min(ZOOM_TRANSITION, dur * 0.35)));
  return {
    z: mix(1, cur.z, exit),
    tx: mix(0, cur.tx, exit),
    ty: mix(0, cur.ty, exit),
  };
}

export function toOverlayRect(rect: StageRect, zoom: CameraZoom): StageRect {
  return toStageRect(zoom.tx + rect.x * zoom.z, zoom.ty + rect.y * zoom.z, rect.w * zoom.z, rect.h * zoom.z);
}

export function activeStepIndex(steps: readonly ManualStep[], t: number): number {
  let idx = 0;
  for (let i = 0; i < steps.length; i++) {
    if (t >= steps[i].at - 1e-4) idx = i;
  }
  return idx;
}

export function activeCueAt(cues: readonly ManualCue[], t: number): ManualCue | null {
  return cues.find((c) => t >= c.from && t < c.to) ?? cues[cues.length - 1] ?? null;
}

export interface CursorState {
  x: number;
  y: number;
  pressed: boolean;
  ripple: number | null; // 0..1 の波紋進行度
  rippleX: number;
  rippleY: number;
}

/** 64×64 カーソル全体が 1280×720 ステージ内に収まるよう座標をクランプする。 */
export function clampCursorPoint(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.min(STAGE_W - 56, Math.max(18, x)),
    y: Math.min(STAGE_H - 60, Math.max(14, y)),
  };
}

function finalizeCursor(raw: CursorState): CursorState {
  const c = clampCursorPoint(raw.x, raw.y);
  return {
    ...raw,
    x: c.x,
    y: c.y,
    rippleX: Math.min(STAGE_W - 28, Math.max(28, raw.rippleX)),
    rippleY: Math.min(STAGE_H - 28, Math.max(28, raw.rippleY)),
  };
}

/** 現在のキューと直前キューの終端から、カーソル位置とクリック波紋を求める。 */
export function computeCursorState(
  t: number,
  cues: readonly ManualCue[],
  resolve: (target: TargetSpec) => StageRect | null,
  zoom: CameraZoom,
): CursorState | null {
  const cueIdx = cues.findIndex((c) => t >= c.from && t < c.to);
  if (cueIdx < 0) return null;
  const cue = cues[cueIdx];
  const prev = cueIdx > 0 ? cues[cueIdx - 1] : null;

  const rectToCursorPt = (spec: TargetSpec) => {
    const r = resolve(spec);
    if (!r) return null;
    const ov = toOverlayRect(r, zoom);
    // 要素の文字を隠さないよう、ボタン等はやや右下寄りを指す
    return {
      x: ov.w > 12 ? ov.x + ov.w * 0.7 : ov.cx,
      y: ov.h > 12 ? ov.y + ov.h * 0.7 : ov.cy,
    };
  };

  if (cue.dragTrail) {
    const fromPt = rectToCursorPt(cue.dragTrail.from);
    const toPt = rectToCursorPt(cue.dragTrail.to);
    if (!fromPt || !toPt) return null;
    const moveEnd = cue.from + Math.min(0.46, Math.max(0.24, (cue.to - cue.from) * 0.2));
    const dragEnd = Math.max(moveEnd + 0.4, cue.to - 0.45);
    if (t < moveEnd) {
      const startPt = (prev?.cursor && rectToCursorPt(prev.cursor.to)) || { x: STAGE_W * 0.5, y: STAGE_H * 0.5 };
      const k = easeInOutCubic(clamp((t - cue.from) / Math.max(0.05, moveEnd - cue.from)));
      return finalizeCursor({ x: mix(startPt.x, fromPt.x, k), y: mix(startPt.y, fromPt.y, k), pressed: false, ripple: null, rippleX: 0, rippleY: 0 });
    }
    const k = easeInOutCubic(clamp((t - moveEnd) / Math.max(0.1, dragEnd - moveEnd)));
    const pressed = t >= moveEnd && t <= dragEnd;
    const ripple = t >= moveEnd && t < moveEnd + 0.45 ? (t - moveEnd) / 0.45 : null;
    return finalizeCursor({ x: mix(fromPt.x, toPt.x, k), y: mix(fromPt.y, toPt.y, k), pressed, ripple, rippleX: fromPt.x, rippleY: fromPt.y });
  }

  if (!cue.cursor) return null;
  const toPt = rectToCursorPt(cue.cursor.to);
  if (!toPt) return null;
  const startPt =
    (prev?.dragTrail && rectToCursorPt(prev.dragTrail.to)) ||
    (prev?.cursor && rectToCursorPt(prev.cursor.to)) ||
    { x: Math.max(80, Math.min(STAGE_W - 80, toPt.x - 140)), y: Math.max(80, Math.min(STAGE_H - 80, toPt.y + 70)) };
  const arriveAt = cue.cursor.clickAt ?? Math.min(cue.to - 0.3, cue.from + 0.55);
  // 人間の目で追える自然な速度（0.36〜0.56s）で移動し、クリック前に十分な静止ホバーを確保する
  const moveDur = clamp((arriveAt - cue.from) * 0.45, 0.36, 0.56);
  const k = easeInOutCubic(clamp((t - cue.from) / moveDur));
  const x = mix(startPt.x, toPt.x, k);
  const y = mix(startPt.y, toPt.y, k);
  const pressDur = cue.cursor.pressDuration ?? 0.2;
  const pressed = cue.cursor.clickAt !== undefined && t >= cue.cursor.clickAt && t < cue.cursor.clickAt + pressDur;
  const ripple =
    cue.cursor.clickAt !== undefined && t >= cue.cursor.clickAt && t < cue.cursor.clickAt + 0.45
      ? (t - cue.cursor.clickAt) / 0.45
      : null;
  return finalizeCursor({ x, y, pressed, ripple, rippleX: toPt.x, rippleY: toPt.y });
}

export function formatTimeSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec + 0.01));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
