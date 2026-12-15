import React, { memo, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { CircleProps, PathProps, RectProps } from 'react-native-svg';
import type { TaskStageKind } from '../agentCore/types';

export interface StageIconProps {
  color: string;
  size?: number;
  animated?: boolean;
}

const STROKE_WIDTH = 1.9;
const VIEWBOX_SIZE = 24;

// Fall back to static SVG primitives when Jest suites mock Reanimated partially.
const AnimatedPath = (
  typeof Reanimated?.createAnimatedComponent === 'function'
    ? Reanimated.createAnimatedComponent(Path)
    : Path
) as React.ComponentType<PathProps & { animatedProps?: Partial<PathProps> }>;

const AnimatedCircle = (
  typeof Reanimated?.createAnimatedComponent === 'function'
    ? Reanimated.createAnimatedComponent(Circle)
    : Circle
) as React.ComponentType<CircleProps & { animatedProps?: Partial<CircleProps> }>;

const AnimatedRect = (
  typeof Reanimated?.createAnimatedComponent === 'function'
    ? Reanimated.createAnimatedComponent(Rect)
    : Rect
) as React.ComponentType<RectProps & { animatedProps?: Partial<RectProps> }>;

const useSafeAnimatedProps: typeof useAnimatedProps =
  typeof useAnimatedProps === 'function'
    ? useAnimatedProps
    : ((() => ({})) as typeof useAnimatedProps);

/** Smooth 0 -> 1 -> 0 cosine wave over a normalized 0..1 clock phase. */
function smoothWave(t: number): number {
  'worklet';
  return 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
}

/** Hermite smoothstep clamped cleanly to [0, 1]. */
function smoothStep(edge0: number, edge1: number, x: number): number {
  'worklet';
  if (edge1 <= edge0) {
    return x >= edge1 ? 1 : 0;
  }
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Cubic ease-out over a normalized [start, end] window. */
function easeOutWindow(t: number, start: number, end: number): number {
  'worklet';
  if (t <= start) {
    return 0;
  }
  if (t >= end) {
    return 1;
  }
  const u = (t - start) / (end - start);
  return 1 - Math.pow(1 - u, 3);
}

/** Smooth bell pulse peeking to 1 at the midpoint of [start, end]. */
function windowPulse(t: number, start: number, end: number): number {
  'worklet';
  if (t <= start || t >= end) {
    return 0;
  }
  const phase = (t - start) / (end - start);
  return 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
}

/**
 * Single phase-locked 0..1 linear UI-thread clock shared across all strokes
 * of a stage icon so multi-stroke elements never drift out of phase.
 */
function useStageClock(animated: boolean, durationMs: number) {
  const clock = useSharedValue(0);
  const active = useSharedValue(animated ? 1 : 0);

  useEffect(() => {
    active.value = animated ? 1 : 0;
    if (typeof cancelAnimation === 'function') {
      cancelAnimation(clock);
    }
    clock.value = 0;

    if (!animated) {
      return undefined;
    }

    const linearEasing =
      typeof Easing?.linear === 'function' ? Easing.linear : Easing?.ease;
    const timingValue =
      typeof withTiming === 'function'
        ? withTiming(1, {
            duration: durationMs,
            ...(typeof linearEasing === 'function' ? { easing: linearEasing } : {}),
          })
        : 1;
    clock.value =
      typeof withRepeat === 'function' ? withRepeat(timingValue, -1, false) : timingValue;

    return () => {
      if (typeof cancelAnimation === 'function') {
        cancelAnimation(clock);
      }
    };
  }, [active, animated, clock, durationMs]);

  return { clock, active };
}

/**
 * Animates a stroke-draw trace (strokeDashoffset length -> 0) over [drawStart, drawEnd],
 * holds cleanly until fadeStart, and softens out before restarting without leaving a stray dot.
 */
function useStrokeTraceProps(
  clock: ReturnType<typeof useSharedValue<number>>,
  active: ReturnType<typeof useSharedValue<number>>,
  length: number,
  drawStart: number,
  drawEnd: number,
  fadeStart: number,
  fadeEnd: number,
  idleOpacity = 1,
) {
  return useSafeAnimatedProps<PathProps>(() => {
    'worklet';
    if (active.value === 0) {
      return {
        strokeDashoffset: 0,
        strokeOpacity: idleOpacity,
      };
    }

    const t = clock.value;
    const progress = easeOutWindow(t, drawStart, drawEnd);
    const fadeIn = smoothStep(drawStart, Math.min(drawEnd, drawStart + 0.06), t);
    const fadeOut = 1 - smoothStep(fadeStart, fadeEnd, t);

    return {
      strokeDashoffset: length * (1 - progress),
      strokeOpacity: fadeIn * fadeOut,
    };
  });
}

function useOpacityPulseProps(
  clock: ReturnType<typeof useSharedValue<number>>,
  active: ReturnType<typeof useSharedValue<number>>,
  minOpacity: number,
  maxOpacity: number,
  phaseOffset = 0,
  idleOpacity = 1,
) {
  return useSafeAnimatedProps<PathProps>(() => {
    'worklet';
    if (active.value === 0) {
      return { strokeOpacity: idleOpacity };
    }
    const phase = (clock.value + phaseOffset) % 1;
    const wave = smoothWave(phase);
    return {
      strokeOpacity: minOpacity + (maxOpacity - minOpacity) * wave,
    };
  });
}

const StageIconFrame = memo(({
  size,
  children,
}: {
  size: number;
  children: React.ReactNode;
}) => {
  const boxStyle = useMemo(
    () => [styles.iconFrame, { width: size, height: size }],
    [size],
  );
  return <View style={boxStyle}>{children}</View>;
});

const CPU_CORE_DASH: [number, number] = [20, 20];

export const LoadingModelStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2100);

  const vertPinsProps = useOpacityPulseProps(clock, active, 0.32, 1, 0, 1);
  const horizPinsProps = useOpacityPulseProps(clock, active, 0.32, 1, 0.5, 1);
  const coreTraceProps = useStrokeTraceProps(clock, active, 20, 0.0, 0.45, 0.76, 0.94, 1);

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Rect
          x="6.5"
          y="6.5"
          width="11"
          height="11"
          rx="2.4"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
        />
        <AnimatedPath
          d="M12 3v3.5M12 17.5V21"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          animatedProps={vertPinsProps}
        />
        <AnimatedPath
          d="M3 12h3.5M17.5 12H21"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          animatedProps={horizPinsProps}
        />
        <Rect
          x="9.5"
          y="9.5"
          width="5"
          height="5"
          rx="1.2"
          stroke={color}
          strokeOpacity={0.24}
          strokeWidth={STROKE_WIDTH}
        />
        <AnimatedPath
          d="M10.7 9.5h2.6a1.2 1.2 0 0 1 1.2 1.2v2.6a1.2 1.2 0 0 1-1.2 1.2h-2.6a1.2 1.2 0 0 1-1.2-1.2v-2.6a1.2 1.2 0 0 1 1.2-1.2Z"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={CPU_CORE_DASH}
          animatedProps={coreTraceProps}
        />
      </Svg>
    </StageIconFrame>
  );
});

