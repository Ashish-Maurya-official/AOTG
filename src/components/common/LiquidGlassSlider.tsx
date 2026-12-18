import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityActionEvent,
  LayoutChangeEvent,
  PanResponder,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Reanimated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useAppTheme } from '../../theme/useAppTheme';

const THUMB_SIZE = 22;
const THUMB_RADIUS = THUMB_SIZE / 2;
const TRACK_HEIGHT = 8;
const LIVE_EMIT_THROTTLE_MS = 48;

export interface LiquidGlassSliderProps {
  label: string;
  hint?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  defaultValue?: number;
  accessibilityActionStep?: number;
  leftCaption?: string;
  rightCaption?: string;
  sliderTestID?: string;
  valueTestID?: string;
  accessibilityLabel?: string;
  formatValue?: (value: number) => string;
  onValueChange: (nextValue: number) => void;
  onSlidingComplete?: (finalValue: number) => void;
}

function clamp01(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  return Math.max(0, Math.min(1, ratio));
}

function snapSliderValue(raw: number, min: number, max: number, step: number): number {
  const clamped = Math.max(min, Math.min(max, raw));
  if (step <= 0) {
    return Math.round(clamped * 10000) / 10000;
  }
  const stepped = min + Math.round((clamped - min) / step) * step;
  const bounded = Math.max(min, Math.min(max, stepped));
  return Math.round(bounded * 10000) / 10000;
}

function valueToRatio(val: number, min: number, max: number): number {
  const span = max - min;
  if (span <= 0) return 0;
  return clamp01((val - min) / span);
}

/**
 * Shared monochrome Liquid Glass continuous slider with UI-thread Reanimated
 * thumb/fill tracking, ScrollView-safe horizontal PanResponder, throttled live
 * updates, and native adjustable accessibility actions.
 */
