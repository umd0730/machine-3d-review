// 動画マニュアルのステージ上に重ねる視覚演出（スポットライト・注目枠・矢印・ドラッグ軌跡・カーソル・波紋・カーソル追従吹き出し）。
// 視線を分散させる四隅固定 HUD を廃止し、説明とマウス操作アイコンをカーソル／注目対象の直近に一元化する。
import { useId } from 'react';
import type { CursorState } from '../manual/choreography';
import { STAGE_H, STAGE_W, type CameraZoom, type ManualCue, type ManualStep, type MouseActionKind, type StageRect } from '../manual/types';
import type { ThemeName } from '../store/uiStore';

export interface OverlayFrame {
  zoom: CameraZoom;
  stepIdx: number;
  step: ManualStep | undefined;
  cue: ManualCue | null;
  hi: StageRect | null;
  callout: StageRect | null;
  arrowFrom: StageRect | null;
  arrowTo: StageRect | null;
  trailFrom: StageRect | null;
  trailTo: StageRect | null;
  cursor: CursorState | null;
}

interface Props {
  frame: OverlayFrame;
  theme: ThemeName;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlapArea(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return ix * iy;
}

function clampCard(x: number, y: number, w: number, h: number): { x: number; y: number } {
  return {
    x: Math.min(STAGE_W - w - 14, Math.max(14, x)),
    y: Math.min(STAGE_H - h - 14, Math.max(14, y)),
  };
}

function nearestPointOnBox(px: number, py: number, b: Box): { x: number; y: number } {
  return {
    x: Math.min(b.x + b.w, Math.max(b.x, px)),
    y: Math.min(b.y + b.h, Math.max(b.y, py)),
  };
}

function MiniActionIcon({ kind, dark }: { kind: MouseActionKind; dark: boolean }) {
  const accent = dark ? '#b3f5d5' : '#0d8a6a';
  if (kind === 'type') {
    return (
      <div style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }} aria-hidden>
        <svg width="28" height="24" viewBox="0 0 34 26">
          <rect x="1.5" y="2" width="31" height="22" rx="4.5" fill={dark ? '#18191e' : '#f4f4f6'} stroke={dark ? '#d4d4d8' : '#27272a'} strokeWidth="2.4" />
          <rect x="5.5" y="6.5" width="4" height="3.5" rx="0.8" fill={accent} />
          <rect x="11.5" y="6.5" width="4" height="3.5" rx="0.8" fill={dark ? '#d4d4d8' : '#27272a'} />
          <rect x="17.5" y="6.5" width="4" height="3.5" rx="0.8" fill={accent} />
          <rect x="23.5" y="6.5" width="5" height="3.5" rx="0.8" fill={dark ? '#d4d4d8' : '#27272a'} />
          <rect x="6.5" y="12" width="4" height="3.5" rx="0.8" fill={dark ? '#d4d4d8' : '#27272a'} />
          <rect x="12.5" y="12" width="4" height="3.5" rx="0.8" fill={dark ? '#d4d4d8' : '#27272a'} />
          <rect x="18.5" y="12" width="4" height="3.5" rx="0.8" fill={accent} />
          <rect x="24.5" y="12" width="4" height="3.5" rx="0.8" fill={dark ? '#d4d4d8' : '#27272a'} />
          <rect x="9.5" y="17.5" width="15" height="3" rx="1" fill={dark ? '#d4d4d8' : '#27272a'} />
        </svg>
      </div>
    );
  }
  const leftOn = kind === 'left-click' || kind === 'left-drag';
  const rightOn = kind === 'right-click' || kind === 'right-drag';
  const wheelOn = kind === 'wheel';
  const isDrag = kind === 'left-drag' || kind === 'right-drag';
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }} aria-hidden>
      <svg width="24" height="32" viewBox="0 0 38 52">
        <rect x="2" y="2" width="34" height="48" rx="17" fill={dark ? '#18191e' : '#f4f4f6'} stroke={dark ? '#d4d4d8' : '#27272a'} strokeWidth="3" />
        {leftOn ? <path d="M19 3.5 V22 H3.5 V19 A15.5 15.5 0 0 1 19 3.5 Z" fill={accent} /> : null}
        {rightOn ? <path d="M19 3.5 V22 H34.5 V19 A15.5 15.5 0 0 0 19 3.5 Z" fill={accent} /> : null}
        <line x1="19" y1="3" x2="19" y2="23" stroke={dark ? '#d4d4d8' : '#27272a'} strokeWidth="2.4" />
        <line x1="3" y1="23" x2="35" y2="23" stroke={dark ? '#d4d4d8' : '#27272a'} strokeWidth="2.4" />
        <rect x="16.5" y="10" width="5" height="9" rx="2.5" fill={wheelOn ? accent : dark ? '#0b0b0c' : '#18181b'} />
      </svg>
      {isDrag ? <span style={{ fontSize: 16, fontWeight: 800, color: accent, lineHeight: 1 }}>⇄</span> : null}
    </div>
  );
}

