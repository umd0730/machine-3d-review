// 3Dのツールと作業の段の、名前と記号。画面上のツールバーと右クリックメニューで同じものを使う。
import { ArrowMove20Regular, ArrowRotateClockwise20Regular, Comment20Regular, Cursor20Regular, Flow20Regular, Merge20Regular, Resize20Regular, SelectObject20Regular, Shapes20Regular } from '@fluentui/react-icons';
import type { ReactElement } from 'react';
import type { Mode, Tool } from '../store/uiStore';

export const TOOLS: { tool: Tool; label: string; key: string; tip?: string; icon: ReactElement }[] = [
  { tool: 'select', label: '選択', key: 'Q', icon: <Cursor20Regular /> },
  { tool: 'range', label: '範囲選択', key: 'B', tip: '範囲選択（B）：ドラッグで囲んだ部品をまとめて選びます', icon: <SelectObject20Regular /> },
  { tool: 'move', label: '移動', key: 'W', icon: <ArrowMove20Regular /> },
  { tool: 'rotate', label: '回転', key: 'E', icon: <ArrowRotateClockwise20Regular /> },
  { tool: 'resize', label: 'サイズ', key: 'R', icon: <Resize20Regular /> },
  { tool: 'mate', label: '面合わせ', key: 'A', tip: '面合わせ（A）：2つの面をクリックして密着させます', icon: <Merge20Regular /> },
];

export const STAGES: { mode: Mode; label: string; icon: ReactElement }[] = [
  { mode: 'model', label: 'モデル作成', icon: <Shapes20Regular /> },
  { mode: 'motion', label: '動作作成', icon: <Flow20Regular /> },
  { mode: 'review', label: 'レビュー', icon: <Comment20Regular /> },
];
