// 異常終了に備えた復旧データの書き込みと片付け。
// 利用者が「保存せずに」終了・切替を選んだら、復旧データも消す（次の起動で復元を尋ねないため）。
import { backend } from '../backend';
import { serializeProject } from '../domain/serialize';
import type { ProjectDoc } from '../domain/types';
import { isDirty, useDocument } from '../store/documentStore';

const INTERVAL = 20_000;

let lastWritten: ProjectDoc | null = null;
/** 今の編集内容の復旧データがあるか。起動時に判断を保留した前回分は含めない（勝手に消さない）。 */
let owned = false;
let paused = false;
let pending: Promise<void> = Promise.resolve();

/** 復元した内容は、以後このセッションの復旧データとして扱う。 */
export function adoptRecovery() {
  owned = true;
}

/** このセッションで書いた復旧データを消す。書き込み中なら終わるのを待つ。 */
export async function clearOwnRecovery(): Promise<void> {
  if (!owned) return;
  owned = false;
  lastWritten = null;
  await pending;
  try {
    await backend.discardRecovery();
  } catch (e) {
    owned = true; // 次の機会にもう一度消す
    console.warn('復旧データを削除できませんでした', e);
  }
}

/**
 * 保存で復旧データが消えたことを記録し、保存中に続けた編集を次の機会に書き直せるようにする。
 * 定期の書き込みが保存と重なると、保存で消えた後に復旧データができ、次の起動で復元を尋ねてしまう。
 * 未保存の変更がなければ、もう一度消しておく。
 */
export function forgetRecovery() {
  lastWritten = null;
  if (!isDirty(useDocument.getState())) void clearOwnRecovery();
}

/** 終了処理の間、復旧データを書き直さないようにする。 */
export function pauseRecovery(v: boolean) {
  paused = v;
}

/** 未保存の変更を定期的に復旧用データへ書き出す。 */
export function startRecoveryTimer() {
  const id = window.setInterval(() => {
    if (paused) return;
    const st = useDocument.getState();
    if (!isDirty(st)) {
      void clearOwnRecovery();
      return;
    }
    if (st.doc === lastWritten) return;
    lastWritten = st.doc;
    owned = true;
    pending = backend.writeRecovery(serializeProject(st.doc), st.filePath).catch(() => {
      /* 復旧データの書き込み失敗は編集を止めない */
    });
  }, INTERVAL);
  return () => window.clearInterval(id);
}
