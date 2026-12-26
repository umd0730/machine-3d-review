---
name: verify
description: コードを変更した後、コミットや完了報告の前に使う。変更した場所に合う確認方法を選び、実際に動かして確かめる。
---

# Verify

変更した場所から必要な確認を選び、実行した結果だけを報告する。全部を毎回実行する必要はない。

## 手順

1. `git diff --stat` と `git status --short` で変更した場所を確かめ、下の表で当てはまる行をすべて選ぶ。
2. 選んだ確認を実行する。失敗したら原因を直し、失敗したものだけをやり直す。
3. 変更した動作そのものを通るテストがあるかを見る。無ければ足すか、画面で操作して確かめる。既存のテストの成功だけで「動作を確認した」と書かない。
4. 確認したこと、確認していないことと理由を分けて報告する。

## 変更した場所と確認方法

| 変更した場所 | 確認 |
| --- | --- |
| `frontend/` のすべて | 型チェック・lint・単体テスト |
| `frontend/src/domain/`、`frontend/src/ai/` | 上に加え、変えた計算の単体テスト（同じ場所の `*.test.ts`） |
| `frontend/src/ui/`、`app/`、`store/`、`viewport/`、`importers/`、`mcp/` | 上に加え、関係するブラウザ版 E2E。見た目が変わるなら標準（1600×960）と小さい画面で撮影して見る |
| `internal/` | `go vet ./internal/... && go test ./internal/...` |
| `main.go`、`services/`、`browserargs*.go` | Windows 向けの `go vet` と、Windows 版 E2E |
| `frontend/src/backend/`、`app/autoSave.ts`、`app/recovery.ts`、保存・開く・取込・終了の処理 | ブラウザ版 E2E と **Windows 版 E2E の両方**。ブラウザ版は保存をダウンロードで代替し、自動保存がないため、片方では確かめられない |
| `.m3r`・`settings.json` の形式 | 上に加え、以前の形式のファイルを開くテスト。形式の変更は事前の合意が必要（`AGENTS.md`） |
| `build/`、`Taskfile.yml`、`go.mod`、`frontend/package.json` | `wails3 task windows:build ARCH=amd64` と Windows 版 E2E。インストーラーは `release.yml` の手動実行 |
| 文書・スキルだけ | リンク先と、書いたコマンドが動くこと |

## コマンド

```bash
# frontend/ で実行
npm run typecheck && npm run lint && npm test
npm run e2e -- workflows.spec.ts -g "保存と再読込"   # 関係するファイルやテストだけを選ぶ

# リポジトリの直下で実行。main と services は Linux でも Windows 向けに検査できる（先に frontend で npm run build）
GOOS=windows CGO_ENABLED=0 go vet . ./services
```

### Windows 版 E2E

Windows の PC では次のように実行する。普段使っているアプリのデータには触れない。実行中はファイル選択画面が自動で操作されるため、触らずに待つ。

```bash
wails3 task windows:build ARCH=amd64 EXTRA_TAGS=e2e
go build -o bin/winctl.exe ./frontend/e2e-desktop/winctl   # ファイル選択画面を操作するプログラム
cd frontend && npm run e2e:desktop
```

- Windows が無い環境では、push したブランチの CI「Windows 版 E2E」で確かめる。プルリクエストが無ければ `gh workflow run ci.yml --ref <ブランチ>` で動かせる。push の依頼を受けていないときは、未確認として報告する。
- `EXTRA_TAGS=e2e` の実行ファイルは外から画面を操作できる。配布しない。確認後に配布用を作るときは、タグを付けずにビルドし直す。
- 失敗したら、CI の成果物 `desktop-test-results-<番号>` にある画面全体の画像 `screen.png` を見る。

## 自動では確かめられないこと

次に関わる変更は、未確認として報告に書く。

- 実際の設計データの STEP と、GPU での描画の速さ・見た目（CI はソフトウェア描画）
- 共有フォルダー（ネットワークドライブ）上のファイルの保存
- インストーラーでの導入と更新、拡大率の違う複数の画面
