// 部品の形状。「動かない部分（static）」「動作で動く部分（moving）」と、
// ロボットのアームのように個別に動く部分（link）に分けて描く。
// 飾り（decor）は、干渉確認・密着の計算・クリックの対象にしない。
import { extend } from '@react-three/fiber';
import { memo, useMemo, type ReactNode } from 'react';
import { BufferGeometry, DoubleSide, Float32BufferAttribute } from 'three';
import { airCylinderDims, gripperDims, lifterDims, linearAxisLength, MAX_REPEAT, robotDims, scaraDims, vacuumPadLength } from '../domain/linkage';
import type { NodeOf, SceneNode } from '../domain/types';
import { useAssets } from '../importers/assetStore';
import { importedColor } from '../importers/loadModel';
import { displayColor } from './displayColor';
import { BevelBoxGeometry, PlateGeometry, RevolvedGeometry, capsuleProfile, linkOutline, rodProfile } from './geometry';

const BoxGeo = extend(BevelBoxGeometry);
const RevolvedGeo = extend(RevolvedGeometry);
const PlateGeo = extend(PlateGeometry);

type V3 = [number, number, number];

// ---------------- 材質 ----------------

const FINISH = {
  /** 塗装 */
  paint: { metalness: 0.08, roughness: 0.42 },
  /** アルミ */
  alu: { metalness: 0.78, roughness: 0.38 },
  /** 磨いた軸 */
  steel: { metalness: 0.95, roughness: 0.16 },
  /** 樹脂・ゴム */
  matte: { metalness: 0, roughness: 0.82 },
} as const;
type Finish = keyof typeof FINISH;

const GRAPHITE = '#272c34';
const RUBBER = '#1b1e23';
const STEEL = '#e6eaee';
const SILVER = '#b9c0c9';
const ACCENT = '#2f7df6';

interface Look {
  color: string;
  finish?: Finish;
  /** 自ら光る部分 */
  glow?: number;
  opacity?: number;
}
const Mat = ({ color, finish = 'paint', glow, opacity }: Look) => (
  <meshStandardMaterial
    color={color}
    {...FINISH[finish]}
    emissive={glow ? color : '#000000'}
    emissiveIntensity={glow ?? 0}
    transparent={opacity !== undefined}
    opacity={opacity ?? 1}
    depthWrite={opacity === undefined}
  />
);

// ---------------- 立体 ----------------

const noRaycast = () => null;
interface Common extends Look {
  at?: V3;
  rot?: V3;
  decor?: boolean;
}
function Solid({ at, rot, decor, children, ...look }: Common & { children: ReactNode }) {
  return (
    <mesh position={at} rotation={rot} castShadow={look.opacity === undefined && !decor} receiveShadow {...(decor ? { userData: { decor: true }, raycast: noRaycast } : {})}>
      {children}
      <Mat {...look} />
    </mesh>
  );
}

/** 角を落とした直方体。size は X・Y・Z。 */
const Block = ({ size, r, ...p }: Common & { size: V3; r?: number }) => (
  <Solid {...p}>
    <BoxGeo args={[size[0], size[1], size[2], r]} />
  </Solid>
);

type Axis = 'x' | 'y' | 'z';
const TO_AXIS: Record<Axis, V3> = { x: [0, Math.PI / 2, 0], y: [-Math.PI / 2, 0, 0], z: [0, 0, 0] };

/** 円柱。向きは axis で決める。 */
const Rod = ({ r, h, axis = 'z', seg = 40, bevel, ...p }: Common & { r: number; h: number; axis?: Axis; seg?: number; bevel?: number }) => (
  <Solid rot={TO_AXIS[axis]} {...p}>
    <RevolvedGeo args={[rodProfile(r, h, bevel), seg]} />
  </Solid>
);

/** 断面を回した立体。 */
const Turned = ({ profile, seg = 40, ...p }: Common & { profile: [number, number][]; seg?: number }) => (
  <Solid {...p}>
    <RevolvedGeo args={[profile, seg]} />
  </Solid>
);

/** X-Z 平面の輪郭を Y 方向に押し出した板。 */
const Plate = ({ outline, depth, bevel, ...p }: Common & { outline: [number, number][]; depth: number; bevel?: number }) => (
  <Solid {...p}>
    <PlateGeo args={[outline, depth, bevel]} />
  </Solid>
);

