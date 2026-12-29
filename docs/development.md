# 開発ガイド（Machine Review）

アプリの開発・ビルド・テスト・内部仕様・リリース運用をまとめた開発者向けドキュメントです。利用者向けの説明はルートの [README.md](../README.md) を参照してください。

## 必要な環境・ツール

- Go 1.26 以降
- Node.js 22 以降
- Wails v3 CLI（`go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0`）
- Windows で実行・ビルドする場合：WebView2 ランタイム（Windows 10/11 は標準で導入済み）
- インストーラー作成時：NSIS（`makensis`）

## 開発・ビルド・検証コマンド

```bash
# 初回の依存関係導入
cd frontend && npm ci && cd ..

# デスクトップ版の開発起動（Windows）
wails3 task dev

# ブラウザ単体での画面開発・確認（保存はダウンロード、開くはファイル選択で代替）
cd frontend && npm run dev
# http://localhost:9245/?backend=browser を開く

# Windows 向け実行ファイルビルド（bin/machine3d.exe。Linux からのクロスビルド可）
wails3 task windows:build

# Windows インストーラー作成（bin/machine3d-v<バージョン>-windows-amd64-installer.exe）
wails3 task windows:package ARCH=amd64

# フロントエンド検証
cd frontend
npm run typecheck && npm run lint && npm test   # 型チェック・lint・単体テスト
npx playwright install chromium-headless-shell   # 初回のみ
npm run e2e                                      # 業務フローの E2E（ブラウザ版バックエンド。ポートは E2E_PORT で変更可、既定 9300）
npm run e2e:desktop                              # Windows版の E2E（Windows のみ。下の「Windows版の E2E」を参照）

# Go 検証（main / services は Wails の GTK/WebKitGTK 依存があるため internal を対象）
go vet ./internal/... && go test ./internal/...
```

## ディレクトリ構成

| パス | 内容 |
| --- | --- |
| `main.go`, `services/` | Wails のエントリーポイントと、保存・読み込み・取り込み・復旧・MCP中継のサービス |
| `internal/mcpserver/` | MCP の通信（Streamable HTTP）・認証・入力検査。実処理は画面側へ中継 |
| `internal/project/` | `.m3r` の読み書き、作業フォルダ、復旧データ、設定ファイル、最近使ったファイル |
| `internal/windowsize/` | ウィンドウサイズの保持・補正 |
| `frontend/src/domain/` | データ型、旧形式の変換、速度プロファイル、スケジュール計算、姿勢計算、密着の計算、ロボットの関節角と経路、部品構成操作、仮部品のCAD差し替え、干渉確認と「要対応」の集計、案の分岐と比較（純関数） |
| `frontend/src/store/` | ドキュメント（Undo/Redo）、画面状態、最近の色、仮部品のCAD差し替え、案の比較、AI・MCP状態、設定 |
| `frontend/src/ai/` | AIへの指示文生成、形状のテキスト化、AI変更データの検査と反映（純関数） |
| `frontend/src/mcp/` | MCP ツールの定義・処理、AIクライアントごとの接続設定生成、直接操作の指示文生成 |
| `frontend/src/viewport/` | 3D表示（React Three Fiber）、ギズモ、面合わせと密着の表示、動作とロボット位置のガイド、コメントピン、撮影、配置計算、案を並べる描画 |
| `frontend/src/ui/`, `frontend/src/app/` | 画面部品と操作コマンド・レビューと比較の干渉確認・自動保存・自動復旧タイマー |
| `frontend/src/manual/` | 使い方の動画マニュアル。内容（`manuals.ts`）、始まりの装置（`starts.ts`）、説明文を出す位置（`captionPlace.ts`）、アプリの外の作業を見せる絵（`cards.ts`）、時間割（`timeline.ts`）、再生（`player.ts`）、再生画面への操作（`StageBridge.tsx`）、右クリックした場所からの選択（`resolveManual.ts`） |
| `frontend/src/styles/`, `frontend/src/theme/` | 色・文字の大きさなどの定義と、Fluent UI のテーマ |
| `frontend/src/importers/` | CADの取り込み。STEP は `step/` で複数の Web Worker に分けて読む。ほかの形式は、1MB以上なら Web Worker、小さければその場で読む |
| `frontend/occt/` | STEP 読み込み部品（WebAssembly）のビルド済みファイルと、作り直すためのソース・手順 |
| `frontend/src/backend/` | デスクトップ版／ブラウザ版のバックエンド抽象化 |
| `frontend/e2e/`, `frontend/e2e-desktop/` | ブラウザ版と Windows版の E2E |
| `samples/` | 試用・確認用のサンプル CAD ファイル |
| `promo/` | 紹介動画と README 先頭ループ画像の生成スクリプト群 |

