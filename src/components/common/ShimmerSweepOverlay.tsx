import React, { memo, useEffect } from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Reanimated, {
  Easing,
  SharedValue,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

const DEFAULT_START = { x: 0, y: 0.5 } as const;
const DEFAULT_END = { x: 1, y: 0.5 } as const;

export interface ShimmerSweepOverlayProps {
  active: boolean;
  trackWidthSV: SharedValue<number>;
  colors: string[];
  beamWidth?: number;
  wingWidth?: number;
  wingColor?: string;
  durationMs?: number;
  pauseMs?: number;
  fadeInOut?: boolean;
  fallbackTravelWidth?: number;
  style?: StyleProp<ViewStyle>;
  beamStyle?: StyleProp<ViewStyle>;
}

/**
 * Reusable UI-thread Reanimated horizontal shimmer sweep shared by
 * `FluidProgressBar` and `AgentToolActivity`.
 */
const ShimmerSweepOverlay = memo(
  ({
    active,
    trackWidthSV,
    colors,
    beamWidth = 88,
    wingWidth = 0,
    wingColor,
    durationMs = 1600,
    pauseMs = 0,
    fadeInOut = false,
    fallbackTravelWidth = 220,
    style,
    beamStyle,
  }: ShimmerSweepOverlayProps) => {
    const phaseSV = useSharedValue(0);
    const opacitySV = useSharedValue(active ? 1 : 0);

    useEffect(() => {
      if (typeof cancelAnimation === 'function') {
        cancelAnimation(phaseSV);
      }
      phaseSV.value = 0;

      if (!active) {
        if (fadeInOut && typeof withTiming === 'function') {
          const cubicOut =
            typeof Easing?.out === 'function' && Easing?.cubic ? Easing.out(Easing.cubic) : Easing?.ease;
          opacitySV.value = withTiming(0, {
            duration: 220,
            ...(cubicOut ? { easing: cubicOut } : {}),
          });
        } else {
          opacitySV.value = 0;
        }
        return undefined;
      }

      if (fadeInOut && typeof withTiming === 'function') {
        const cubicOut =
          typeof Easing?.out === 'function' && Easing?.cubic ? Easing.out(Easing.cubic) : Easing?.ease;
        opacitySV.value = withTiming(1, {
          duration: 240,
          ...(cubicOut ? { easing: cubicOut } : {}),
        });
      } else {
        opacitySV.value = 1;
      }

      const easeInOut =
        typeof Easing?.inOut === 'function' && Easing?.ease ? Easing.inOut(Easing.ease) : Easing?.ease;
      if (typeof withTiming === 'function' && typeof withRepeat === 'function') {
        const sweepTiming = withTiming(1, {
          duration: durationMs,
          ...(easeInOut ? { easing: easeInOut } : {}),
        });
        const loopedSeq =
          pauseMs > 0 && typeof withSequence === 'function'
            ? withSequence(sweepTiming, withTiming(1, { duration: pauseMs }))
            : sweepTiming;
        phaseSV.value = withRepeat(loopedSeq, -1, false);
      }

      return () => {
        if (typeof cancelAnimation === 'function') {
          cancelAnimation(phaseSV);
        }
      };
    }, [active, durationMs, fadeInOut, opacitySV, pauseMs, phaseSV]);

    const animStyle = useAnimatedStyle(() => {
      const w = trackWidthSV.value > 0 ? trackWidthSV.value : fallbackTravelWidth;
      const startX = -wingWidth - beamWidth;
      const endX = wingWidth > 0 ? -wingWidth + w : w + beamWidth;
      const tx = startX + phaseSV.value * (endX - startX);
      return {
        opacity: fadeInOut ? opacitySV.value : 1,
        transform: [{ translateX: tx }],
      };
    }, [beamWidth, fadeInOut, fallbackTravelWidth, opacitySV, phaseSV, trackWidthSV, wingWidth]);

    if (wingWidth > 0 && wingColor) {
      return (
        <Reanimated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.wingTrack, style, animStyle]}>
          <View style={{ width: wingWidth, height: '100%', backgroundColor: wingColor }} />
          <LinearGradient
            colors={colors}
            start={DEFAULT_START}
            end={DEFAULT_END}
            pointerEvents="none"
            style={[{ width: beamWidth, height: '100%' }, beamStyle]}
          />
          <View style={{ width: wingWidth, height: '100%', backgroundColor: wingColor }} />
        </Reanimated.View>
      );
    }

    return (
      <Reanimated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.beamWrap, { width: beamWidth }, style, animStyle]}>
        <LinearGradient
          colors={colors}
          start={DEFAULT_START}
          end={DEFAULT_END}
          pointerEvents="none"
          style={[styles.fullGradient, beamStyle]}
        />
      </Reanimated.View>
    );
  },
);

const styles = StyleSheet.create({
  wingTrack: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  beamWrap: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
  fullGradient: {
    flex: 1,
  },
});

export default ShimmerSweepOverlay;
