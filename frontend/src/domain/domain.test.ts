import { Vector3 } from 'three';
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { createAction, createNode } from './factory';
import { buildPoseIndex, frameWorldMatrix, motionMatrix } from './pose';
import { makeProfile, positionAt } from './profile';
import { createSampleProject } from './sample';
import { canReference, computeSchedule } from './schedule';
import { parseProject, ProjectFormatError, serializeProject } from './serialize';
import { duplicateNodes, groupNodes, nodeMap, removeActions, removeNodes, reparent, transferBindings, ungroup } from './tree';
import type { ProjectDoc } from './types';

const poses = (doc: Pick<ProjectDoc, 'nodes' | 'scenario'>) => buildPoseIndex(computeSchedule(doc), doc.nodes);
const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('台形速度プロファイル', () => {
  it('最高速度に達する場合は 移動量/速度 + 加減速時間', () => {
    const p = makeProfile(260, 520, 0.1);
    close(p.duration, 0.6);
    close(positionAt(p, 0), 0);
    close(positionAt(p, 0.3), 130);
    close(positionAt(p, 0.6), 260);
    close(positionAt(p, 1), 260);
  });
  it('短い移動は三角形プロファイルになり、速度は上限を超えない', () => {
    const p = makeProfile(10, 500, 0.5);
    expect(p.peakSpeed).toBeLessThanOrEqual(500);
    close(positionAt(p, p.duration), 10);
    close(positionAt(p, p.duration / 2), 5);
  });
  it('加減速 0 は等速', () => {
    const p = makeProfile(100, 50, 0);
    close(p.duration, 2);
    close(positionAt(p, 1), 50);
  });
});

describe('シナリオのスケジュール', () => {
  it('サンプルのサイクルタイムは 2.77 秒', () => {
    const s = computeSchedule(createSampleProject());
    expect(s.errorCount).toBe(0);
    close(s.cycleTime, 2.77, 1e-9);
    close(s.items.get('a3')!.start, 1.47);
    close(s.items.get('a5')!.start, s.items.get('a6')!.start);
  });
  it('循環した開始条件はエラーとして示し、サイクルタイムから除く', () => {
    const doc = createSampleProject();
    doc.scenario.actions.find((a) => a.id === 'a1')!.start = { type: 'afterEnd', refs: ['a6'], delay: 0 };
    const s = computeSchedule(doc);
    expect(s.items.get('a1')!.error).toMatch(/循環/);
    expect(s.errorCount).toBeGreaterThan(0);
    expect(canReference(doc.scenario.actions, 'a4', 'a6')).toBe(false);
    expect(canReference(createSampleProject().scenario.actions, 'a6', 'a2')).toBe(true);
  });
  it('不正な値は利用者向けの説明を返す', () => {
    const doc = createSampleProject();
    doc.scenario.actions[0].speed = 0;
    expect(computeSchedule(doc).items.get('a1')!.error).toMatch(/速度/);
  });
});

describe('姿勢の計算', () => {
  it('直動はロッド方向に移動量だけ動く', () => {
    const doc = createSampleProject();
    const index = poses(doc);
    const m = motionMatrix(nodeMap(doc.nodes), 'pusher', index, 1.67 + 0.6);
    const p = new Vector3().setFromMatrixPosition(m);
    close(p.x, 260, 1e-6);
    // 後退完了で元に戻る
    const back = new Vector3().setFromMatrixPosition(motionMatrix(nodeMap(doc.nodes), 'pusher', index, 2.77));
    close(back.x, 0, 1e-6);
  });
  it('回転は回転中心まわりに回る', () => {
    const t = createNode('turntable', { id: 't' });
    const a = createAction(t, { type: 'rotary', axis: '+z', distance: 90, speed: 90, accelTime: 0, pivot: [100, 0, 0] });
    const doc = { nodes: [t], scenario: { actions: [a], points: [], targetCycleTime: 0 } };
    const m = motionMatrix(nodeMap(doc.nodes), 't', poses(doc), 1);
    const p = new Vector3(200, 0, 0).applyMatrix4(m);
    close(p.x, 100, 1e-6);
    close(p.y, 100, 1e-6);
  });
  it('運ぶワークは、搬送の間だけコンベアと一緒に動く', () => {
    const doc = createSampleProject();
    const index = poses(doc);
    const w0 = new Vector3().setFromMatrixPosition(frameWorldMatrix(nodeMap(doc.nodes), 'work', index, 0));
    const w1 = new Vector3().setFromMatrixPosition(frameWorldMatrix(nodeMap(doc.nodes), 'work', index, 1.47));
    close(w1.x - w0.x, 610, 1e-6);
  });
});

function worldPos(doc: ProjectDoc, id: string) {
  return new Vector3().setFromMatrixPosition(frameWorldMatrix(nodeMap(doc.nodes), id, new Map(), 0));
}

