import { basename } from 'node:path';
import type { FullConfig, Reporter, Suite, TestRun } from '@playwright/test/reporter';

// CI の実測（2026-12-27 の4回の平均）をもとに、長いテストだけ個別の目安を秒単位で置く。
// 新しいテストや名前が変わったテストは、ファイルごとの目安で振り分ける。
const secondsByTitle = new Map<string, number>([
  ['マニュアル「AIに指摘を直してもらう」に、重なりと勝手な動きがない', 120],
  ['マニュアル「箱を運ぶ装置を作り、1.5秒に収める」に、重なりと勝手な動きがない（後半）', 90],
  ['マニュアル「箱を運ぶ装置を作り、1.5秒に収める」に、重なりと勝手な動きがない（前半）', 85],
  ['マニュアル「部品をまとめ、動かないように固定する」に、重なりと勝手な動きがない', 80],
  ['マニュアル「部品が当たる場所を見つけ、直して記録に残す」に、重なりと勝手な動きがない（後半）', 75],
  ['マニュアル「別の案を作り、並べて比べる」に、重なりと勝手な動きがない', 75],
  ['マニュアル「部品が当たる場所を見つけ、直して記録に残す」に、重なりと勝手な動きがない（前半）', 70],
  ['始めから見ると、止まらずに次の区切りへ進み、数値を入れるときだけ近づく', 65],
  ['基本マニュアルを最後まで見ると、次からのマニュアルで使う装置ができあがる', 45],
  ['マニュアル「すき間をなくして、部品どうしを付ける」に、重なりと勝手な動きがない', 40],
  ['操作の名前は場面の間ずっと出ていて、操作の途中で文の位置が変わらない', 35],
  ['止める・場所を選ぶ・キーで動かす、の後も、続きから再生できる', 35],
  ['AI連携：取込CADの形状をテキストで渡し、直した形状に差し替えて保存できる', 30],
  ['説明文は操作する場所の横に出て、カーソルに重ならない。まわりには後ろの画面が見える', 30],
  ['CAD取込：GLB の部品階層が保たれ、CAD部品ごとに選んだ今の部品と差し替えられる', 30],
  ['再生の速さを変えられ、次に開くマニュアルにも使う', 30],
  ['マニュアル「別の案を作り、並べて比べる」を最後まで再生できる', 30],
  ['はじめて起動したときに一度だけ、基本マニュアルを案内する', 30],
]);
const secondsByFile = new Map<string, number>([
  ['manual-audit.spec.ts', 50],
  ['manual.spec.ts', 21],
  ['assembly.spec.ts', 13],
  ['mcp.spec.ts', 7],
  ['proposals.spec.ts', 14],
]);

export default class DistributeTests implements Reporter {
  async preprocess({ config, suite, testRun }: { config: FullConfig; suite: Suite; testRun: TestRun }) {
    const { shard } = config;
    if (!shard) return;
    const tests = suite.allTests();
    // 順序を守る必要があるテストがあれば、Playwright の分割を使う。
    if (tests.some((test) => testRun.mode(test.parent) !== 'parallel')) return;

    const byTime = tests.map((test) => ({
      test,
      seconds: secondsByTitle.get(test.title) ?? secondsByFile.get(basename(test.location.file)) ?? 11,
    })).sort((a, b) => b.seconds - a.seconds);
    const secondsByShard = Array<number>(shard.total).fill(0);

    testRun.skipSharding();
    // 長いテストから、合計時間が最も短いランナーへ順に割り当てる。
    for (const { test, seconds } of byTime) {
      const index = secondsByShard.indexOf(Math.min(...secondsByShard));
      secondsByShard[index] += seconds;
      if (index !== shard.current - 1) testRun.exclude(test);
    }
  }
}
