import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Y_UP_TO_Z_UP } from '../domain/migrate';
import { transformMatrix } from '../domain/pose';
import type { AssetRef, UpAxis } from '../domain/types';
import { DEFAULT_UP_AXES, readUpAxes, uprightRotation } from './upAxis';

describe('取込時の上方向', () => {
  const FORMATS: AssetRef['format'][] = ['step', 'stl', 'obj', 'glb', 'gltf'];
  it.each(FORMATS.flatMap((f) => (['y', 'z'] as UpAxis[]).map((up) => [f, up] as const)))('%s：選んだ %s 軸が画面の上を向き、X は右のまま', (format, up) => {
    const toScene = (v: Vector3) => {
      if (format === 'glb' || format === 'gltf') v.applyMatrix4(Y_UP_TO_Z_UP); // 読込時の換算
      return v
        .applyMatrix4(transformMatrix({ position: [0, 0, 0], rotation: uprightRotation(format, up) }))
        .toArray()
        .map((n) => Math.round(n) + 0);
    };
    expect(toScene(up === 'y' ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1))).toEqual([0, 0, 1]);
    expect(toScene(new Vector3(1, 0, 0))).toEqual([1, 0, 0]);
  });

  it('保存した選択が欠けていたり壊れていたりしても、既定で補う', () => {
    expect(readUpAxes(undefined)).toEqual(DEFAULT_UP_AXES);
    expect(readUpAxes('y')).toEqual(DEFAULT_UP_AXES);
    expect(readUpAxes({ step: 'y', stl: 'x', glb: null })).toEqual({ ...DEFAULT_UP_AXES, step: 'y' });
  });
});
