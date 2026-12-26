---
name: frontend-design
description: 新規画面・大幅な再設計の視覚方針と比較モックを作る場合に使う。既存画面の局所改善には適用しない。
license: Apache-2.0
---

# Frontend Design

> Adaptation notice (2026-08-24): This file is based on Anthropic's
> [frontend-design skill](https://github.com/anthropics/skills/tree/main/skills/frontend-design),
> licensed under Apache License 2.0. The description, repository routing, workflow, and approval boundary are local adaptations.

実在サービスの表現を用途に合わせて取り入れ、人が比較・判断できる画面を設計する。

- 着手時に [プロジェクトのUI方針](../../../AGENTS.md#画面設計) と、既存のトークン・共通UI（[CSS変数](../../../frontend/src/styles/index.css)、[テーマ](../../../frontend/src/theme/theme.ts)、[共通UI](../../../frontend/src/ui/primitives.tsx)）を確認し、業務ルールとデータ互換性を基準にする。
- 案件に合う実在サービスや公式UI事例を調査し、参考にした要素と取り入れ方を比較案に示す。
- 未承認の新規画面・大幅な変更は原則3案の比較モックを同一条件（データ・画面寸法・撮影条件）で提示し、利点・弱点・リスクを添えて、選択・修正後のデザインと範囲について明示的承認を得てから実装する。ユーザー指定の案数があればそれを優先する。
- 対象と実装許可が明確な既存の承認は取り直さない。承認範囲内の局所改善は再比較しない。
- 承認後は実装・必要な検証・修正まで進める。操作導線・状態表示・復旧操作の確認には `ui-ux-pro-max` を使う。
- 比較モック・スクリーンショット・承認履歴は `.design-mocks/` などの Git 管理外に置き、リポジトリへコミットしない。
