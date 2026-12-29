// 編集：時刻 t（秒）だけから1コマの見た目を決める。1920×1080の座標で書き、書き出しは2倍の解像度で行う。
const clamp = (x) => Math.min(1, Math.max(0, x));
const E = { out: (x) => 1 - (1 - x) ** 4, io: (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2), in: (x) => x ** 3, lin: (x) => x, expo: (x) => (x >= 1 ? 1 : 1 - 2 ** (-10 * x)) };
const P = (t, a, b, e = 'io') => E[e](clamp((t - a) / (b - a)));
const mix = (a, b, k) => a + (b - a) * k;
const $ = (id) => document.getElementById(id);

/** カット表：[開始, 終了, 素材, 素材の先頭秒]。chat はAIの画面（作図） */
const CUTS = [
  [0, 1.5, 'hookA', 0],
  [1.5, 3.0, 'hookB', 0],
  [3.0, 6.5, 'reveal', 0],
  [6.5, 12.5, 'build', 0],
  [12.5, 21.5, 'make', 0],
  [21.5, 28.5, 'motion', 0],
  [28.5, 36.5, 'review', 0],
  [36.5, 40.5, 'chat', 0],
  [40.5, 47.5, 'aiFix', 0],
  [47.5, 52.5, 'swapConcept', 0.06],
  [52.5, 60.0, 'finale', 0],
];
/** 配置：全画面（冒頭・終わり）と、文言の帯の下に置く枠（操作の場面） */
const FULL = [0, 0, 1920, 1080, 0];
const PANE = [128, 116, 1664, 936, 14];
/**
 * 操作への寄り：[カット内の秒, 倍率, 中央に置く点x, y（アプリ画面1280×720の座標）]
 * 操作の間は1つの構図で止め、結果は全体で止めて見せる。寄り・引きは0.8秒前後かけ、画面の外は映さない。
 */
const WIDE = [1, 640, 360];
const ZOOM = {
  build: [[2.4, 1.4, 1280, 0], [3.3, ...WIDE]],
  make: [[1.25, ...WIDE], [2.1, 1.4, 1280, 360], [5.6, 1.4, 1280, 360], [6.45, ...WIDE]],
  motion: [[3.2, ...WIDE], [4.05, 1.4, 1280, 360], [5.6, 1.4, 1280, 360], [6.4, ...WIDE]],
  review: [[2.65, 1.4, 530, 440], [3.45, ...WIDE], [4.3, ...WIDE], [5.1, 1.385, 1000, 720]],
  aiFix: [[0.85, ...WIDE], [1.6, 1.4, 1000, 720], [3.95, 1.4, 1000, 720], [4.8, ...WIDE]],
};
/** 文言：[入り, 抜け, 文]。枠の左端にそろえ、枠のすぐ上に置く */
const BAND = [128, 62, 46];
const CAPS = [
  [5.0, 6.5, '3Dモデルでの構想設計'],
  [6.5, 12.5, '部品を並べて、アイデアを形に'],
  [12.5, 21.5, '設備の動作も簡単に作成'],
  [21.5, 28.5, '装置全体を見ながら動作設計を'],
  [28.5, 32.6, 'レビューもその場で追加、抜け漏れを防ぎます'],
  [32.6, 36.5, 'AIへの指示も自動で作成してくれる'],
  [36.5, 40.5, '普段のAIにそのまま指示'],
  [40.5, 44.6, 'AIの回答をそのまま取り込めます'],
  [44.6, 47.5, '柵が付きました'],
  [47.5, 52.5, 'CADデータをそのまま取り込み'],
].map((c) => [...c, ...BAND]);

const meta = {}, talk = {};
let base = '';
window.init = async (work) => {
  base = work;
  for (const n of [...new Set([...CUTS.map((c) => c[2]).filter((n) => n !== 'chat'), 'swapCad'])]) meta[n] = JSON.parse(await window.readMeta(n));
  talk.prompt = JSON.parse(await window.readMeta('prompt1.json')).split('\n').filter((l) => l.trim());
  talk.answer = JSON.parse(await window.readMeta('answer1.json')).split('\n');
  // 利用者が書いた一文が、そのまま指示に入っていることを示す
  for (const l of talk.prompt.slice(0, 18)) { const d = document.createElement('div'); d.textContent = l; if (/^要約：/.test(l)) d.className = 'mine'; $('ask').append(d); }
  for (const c of CAPS) {
    const el = document.createElement('div');
    el.className = 'cap';
    el.textContent = c[2];
    Object.assign(el.style, { left: c[3] + 'px', top: c[4] - c[5] * 0.65 + 'px', fontSize: c[5] + 'px' });
    $('caps').append(el);
    c.el = el;
  }
  $('end').innerHTML = `<div class="cap" id="tag1" style="left:128px;top:330px;font-size:88px">構想設計を</div><div class="cap" id="tag2" style="left:128px;top:446px;font-size:88px">もっと手軽に</div>
   <div class="brand" id="brand2" style="left:128px;top:628px;font-size:50px;gap:18px"><img src="../frontend/public/appicon.svg" style="width:68px;height:68px"><span>Machine Review</span></div>
   <div id="sub" class="cap" style="left:130px;top:724px;font-weight:500;font-size:38px;color:#a9b0ba">構想設計DX</div>`;
  for (const w of [500, 600]) { await document.fonts.load(`${w} 40px "Noto Sans JP"`, '構想設計'); await document.fonts.load(`${w} 40px Geist`); } await document.fonts.ready;
};

