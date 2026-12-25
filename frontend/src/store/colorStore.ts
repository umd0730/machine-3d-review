// 利用者が作った色の履歴。装置をまたいで使えるよう、文書ではなく利用者の設定に保存する。
import { create } from 'zustand';
import { getSetting, setSetting } from './settings';

export const RECENT_LIMIT = 32;

interface ColorState {
  /** 新しい順 */
  recent: string[];
  addRecent: (hex: string) => void;
}

const list = (v: unknown[]): string[] =>
  [...new Set(v.filter((c): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)).map((c) => c.toLowerCase()))].slice(0, RECENT_LIMIT);

function load(): string[] {
  const v = getSetting('colors') as { recent?: unknown; saved?: unknown } | null | undefined;
  const array = (x: unknown) => (Array.isArray(x) ? x : []);
  // 以前の「登録色」（saved）は、最近の色の後ろに並べて引き継ぐ
  return list([...array(v?.recent), ...array(v?.saved)]);
}

export const useColors = create<ColorState>((set, get) => ({
  recent: load(),
  addRecent: (hex) => {
    const recent = list([hex, ...get().recent]);
    set({ recent });
    setSetting('colors', { recent });
  },
}));
