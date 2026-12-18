import { GRADIENTS, RADII, SHADOWS, SPACING } from './tokens';
import { typography } from './typography';

export interface ThemeSyntaxColors {
  plain: string;
  comment: string;
  keyword: string;
  string: string;
  number: string;
  type: string;
  function: string;
  property: string;
  tag: string;
  operator: string;
  punctuation: string;
}

export interface ThemeDiffColors {
  addBg: string;
  addText: string;
  removeBg: string;
  removeText: string;
  hunkBg: string;
  hunkText: string;
  contextText: string;
}

export interface ThemeColors {
  primary: string;
  background: string;
  canvas: string;
  card: string;
  headerGlass: string;
  sheet: string;
  dialog: string;
  surface: string;
  surfaceActive: string;
  surfaceSubtle: string;
  surfacePill: string;
  surfaceSolid: string;
  surfaceTableRow: string;
  surfaceTableZebra: string;
  text: string;
  secondaryText: string;
  textMuted: string;
  solidBg: string;
  solidInk: string;
  solidMutedInk: string;
  solidBadgeBg: string;
  solidBadgeBorder: string;
  border: string;
  borderStrong: string;
  borderActive: string;
  divider: string;
  scrim: string;
  scrimSheet: string;
  handleBar: string;
  destructiveBorder: string;
  switchTrackOff: string;
  switchTrackOn: string;
  switchThumbOn: string;
  switchThumbOff: string;
  sheenTop: readonly [string, string];
  ambientTop: readonly [string, string];
  fadeCanvasStops: readonly [string, string, string, string];
  error: string;
  errorSoft: string;
  errorBorder: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  info: string;
  robotBg: string;
  robotIcon: string;
  headphoneBg: string;
  headphoneIcon: string;
  codeHeaderBg: string;
  codeHeaderBorder: string;
  codeHeaderText: string;
  codePillBg: string;
  codePillText: string;
  terminalText: string;
  link: string;
  formula: string;
  kbdBg: string;
  highlightBg: string;
  blockquoteBorder: string;
  blockquoteBg: string;
  blockquoteText: string;
  syntax: ThemeSyntaxColors;
  diff: ThemeDiffColors;
}

export interface AppTheme {
  mode: 'light' | 'dark';
  presetId: string;
  glassIntensity: number;
  glassTransparency: number;
  colors: ThemeColors;
  typography: typeof typography;
  radii: typeof RADII;
  spacing: typeof SPACING;
  shadows: typeof SHADOWS;
  gradients: typeof GRADIENTS;
}

export const lightColors: ThemeColors = {
  primary: '#10A37F',
  background: '#F6F6F8',
  canvas: '#F6F6F8',
  card: 'rgba(255, 255, 255, 0.86)',
  headerGlass: 'rgba(255, 255, 255, 0.88)',
  sheet: 'rgba(246, 246, 248, 0.97)',
  dialog: 'rgba(250, 250, 252, 0.98)',
  surface: 'rgba(255, 255, 255, 0.86)',
  surfaceActive: 'rgba(255, 255, 255, 0.95)',
  surfaceSubtle: 'rgba(0, 0, 0, 0.04)',
  surfacePill: 'rgba(0, 0, 0, 0.05)',
  surfaceSolid: '#FFFFFF',
  surfaceTableRow: 'rgba(17, 24, 39, 0.03)',
  surfaceTableZebra: 'rgba(17, 24, 39, 0.018)',
  text: '#09090B',
  secondaryText: '#52525B',
  textMuted: '#9CA3AF',
  solidBg: '#111111',
  solidInk: '#FFFFFF',
  solidMutedInk: '#D4D4D8',
  solidBadgeBg: 'rgba(255, 255, 255, 0.14)',
  solidBadgeBorder: 'rgba(255, 255, 255, 0.24)',
  border: 'rgba(0, 0, 0, 0.09)',
  borderStrong: 'rgba(0, 0, 0, 0.16)',
  borderActive: 'rgba(9, 10, 13, 0.28)',
  divider: 'rgba(0, 0, 0, 0.09)',
  scrim: 'rgba(9, 10, 13, 0.42)',
  scrimSheet: 'rgba(9, 10, 13, 0.40)',
  handleBar: 'rgba(0, 0, 0, 0.18)',
  destructiveBorder: 'rgba(0, 0, 0, 0.28)',
  switchTrackOff: 'rgba(0, 0, 0, 0.10)',
  switchTrackOn: 'rgba(0, 0, 0, 0.26)',
  switchThumbOn: '#111111',
  switchThumbOff: '#9CA3AF',
  sheenTop: ['rgba(255, 255, 255, 0.92)', 'rgba(255, 255, 255, 0)'],
  ambientTop: ['rgba(0, 0, 0, 0.04)', 'rgba(0, 0, 0, 0)'],
  fadeCanvasStops: [
    'rgba(246, 246, 248, 0.98)',
    'rgba(246, 246, 248, 0.85)',
    'rgba(246, 246, 248, 0.40)',
    'rgba(246, 246, 248, 0)',
  ],
  error: '#FF3B30',
  errorSoft: 'rgba(220, 38, 38, 0.08)',
  errorBorder: 'rgba(220, 38, 38, 0.26)',
  success: '#34C759',
  successSoft: 'rgba(22, 163, 74, 0.08)',
  warning: '#B25000',
  warningSoft: 'rgba(217, 119, 6, 0.10)',
  info: '#2563EB',
  robotBg: 'rgba(0, 0, 0, 0.05)',
  robotIcon: '#10A37F',
  headphoneBg: '#09090B',
  headphoneIcon: '#FFFFFF',
  codeHeaderBg: 'rgba(17, 24, 39, 0.04)',
  codeHeaderBorder: 'rgba(17, 24, 39, 0.08)',
  codeHeaderText: '#4B5563',
  codePillBg: 'rgba(17, 24, 39, 0.06)',
  codePillText: '#1F2937',
  terminalText: '#065F46',
  link: '#0969DA',
  formula: '#B45309',
  kbdBg: '#E5E7EB',
  highlightBg: 'rgba(250, 204, 21, 0.34)',
  blockquoteBorder: 'rgba(17, 24, 39, 0.28)',
  blockquoteBg: 'rgba(17, 24, 39, 0.03)',
  blockquoteText: '#4B5563',
  syntax: {
    plain: '#111827',
    comment: '#6E7781',
    keyword: '#AF00DB',
    string: '#A31515',
    number: '#098658',
    type: '#267F99',
    function: '#795E26',
    property: '#0451A5',
    tag: '#800000',
    operator: '#383A42',
    punctuation: '#383A42',
  },
  diff: {
    addBg: 'rgba(22, 163, 74, 0.10)',
    addText: '#166534',
    removeBg: 'rgba(220, 38, 38, 0.09)',
    removeText: '#991B1B',
    hunkBg: 'rgba(37, 99, 235, 0.07)',
    hunkText: '#1D4ED8',
    contextText: '#111827',
  },
};

const lightTheme: AppTheme = {
  mode: 'light',
  presetId: 'liquid_glass',
  glassIntensity: 1,
  glassTransparency: 1,
  colors: lightColors,
  typography,
  radii: RADII,
  spacing: SPACING,
  shadows: SHADOWS,
  gradients: GRADIENTS,
};

export default lightTheme;
