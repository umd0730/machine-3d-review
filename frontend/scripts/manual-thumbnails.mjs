// マニュアル一覧のサムネイル（public/manuals/*.jpg）を作る。3Dの絵に、そのマニュアルで行うことを表す矢印や印を描き足す。
// 使い方：npm run dev で開発サーバーを動かし、node scripts/manual-thumbnails.mjs <表示されたURL> [マニュアルのid…]
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const [url = 'http://127.0.0.1:9245/', ...only] = process.argv.slice(2);
const [W, H] = [640, 360];
const FOV = 35; // ViewportPanel のカメラと同じ
const GREEN = '#12624b';
const RED = '#c81e1e';

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const stage = await browser.newPage({ viewport: { width: W * 2, height: H * 2 }, locale: 'ja-JP' });
await stage.goto(new URL('?manualStage=1', url).href);
await stage.waitForFunction(() => window.__manualStage);
await stage.addStyleTag({ content: '* { visibility: hidden !important } canvas { visibility: visible !important }' });
const paper = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2, locale: 'ja-JP' });

// ---- 3Dの絵 ----

const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = ([a, b, c], [d, e, f]) => [b * f - c * e, c * d - a * f, a * e - b * d];
const unit = (a) => a.map((v) => v / Math.hypot(...a));

/** 装置を映す。start は starts.ts の関数名、target と distance は視点（mm）、move と hide は部品の id で指す。 */
async function shoot({ start, target, distance, dir = [1, -1.1, 0.85], time = 0, move = {}, hide = [], aspect = W / H }) {
  const position = unit(dir).map((v, i) => target[i] + v * distance);
  await stage.setViewportSize({ width: Math.round(H * 2 * aspect), height: H * 2 });
  await stage.evaluate(
    async ({ start, position, target, time, move, hide }) => {
      const starts = await import('/src/manual/starts.ts');
      const { useUi } = await import('/src/store/uiStore.ts');
      const made = starts[start]();
      const from = made.doc ? made : { doc: made, mode: 'model' };
      const doc = { ...from.doc, reviews: [], nodes: from.doc.nodes.filter((n) => !hide.includes(n.id)).map((n) => (move[n.id] ? { ...n, transform: { ...n.transform, position: move[n.id] } } : n)) };
      if (hide.length) doc.scenario = { ...doc.scenario, actions: [] };
      const api = window.__manualStage;
      api.load({ ...from, doc, mode: 'model' });
      useUi.setState({ presentation: true, showFloorGrid: false });
      api.setCamera({ position, target });
      api.setTime(time);
    },
    { start, position, target, time, move, hide },
  );
  await stage.waitForTimeout(1200);
  const src = `data:image/png;base64,${(await stage.screenshot()).toString('base64')}`;
  const forward = unit(sub(target, position));
  const right = unit(cross(forward, [0, 0, 1]));
  const up = cross(right, forward);
  /** 装置の座標（mm）を、絵の上の位置（高さ 360 のときの px）にする */
  const at = (...p) => {
    const v = sub(p, position);
    const k = H / 2 / Math.tan((FOV * Math.PI) / 360) / dot(v, forward);
    return [(H * aspect) / 2 + dot(v, right) * k, H / 2 - dot(v, up) * k];
  };
  return { src, at };
}

// ---- 描き足すもの ----

const svg = (body) => `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="position:absolute;inset:0">${body}</svg>`;
const picture = (shot, x = 0, w = W) => `<img src="${shot.src}" style="position:absolute;left:${x}px;top:0;width:${w}px;height:${H}px;object-fit:cover">`;
/** 先のとがった太い矢印。白い縁を付けて、装置に重なっても見えるようにする。 */
function arrow(points, color = GREEN, width = 11) {
  const [a, b] = points.slice(-2);
  const d = unit(sub(b, a));
  const n = [-d[1], d[0]];
  const [len, half] = [width * 2.3, width * 1.65];
  const base = [b[0] - d[0] * len, b[1] - d[1] * len];
  const line = [...points.slice(0, -1), base].map((p) => p.join(',')).join(' ');
  const head = [b, [base[0] + n[0] * half, base[1] + n[1] * half], [base[0] - n[0] * half, base[1] - n[1] * half]].map((p) => p.join(',')).join(' ');
  const draw = (c, grow) => `<polyline points="${line}" fill="none" stroke="${c}" stroke-width="${width + grow}" stroke-linecap="round" stroke-linejoin="round"/><polygon points="${head}" fill="${c}" stroke="${c}" stroke-width="${grow || 1}" stroke-linejoin="round"/>`;
  return draw('#fff', 8) + draw(color, 0);
}
/** 3点を通る曲線を、折れ線の点にする。 */
const curve = ([a, b, c], n = 24) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return a.map((_, k) => (1 - t) ** 2 * a[k] + 2 * t * (1 - t) * (2 * b[k] - (a[k] + c[k]) / 2) + t ** 2 * c[k]);
  });