## ファイル形式（`.m3r`）とローカルデータ

### `.m3r` アーカイブ構造

zip 形式で次を格納します。

```text
project.json                        モデル・動作・レビュー・案（format と version 付き）
assets/<sha256先頭16桁>.<拡張子>    取り込んだCADファイル（内容が同じなら1つに重複排除）
```

- 保存時は一時ファイルに書き込んでから原子的に置き換えます。途中で失敗しても元のファイルは壊れません。
- 置き換え前のファイルは `<ファイル名>.m3r.bak` として1世代残します。自動保存した内容では `.bak` を置き換えず、利用者が最後に保存した（または開いた）ときの内容を保ちます（`internal/project/tracker.go`）。
- 自動保存（`ProjectService.AutoSave`）は、最後に開いた・保存したときから更新日時か大きさが変わったファイルを上書きせず、エラーを返します。画面側の間隔・再試行・保存の催促は `frontend/src/app/autoSave.ts` にあります。ブラウザ版は保存がダウンロードになるため、自動保存に対応しません。
- **案（分岐）**：編集中の案の内容は、これまでと同じく文書の直下（`meta.stage`・`nodes`・`scenario`・`reviews`）に置きます。他の案は `proposals[].content` に同じ形で持ち、編集中の案（`activeProposalId`）の `content` は `null` です。`assets` は全案で共有します。
- **`version`**：案が1つなら `2`、2つ以上なら `3` で保存します。案に対応していないバージョンが、他の案を捨てて上書き保存するのを防ぐためです。案を持たない以前のファイルは「最初の案」として開きます。
- 壊れた案があれば、その案だけを除いて警告し、残りを開きます。元のファイルは上書き保存時に `.m3r.bak` へ残ります。
- `project.json` の上限は 64 MiB です。超える場合は、開けないファイルを作らないよう保存を中止します。
- 読み込み時は形式・サイズ・パスを検査し、欠けた項目は補正して開きます（補正内容は画面に表示）。

座標と `version`：

- 座標は右手系で、X が右、Y が奥、Z が上です（単位は mm・度・秒）。
- `version` 2 以降がこの座標系です。`version` 1（Y が上）は、読み込み時に `frontend/src/domain/migrate.ts` が見た目の配置と動きを保って変換します。
- 取り込み時に選んだ上方向が形式の既定（glTF は Y、ほかは Z）と違うときは、形状は変えずに最上位の部品（`importRoot`）の `rotation` を X 軸まわりに ±90° にします（`frontend/src/importers/upAxis.ts`）。選択そのものは `.m3r` に保存しません。
- アプリが対応するより新しい `version` のファイルは開かずに、アプリの更新を案内します。
- 工程が運ぶワークは `carry`、ロボットの登録位置は `scenario.points` に保存します。

### ローカル保存データ（`%LOCALAPPDATA%\MachineReview\`）

| パス | 内容 |
| --- | --- |
| `settings.json` | テーマ・自動保存の間隔（`autoSaveMinutes`、分。`0` はしない）・新しいバージョンを知らせるか（`updateCheck`）と知らせないバージョン（`skippedVersion`）・作成者名・最近の色・設定画面で選んだAIの種類・取り込み時に前回選んだ上方向（ファイルの種類ごと）・起動時の基本マニュアルの案内を出したか（`manualIntro`）（破損時は `settings.json.broken` に退避） |
| `mcp.json` | MCP サーバーの有効/無効・ポート番号・256bitトークン（破損時は停止・再生成） |
| `recovery.json` | 未保存の変更がある間、20秒ごとに保存される復旧データ |
| `recent.json` | 最近使ったファイルの場所（最大10件） |
| `workspaces/<ID>/` | 作業中の取り込んだCADファイル。復旧に使うものを除き、7日より古いものは起動時に削除 |
| `webview/` | WebView2 が作るデータ（`main.go` で場所を固定） |

### 干渉と指摘の対応付け

ファイル形式を変えないため、干渉の「問題なし」と、干渉から作った指摘は、`reviews` の1件として保存し、本文の最後に `［干渉の確認：<部品ID>|<部品ID>］`・`［干渉の指摘：…］` の目印を付けます（`frontend/src/domain/hits.ts`）。画面とAIへの指示文では目印を隠します。以前のバージョンのアプリで開くと、目印は本文の一部として見えます。