const ROUTE_PATH_D =
  'M8.2 18.5h6.3a3.25 3.25 0 0 0 0-6.5h-5a3.25 3.25 0 0 1 0-6.5h6.3';
const ROUTE_SIGNAL_DASH: [number, number] = [14, 44];

export const RoutingStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2200);

  const originProps = useSafeAnimatedProps<CircleProps>(() => {
    'worklet';
    if (active.value === 0) {
      return { strokeOpacity: 1 };
    }
    return { strokeOpacity: 0.42 + 0.58 * (1 - windowPulse(clock.value, 0.25, 0.9)) };
  });

  const destProps = useSafeAnimatedProps<CircleProps>(() => {
    'worklet';
    if (active.value === 0) {
      return { strokeOpacity: 1 };
    }
    return { strokeOpacity: 0.42 + 0.58 * windowPulse(clock.value, 0.5, 0.98) };
  });

  const baseTrackProps = useSafeAnimatedProps<PathProps>(() => {
    'worklet';
    return {
      strokeOpacity: active.value === 0 ? 0.95 : 0.26,
    };
  });

  const signalProps = useSafeAnimatedProps<PathProps>(() => {
    'worklet';
    if (active.value === 0) {
      return { strokeDashoffset: 0, strokeOpacity: 0 };
    }
    const t = clock.value;
    const travel = smoothStep(0.0, 0.92, t);
    const fadeIn = smoothStep(0.0, 0.12, t);
    const fadeOut = 1 - smoothStep(0.78, 0.92, t);
    return {
      strokeDashoffset: 14 - 53 * travel,
      strokeOpacity: fadeIn * fadeOut,
    };
  });

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <AnimatedCircle
          cx="6"
          cy="18.5"
          r="2.2"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          animatedProps={originProps}
        />
        <AnimatedCircle
          cx="18"
          cy="5.5"
          r="2.2"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          animatedProps={destProps}
        />
        <AnimatedPath
          d={ROUTE_PATH_D}
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
          animatedProps={baseTrackProps}
        />
        <AnimatedPath
          d={ROUTE_PATH_D}
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={ROUTE_SIGNAL_DASH}
          animatedProps={signalProps}
        />
      </Svg>
    </StageIconFrame>
  );
});

