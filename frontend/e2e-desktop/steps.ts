import type { Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter';

/** 遅くなった手順を CI のログから見つけられるよう、1 秒以上かかったものを書き出す。 */
export default class SlowSteps implements Reporter {
  onStepEnd(_test: TestCase, _result: TestResult, step: TestStep) {
    if (step.duration < 1000) return;
    const line = step.location ? `:${step.location.line}` : '';
    console.log(`    ${(step.duration / 1000).toFixed(1).padStart(5)} s  ${step.title.slice(0, 80)}${line}`);
  }
}
