// 6工程インデックス組立機（samples/rotary-assembly_animated.glb）の取込と表示の共通処理。
import { join } from 'node:path';
import { HERE } from './harness.mjs';
const GLB = join(HERE, '..', 'samples', 'rotary-assembly_animated.glb');

export const HIDE = ['guard_', 'light_curtain', 'hmi', 'press_monitor', 'signal_tower', 'operator_hands', 'work_new', 'ng_box', 'loto_sign', 'control_cabinet', 'two_hand', 'front_apron', 'screw_tube', 'work_done', 'ASM_rotary_assembly_', 'cable_ducts'];

export async function importCad(page, pump) {
  const chooser = page.waitForEvent('filechooser');
  await page.evaluate(() => { void M.cmd.importModels(); });
  await (await chooser).setFiles(GLB);
  for (let i = 0; i < 300; i++) {
    await pump(1, 50);
    // 上方向の確認は、初期値（GLB は Y が上）のまま進める
    await page.evaluate(() => { [...document.querySelectorAll('[role="alertdialog"] button')].find((b) => b.textContent === '取り込む')?.click(); });
    if (await page.evaluate(() => !M.ui.getState().busy && M.doc.getState().doc.nodes.some((n) => n.kind === 'importRoot'))) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('CADを取り込めませんでした');
}

/** ページ内で実行：構想モデル（単純形状）と動作シナリオを window.CONCEPT に用意する。 */
export function defineConcept() {
  const { createNode: N, createAction: A } = M.factory;
  const G = '#8a929e', W = '#d6dbe1', TEAL = '#1b7f86', ORANGE = '#e0a33a', BLUE = '#3f6fb5', DARK = '#4a5563';
  const nodes = [];
  const add = (kind, id, name, parentId, position, params = {}, color, rotation = [0, 0, 0]) => {
    const n = N(kind, { id, name, parentId, transform: { position, rotation }, params, ...(color ? { color } : {}) });
    nodes.push(n);
    return n;
  };
  add('frame', 'frame', '架台 2000×2000', null, [0, 0, 0], { width: 2000, depth: 2000, height: 785, pipe: 60 });
  const table = add('turntable', 'table', 'インデックステーブル', null, [0, 800, 0], { radius: 640, height: 150 }, '#a7b0bb');
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    add('box', `work_${i + 1}`, `ワーク ${i + 1}`, 'table', [Math.sin(a) * 480, 150, Math.cos(a) * 480], { width: 170, height: 95, depth: 170 }, ORANGE, [0, i * 60, 0]);
  }
  // 供給（第2工程）
  add('group', 'st2', '供給ユニット', null, [0, 800, 0], {}, undefined, [0, 60, 0]);
  add('box', 'st2_col', '支柱', 'st2', [0, 0, 900], { width: 130, height: 440, depth: 130 }, G);
  const feed = add('airCylinder', 'feed', '供給シリンダ', 'st2', [0, 485, 1115], { bore: 63, stroke: 250, rodLength: 60, padSize: 70 }, W, [0, 180, 0]);
  const chuck = add('box', 'chuck', 'チャック', 'feed', [0, -150, 420], { width: 90, height: 180, depth: 60 }, BLUE);
  // 圧入（第3工程）
  add('group', 'st3', '圧入プレス', null, [0, 800, 0], {}, undefined, [0, 120, 0]);
  add('box', 'st3_col', 'プレスフレーム', 'st3', [0, 0, 850], { width: 170, height: 960, depth: 200 }, TEAL);
  add('box', 'st3_head', 'ヘッド', 'st3', [0, 780, 580], { width: 210, height: 180, depth: 340 }, TEAL);
  const press = add('airCylinder', 'press', 'プレスシリンダ', 'st3', [0, 790, 480], { bore: 100, stroke: 100, rodLength: 240, padSize: 110 }, W, [90, 0, 0]);
  // ロボット（第4工程）
  add('group', 'st4', 'カバー組付ロボット', null, [0, 800, 0], {}, undefined, [0, 180, 0]);
  add('box', 'st4_base', 'ロボット架台', 'st4', [395, 0, 785], { width: 220, height: 250, depth: 220 }, G);
  const j1 = add('group', 'j1', '第1アーム', 'st4', [395, 250, 785], {}, undefined, [0, 183, 0]);
  add('cylinder', 'j1_c', '旋回軸', 'j1', [0, 0, 0], { radius: 75, height: 120 }, W);
  add('box', 'j1_b', 'アーム1', 'j1', [162, 120, 0], { width: 430, height: 70, depth: 120 }, W);
  const j2 = add('group', 'j2', '第2アーム', 'j1', [325, 190, 0], {}, undefined, [0, -64.7, 0]);
  add('box', 'j2_b', 'アーム2', 'j2', [137, 0, 0], { width: 380, height: 80, depth: 110 }, W);
  const quill = add('group', 'quill', '昇降軸', 'j2', [275, 0, 0]);
  add('cylinder', 'quill_c', 'シャフト', 'quill', [0, -170, 0], { radius: 18, height: 420 }, DARK);
  add('box', 'quill_h', '吸着ハンド', 'quill', [0, -190, 0], { width: 110, height: 25, depth: 110 }, BLUE);
  // ねじ締め（第5工程）
  add('group', 'st5', 'ねじ締めユニット', null, [0, 800, 0], {}, undefined, [0, 240, 0]);
  add('box', 'st5_col', '支柱', 'st5', [0, 0, 850], { width: 150, height: 700, depth: 150 }, G);
  add('box', 'st5_beam', '梁', 'st5', [0, 600, 640], { width: 110, height: 90, depth: 420 }, G);
  const screw = add('airCylinder', 'screw', 'ナットランナ', 'st5', [0, 700, 480], { bore: 50, stroke: 60, rodLength: 230, padSize: 36 }, BLUE, [90, 0, 0]);
  // 検査（第6工程）
  add('group', 'st6', '画像検査', null, [0, 800, 0], {}, undefined, [0, 300, 0]);
  add('box', 'st6_col', '支柱', 'st6', [0, 0, 820], { width: 110, height: 800, depth: 110 }, G);
  add('box', 'st6_beam', '梁', 'st6', [0, 700, 640], { width: 80, height: 70, depth: 380 }, G);
  add('box', 'st6_cam', 'カメラ', 'st6', [0, 520, 480], { width: 70, height: 180, depth: 70 }, DARK);

  const after = (r) => ({ type: 'afterEnd', refs: [r], delay: 0 });
  const withS = (r) => ({ type: 'withStart', refs: [r], delay: 0 });
  const wait = (id, name, t, start) => A(null, { id, name, type: 'wait', waitTime: t, start });
  const actions = [
    A(table, { id: 'a_idx', name: 'テーブル割出し', axis: '+y', distance: 60, speed: 120, accelTime: 0.2 }),
    A(feed, { id: 'a_f1', name: '供給 前進', axis: '+z', distance: 250, speed: 600, accelTime: 0.12, start: after('a_idx') }),
    A(press, { id: 'a_p1', name: '圧入 下降', axis: '+z', distance: 84, speed: 35, accelTime: 0.1, start: after('a_idx') }),
    A(j1, { id: 'a_r1', name: 'ロボット旋回', type: 'rotary', axis: '+y', distance: 14, speed: 35, accelTime: 0.12, start: after('a_idx') }),
    A(screw, { id: 'a_s1', name: 'ねじ締め 下降', axis: '+z', distance: 60, speed: 300, accelTime: 0.1, start: after('a_idx') }),
    A(press, { id: 'a_p3', name: '圧入 上昇', axis: '-z', distance: 84, speed: 300, accelTime: 0.1, start: after('a_p1') }),
    A(j2, { id: 'a_r2', name: '第2アーム旋回', type: 'rotary', axis: '+y', distance: 29, speed: 72.5, accelTime: 0.12, start: withS('a_r1') }),
    A(chuck, { id: 'a_f2', name: 'チャック下降', axis: '-y', distance: 75, speed: 400, accelTime: 0.08, start: after('a_f1') }),
    A(chuck, { id: 'a_f3', name: 'チャック上昇', axis: '+y', distance: 75, speed: 400, accelTime: 0.08, start: after('a_f2') }),
    A(feed, { id: 'a_f4', name: '供給 後退', axis: '-z', distance: 250, speed: 600, accelTime: 0.12, start: after('a_f3') }),
    A(quill, { id: 'a_r3', name: 'ハンド下降', axis: '-y', distance: 85, speed: 400, accelTime: 0.08, start: after('a_r1') }),
    A(quill, { id: 'a_r4', name: 'ハンド上昇', axis: '+y', distance: 85, speed: 400, accelTime: 0.08, start: after('a_r3') }),
    A(j1, { id: 'a_r5', name: 'ロボット戻り', type: 'rotary', axis: '-y', distance: 14, speed: 35, accelTime: 0.12, start: after('a_r4') }),
    A(j2, { id: 'a_r6', name: '第2アーム戻り', type: 'rotary', axis: '-y', distance: 29, speed: 72.5, accelTime: 0.12, start: withS('a_r5') }),
    wait('a_s2', '締付け', 0.7, after('a_s1')),
    A(screw, { id: 'a_s3', name: 'ねじ締め 上昇', axis: '-z', distance: 60, speed: 300, accelTime: 0.1, start: after('a_s2') }),
  ];
  // レビュー後に付ける安全柵（AIの回答として取り込む部品）
  const Y = '#e8c63c', H = 1475;
  const box = (partId, name, position, [width, height, depth]) => ({ partId, name, kind: 'box', parentId: null, position, rotation: [0, 0, 0], color: Y, params: { width, height, depth }, reviewNos: [1] });
  const E = 970, L = 1900, post = [40, H, 40];
  const fence = [
    box('fence_post_1', '安全柵 柱 左手前', [-E, 785, E], post), box('fence_post_2', '安全柵 柱 右手前', [E, 785, E], post),
    box('fence_post_3', '安全柵 柱 左奥', [-E, 785, -E], post), box('fence_post_4', '安全柵 柱 右奥', [E, 785, -E], post),
    box('fence_top_1', '安全柵 上桟 手前', [0, 2220, E], [L, 40, 40]), box('fence_top_2', '安全柵 上桟 奥', [0, 2220, -E], [L, 40, 40]),
    box('fence_top_3', '安全柵 上桟 左', [-E, 2220, 0], [40, 40, L]), box('fence_top_4', '安全柵 上桟 右', [E, 2220, 0], [40, 40, L]),
    box('fence_l', '中桟 左', [-E, 1500, 0], [30, 30, L]), box('fence_r', '中桟 右', [E, 1500, 0], [30, 30, L]), box('fence_b', '中桟 奥', [0, 1500, -E], [L, 30, 30]),
    box('fence_p1', '開口柱 左', [-395, 785, E], [40, H - 40, 40]), box('fence_p2', '開口柱 右', [395, 785, E], [40, H - 40, 40]),
    box('fence_t', '開口上桟', [0, 1700, E], [750, 40, 40]),
  ];
  window.FENCE = {
    parts: fence,
    nodes: fence.map((f) => N(f.kind, { id: f.partId, name: f.name, parentId: null, transform: { position: f.position, rotation: f.rotation }, params: f.params, color: f.color })),
    answer: { format: 'machine-review-ai-result', version: 1, mode: 'update', partChanges: [], partAdditions: fence, actionChanges: [], actionRemovals: [], assumptions: ['正面はワークを出し入れするため、幅750 mmの開口を残しました'] },
  };
  window.CONCEPT = { nodes, actions };
  /** 構想部品 → CAD部品 の対応（アプリの「動作・レビューを別部品へ引き継ぐ」で使う） */
  window.PAIRS = [['table', 'index_table'], ['feed', 'pp_horizontal'], ['chuck', 'pp_vertical'], ['press', 'press_ram'], ['j1', 'scara_j1'], ['j2', 'scara_j2'], ['quill', 'scara_quill'], ['screw', 'nutrunner']];
}