const PLAN_DASH_1: [number, number] = [12, 12];
const PLAN_DASH_2: [number, number] = [10, 10];
const PLAN_DASH_3: [number, number] = [8, 8];

export const PlanningSearchStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2200);

  const line1Props = useStrokeTraceProps(clock, active, 12, 0.0, 0.22, 0.76, 0.94, 1);
  const line2Props = useStrokeTraceProps(clock, active, 10, 0.16, 0.38, 0.76, 0.94, 1);
  const line3Props = useStrokeTraceProps(clock, active, 8, 0.32, 0.54, 0.76, 0.94, 1);

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx="4.5" cy="6.5" r="0.95" fill={color} />
        <Circle cx="4.5" cy="12" r="0.95" fill={color} />
        <Circle cx="4.5" cy="17.5" r="0.95" fill={color} />
        <Path
          d="M8.5 6.5h11M8.5 12h9M8.5 17.5h7"
          stroke={color}
          strokeOpacity={0.24}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
        />
        <AnimatedPath
          d="M8.5 6.5h11"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={PLAN_DASH_1}
          animatedProps={line1Props}
        />
        <AnimatedPath
          d="M8.5 12h9"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={PLAN_DASH_2}
          animatedProps={line2Props}
        />
        <AnimatedPath
          d="M8.5 17.5h7"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={PLAN_DASH_3}
          animatedProps={line3Props}
        />
      </Svg>
    </StageIconFrame>
  );
});

export const WebSearchStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2100);

  const equatorProps = useOpacityPulseProps(clock, active, 0.45, 1, 0.25, 0.92);
  const leftMeridianProps = useOpacityPulseProps(clock, active, 0.3, 0.95, 0.5, 0.92);
  const rightMeridianProps = useOpacityPulseProps(clock, active, 0.3, 0.95, 0, 0.92);

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx="12" cy="12" r="8.5" stroke={color} strokeWidth={STROKE_WIDTH} />
        <AnimatedPath
          d="M3.5 12h17"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          animatedProps={equatorProps}
        />
        <AnimatedPath
          d="M12 3.5a11.8 11.8 0 0 0 0 17"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          animatedProps={leftMeridianProps}
        />
        <AnimatedPath
          d="M12 3.5a11.8 11.8 0 0 1 0 17"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          animatedProps={rightMeridianProps}
        />
      </Svg>
    </StageIconFrame>
  );
});