const label = (x, y, text, { color = '#18181b', back = '#fff', size = 30, anchor = 'middle' } = {}) => {
  const w = [...text].reduce((s, ch) => s + (/[ -~]/.test(ch) ? 0.6 : 1), 0) * size + size * 0.9;
  const left = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
  return `<rect x="${left}" y="${y - size * 0.8}" width="${w}" height="${size * 1.6}" rx="${size * 0.42}" fill="${back}" stroke="#18181b" stroke-opacity=".16"/><text x="${left + w / 2}" y="${y + size * 0.36}" font-size="${size}" font-weight="700" fill="${color}" text-anchor="middle">${text}</text>`;
};
const badge = (x, y, r, color, icon) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" stroke="#fff" stroke-width="5"/><g transform="translate(${x} ${y}) scale(${r / 24})" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">${icon}</g>`;
const CHECK = '<path d="M-10 1 -3 8 11 -8"/>';
const ALERT = '<path d="M0 -12V3M0 11.5V12"/>';
const LOCK = '<rect x="-10" y="-3" width="20" height="15" rx="3" fill="#fff"/><path d="M-6 -4V-8a6 6 0 0 1 12 0V-4"/>';
const ARROW = '<path d="M-10 0H10M2 -8 10 0 2 8"/>';
const SPARKLE = '<path d="M-3 -13C-1 -3 0 -2 10 0 0 2 -1 3 -3 13 -5 3 -6 2 -16 0 -6 -2 -5 -3 -3 -13Z" fill="#fff" stroke="none"/><path d="M10 -15C11 -10 11 -10 16 -9 11 -8 11 -8 10 -3 9 -8 9 -8 4 -9 9 -10 9 -10 10 -15Z" fill="#fff" stroke="none"/>';
const box = (pts, grow) => {
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  return { x: Math.min(...xs) - grow, y: Math.min(...ys) - grow, w: Math.max(...xs) - Math.min(...xs) + 2 * grow, h: Math.max(...ys) - Math.min(...ys) + 2 * grow };
};
const corners = (at, [x0, x1], [y0, y1], [z0, z1]) => [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].map((z) => at(x, y, z))));
const divider = `<path d="M${W / 2} 0V${H}" stroke="#fff" stroke-width="6"/>`;

const DECK = 715;
const HALF = W / 2 / H;

