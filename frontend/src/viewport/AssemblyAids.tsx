// 位置合わせの補助表示：選択中の部品が触れている面・重なっている範囲と、「面を合わせる」で選んだ面。
import { useEffect, useMemo } from 'react';
import { Quaternion, Vector3 } from 'three';
import { useShallow } from 'zustand/react/shallow';
import { FLOOR_ID, touches, type Neighbor } from '../domain/contact';
import { useAssets } from '../importers/assetStore';
import { useDocument } from '../store/documentStore';
import { useUi } from '../store/uiStore';
import { refreshContacts, useContacts } from './assembly';

const noRaycast = () => null;

/** 部品・文書・再生時刻が変わったら、まわりとの位置を計算し直す。 */
export function ContactWatcher() {
  const selection = useUi((s) => s.selection);
  const time = useUi((s) => (s.playing ? -1 : s.time));
  const revision = useDocument((s) => s.revision);
  const assets = useAssets((s) => s.entries);
  useEffect(() => {
    if (time < 0) return;
    // 形状が3Dに反映された後に計算する。連続した変更では最後の1回だけにする
    const t = setTimeout(refreshContacts, 60);
    return () => clearTimeout(t);
  }, [selection, time, revision, assets]);
  return null;
}

function Patch({ n, light }: { n: Neighbor; light: boolean }) {
  const size = n.patch.getSize(new Vector3());
  const center = n.patch.getCenter(new Vector3());
  const color = touches(n) ? (light ? '#0f9d63' : '#3ddc97') : '#ff4d5e';
  return (
    <mesh position={center} raycast={noRaycast} renderOrder={10}>
      <boxGeometry args={[Math.max(size.x, 1.5), Math.max(size.y, 1.5), Math.max(size.z, 1.5)]} />
      <meshBasicMaterial color={color} transparent opacity={0.62} depthTest={false} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/** 触れている面を緑、重なっている範囲を赤で示す。 */
export function ContactPatches() {
  const shown = useUi((s) => !s.playing && !s.aiOpen && !s.presentation && ((s.mode === 'model' && s.modelPanel !== 'cad') || s.tool === 'move') && s.tool !== 'mate' && s.tool !== 'comment');
  const selected = useUi((s) => (s.selection.length === 1 ? s.selection[0] : null));
  const light = useUi((s) => s.theme === 'light');
  const list = useContacts(useShallow((s) => (shown && s.nodeId === selected ? s.list.filter((n) => n.gap <= 0.05 && (n.nodeId !== FLOOR_ID || n.gap < 0)) : [])));
  return (
    <>
      {list.map((n) => (
        <Patch key={n.side} n={n} light={light} />
      ))}
    </>
  );
}

/** 「面を合わせる」で先に選んだ面。 */
export function MateMarker() {
  const face = useUi((s) => s.mateFrom);
  const q = useMemo(() => (face ? new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...face.normal)) : undefined), [face]);
  if (!face) return null;
  return (
    <group position={face.point} quaternion={q}>
      <mesh raycast={noRaycast} renderOrder={11}>
        <ringGeometry args={[14, 22, 40]} />
        <meshBasicMaterial color="#4f8cff" transparent opacity={0.95} depthTest={false} toneMapped={false} side={2} />
      </mesh>
      <mesh raycast={noRaycast} renderOrder={11} position={[0, 0, 32]} rotation={[Math.PI / 2, 0, 0]}>
        <coneGeometry args={[8, 22, 24]} />
        <meshBasicMaterial color="#4f8cff" depthTest={false} transparent toneMapped={false} />
      </mesh>
    </group>
  );
}