export const VisitWebsiteStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2100);
  const unit = size / VIEWBOX_SIZE;

  const portalStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return {
        opacity: 1,
        transform: [{ translateX: 0 }, { translateY: 0 }],
      };
    }

    const t = clock.value;
    if (t < 0.15) {
      return {
        opacity: 0.9,
        transform: [{ translateX: 0 }, { translateY: 0 }],
      };
    }
    if (t < 0.62) {
      const launch = easeOutWindow(t, 0.15, 0.45);
      return {
        opacity: 0.9 + 0.1 * launch,
        transform: [
          { translateX: 1.5 * unit * launch },
          { translateY: -1.5 * unit * launch },
        ],
      };
    }
    if (t < 0.82) {
      const fadeOut = 1 - smoothStep(0.62, 0.8, t);
      return {
        opacity: fadeOut,
        transform: [
          { translateX: 1.5 * unit },
          { translateY: -1.5 * unit },
        ],
      };
    }
    const enter = easeOutWindow(t, 0.83, 1);
    return {
      opacity: 0.9 * enter,
      transform: [
        { translateX: -0.4 * unit * (1 - enter) },
        { translateY: 0.4 * unit * (1 - enter) },
      ],
    };
  });

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M13 4.5H7a2.5 2.5 0 0 0-2.5 2.5v10A2.5 2.5 0 0 0 7 19.5h10a2.5 2.5 0 0 0 2.5-2.5V11"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, portalStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M11 13L19.5 4.5"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M15 4.5h4.5V9"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Reanimated.View>
    </StageIconFrame>
  );
});

const EXTRACT_STEM_DASH: [number, number] = [10, 10];

export const ExtractingStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2100);
  const unit = size / VIEWBOX_SIZE;

  const liftStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return { opacity: 1, transform: [{ translateY: 0 }] };
    }
    const t = clock.value;
    if (t < 0.1) {
      return { opacity: 0.4, transform: [{ translateY: 1.0 * unit }] };
    }
    if (t < 0.45) {
      const lift = easeOutWindow(t, 0.1, 0.45);
      return {
        opacity: 0.4 + 0.6 * lift,
        transform: [{ translateY: (1.0 - 2.5 * lift) * unit }],
      };
    }
    if (t < 0.65) {
      return { opacity: 1, transform: [{ translateY: -1.5 * unit }] };
    }
    const fadeOut = 1 - smoothStep(0.65, 0.88, t);
    return {
      opacity: fadeOut,
      transform: [{ translateY: -1.5 * unit }],
    };
  });

  const stemProps = useStrokeTraceProps(clock, active, 10, 0.08, 0.42, 0.7, 0.9, 1);

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M4.5 14v3.2a2.3 2.3 0 0 0 2.3 2.3h10.4a2.3 2.3 0 0 0 2.3-2.3V14"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M8.5 16.5h7"
          stroke={color}
          strokeOpacity={0.28}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
        />
      </Svg>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, liftStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <AnimatedPath
            d="M12 14V4.5"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            strokeDasharray={EXTRACT_STEM_DASH}
            animatedProps={stemProps}
          />
          <Path
            d="M8.2 8.2L12 4.4l3.8 3.8"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Reanimated.View>
    </StageIconFrame>
  );
});

const VERIFY_SEAL_D =
  'M4.85 9.05a3.5 3.5 0 0 1 4.2-4.2a3.5 3.5 0 0 1 5.9 0a3.5 3.5 0 0 1 4.2 4.2a3.5 3.5 0 0 1 0 5.9a3.5 3.5 0 0 1-4.2 4.2a3.5 3.5 0 0 1-5.9 0a3.5 3.5 0 0 1-4.2-4.2a3.5 3.5 0 0 1 0-5.9Z';
const VERIFY_TICK_DASH: [number, number] = [11, 11];

