import React, { memo, useCallback, useEffect, useMemo } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import Reanimated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useAppTheme } from '../theme/useAppTheme';
import ShimmerSweepOverlay from './common/ShimmerSweepOverlay';

const BAR_HEIGHT = 10;
const BAR_RADIUS = BAR_HEIGHT / 2;
const SHEEN_WIDTH = 88;

const DARK_SHEEN_COLORS = [
  'rgba(9, 10, 13, 0)',
  'rgba(9, 10, 13, 0.22)',
  'rgba(255, 255, 255, 0.45)',
  'rgba(9, 10, 13, 0.22)',
  'rgba(9, 10, 13, 0)',
];

const LIGHT_SHEEN_COLORS = [
  'rgba(255, 255, 255, 0)',
  'rgba(255, 255, 255, 0.36)',
  'rgba(255, 255, 255, 0.55)',
  'rgba(255, 255, 255, 0.36)',
  'rgba(255, 255, 255, 0)',
];

export interface FluidProgressBarProps {
  progress: number;
  active: boolean;
  isDark?: boolean;
  testID?: string;
}

/**
 * Fluid pill progress bar that springs to target percentage and sweeps an
 * internal monochrome highlight sheen along the filled capsule when active.
 */
const FluidProgressBar: React.FC<FluidProgressBarProps> = ({
  progress,
  active,
  isDark: isDarkProp,
  testID,
}) => {
  const theme = useAppTheme();
  const isDark = isDarkProp ?? theme.isDark;

  const safeProgress = Number.isFinite(progress)
    ? Math.min(100, Math.max(0, progress))
    : 0;

  const trackWidthSV = useSharedValue(0);
  const progressSV = useSharedValue(safeProgress);

  useEffect(() => {
    if (typeof withSpring === 'function') {
      progressSV.value = withSpring(safeProgress, {
        damping: 22,
        stiffness: 185,
        mass: 0.8,
      });
    } else {
      progressSV.value = safeProgress;
    }
    return () => {
      if (typeof cancelAnimation === 'function') {
        cancelAnimation(progressSV);
      }
    };
  }, [progressSV, safeProgress]);

  const handleTrackLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const w = event.nativeEvent.layout.width;
      if (w > 0) {
        trackWidthSV.value = w;
      }
    },
    [trackWidthSV],
  );

  const fillWindowStyle = useAnimatedStyle(() => {
    if (trackWidthSV.value <= 0) {
      return { width: `${progressSV.value}%` };
    }
    const targetPx = (progressSV.value / 100) * trackWidthSV.value;
    const clampedPx =
      progressSV.value > 0
        ? Math.max(BAR_HEIGHT, Math.min(trackWidthSV.value, targetPx))
        : 0;
    return {
      width: clampedPx,
    };
  }, []);

  const sheenColors = isDark ? DARK_SHEEN_COLORS : LIGHT_SHEEN_COLORS;
  const colorStyles = useMemo(
    () => ({
      track: {
        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.09)',
      },
      fill: {
        backgroundColor: active
          ? isDark
            ? '#FFFFFF'
            : '#111111'
          : isDark
            ? 'rgba(255, 255, 255, 0.42)'
            : 'rgba(0, 0, 0, 0.32)',
      },
    }),
    [active, isDark],
  );

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityValue={{
        min: 0,
        max: 100,
        now: Math.round(safeProgress),
      }}
      accessibilityState={{ busy: active }}
      onLayout={handleTrackLayout}
      style={[styles.track, colorStyles.track]}>
      <Reanimated.View style={[styles.fillPill, colorStyles.fill, fillWindowStyle]}>
        <ShimmerSweepOverlay
          active={active}
          trackWidthSV={trackWidthSV}
          colors={sheenColors}
          beamWidth={SHEEN_WIDTH}
          durationMs={1850}
          fadeInOut
          fallbackTravelWidth={260}
        />
      </Reanimated.View>
    </View>
  );
};

export default memo(FluidProgressBar);

const styles = StyleSheet.create({
  track: {
    width: '100%',
    height: BAR_HEIGHT,
    borderRadius: BAR_RADIUS,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  fillPill: {
    height: '100%',
    borderRadius: BAR_RADIUS,
    overflow: 'hidden',
  },
});
