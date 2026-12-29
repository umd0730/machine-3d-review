// 画面の割り付け。端に固定したパネルの寸法と、3D ビュー上に重ねる箱（指摘の登録フォームなど）の位置を決める。

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const HEADER_H = 60;
export const PLAYBAR_H = 56;
export const PART_LIST_W = 264;
export const DETAIL_W = 320;
export const REVIEW_LIST_W = 380;
/** これより幅が狭い画面では、パネルを詰めて文字の一部を省く。 */
export const NARROW_W = 1300;

/** 3D ビュー単体時の既定安全余白（px）。 */
export const VIEW_INSETS: Insets = { top: 60, right: 96, bottom: 56, left: 12 };

/** パネルの出し方を決める、画面の状態。 */
export interface DockState {
  mode: 'model' | 'motion' | 'review' | 'compare';
  leftOpen: boolean;
  rightOpen: boolean;
  modelPanel: 'tree' | 'add' | 'cad';
  aiOpen: boolean;
  presentation: boolean;
  /** 部品も工程もない装置 */
  empty: boolean;
  /** ロボットの登録位置へ動かす工程を編集中 */
  teaching: boolean;
  width: number;
  height: number;
}

/** 画面の端に固定したパネルが占める幅・高さ。どの部品もこの値で配置する。 */
export function dockInsets(s: DockState): Insets {
  const narrow = s.width < NARROW_W;
  if (s.presentation) return { top: 0, right: 0, bottom: 0, left: 0 };
  if (s.mode === 'compare') return { top: HEADER_H, right: 0, bottom: PLAYBAR_H, left: narrow ? 190 : 230 };
  if (s.aiOpen) return { top: HEADER_H, right: narrow ? 440 : 480, bottom: s.empty ? 0 : PLAYBAR_H, left: 0 };
  if (s.mode === 'motion') {
    // 低い画面でも3Dの高さを残す。登録位置の工程では、位置の一覧と見比べられるよう広げる
    const table = Math.min(s.teaching ? 332 : narrow ? 288 : 292, Math.round((s.height - HEADER_H) * 0.5));
    return { top: HEADER_H, right: s.rightOpen ? DETAIL_W : 0, bottom: s.leftOpen ? table : PLAYBAR_H, left: 0 };
  }
  if (s.mode === 'review') return { top: HEADER_H, right: s.rightOpen ? (narrow ? 340 : REVIEW_LIST_W) : 0, bottom: PLAYBAR_H, left: 0 };
  if (s.empty) return { top: HEADER_H, right: 0, bottom: 0, left: s.leftOpen ? PART_LIST_W : 0 };
  const cad = s.modelPanel === 'cad';
  return {
    top: HEADER_H,
    left: !s.leftOpen ? 0 : cad ? (narrow ? 380 : 440) : PART_LIST_W,
    right: !cad && s.rightOpen ? DETAIL_W : 0,
    bottom: PLAYBAR_H,
  };
}

/** パネルと、その内側に浮かべたツール・視点ボタンを避けた、3Dを見せる範囲の余白。 */
export function computeSafeInsets(s: DockState): Insets {
  if (s.presentation) return { top: 20, right: 20, bottom: 92, left: 20 };
  const d = dockInsets(s);
  const tools = s.mode === 'model' && !s.aiOpen && !s.empty;
  return { top: d.top + (tools ? 60 : 12), right: d.right + 12, bottom: d.bottom + 12, left: d.left + 12 };
}

/** パネルを除いた作業領域の中央に装置を映すための、投影のずらし方（camera.setViewOffset の引数）。 */
export function computeViewOffset(width: number, height: number, { left, right, top, bottom }: Insets) {
  const available = Math.min(width - left - right, height - top - bottom);
  // 全体表示の装置が占める高さ（画面の約76%）を基準に縮尺を調整する。
  const scale = Math.max(0.4, Math.min(1, available / (height * 0.76)));
  return {
    fullWidth: width * scale,
    fullHeight: height * scale,
    x: (width * (scale - 1) + right - left) / 2,
    y: (height * (scale - 1) + bottom - top) / 2 + height * scale * 0.05,
  };
}

/** 右下の視点ボタンの範囲。 */
export function computeViewButtonsAvoidRect(dock: Insets, width: number, height: number): Rect[] {
  return [{ x: width - dock.right - 12 - 74, y: height - dock.bottom - 12 - 42, width: 74, height: 42 }];
}

const hits = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * ピン位置 (x, y) の近くに w×h の箱を置く位置を決める。
 * 右下→右上→左下→左上の順に、ピンや障害物（視点ピル等）を隠さず安全領域に収まる位置を探し、
 * どれも収まらなければ安全領域内へ押し込む。
 */
export function placeNear(
  x: number,
  y: number,
  w: number,
  h: number,
  vw: number,
  vh: number,
  insets: Insets = VIEW_INSETS,
  avoidRects: Rect[] = [],
) {
  const gap = 14;
  const minX = insets.left;
  const minY = insets.top;
  const maxX = vw - insets.right - w;
  const maxY = vh - insets.bottom - h;
  const fits = (cx: number, cy: number) =>
    cx >= minX &&
    cx <= maxX &&
    cy >= minY &&
    cy <= maxY &&
    !avoidRects.some((r) => hits({ x: cx, y: cy, width: w, height: h }, r));

  const candidates: [number, number][] = [
    [x + gap, y + gap],
    [x + gap, y - gap - h],
    [x - gap - w, y + gap],
    [x - gap - w, y - gap - h],
  ];
  for (const [cx, cy] of candidates) {
    if (fits(cx, cy)) return { x: cx, y: cy };
  }
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  let fx = clamp(x + gap <= maxX ? x + gap : x - gap - w, minX, maxX);
  let fy = clamp(y + gap <= maxY ? y + gap : y - gap - h, minY, maxY);
  // フォールバック位置が視点ボタン群などに重なる場合は下方向または左方向へ退避する
  for (const r of avoidRects) {
    if (hits({ x: fx, y: fy, width: w, height: h }, r)) {
      const belowY = r.y + r.height + 8;
      if (belowY <= maxY) fy = belowY;
      else fx = clamp(r.x - w - 8, minX, maxX);
    }
  }
  return { x: fx, y: fy };
}
