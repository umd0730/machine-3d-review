import { expect, it } from 'vitest';
import { createSampleProject } from '../domain/sample';
import { buildPoseIndex } from '../domain/pose';
import { motionProblems } from '../domain/problems';
import { computeSchedule } from '../domain/schedule';
import { checkKey } from './checkKey';

it('干渉の確認結果は、名前・色・指摘の変更では古くならず、形・配置・表示・動きの変更で古くなる', () => {
  const doc = createSampleProject();
  const key = checkKey(doc);
  const edit = (f: (d: typeof doc) => void) => {
    const d = structuredClone(doc);
    f(d);
    return checkKey(d);
  };
  expect(edit((d) => void ((d.nodes[0].name = '別名'), (d.nodes[0].color = '#123456'), (d.reviews = []), (d.scenario.actions[0].name = '別名')))).toBe(key);
  expect(edit((d) => void (d.scenario.targetCycleTime = 9))).toBe(key);
  expect(edit((d) => void (d.nodes[0].transform.position[0] += 1))).not.toBe(key);
  expect(edit((d) => void (d.nodes[0].visible = false))).not.toBe(key);
  expect(edit((d) => void (d.scenario.actions[0].speed += 1))).not.toBe(key);
});

it('計算できない工程を、要対応として示す', () => {
  const doc = createSampleProject();
  const list = (d: typeof doc) => {
    const s = computeSchedule(d);
    return motionProblems(d.nodes, s, buildPoseIndex(s, d.nodes));
  };
  expect(list(doc)).toEqual([]);
  const d = structuredClone(doc);
  const moving = d.scenario.actions.findIndex((a) => a.type === 'linear');
  d.scenario.actions[moving].nodeId = null;
  expect(list(d)[0]).toMatchObject({ no: moving + 1, time: null });
});