const MOUSE_SHORT: Record<MouseActionKind, string> = {
  'left-click': '左クリック',
  'right-click': '右クリック',
  'left-drag': '左ドラッグ',
  'right-drag': '右ドラッグ',
  wheel: 'ホイール',
  type: '数値・文字を入力',
};

/** ステップラベル文字数から、配置ソルバー用の吹き出し外形を安全側に見積もる。 */
function estimateCardSize(title: string, sub: string, hasMouse: boolean, isDrag: boolean): { w: number; h: number } {
  const titlePx = [...title].length * 22.5;
  const subPx = sub ? [...sub].length * 14.5 : 0;
  const textW = Math.max(titlePx, subPx);
  const iconW = 36 + (hasMouse ? (isDrag ? 46 : 32) : 0);
  const w = Math.min(430, Math.max(185, Math.ceil(iconW + textW + 46)));
  const h = sub ? 68 : 54;
  return { w, h };
}

export function ManualOverlay({ frame, theme }: Props) {
  const uid = useId().replace(/:/g, '');
  const dark = theme === 'dark';
  const accent = dark ? '#b3f5d5' : '#0d8a6a';
  const accentSoft = dark ? 'rgba(179, 245, 213, 0.12)' : 'rgba(13, 138, 106, 0.12)';
  const dim = dark ? 'rgba(7, 8, 11, 0.44)' : 'rgba(15, 23, 42, 0.24)';
  const pillBg = dark ? 'rgba(12, 13, 16, 0.94)' : 'rgba(255, 255, 255, 0.96)';
  const pillText = dark ? '#fafafa' : '#18181b';
  const subText = dark ? '#c8c8cd' : '#45454b';
  const halo = dark ? 'rgba(7, 8, 11, 0.72)' : 'rgba(255, 255, 255, 0.88)';

  const { stepIdx, step, cue, hi, callout, arrowFrom, arrowTo, trailFrom, trailTo, cursor } = frame;

  // 主注目枠は四辺すべてをステージ内 [10..STAGE-10] へ収める
  const hiBox: Box | null = hi
    ? (() => {
        const left = Math.max(10, hi.x - 8);
        const top = Math.max(10, hi.y - 8);
        const right = Math.min(STAGE_W - 10, hi.x + hi.w + 8);
        const bottom = Math.min(STAGE_H - 10, hi.y + hi.h + 8);
        const w = Math.max(24, right - left);
        const h = Math.max(24, bottom - top);
        return {
          x: Math.min(left, STAGE_W - 10 - w),
          y: Math.min(top, STAGE_H - 10 - h),
          w,
          h,
        };
      })()
    : null;

  // 補助注目円もステージ内へクランプする
  const co =
    callout && cue?.callout
      ? (() => {
          const r = Math.max(40, Math.min(82, Math.max(callout.w, callout.h) * 0.54));
          const cx = Math.min(STAGE_W - r - 14, Math.max(r + 14, callout.cx));
          const cy = Math.min(STAGE_H - r - 14, Math.max(r + 14, callout.cy));
          return { cx, cy, r };
        })()
      : null;

  // 導線矢印（上端を見切らせない）
  const arrowPath =
    arrowFrom && arrowTo
      ? (() => {
          const sx = Math.min(STAGE_W - 18, Math.max(18, arrowFrom.cx + Math.min(48, Math.max(16, arrowFrom.w * 0.35))));
          const sy = Math.min(STAGE_H - 18, Math.max(18, arrowFrom.cy - Math.min(34, arrowFrom.h * 0.25)));
          const ex = Math.min(STAGE_W - 18, Math.max(18, arrowTo.x + arrowTo.w * 0.42));
          const ey = Math.min(STAGE_H - 18, Math.max(18, arrowTo.y - 12));
          const mx = (sx + ex) / 2 - 20;
          const my = Math.max(26, Math.min(sy, ey) - 100);
          return `M ${sx} ${sy} Q ${mx} ${my} ${ex} ${ey}`;
        })()
      : null;

  // カーソル追従ワンポイント吹き出し／シーンカード（導入オーバービュー・外部AIフロー）
  const sceneCard = cue?.sceneCard;
  const isExternalAiCard = sceneCard?.kind === 'external-ai';
  const cardTitle = cue?.label ?? cue?.callout?.badge ?? step?.label ?? '';
  const mouseKind = cue?.mouseAction?.kind;
  const subLabel = cue?.mouseAction
    ? [MOUSE_SHORT[cue.mouseAction.kind], cue.mouseAction.sub].filter(Boolean).join('・')
    : '';
  const isDrag = mouseKind === 'left-drag' || mouseKind === 'right-drag';

  const anchorPt: { x: number; y: number } | null = cursor
    ? { x: cursor.x, y: cursor.y }
    : co
      ? { x: co.cx, y: co.cy }
      : hiBox
        ? { x: hiBox.x + hiBox.w / 2, y: hiBox.y + hiBox.h / 2 }
        : trailTo
          ? { x: trailTo.cx, y: trailTo.cy }
          : null;

  const introLayout = (() => {
    if (!sceneCard || isExternalAiCard) return null;
    const isNarrowPanel = hiBox !== null && hiBox.w * hiBox.h < STAGE_W * STAGE_H * 0.28;
    const cardW = isNarrowPanel ? 470 : 620;
    const cardH = sceneCard.sub ? 132 : 102;
    if (!isNarrowPanel || !hiBox) {
      return {
        x: Math.round((STAGE_W - cardW) / 2),
        y: 74,
        w: cardW,
        h: cardH,
        showLeader: false,
        linkStart: { x: 0, y: 0 },
        linkEnd: { x: 0, y: 0 },
      };
    }
    const gap = 28;
    const candidates = [
      { x: hiBox.x + hiBox.w + gap, y: hiBox.y + Math.min(84, Math.max(0, hiBox.h / 2 - cardH / 2)) },
      { x: hiBox.x - cardW - gap, y: hiBox.y + Math.min(84, Math.max(0, hiBox.h / 2 - cardH / 2)) },
      { x: hiBox.x + hiBox.w / 2 - cardW / 2, y: hiBox.y + hiBox.h + gap },
      { x: hiBox.x + hiBox.w / 2 - cardW / 2, y: hiBox.y - cardH - gap },
    ];
    let best: { x: number; y: number; score: number } | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const cx = Math.min(STAGE_W - cardW - 20, Math.max(20, candidates[i].x));
      const cy = Math.min(STAGE_H - cardH - 20, Math.max(20, candidates[i].y));
      const box: Box = { x: cx, y: cy, w: cardW, h: cardH };
      const overlap = overlapArea(box, hiBox);
      const score = overlap * 1000 + i * 10;
      if (!best || score < best.score) best = { x: cx, y: cy, score };
    }
    const chosen = best ?? { x: Math.round((STAGE_W - cardW) / 2), y: 74 };
    const cardBox: Box = { x: chosen.x, y: chosen.y, w: cardW, h: cardH };
    const linkEnd = nearestPointOnBox(cardBox.x + cardW / 2, cardBox.y + cardH / 2, hiBox);
    const linkStart = nearestPointOnBox(linkEnd.x, linkEnd.y, cardBox);
    const showLeader = Math.hypot(linkStart.x - linkEnd.x, linkStart.y - linkEnd.y) > 12;
    return { x: chosen.x, y: chosen.y, w: cardW, h: cardH, showLeader, linkStart, linkEnd };
  })();

  const cardLayout = (() => {
    if (sceneCard) return null;
    if (!cardTitle && !mouseKind) return null;
    const { w, h } = estimateCardSize(cardTitle, subLabel, !!mouseKind, isDrag);
    const fx = anchorPt?.x ?? STAGE_W / 2;
    const fy = anchorPt?.y ?? 64;

    const obstacles: Box[] = [];
    if (hiBox) obstacles.push(hiBox);
    if (co) obstacles.push({ x: co.cx - co.r, y: co.cy - co.r, w: co.r * 2, h: co.r * 2 });
    if (cursor) obstacles.push({ x: cursor.x - 6, y: cursor.y - 4, w: 48, h: 52 });

    const gap = 22;
    const candidates: { x: number; y: number }[] = [
      // カーソル近傍の4方向（右→下→左→上の視線移動を最小化）
      { x: fx + 46, y: fy + 26 },
      { x: fx + 46, y: fy - h - 18 },
      { x: fx - w - 26, y: fy + 26 },
      { x: fx - w - 26, y: fy - h - 18 },
    ];
    if (hiBox) {
      candidates.push(
        { x: hiBox.x + hiBox.w / 2 - w / 2, y: hiBox.y - h - gap },
        { x: hiBox.x + hiBox.w / 2 - w / 2, y: hiBox.y + hiBox.h + gap },
        { x: hiBox.x + hiBox.w + gap, y: hiBox.y + hiBox.h / 2 - h / 2 },
        { x: hiBox.x - w - gap, y: hiBox.y + hiBox.h / 2 - h / 2 },
      );
    } else if (co) {
      // 3D ピンは部品の上に浮かぶため、上より右・下・左を優先して重なりを防ぐ
      candidates.push(
        { x: co.cx + co.r + 16, y: co.cy - h / 2 },
        { x: co.cx - w / 2, y: co.cy + co.r + 16 },
        { x: co.cx - co.r - w - 16, y: co.cy - h / 2 },
        { x: co.cx - w / 2, y: co.cy - co.r - h - 16 },
      );
    } else {
      candidates.push(
        { x: fx - w / 2, y: fy + 38 },
        { x: fx - w / 2, y: fy - h - 38 },
        { x: fx + 54, y: fy - h / 2 },
        { x: fx - w - 54, y: fy - h / 2 },
      );
    }

    let best: { x: number; y: number; score: number } | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const clamped = clampCard(candidates[i].x, candidates[i].y, w, h);
      const box: Box = { x: clamped.x, y: clamped.y, w, h };
      const overlap = obstacles.reduce((acc, ob) => acc + overlapArea(box, ob), 0);
      const near = nearestPointOnBox(fx, fy, box);
      const dist = Math.hypot(near.x - fx, near.y - fy);
      // 重なりゼロを最優先し、その次にカーソル／注目点に近い位置を選ぶ
      const score = overlap * 1000 + dist + i * 2;
      if (!best || score < best.score) best = { x: clamped.x, y: clamped.y, score };
    }
    const chosen = best ?? { x: 24, y: 20 };
    const cardBox: Box = { x: chosen.x, y: chosen.y, w, h };
    // カーソル／円のない注目枠では枠の縁へ結び、内部の文字・バッジ上に点を置かない
    const linkEnd = !cursor && !co && hiBox ? nearestPointOnBox(cardBox.x + w / 2, cardBox.y + h / 2, hiBox) : { x: fx, y: fy };
    const linkStart = nearestPointOnBox(linkEnd.x, linkEnd.y, cardBox);
    const linkDist = Math.hypot(linkStart.x - linkEnd.x, linkStart.y - linkEnd.y);
    const showLeader = anchorPt !== null && linkDist > 54;
    return { x: chosen.x, y: chosen.y, w, h, linkStart, fx: linkEnd.x, fy: linkEnd.y, showLeader };
  })();

  const hasMaskHole = !!(hiBox || co);
  const fullDim = isExternalAiCard;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      <svg width={STAGE_W} height={STAGE_H} viewBox={`0 0 ${STAGE_W} ${STAGE_H}`} style={{ position: 'absolute', inset: 0 }}>
        <defs>
          <mask id={`${uid}-mask`}>
            <rect width={STAGE_W} height={STAGE_H} fill="white" />
            {hiBox ? <rect x={hiBox.x - 2} y={hiBox.y - 2} width={hiBox.w + 4} height={hiBox.h + 4} rx="16" fill="black" /> : null}
            {co ? <circle cx={co.cx} cy={co.cy} r={co.r + 10} fill="black" /> : null}
          </mask>
          <filter id={`${uid}-glow`} x="-35%" y="-35%" width="170%" height="170%">
            <feGaussianBlur stdDeviation="5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <marker id={`${uid}-arrow`} viewBox="0 0 12 12" refX="9" refY="6" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M1 1.5 L10 6 L1 10.5 Z" fill={accent} />
          </marker>
        </defs>

        {fullDim ? <rect width={STAGE_W} height={STAGE_H} fill={dim} /> : hasMaskHole ? <rect width={STAGE_W} height={STAGE_H} fill={dim} mask={`url(#${uid}-mask)`} /> : null}

        {/* 補助注目（3D部品・すき間・ピン等） */}
        {co ? (
          <g>
            <circle cx={co.cx} cy={co.cy} r={co.r} fill={accentSoft} stroke={halo} strokeWidth="7" strokeDasharray="10 8" />
            <circle cx={co.cx} cy={co.cy} r={co.r} fill="none" stroke={accent} strokeWidth="3.5" strokeDasharray="10 8" />
            {cue?.callout?.caliper ? (
              <g stroke={accent} strokeWidth="3.5" strokeLinecap="round">
                <line x1={co.cx} y1={co.cy - 16} x2={co.cx} y2={co.cy + 16} />
                <line x1={co.cx - 14} y1={co.cy - 16} x2={co.cx + 14} y2={co.cy - 16} />
                <line x1={co.cx - 14} y1={co.cy + 16} x2={co.cx + 14} y2={co.cy + 16} />
              </g>
            ) : null}
          </g>
        ) : null}

        {/* 導線矢印 */}
        {arrowPath ? (
          <g>
            <path d={arrowPath} fill="none" stroke={halo} strokeWidth="11" strokeLinecap="round" />
            <path d={arrowPath} fill="none" stroke={accent} strokeWidth="5" strokeDasharray="14 10" strokeLinecap="round" markerEnd={`url(#${uid}-arrow)`} />
          </g>
        ) : null}

        {/* ドラッグ軌跡 */}
        {trailFrom && trailTo ? (
          <g>
            <line x1={trailFrom.cx} y1={trailFrom.cy} x2={trailTo.cx} y2={trailTo.cy} stroke={halo} strokeWidth="11" strokeLinecap="round" />
            <line x1={trailFrom.cx} y1={trailFrom.cy} x2={trailTo.cx} y2={trailTo.cy} stroke={accent} strokeWidth="5" strokeDasharray="12 8" strokeLinecap="round" markerEnd={`url(#${uid}-arrow)`} />
            <circle cx={trailFrom.cx} cy={trailFrom.cy} r="9" fill={accent} stroke={halo} strokeWidth="3" />
          </g>
        ) : null}

        {/* 主注目枠 */}
        {hiBox ? (
          <g>
            <rect x={hiBox.x} y={hiBox.y} width={hiBox.w} height={hiBox.h} rx="14" fill={accentSoft} stroke={halo} strokeWidth="8" />
            <rect x={hiBox.x} y={hiBox.y} width={hiBox.w} height={hiBox.h} rx="14" fill="none" stroke={accent} strokeWidth="4.2" filter={`url(#${uid}-glow)`} />
          </g>
        ) : null}

        {/* 吹き出しと注目点の引き出し線 */}
        {cardLayout?.showLeader ? (
          <g>
            <line x1={cardLayout.linkStart.x} y1={cardLayout.linkStart.y} x2={cardLayout.fx} y2={cardLayout.fy} stroke={halo} strokeWidth="5" strokeLinecap="round" />
            <line x1={cardLayout.linkStart.x} y1={cardLayout.linkStart.y} x2={cardLayout.fx} y2={cardLayout.fy} stroke={accent} strokeWidth="2.4" strokeLinecap="round" />
            <circle cx={cardLayout.fx} cy={cardLayout.fy} r="4.5" fill={accent} />
          </g>
        ) : null}

        {/* 導入カードの引き出し線 */}
        {introLayout?.showLeader ? (
          <g>
            <line x1={introLayout.linkStart.x} y1={introLayout.linkStart.y} x2={introLayout.linkEnd.x} y2={introLayout.linkEnd.y} stroke={halo} strokeWidth="5" strokeLinecap="round" />
            <line x1={introLayout.linkStart.x} y1={introLayout.linkStart.y} x2={introLayout.linkEnd.x} y2={introLayout.linkEnd.y} stroke={accent} strokeWidth="2.6" strokeLinecap="round" />
            <circle cx={introLayout.linkEnd.x} cy={introLayout.linkEnd.y} r="4.5" fill={accent} />
          </g>
        ) : null}

        {/* クリック波紋 */}
        {cursor && cursor.ripple !== null ? (
          <g opacity={1 - cursor.ripple}>
            <circle cx={cursor.rippleX} cy={cursor.rippleY} r={14 + cursor.ripple * 46} fill={accentSoft} stroke={accent} strokeWidth="4" />
            <circle cx={cursor.rippleX} cy={cursor.rippleY} r={14 + cursor.ripple * 74} fill="none" stroke={accent} strokeWidth="2.5" opacity="0.55" />
          </g>
        ) : null}
      </svg>

      {/* 大型カーソル */}
      {cursor ? (
        <svg
          viewBox="0 0 24 24"
          aria-hidden
          style={{
            position: 'absolute',
            left: cursor.x - 10,
            top: cursor.y - 5,
            width: 58,
            height: 58,
            transformOrigin: '10px 5px',
            transform: cursor.pressed ? 'scale(0.84)' : 'scale(1)',
            filter: 'drop-shadow(0 6px 12px rgba(0,0,0,0.58))',
            transition: 'transform 70ms ease-out',
          }}
        >
          <path d="M4 2.2 19.2 13l-6.7 1.1-3.6 5.9z" fill="#fafafa" stroke="#0b0b0c" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      ) : null}

      {/* 単一カーソル追従吹き出し（ステップ番号＋マウス図解＋説明） */}
      {cardLayout ? (
        <div
          data-testid="manual-cursor-callout"
          style={{
            position: 'absolute',
            left: cardLayout.x,
            top: cardLayout.y,
            maxWidth: 430,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 16px 8px 9px',
            borderRadius: 18,
            background: pillBg,
            border: `2px solid ${accent}`,
            boxShadow: dark ? '0 10px 28px rgba(0,0,0,0.58)' : '0 10px 28px rgba(15,23,42,0.22)',
          }}
        >
          <span
            style={{
              display: 'grid',
              placeItems: 'center',
              width: 34,
              height: 34,
              borderRadius: 999,
              flexShrink: 0,
              background: accent,
              color: dark ? '#0b0b0c' : '#ffffff',
              fontSize: 20,
              fontWeight: 800,
              fontFamily: "'Geist', sans-serif",
            }}
          >
            {stepIdx + 1}
          </span>
          {mouseKind ? <MiniActionIcon kind={mouseKind} dark={dark} /> : null}
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.2 }}>
            <span style={{ fontSize: 21, fontWeight: 700, color: pillText, whiteSpace: 'nowrap' }}>{cardTitle}</span>
            {subLabel ? <span style={{ fontSize: 13.5, fontWeight: 600, color: subText, marginTop: 2, whiteSpace: 'nowrap' }}>{subLabel}</span> : null}
          </div>
        </div>
      ) : null}

      {/* 導入オーバービュー／外部AI作業のシーンカード */}
      {sceneCard && isExternalAiCard ? (
        <div
          data-testid="manual-scene-card"
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            transform: 'translate(-50%, -50%)',
            width: 720,
            padding: '24px 28px',
            borderRadius: 20,
            background: pillBg,
            border: `2px solid ${accent}`,
            boxShadow: dark ? '0 18px 48px rgba(0,0,0,0.68)' : '0 18px 48px rgba(15,23,42,0.28)',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            alignItems: 'center',
            textAlign: 'center',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '4px 14px',
              borderRadius: 999,
              background: accentSoft,
              border: `1.5px solid ${accent}`,
              color: accent,
              fontSize: 14,
              fontWeight: 800,
              letterSpacing: '0.02em',
            }}
          >
            {sceneCard.badge}
          </span>
          {sceneCard.flow ? (
            <div style={{ display: 'flex', alignItems: 'stretch', gap: 10, width: '100%' }}>
              {sceneCard.flow.map((item, idx) => (
                <div key={item} style={{ display: 'flex', alignItems: 'center', gap: 10, flex: idx === 1 ? 1.35 : 1, minWidth: 0 }}>
                  {idx > 0 ? <span style={{ fontSize: 22, fontWeight: 800, color: accent, flexShrink: 0 }}>→</span> : null}
                  <div
                    style={{
                      flex: 1,
                      minHeight: 74,
                      padding: '12px 14px',
                      borderRadius: 14,
                      background: idx === 1 ? accentSoft : dark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)',
                      border: idx === 1 ? `2px solid ${accent}` : dark ? '1.5px solid rgba(255,255,255,0.14)' : '1.5px solid rgba(15,23,42,0.14)',
                      display: 'grid',
                      placeItems: 'center',
                      fontSize: 15.5,
                      fontWeight: 700,
                      color: pillText,
                      lineHeight: 1.35,
                    }}
                  >
                    {item}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          <div style={{ fontSize: 20, fontWeight: 700, color: pillText, lineHeight: 1.35 }}>{sceneCard.title}</div>
          {sceneCard.sub ? <div style={{ fontSize: 14, fontWeight: 500, color: subText, lineHeight: 1.4 }}>{sceneCard.sub}</div> : null}
        </div>
      ) : null}

      {sceneCard && !isExternalAiCard && introLayout ? (
        <div
          data-testid="manual-scene-card"
          style={{
            position: 'absolute',
            left: introLayout.x,
            top: introLayout.y,
            width: introLayout.w,
            padding: '14px 20px 16px',
            borderRadius: 18,
            background: pillBg,
            border: `2px solid ${accent}`,
            boxShadow: dark ? '0 14px 36px rgba(0,0,0,0.62)' : '0 14px 36px rgba(15,23,42,0.24)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <span
            style={{
              alignSelf: 'flex-start',
              display: 'inline-flex',
              alignItems: 'center',
              padding: '2px 11px',
              borderRadius: 999,
              background: accentSoft,
              border: `1.5px solid ${accent}`,
              color: accent,
              fontSize: 12.5,
              fontWeight: 800,
            }}
          >
            {sceneCard.badge}
          </span>
          <div style={{ fontSize: 20, fontWeight: 700, color: pillText, lineHeight: 1.32 }}>{sceneCard.title}</div>
          {sceneCard.sub ? <div style={{ fontSize: 13.5, fontWeight: 500, color: subText, lineHeight: 1.35 }}>{sceneCard.sub}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
