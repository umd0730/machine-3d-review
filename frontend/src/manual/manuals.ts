// マニュアルの内容。1本で1つの作業を最初から最後まで見せ、どの場面も前の場面が終わった画面から始める。
// 区切り（chapters）は「架台・コンベア・箱を置く」のような作業のまとまりにし、文1つごとに場面（scenes）を分ける。
// 文は「どこを押すか」「押すとどうなるか」だけを、画面に出ている言葉で書く。
import { AI_ANSWER, BELT, cadStart, DECK, finishedStart, floatingSensor, looseSensor, obstacleStart, pusherStart, reviewedStart, robotStart, sampleStart, slowStart } from './starts';
import type { CardName, Manual, ManualGroup, ManualId, Op, Target } from './types';

const id = (testId: string, text?: string): Target => ({ css: `[data-testid="${testId}"]`, text });
const menu = (text: string): Target => ({ css: '[role="menuitem"]', text });
const option = (text: string): Target => ({ css: '[role="option"]', text });
const row = (text: string): Target => ({ css: '[role="treeitem"]', text });
const inPanel = (text: string): Target => ({ css: '[data-testid="right-panel"] button', text });
const part = (name: string): Target => ({ part: name });

const press = (at: Target): Op => ({ do: 'press', at });
const look = (at: Target): Op => ({ do: 'look', at });
const near = (at: Target): Op => ({ do: 'look', at, near: true });
const type = (at: Target, text: string): Op => ({ do: 'type', at, text, enter: true });
/** 左の一覧の部品を、3Dの上へドラッグして置く。to は置く位置（装置全体の座標、mm） */
const place = (at: Target, to: [number, number, number]): Op => ({ do: 'place', from: at, to });
const play = (seconds: number): Op => ({ do: 'play', seconds });
const escape: Op = { do: 'escape' };
/** アプリの外で行うことを、絵で見せる */
const card = (name: CardName, ...steps: number[]): Op[] => steps.map((step) => ({ do: 'card', card: name, step }));

const FRAME = '架台 1';
const CONVEYOR = 'ベルトコンベア 1';
const BOX = '直方体 1';
const SENSOR = '光電センサ 1';
const PUSHER = 'エアシリンダ 1';
const targetInput: Target = { css: 'input[aria-label="目標サイクルタイム"]' };