## 画面の構成

- 作業の段（`uiStore.mode`）は、モデル作成 `model`・動作作成 `motion`・レビュー `review` と、案の比較 `compare` です。
- 画面の端に固定するパネルの寸法は、`frontend/src/viewport/placement.ts` の `dockInsets` だけで決めます。3Dの投影・視点ボタン・通知・ピンの登録フォームも同じ値を使うため、パネルを増やすときはここへ加えてください。
- 右クリックメニューは、開く場所の判定と並びを `frontend/src/ui/ContextMenu.tsx`、項目を `frontend/src/ui/contextItems.tsx` に置き、部品の一覧の右クリックと右のパネルの「…」でも同じ項目を使います。ツールと作業の段の名前・記号は `frontend/src/ui/tools.tsx` にまとめています。
- 「繰り返す」（F4）の対象にする操作は、実行した後に `frontend/src/store/repeatStore.ts` の `rememberOperation` へ登録します。部品のIDではなく操作の種類と量を覚え、繰り返すときに選んでいる部品へ反映します。数値欄での変更と、AIによる変更は対象にしていません。
- 範囲選択の判定は `frontend/src/domain/rangeSelect.ts`（純関数）、ドラッグの操作は `frontend/src/viewport/rangePick.tsx` にあります。
- ボタン・入力欄・タグ・見出しは `frontend/src/ui/kit.tsx` を使い、寸法・角丸・文字の大きさをそろえます。
- 操作部品の色と寸法は `frontend/src/styles/index.css` にまとめています。主操作のボタンは緑、補助操作のボタンは無彩色にします。選択とフォーカスには青、削除の確認には赤を使います。32px を標準の操作部品の高さとし、狭い欄には共通部品の小さい指定を使います。明暗のコントラストは単体テスト、作業画面での適用と配置は `frontend/e2e/design.spec.ts` で確認し、既存の CI で実行します。
- 装置の内容を変える切替欄（動きの種類、対応状況など）は、矢印キーではフォーカスだけを移し、Space・Enter・クリックで決めます。移っただけで経路の形などが変わらないようにするためです。画面の明るさや再生速度のように、装置の内容を変えない欄だけ、`SlidingTabs` の `arrowSelects` で矢印キーでの切り替えを指定します。
- 切替欄では、選択の枠を項目の端に、キーボードのフォーカスの枠をすき間を空けた内側に引き、2つを見分けられるようにします。

### 画面のアンチパターン

| 避けること | 代わりにすること |
| --- | --- |
| 背景色で選択を示している行の左端に色付きの縦線を重ねる。部品一覧で選択行に出していた青い線がこの例です。 | 選択は行の背景色と `aria-selected` などで示します。キーボードのフォーカスは枠で示します。 |

### 文字の役割

フォントの順番と、役割ごとの大きさ・行間・字間は `frontend/src/styles/index.css` だけで決めます。画面では次のクラスを使い、大きさ・行間・字間を直接書きません（`frontend/src/theme/typography.test.ts` で確かめています）。

| クラス | 使うところ | 大きさ | 行間 | 字間 |
| --- | --- | --- | --- | --- |
| `text-read` | 続けて読む文章。説明、注意・エラーの文、確認画面の本文、入力する文章 | 14px | 1.7 | 0.02em |
| `text-read-lg` | 広い場所で続けて読む文章。動画マニュアルの説明文と案内 | 16px | 1.7 | 0.02em |
| `text-ui` | ボタン、入力欄、一覧、パネルの中の見出し、短い注意 | 13px | 1.5 | 0 |
| `text-ui-lg` | 主な操作。作業の段、始め方、マニュアルの題名 | 14px | 1.5 | 0 |
| `text-note` | 補足、単位、タグ、項目名、小さいボタン | 12px | 1.5 | 0 |
| `text-head`・`text-head-lg` | 画面・パネルの見出し | 16px・18px | 1.5 | 0 |
| `text-figure` | 結果として大きく見せる数値 | 22px | 1.5 | 0 |

- 12px より小さい文字は使いません。操作の判断に必要な文を `text-note` だけで示さず、`text-ui` か `text-read` にします。
- 寸法・時間などの数値には `num` を付けます。桁の幅がそろい、値が変わっても表示が左右に揺れません。
- `leading-stack`（行間1.25）は、画面上部の装置名と保存の状態のように、1行ずつの文字を上下に重ねるところだけで使います。
- 仮名の間を詰める設定（`palt`）は、幅の限られるボタンや一覧のために画面全体で使い、`text-read`・`text-read-lg` では外します。
- 日本語は、同梱した Noto Sans JP で表示します。文字の範囲ごとに124個のファイルに分かれていて、画面に出る文字の分だけ読み込みます。
  - 同梱による変化（2026年12月に測定）：Windows 向けの実行ファイルは30.3MBから35.9MB、圧縮すると5.5MB増。起動して最初の画面が出るまでは、Linux のブラウザで133msから141ms（各10回の中央値）。
