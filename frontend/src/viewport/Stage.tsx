// 3D 表示の背景・照明・床。編集画面と比較画面で同じ見え方にする。
import { Grid } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { PMREMGenerator } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/** 金属の映り込みに使う、室内の環境光。 */
function StudioLight({ intensity }: { intensity: number }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const { gl, scene } = get();
    const pmrem = new PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = pmrem.fromScene(room, 0.04);
    scene.environment = target.texture;
    scene.environmentRotation.set(Math.PI / 2, 0, 0); // 環境は Y が上で作られている
    return () => {
      scene.environment = null;
      target.dispose();
      room.dispose();
      pmrem.dispose();
    };
  }, [get]);
  useEffect(() => {
    get().scene.environmentIntensity = intensity;
  }, [get, intensity]);
  return null;
}

export function Stage({ dark, grid = true, shadowMapSize = 2048 }: { dark: boolean; grid?: boolean; shadowMapSize?: number }) {
  return (
    <>
      <color attach="background" args={[dark ? '#0d0e11' : '#f1f2f5']} />
      <StudioLight intensity={dark ? 0.42 : 0.55} />
      <hemisphereLight position={[0, 0, 1]} args={['#ffffff', dark ? '#18181b' : '#c9cdd4', dark ? 0.55 : 0.8]} />
      <directionalLight
        position={[1800, -1900, 3600]}
        intensity={dark ? 1.9 : 1.7}
        castShadow
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
        shadow-camera-left={-2500}
        shadow-camera-right={2500}
        shadow-camera-top={2500}
        shadow-camera-bottom={-2500}
        shadow-camera-near={10}
        shadow-camera-far={10000}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-2000, 1700, 1500]} intensity={0.5} color="#cbd8ff" />
      {grid ? <Grid
        infiniteGrid
        cellSize={50}
        sectionSize={500}
        cellThickness={0.55}
        sectionThickness={1.05}
        cellColor={dark ? '#1f2128' : '#dcdfe5'}
        sectionColor={dark ? '#313540' : '#bcc2cc'}
        fadeDistance={14000}
        fadeStrength={1.6}
        rotation={[Math.PI / 2, 0, 0]}
        position={[0, 0, -0.5]}
      /> : null}
      <mesh position={[0, 0, -1]} receiveShadow>
        <planeGeometry args={[20000, 20000]} />
        <shadowMaterial opacity={dark ? 0.36 : 0.11} />
      </mesh>
    </>
  );
}