const LiquidGlassSlider = memo(
  ({
    label,
    hint,
    value,
    min = 0,
    max = 2,
    step = 0.02,
    defaultValue,
    accessibilityActionStep = 0.1,
    leftCaption,
    rightCaption,
    sliderTestID,
    valueTestID,
    accessibilityLabel,
    formatValue,
    onValueChange,
    onSlidingComplete,
  }: LiquidGlassSliderProps) => {
    const theme = useAppTheme();
    const span = Math.max(0.0001, max - min);
    const resolvedDefault = defaultValue ?? (min + max) / 2;
    const defaultRatio = valueToRatio(resolvedDefault, min, max);

    const [liveValue, setLiveValue] = useState(value);
    const liveValueRef = useRef(value);
    const propsRef = useRef({
      min,
      max,
      step,
      span,
      value,
      onValueChange,
      onSlidingComplete,
    });
    propsRef.current = {
      min,
      max,
      step,
      span,
      value,
      onValueChange,
      onSlidingComplete,
    };

    const trackWidthSV = useSharedValue(0);
    const ratioSV = useSharedValue(valueToRatio(liveValue, min, max));
    const isDraggingSV = useSharedValue(0);

    const trackWidthRef = useRef(0);
    const prevExternalSyncRef = useRef({ value, min, max });
    const isDraggingRef = useRef(false);
    const startRatioRef = useRef(valueToRatio(value, min, max));
    const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastEmitAtRef = useRef(0);
    const lastEmittedValRef = useRef(value);

    useEffect(() => {
      const prev = prevExternalSyncRef.current;
      if (prev.value === value && prev.min === min && prev.max === max) {
        return;
      }
      prevExternalSyncRef.current = { value, min, max };
      if (isDraggingRef.current) return;
      liveValueRef.current = value;
      setLiveValue(value);
      const nextRatio = valueToRatio(value, min, max);
      if (typeof withTiming === 'function') {
        ratioSV.value = withTiming(nextRatio, { duration: 140 });
      } else {
        ratioSV.value = nextRatio;
      }
    }, [max, min, ratioSV, value]);

    useEffect(() => {
      return () => {
        if (pendingTimerRef.current) {
          clearTimeout(pendingTimerRef.current);
          pendingTimerRef.current = null;
        }
        if (typeof cancelAnimation === 'function') {
          cancelAnimation(ratioSV);
          cancelAnimation(isDraggingSV);
        }
      };
    }, [isDraggingSV, ratioSV]);

    const emitThrottled = useCallback((nextVal: number) => {
      const now = Date.now();
      const elapsed = now - lastEmitAtRef.current;
      if (elapsed >= LIVE_EMIT_THROTTLE_MS) {
        if (pendingTimerRef.current) {
          clearTimeout(pendingTimerRef.current);
          pendingTimerRef.current = null;
        }
        lastEmitAtRef.current = now;
        lastEmittedValRef.current = nextVal;
        propsRef.current.onValueChange(nextVal);
        return;
      }
      if (!pendingTimerRef.current) {
        pendingTimerRef.current = setTimeout(() => {
          pendingTimerRef.current = null;
          lastEmitAtRef.current = Date.now();
          lastEmittedValRef.current = liveValueRef.current;
          propsRef.current.onValueChange(liveValueRef.current);
        }, LIVE_EMIT_THROTTLE_MS - elapsed);
      }
    }, []);

    const flushFinal = useCallback((finalVal: number) => {
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      lastEmitAtRef.current = Date.now();
      lastEmittedValRef.current = finalVal;
      propsRef.current.onValueChange(finalVal);
      propsRef.current.onSlidingComplete?.(finalVal);
    }, []);

    const panResponder = useMemo(
      () =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => true,
          onMoveShouldSetPanResponder: (_evt, gs) =>
            Math.abs(gs.dx) > Math.abs(gs.dy) && Math.abs(gs.dx) > 2,
          onPanResponderTerminationRequest: () => false,
          onPanResponderGrant: (evt) => {
            isDraggingRef.current = true;
            isDraggingSV.value = 1;
            const { min: cMin, max: cMax, step: cStep, span: cSpan, value: curVal } = propsRef.current;
            const widthPx = trackWidthRef.current;
            const locX = evt?.nativeEvent?.locationX;
            let initialRatio = valueToRatio(curVal, cMin, cMax);
            if (widthPx > 0 && typeof locX === 'number' && Number.isFinite(locX)) {
              const travel = Math.max(1, widthPx - THUMB_SIZE);
              initialRatio = clamp01((locX - THUMB_RADIUS) / travel);
            }
            const snapped = snapSliderValue(cMin + initialRatio * cSpan, cMin, cMax, cStep);
            const snappedRatio = valueToRatio(snapped, cMin, cMax);
            startRatioRef.current = snappedRatio;
            ratioSV.value = snappedRatio;
            liveValueRef.current = snapped;
            setLiveValue(snapped);
            if (snapped !== lastEmittedValRef.current) {
              emitThrottled(snapped);
            }
          },
          onPanResponderMove: (_evt, gs) => {
            const widthPx = trackWidthRef.current;
            if (widthPx <= 0) return;
            const { min: cMin, max: cMax, step: cStep, span: cSpan } = propsRef.current;
            const travel = Math.max(1, widthPx - THUMB_SIZE);
            const nextRatio = clamp01(startRatioRef.current + gs.dx / travel);
            const snapped = snapSliderValue(cMin + nextRatio * cSpan, cMin, cMax, cStep);
            ratioSV.value = nextRatio;
            if (snapped !== liveValueRef.current) {
              liveValueRef.current = snapped;
              setLiveValue(snapped);
              emitThrottled(snapped);
            }
          },
          onPanResponderRelease: (_evt, gs) => {
            isDraggingRef.current = false;
            isDraggingSV.value = 0;
            const { min: cMin, max: cMax, step: cStep, span: cSpan } = propsRef.current;
            const widthPx = trackWidthRef.current;
            const travel = Math.max(1, widthPx - THUMB_SIZE);
            const finalRatio =
              widthPx > 0 && Math.abs(gs.dx) > 1
                ? clamp01(startRatioRef.current + gs.dx / travel)
                : startRatioRef.current;
            const finalVal = snapSliderValue(cMin + finalRatio * cSpan, cMin, cMax, cStep);
            const finalSnappedRatio = valueToRatio(finalVal, cMin, cMax);
            if (typeof withTiming === 'function') {
              ratioSV.value = withTiming(finalSnappedRatio, { duration: 90 });
            } else {
              ratioSV.value = finalSnappedRatio;
            }
            liveValueRef.current = finalVal;
            setLiveValue(finalVal);
            flushFinal(finalVal);
          },
          onPanResponderTerminate: () => {
            isDraggingRef.current = false;
            isDraggingSV.value = 0;
            const finalVal = liveValueRef.current;
            const snappedRatio = valueToRatio(
              finalVal,
              propsRef.current.min,
              propsRef.current.max,
            );
            ratioSV.value = snappedRatio;
            flushFinal(finalVal);
          },
        }),
      [emitThrottled, flushFinal, isDraggingSV, ratioSV],
    );

    const handleTrackLayout = useCallback(
      (event: LayoutChangeEvent) => {
        const w = event.nativeEvent.layout.width;
        if (w > 0 && Math.abs(trackWidthRef.current - w) > 0.5) {
          trackWidthRef.current = w;
          trackWidthSV.value = w;
        }
      },
      [trackWidthSV],
    );

    const handleAccessibilityAction = useCallback(
      (event: AccessibilityActionEvent) => {
        const actionName = event.nativeEvent.actionName;
        if (actionName !== 'increment' && actionName !== 'decrement') return;
        const delta = actionName === 'increment' ? accessibilityActionStep : -accessibilityActionStep;
        const nextVal = snapSliderValue(value + delta, min, max, step);
        liveValueRef.current = nextVal;
        setLiveValue(nextVal);
        flushFinal(nextVal);
      },
      [accessibilityActionStep, flushFinal, max, min, step, value],
    );

    const fillAnimStyle = useAnimatedStyle(() => {
      const widthPx = trackWidthSV.value;
      const clamped = Math.max(0, Math.min(1, ratioSV.value));
      if (widthPx <= THUMB_SIZE) {
        return { width: `${Math.round(clamped * 100)}%` };
      }
      const travel = widthPx - THUMB_SIZE;
      return {
        width: Math.max(THUMB_RADIUS, THUMB_RADIUS + clamped * travel),
      };
    });

    const thumbAnimStyle = useAnimatedStyle(() => {
      const widthPx = trackWidthSV.value;
      const clamped = Math.max(0, Math.min(1, ratioSV.value));
      const travel = Math.max(0, widthPx - THUMB_SIZE);
      const scale = 1 + isDraggingSV.value * 0.14;
      return {
        transform: [{ translateX: clamped * travel }, { scale }],
      };
    });

    const displayValue = useMemo(() => {
      if (formatValue) return formatValue(liveValue);
      return `${Math.round(((liveValue - min) / span) * 100)}%`;
    }, [formatValue, liveValue, min, span]);

    const currentPct = Math.round(((liveValue - min) / span) * 100);
    const defaultNotchLeftPct = `${Math.round(defaultRatio * 100)}%` as `${number}%`;

    const palette = useMemo(
      () => ({
        titleColor: theme.colors.text,
        hintColor: theme.colors.secondaryText,
        valueBadgeBg: theme.colors.surfacePill,
        valueBadgeBorder: theme.colors.border,
        trackBg: theme.colors.surfaceSubtle,
        trackBorder: theme.colors.borderStrong,
        fillColor: theme.colors.solidBg,
        notchColor: theme.colors.borderActive,
        thumbBg: theme.colors.solidBg,
        thumbBorder: theme.isDark ? 'rgba(9, 10, 13, 0.28)' : 'rgba(255, 255, 255, 0.85)',
        thumbInnerDot: theme.colors.solidInk,
      }),
      [theme.colors, theme.isDark],
    );

    return (
      <View style={styles.container}>
        <View style={styles.headerRow}>
          <Text style={[styles.label, { color: palette.titleColor }]}>{label}</Text>
          <View
            style={[
              styles.valuePill,
              {
                backgroundColor: palette.valueBadgeBg,
                borderColor: palette.valueBadgeBorder,
              },
            ]}>
            <Text testID={valueTestID} style={[styles.valueText, { color: palette.titleColor }]}>
              {displayValue}
            </Text>
          </View>
        </View>

        {hint ? <Text style={[styles.hint, { color: palette.hintColor }]}>{hint}</Text> : null}

        <View
          testID={sliderTestID}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityValue={{
            min: 0,
            max: 100,
            now: currentPct,
            text: displayValue,
          }}
          accessibilityActions={[
            { name: 'increment', label: 'Increase' },
            { name: 'decrement', label: 'Decrease' },
          ]}
          onAccessibilityAction={handleAccessibilityAction}
          onLayout={handleTrackLayout}
          style={styles.touchArea}
          {...panResponder.panHandlers}>
          <View
            pointerEvents="none"
            style={[
              styles.track,
              {
                backgroundColor: palette.trackBg,
                borderColor: palette.trackBorder,
              },
            ]}>
            {defaultRatio > 0 && defaultRatio < 1 ? (
              <View
                pointerEvents="none"
                style={[
                  styles.defaultNotch,
                  {
                    left: defaultNotchLeftPct,
                    backgroundColor: palette.notchColor,
                  },
                ]}
              />
            ) : null}
            <Reanimated.View
              pointerEvents="none"
              style={[styles.fill, { backgroundColor: palette.fillColor }, fillAnimStyle]}
            />
          </View>

          <Reanimated.View
            pointerEvents="none"
            style={[
              styles.thumb,
              {
                backgroundColor: palette.thumbBg,
                borderColor: palette.thumbBorder,
              },
              thumbAnimStyle,
            ]}>
            <View style={[styles.thumbCore, { backgroundColor: palette.thumbInnerDot }]} />
          </Reanimated.View>
        </View>

        {leftCaption || rightCaption ? (
          <View style={styles.captionsRow}>
            <Text style={[styles.captionText, { color: palette.hintColor }]}>
              {leftCaption ?? ''}
            </Text>
            <Text style={[styles.captionText, { color: palette.hintColor }]}>
              {rightCaption ?? ''}
            </Text>
          </View>
        ) : null}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 4,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
  },
  valuePill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
    flexShrink: 0,
  },
  valueText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  hint: {
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 6,
  },
  touchArea: {
    width: '100%',
    paddingVertical: 14,
    justifyContent: 'center',
  },
  track: {
    height: TRACK_HEIGHT,
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  fill: {
    height: '100%',
    borderRadius: 999,
  },
  defaultNotch: {
    position: 'absolute',
    width: 2,
    top: 1,
    bottom: 1,
    marginLeft: -1,
    zIndex: 1,
  },
  thumb: {
    position: 'absolute',
    left: 0,
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_RADIUS,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.24,
    shadowRadius: 5,
    elevation: 3,
  },
  thumbCore: {
    width: 6,
    height: 6,
    borderRadius: 3,
    opacity: 0.72,
  },
  captionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: -2,
  },
  captionText: {
    fontSize: 11,
    fontWeight: '500',
  },
});

export default LiquidGlassSlider;
