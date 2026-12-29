<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg">
    <img alt="Machine Review — 部品を並べて構想を動かし、届いた3D CADと入れ替えるWindows向け3D設備レビューアプリ" src="docs/assets/hero-light.svg" width="100%">
  </picture>

  <br><br>

  <a href="https://github.com/umd0730/machine-3d-review/releases/latest">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cta-download-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="docs/assets/cta-download-light.svg">
      <img alt="Windows版をダウンロード" src="docs/assets/cta-download-light.svg" height="44">
    </picture>
  </a>
</div>

<br>

![箱を並べて装置を組み、動かして遅い工程を見つけ、CADに切り替えるまでの画面](promo/machine-review-loop.webp)

## 流れ

構想モデルで作った動きとレビュー指摘を、あとから届いた 3D CAD 部品へそのまま引き継げます。設計段階で作り直す手間を省きます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workflow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/workflow-light.svg">
  <img alt="作業の流れ：01 構想モデルを組む → 02 動きと時間を測る → 03 CAD部品と入れ替える → 04 レビュー・案を比較する" src="docs/assets/workflow-light.svg" width="100%">
</picture>

## できること

| 機能 | 概要 |
| --- | --- |
| **簡易モデルの組み立て** | 基本形状と20種類の設備部品を3D上にドラッグして配置します。面の吸着・面合わせ・すき間表示、範囲選択、グループ化、部品ロックに対応しています。 |
| **動作とサイクルタイム** | 直動・回転・待機・ロボット移載を開始条件でつなぎ、工程表とガントチャートを1つの表で編集します。目標時間との差を常時表示します。 |
| **3D CAD の取り込みと入れ替え** | STEP・GLB・glTF・STL・OBJ をインターネット接続なしで取り込みます。元の CAD ファイルを変更せず、既存部品の動きと指摘を CAD 部品へまとめて引き継げます。 |
| **干渉確認と 3D レビュー** | 動作中の干渉・届かない工程・時間超過を自動で調べます。部品に追従する指摘ピンを選ぶと、登録時の視点と再生時刻に戻せます。 |
| **案の分岐と比較** | 今の構想を残したまま別案を作り、最大4案を横に並べて視点と再生をそろえて比較します。変更箇所・サイクルタイム・干渉・寸法を一覧で確認できます。 |
| **AI 連携（2方式）** | Copilot などへ指示文を貼り付け、変更点を確認してから取り込む方式（通信なし）と、Claude Code・Codex などから起動中のアプリを直接操作する MCP 接続に対応しています。 |
| **1ファイルで保存・共有** | モデル・取り込んだ CAD・動作・レビュー・すべての案を1つの `.m3r` ファイルにまとめ、別の PC でも同じ状態で開けます。 |

<details>
<summary>標準で使える設備部品（20種類）</summary>

| 区分 | 部品 |
| --- | --- |
| **搬送・駆動（8種類）** | ベルトコンベア、ローラコンベア、回転テーブル、エアシリンダ、単軸アクチュエータ、昇降リフタ、サーボモータ、コンテナ |
| **ロボット・検出（6種類）** | 垂直多関節ロボット、スカラロボット、平行チャック、吸着ハンド、光電センサ、検査カメラ |
| **架台・設備まわり（6種類）** | 架台、安全柵、制御盤、操作盤、積層信号灯、作業者 |

</details>

## アプリ紹介動画

音が出ます。

https://github.com/user-attachments/assets/2a4a8824-8cf7-4b66-bb88-907fb335aa15

## はじめ方

**動作環境**：Windows 10 / 11（64bit）・インターネット接続不要

1. [GitHub Releases](https://github.com/umd0730/machine-3d-review/releases/latest) から `machine3d-v<バージョン>-windows-amd64-installer.exe` をダウンロードします。
2. インストーラーを実行して導入します（PC 全体へ導入するため管理者権限が必要です）。
3. 起動するとサンプル装置「ワーク押出し搬送ユニット」（6工程・2.77秒／目標3.00秒）が開くため、再生ボタンを押してそのまま試せます。

操作方法やショートカットは、アプリ右上の「使い方」から10本の動画マニュアルで確認できます。試用のサンプル CAD は [`samples/`](samples/) に同梱しています。

<details>
<summary>導入・更新・アンインストールの補足</summary>

- **Windows の保護画面が出た場合**：発行元の署名がないため表示されることがあります。「詳細情報」→「実行」で進めます。
- **更新**：新しいバージョンがあると起動時に通知が出ます。インストーラーをダウンロードしてそのまま上書きします。通知は設定から止められます。
- **アンインストール**：Windows の「設定」→「アプリ」→「インストールされているアプリ」から削除します。
- **保護と復旧**：上書き保存時に1世代前の `.m3r.bak` を残し、未保存の編集は20秒ごとに自動復旧データを記録します。

</details>

## ライセンス

Machine Review は [Apache License 2.0](LICENSE) で公開しています（© 2026 yumd）。商用利用、改変、改変したものの販売ができます。配るときは、ライセンス文と [NOTICE](NOTICE) の表示を残し、変更したファイルには変更した旨を書いてください。

次の同梱物には Apache License 2.0 ではなく、それぞれのライセンスが適用されます。改変して配る場合も、この条件を守る必要があります。

| 同梱コンポーネント | ライセンス | 備考 |
| --- | --- | --- |
| occt-import-js / Open CASCADE Technology（`frontend/occt/`） | LGPL-2.1（OCCT は例外条項付き） | STEP 読み込み用。アプリの exe に含まれ、ソースはインストーラーと同じ [Release](https://github.com/umd0730/machine-3d-review/releases) に添付します。詳細は [frontend/occt/README.md](frontend/occt/README.md) |
| Geist / Geist Mono | SIL Open Font License 1.1 | UI フォント（英数字） |
| Noto Sans JP | SIL Open Font License 1.1 | UI フォント（日本語） |
| npm と Go の各ライブラリ | MIT・BSD・Apache 2.0 など | |

ライセンス全文は、アプリ右上の「…」→「ライセンス」で読めます。

---

開発者向けドキュメント（製品方針・セキュリティ・ビルドや内部仕様）は [`docs/`](docs/) にまとめています。
