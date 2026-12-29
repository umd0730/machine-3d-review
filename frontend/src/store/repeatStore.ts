// 1つ前の操作。今選んでいる部品へ繰り返せるよう、操作の種類と量だけを覚える。装置のファイルには保存しない。
import { create } from 'zustand';

export interface LastOperation {
  label: string;
  /** 部品を選んでいるときだけ繰り返せるか */
  needsParts: boolean;
  run: () => void;
}

export const useRepeat = create<{ last: LastOperation | null }>(() => ({ last: null }));

export const rememberOperation = (label: string, run: () => void, needsParts = true) => useRepeat.setState({ last: { label, needsParts, run } });
