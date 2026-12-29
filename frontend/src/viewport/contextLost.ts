import type { WebGLRenderer } from 'three';
import { notify } from '../ui/feedback';

/** 3D の描画が止まったことと、編集内容を失わずに復旧する方法を知らせる。 */
export function warnOnContextLost(gl: WebGLRenderer) {
  gl.domElement.addEventListener('webglcontextlost', () => {
    // 画面を閉じるときの破棄でも呼ばれるため、表示中だけ知らせる
    if (gl.domElement.isConnected)
      notify(
        'error',
        '3D表示が停止しました',
        'グラフィックのメモリ不足などで描画できません。編集内容は残っています。保存してからアプリを再起動してください。繰り返す場合は、モデルを分けるか部品を減らして取り込んでください。',
      );
  });
}