/** 2点を結ぶ、端が丸い棒。 */
function Limb({ from, to, r, ...look }: Look & { from: V3; to: V3; r: number }) {
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  return (
    <Turned
      profile={capsuleProfile(r, len)}
      seg={24}
      at={[(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2]}
      rot={[0, Math.acos(d[2] / len), Math.atan2(d[1], d[0]), 'ZYX'] as unknown as V3}
      {...look}
    />
  );
}

/** 位置や名前だけの変更では、形状を作り直さない。 */
const sameShape = (a: { node: SceneNode }, b: { node: SceneNode }) => a.node.kind === b.node.kind && a.node.params === b.node.params && a.node.color === b.node.color;

const pm = [-1, 1] as const;
const corners = pm.flatMap((x) => pm.map((y) => [x, y] as const));

/** 床に置く設備の脚（高さ調整の受け座つき）。 */
const Leg = ({ x, y, h, size, color }: { x: number; y: number; h: number; size: number; color: string }) => {
  const foot = Math.min(24, h * 0.3);
  return (
    <group>
      <Block size={[size, size, h - foot]} at={[x, y, foot + (h - foot) / 2]} color={color} finish="alu" />
      <Rod r={size * 0.2} h={foot} at={[x, y, foot / 2 + 2]} color={STEEL} finish="steel" seg={16} />
      <Rod r={size * 0.55} h={foot * 0.4} at={[x, y, foot * 0.2]} color={GRAPHITE} finish="matte" seg={24} />
    </group>
  );
};

/** 両端が丸いベルト。 */
function beltOutline(length: number, r: number): [number, number][] {
  const x = length / 2 - r;
  const arc = (cx: number, from: number) => Array.from({ length: 13 }, (_, i): [number, number] => [cx + r * Math.cos(from + (i / 12) * Math.PI), r * Math.sin(from + (i / 12) * Math.PI)]);
  return [...arc(x, -Math.PI / 2), ...arc(-x, Math.PI / 2)];
}

/** コンベアの側板・脚・駆動モータ。 */
function ConveyorBody({ p, color }: { p: NodeOf<'conveyor'>['params']; color: string }) {
  const { length: L, width: W, beltHeight: H } = p;
  const railH = Math.min(44, H * 0.7);
  const legTop = H + 6 - railH;
  const tall = legTop > 140;
  const y = W / 2 + 8;
  const motor = Math.min(26, H * 0.3);
  return (
    <group>
      {pm.map((s) => (
        <group key={s}>
          <Block size={[L - 20, 14, railH]} at={[0, s * y, H + 6 - railH / 2]} color={color} finish="alu" />
          <Block decor size={[L - 24, 1.2, railH * 0.22]} at={[0, s * (y + 7), H + 6 - railH * 0.5]} color={GRAPHITE} finish="matte" />
        </group>
      ))}
      {pm.map((s) => (
        <group key={s}>
          {pm.map((t) =>
            legTop < 12 ? null : tall ? (
              <Leg key={t} x={s * L * 0.38} y={t * (y - 6)} h={legTop} size={36} color={color} />
            ) : (
              <Block key={t} size={[46, 24, legTop]} at={[s * L * 0.38, t * (y - 6), legTop / 2]} color={GRAPHITE} finish="paint" />
            ),
          )}
          {tall ? <Block size={[28, W - 20, 28]} at={[s * L * 0.38, 0, legTop * 0.45]} color={color} finish="alu" /> : null}
        </group>
      ))}
      <Rod r={motor} h={96} axis="y" at={[L / 2 - 70, -(y + 7 + 48), H + 6 - motor]} color={GRAPHITE} finish="paint" />
      <Rod decor r={motor * 1.02} h={6} axis="y" at={[L / 2 - 70, -(y + 7 + 30), H + 6 - motor]} color={ACCENT} />
      <Block size={[motor * 2.1, 22, motor * 1.9]} at={[L / 2 - 70, -(y + 7 + 11), H + 6 - motor]} color={SILVER} finish="alu" />
    </group>
  );
}

const rollerPitch = (length: number) => length / Math.min(MAX_REPEAT, Math.max(2, Math.round(length / 75)));

// ---------------- 動かない部分 ----------------

export const StaticShape = memo(function StaticShape({ node }: { node: SceneNode }) {
  switch (node.kind) {
    case 'airCylinder': {
      const { bodyLen, r } = airCylinderDims(node.params);
      const cap = r * 2 + 6;
      return (
        <group>
          <Block size={[bodyLen - 26, r * 2, r * 2]} r={r * 0.34} at={[bodyLen / 2, 0, 0]} color={node.color} finish="alu" />
          {pm.map((s) => (
            <Block key={s} decor size={[bodyLen - 28, r * 0.24, 1]} at={[bodyLen / 2, 0, s * r]} color={GRAPHITE} finish="matte" />
          ))}
          {pm.map((s) => (
            <Block key={`y${s}`} decor size={[bodyLen - 28, 1, r * 0.24]} at={[bodyLen / 2, s * r, 0]} color={GRAPHITE} finish="matte" />
          ))}
          {[7, bodyLen - 7].map((x) => (
            <group key={x}>
              <Block size={[14, cap, cap]} at={[x, 0, 0]} color={GRAPHITE} finish="paint" />
              <Rod decor r={r * 0.2} h={r * 0.5} at={[x, 0, cap / 2 + r * 0.25]} color={SILVER} finish="steel" seg={16} />
              <Rod decor r={r * 0.26} h={r * 0.2} at={[x, 0, cap / 2 + r * 0.55]} color={ACCENT} finish="matte" seg={16} />
            </group>
          ))}
        </group>
      );
    }
    case 'conveyor': {
      const { length: L, width: W, beltHeight: H } = node.params;
      const r = Math.min(20, (H + 10) * 0.4);
      return (
        <group>
          <ConveyorBody p={node.params} color={node.color} />
          <Plate outline={beltOutline(L, r)} depth={W} at={[0, 0, H + 10 - r]} color="#33383f" finish="matte" />
          {pm.map((s) => (
            <Rod key={s} decor r={r * 0.55} h={W + 4} axis="y" at={[s * (L / 2 - r), 0, H + 10 - r]} color={SILVER} finish="steel" seg={24} />
          ))}
        </group>
      );
    }
    case 'rollerConveyor': {
      const { length: L, width: W, beltHeight: H } = node.params;
      const pitch = rollerPitch(L);
      const r = Math.min(24, pitch * 0.36, (H + 10) * 0.4);
      return (
        <group>
          <ConveyorBody p={node.params} color={node.color} />
          {Array.from({ length: Math.round(L / pitch) }, (_, i) => (
            <Rod key={i} r={r} h={W} axis="y" at={[(i + 0.5) * pitch - L / 2, 0, H + 10 - r]} color={STEEL} finish="steel" seg={24} />
          ))}
        </group>
      );
    }
    case 'turntable': {
      const { radius: R, height: H } = node.params;
      return (
        <group>
          <Turned profile={[[0, 0], [R * 0.74, 0], [R * 0.76, H * 0.06], [R * 0.66, H * 0.5], [0, H * 0.5]]} seg={64} color={GRAPHITE} />
          <Rod r={R * 0.58} h={H * 0.1} at={[0, 0, H * 0.55]} color={SILVER} finish="alu" seg={64} bevel={0} />
          <Rod decor r={R * 0.665} h={H * 0.03} at={[0, 0, H * 0.485]} color={ACCENT} glow={0.6} seg={64} bevel={0} />
        </group>
      );
    }
    case 'linearAxis': {
      const { width: W, height: H } = node.params;
      const total = linearAxisLength(node.params);
      const cap = W * 0.24;
      const motor = W * 0.32;
      const bed = total - cap * 2 - motor;
      const z = H * 0.28;
      return (
        <group>
          <Block size={[bed, W, H * 0.44]} at={[motor / 2, 0, H * 0.22]} color={node.color} finish="alu" />
          {pm.map((s) => (
            <group key={s}>
              <Block size={[bed, W * 0.12, H * 0.16]} at={[motor / 2, s * W * 0.32, H * 0.51]} color={STEEL} finish="steel" />
              <Block decor size={[bed - 4, 1.2, H * 0.1]} at={[motor / 2, (s * W) / 2, H * 0.22]} color={GRAPHITE} finish="matte" />
            </group>
          ))}
          <Block decor size={[bed - 2, W * 0.42, 1.2]} at={[motor / 2, 0, H * 0.45]} color={GRAPHITE} finish="matte" />
          <Block size={[cap, W, H * 0.62]} at={[total / 2 - cap / 2, 0, H * 0.31]} color={GRAPHITE} />
          <Block size={[cap, W, H * 0.62]} at={[-total / 2 + motor + cap / 2, 0, H * 0.31]} color={GRAPHITE} />
          <Block size={[motor, W * 0.62, H * 0.52]} at={[-total / 2 + motor / 2, 0, z]} color="#3a424d" />
          <Block decor size={[motor * 0.16, W * 0.64, H * 0.54]} at={[-total / 2 + motor * 0.5, 0, z]} color={ACCENT} />
        </group>
      );
    }
    case 'lifter': {
      const { width: W, depth: D } = node.params;
      const { base } = lifterDims(node.params);
      return (
        <group>
          <Block size={[W, D, base]} at={[0, 0, base / 2]} color={GRAPHITE} />
          <Block decor size={[W * 0.5, 1.2, base * 0.18]} at={[0, -D / 2, base / 2]} color="#f2b632" />
        </group>
      );
    }
    case 'robotArm': {
      const R = node.params.reach;
      return (
        <group>
          <Block size={[R * 0.32, R * 0.32, R * 0.03]} at={[0, 0, R * 0.015]} color={GRAPHITE} />
          <Turned profile={[[0, R * 0.03], [R * 0.14, R * 0.03], [R * 0.14, R * 0.05], [R * 0.122, R * 0.16], [0, R * 0.16]]} seg={48} color={node.color} />
          {corners.map(([x, y]) => (
            <Rod key={`${x}${y}`} decor r={R * 0.012} h={R * 0.012} at={[x * R * 0.135, y * R * 0.135, R * 0.035]} color={STEEL} finish="steel" seg={12} />
          ))}
        </group>
      );
    }
    case 'scaraRobot': {
      const { reach: R, height: H } = node.params;
      const { thick } = scaraDims(node.params);
      const top = Math.max(H - thick * 2, H * 0.2);
      return (
        <group>
          <Block size={[R * 0.4, R * 0.36, R * 0.03]} at={[-R * 0.04, 0, R * 0.015]} color={GRAPHITE} />
          <Block size={[R * 0.3, R * 0.25, top - R * 0.03]} r={R * 0.035} at={[-R * 0.04, 0, (top + R * 0.03) / 2]} color={node.color} />
          <Rod r={R * 0.1} h={top * 0.1} at={[0, 0, top - top * 0.03]} color={GRAPHITE} />
          <Block decor size={[R * 0.12, 1.2, R * 0.02]} at={[-R * 0.04, -R * 0.125, top * 0.75]} color={ACCENT} glow={0.6} />
        </group>
      );
    }
    case 'gripper': {
      const { size: S, opening } = node.params;
      const { bodyH } = gripperDims(node.params);
      const W = Math.max(S, opening + S * 0.44);
      return (
        <group>
          <Rod r={S * 0.42} h={bodyH * 0.18} at={[0, 0, -bodyH * 0.09]} color={SILVER} finish="alu" />
          <Block size={[S, S * 0.72, bodyH * 0.56]} r={S * 0.06} at={[0, 0, -bodyH * 0.46]} color={node.color} finish="alu" />
          <Block size={[W, S * 0.56, bodyH * 0.26]} at={[0, 0, -bodyH * 0.87]} color={GRAPHITE} />
          <Block decor size={[S * 0.5, 1.2, S * 0.08]} at={[0, -S * 0.36, -bodyH * 0.4]} color={ACCENT} />
        </group>
      );
    }
    default:
      return null;
  }
}, sameShape);

// ---------------- 個別に動く部分（linkPose の links の順） ----------------

export const LinkShape = memo(function LinkShape({ node, index }: { node: SceneNode; index: number }) {
  switch (node.kind) {
    case 'conveyor': {
      const { width: W, beltHeight: H } = node.params;
      return <Block decor size={[10, W - 16, 1]} at={[0, 0, H + 10.2]} color="#7b8591" finish="matte" />;
    }
    case 'lifter': {
      const { depth: D } = node.params;
      const { arm } = lifterDims(node.params);
      const t = Math.min(16, D * 0.06);
      const y = D / 2 - t * (index % 2 ? 1 : 2.2);
      return (
        <group>
          {pm.map((s) => (
            <Block key={s} size={[arm, t, t * 1.8]} at={[0, s * y, 0]} color={SILVER} finish="alu" />
          ))}
          {index % 2 ? null : <Rod r={t * 0.45} h={D - t} axis="y" color={STEEL} finish="steel" seg={16} />}
        </group>
      );
    }
    case 'robotArm': {
      const { reach: R } = node.params;
      const d = robotDims(node.params);
      if (index === 0)
        return (
          <group>
            <Turned profile={[[0, R * 0.165], [R * 0.115, R * 0.165], [R * 0.12, R * 0.18], [R * 0.105, R * 0.29], [0, R * 0.31]]} seg={48} color={node.color} />
            <Plate outline={linkOutline(R * 0.09, R * 0.1, R * 0.16)} depth={R * 0.17} bevel={R * 0.012} at={[d.shoulderX * 0.4, 0, R * 0.25]} rot={[0, -Math.PI / 2 + 0.3, 0]} color={node.color} />
            <Rod r={R * 0.082} h={R * 0.23} axis="y" at={[d.shoulderX, 0, d.shoulderZ]} color={GRAPHITE} />
          </group>
        );
      const [len, r1, r2, y] = index === 1 ? [d.upper, R * 0.078, R * 0.062, R * 0.105] : [d.fore, R * 0.066, R * 0.042, R * 0.092];
      return (
        <group>
          <Plate outline={linkOutline(r1, r2, len)} depth={y} bevel={R * 0.014} color={node.color} />
          <Rod r={r2 * 0.92} h={y * 1.45} axis="y" at={[len, 0, 0]} color={GRAPHITE} />
          <Plate decor outline={linkOutline(r1 * 0.34, r2 * 0.34, len * 0.52)} depth={y + 1.6} at={[len * 0.24, 0, 0]} color="#c9ced5" />
          {index === 1 ? null : <Rod decor r={r2 * 1.02} h={R * 0.012} axis="x" at={[len * 0.8, 0, 0]} color={ACCENT} />}
        </group>
      );
    }
    case 'scaraRobot': {
      const { reach: R, height: H } = node.params;
      const { arm1, arm2, thick: t } = scaraDims(node.params);
      if (index === 0)
        return (
          <group>
            <Plate outline={linkOutline(R * 0.105, R * 0.09, arm1)} depth={t * 0.94} bevel={R * 0.008} at={[0, 0, H - t * 1.5]} rot={[Math.PI / 2, 0, 0]} color={node.color} />
            <Rod r={R * 0.07} h={t * 0.2} at={[arm1, 0, H - t]} color={GRAPHITE} />
          </group>
        );
      return (
        <group>
          <Plate outline={linkOutline(R * 0.088, R * 0.06, arm2)} depth={t * 0.9} bevel={R * 0.008} at={[0, 0, H - t * 0.46]} rot={[Math.PI / 2, 0, 0]} color={node.color} />
          <Block size={[arm2 * 0.62, R * 0.13, t * 0.75]} r={R * 0.02} at={[arm2 * 0.26, 0, H + t * 0.3]} color={node.color} />
          <Rod r={R * 0.036} h={t * 0.6} at={[arm2, 0, H + t * 0.2]} color={GRAPHITE} />
          <Block decor size={[arm2 * 0.3, R * 0.132, t * 0.08]} at={[arm2 * 0.26, 0, H + t * 0.3]} color={ACCENT} />
        </group>
      );
    }
    case 'gripper': {
      const { size: S, fingerLength: F } = node.params;
      const { bodyH, open } = gripperDims(node.params);
      const s = index === 0 ? 1 : -1;
      const t = S * 0.2;
      return (
        <group>
          <Block size={[t, S * 0.42, bodyH * 0.1 + F]} at={[s * (open + t / 2 + 2), 0, -bodyH * 0.9 - (bodyH * 0.1 + F) / 2]} color={SILVER} finish="alu" />
          <Block size={[4, S * 0.4, F * 0.7]} at={[s * (open + 2), 0, -bodyH - F * 0.65]} color={RUBBER} finish="matte" />
        </group>
      );
    }
    default:
      return null;
  }
}, sameShape);

// ---------------- 動作で動く部分 ----------------

export const MovingShape = memo(function MovingShape({ node }: { node: SceneNode }) {
  switch (node.kind) {
    case 'box': {
      const { width, height, depth } = node.params;
      return <Block size={[width, depth, height]} at={[0, 0, height / 2]} color={node.color} />;
    }
    case 'cylinder': {
      const { radius, height } = node.params;
      return <Rod r={radius} h={height} at={[0, 0, height / 2]} color={node.color} seg={56} />;
    }
    case 'bracket': {
      const { width: W, depth: D, height: H, thickness: T } = node.params;
      const rib = Math.max(4, T * 0.7);
      const inner = Math.max(0, Math.min(D - T, H - T) * 0.62);
      const hole = Math.min(W, D, H) * 0.07;
      return (
        <group>
          <Block size={[W, D, T]} at={[0, 0, T / 2]} color={node.color} finish="alu" />
          <Block size={[W, T, H]} at={[0, D / 2 - T / 2, H / 2]} color={node.color} finish="alu" />
          {inner > 5
            ? (W > 40 ? [-1, 1] : [0]).map((s) => (
                <Plate
                  key={s}
                  outline={[[0, 0], [-inner, 0], [0, inner]]}
                  depth={rib}
                  at={[s * (W / 2 - rib / 2 - 1), D / 2 - T, T]}
                  rot={[0, 0, Math.PI / 2]}
                  color={node.color}
                  finish="alu"
                />
              ))
            : null}
          {pm.map((s) => (
            <group key={s}>
              <Rod decor r={hole} h={1} at={[s * W * 0.25, -D * 0.28, T]} color={RUBBER} finish="matte" seg={20} />
              <Rod decor r={hole} h={1} axis="y" at={[s * W * 0.25, D / 2 - T, H * 0.8]} color={RUBBER} finish="matte" seg={20} />
            </group>
          ))}
        </group>
      );
    }
    case 'frame': {
      const { width: W, depth: D, height: H, pipe: P } = node.params;
      const beams = H > 320 ? [H - P / 2, 160] : [H - P / 2];
      return (
        <group>
          {corners.map(([x, y]) => (
            <Leg key={`${x}${y}`} x={x * (W / 2 - P / 2)} y={y * (D / 2 - P / 2)} h={H} size={P} color={node.color} />
          ))}
          {pm.flatMap((s) =>
            beams.map((z) => (
              <group key={`${s}${z}`}>
                <Block size={[W - 2 * P, P, P]} at={[0, s * (D / 2 - P / 2), z]} color={node.color} finish="alu" />
                <Block decor size={[W - 2 * P, P + 1, P * 0.16]} at={[0, s * (D / 2 - P / 2), z]} color="#59616c" finish="matte" />
                <Block size={[P, D - 2 * P, P]} at={[s * (W / 2 - P / 2), 0, z]} color={node.color} finish="alu" />
                <Block decor size={[P + 1, D - 2 * P, P * 0.16]} at={[s * (W / 2 - P / 2), 0, z]} color="#59616c" finish="matte" />
              </group>
            )),
          )}
          <Block size={[W, D, 15]} at={[0, 0, H + 7.5]} color="#aeb5be" finish="alu" />
        </group>
      );
    }
    case 'airCylinder': {
      const p = node.params;
      const { bodyLen, rodR, padT } = airCylinderDims(p);
      const rodTotal = p.stroke + p.rodLength;
      return (
        <group>
          <Rod r={rodR} h={rodTotal} axis="x" at={[bodyLen - p.stroke + rodTotal / 2, 0, 0]} color={STEEL} finish="steel" />
          {p.rodLength > 14 ? <Rod r={Math.min(rodR * 1.7, p.padSize / 2)} h={10} axis="x" at={[bodyLen + p.rodLength - 5, 0, 0]} color={SILVER} finish="alu" seg={6} /> : null}
          <Block size={[padT, p.padSize, p.padSize]} at={[bodyLen + p.rodLength + padT / 2, 0, 0]} color={GRAPHITE} />
        </group>
      );
    }
    case 'turntable': {
      const { radius: R, height: H } = node.params;
      return (
        <group>
          <Rod r={R} h={H * 0.4} at={[0, 0, H * 0.8]} color={node.color} seg={72} />
          <Rod decor r={R * 0.16} h={1} at={[0, 0, H]} color={GRAPHITE} seg={40} bevel={0} />
          <Block decor size={[R * 0.5, R * 0.05, 1]} at={[R * 0.68, 0, H]} color={ACCENT} />
          {Array.from({ length: 8 }, (_, i) => ((i + 0.5) / 8) * Math.PI * 2).map((a) => (
            <Rod key={a} decor r={R * 0.022} h={1} at={[Math.cos(a) * R * 0.72, Math.sin(a) * R * 0.72, H]} color={GRAPHITE} seg={16} bevel={0} />
          ))}
        </group>
      );
    }
    case 'linearAxis': {
      const { stroke, width: W, height: H } = node.params;
      return (
        <group>
          <Block size={[W * 1.2, W * 0.94, H * 0.4]} at={[-stroke / 2, 0, H * 0.8]} color="#eef1f4" />
          {corners.map(([x, y]) => (
            <Rod key={`${x}${y}`} decor r={W * 0.035} h={1} at={[-stroke / 2 + x * W * 0.45, y * W * 0.34, H]} color={GRAPHITE} seg={14} bevel={0} />
          ))}
        </group>
      );
    }
    case 'lifter': {
      const { width: W, depth: D, height: H } = node.params;
      const { table } = lifterDims(node.params);
      return (
        <group>
          <Block size={[W, D, table]} at={[0, 0, H - table / 2]} color={node.color} />
          <Block decor size={[W * 0.94, D * 0.92, 1]} at={[0, 0, H]} color="#4a525d" finish="matte" />
        </group>
      );
    }
    case 'robotArm': {
      const R = node.params.reach;
      const d = robotDims(node.params);
      const [x, y, z] = d.hand;
      return (
        <group position={[x, y, z]}>
          <Rod r={R * 0.044} h={R * 0.1} axis="y" at={[0, 0, d.wrist]} color={GRAPHITE} />
          <Turned profile={[[0, R * 0.012], [R * 0.034, R * 0.012], [R * 0.04, R * 0.06], [R * 0.03, d.wrist], [0, d.wrist]]} color={node.color} />
          <Rod r={R * 0.036} h={R * 0.012} at={[0, 0, R * 0.006]} color={STEEL} finish="steel" />
          <Rod decor r={R * 0.0365} h={R * 0.006} at={[0, 0, R * 0.018]} color={ACCENT} glow={0.6} bevel={0} />
        </group>
      );
    }
    case 'scaraRobot': {
      const { reach: R, stroke } = node.params;
      const { hand, thick } = scaraDims(node.params);
      const h = thick * 1.4 + 20 + stroke;
      return (
        <group position={hand}>
          <Rod r={R * 0.02} h={h} at={[0, 0, h / 2]} color={STEEL} finish="steel" />
          <Rod r={R * 0.034} h={12} at={[0, 0, 6]} color={GRAPHITE} />
        </group>
      );
    }
    case 'vacuumPad': {
      const { width: W, depth: D, cup } = node.params;
      const len = vacuumPadLength(node.params);
      const spread = (size: number) => (size >= cup * 2.1 ? pm.map((s) => s * (size / 2 - cup / 2)) : [0]);
      const cupH = cup * 0.62;
      const r = cup / 2;
      return (
        <group>
          <Rod r={Math.min(W, D) * 0.28} h={16} at={[0, 0, -8]} color={SILVER} finish="alu" />
          <Block size={[W, D, 14]} at={[0, 0, -23]} color={node.color} finish="alu" />
          {spread(W).flatMap((x) =>
            spread(D).map((y) => (
              <group key={`${x},${y}`} position={[x, y, 0]}>
                <Rod r={r * 0.32} h={len - 30 - cupH} at={[0, 0, -30 - (len - 30 - cupH) / 2]} color={STEEL} finish="steel" seg={20} />
                <Turned
                  at={[0, 0, -len]}
                  profile={[[0, 0], [r, 0], [r * 0.96, cupH * 0.16], [r * 0.6, cupH * 0.42], [r * 0.8, cupH * 0.58], [r * 0.45, cupH * 0.8], [r * 0.45, cupH], [0, cupH]]}
                  seg={32}
                  color="#d9622b"
                  finish="matte"
                />
              </group>
            )),
          )}
        </group>
      );
    }
    case 'sensor': {
      const s = node.params.size;
      return (
        <group>
          <Block size={[s, s * 0.8, s * 1.6]} at={[0, 0, s * 0.8]} color={node.color} />
          <Rod decor r={s * 0.3} h={s * 0.06} axis="y" at={[0, -s * 0.4, s * 1.1]} color={GRAPHITE} />
          <Rod decor r={s * 0.2} h={s * 0.09} axis="y" at={[0, -s * 0.4, s * 1.1]} color="#ff5a4d" glow={0.7} />
          <Block decor size={[s * 0.3, s * 0.16, s * 0.05]} at={[0, 0, s * 1.6]} color="#ffd24d" glow={0.9} />
        </group>
      );
    }
    case 'visionCamera': {
      const S = node.params.size;
      return (
        <group>
          <Block size={[S, S, S * 1.45]} r={S * 0.08} at={[0, 0, -S * 0.725]} color={node.color} />
          {[0.3, 0.5, 0.7].map((k) => (
            <Block key={k} decor size={[S * 1.01, S * 1.01, S * 0.05]} at={[0, 0, -S * k]} color={RUBBER} finish="matte" />
          ))}
          <Turned profile={[[0, -S * 2.3], [S * 0.44, -S * 2.3], [S * 0.44, -S * 2.05], [S * 0.36, -S * 1.98], [S * 0.36, -S * 1.45], [0, -S * 1.45]]} color={GRAPHITE} />
          <Rod decor r={S * 0.34} h={1} at={[0, 0, -S * 2.3]} color="#2a5fa8" finish="steel" bevel={0} />
          <Rod decor r={S * 0.45} h={S * 0.05} at={[0, 0, -S * 2.16]} color={ACCENT} />
        </group>
      );
    }
    case 'motor': {
      const { size: S, length: L } = node.params;
      return (
        <group>
          <Block size={[S * 0.14, S, S]} at={[-S * 0.07, 0, 0]} color={SILVER} finish="alu" />
          <Block size={[L * 0.72 - S * 0.14, S * 0.9, S * 0.9]} r={S * 0.1} at={[-(L * 0.72 + S * 0.14) / 2, 0, 0]} color={node.color} />
          <Block size={[L * 0.28, S * 0.84, S * 0.84]} r={S * 0.1} at={[-L * 0.86, 0, 0]} color={RUBBER} />
          <Block decor size={[L * 0.03, S * 0.86, S * 0.86]} r={S * 0.1} at={[-L * 0.73, 0, 0]} color={ACCENT} />
          <Rod r={S * 0.28} h={S * 0.05} axis="x" at={[S * 0.025, 0, 0]} color={SILVER} finish="alu" />
          <Rod r={S * 0.12} h={S * 0.45} axis="x" at={[S * 0.225, 0, 0]} color={STEEL} finish="steel" seg={24} />
          <Block decor size={[S * 0.3, S * 0.3, S * 0.18]} at={[-L * 0.86, 0, S * 0.48]} color={GRAPHITE} />
          {corners.map(([y, z]) => (
            <Rod key={`${y}${z}`} decor r={S * 0.05} h={1} axis="x" at={[0, y * S * 0.4, z * S * 0.4]} color={RUBBER} seg={14} bevel={0} />
          ))}
        </group>
      );
    }
    case 'tray': {
      const { width: W, depth: D, height: H } = node.params;
      const t = 4;
      const rim = Math.min(16, H * 0.15);
      return (
        <group>
          <Block size={[W - 12, D - 12, t]} at={[0, 0, t / 2]} color={node.color} />
          {pm.map((s) => (
            <group key={s}>
              <Block size={[W - 12, t, H - 1]} at={[0, s * (D / 2 - 6 - t / 2), H / 2]} color={node.color} />
              <Block size={[t, D - 12, H - 1]} at={[s * (W / 2 - 6 - t / 2), 0, H / 2]} color={node.color} />
              <Block size={[W, 10, rim]} at={[0, s * (D / 2 - 5), H - rim / 2]} color={node.color} />
              <Block size={[10, D, rim]} at={[s * (W / 2 - 5), 0, H - rim / 2]} color={node.color} />
              <Block decor size={[W * 0.3, 1.5, H * 0.24]} at={[0, s * (D / 2 - 6), H * 0.5]} color="#f3f5f7" />
            </group>
          ))}
        </group>
      );
    }
    case 'safetyFence':
      return <Fence p={node.params} color={node.color} />;
    case 'controlPanel': {
      const { width: W, depth: D, height: H } = node.params;
      const plinth = Math.min(80, H * 0.08);
      const front = -D / 2;
      return (
        <group>
          <Block size={[W - 16, D - 16, plinth]} at={[0, 0, plinth / 2]} color={GRAPHITE} />
          <Block size={[W, D, H - plinth]} r={6} at={[0, 0, plinth + (H - plinth) / 2]} color={node.color} />
          <Block decor size={[W * 0.92, 3, (H - plinth) * 0.95]} at={[0, front, plinth + (H - plinth) / 2]} color={node.color} />
          <Block decor size={[W * 0.035, 12, H * 0.09]} at={[W * 0.38, front - 6, H * 0.52]} color={GRAPHITE} />
          <Block decor size={[W * 0.36, 6, W * 0.24]} at={[-W * 0.14, front - 1, H * 0.78]} color="#10151c" finish="steel" />
          <Block decor size={[W * 0.33, 14, W * 0.21]} at={[-W * 0.14, front - 1, H * 0.78]} color="#1d5fc4" glow={0.35} />
          {['#39c273', '#f2b632', '#e5484d'].map((c, i) => (
            <Rod key={c} decor r={W * 0.02} h={10} axis="y" at={[W * (0.14 + i * 0.09), front - 3, H * 0.78]} color={c} glow={0.4} seg={20} />
          ))}
          {[0, 1, 2, 3, 4].map((i) => (
            <Block key={i} decor size={[W * 0.4, 4, 5]} at={[0, front - 1, H * 0.16 + i * 14]} color={GRAPHITE} finish="matte" />
          ))}
        </group>
      );
    }
    case 'operatorPanel': {
      const H = node.params.height;
      return (
        <group>
          <Block size={[360, 320, 14]} r={6} at={[0, 0, 7]} color={GRAPHITE} />
          <Block size={[70, 70, H - 214]} r={10} at={[0, 20, 14 + (H - 214) / 2]} color={SILVER} finish="alu" />
          <group position={[0, 0, H - 145]} rotation={[-0.32, 0, 0]}>
            <Block size={[400, 60, 290]} r={14} color={node.color} />
            <Block decor size={[330, 3, 176]} at={[0, -30, 40]} color="#0d1218" finish="steel" />
            <Block decor size={[312, 4, 160]} at={[0, -30, 40]} color="#16457f" glow={0.3} />
            {[-100, 0, 100].map((x) => (
              <Block key={x} decor size={[78, 5, 46]} at={[x, -30, 78]} color="#2f7df6" glow={0.5} />
            ))}
            <Block decor size={[278, 5, 54]} at={[0, -30, 8]} color="#23b8a6" glow={0.35} />
            {['#39c273', '#f2b632', '#eef1f4'].map((c, i) => (
              <Rod key={c} decor r={14} h={16} axis="y" at={[-120 + i * 56, -34, -96]} color={c} seg={24} />
            ))}
            <Rod decor r={26} h={6} axis="y" at={[120, -32, -96]} color="#f2c230" seg={32} />
            <Rod decor r={20} h={28} axis="y" at={[120, -42, -96]} color="#d92d32" seg={32} />
          </group>
        </group>
      );
    }
    case 'signalTower': {
      const H = node.params.height;
      const r = Math.min(27, H * 0.09);
      const tier = H * 0.16;
      const z0 = H * 0.46;
      return (
        <group>
          <Turned profile={[[0, 0], [r * 1.25, 0], [r * 1.25, H * 0.02], [r * 0.5, H * 0.06], [0, H * 0.06]]} color={GRAPHITE} />
          <Rod r={r * 0.36} h={z0 - H * 0.04} at={[0, 0, H * 0.04 + (z0 - H * 0.04) / 2]} color={node.color} finish="alu" seg={24} />
          <Rod r={r} h={H * 0.03} at={[0, 0, z0 - H * 0.005]} color={GRAPHITE} />
          {['#24b36b', '#f2a81d', '#e0393e'].map((c, i) => (
            <group key={c}>
              <Rod r={r * 0.94} h={tier * 0.86} at={[0, 0, z0 + H * 0.01 + tier * (i + 0.5)]} color={c} glow={i === 0 ? 0.9 : 0.22} />
              <Rod r={r} h={tier * 0.12} at={[0, 0, z0 + H * 0.01 + tier * (i + 1)]} color={GRAPHITE} />
            </group>
          ))}
          <Turned profile={[[0, H * 0.955], [r, H * 0.955], [r * 0.9, H * 0.985], [r * 0.4, H], [0, H]]} color={GRAPHITE} />
        </group>
      );
    }
    case 'operator':
      return (
        <group scale={node.params.height / 1700}>
          <Person color={node.color} />
        </group>
      );
    case 'importRoot':
    case 'importPart':
      return <ImportedShape file={node.params.assetFile} path={node.params.sourcePath} color={node.color} />;
    default:
      return null;
  }
}, sameShape);

/** 安全柵。金網は線で描き、透明な板で面を示す。 */
function Fence({ p, color }: { p: NodeOf<'safetyFence'>['params']; color: string }) {
  const { width: W, height: H } = p;
  const [bottom, top] = [Math.min(150, H * 0.15), H - 25];
  const half = W / 2 - 55;
  const wires = useMemo(() => {
    const pts: number[] = [];
    const nx = Math.min(MAX_REPEAT, Math.max(1, Math.round((half * 2) / 50)));
    const nz = Math.min(MAX_REPEAT, Math.max(1, Math.round((top - bottom) / 50)));
    for (let i = 0; i <= nx; i++) {
      const x = -half + (i / nx) * half * 2;
      pts.push(x, 0, bottom, x, 0, top);
    }
    for (let i = 0; i <= nz; i++) {
      const z = bottom + (i / nz) * (top - bottom);
      pts.push(-half, 0, z, half, 0, z);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pts, 3));
    return g;
  }, [half, top, bottom]);
  return (
    <group>
      {pm.map((s) => (
        <group key={s}>
          <Block size={[40, 40, H - 10]} at={[s * (W / 2 - 20), 0, (H + 10) / 2]} color={color} />
          <Block size={[40, 40, 10]} at={[s * (W / 2 - 20), 0, 5]} color={GRAPHITE} />
          <Block size={[16, 16, top - bottom + 16]} at={[s * (half + 6), 0, (top + bottom) / 2]} color={GRAPHITE} />
        </group>
      ))}
      {[bottom, top].map((z) => (
        <Block key={z} size={[W - 80, 16, 16]} at={[0, 0, z]} color={GRAPHITE} />
      ))}
      <Block size={[half * 2, 3, top - bottom]} at={[0, 0, (top + bottom) / 2]} color="#9fb3c8" opacity={0.1} />
      <lineSegments geometry={wires} userData={{ decor: true }} raycast={noRaycast}>
        <lineBasicMaterial color="#6d7681" transparent opacity={0.75} />
      </lineSegments>
    </group>
  );
}