export const VerifyingStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2200);

  // Curved seal perimeter is symmetric around (12, 12), so center scaling stays exact.
  const sealStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return { opacity: 1, transform: [{ scale: 1 }] };
    }
    const pulse = windowPulse(clock.value, 0.05, 0.85);
    return {
      opacity: 0.65 + 0.35 * pulse,
      transform: [{ scale: 0.97 + 0.06 * pulse }],
    };
  });

  const tickProps = useStrokeTraceProps(clock, active, 11, 0.0, 0.34, 0.76, 0.92, 1);

  return (
    <StageIconFrame size={size}>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, sealStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d={VERIFY_SEAL_D}
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Reanimated.View>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <AnimatedPath
          d="M8.8 12.2l2.1 2.1 4.4-4.6"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={VERIFY_TICK_DASH}
          animatedProps={tickProps}
        />
      </Svg>
    </StageIconFrame>
  );
});

const REFINE_GLINT_DASH: [number, number] = [8, 8];

export const RefiningSearchStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2100);
  const unit = size / VIEWBOX_SIZE;

  const glintProps = useStrokeTraceProps(clock, active, 8, 0.1, 0.45, 0.72, 0.92, 0.9);

  // Pivot around the top-right refine sparkle center (18.5, 5.5).
  const sparkleStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return { opacity: 1, transform: [{ scale: 1 }] };
    }
    const wave = smoothWave(clock.value);
    const scale = 0.75 + 0.37 * wave;
    const ox = 6.5 * unit;
    const oy = -6.5 * unit;
    return {
      opacity: 0.38 + 0.62 * wave,
      transform: [
        { translateX: ox },
        { translateY: oy },
        { scale },
        { translateX: -ox },
        { translateY: -oy },
      ],
    };
  });

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx="10" cy="11" r="5.8" stroke={color} strokeWidth={STROKE_WIDTH} />
        <Path
          d="M14.3 15.3l4.7 4.7"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
        />
        <AnimatedPath
          d="M7.6 9.3a3.2 3.2 0 0 1 4.1-1.1"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={REFINE_GLINT_DASH}
          animatedProps={glintProps}
        />
      </Svg>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, sparkleStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M18.5 3.5v4M16.5 5.5h4"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
          />
        </Svg>
      </Reanimated.View>
    </StageIconFrame>
  );
});

export const RecallSourcesStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2100);

  const botProps = useSafeAnimatedProps<PathProps>(() => {
    'worklet';
    return {
      strokeOpacity: active.value === 0 ? 1 : 0.34 + 0.66 * windowPulse(clock.value, 0.0, 0.56),
    };
  });

  const midProps = useSafeAnimatedProps<PathProps>(() => {
    'worklet';
    return {
      strokeOpacity: active.value === 0 ? 1 : 0.34 + 0.66 * windowPulse(clock.value, 0.18, 0.74),
    };
  });

  const topProps = useSafeAnimatedProps<PathProps>(() => {
    'worklet';
    return {
      strokeOpacity: active.value === 0 ? 1 : 0.34 + 0.66 * windowPulse(clock.value, 0.38, 0.94),
    };
  });

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <AnimatedPath
          d="M4.5 6.5a7.5 2.5 0 1 0 15 0a7.5 2.5 0 1 0-15 0"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
          animatedProps={topProps}
        />
        <Path
          d="M4.5 6.5v11M19.5 6.5v11"
          stroke={color}
          strokeOpacity={animated ? 0.68 : 0.9}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
        />
        <AnimatedPath
          d="M4.5 12a7.5 2.5 0 0 0 15 0"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          animatedProps={midProps}
        />
        <AnimatedPath
          d="M4.5 17.5a7.5 2.5 0 0 0 15 0"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          animatedProps={botProps}
        />
      </Svg>
    </StageIconFrame>
  );
});

const DOC_DASH_1: [number, number] = [8, 8];
const DOC_DASH_2: [number, number] = [8, 8];
const DOC_DASH_3: [number, number] = [6, 6];

