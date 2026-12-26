// マニュアルの内容。1本で1つの作業を最初から最後まで見せ、各手順は前の手順が終わった画面から始める。
// 文は「どこを押すか」「押すとどうなるか」だけを、画面に出ている言葉で書く。
import { AI_ANSWER, cadStart, finishedStart, floatingSensor, looseSensor, obstacleStart, pusherStart, reviewedStart, robotStart, sampleStart, slowStart } from './starts';
import type { Manual, ManualId, Op, Target } from './types';

const id = (testId: string, text?: string): Target => ({ css: `[data-testid="${testId}"]`, text });
const menu = (text: string): Target => ({ css: '[role="menuitem"]', text });
const option = (text: string): Target => ({ css: '[role="option"]', text });
const row = (text: string): Target => ({ css: '[role="treeitem"]', text });
const inPanel = (text: string): Target => ({ css: '[data-testid="right-panel"] button', text });
const part = (name: string): Target => ({ part: name });

const press = (at: Target): Op => ({ do: 'press', at });
const look = (at: Target): Op => ({ do: 'look', at });
const type = (at: Target, text: string): Op => ({ do: 'type', at, text, enter: true });
const play: Op = { do: 'play' };
const escape: Op = { do: 'escape' };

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
    steps: [
      {
        title: '架台を置く',
        text: '左上の装置名を押し、「新しい装置」を選びます。左の一覧で「架台」を押すと、中央に置かれます。',
        ops: [press(id('file-menu')), press(menu('新しい装置')), press(id('add-frame')), look(part(FRAME))],
      },
      {
        title: '架台にコンベアを載せる',
        text: '架台が選ばれたまま「ベルト」を押すと、天板の上に載ります。',
        ops: [press(id('add-conveyor')), look(part(CONVEYOR))],
      },
      {
        title: '運ぶ箱を載せる',
        text: '続けて「直方体」を押すと、ベルトの中央に載ります。右の「位置」のXを−400にすると、左の端へ移ります。',
        ops: [press(id('add-box')), look(part(BOX)), type(id('pos-x'), '-400'), look(part(BOX))],
      },
      {
        title: '向きを変えて見る',
        text: '3Dの上でドラッグすると向きが変わり、ホイールを回すと大きさが変わります。右下のボタンで、装置全体が映る位置に戻ります。',
        ops: [{ do: 'orbit', degrees: 60 }, { do: 'orbit', degrees: -60 }, { do: 'wheel', scale: 0.62 }, press(id('fit-all'))],
      },
      {
        title: 'コンベアを動かす',
        text: '上の「動作作成」へ移り、コンベアを選んで「この部品の動きを作る」を押します。「コンベアの端まで」を押すと、箱が右の端に着くまでの長さになります。',
        ops: [press(id('mode-motion')), press(part(CONVEYOR)), press(id('make-motion')), press(id('travel-end')), look(id('step-1'))],
      },
      {
        title: '目標の時間と比べる',
        text: '再生すると、運び終わるまでに2.10秒かかります。「目標時間を決める」を押して1.5と入れると、目標を超えているため時間が赤くなります。',
        ops: [play, press(id('cycle-judge')), type(targetInput, '1.5'), escape, look(id('cycle-judge'))],
      },
      {
        title: '速度を上げる',
        text: '表の工程を選び、右の「速度」を400から800に変えます。1.10秒になり、目標に収まります。',
        ops: [press(id('step-1')), type(id('action-speed'), '800'), look(id('cycle-judge')), play],
      },
      {
        title: '部品どうしが当たらないか調べる',
        text: '「レビュー」へ移ると、動いている間に部品が重ならないかを自動で調べます。重なる部品があれば、左の一覧に出ます。',
        ops: [press(id('mode-review')), look(id('hits-empty', '動作中に重なる部品はありません。'))],
      },
      {
        title: '保存する',
        text: '左上の保存ボタンかCtrl+Sで保存します。最初だけ、保存する場所と名前を決める画面が出ます。',
        ops: [press(id('save')), { do: 'wait', at: id('save-status', '保存済み') }, look(id('file-menu'))],
      },
    ],
  },
  {
    id: 'attach',
    title: 'すき間をなくして、部品どうしを付ける',
    start: floatingSensor,
    steps: [
      {
        title: '部品を選び、すき間を見る',
        text: '3Dでセンサ台を選びます。右の「まわりとのすき間」に、向かい合う部品までの長さが出ます。センサ台は架台から60 mm浮いています。',
        ops: [press(part('センサ台')), look(id('contacts'))],
      },
      {
        title: '架台の上に下ろす',
        text: '「下」の行の「付ける」を押すと、センサ台が天板まで下がり、表示が「密着」に変わります。',
        ops: [press({ css: '[data-testid="contact--z"] button' }), look(id('contact--z', '密着'))],
      },
      {
        title: 'コンベアの横に付ける',
        text: '同じように「奥」の行の「付ける」を押すと、コンベアの側面に付きます。上に載っているセンサも一緒に動きます。',
        ops: [press({ css: '[data-testid="contact-+y"] button' }), look(id('contact-+y', '密着')), look(part('センサ台'))],
      },
    ],
  },
  {
    id: 'organize',
    title: '部品をまとめ、動かないように固定する',
    start: looseSensor,
    steps: [
      {
        title: '2つの部品をまとめる',
        text: '左の一覧でセンサ台を選び、Ctrlを押しながらセンサも選びます。右の「グループ化」を押すと、1つのグループになります。',
        ops: [press(row('センサ台')), { do: 'press', at: row(SENSOR), ctrl: true }, press(inPanel('グループ化')), look(row('グループ'))],
      },
      {
        title: '架台と一緒に動くようにする',
        text: 'グループを、一覧の「架台 1」の上へドラッグします。架台の下に入り、架台を動かすと一緒に動くようになります。',
        ops: [{ do: 'drag', from: row('グループ'), to: row(FRAME) }, look(row('グループ'))],
      },
      {
        title: '架台を動かして確かめる',
        text: '架台を選び、「位置」のXを100にします。コンベアもセンサも、架台に付いて動きます。',
        ops: [press(row(FRAME)), type(id('pos-x'), '100'), look(part(FRAME))],
      },
      {
        title: '架台を固定する',
        text: '一覧の架台を右クリックし、「ロック（誤操作を防ぐ）」を選びます。位置や寸法を変えられなくなり、鍵の印が付きます。同じ場所から解除できます。',
        ops: [{ do: 'press', at: row(FRAME), button: 'right' }, press(menu('ロック（誤操作を防ぐ）')), look(row(FRAME))],
      },
    ],
  },
  {
    id: 'push',
    title: 'シリンダで箱を横へ押し出す',
    start: pusherStart,
    steps: [
      {
        title: 'シリンダの動きを作る',
        text: 'シリンダを選び、「この部品の動きを作る」を押します。コンベアの工程が終わった後に始まり、前にある箱も一緒に運ぶ設定になります。',
        ops: [press(part(PUSHER)), press(id('make-motion')), look(id('carry-section'))],
      },
      {
        title: '押し出す長さを決める',
        text: '「移動量」を250にします。はじめの20 mmで箱に当たり、残りの230 mmで箱を受け台へ押します。',
        ops: [type(id('action-distance'), '250'), look(id('step-2'))],
      },
      {
        title: 'シリンダを戻す',
        text: '「戻りの工程を足す」を押すと、同じ長さだけ戻る工程が続きに入ります。箱は受け台に残ります。',
        ops: [press(id('add-return')), look(id('step-3'))],
      },
      {
        title: '再生して確かめる',
        text: '再生ボタンかSpaceキーで、コンベアからシリンダまでを通して動かします。',
        ops: [play],
      },
    ],
  },
  {
    id: 'robot',
    title: 'ロボットで箱を取り、コンテナに置く',
    start: robotStart,
    steps: [
      {
        title: 'ロボットを選ぶ',
        text: 'ロボットを選び、右の「取って置く工程を作る」を押します。',
        ops: [press(part('ロボット')), press(id('open-pick-place')), look(id('right-panel'))],
      },
      {
        title: '運ぶ箱と置く場所を選ぶ',
        text: '「運ぶワーク」で箱を、「置く位置」でコンテナの上を選びます。',
        ops: [press(id('pp-work')), press(option('箱')), press(id('pp-place')), press(option('「コンテナ」の上')), look(id('pp-place'))],
      },
      {
        title: '工程を作る',
        text: '「工程を作る」を押すと、取りに行く動きから戻る動きまで、8つの工程が下の表に入ります。',
        resumes: true,
        ops: [press(id('pp-create')), look(id('step-table'))],
      },
      {
        title: '再生して確かめる',
        text: '再生すると、ロボットが箱を持ち上げてコンテナに置きます。置く位置を直すときは、表で工程を選び、右の「動かす先」で変えます。',
        ops: [play],
      },
    ],
  },
  {
    id: 'review',
    title: '部品が当たる場所を見つけ、直して記録に残す',
    start: obstacleStart,
    steps: [
      {
        title: '当たる部品を調べる',
        text: '「レビュー」へ移ると、動いている間に重なる部品を自動で調べます。ここでは、箱がセンサの取付板に当たっています。',
        ops: [press(id('mode-review')), look(id('hit-item'))],
      },
      {
        title: '当たる場所を見る',
        text: '一覧の行を押すと、当たる時刻まで進み、その場所が3Dに赤い丸で出ます。',
        ops: [press(id('hit-item')), { do: 'wait', at: id('hit-ring') }, { do: 'look' }],
      },
      {
        title: '指摘を書く',
        text: '「指摘にする」を押し、直し方を書いて「付ける」を押します。指摘は番号の付いた印になり、部品に付いて動きます。',
        ops: [press(id('hit-comment')), { do: 'type', at: id('draft-body'), text: 'センサ台を手前へ 80 mm ずらす' }, press(id('draft-submit')), look(id('review-item-1'))],
      },
      {
        title: '部品をずらす',
        text: '「モデル作成」へ戻ってセンサ台を選び、「位置」のYを−160から−240に変えます。取付板とセンサも一緒に動きます。',
        ops: [press(id('mode-model')), press(row('センサ台')), type(id('pos-y'), '-240'), look(part('センサ台'))],
      },
      {
        title: 'もう一度調べて、完了にする',
        text: '「レビュー」へ戻ると、変えた後の装置で調べ直します。重なりがなくなったので、指摘を「完了」にします。',
        ops: [press(id('mode-review')), look(id('hits-empty', '動作中に重なる部品はありません。')), press(id('status-done')), look(id('step-review-status'))],
      },
    ],
  },
  {
    id: 'cad',
    title: '仮の部品を、取り込んだCADに差し替える',
    start: cadStart,
    steps: [
      {
        title: '差し替えの画面を開く',
        text: '「CAD」からファイルを取り込んだ後の画面です。動きの付いた仮の部品があると、左に「仮部品をCAD部品に差し替える」が出るので、押して開きます。',
        ops: [press(id('open-cad')), look(id('cad-panel'))],
      },
      {
        title: '差し替える相手を選ぶ',
        text: '名前や位置が近いCAD部品があれば、はじめから選ばれています。空いている「仮の押し板」は、欄を押して「押し板」を選びます。',
        ops: [press({ css: '[data-testid="cad-row"] [role="combobox"]', text: 'CAD部品を選ぶ' }), press(option('押し板')), look(id('cad-move-all'))],
      },
      {
        title: 'まとめて差し替える',
        text: '下のボタンを押すと、動きがCAD部品に移り、仮の部品は隠れます。元のCADファイルは変わりません。',
        ops: [press(id('cad-move-all')), look(id('cad-progress'))],
      },
      {
        title: '同じ動きを確かめる',
        text: '右下のボタンで装置全体を映し、「動作作成」で再生します。仮の部品に付けた動きのまま、CAD部品が動きます。',
        ops: [press(id('fit-all')), press(id('mode-motion')), play],
      },
    ],
  },
  {
    id: 'ai',
    title: 'AIに指摘を直してもらう',
    start: reviewedStart,
    steps: [
      {
        title: '直してほしい指摘を確かめる',
        text: '右上の「AI」を開きます。完了していない指摘には、はじめから印が付いています。今回は直さないものがあれば、印を外します。',
        ops: [press(id('ai-open')), look(id('ai-targets'))],
      },
      {
        title: '指示をAIに渡す',
        text: '「指示をコピー」を押し、CopilotなどのAIに貼り付けて送ります。このアプリからAIへ送られることはありません。',
        ops: [press(id('ai-copy')), look(id('ai-copy'))],
      },
      {
        title: 'AIの回答を貼り付ける',
        text: '返ってきた回答を、説明の文も含めてそのまま貼り付け、「変更内容を確認」を押します。',
        ops: [{ do: 'type', at: id('ai-import-text'), text: AI_ANSWER, paste: true }, press(id('ai-check')), look(id('ai-changes'))],
      },
      {
        title: '確かめてから反映する',
        text: 'どの部品がどう変わるかを見て、よければ「この内容を反映する」を押します。反映した後も、元に戻せます。',
        resumes: true,
        ops: [press(id('ai-apply')), look(part('センサ台'))],
      },
    ],
  },
  {
    id: 'compare',
    title: '別の案を作り、並べて比べる',
    start: slowStart,
    steps: [
      {
        title: '今の案から分ける',
        text: '左上の「案1」を押して「今の案から分ける」を選び、名前を付けます。同じ内容の案2ができ、案1はそのまま残ります。',
        ops: [press(id('proposal-menu')), press(id('proposal-branch')), { do: 'type', at: id('proposal-name-input'), text: '速度を上げた案' }, press(id('branch-submit')), look(id('proposal-menu'))],
      },
      {
        title: '案2だけを変える',
        text: '表の工程を選び、速度を400から800に変えます。変わるのは案2だけです。',
        ops: [press(id('step-1')), type(id('action-speed'), '800'), look(id('cycle-judge'))],
      },
      {
        title: '並べて比べる',
        text: '右上の「案を比べる」を押すと、2つの案が横に並びます。下の表で時間や大きさを比べられ、再生すると同時に動きます。',
        ops: [press(id('mode-compare')), look(id('compare-cycle-2')), play],
      },
    ],
  },
  {
    id: 'save',
    title: '保存して、ほかの人に見せる・渡す',
    start: finishedStart,
    steps: [
      {
        title: '保存する',
        text: '保存ボタンかCtrl+Sで保存します。部品も動きも指摘も、1つの.m3rファイルに入ります。',
        ops: [press(id('save')), { do: 'wait', at: id('save-status', '保存済み') }, look(id('file-menu'))],
      },
      {
        title: '3Dだけを映して見せる',
        text: '右上の「見せる」を押すと、まわりの欄が消えて3Dだけになります。打ち合わせで動きを見せるときに使い、「終わる」で戻ります。',
        ops: [press(id('presentation')), play, press(id('presentation-end'))],
      },
      {
        title: '受け取ったファイルを開く',
        text: '渡すのは.m3rファイルだけです。受け取った人は、装置名を押して「開く…」から読み込みます。',
        ops: [press(id('file-menu')), look(menu('開く…')), escape],
      },
    ],
  },
];

export const manualOf = (manualId: ManualId): Manual => MANUALS.find((m) => m.id === manualId)!;
