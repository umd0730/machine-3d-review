import { describe, expect, it } from 'vitest';
import { emptyNewMachineForm, type ReviewPromptInput } from '../ai/prompt';
import { buildPoseIndex } from '../domain/pose';
import { createSampleProject } from '../domain/sample';
import { computeSchedule } from '../domain/schedule';
import { buildMcpFixPrompt, buildMcpNewPrompt } from './prompt';

const doc = createSampleProject();
const schedule = computeSchedule(doc);
const fix = (over: Partial<ReviewPromptInput> = {}) =>
  buildMcpFixPrompt({ doc, schedule, poseIndex: buildPoseIndex(schedule, doc.nodes), requests: [{ reviewId: 'r1', nodeIds: ['chute'], scope: 'model', note: '' }], policy: 'ask', ...over });
const hit = { a: 'stopper', b: 'chute', periods: [{ from: 0.5, to: 0.8 }], firstTime: 0.5, point: [10, 20, 30] as [number, number, number] };

describe('直接操作の指示文', () => {
  it('対象の装置・指摘の id・変えてよい範囲を載せ、現状と回答の形式は省く', () => {
    const p = fix();
    expect(p).toContain(`名前：${doc.meta.name}`);
    expect(p).toContain('# 指摘 #1（変更する対象：モデル）');
    expect(p).toContain('レビューの id：r1');
    expect(p).toContain('done にはしない');
    expect(p).not.toContain('編集中の案');
    expect(p).not.toContain('machine-review-ai-result');
    expect(p).not.toContain('# 関係する部品の現状');
  });

  it('案が複数あれば、編集中の案も確かめさせる', () => {
    const [first] = doc.proposals;
    const two = { ...doc, proposals: [{ ...first, name: 'A案' }, { ...first, id: 'other', no: 2, name: 'B案' }], activeProposalId: first.id };
    expect(fix({ doc: two })).toContain('編集中の案：A案');
  });

  it('干渉だけの依頼では、指摘の更新を求めない', () => {
    const p = fix({ requests: [], hits: [{ hit, nodeIds: ['stopper'], scope: 'auto', note: '' }], extras: [{ text: '配色は変えない', nodeIds: ['chute'], scope: 'model' }], policy: 'guess' });
    expect(p).toContain('# 干渉 1');
    expect(p).toContain('依頼した干渉がなくなり');
    expect(p).toContain('# 要望（最優先。変更する対象：モデル）\n配色は変えない\n変えてよい部品：排出シュート（id: chute）');
    expect(p).toContain('質問せずに進める');
    expect(p).not.toContain('update_review');
  });

  it('新しい装置では、空の装置だけを対象にし、入力した条件と未定の項目を載せる', () => {
    const p = buildMcpNewPrompt({ ...emptyNewMachineForm(), overview: '搬送機', width: '1400' });
    expect(p).toContain('部品と工程が0件か確かめる');
    expect(p).toContain('設置範囲の幅：1400 mm');
    expect(p).toContain('- 目標サイクルタイム');
    expect(p).not.toContain('別の呼び出しで設定する');
    expect(p).not.toContain('GLB');
  });
});