export const ReadDocumentStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2200);

  const line1Props = useStrokeTraceProps(clock, active, 8, 0.0, 0.24, 0.76, 0.94, 1);
  const line2Props = useStrokeTraceProps(clock, active, 8, 0.18, 0.42, 0.76, 0.94, 1);
  const line3Props = useStrokeTraceProps(clock, active, 6, 0.36, 0.58, 0.76, 0.94, 1);

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M6.5 3.5h7l5 5v11a1.8 1.8 0 0 1-1.8 1.8H6.7a1.8 1.8 0 0 1-1.8-1.8V5.3a1.8 1.8 0 0 1 1.8-1.8Z"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M13.5 3.5v5h5"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M8.3 11.8h6.9M8.3 15h6.9M8.3 18.2h4.2"
          stroke={color}
          strokeOpacity={0.24}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
        />
        <AnimatedPath
          d="M8.3 11.8h6.9"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={DOC_DASH_1}
          animatedProps={line1Props}
        />
        <AnimatedPath
          d="M8.3 15h6.9"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={DOC_DASH_2}
          animatedProps={line2Props}
        />
        <AnimatedPath
          d="M8.3 18.2h4.2"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={DOC_DASH_3}
          animatedProps={line3Props}
        />
      </Svg>
    </StageIconFrame>
  );
});

export const AnalyzeMediaStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2200);
  const unit = size / VIEWBOX_SIZE;

  const sunProps = useSafeAnimatedProps<CircleProps>(() => {
    'worklet';
    return {
      fillOpacity: active.value === 0 ? 1 : 0.55 + 0.45 * smoothWave(clock.value),
    };
  });

  const scanStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return { opacity: 0, transform: [{ translateY: 0 }] };
    }
    const wave = smoothWave(clock.value);
    return {
      opacity: 0.95 * Math.sin(clock.value * Math.PI),
      transform: [{ translateY: 9.0 * unit * wave }],
    };
  });

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Rect
          x="3.5"
          y="4.5"
          width="17"
          height="15"
          rx="2.6"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
        />
        <AnimatedCircle cx="8.5" cy="9" r="1.35" fill={color} animatedProps={sunProps} />
        <Path
          d="M4 16.5l4.4-4.2a1.3 1.3 0 0 1 1.9 0l3 2.9"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M12.8 14.4l1.9-1.9a1.3 1.3 0 0 1 1.9 0l3.4 3.3"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, scanStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M5.5 7.2h13"
            stroke={color}
            strokeWidth={1.5}
            strokeLinecap="round"
          />
        </Svg>
      </Reanimated.View>
    </StageIconFrame>
  );
});

export const AnalyzeAudioStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 1800);
  const unit = size / VIEWBOX_SIZE;

  const headbandProps = useOpacityPulseProps(clock, active, 0.78, 1, 0, 1);

  const leftCupProps = useSafeAnimatedProps<RectProps>(() => {
    'worklet';
    return {
      strokeOpacity: active.value === 0 ? 1 : 0.45 + 0.55 * (1 - smoothWave(clock.value)),
    };
  });

  const rightCupProps = useSafeAnimatedProps<RectProps>(() => {
    'worklet';
    return {
      strokeOpacity: active.value === 0 ? 1 : 0.45 + 0.55 * smoothWave(clock.value),
    };
  });

  // Pivot subtle sound ripple around its center (12, 15.6).
  const waveStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return { opacity: 1, transform: [{ scale: 1 }] };
    }
    const wave = smoothWave(clock.value);
    const scale = 0.82 + 0.26 * wave;
    const oy = 3.6 * unit;
    return {
      opacity: 0.35 + 0.65 * wave,
      transform: [
        { translateY: oy },
        { scale },
        { translateY: -oy },
      ],
    };
  });

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <AnimatedPath
          d="M4 14v-2a8 8 0 0 1 16 0v2"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeLinejoin="round"
          animatedProps={headbandProps}
        />
        <AnimatedRect
          x="4"
          y="13"
          width="3.8"
          height="6.2"
          rx="1.9"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          animatedProps={leftCupProps}
        />
        <AnimatedRect
          x="16.2"
          y="13"
          width="3.8"
          height="6.2"
          rx="1.9"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          animatedProps={rightCupProps}
        />
      </Svg>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, waveStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M10.2 16c1-1.6 2.6-1.6 3.6 0"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
          />
        </Svg>
      </Reanimated.View>
    </StageIconFrame>
  );
});