- 例外は `frontend/src/ui/ManualCard.tsx` です。外部のAIの画面を見せる絵なので、枠の寸法に合わせて文字の大きさを直接書いています。

## 拡張の受け口

- **AIによるモデル生成・更新**：`frontend/src/ai/result.ts` の `buildAiPlan` が、AIの変更データ（`machine-review-ai-result` 形式）を検査して文書へ反映します。API などで直接つなぐ場合も同じ形式を使えます。指示文を変えるときは `frontend/src/ai/prompt.ts` を直します。直接操作（MCP）の指示文は `frontend/src/mcp/prompt.ts` で作り、依頼の内容の部分は共通です。ツールの名前や使い方を変えたときは、こちらも見直してください。
- **MCP ツールの追加**：`frontend/src/mcp/tools/` に名前・説明・入力スキーマ・処理を1件追加すると、起動時に Go 側へ自動登録されます（Go 側の変更は不要）。文書を変更するツールは `editTool` で作ると、`revision` 照合・履歴登録・画面通知が共通で付きます。
- **動画マニュアルの追加・変更**：内容は `frontend/src/manual/manuals.ts` に書きます。方針、避けること、作り方、確認の手順は [manual.md](manual.md) にまとめています。画面のボタンの名前・場所・`data-testid` や操作の手順を変えたときは、関係するマニュアルも同じ変更の中で直してください。
- **接続する AI クライアントの追加**：`frontend/src/mcp/clients.ts` の一覧に追加します。
- **干渉確認**：計算は `frontend/src/domain/interference.ts`、形状の取り出しと時間の上限は `frontend/src/viewport/interferenceCheck.ts` にあり、レビュー・案の比較・MCP ツールが同じ計算を使います。結果は文書に保存せず、形・配置・表示・動きが変わると調べ直します（`frontend/src/app/checkKey.ts`）。
- **PLC 連携**：シナリオは `frontend/src/domain/schedule.ts` の `computeSchedule` が開始条件から絶対時刻を求める純関数です。開始条件に PLC 信号を追加する場合はここを拡張します。

## アイコン・サンプル・紹介動画・同梱ファイル

- **アプリアイコン**：元データは `build/appicon.svg` です。変更した場合は 1024×1024 の `build/appicon.png` を書き出し、`wails3 task common:generate:icons` で `build/windows/icon.ico` を再生成します。画面左上のロゴとファビコンは `frontend/public/appicon.svg` を使うため、同じ内容にそろえてください。
- **サンプル CAD**：`samples/` 内のサンプル CAD（`rotary-assembly_animated.glb` を除く生成物）は `node frontend/scripts/make-samples.mjs` で再生成できます。
- **紹介動画とループ画像**：生成手順・構成・編集箇所は [promo/README.md](../promo/README.md) を参照してください。
- **同梱ファイル（STEP 読み込み・ライセンス）**：`frontend/scripts/copy-vendor.mjs`（`predev` / `prebuild` / `prebuild:dev` で自動実行）が、STEP 読み込み部品（`frontend/occt/prebuilt/`）を `frontend/public/occt/` へ、アプリ本体（`LICENSE`・`NOTICE`）と STEP 読み込み部品・フォント・Tailwind CSS・Go のライブラリのライセンス全文を `frontend/public/licenses/` へ複製します。アプリの「ライセンス」画面がこれを表示します。
- **ライセンス一覧の更新**：npm のライブラリはビルド時に自動でまとめます（`frontend/scripts/license-notices.mjs`）。ライセンス文のないパッケージがあるとビルドが止まるので、配布元から写して `licenses/npm/` に置きます。`go.mod` の依存を変えたら `node frontend/scripts/make-go-licenses.mjs` を実行します（忘れると単体テストが失敗します）。
- **STEP 読み込み部品の更新**：ふだんの開発・CI・リリースでは、リポジトリに入っているビルド済みファイルを使います。OCCT の更新や入口の変更で作り直すときだけ Docker が必要です。手順と確認方法は [frontend/occt/README.md](../frontend/occt/README.md) を参照してください。

## CI/CD とリリース手順（GitHub Actions）

