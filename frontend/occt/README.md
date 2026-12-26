# STEP 読込部品

STEP を三角形の形状に変換する WebAssembly です。[occt-import-js](https://github.com/kovacsv/occt-import-js) 0.0.23 と Open CASCADE Technology（OCCT）を元に、読込を速くするための変更を加えて作り直しています。

| ファイル | 内容 |
| --- | --- |
| `prebuilt/` | ビルド済みの `occt-step.js`・`occt-step.wasm`、ライセンス全文、SHA-256。アプリはこれを使う |
| `step-session.cpp` | 追加した入口。元のソースは書き換えない |
| `CMakeLists.patch` | 元のビルド設定からの差分 |
| `warmup.step`、`make_warmup.py` | 起動直後の遅さを隠すため、ファイル選択中に読んでおく小さな STEP と、その生成スクリプト |
| `build.sh` | 作り直すスクリプト。元のソースのコミットと、コンパイラのバージョンを固定している |

## 元の occt-import-js との違い

- **面の色・名前の検索**：面ごとに全部品を順番に調べていた処理を、表で引くようにしました。部品が多い組立ほど速くなります。
- **ファイルの読み取り**：1文字ずつの読み取りを、まとめ読みにしました。
- **結果の受け渡し**：頂点を1つずつ JavaScript へ渡さず、型付き配列でまとめて渡します。
- **最適化**：サイズ優先（`-Oz`）から、速度優先（`-O3` とリンク時最適化）に変えました。
- **範囲**：STEP だけを読みます。画面で使わない情報（寸法・公差、材料、レイヤー、検証値、ビュー）は読みません。
- **2段階の読込**：解析（`OpenStep`）と三角形への分割（`MeshStep`）を分けました。大きなファイルを複数の Worker で分担するために使います（`src/importers/step/reader.ts`）。

形状・階層・順番・名前・色は、元の occt-import-js と同じ結果になります。`.m3r` の部品は階層の中の位置で形状を参照しているため、**順番が変わると保存済みの装置の形状が入れ替わります**。

## 作り直す手順

Docker が必要です。初回は元のソースの取得と全体のビルドで 10〜20 分かかります。

```bash
cd frontend/occt
./build.sh                    # prebuilt/ を書き換える
cd .. && node scripts/copy-vendor.mjs && npm test
```

`src/importers/step/step.test.ts` が、npm の occt-import-js（変更なし）と頂点まで同じ結果になることを確かめます。失敗したまま `prebuilt/` を更新しないでください。元に戻すときは、`prebuilt/` を以前のコミットの内容に戻します。

## ライセンス

occt-import-js と OCCT は LGPL-2.1（OCCT は例外条項付き）です。`step-session.cpp` と `CMakeLists.patch` も同じ LGPL-2.1 で公開します。アプリには差し替えられる別ファイル（`occt/occt-step.js`・`occt/occt-step.wasm`）として同梱しており、上の手順で作り直したものに置き換えられます。
