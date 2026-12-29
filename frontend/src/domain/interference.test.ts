import { BoxGeometry, CylinderGeometry, Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import { createAction, createNode } from './factory';
import { findInterferences, findOverlap, sampleTimes, type Solid } from './interference';
import { buildPoseIndex } from './pose';
import { computeSchedule } from './schedule';
import type { Action, SceneNode } from './types';

const at = (x: number, y = 0, z = 0) => new Matrix4().makeTranslation(x, y, z);
const box = (w = 100, h = 100, d = 100) => new BoxGeometry(w, h, d);

describe('2つの形状の重なり', () => {
  it('触れているだけ・許容値以下のめり込みは干渉としない', () => {
    expect(findOverlap(box(), box(), at(100), 0.5)).toBeNull();
    expect(findOverlap(box(), box(), at(99.7), 0.5)).toBeNull();
    expect(findOverlap(box(), box(), at(150), 0.5)).toBeNull();
    expect(findOverlap(box(), box(50, 50, 50), at(75, 10, 5), 0.5)).toBeNull();
  });
  it('面が交わるめり込みを、位置とともに見つける', () => {
    const p = findOverlap(box(), box(), at(98, 30, 20), 0.5)!;
    expect(p.x).toBeGreaterThan(45);
    expect(p.x).toBeLessThan(52);
    expect(findOverlap(box(200, 10, 10), box(10, 10, 200), at(0), 0.5)).not.toBeNull();
    expect(findOverlap(new CylinderGeometry(50, 50, 100, 40), box(), at(98), 0.5)).not.toBeNull();
    expect(findOverlap(new CylinderGeometry(50, 50, 100, 40), box(), at(100.5), 0.5)).toBeNull();
  });
  it('面をそろえた重なり・同じ形状・中に入った形状も見つける', () => {
    expect(findOverlap(box(), box(), at(50), 0.5)).not.toBeNull();
    expect(findOverlap(box(), box(), at(0), 0.5)).not.toBeNull();
    expect(findOverlap(box(), box(20, 20, 20), at(5, 5, 5), 0.5)).not.toBeNull();
    expect(findOverlap(box(20, 20, 20), box(), at(5, 5, 5), 0.5)).not.toBeNull();
  });
  it('回転した形状でも判定できる', () => {
    const turned = at(118).multiply(new Matrix4().makeRotationY(Math.PI / 4));
    expect(findOverlap(box(), box(), turned, 0.5)).not.toBeNull(); // 対角線の半分 70.7 + 50 > 118
    expect(findOverlap(box(), box(), at(122).multiply(new Matrix4().makeRotationY(Math.PI / 4)), 0.5)).toBeNull();
  });
});

const solid = (n: SceneNode, geometry = box(), offset = at(0), moving = true): Solid => ({ nodeId: n.id, geometry, offset, moving });
const run = (nodes: SceneNode[], actions: Action[], solids: Solid[], focus?: Set<string>) => {
  const schedule = computeSchedule({ nodes, scenario: { actions, targetCycleTime: 0 } });
  return findInterferences(solids, nodes, buildPoseIndex(schedule, nodes), { times: sampleTimes(0, 2, 0.1, []), tolerance: 0.5, focus });
};

describe('動作中の干渉', () => {
  const a = createNode('box', { id: 'a' });
  const wall = createNode('box', { id: 'wall', transform: { position: [300, 0, 0] } });
  // 0〜1 秒で 250 mm 進む。200 mm（0.8 秒）で壁に触れ、以降めり込む
  const move = createAction(a, { id: 'm', axis: '+x', distance: 250, speed: 250, accelTime: 0 });

  it('動いた部品が当たる時間帯を返す', async () => {
    const res = await run([a, wall], [move], [solid(a), solid(wall)]);
    expect(res.complete).toBe(true);
    expect(res.pairs).toHaveLength(1);
    expect(res.pairs[0]).toMatchObject({ a: 'a', b: 'wall', firstTime: 0.9, periods: [{ from: 0.9, to: 2 }] });
    expect(res.pairs[0].point[0]).toBeGreaterThan(245);
  });
  it('一緒に動く部品の重なりは、全時間帯の干渉として返す', async () => {
    const child = createNode('box', { id: 'c', parentId: 'a', transform: { position: [50, 0, 0] } });
    const res = await run([a, child], [move], [solid(a), solid(child)]);
    expect(res.pairs[0].periods).toEqual([{ from: 0, to: 2 }]);
  });
  it('動く部分と動かない部分を持つ部品でも、固定部どうしの重なりを全時間帯で返す', async () => {
    const other = createNode('box', { id: 'o' });
    const res = await run([a, other], [move], [solid(a, box(), at(0), true), solid(a, box(), at(0), false), solid(other)]);
    expect(res.pairs[0].periods).toEqual([{ from: 0, to: 2 }]);
  });
  it('対象を指定すると、その部品が関わる組だけを調べる', async () => {
    const x = createNode('box', { id: 'x', transform: { position: [320, 0, 0] } });
    const all = await run([a, wall, x], [], [solid(a), solid(wall), solid(x)]);
    expect(all.pairs).toHaveLength(1);
    const some = await run([a, wall, x], [], [solid(a), solid(wall), solid(x)], new Set(['a']));
    expect(some.pairs).toHaveLength(0);
  });
});
