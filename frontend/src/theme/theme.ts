// Fluent UI v9 テーマ（主に Menu ポータル向け）。アプリと同じ色を使う。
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
  // フォントの順番は styles/index.css で決める
  fontFamilyBase: 'var(--font-sans)',
  fontFamilyMonospace: 'var(--font-mono)',
  fontFamilyNumeric: 'var(--font-mono)',
  borderRadiusSmall: '6px',
  borderRadiusMedium: '8px',
  borderRadiusLarge: '12px',
  borderRadiusXLarge: '16px',
};

export function makeTheme(name: ThemeName): Theme {
  const base = name === 'dark' ? createDarkTheme(darkBrand) : createLightTheme(lightBrand);
  return {
    ...base,
    ...fonts,
    colorNeutralBackground1: 'var(--business-raised)',
    colorNeutralBackground1Hover: 'var(--business-hover)',
    colorNeutralBackground1Pressed: 'var(--business-hover)',
    colorNeutralBackground1Selected: 'var(--business-selected)',
    colorNeutralBackground2: 'var(--business-hover)',
    colorNeutralBackground3: 'var(--bg)',
    colorNeutralBackground4: 'var(--bg)',
    colorSubtleBackgroundHover: 'var(--business-hover)',
    colorSubtleBackgroundPressed: 'var(--business-hover)',
    colorSubtleBackgroundSelected: 'var(--business-selected)',
    colorNeutralStroke1: 'var(--business-border)',
    colorNeutralStroke2: 'var(--line)',
    colorNeutralForeground1: 'var(--business-text)',
    colorNeutralForeground2: 'var(--text-2)',
    colorNeutralForeground3: 'var(--business-text-muted)',
    colorBrandBackground: name === 'dark' ? '#fafafa' : '#18181b',
    colorBrandBackgroundHover: name === 'dark' ? '#e4e4e7' : '#27272a',
    colorBrandBackgroundPressed: name === 'dark' ? '#d4d4d8' : '#3f3f46',
    colorCompoundBrandStroke: 'var(--business-focus)',
    colorCompoundBrandBackground: 'var(--business-focus)',
    colorNeutralForegroundOnBrand: name === 'dark' ? '#0b0b0c' : '#fafafa',
  };
}