export const ThinkingStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2100);
  const unit = size / VIEWBOX_SIZE;

  // Pivot around the primary star center (10.5, 13) rather than viewBox (12, 12).
  const mainStarStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return { opacity: 1, transform: [{ scale: 1 }] };
    }
    const wave = smoothWave(clock.value);
    const scale = 0.92 + 0.14 * wave;
    const dx = -1.5 * unit;
    const dy = 1.0 * unit;
    return {
      opacity: 0.72 + 0.28 * wave,
      transform: [
        { translateX: dx },
        { translateY: dy },
        { scale },
        { translateX: -dx },
        { translateY: -dy },
      ],
    };
  });

  // Counter-phase twinkle pivoted around the + star center (17.75, 6.25).
  const plusStarStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return { opacity: 1, transform: [{ scale: 1 }] };
    }
    const wave = smoothWave(clock.value);
    const scale = 1 - 0.24 * wave;
    const dx = 5.75 * unit;
    const dy = -5.75 * unit;
    return {
      opacity: 1 - 0.62 * wave,
      transform: [
        { translateX: dx },
        { translateY: dy },
        { scale },
        { translateX: -dx },
        { translateY: -dy },
      ],
    };
  });

  const dotProps = useSafeAnimatedProps<CircleProps>(() => {
    'worklet';
    if (active.value === 0) {
      return { r: 1, fillOpacity: 1 };
    }
    const wave = smoothWave((clock.value + 0.2) % 1);
    return {
      r: 0.85 + 0.3 * wave,
      fillOpacity: 0.32 + 0.68 * wave,
    };
  });

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <AnimatedCircle cx="5.2" cy="6.2" r="1" fill={color} animatedProps={dotProps} />
      </Svg>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, mainStarStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M10.5 6.5L12 11.4L16.8 13L12 14.6L10.5 19.5L9 14.6L4.2 13L9 11.4L10.5 6.5Z"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Reanimated.View>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, plusStarStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M17.75 4.2v4.1M15.7 6.25h4.1"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
          />
        </Svg>
      </Reanimated.View>
    </StageIconFrame>
  );
});

export const SummarizingStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2200);
  const unit = size / VIEWBOX_SIZE;

  const incomingStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return { opacity: 1, transform: [{ translateY: 0 }] };
    }
    const t = clock.value;
    if (t < 0.45) {
      const merge = smoothStep(0, 0.45, t);
      return {
        opacity: 1 - merge,
        transform: [{ translateY: 2.4 * unit * merge }],
      };
    }
    const reappear = smoothStep(0.62, 0.92, t);
    return {
      opacity: 0.85 * reappear,
      transform: [{ translateY: 0 }],
    };
  });

  const line1Props = useSafeAnimatedProps<PathProps>(() => {
    'worklet';
    if (active.value === 0) {
      return { strokeOpacity: 1 };
    }
    return { strokeOpacity: 0.35 + 0.65 * windowPulse(clock.value, 0.25, 0.8) };
  });

  const line2Props = useSafeAnimatedProps<PathProps>(() => {
    'worklet';
    if (active.value === 0) {
      return { strokeOpacity: 1 };
    }
    return { strokeOpacity: 0.35 + 0.65 * windowPulse(clock.value, 0.36, 0.9) };
  });

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Rect
          x="4.5"
          y="8.2"
          width="15"
          height="11.3"
          rx="2.4"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
        />
        <AnimatedPath
          d="M8 12.2h8"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          animatedProps={line1Props}
        />
        <AnimatedPath
          d="M8 15.7h5"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          animatedProps={line2Props}
        />
      </Svg>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, incomingStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M7.5 4.5h9"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
          />
        </Svg>
      </Reanimated.View>
    </StageIconFrame>
  );
});

