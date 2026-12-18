import React, { memo, useMemo } from 'react';
import { StyleProp, StyleSheet, ViewStyle } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { useAppTheme } from '../../theme/useAppTheme';

export interface TopGlassSheenProps {
  height?: number;
  colors?: readonly string[];
  style?: StyleProp<ViewStyle>;
}

/**
 * Top-to-bottom specular highlight overlay reflecting current theme & glassmorphism intensity.
 */
const TopGlassSheen = memo(({ height, colors, style }: TopGlassSheenProps) => {
  const theme = useAppTheme();

  const gradientColors = useMemo(
    () => [...(colors ?? theme.colors.sheenTop)],
    [colors, theme.colors.sheenTop],
  );

  const computedStyle = useMemo(
    () => [height !== undefined ? [styles.topBand, { height }] : StyleSheet.absoluteFill, style],
    [height, style],
  );

  return (
    <LinearGradient
      colors={gradientColors}
      start={theme.gradients.sheenStart}
      end={theme.gradients.sheenEnd}
      pointerEvents="none"
      style={computedStyle}
    />
  );
});

const styles = StyleSheet.create({
  topBand: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
});

export default TopGlassSheen;