const idx = (name, sec) => { const m = meta[name]; return Math.min(Math.round(m.dur * m.fps) - 1, Math.max(0, Math.floor(sec * m.fps + 1e-4))); };
const load = async (img, name, sec) => { const u = `${base}/${name}/${String(idx(name, sec)).padStart(4, '0')}.jpg`; if (img.dataset.u !== u) { img.dataset.u = u; img.src = u; await img.decode(); } };
/** 現れる（d：下から上がる量）。文言は動かさず、明るさだけで切り替える */
const rise = (el, t, a, b = 1e9, d = 0) => { const k = P(t, a, a + 0.6, 'expo'); el.style.opacity = P(t, a, a + 0.3, 'lin') * (1 - P(t, b - 0.2, b, 'lin')); el.style.transform = `translateY(${((1 - k) * d).toFixed(2)}px)`; };

window.render = async (t) => {
  const cut = CUTS.find((c) => t < c[1] - 1e-6) ?? CUTS.at(-1);
  const [a, , name, off] = cut;
  const s = t - a + off, chat = name === 'chat', film = name.startsWith('hook') || name === 'finale';

  // 枠：登場の場面で全画面から縮み、以後は同じ位置に置く
  const wk = film ? 0 : name === 'reveal' ? P(s, 0.95, 2.1) : 1;
  const [wx, wy, W, H, wr] = FULL.map((v, i) => mix(v, PANE[i], wk));
  Object.assign($('win').style, { left: wx + 'px', top: wy + 'px', width: W + 'px', height: H + 'px', borderRadius: wr + 'px' });
  Object.assign($('frame').style, { left: wx + 'px', top: wy + 'px', width: W + 'px', height: H + 'px', borderRadius: wr + 'px', opacity: wk });
  const u = W / 1280; // アプリ画面の1pxの大きさ

  $('cam').style.display = chat ? 'none' : '';
  if (!chat) await load($('A'), name, s);
  let z = 1, X = 0, Y = 0;
  if (ZOOM[name]) {
    const keys = ZOOM[name], fit = ([, z, cx, cy]) => [z, Math.min(0, Math.max(W * (1 - z), W / 2 - cx * u * z)), Math.min(0, Math.max(H * (1 - z), H / 2 - cy * u * z))];
    const i = keys.findIndex((k) => k[0] > s);
    if (i <= 0) [z, X, Y] = fit(i < 0 ? keys.at(-1) : keys[0]);
    else { const p = fit(keys[i - 1]), q = fit(keys[i]), k = P(s, keys[i - 1][0], keys[i][0]); [z, X, Y] = p.map((v, j) => mix(v, q[j], k)); }
  }
  $('cam').style.transform = z === 1 && !X && !Y ? '' : `translate(${X}px,${Y}px) scale(${z})`;

  // 構想 → CAD のワイプ
  const w = name === 'swapConcept' ? P(s, 0.9, 2.1) : 0;
  $('clip').style.display = w > 0 ? '' : 'none';
  $('wipe').style.display = w > 0 && w < 1 ? '' : 'none';
  if (w > 0) {
    await load($('B'), 'swapCad', s);
    const x = mix(-120, W + 120, w), sl = H * 0.6 * Math.tan(Math.PI / 20); // 9°傾けた境界
    $('clip').style.clipPath = `polygon(-400px ${-H * 0.1}px,${x + sl}px ${-H * 0.1}px,${x - sl}px ${H * 1.1}px,-400px ${H * 1.1}px)`;
    $('wipe').style.left = x - 2.5 + 'px';
  }

  // 文言
  for (const c of CAPS) { const on = t >= c[0] && t < c[1]; c.el.style.display = on ? '' : 'none'; if (on) rise(c.el, t, c[0], c[1]); }

  // サイクルタイムの数字（アプリの計算結果をそのまま表示）
  const nk = name === 'motion' ? P(s, 0.9, 1.2, 'lin') * (1 - P(s, 6.8, 7, 'lin')) : 0;
  $('num').style.display = nk > 0 ? '' : 'none';
  if (nk > 0) {
    const m = meta.motion.info[idx('motion', s)], ok = m[0] <= 2.5;
    const hitAt = meta.motion.info.findIndex((i, j) => j / meta.motion.fps > 3 && i[0] <= 2.5) / meta.motion.fps;
    const pop = ok ? Math.exp(-((s - hitAt) * 7)) * Math.max(0, Math.sin((s - hitAt) * 14)) : 0;
    const v = $('num').querySelector('.v');
    v.firstElementChild.textContent = m[0].toFixed(2);
    v.style.color = ok ? '#b5f5d3' : '#ff7d7d';
    v.style.transform = pop > 0.001 ? `scale(${1 + pop * 0.08})` : '';
    $('num').style.opacity = nk;
  }
  // 右上の製品名（数字を出す間は隠す）
  const b1 = t < 4.7 || film ? 0 : P(t, 4.7, 5.0, 'lin') * (name === 'motion' ? 1 - P(s, 0.6, 0.85, 'lin') : name === 'review' ? P(s, 0, 0.3, 'lin') : 1);
  $('brand1').style.display = b1 > 0 ? '' : 'none'; $('brand1').style.opacity = b1;

  // 操作対象の枠（クリックした瞬間に消す）
  const mk = (meta[name]?.marks ?? []).find((m) => s >= m.from && s < (m.to ?? 0));
  $('ring').style.display = mk ? '' : 'none';
  if (mk) {
    const g = 4, [rx, ry, rw, rh] = mk.rect, k = P(s, mk.from, mk.from + 0.3, 'expo'), f = u * z;
    Object.assign($('ring').style, { left: X + (rx - g) * f + 'px', top: Y + (ry - g) * f + 'px', width: (rw + 2 * g) * f + 'px', height: (rh + 2 * g) * f + 'px', opacity: k * P(s, mk.to, mk.to - 0.05, 'lin'), transform: `scale(${1 + 0.04 * (1 - k)})` });
  }

  // カーソル
  const track = meta[name]?.cursor ?? [], f = u * z;
  const curOn = track.length && !(name === 'build' && s > 3.0);
  $('cur').style.display = curOn ? '' : 'none';
  $('rip').style.display = 'none';
  if (curOn) {
    const fps = meta[name].fps, i = idx(name, s), [cx, cy, d] = track[i];
    $('cur').style.opacity = name === 'build' ? 1 - P(s, 2.7, 3.0, 'lin') : 1;
    $('cur').style.transform = `translate(${X + cx * f - 8}px,${Y + cy * f - 4}px) scale(${(d ? 0.86 : 1) * (0.7 + 0.45 * z)})`;
    let j = i; while (j > 0 && i - j < fps * 0.4 && !(track[j][2] && !track[j - 1][2])) j--;
    if (j > 0 && track[j][2] && !track[j - 1][2]) ripple(X + track[j][0] * f, Y + track[j][1] * f, (i - j) / (fps * 0.4), 80 * z);
  }

  drawChat(chat, s);

  // エンドカード
  const e = name === 'finale' ? s : -1;
  $('end').style.display = e >= 0 ? '' : 'none';
  $('shade').style.background = 'linear-gradient(90deg,rgba(9,10,13,.88) 0%,rgba(9,10,13,.6) 36%,rgba(9,10,13,0) 60%)';
  $('shade').style.opacity = e >= 0 ? P(e, 1.4, 2.2) : 0;
  if (e >= 0) { rise($('tag1'), e, 2.0, 99, 24); rise($('tag2'), e, 2.2, 99, 24); rise($('brand2'), e, 2.9, 99, 20); rise($('sub'), e, 3.2, 99, 16); }
};
function ripple(x, y, k, size) {
  if (k <= 0 || k >= 1) return;
  const d = mix(14, size, E.out(k));
  Object.assign($('rip').style, { display: '', left: x + 'px', top: y + 'px', width: d + 'px', height: d + 'px', opacity: 1 - k });
}