const INK_LINE_DASH: [number, number] = [9, 9];

export const AnsweringStageIcon = memo(({
  color,
  size = 16,
  animated = false,
}: StageIconProps) => {
  const { clock, active } = useStageClock(animated, 2200);
  const unit = size / VIEWBOX_SIZE;

  const penStyle = useAnimatedStyle(() => {
    if (active.value === 0) {
      return { opacity: 1, transform: [{ translateX: 0 }] };
    }
    const t = clock.value;
    let glide = 0;
    if (t < 0.52) {
      glide = smoothStep(0.1, 0.52, t);
    } else if (t < 0.72) {
      glide = 1;
    } else {
      glide = 1 - smoothStep(0.72, 0.9, t);
    }
    return {
      opacity: 0.9 + 0.1 * glide,
      transform: [{ translateX: 2.5 * unit * glide }],
    };
  });

  const inkProps = useStrokeTraceProps(clock, active, 9, 0.08, 0.52, 0.76, 0.94, 1);

  return (
    <StageIconFrame size={size}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M11.5 19.5h8"
          stroke={color}
          strokeOpacity={0.24}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
        />
        <AnimatedPath
          d="M11.5 19.5h8"
          stroke={color}
          strokeWidth={STROKE_WIDTH}
          strokeLinecap="round"
          strokeDasharray={INK_LINE_DASH}
          animatedProps={inkProps}
        />
      </Svg>
      <Reanimated.View pointerEvents="none" style={[styles.layerFill, penStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M14.5 5.2a2.1 2.1 0 0 1 3 3L8.2 17.5l-3.7.8.8-3.7L14.5 5.2Z"
            stroke={color}
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Reanimated.View>
    </StageIconFrame>
  );
});

export const CheckCircleIcon = memo(({ color, size = 15 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={2} />
    <Path
      d="m8.5 12.2 2.4 2.3 4.6-4.8"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const AlertCircleIcon = memo(({ color, size = 15 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth={2} />
    <Path
      d="M12 8v5m0 3.2h.01"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const ExternalLinkIcon = memo(({ color, size = 14 }: StageIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M7 17 17 7M9 7h8v8"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

export const STAGE_ICON_COMPONENTS: Record<TaskStageKind, React.ComponentType<StageIconProps>> = {
  loading_model: LoadingModelStageIcon,
  routing: RoutingStageIcon,
  planning_search: PlanningSearchStageIcon,
  web_search: WebSearchStageIcon,
  visit_website: VisitWebsiteStageIcon,
  extracting: ExtractingStageIcon,
  verifying: VerifyingStageIcon,
  refining_search: RefiningSearchStageIcon,
  recall_sources: RecallSourcesStageIcon,
  read_document: ReadDocumentStageIcon,
  analyze_media: AnalyzeMediaStageIcon,
  analyze_audio: AnalyzeAudioStageIcon,
  thinking: ThinkingStageIcon,
  summarizing: SummarizingStageIcon,
  answering: AnsweringStageIcon,
};

export const TaskStageIcon = memo(({
  stage,
  color,
  size = 16,
  animated = false,
}: {
  stage: TaskStageKind;
  color: string;
  size?: number;
  animated?: boolean;
}) => {
  const Icon = STAGE_ICON_COMPONENTS[stage] ?? ThinkingStageIcon;
  return <Icon color={color} size={size} animated={animated} />;
});

const styles = StyleSheet.create({
  iconFrame: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  layerFill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
