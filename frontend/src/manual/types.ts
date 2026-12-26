// 動画マニュアルの型。手順は「どこに何をするか」だけを書き、カーソルの動きと待ち時間は player.ts が決める。
import type { CameraView, ProjectDoc } from '../domain/types';
import type { Mode } from '../store/uiStore';

/** 再生画面（iframe）の寸法。普段の画面と同じ文字の大きさで見せるため、広い画面では等倍で映す。 */
export const STAGE_W = 1120;
export const STAGE_H = 630;

export type ManualId = 'basics' | 'attach' | 'organize' | 'push' | 'robot' | 'review' | 'cad' | 'ai' | 'compare' | 'save';

/** 操作する場所。css＝画面の部品（text があれば、その文字を含むもの）、part＝3D上の部品の名前。 */
export type Target = { css: string; text?: string } | { part: string };

export type Op =
  | { do: 'press'; at: Target; button?: 'right'; ctrl?: true }
  /** 欄に入力する。enter は最後に Enter を押す、paste は1文字ずつでなく一度に入れる */
  | { do: 'type'; at: Target; text: string; enter?: true; paste?: true }
  /** 一覧の部品を、別の部品の上へドラッグする */
  | { do: 'drag'; from: Target; to: Target }
  /** 3Dの上でドラッグして向きを変える（度） */
  | { do: 'orbit'; degrees: number }
  /** ホイールで拡大する（1より小さいほど近づく） */
  | { do: 'wheel'; scale: number }
  /** 開いた小さな画面を Esc で閉じる */
  | { do: 'escape' }
  /** 再生ボタンを押し、最後まで動かす */
  | { do: 'play' }
  /** 現れるまで待つ */
  | { do: 'wait'; at: Target }
  /** 変わったところを枠で示して、読む時間をとる。at がなければ、画面全体を見せる */
  | { do: 'look'; at?: Target };

export interface ManualStep {
  title: string;
  text: string;
  ops: Op[];
  /** 前の手順で開いた入力欄などを引き継ぐ。前の手順をやり直して始まりの画面を作る */
  resumes?: true;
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
  steps: ManualStep[];
}

export interface StageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 手順の始まりの画面。中身は再生画面の中の store の状態で、外からは読まない。 */
export type StageSnapshot = { readonly stage: unique symbol };

/** 再生画面が window に出す窓口。 */
export interface StageApi {
  load: (start: ManualStart) => void;
  resetView: () => void;
  snapshot: () => StageSnapshot;
  restore: (s: StageSnapshot) => void;
  /** 画面に出ていて、操作できる状態になっているものの位置。まだなければ null */
  rect: (t: Target) => StageRect | null;
  press: (t: Target, opts: { right?: boolean; ctrl?: boolean }) => void;
  type: (t: Target, text: string) => void;
  enter: (t: Target) => void;
  drag: (from: Target, to: Target) => Promise<void>;
  escape: () => void;
  camera: () => CameraView | null;
  setCamera: (v: CameraView) => void;
  /** 3Dを見せている範囲 */
  viewArea: () => StageRect;
  setPlaying: (on: boolean) => void;
  isPlaying: () => boolean;
  seekEnd: () => void;
  /** 手順のつながりを確かめるための、装置の内容 */
  doc: () => ProjectDoc;
}

declare global {
  interface Window {
    __manualStage?: StageApi;
  }
}