/** 撮影用：影の解像度を上げ、カメラへの参照を取り出す。 */
export function filmSetup() {
  let scene = M.reg.sceneRoot.current;
  while (scene.parent) scene = scene.parent;
  scene.onBeforeRender = (r, _s, c) => { if (c.isPerspectiveCamera) { window.CAM = c; window.GLR = r; } };
  scene.traverse((o) => {
    if (o.isDirectionalLight && o.castShadow) {
      o.shadow.mapSize.set(4096, 4096);
      o.shadow.normalBias = 3;
      Object.assign(o.shadow.camera, { left: -1700, right: 1700, top: 1700, bottom: -1700 });
      o.shadow.camera.updateProjectionMatrix();
      o.shadow.map?.dispose(); o.shadow.map = null;
    }
  });
  window.SCENE = scene;
}

export async function buildConcept(page, { fixed = false } = {}) {
  await page.evaluate(defineConcept);
  await page.evaluate((fixed) => {
    M.doc.getState().apply('構想モデル', (d) => {
      d.meta.name = '6工程インデックス組立機';
      d.nodes.push(...structuredClone(CONCEPT.nodes));
      d.scenario.actions.push(...structuredClone(CONCEPT.actions));
      d.scenario.targetCycleTime = 2.5;
      if (fixed) d.scenario.actions.find((a) => a.id === 'a_p1').speed = 140;
    });
  }, fixed);
}
export async function transferToCad(page) {
  return page.evaluate((HIDE) => {
    const find = (n) => M.doc.getState().doc.nodes.find((x) => x.kind === 'importPart' && x.name === n)?.id;
    for (const [a, b] of PAIRS) { if (!find(b)) throw new Error(b); M.cmd.transferMotion(a, find(b)); }
    M.cmd.moveNodes([find('bearing_new')], find('pp_vertical'));
    M.doc.getState().apply('表示', (d) => { for (const n of d.nodes) if (HIDE.some((h) => n.name.startsWith(h))) n.visible = false; });
    return { cycle: M.doc.getState().schedule.cycleTime, axes: M.doc.getState().doc.scenario.actions.map((a) => [a.name, a.axis, a.pivot]) };
  }, HIDE);
}
/** 構想とCADのどちらを見せるか（部品構成の目のアイコンと同じ visible を切り替える） */
export const showOnly = (page, which) => page.evaluate((which) => {
  const ids = new Set([...CONCEPT.nodes, ...FENCE.nodes].filter((n) => !n.parentId).map((n) => n.id));
  M.doc.getState().apply('表示切替', (d) => {
    for (const n of d.nodes) { if (ids.has(n.id)) n.visible = which === 'concept'; if (n.kind === 'importRoot') n.visible = which === 'cad'; }
  });
}, which);
