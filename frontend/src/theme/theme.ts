// Fluent UI v9 テーマ（主に Menu ポータル向け）。ui-moments 準拠の中立色トークンに合わせる。
import { createDarkTheme, createLightTheme, type BrandVariants, type Theme } from '@fluentui/react-components';
import type { ThemeName } from '../store/uiStore';

const darkBrand: BrandVariants = {
  10: '#0b0b0c',
  20: '#161618',
  30: '#222225',
  40: '#2e2e32',
  50: '#3c3c42',
  60: '#505058',
  70: '#686872',
  80: '#8c8c94',
  90: '#a9a9b2',
  100: '#c8c8cd',
  110: '#dadadf',
  120: '#e5e5e9',
  130: '#ededf0',
  140: '#f4f4f6',
  150: '#fafafa',
  160: '#ffffff',
};

const lightBrand: BrandVariants = {
  10: '#09090b',
  20: '#111113',
  30: '#18181b',
  40: '#27272a',
  50: '#3f3f46',
  60: '#52525b',
  70: '#71717a',
  80: '#a1a1aa',
  90: '#b4b4bc',
  100: '#c8c8cf',
  110: '#d4d4d8',
  120: '#e4e4e7',
  130: '#ececef',
  140: '#f2f2f3',
  150: '#f7f7f8',
  160: '#fafafa',
};

const fonts = {
  fontFamilyBase: "'Geist', 'Yu Gothic UI', 'Meiryo UI', 'Noto Sans CJK JP', sans-serif",
  fontFamilyMonospace: "'Geist Mono', 'Noto Sans Mono CJK JP', monospace",
  fontFamilyNumeric: "'Geist Mono', 'Geist', sans-serif",
  borderRadiusSmall: '6px',
  borderRadiusMedium: '8px',
  borderRadiusLarge: '12px',
  borderRadiusXLarge: '16px',
};

export function makeTheme(name: ThemeName): Theme {
  if (name === 'dark') {
    const t = createDarkTheme(darkBrand);
    return {
      ...t,
      ...fonts,
      colorNeutralBackground1: '#111113',
      colorNeutralBackground1Hover: '#1c1c20',
      colorNeutralBackground1Pressed: '#222225',
      colorNeutralBackground1Selected: '#222225',
      colorNeutralBackground2: '#161618',
      colorNeutralBackground3: '#0b0b0c',
      colorNeutralBackground4: '#0b0b0c',
      colorSubtleBackgroundHover: '#1c1c20',
      colorSubtleBackgroundPressed: '#222225',
      colorSubtleBackgroundSelected: '#222225',
      colorNeutralStroke1: 'rgba(250, 250, 250, 0.16)',
      colorNeutralStroke2: 'rgba(250, 250, 250, 0.09)',
      colorNeutralForeground1: '#fafafa',
      colorNeutralForeground2: '#c8c8cd',
      colorNeutralForeground3: '#8c8c94',
      colorBrandBackground: '#fafafa',
      colorBrandBackgroundHover: '#e4e4e7',
      colorBrandBackgroundPressed: '#d4d4d8',
      colorCompoundBrandStroke: '#fafafa',
      colorCompoundBrandBackground: '#fafafa',
      colorNeutralForegroundOnBrand: '#0b0b0c',
    };
  }
  const t = createLightTheme(lightBrand);
  return {
    ...t,
    ...fonts,
    colorNeutralBackground1: '#ffffff',
    colorNeutralBackground1Hover: '#f2f2f3',
    colorNeutralBackground1Pressed: '#e7e7e9',
    colorNeutralBackground1Selected: '#e7e7e9',
    colorNeutralBackground2: '#f2f2f3',
    colorNeutralBackground3: '#f4f4f6',
    colorNeutralStroke1: 'rgba(24, 24, 27, 0.16)',
    colorNeutralStroke2: 'rgba(24, 24, 27, 0.09)',
    colorNeutralForeground1: '#18181b',
    colorNeutralForeground2: '#45454b',
    colorNeutralForeground3: '#6b6b72',
    colorBrandBackground: '#18181b',
    colorBrandBackgroundHover: '#27272a',
    colorBrandBackgroundPressed: '#3f3f46',
    colorNeutralForegroundOnBrand: '#fafafa',
  };
}
