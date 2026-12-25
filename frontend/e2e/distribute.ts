import type { FullConfig, Reporter, Suite, TestRun } from '@playwright/test/reporter';

// 連続したテストをまとめると、複数の 3D 画面を描く比較テストが 1 台に集中する。
// 独立して実行できる場合だけ、テストを先頭から各ランナーに 1 件ずつ配る。
export default class DistributeTests implements Reporter {
  async preprocess({ config, suite, testRun }: { config: FullConfig; suite: Suite; testRun: TestRun }) {
    const { shard } = config;
    if (!shard) return;
    const tests = suite.allTests();
    if (tests.some((test) => testRun.mode(test.parent) !== 'parallel')) return;

    testRun.skipSharding();
    tests.forEach((test, index) => {
      if (index % shard.total !== shard.current - 1) testRun.exclude(test);
    });
  }
}