export const MANUALS: readonly Manual[] = [
  {
    id: 'basics',
    title: '箱を運ぶ装置を作り、1.5秒に収める',
    start: sampleStart,
    chapters: [
      {
        title: '架台・コンベア・箱を置く',
        scenes: [
          { text: '左上の装置名を押して「新しい装置」を選ぶと、部品のない画面になります。', ops: [press(id('file-menu')), press(menu('新しい装置')), { do: 'look' }] },
          { text: '左の一覧の「架台」を、3Dの置きたい場所へドラッグします。', ops: [place(id('add-frame'), [0, 0, 0]), look(part(FRAME))] },
          { text: 'クリックでも置けます。架台が選ばれたまま「ベルト」を押すと、コンベアが天板の上に載ります。', ops: [press(id('add-conveyor')), look(part(CONVEYOR))] },
          { text: '「直方体」をベルトの上へドラッグします。部品の上で放すと、その部品に載ります。', ops: [place(id('add-box'), [-250, 0, DECK + BELT]), look(part(BOX))] },
          { text: '右の「位置」のXを−400にすると、箱がベルトの左の端へ移ります。', ops: [type(id('pos-x'), '-400'), look(part(BOX))] },
        ],
      },
      {
        title: '向きを変えて見る',
        scenes: [
          { text: '3Dの何もないところをドラッグすると、見る向きが変わります。', ops: [{ do: 'orbit', degrees: 60 }, { do: 'orbit', degrees: -60 }] },
          { text: '見る位置を上下左右にずらせます。どちらの操作でも同じです。', ops: [{ do: 'pan', button: 'right', x: 300, y: 90 }, { do: 'pan', button: 'wheel', x: -300, y: -90 }] },
          { text: 'ホイールを回すと大きさが変わります。右下のボタンを押すと、装置全体が映る位置に戻ります。', ops: [{ do: 'wheel', scale: 0.6 }, press(id('fit-all'))] },
        ],
      },
      {
        title: 'コンベアを動かし、1.5秒に収める',
        scenes: [
          { text: '上の「動作作成」へ移ります。', ops: [press(id('mode-motion'))] },
          { text: '3Dでコンベアを選びます。', ops: [press(part(CONVEYOR))] },
          { text: '右の「この部品の動きを作る」を押します。', ops: [press(id('make-motion'))] },
          { text: '「コンベアの端まで」を押します。', ops: [press(id('travel-end'))] },
          { text: '箱が右の端に着くまでの長さになりました。', ops: [look(id('step-1'))] },
          { text: 'Spaceキーで再生します。運び終わるまで2.10秒かかりました。', ops: [play(2.1)] },
          { text: '「目標時間を決める」を押し、1.5と入れます。', ops: [press(id('cycle-judge')), type(targetInput, '1.5')] },
          { text: 'Escキーで閉じます。目標を超えているため、時間が赤くなりました。', resumes: true, ops: [escape, near(id('cycle-judge'))] },
          { text: '下の表で工程を選びます。', ops: [press(id('step-1'))] },
          { text: '右の「速度」を400から800に変えます。', ops: [type(id('action-speed'), '800')] },
          { text: '1.10秒になり、目標に収まりました。', ops: [near(id('cycle-judge'))] },
          { text: 'もう一度再生すると、箱が前より速く運ばれます。', ops: [play(1.1)] },
        ],
      },
      {
        title: '部品どうしが当たらないか調べる',
        scenes: [
          { text: '「レビュー」へ移ると、動いている間に部品が重ならないかを自動で調べます。', ops: [press(id('mode-review')), look(id('review-list'))] },
          { text: '重なる部品があれば、右の「動作中の干渉」に並びます。この装置にはありません。', ops: [near(id('hits-empty', '動作中に重なる部品はありません。'))] },
        ],
      },
      {
        title: '保存する',
        scenes: [
          { text: '左上の保存ボタンかCtrl+Sで保存します。最初だけ、保存する場所と名前を決める画面が出ます。', ops: [press(id('save')), { do: 'wait', at: id('save-status', '保存済み') }, near(id('file-menu'))] },
        ],
      },
    ],
  },
  {
    id: 'attach',
    title: 'すき間をなくして、部品どうしを付ける',
    start: floatingSensor,
    chapters: [
      {
        title: '浮いた部品を、架台の上に下ろす',
        scenes: [
          { text: '3Dでセンサ台を選びます。', ops: [press(part('センサ台'))] },
          { text: '右の「まわりとのすき間」に、向かい合う部品までの長さが出ます。架台から60 mm浮いています。', ops: [near(id('contacts'))] },
          { text: '「下」の行の「付ける」を押します。', ops: [press({ css: '[data-testid="contact--z"] button' })] },
          { text: 'センサ台が天板まで下がり、右の表示が「密着」に変わりました。', ops: [look(part('センサ台'))] },
        ],
      },
      {
        title: 'コンベアの横に付ける',
        scenes: [
          { text: '「奥」の行の「付ける」を押します。', ops: [press({ css: '[data-testid="contact-+y"] button' })] },
          { text: 'コンベアの側面に付きました。上に載っているセンサも一緒に動いています。', ops: [look(part('センサ台'))] },
        ],
      },
    ],
  },
  {
    id: 'organize',
    title: '部品をまとめ、動かないように固定する',
    start: looseSensor,
    chapters: [
      {
        title: 'まとめて、架台と一緒に動かす',
        scenes: [
          { text: '左の一覧でセンサ台を選び、Ctrlを押しながらセンサも選びます。', ops: [press(row('センサ台')), { do: 'press', at: row(SENSOR), ctrl: true }] },
          { text: '右の「グループ化」を押します。', ops: [press(inPanel('グループ化'))] },
          { text: '左の一覧で、2つの部品が1つのグループにまとまりました。', ops: [near(row('グループ'))] },
          { text: 'グループを、一覧の「架台 1」の上へドラッグします。架台の下に入り、架台と一緒に動くようになります。', ops: [{ do: 'drag', from: row('グループ'), to: row(FRAME) }, near(row('グループ'))] },
          { text: '左の一覧で架台を選びます。', ops: [press(row(FRAME))] },
          { text: '右の「位置」のXを100にします。', ops: [type(id('pos-x'), '100')] },
          { text: 'コンベアもセンサも、架台に付いて動きました。', ops: [look(part(FRAME))] },
        ],
      },
      {
        title: '架台を固定する',
        scenes: [
          { text: '一覧の架台を右クリックし、「ロック（誤操作を防ぐ）」を選びます。', ops: [{ do: 'press', at: row(FRAME), button: 'right' }, press(menu('ロック（誤操作を防ぐ）'))] },
          { text: '鍵の印が付き、位置や寸法を変えられなくなります。同じ場所から解除できます。', ops: [near(row(FRAME)), look(id('right-panel'))] },
        ],
      },
    ],
  },
  {
    id: 'push',
    title: 'シリンダで箱を横へ押し出す',
    start: pusherStart,
    chapters: [
      {
        title: '押し出す動きと、戻る動きを作る',
        scenes: [
          { text: '3Dでシリンダを選びます。', ops: [press(part(PUSHER))] },
          { text: '右の「この部品の動きを作る」を押します。', ops: [press(id('make-motion'))] },
          { text: '下の表に、シリンダの工程が入りました。コンベアの工程が終わった後に始まります。', ops: [look(id('step-2'))] },
          { text: '「いっしょに運ぶワーク」には、前にある箱がはじめから入っています。', ops: [near(id('carry-section'))] },
          { text: '「移動量」を250にします。はじめの20 mmで箱に当たり、残りの230 mmで箱を受け台へ押します。', ops: [type(id('action-distance'), '250'), look(id('step-2'))] },
          { text: '「戻りの工程を足す」を押すと、同じ長さだけ戻る工程が続きに入ります。', ops: [press(id('add-return')), look(id('step-3'))] },
        ],
      },
      {
        title: '再生して確かめる',
        scenes: [{ text: 'Spaceキーで、コンベアからシリンダまでを通して動かします。箱は受け台に残ります。', ops: [play(2.97)] }],
      },
    ],
  },
  {
    id: 'robot',
    title: 'ロボットで箱を取り、コンテナに置く',
    start: robotStart,
    chapters: [
      {
        title: '取って置く工程を作る',
        scenes: [
          { text: '3Dでロボットを選びます。', ops: [press(part('ロボット'))] },
          { text: '右の「取って置く工程を作る」を押します。', ops: [press(id('open-pick-place')), look(id('right-panel'))] },
          { text: '「運ぶワーク」で箱を、「置く位置」でコンテナの上を選びます。', ops: [press(id('pp-work')), press(option('箱')), press(id('pp-place')), press(option('「コンテナ」の上')), near(id('pp-place'))] },
          { text: '「工程を作る」を押すと、取りに行く動きから戻る動きまで、8つの工程が下の表に入ります。', resumes: true, ops: [press(id('pp-create')), look(id('step-table'))] },
        ],
      },
      {
        title: '再生して確かめる',
        scenes: [
          { text: 'Spaceキーで再生すると、ロボットが箱を持ち上げてコンテナに置きます。', ops: [play(5.24)] },
          { text: '置く位置を直すときは、下の表で工程を選びます。', ops: [press(id('step-5'))] },
          { text: '右の「動かす先」で、手先の位置を変えられます。', ops: [look(id('robot-points'))] },
        ],
      },
    ],
  },
  {
    id: 'review',
    title: '部品が当たる場所を見つけ、直して記録に残す',
    start: obstacleStart,
    chapters: [
      {
        title: '当たる場所を見つける',
        scenes: [
          { text: '「レビュー」へ移ると、動いている間に重なる部品を自動で調べます。', ops: [press(id('mode-review')), { do: 'wait', at: id('hit-item') }] },
          { text: '「動作中の干渉」に、重なる部品が並びます。箱がセンサの取付板に当たっています。', ops: [near(id('hit-item'))] },
          { text: '一覧の行を押すと、当たる時刻まで進み、その場所が3Dに赤い丸で出ます。', ops: [press(id('hit-item')), look(id('hit-ring'))] },
        ],
      },
      {
        title: '指摘を書く',
        scenes: [
          { text: '「指摘を付ける」を押します。', ops: [press(id('hit-comment'))] },
          { text: '直し方を書いて、「付ける」を押します。', resumes: true, ops: [{ do: 'type', at: id('draft-body'), text: 'センサ台を手前へ 80 mm ずらす' }, press(id('draft-submit'))] },
          { text: '指摘は番号の付いた印になり、部品に付いて動きます。', ops: [look(id('pin-1'))] },
        ],
      },
      {
        title: '直して、完了にする',
        scenes: [
          { text: '直すために、上の「モデル作成」へ移ります。', ops: [press(id('mode-model'))] },
          { text: '左の一覧でセンサ台を選びます。', ops: [press(row('センサ台'))] },
          { text: '右の「位置」のYを−160から−240に変えます。取付板とセンサも一緒に動きます。', ops: [type(id('pos-y'), '-240'), look(part('センサ台'))] },
          { text: '「レビュー」へ戻ると、変えた後の装置で調べ直します。', ops: [press(id('mode-review')), { do: 'wait', at: id('hits-empty', '動作中に重なる部品はありません。') }] },
          { text: '重なる部品がなくなりました。', ops: [near(id('hits-empty', '動作中に重なる部品はありません。'))] },
          { text: '指摘を「完了」にします。', ops: [press(id('status-done'))] },
          { text: '上の「レビュー」の表示が「要対応なし」に変わりました。', ops: [look(id('step-review-status'))] },
        ],
      },
    ],
  },
  {
    id: 'cad',
    title: '取り込んだCADと、今の部品を入れ替える',
    start: cadStart,
    chapters: [
      {
        title: 'CAD部品と入れ替える',
        scenes: [
          { text: '「CAD取込」でファイルを取り込んだ後の画面です。左の「CAD部品と今の部品を入れ替える」を押します。', ops: [press(id('open-cad')), look(id('cad-panel'))] },
          { text: 'CAD部品ごとに、入れ替える今の部品を選びます。名前と位置が近い部品は、はじめから選ばれています。', ops: [look(id('cad-row', '製品ケース'))] },
          { text: '空いている「押し板」は、欄を押して「仮の押し板」を選び、「決定」を押します。', ops: [press({ css: '[role="combobox"][aria-label="「押し板」と入れ替える今の部品"]' }), press(option('仮の押し板')), press(id('multi-pick-done'))] },
          { text: '下のボタンを押すと、動きと指摘がCAD部品に引き継がれ、元の部品は非表示になります。', ops: [press(id('cad-move-all')), near(id('cad-progress'))] },
        ],
      },
      {
        title: '同じ動きを確かめる',
        scenes: [
          { text: '3Dの右下のボタンを押すと、装置全体が映ります。', ops: [press(id('fit-all'))] },
          { text: '上の「動作作成」へ移ります。', ops: [press(id('mode-motion'))] },
          { text: 'Spaceキーで再生すると、元の部品と同じ動きで、CAD部品が動きます。', ops: [play(2.2)] },
        ],
      },
    ],
  },
  {
    id: 'ai',
    title: 'AIに指摘を直してもらう',
    start: reviewedStart,
    chapters: [
      {
        title: 'AIに頼むときの流れを知る',
        scenes: [
          { text: '「AI連携」は、装置の直し方をCopilotなどの外部のAIに頼む機能です。このアプリとAIの2つの画面を使います。', ops: card('ai-flow', 0) },
          { text: 'アプリで作った指示を、AIに貼り付けて送ります。返ってきた回答をアプリに貼り付け、確かめてから反映します。', ops: card('ai-flow', 1, 2, 3) },
          { text: '指示と回答は、自分でコピーして貼り付けます。アプリからAIへ自動で送られることはありません。', ops: card('ai-flow', 4) },
        ],
      },
      {
        title: '頼むことと、変えてよい範囲を選ぶ',
        scenes: [
          { text: '右上の「AI連携」を開きます。', ops: [press(id('ai-open')), { do: 'wait', at: id('ai-hit') }] },
          { text: 'チェックの付いた指摘や干渉が、AIに頼む内容になります。', ops: [look({ css: 'li:has([data-testid="ai-review-1"])' })] },
          { text: '指摘の行を押すと、頼み方を決められます。', ops: [press(id('ai-review-1')), look(id('ai-review-1-detail'))] },
          { text: '「変えてよい部品」には、指摘を付けたセンサ台が入っています。欄を押すと、部品を足したり外したりできます。', ops: [look(id('ai-parts'))] },
          { text: '「AIが変更しても良い範囲」で「モデル」を選びます。動作は変えずに、部品だけを直してもらえます。', ops: [press(id('ai-scope-1-model'))] },
        ],
      },
      {
        title: '指示をコピーして、外部のAIに送る',
        scenes: [
          { text: '「回答を取り込む」のまま「指示をコピー」を押します。選んだ内容と装置の情報が、1つの文章になります。', ops: [look(id('ai-method-paste')), press(id('ai-copy'))] },
          { text: 'ここからは外部のAIの画面です。コピーした指示を貼り付けて送ります。', ops: card('ai-chat', 1, 2) },
          { text: '返ってきた回答を、説明文も含めて全部コピーします。', ops: card('ai-chat', 3, 4) },
        ],
      },
      {
        title: '回答を取り込み、確かめて反映する',
        scenes: [
          { text: 'アプリに戻り、AIの回答を貼り付けます。', ops: [{ do: 'type', at: id('ai-import-text'), text: AI_ANSWER, paste: true }] },
          { text: '「変更内容を確認」を押します。まだ装置は変わりません。', resumes: true, ops: [press(id('ai-check'))] },
          { text: 'どの部品がどう変わるかを確かめます。', resumes: true, ops: [look(id('ai-changes'))] },
          { text: 'よければ「この内容を反映する」を押します。', resumes: true, ops: [press(id('ai-apply'))] },
          { text: 'センサ台が動き、箱に当たらなくなりました。', ops: [look(part('センサ台'))] },
          { text: '反映した後も、左上のボタンで元に戻せます。', ops: [look(id('undo'))] },
        ],
      },
    ],
  },
  {
    id: 'compare',
    title: '別の案を作り、並べて比べる',
    start: slowStart,
    chapters: [
      {
        title: '案を分けて、片方だけを変える',
        scenes: [
          { text: '左上の「案1」を押し、「今の案から分ける」を選びます。', ops: [press(id('proposal-menu')), press(id('proposal-branch'))] },
          { text: '新しい案の名前を入れて、「分ける」を押します。', resumes: true, ops: [{ do: 'type', at: id('proposal-name-input'), text: '速度を上げた案' }, press(id('branch-submit'))] },
          { text: '同じ内容の案2ができ、案1はそのまま残ります。', ops: [near(id('proposal-menu'))] },
          { text: '下の表で工程を選びます。', ops: [press(id('step-1'))] },
          { text: '右の「速度」を400から800に変えます。', ops: [type(id('action-speed'), '800')] },
          { text: '案2だけが1.10秒になりました。案1は元のままです。', ops: [near(id('cycle-judge'))] },
        ],
      },
      {
        title: '並べて比べる',
        scenes: [
          { text: '右上の「案を比べる」を押すと、2つの案が横に並びます。', ops: [press(id('mode-compare'))] },
          { text: '下の表で、2つの案の時間や大きさを比べられます。', ops: [near(id('compare-cycle-2'))] },
          { text: 'Spaceキーで再生すると、2つの案が同時に動きます。', ops: [play(2.1)] },
        ],
      },
    ],
  },
  {
    id: 'save',
    title: '保存して、ほかの人に見せる・渡す',
    start: finishedStart,
    chapters: [
      {
        title: '保存する',
        scenes: [
          { text: '保存ボタンかCtrl+Sで保存します。部品も動きも指摘も、1つの.m3rファイルに入ります。', ops: [press(id('save')), { do: 'wait', at: id('save-status', '保存済み') }, near(id('file-menu'))] },
        ],
      },
      {
        title: '3Dだけを映して見せる',
        scenes: [
          { text: '右上の「見せる」を押すと、まわりの欄が消えて3Dだけになります。', ops: [press(id('presentation'))] },
          { text: '打ち合わせで、装置の動きを見せるときに使います。', ops: [play(1.1)] },
          { text: '「終わる」かEscキーで、元の画面に戻ります。', ops: [press(id('presentation-end'))] },
        ],
      },
      {
        title: '受け取ったファイルを開く',
        scenes: [
          { text: '渡すのは.m3rファイルだけです。受け取った人は、左上の装置名を押します。', ops: [press(id('file-menu'))] },
          { text: '「開く…」を選び、受け取ったファイルを読み込みます。', resumes: true, ops: [look(menu('開く…'))] },
        ],
      },
    ],
  },
];

/** 一覧の見出しと並び。利用者がやりたいことから選べるようにする。 */
export const MANUAL_GROUPS: readonly ManualGroup[] = [
  { title: 'まず一通り使ってみる', ids: ['basics'] },
  { title: '部品を置いて、装置の形を作る', ids: ['attach', 'organize', 'cad'] },
  { title: '装置に動きを付ける', ids: ['push', 'robot'] },
  { title: '問題を見つけて直す', ids: ['review', 'ai'] },
  { title: '案を比べる・人に見せる', ids: ['compare', 'save'] },
];

export const manualOf = (manualId: ManualId): Manual => MANUALS.find((m) => m.id === manualId)!;
