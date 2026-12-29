// 台形速度プロファイル。加速時間 accelTime で速度 speed まで加速し、同じ時間で減速する。
// 移動量が短く最高速度に届かない場合は三角形プロファイルになる。

export interface Profile {
  distance: number;
  speed: number;
  accelTime: number;
  duration: number;
  /** 実際に到達する最高速度（三角形の場合は speed より小さい） */
  peakSpeed: number;
}

export function makeProfile(distance: number, speed: number, accelTime: number): Profile {
  const d = Math.abs(distance);
  const v = Math.max(speed, 1e-9);
  const ta = Math.max(accelTime, 0);
  if (d === 0) return { distance: 0, speed: v, accelTime: ta, duration: 0, peakSpeed: 0 };
  if (ta === 0) return { distance: d, speed: v, accelTime: 0, duration: d / v, peakSpeed: v };
  const a = v / ta;
  if (d >= v * ta) {
    return { distance: d, speed: v, accelTime: ta, duration: d / v + ta, peakSpeed: v };
  }
  const tp = Math.sqrt(d / a);
  return { distance: d, speed: v, accelTime: tp, duration: 2 * tp, peakSpeed: a * tp };
}

/** 経過時間 t（0〜duration）での移動量。範囲外は端の値。 */
export function positionAt(p: Profile, t: number): number {
  if (t <= 0 || p.duration === 0) return t <= 0 ? 0 : p.distance;
  if (t >= p.duration) return p.distance;
  const { distance: d, peakSpeed: v, accelTime: ta, duration: T } = p;
  if (ta === 0) return v * t;
  const a = v / ta;
  if (t < ta) return 0.5 * a * t * t;
  if (t <= T - ta) return 0.5 * a * ta * ta + v * (t - ta);
  const r = T - t;
  return d - 0.5 * a * r * r;
}

/** 移動量が s に達する経過時間（positionAt の逆）。範囲外は端の時刻。 */
export function timeAt(p: Profile, s: number): number {
  if (s <= 0 || p.duration === 0) return 0;
  if (s >= p.distance) return p.duration;
  const { distance: d, peakSpeed: v, accelTime: ta, duration: T } = p;
  if (ta === 0) return s / v;
  const a = v / ta;
  const ramp = 0.5 * a * ta * ta; // 加速中に進む距離（減速中も同じ）
  if (s < ramp) return Math.sqrt((2 * s) / a);
  if (s <= d - ramp) return ta + (s - ramp) / v;
  return T - Math.sqrt((2 * (d - s)) / a);
}
