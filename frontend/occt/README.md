# STEP 読み込み部品

STEP を三角形の形状に変換する WebAssembly です。[occt-import-js](https://github.com/kovacsv/occt-import-js) 0.0.23 と Open CASCADE Technology（OCCT）を元に、読み込みを速くするための変更を加えて作り直しています。

| ファイル | 内容 |
| --- | --- |
| `prebuilt/` | ビルド済みの `occt-step.js`・`occt-step.wasm`、ライセンス全文、SHA-256。アプリはこれを使います。 |
| `step-session.cpp` | 追加した入口です。元のソースは書き換えません。 |
| `CMakeLists.patch` | 元のビルド設定からの差分です。 |
| `warmup.step`、`make_warmup.py` | 起動直後の遅さを隠すため、ファイル選択中に読んでおく小さな STEP と、その生成スクリプトです。 |
| `build.sh` | 作り直すスクリプトです。元のソースのコミットと、コンパイラのバージョンを固定しています。 |

## 元の occt-import-js との違い

- **面の色・名前の検索**：面ごとに全部品を順番に調べていた処理を、表で引くようにしました。部品が多い組立ほど速くなります。
- **ファイルの読み取り**：1文字ずつの読み取りを、まとめ読みにしました。
- **結果の受け渡し**：頂点を1つずつ JavaScript へ渡さず、型付き配列でまとめて渡します。
- **コンパイラのビルド設定**：サイズ優先（`-Oz`）から、速度優先（`-O3` とリンク時最適化）に変えました。
- **範囲**：STEP だけを読みます。画面で使わない情報（寸法・公差、材料、レイヤー、検証値、ビュー）は読みません。
- **2段階の読み込み**：解析（`OpenStep`）と三角形への分割（`MeshStep`）を分けました。大きなファイルを複数の Worker で分担するために使います（`src/importers/step/reader.ts`）。

形状・階層・順番・名前・色は、元の occt-import-js と同じ結果になります。`.m3r` の部品は階層の中の位置で形状を参照しているため、**順番が変わると保存済みの装置の形状が入れ替わります**。

## 作り直す手順

Docker が必要です。初回は元のソースの取得と全体のビルドで10〜20分かかります。

```bash
cd frontend/occt
./build.sh                    # prebuilt/ を書き換える
cd .. && node scripts/copy-vendor.mjs && npm test
```

`src/importers/step/step.test.ts` が、npm の occt-import-js（変更なし）と頂点まで同じ結果になることを確かめます。失敗したまま `prebuilt/` を更新しないでください。元に戻すときは、`prebuilt/` を以前のコミットの内容に戻します。

## ライセンス

occt-import-js と OCCT は LGPL-2.1（OCCT は例外条項付き）です。`step-session.cpp` と `CMakeLists.patch` も同じ LGPL-2.1 で公開します。リポジトリのほかの部分に適用する Apache License 2.0 の対象外です。

部品（`occt/occt-step.js`・`occt/occt-step.wasm`）はアプリの exe に含まれます。自分で変えた部品に差し替えるときは、上の手順で作り直してから、アプリをビルドし直します。

インストーラーを配るときは、部品のソースも同じ場所で受け取れるようにします。`release.yml` は `SOURCE_ARCHIVE=<ファイル名> ./build.sh` で固めた `machine3d-v<バージョン>-occt-source.tar.gz` を Release に添付します。ほかの方法で配る場合も、このファイルを一緒に渡してください。
