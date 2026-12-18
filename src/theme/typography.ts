import { Platform, TextStyle } from 'react-native';

export const FONT_FAMILY_MONO = Platform?.OS === 'ios' ? 'Menlo' : 'monospace';

export const FONT_SIZES = {
  micro: 10,
  caption: 11,
  label: 12,
  bodySm: 13,
  body: 14,
  bodyLg: 15,
  subtitle: 16,
  titleSm: 18,
  title: 20,
  heading: 22,
  display: 26,
  hero: 32,
} as const;

export const FONT_WEIGHTS = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  extrabold: '800',
} as const satisfies Record<string, TextStyle['fontWeight']>;

export const LINE_HEIGHTS = {
  micro: 14,
  caption: 15,
  label: 17,
  bodySm: 18,
  body: 20,
  bodyLg: 22,
  subtitle: 23,
  titleSm: 24,
  title: 26,
  heading: 28,
  display: 32,
} as const;

export const LETTER_SPACINGS = {
  tight: -0.3,
  snug: -0.2,
  normal: 0,
  wide: 0.2,
  wider: 0.4,
  caps: 0.7,
} as const;

export const TEXT_VARIANTS = {
  heroTitle: {
    fontSize: FONT_SIZES.display,
    fontWeight: FONT_WEIGHTS.bold,
    lineHeight: LINE_HEIGHTS.display,
    letterSpacing: LETTER_SPACINGS.wide,
  },
  sheetTitle: {
    fontSize: FONT_SIZES.title,
    fontWeight: FONT_WEIGHTS.extrabold,
    lineHeight: LINE_HEIGHTS.title,
    letterSpacing: LETTER_SPACINGS.snug,
  },
  cardHeading: {
    fontSize: FONT_SIZES.titleSm,
    fontWeight: FONT_WEIGHTS.bold,
    lineHeight: LINE_HEIGHTS.titleSm,
    letterSpacing: LETTER_SPACINGS.snug,
  },
  sectionTitle: {
    fontSize: FONT_SIZES.bodyLg,
    fontWeight: FONT_WEIGHTS.semibold,
    lineHeight: LINE_HEIGHTS.bodyLg,
  },
  controlLabel: {
    fontSize: FONT_SIZES.body,
    fontWeight: FONT_WEIGHTS.semibold,
    lineHeight: LINE_HEIGHTS.body,
  },
  body: {
    fontSize: FONT_SIZES.body,
    fontWeight: FONT_WEIGHTS.regular,
    lineHeight: LINE_HEIGHTS.body,
  },
  markdownBody: {
    fontSize: FONT_SIZES.bodyLg,
    fontWeight: FONT_WEIGHTS.regular,
    lineHeight: LINE_HEIGHTS.subtitle,
  },
  controlHint: {
    fontSize: FONT_SIZES.label,
    fontWeight: FONT_WEIGHTS.regular,
    lineHeight: LINE_HEIGHTS.label,
  },
  pillLabel: {
    fontSize: FONT_SIZES.label,
    fontWeight: FONT_WEIGHTS.semibold,
  },
  ctaLabel: {
    fontSize: FONT_SIZES.body,
    fontWeight: FONT_WEIGHTS.bold,
  },
  meta: {
    fontSize: FONT_SIZES.caption,
    fontWeight: FONT_WEIGHTS.medium,
  },
  badge: {
    fontSize: FONT_SIZES.micro,
    fontWeight: FONT_WEIGHTS.bold,
    letterSpacing: LETTER_SPACINGS.wider,
  },
  code: {
    fontSize: FONT_SIZES.bodySm,
    fontWeight: FONT_WEIGHTS.regular,
    lineHeight: LINE_HEIGHTS.body,
    fontFamily: FONT_FAMILY_MONO,
  },
} as const;

export const typography = {
  fontFamilyMono: FONT_FAMILY_MONO,
  sizes: FONT_SIZES,
  weights: FONT_WEIGHTS,
  lineHeights: LINE_HEIGHTS,
  letterSpacings: LETTER_SPACINGS,
  variants: TEXT_VARIANTS,
} as const;

export type AppTypography = typeof typography;
