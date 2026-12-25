// MCP で接続した AI に渡す指示文を作る。現状は AI がツールで読み取るため、依頼の内容と進め方だけを書く。
import { hitSection, newMachineBrief, requestWords, reviewSection, type NewMachineForm, type ReviewPromptInput, type UnknownPolicy } from '../ai/prompt';
import type { ProjectDoc } from '../domain/types';
import { SERVER_NAME } from './clients';

const PREFACE = `MCPサーバー「${SERVER_NAME}」のツールで、起動中のアプリ Machine Review を直接操作してください。
ツールを使えないときは、ファイルの作成などで代用せず、接続できないことを知らせてください。`;

const EDIT_RULE = `編集ツールの revision には、直前の結果の値を渡す。文書が変わったというエラーや時間切れのときは、そのまま再送せず、get_project などで現状を取得し直し、まだ必要な変更だけを行う。`;
const SAVE_RULE = `ファイルの保存は、利用者が画面で確かめてから行う。`;

const decide = (policy: UnknownPolicy, base: string) =>
  policy === 'ask'
    ? `結果が変わる寸法・位置・向き・移動量・タイミングを決められなければ、変更する前に質問する。重要な順に最大5問とし、番号と選択肢を付ける。どの質問にも「おまかせ」と、その場合に使う具体的な値を入れる。「おまかせ」の項目は、${base}。`
    : `質問せずに進める。決まっていない寸法・位置・向き・移動量・タイミングは、${base}。`;

const steps = (list: (string | false)[]) =>
  `# 進め方\n${list
    .filter(Boolean)
    .map((x, i) => `${i + 1}. ${x}`)
    .join('\n')}`;

const activeProposal = (doc: ProjectDoc) => (doc.proposals.length > 1 ? doc.proposals.find((p) => p.id === doc.activeProposalId)?.name : undefined);

export function buildMcpFixPrompt(input: Omit<ReviewPromptInput, 'lookup' | 'now'>): string {
  const { doc, requests, hits = [], note = '', policy } = input;
  const { topic, subject } = requestWords(input);
  const reviews = new Map(doc.reviews.map((r) => [r.id, r]));
  const proposal = activeProposal(doc);
  const target = doc.scenario.targetCycleTime;
  return (
    [
      `# 依頼
産業用設備の3Dモデルと動作を、下の${topic}に沿って修正してください。
${subject}に関係のない部品と工程は変えないでください。
${PREFACE}`,
      `# 対象の装置
名前：${doc.meta.name}${proposal ? `\n編集中の案：${proposal}` : ''}${target > 0 ? `\n目標サイクルタイム：${target.toFixed(2)}秒` : ''}`,
      ...requests.flatMap((q) => {
        const r = reviews.get(q.reviewId);
        return r ? [`${reviewSection(r, q, input)}\nレビューの id：${r.id}`] : [];
      }),
      ...hits.map((h, i) => hitSection(h, i + 1, input)),
      note.trim() ? `# 全体への要望（最優先）\n${note.trim()}` : '',
      steps([
        `get_project で、開いている装置${proposal ? 'と編集中の案' : ''}が上と同じか確かめる。違えば、何も変えずに知らせる。`,
        'list_parts・get_parts・get_sequence で、関係する部品と工程の現状を調べる。直す前の干渉も check_interference で調べておく。',
        decide(policy, '隣の部品の寸法・すき間・色・向き・動作速度に合わせる'),
        `apply_changes で直す。関係する変更は1回にまとめる。${EDIT_RULE}`,
        `capture_screenshot と check_interference で結果を確かめる。${hits.length ? '依頼した干渉がなくなり、' : ''}直す前になかった干渉が増えていないことを確認し、問題があれば直す。`,
        requests.length > 0 && 'update_review で、直した指摘の reply に変えた点を書き、status を progress にする。完了かどうかは利用者が決めるため、done にはしない。',
        SAVE_RULE,
      ]),
      `# 報告
最後に、${hits.length ? '指摘番号と干渉の番号' : requests.length ? '指摘番号' : '変更'}ごとに変えた点、自分で決めた値と根拠、直せなかった点、確認してほしい点を短く説明してください。`,
    ]
      .filter(Boolean)
      .join('\n\n') + '\n'
  );
}

export function buildMcpNewPrompt(f: NewMachineForm): string {
  return (
    [
      `# 依頼
次の産業用設備の3Dモデルと動作を作成してください。
構想検討用なので、ねじや配線などの細部は不要です。
${PREFACE}`,
      ...newMachineBrief(f),
      steps([
        'get_project で、開いている装置の部品と工程が0件か確かめる。0件でなければ、何も変えずに知らせる。',
        decide(f.policy, '入力済みの寸法と釣り合う一般的な値にする'),
        `update_project で、何の機械か分かる短い名前を付ける。${f.targetCycle.trim() ? '目標サイクルタイムも、別の呼び出しで設定する。' : ''}`,
        `apply_changes で、部品と工程をユニットごとに追加する。${EDIT_RULE}
   - シリンダやコンベアなどは、用意された種類（kind）を使う。ほかは box と cylinder を組み合わせ、表せない形だけを shape にする。
   - 一緒に動く部品は、動く部品の子にする。固定部を、動く部品の子にしない。
   - 部品には、役割が分かる日本語の名前を付ける。主な部品の名前は、上の表記のまま使う。`,
        'capture_screenshot と check_interference で、部品が宙に浮いていないか、動作中にぶつからないかを確かめ、問題があれば直す。',
        SAVE_RULE,
      ]),
      `# 報告
最後に、自分で決めた値と根拠、直せなかった点、確認してほしい点を短く説明してください。`,
    ].join('\n\n') + '\n'
  );
}