describe('部品構成の操作', () => {
  it('親を変更しても見た目の位置は変わらない', () => {
    const doc = createSampleProject();
    const before = worldPos(doc, 'pusher');
    reparent(doc, ['pusher'], 'conveyor');
    expect(doc.nodes.find((n) => n.id === 'pusher')!.parentId).toBe('conveyor');
    expect(worldPos(doc, 'pusher').distanceTo(before)).toBeLessThan(1e-3);
  });
  it('自分の子孫を親にはできない', () => {
    const doc = createSampleProject();
    expect(reparent(doc, ['frame'], 'work')).toEqual([]);
  });
  it('複製は子孫を含めて新しい ID を振る', () => {
    const doc = createSampleProject();
    const n = doc.nodes.length;
    const [copy] = duplicateNodes(doc, ['gate']);
    expect(doc.nodes.length).toBe(n + 5);
    expect(doc.nodes.filter((x) => x.parentId === copy).length).toBe(4);
  });
  it('グループ化と解除で位置が保たれる', () => {
    const doc = createSampleProject();
    const before = worldPos(doc, 'stopper');
    const g = groupNodes(doc, ['stopper', 'gate_beam'])!;
    expect(doc.nodes.find((x) => x.id === 'stopper')!.parentId).toBe(g);
    expect(worldPos(doc, 'stopper').distanceTo(before)).toBeLessThan(1e-3);
    ungroup(doc, g);
    expect(doc.nodes.find((x) => x.id === 'stopper')!.parentId).toBe('gate');
    expect(worldPos(doc, 'stopper').distanceTo(before)).toBeLessThan(1e-3);
  });
  it('部品を削除すると工程を消して開始条件をつなぎ直し、レビューはその場に残す', () => {
    const doc = createSampleProject();
    removeNodes(doc, ['conveyor']);
    expect(doc.scenario.actions.find((a) => a.id === 'a1')).toBeUndefined();
    // a3 は a1 の後だったが、a1 の開始条件（サイクル開始）を引き継ぐ
    expect(doc.scenario.actions.find((a) => a.id === 'a3')!.start.type).toBe('cycleStart');
    // ワークを消すと、運ぶ工程は残して対象から外す
    removeNodes(doc, ['work']);
    expect(doc.scenario.actions.find((a) => a.id === 'a4')!.carry).toEqual([]);
    expect(computeSchedule(doc).errorCount).toBe(0);
    // センサは架台に付いているので残る
    expect(doc.reviews.find((r) => r.id === 'r3')!.anchor.nodeId).toBe('sensor');
    const before = new Vector3(0, 175, 110).applyMatrix4(frameWorldMatrix(nodeMap(doc.nodes), 'chute', new Map(), 0));
    removeNodes(doc, ['chute']);
    const r1 = doc.reviews.find((r) => r.id === 'r1')!;
    expect(r1.anchor.nodeId).toBeNull();
    expect(new Vector3(...r1.anchor.local).distanceTo(before)).toBeLessThan(1e-3);
  });
  it('編集操作はストアと同じ immer の draft 上でも動く', () => {
    // 実アプリは apply(recipe) 内（draft = Proxy）で呼ぶ。structuredClone などは draft で失敗する
    let doc = createSampleProject();
    doc = produce(doc, (d) => void duplicateNodes(d, ['gate']));
    doc = produce(doc, (d) => void groupNodes(d, ['stopper', 'gate_beam']));
    doc = produce(doc, (d) => void reparent(d, ['pusher'], 'conveyor'));
    doc = produce(doc, (d) => void removeActions(d, ['a4']));
    doc = produce(doc, (d) => void removeNodes(d, ['chute']));
    doc = produce(doc, (d) => {
      d.nodes.push(createNode('importPart', { id: 'cad' }));
      transferBindings(d, 'stopper', 'cad');
    });
    expect(computeSchedule(doc).errorCount).toBe(0);
    expect(doc.scenario.actions.find((a) => a.id === 'a5')!.start.type).toBe('afterEnd');
  });
  it('動作とレビューを別部品へ引き継ぐ', () => {
    const doc = createSampleProject();
    const cad = createNode('importPart', { id: 'cad', transform: { position: [100, 0, 0] } });
    doc.nodes.push(cad);
    const map = nodeMap(doc.nodes);
    const before = new Vector3(235, 0, 0).applyMatrix4(frameWorldMatrix(map, 'stopper', new Map(), 0));
    const r = transferBindings(doc, 'stopper', 'cad');
    expect(r).toEqual({ actions: 2, reviews: 1, unaligned: 0, kept: 0 });
    // ストッパは下向きに回して配置しているため、+X（下降）は CAD 部品では −Z になる
    expect(doc.scenario.actions.find((a) => a.id === 'a2')!.axis).toBe('-z');
    expect(doc.scenario.actions.find((a) => a.id === 'a6')!.axis).toBe('+z');
    const rv = doc.reviews.find((x) => x.id === 'r2')!;
    const after = new Vector3(...rv.anchor.local).applyMatrix4(frameWorldMatrix(nodeMap(doc.nodes), 'cad', new Map(), 0));
    expect(after.distanceTo(before)).toBeLessThan(1e-3);
  });
});

describe('保存形式', () => {
  it('保存して読み込むと同じ内容になる', () => {
    const doc = createSampleProject();
    const { doc: back, warnings } = parseProject(serializeProject(doc));
    expect(warnings).toEqual([]);
    expect(back.nodes).toEqual(doc.nodes);
    expect(back.scenario).toEqual(doc.scenario);
    expect(back.reviews).toEqual(doc.reviews);
  });
  it('他の形式や新しいバージョンは理由付きで拒否する', () => {
    expect(() => parseProject('{')).toThrow(ProjectFormatError);
    expect(() => parseProject('{"format":"x"}')).toThrow(/プロジェクトではありません/);
    expect(() => parseProject('{"format":"machine-review-project","version":99}')).toThrow(/新しいバージョン/);
  });
  it('壊れた参照は補正して警告する', () => {
    const doc = createSampleProject();
    const raw = JSON.parse(serializeProject(doc));
    raw.nodes[1].parentId = 'missing';
    raw.nodes.push({ id: 'bad', kind: 'unknown' });
    const { doc: back, warnings } = parseProject(JSON.stringify(raw));
    expect(back.nodes.find((n) => n.id === 'conveyor')!.parentId).toBeNull();
    expect(warnings.length).toBe(2);
  });
});
