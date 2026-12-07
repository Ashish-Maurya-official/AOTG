import React, { memo, useCallback, useEffect, useMemo } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Reanimated, {
    Easing,
    cancelAnimation,
    interpolate,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSpring,
    withTiming,
} from 'react-native-reanimated';

const BAR_HEIGHT = 10;
const BAR_RADIUS = BAR_HEIGHT / 2;
const SHEEN_WIDTH = 88;
const SHEEN_START = { x: 0, y: 0.5 };
const SHEEN_END = { x: 1, y: 0.5 };

export interface OneUiFluidProgressBarProps {
    progress: number;
    active: boolean;
    isDark: boolean;
    testID?: string;
}

/**
 * Samsung One UI-inspired fluid pill progress bar.
 * Springs cleanly to target percentage and sweeps an internal luminous
 * monochrome highlight sheen along the filled capsule when active in RAM.
 */
const OneUiFluidProgressBar: React.FC<OneUiFluidProgressBarProps> = ({
    progress,
    active,
    isDark,
    testID,
}) => {
    const safeProgress = Number.isFinite(progress)
        ? Math.min(100, Math.max(0, progress))
        : 0;

    const trackWidthSV = useSharedValue(0);
    const progressSV = useSharedValue(safeProgress);
    const shimmerPhaseSV = useSharedValue(0);
    const shimmerOpacitySV = useSharedValue(active ? 1 : 0);

    useEffect(() => {
        progressSV.value = withSpring(safeProgress, {
            damping: 22,
            stiffness: 185,
            mass: 0.8,
        });
    }, [progressSV, safeProgress]);

    useEffect(() => {
        if (active) {
            shimmerOpacitySV.value = withTiming(1, {
                duration: 240,
                easing: Easing.out(Easing.cubic),
            });
            cancelAnimation(shimmerPhaseSV);
            shimmerPhaseSV.value = 0;
            shimmerPhaseSV.value = withRepeat(
                withTiming(1, {
                    duration: 1850,
                    easing: Easing.inOut(Easing.ease),
                }),
                -1,
                false,
            );
        } else {
            cancelAnimation(shimmerPhaseSV);
            shimmerOpacitySV.value = withTiming(0, {
                duration: 220,
                easing: Easing.out(Easing.cubic),
            });
        }
        return () => {
            cancelAnimation(shimmerPhaseSV);
        };
    }, [active, shimmerOpacitySV, shimmerPhaseSV]);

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

    const shimmerAnimStyle = useAnimatedStyle(() => {
        const travelEnd =
            trackWidthSV.value > 0 ? trackWidthSV.value + SHEEN_WIDTH : 260;
        return {
            opacity: shimmerOpacitySV.value,
            transform: [
                {
                    translateX: interpolate(
                        shimmerPhaseSV.value,
                        [0, 1],
                        [-SHEEN_WIDTH, travelEnd],
                    ),
                },
            ],
        };
    }, []);

    const sheenColors = useMemo(
        () =>
            isDark
                ? [
                      'rgba(9, 10, 13, 0)',
                      'rgba(9, 10, 13, 0.22)',
                      'rgba(255, 255, 255, 0.45)',
                      'rgba(9, 10, 13, 0.22)',
                      'rgba(9, 10, 13, 0)',
                  ]
                : [
                      'rgba(255, 255, 255, 0)',
                      'rgba(255, 255, 255, 0.36)',
                      'rgba(255, 255, 255, 0.55)',
                      'rgba(255, 255, 255, 0.36)',
                      'rgba(255, 255, 255, 0)',
                  ],
        [isDark],
    );

    const themeStyles = useMemo(
        () =>
            StyleSheet.create({
                track: {
                    backgroundColor: isDark
                        ? 'rgba(255, 255, 255, 0.12)'
                        : 'rgba(0, 0, 0, 0.09)',
                },
                fillActive: {
                    backgroundColor: isDark ? '#FFFFFF' : '#111111',
                },
                fillStandby: {
                    backgroundColor: isDark
                        ? 'rgba(255, 255, 255, 0.42)'
                        : 'rgba(0, 0, 0, 0.32)',
                },
            }),
        [isDark],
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
            style={[styles.track, themeStyles.track]}>
            <Reanimated.View
                style={[
                    styles.fillPill,
                    active ? themeStyles.fillActive : themeStyles.fillStandby,
                    fillWindowStyle,
                ]}>
                <Reanimated.View style={[styles.shimmerContainer, shimmerAnimStyle]}>
                    <LinearGradient
                        colors={sheenColors}
                        start={SHEEN_START}
                        end={SHEEN_END}
                        pointerEvents="none"
                        style={styles.shimmerGradient}
                    />
                </Reanimated.View>
            </Reanimated.View>
        </View>
    );
};

export default memo(OneUiFluidProgressBar);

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
    shimmerContainer: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        width: SHEEN_WIDTH,
    },
    shimmerGradient: {
        flex: 1,
    },
});