| ワークフロー | きっかけ | 内容 |
| --- | --- | --- |
| `.github/workflows/ci.yml` | `main` への push、プルリクエスト、手動 | フロントエンドの型チェック・lint・単体テスト・E2E、Go（`internal/`）の vet と単体テスト、Windows ランナーでの Windows版 E2E |
| `.github/workflows/release.yml` | `v` で始まるタグの push（例：`v0.3.2`）、手動 | Windows ランナーで検証後に `wails3 task windows:package ARCH=amd64` でインストーラーを作成し、SHA-256 とともに同じタグの GitHub Release に添付（Release が無ければ下書きを作成）。続けて STEP 読み込み部品のソースも添付（失敗したら公開せずに、このジョブをやり直す）。手動実行時は Artifacts（30日保存）に出力 |

### CI の E2E を再現する

CI は本番ビルドを配信します。Playwright のテストは、実行時間の目安が長いものから、合計時間が短いランナーへ割り当てます。長いテストの目安は [distribute.ts](../frontend/e2e/distribute.ts) にあり、新しいテストも既定の秒数で割り当てられます。3D 描画で CPU を取り合わないよう、各ランナーのワーカーは1つです。分割数は `ci.yml` の `matrix.shard` で調整できます。

失敗した場合はジョブ名の番号と同じ `playwright-test-results-<番号>` を確認してください。例えば `E2E (3/18)` は、同じコミットの `frontend/` で依存関係を導入後、次のコマンドで再現できます。

```bash
npm run build
E2E_PREVIEW=1 npm run e2e -- --fully-parallel --shard=3/18
```

普段の `npm run e2e` は開発サーバーで全件実行します。CI で依存関係の不整合が疑われる場合は、Actions の Caches で該当ブランチの `e2e-` から始まるキャッシュを削除し、CI を再実行すると `npm ci` からやり直せます。

### Windows版の E2E

`frontend/e2e-desktop/` は、ビルドしたアプリを実際に起動し、ブラウザ版では通らない経路（WebView2、Windows のファイル選択画面、Go 側の保存・自動保存、×ボタンでの終了、MCP サーバー）を確かめます。CI では、Linux でビルドした実行ファイルを渡し、「Windows 版 E2E」のジョブがテストを1件ずつ並列に動かします。テストを増やしたら、`ci.yml` の `desktop` の `matrix.shard` も増やしてください。手元の Windows では次のとおりです。

```bash
wails3 task windows:build ARCH=amd64 EXTRA_TAGS=e2e
go build -o bin/winctl.exe ./frontend/e2e-desktop/winctl   # ファイル選択画面を操作するプログラム
cd frontend && npm run e2e:desktop
```

- `e2e` タグは、テストから画面を操作するためのリモートデバッグを使えるようにします（`browserargs_e2e.go`）。タグなしのビルドには含まれません。`e2e` タグの実行ファイルは配布しないでください。
- テストは一時フォルダを `LOCALAPPDATA` にして起動するため、普段の設定・復旧データ・最近使ったファイルには触れません。
- 自動保存は、1分の間隔を待たずにアプリが見る現在時刻を進めて確かめます。
- 失敗した場合は `desktop-test-results-<番号>` の `screen.png`（画面全体の画像）を確認してください。
- 変更箇所ごとにどの確認が要るかは、[verify スキル](../.agents/skills/verify/SKILL.md) にまとめています。

### リリース時の注意点

- **タグ push 前のバージョン更新**：`build/config.yml`・`build/windows/info.json`・`build/windows/nsis/wails_tools.nsh`・`frontend/package.json` のバージョンを、タグ（先頭の `v` を除く）と一致させてください。1つでも違うと、最初の確認ステップでビルドが停止します。アプリは `frontend/package.json` の値を今のバージョンとして、新しいバージョンがあるかを判断します。
- **下書き Release の事前作成**：Release の作成者を本人にしたい場合は、タグを push する前に `gh release create vX.Y.Z --draft --title vX.Y.Z --notes-file <ノート>` で下書きを作成します。ビルドはその下書きに添付するだけなので、添付を確認してから `gh release edit vX.Y.Z --draft=false` で公開してください。
- **容量上限**：Release の添付ファイルは Actions の成果物保存容量（Artifacts）を消費しないため、容量上限でタグビルドが止まることはありません。
- **失敗時の対処**：対象 Run の失敗したステップのログを確認し、修正後は同じタグを付け直さずに次のバージョンのタグを打つか、Actions 画面から「Re-run jobs」で再実行してください。