/** 身長 1700 mm の作業者。 */
function Person({ color }: { color: string }) {
  const skin = '#d9a88a';
  const trousers = '#2d3540';
  return (
    <group>
      {pm.map((s) => (
        <group key={s}>
          <Block size={[92, 250, 66]} r={26} at={[s * 88, -38, 33]} color={GRAPHITE} finish="matte" />
          <Limb from={[s * 88, 0, 100]} to={[s * 84, -4, 470]} r={52} color={trousers} finish="matte" />
          <Limb from={[s * 84, -4, 470]} to={[s * 78, 0, 840]} r={68} color={trousers} finish="matte" />
          <Limb from={[s * 205, 0, 1330]} to={[s * 238, 6, 1080]} r={42} color={color} finish="matte" />
          <Limb from={[s * 238, 6, 1080]} to={[s * 222, -90, 880]} r={34} color={color} finish="matte" />
          <Limb from={[s * 220, -104, 850]} to={[s * 214, -128, 790]} r={32} color={skin} finish="matte" />
        </group>
      ))}
      <Block size={[330, 200, 190]} r={80} at={[0, 0, 890]} color={trousers} finish="matte" />
      <Block size={[362, 210, 490]} r={92} at={[0, 0, 1168]} color={color} finish="matte" />
      <Rod r={50} h={90} at={[0, 0, 1430]} color={skin} finish="matte" />
      <Turned profile={capsuleProfile(82, 54)} at={[0, -8, 1548]} color={skin} finish="matte" seg={32} />
      <Turned profile={[[0, 1578], [112, 1578], [114, 1588], [104, 1596], [98, 1640], [70, 1682], [34, 1698], [0, 1700]]} color="#f5f6f8" at={[0, -4, 0]} seg={40} />
      <Block decor size={[120, 70, 10]} r={5} at={[0, -120, 1584]} color="#f5f6f8" />
    </group>
  );
}

function ImportedShape({ file, path, color }: { file: string; path: string; color: string }) {
  const entry = useAssets((s) => s.entries[file]);
  if (entry?.status !== 'ready') return null;
  const part = entry.model.parts.get(path);
  if (!part) return null;
  // ファイルの色分けは、部品の色を変えるまで残す。変えたら部品全体をその色にする
  const original = part.meshes.length > 1 && color.toLowerCase() === importedColor(part);
  return (
    <group>
      {part.meshes.map((m, i) => (
        <mesh key={i} geometry={m.geometry} castShadow receiveShadow>
          <meshStandardMaterial color={displayColor(original && m.color ? m.color : color)} metalness={0.3} roughness={0.55} side={DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}