const THUMBS = {
  // 箱をベルトの端から端まで運び、時間を決める
  basics: async () => {
    const s = await shoot({ start: 'transferUnit', target: [0, 0, 760], distance: 1750 });
    return picture(s) + svg(arrow([s.at(-230, 0, 900), s.at(420, 0, 900)]) + label(W - 26, 44, '1.5秒', { anchor: 'end', size: 34 }));
  },
  // 浮いた部品を、すき間の分だけ下ろす
  attach: async () => {
    const s = await shoot({ start: 'floatingSensor', target: [250, -230, 815], distance: 620, dir: [0.75, -1.3, 0.42] });
    const [top, bottom] = [s.at(210, -260, DECK + 60), s.at(210, -260, DECK)];
    const x = top[0] - 34;
    return picture(s) + svg(`<path d="M${x - 16} ${top[1]}H${top[0]}M${x - 16} ${bottom[1]}H${top[0] + 60}" stroke="${GREEN}" stroke-width="4" stroke-dasharray="9 7"/>` + arrow([[x, top[1] - 46], [x, bottom[1] - 2]]) + label(x - 26, (top[1] + bottom[1]) / 2, '60 mm', { anchor: 'end' }));
  },
  // 部品をまとめて、固定する
  organize: async () => {
    const s = await shoot({ start: 'looseSensor', target: [235, -190, 810], distance: 760, dir: [0.8, -1.2, 0.6] });
    const b = box(corners(s.at, [205, 295], [-235, -165], [DECK, DECK + 175]), 16);
    return picture(s) + svg(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="14" fill="${GREEN}" fill-opacity=".1" stroke="#fff" stroke-width="10"/><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="14" fill="none" stroke="${GREEN}" stroke-width="5" stroke-dasharray="15 9"/>` + badge(b.x + b.w, b.y, 32, GREEN, LOCK));
  },
  // シリンダが箱を横へ押す
  push: async () => {
    const s = await shoot({ start: 'pusherStart', target: [330, 90, 800], distance: 1500, dir: [0.9, -0.75, 0.95], time: 1.1 });
    return picture(s) + svg(arrow([s.at(400, -10, 930), s.at(400, -300, 930)]));
  },
  // ロボットが箱を取り、コンテナへ置く
  robot: async () => {
    const s = await shoot({ start: 'robotStart', target: [90, 0, 890], distance: 2250, dir: [1, -0.55, 0.75] });
    return picture(s) + svg(arrow(curve([s.at(360, -200, 725), s.at(380, 10, 960), s.at(340, 220, 730)])));
  },
  // 箱が取付板に当たる場所
  review: async () => {
    const s = await shoot({ start: 'obstacleStart', target: [120, -70, 870], distance: 950, dir: [0.9, -1.2, 0.8], time: 0.55 });
    const [x, y] = s.at(150, -85, 870);
    return picture(s) + svg(`<circle cx="${x}" cy="${y}" r="62" fill="${RED}" fill-opacity=".14" stroke="#fff" stroke-width="13"/><circle cx="${x}" cy="${y}" r="62" fill="none" stroke="${RED}" stroke-width="7"/>` + badge(x + 48, y - 48, 30, RED, ALERT));
  },
  // 仮の箱と板を、CADの形に替える
  cad: async () => {
    const view = { start: 'cadStart', target: [150, 190, 850], distance: 1250, dir: [1.2, -0.45, 0.75], aspect: HALF };
    const place = { work: [150, 30, DECK + 100], 'cad0/0': [150, 30, 0] };
    const before = await shoot({ ...view, move: place, hide: ['cad', 'cad0/0', 'cad0/1', 'cad0/2'] });
    const after = await shoot({ ...view, move: place, hide: ['work', 'pusher'] });
    return picture(before, 0, W / 2) + picture(after, W / 2, W / 2) + svg(divider + badge(W / 2, H / 2, 34, GREEN, ARROW) + label(20, 40, '今の部品', { anchor: 'start', size: 26 }) + label(W - 20, 40, 'CAD', { anchor: 'end', size: 26 }));
  },
  // AIが、当たっている部品を直す
  ai: async () => {
    const view = { start: 'obstacleStart', target: [130, -110, 850], distance: 1050, dir: [0.9, -1.2, 0.8], time: 0.55, aspect: HALF };
    const before = await shoot(view);
    const after = await shoot({ ...view, move: { stand: [150, -240, DECK] } });
    return picture(before, 0, W / 2) + picture(after, W / 2, W / 2) + svg(divider + badge(52, 52, 30, RED, ALERT) + badge(W - 52, 52, 30, GREEN, CHECK) + badge(W / 2, H / 2, 46, GREEN, SPARKLE));
  },
  // 2つの案の、かかる時間を比べる
  compare: async () => {
    const view = { start: 'transferUnit', target: [0, 0, 690], distance: 2500, aspect: HALF, time: 0.55 };
    const [one, two] = [await shoot({ ...view, time: 0.3 }), await shoot({ ...view, time: 0.8 })];
    const bar = (x, name, seconds, color) => label(x + 20, 40, name, { anchor: 'start', size: 26 }) + `<rect x="${x + 20}" y="302" width="${W / 2 - 40}" height="38" rx="8" fill="#fff" stroke="#18181b" stroke-opacity=".16"/><rect x="${x + 20}" y="302" width="${((W / 2 - 40) * seconds) / 2.1}" height="38" rx="8" fill="${color}"/><text x="${x + 34}" y="330" font-size="25" font-weight="700" fill="#fff">${seconds.toFixed(2)}秒</text>`;
    return picture(one, 0, W / 2) + picture(two, W / 2, W / 2) + svg(divider + bar(0, '案1', 2.1, '#71717a') + bar(W / 2, '案2', 1.1, GREEN));
  },
  // 1つのファイルにして、ほかの人のPCで見せる
  save: async () => {
    const s = await shoot({ start: 'transferUnit', target: [0, 0, 440], distance: 2900, aspect: 1.3 });
    const show = (x, y, w, h) => `<img src="${s.src}" style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;object-fit:cover;border-radius:4px">`;
    return (
      svg(`<rect width="${W}" height="${H}" fill="#dfe7e4"/><path d="M52 60a14 14 0 0 1 14-14H186l46 46V300a14 14 0 0 1-14 14H66a14 14 0 0 1-14-14Z" fill="#fff" stroke="#18181b" stroke-opacity=".3" stroke-width="3"/><path d="M186 46v32a14 14 0 0 0 14 14h32" fill="#eef2f0" stroke="#18181b" stroke-opacity=".3" stroke-width="3"/>
        <rect x="350" y="62" width="246" height="186" rx="14" fill="#27272a"/><path d="M448 248h50l8 44h-66Z" fill="#52525b"/><rect x="408" y="288" width="130" height="14" rx="7" fill="#27272a"/>`) +
      show(66, 104, 152, 130) +
      show(362, 74, 222, 162) +
      svg(`<text x="142" y="284" font-size="34" font-weight="700" fill="${GREEN}" text-anchor="middle">.m3r</text>` + arrow([[256, 180], [330, 180]]))
    );
  },
};

const out = new URL('../public/manuals/', import.meta.url);
mkdirSync(out, { recursive: true });
for (const [id, draw] of Object.entries(THUMBS)) {
  if (only.length && !only.includes(id)) continue;
  await paper.setContent(`<body style="margin:0;background:#f1f2f5;font-family:'Noto Sans CJK JP','Yu Gothic UI',sans-serif">${await draw()}</body>`);
  await paper.waitForTimeout(150);
  writeFileSync(new URL(`${id}.jpg`, out), await paper.screenshot({ type: 'jpeg', quality: 86, scale: 'device' }));
  console.log(id);
}
await browser.close();