/** AIの画面（特定の製品ではない作図）。指示を貼る → 回答が届く → コピーする */
function drawChat(on, s) {
  $('chat').style.display = on ? '' : 'none';
  if (!on) return;
  rise($('ask'), s, 0.1, 99, 30);
  const wait = s < 1.2;
  $('dots').style.display = wait && s > 0.7 ? '' : 'none'; $('code').style.display = wait ? 'none' : '';
  [...$('dots').children].forEach((d, i) => { d.style.opacity = 0.3 + 0.7 * Math.max(0, Math.sin(s * 9 - i * 0.9)); });
  $('code').style.opacity = P(s, 1.2, 1.4, 'lin');
  const n = Math.floor(Math.min(talk.answer.length, 90) * P(s, 1.2, 2.3, 'lin'));
  $('json').textContent = talk.answer.slice(Math.max(0, n - 15), n).join('\n');
  const hit = 3.1, done = s > hit, b = $('copy');
  b.textContent = done ? 'コピーしました' : 'コピー';
  b.style.background = done ? '#1f7a55' : '#3a3d44';
  // 枠（#win）の中での座標
  const bx = 844 + 772 - 24 - 34, by = 128 + 62, k = P(s, 2.1, 2.9);
  const px = mix(1300, bx, k), py = mix(820, by, k);
  $('cur').style.display = s > 1.9 ? '' : 'none'; $('cur').style.opacity = P(s, 1.9, 2.1, 'lin');
  $('cur').style.transform = `translate(${px - 8}px,${py - 4}px) scale(${s > hit - 0.03 && s < hit + 0.09 ? 1.1 : 1.3})`;
  ripple(px, py, (s - hit) / 0.4, 130);
}
