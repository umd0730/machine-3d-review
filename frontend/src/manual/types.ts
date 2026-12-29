// 動画マニュアルの型。手順は「どこに何をするか」だけを書き、カーソルの動きと待ち時間は player.ts が決める。
import type { CameraView, ProjectDoc, Vec3 } from '../domain/types';
import type { Mode } from '../store/uiStore';

/** 再生画面（iframe）の寸法。普段の画面全体を縮めて見せ、細かいところだけ近づく。 */
export const STAGE_W = 1600;
export const STAGE_H = 900;

export type ManualId = 'basics' | 'attach' | 'organize' | 'push' | 'robot' | 'review' | 'cad' | 'ai' | 'compare' | 'save';

/** アプリの外で行うことを見せる絵。ai-flow＝AI連携の流れ、ai-chat＝外部のAIの画面 */
export type CardName = 'ai-flow' | 'ai-chat';

/** 操作する場所。css＝画面の部品（text があれば、その文字を含むもの）、part＝3D上の部品の名前。 */
export type Target = { css: string; text?: string } | { part: string };

export type Op =
  | { do: 'press'; at: Target; button?: 'right'; ctrl?: true }
  /** 欄に入力する。enter は最後に Enter を押す、paste は1文字ずつでなく一度に入れる */
  | { do: 'type'; at: Target; text: string; enter?: true; paste?: true }
  /** 一覧の部品を、別の部品の上へドラッグする */
  | { do: 'drag'; from: Target; to: Target }
  /** 左の一覧の部品を、3Dの上へドラッグして置く。to は部品の底の中心（装置全体の座標、mm） */
  | { do: 'place'; from: Target; to: Vec3 }
  /** 3Dの上でドラッグして向きを変える（度） */
  | { do: 'orbit'; degrees: number }
  /** 3Dの上でドラッグして、見る位置をずらす（再生画面の px）。ボタンは2通りある */
  | { do: 'pan'; button: 'right' | 'wheel'; x: number; y: number }
  /** ホイールで拡大する（1より小さいほど近づく） */
  | { do: 'wheel'; scale: number }
  /** 開いた小さな画面を Esc で閉じる */
  | { do: 'escape' }
  /** 装置の動きを最後まで再生する。seconds は、そのときのサイクルタイム */
  | { do: 'play'; seconds: number }
  /** 現れるまで待つ */
  | { do: 'wait'; at: Target }
  /** 変わったところを枠で示して、読む時間をとる。near は近づいて見せる。at がなければ、画面全体を見せる */
  | { do: 'look'; at?: Target; near?: true }
  /** アプリの外で行うことを、絵で見せる（cards.ts の step 番目）。アプリの操作をする場面では消える */
  | { do: 'card'; card: CardName; step: number };

/** 文1つと、その文のとおりの操作。 */
export interface ManualScene {
  text: string;
  ops: Op[];
  /** 前の場面で開いた入力欄などを引き継ぐ。途中から見るときは、前の場面をやり直して始まりの画面を作る */
  resumes?: true;
}

/** 左に並ぶ区切り。 */
export interface ManualChapter {
  title: string;
  scenes: ManualScene[];
}

/** 取込CADの代わりに再生画面で作る形状。寸法は mm、位置は部品の原点から。 */
export interface StageShape {
  size: [number, number, number];
  offset?: [number, number, number];
  color?: string;
  /** 円柱にする向き。size は外形の寸法 */
  round?: 'x' | 'y' | 'z';
}
export interface StageCad {
  file: string;
  name: string;
  parts: { path: string; name: string; position: [number, number, number]; color: string; shapes: StageShape[] }[];
}

export interface ManualStart {
  doc: ProjectDoc;
  mode: Mode;
  cad?: StageCad;
}

export interface Manual {
  id: ManualId;
  title: string;
  start: () => ManualStart;
  chapters: ManualChapter[];
}

/** 一覧での分け方。題名は、利用者がやりたいことにする */
export interface ManualGroup {
  title: string;
  ids: ManualId[];
}

export interface StageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StageItem extends StageRect {
  /** 見えている文字。なければ読み上げ用の名前 */
  name: string;
  /** 選ばれている・開いている・押せない、などの状態 */
  state: string;
}

/** 場面の始まりの画面。中身は再生画面の中の store の状態で、外からは読まない。 */
export type StageSnapshot = { readonly stage: unique symbol };

/** 再生画面が window に出す窓口。 */
export interface StageApi {
  load: (start: ManualStart) => void;
  resetView: () => void;
  /** 3Dを描くか。見せずに操作する間は描かず、描画の遅いPCでも準備を待たせない。場所の計算は続ける */
  draw: (on: boolean) => void;
  snapshot: () => StageSnapshot;
  restore: (s: StageSnapshot) => void;
  /** 画面に出ていて、操作できる状態になっているものの位置。まだなければ null */
  rect: (t: Target) => StageRect | null;
  /** 3Dの位置（装置全体の座標、mm）が、画面のどこに映るか */
  spot: (at: Vec3) => { x: number; y: number };
  press: (t: Target, opts: { right?: boolean; ctrl?: boolean }) => void;
  type: (t: Target, text: string) => void;
  enter: (t: Target) => void;
  drag: (from: Target, to: Target) => Promise<void>;
  /** 一覧の部品をつかむ。3Dに置いたときの形は、2〜3フレーム後に用意される */
  pick: (from: Target) => void;
  /** つかんだ部品を to に置くときの、カーソルの位置と、部品が映る範囲 */
  landing: (to: Vec3) => { at: { x: number; y: number }; rect: StageRect } | null;
  /** つかんだ部品を、画面の位置へ動かす。drop ならそこで放す */
  carry: (at: { x: number; y: number }, drop?: boolean) => void;
  escape: () => void;
  camera: () => CameraView | null;
  setCamera: (v: CameraView) => void;
  /** 画面の上で (x, y) px だけドラッグして、見る位置をずらした後の視点 */
  panned: (v: CameraView, x: number, y: number) => CameraView;
  /** 3Dを見せている範囲 */
  viewArea: () => StageRect;
  /** 出ているボタン・欄・文字。説明文で隠さないためと、勝手に動いたことを見つけるために使う */
  ui: () => StageItem[];
  /** 装置を変えた後の干渉の調べ直しが、まだ終わっていないか。終わると、上の帯や一覧の表示が変わる */
  checking: () => boolean;
  /** 映っている3Dの部品の範囲 */
  parts: () => StageRect[];
  /** 前の場面で出た知らせを消す */
  tidy: () => void;
  /** 装置の動きの長さ（秒）。比べる画面では、並べた案のうち最も長いもの */
  cycle: () => number;
  setTime: (seconds: number) => void;
  /** 手順のつながりを確かめるための、装置の内容 */
  doc: () => ProjectDoc;
}

declare global {
  interface Window {
    __manualStage?: StageApi;
  }
}
