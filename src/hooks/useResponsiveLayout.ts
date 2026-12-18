import { useMemo } from 'react';
import { Dimensions, useWindowDimensions } from 'react-native';
import { isTabletWidth } from '../theme/breakpoints';

export interface ResponsiveLayout {
  width: number;
  height: number;
  isTablet: boolean;
}

/**
 * Reactive viewport dimensions and tablet breakpoint resolver.
 * Falls back to `Dimensions.get('window')` if initial hook measurements report `0`.
 */
export function useResponsiveLayout(): ResponsiveLayout {
  const { width, height } = useWindowDimensions();

  return useMemo(() => {
    const fallback = width > 0 && height > 0 ? null : Dimensions.get('window');
    const resolvedWidth = width > 0 ? width : fallback?.width || 0;
    const resolvedHeight = height > 0 ? height : fallback?.height || 0;
    return {
      width: resolvedWidth,
      height: resolvedHeight,
      isTablet: isTabletWidth(resolvedWidth),
    };
  }, [width, height]);
}
