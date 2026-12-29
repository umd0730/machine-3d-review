// 3D 表示の撮影。利用者が見ている視点・再生時刻を変えずに、指定した時刻と視点の画像を作る。
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { Vector3, type Object3D, type PerspectiveCamera } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { CameraView } from '../domain/types';
import { useUi } from '../store/uiStore';
import { applyPoses, cameraApi, type ViewName } from './controllers';

/** 選択枠・ギズモなど、撮影に写さないものに付ける印。 */
export const EDITING_AID = { editingAid: true } as const;

export interface CaptureOptions {
  time: number;
  /** current は今の向き。partIds があれば、その部品に合わせる */
  view: 'current' | ViewName | CameraView;
  partIds?: string[];
  /** 画像の幅（px）の上限 */
  maxWidth: number;
}

export interface Capture {
  data: string; // PNG（base64）
  mimeType: 'image/png';
  width: number;
  height: number;
  camera: CameraView;
}

export const captureApi = {
  capture: (_o: CaptureOptions): Capture => {
    throw new Error('3D表示の準備ができていません。少し待ってから、もう一度実行してください');
  },
};

export function CaptureBridge() {
  const { gl, scene } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const controls = useThree((s) => s.controls) as unknown as OrbitControlsImpl | null;

  useEffect(() => {
    if (!controls) return;
    const unavailable = captureApi.capture;
    captureApi.capture = ({ time, view, partIds, maxWidth }) => {
      if (gl.getContext().isContextLost()) throw new Error('3D表示が停止しているため撮影できません。アプリの再起動が必要です');
      const hidden: Object3D[] = [];
      scene.traverse((o) => {
        if (o.userData.editingAid && o.visible) hidden.push(o);
      });
      try {
        for (const o of hidden) o.visible = false;
        applyPoses(time);
        scene.updateMatrixWorld(true);

        const shot = camera.clone();
        shot.clearViewOffset(); // パネルを避けるための画面のずらしは使わない
        const target = new Vector3();
        const framed = typeof view === 'object' ? view : view === 'current' && !partIds?.length ? null : cameraApi.frame(view === 'current' ? null : view, partIds);
        if (framed) {
          shot.position.set(...framed.position);
          target.set(...framed.target);
          // 部品だけを画面いっぱいに映すと位置関係が分からないため、周りも入れる
          if (partIds?.length && typeof view !== 'object') shot.position.sub(target).multiplyScalar(1.5).add(target);
          shot.lookAt(target);
        } else target.copy(controls.target);
        const d = shot.position.distanceTo(target);
        shot.near = Math.max(5, d / 8000);
        shot.far = Math.max(200_000, d * 10);
        shot.updateProjectionMatrix();
        shot.updateMatrixWorld(true);
        // 描画から読み出しまでを同じ処理の中で済ませるため、利用者の画面には表示されない
        gl.render(scene, shot);

        const src = gl.domElement;
        const scale = Math.min(1, maxWidth / src.width);
        const out = document.createElement('canvas');
        out.width = Math.max(1, Math.round(src.width * scale));
        out.height = Math.max(1, Math.round(src.height * scale));
        const ctx = out.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(src, 0, 0, out.width, out.height);
        const r = (v: Vector3): CameraView['position'] => [Math.round(v.x), Math.round(v.y), Math.round(v.z)];
        return {
          data: out.toDataURL('image/png').split(',')[1],
          mimeType: 'image/png',
          width: out.width,
          height: out.height,
          camera: { position: r(shot.position), target: r(target) },
        };
      } finally {
        for (const o of hidden) o.visible = true;
        applyPoses(useUi.getState().time);
        scene.updateMatrixWorld(true);
        gl.render(scene, camera);
      }
    };
    return () => {
      captureApi.capture = unavailable;
    };
  }, [gl, scene, camera, controls]);
  return null;
}
