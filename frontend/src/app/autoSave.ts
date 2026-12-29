// 自動保存と、長く保存していないときに保存を促す通知。
// 自動保存は利用者の確認なしに上書きするため、保存先が決まっていて、利用者が一度は内容を認めたファイルだけを対象にする。
import { backend, errorMessage } from '../backend';
import { serializeProject } from '../domain/serialize';
import type { ProjectDoc } from '../domain/types';
import { isDirty, useDocument } from '../store/documentStore';
import { getSetting, setSetting } from '../store/settings';
import { useUi } from '../store/uiStore';
import { dismissNotice, notify } from '../ui/feedback';
import { forgetRecovery } from './recovery';

const MINUTE = 60_000;
const TICK = 5_000;
const REMIND_AFTER = 10 * MINUTE;
const REMINDER = 'save-reminder';

/** 選べる間隔（分）。0 は自動保存しない。 */
export const AUTO_SAVE_CHOICES: readonly number[] = [1, 2, 3, 5, 10, 0];
const DEFAULT_MINUTES = 1;

export function autoSaveMinutes(): number {
  const v = getSetting('autoSaveMinutes');
  return typeof v === 'number' && AUTO_SAVE_CHOICES.includes(v) ? v : DEFAULT_MINUTES;
}
export const setAutoSaveMinutes = (v: number) => setSetting('autoSaveMinutes', v);

/** 保存していない変更ができた時刻。未変更なら null */
let since: number | null = null;
let remindAt = 0;
let retryAt = 0;
/** 自動保存に失敗した理由。同じ通知を繰り返さないためにも使う */
let failure: string | null = null;
let running: Promise<void> | null = null;
let paused = 0;
/** 利用者が「保存せずに続ける」を選んだ内容 */
let declined: ProjectDoc | null = null;

/** 実行中の自動保存が終わるのを待つ。 */
export const settleAutoSave = async () => void (await running);

/** 保存するかを尋ねている間に、答えを待たず保存してしまわないようにする。 */
export async function withoutAutoSave<T>(fn: () => Promise<T>): Promise<T> {
  paused++;
  try {
    return await fn();
  } finally {
    paused--;
  }
}

/** 保存しないと決めた内容は、次に編集するまで自動保存しない。 */
export const declineAutoSave = (doc: ProjectDoc) => void (declined = doc);

async function run(minutes: number) {
  const { doc, filePath, session } = useDocument.getState();
  const current = () => useDocument.getState().session === session;
  try {
    const res = await backend.autoSave!(serializeProject(doc), filePath!);
    if (!current()) return;
    useDocument.getState().markSaved(doc, res.path);
    forgetRecovery();
  } catch (e) {
    if (!current()) return;
    const message = errorMessage(e);
    useDocument.getState().setSave({ status: 'error', message: `自動保存できませんでした：${message}` });
    retryAt = Date.now() + minutes * MINUTE;
    if (message !== failure)
      notify('error', '自動保存できませんでした', `${message}。編集内容は画面に残っています。別の場所に残すには「名前を付けて保存」（Ctrl+Shift+S）を使ってください。「上書き保存」では、今あるファイルを .m3r.bak に残して置き換えます。`);
    failure = message;
  }
}

function reminderBody(minutes: number): string {
  const { filePath, holdAutoSave } = useDocument.getState();
  if (failure) return `自動保存に失敗しています（${failure}）。`;
  if (!minutes || !backend.autoSave) return '今の内容を保存してください。';
  if (!filePath) return '保存先がまだ決まっていません。一度保存すると、以後は自動で保存します。';
  if (holdAutoSave) return '内容を確認して一度保存すると、以後は自動で保存します。';
  return '今の内容を保存してください。';
}

function tick(save: () => void) {
  const st = useDocument.getState();
  if (since === null || running || paused || st.save.status === 'saving' || useUi.getState().busy) return;
  const now = Date.now();
  const minutes = autoSaveMinutes();
  if (minutes && backend.autoSave && st.filePath && !st.holdAutoSave && st.doc !== declined && now >= Math.max(since + minutes * MINUTE, retryAt)) {
    running = run(minutes).finally(() => (running = null));
    return;
  }
  // 会議で見せている間は、画面に重ねない
  if (now < remindAt || useUi.getState().presentation) return;
  const later = () => void (remindAt = Date.now() + REMIND_AFTER);
  later();
  notify('warning', '10分以上、保存していない変更があります', reminderBody(minutes), {
    timeout: -1,
    key: REMINDER,
    actions: [
      { label: '保存する', primary: true, run: save },
      { label: 'あとで', run: later },
    ],
  });
}

/** save は、通知の「保存する」で呼ぶ通常の保存。 */
export function startAutoSave(save: () => void) {
  const restart = () => {
    since = isDirty(useDocument.getState()) ? Date.now() : null;
    remindAt = Date.now() + REMIND_AFTER;
    retryAt = 0;
    failure = null;
  };
  restart();
  const stop = useDocument.subscribe((s, prev) => {
    if (s.doc === prev.doc && s.savedDoc === prev.savedDoc) return;
    const saved = s.savedDoc !== prev.savedDoc || !isDirty(s);
    if (saved) dismissNotice(REMINDER);
    if (saved || since === null) restart();
  });
  const id = window.setInterval(() => tick(save), TICK);
  return () => {
    stop();
    window.clearInterval(id);
  };
}
