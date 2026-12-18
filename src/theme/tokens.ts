import { MARGIN_HORIZONTAL, WIDTH_WITHOUT_MARGIN } from './spacing';

export const RADII = {
  xs: 6,
  sm: 10,
  md: 12,
  lg: 16,
  xl: 18,
  card: 20,
  dialog: 24,
  sheet: 26,
  drawerTablet: 28,
  pill: 999,
} as const;

export const SPACING = {
  xxs: 4,
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  marginHorizontal: MARGIN_HORIZONTAL,
  widthWithoutMargin: WIDTH_WITHOUT_MARGIN,
} as const;

export const GRADIENTS = {
  sheenStart: { x: 0.5, y: 0 },
  sheenEnd: { x: 0.5, y: 1 },
  horizontalStart: { x: 0, y: 0.5 },
  horizontalEnd: { x: 1, y: 0.5 },
} as const;

export const SHADOWS = {
  drawer: {
    shadowColor: '#000000',
    shadowOffset: { width: 8, height: 0 },
    shadowOpacity: 0.34,
    shadowRadius: 24,
    elevation: 24,
  },
  sheet: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.28,
    shadowRadius: 20,
    elevation: 16,
  },
  dialog: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.34,
    shadowRadius: 22,
    elevation: 20,
  },
  toast: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.28,
    shadowRadius: 18,
    elevation: 18,
  },
  banner: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 12,
    elevation: 10,
  },
  headerCard: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 14,
    elevation: 4,
  },
  pillThumb: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.14,
    shadowRadius: 3,
    elevation: 2,
  },
} as const;

export type AppRadii = typeof RADII;
export type AppSpacing = typeof SPACING;
export type AppGradients = typeof GRADIENTS;
export type AppShadows = typeof SHADOWS;
