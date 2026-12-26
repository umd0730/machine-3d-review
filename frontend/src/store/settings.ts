// 利用者ごとの設定（テーマ・作成者名・色・接続するAI・取込時の上方向・自動保存の間隔・新しいバージョンの確認・初めての案内を見たか）。プロジェクトには含めない。
// 画面を作る前に main.tsx が読み込むため、各 store は起動時から同期的に参照できる。

export type SettingKey = 'theme' | 'author' | 'colors' | 'mcpClient' | 'upAxes' | 'autoSaveMinutes' | 'updateCheck' | 'skippedVersion' | 'manualIntro';
type Save = (key: SettingKey, value: unknown) => Promise<void>;

let values: Record<string, unknown> = {};
let save: Save = async () => {};
let onError: (e: unknown) => void = (e) => console.warn('設定を保存できません', e);
// 続けて変更したとき、古い値が後から書かれないよう順番に保存する
let queue: Promise<void> = Promise.resolve();

export function initSettings(initial: Record<string, unknown>, saver: Save) {
  values = initial;
  save = saver;
}

export function onSettingsError(cb: (e: unknown) => void) {
  onError = cb;
}

export const getSetting = (key: SettingKey): unknown => values[key];

/** 値を変えて保存する。保存に失敗しても、起動中は新しい値を使う。 */
export function setSetting(key: SettingKey, value: unknown) {
  values = { ...values, [key]: value };
  queue = queue.then(() => save(key, value)).catch((e: unknown) => onError(e));
}
