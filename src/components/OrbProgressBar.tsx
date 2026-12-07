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
    withTiming,
} from 'react-native-reanimated';

const TRACK_HEIGHT = 20;
const RAIL_HEIGHT = 6;
const ORB_HALO_SIZE = 18;
const ORB_CORE_SIZE = 10;
const ORB_SPECULAR_SIZE = 4;
const TRAIL_WIDTH = 76;
const TRAIL_START = { x: 0, y: 0.5 };
const TRAIL_END = { x: 1, y: 0.5 };

export type OrbProgressMode = 'loading' | 'unloading';
export type OrbCardVariant = 'idle' | 'loaded';

export interface OrbProgressBarProps {
    active?: boolean;
    mode?: OrbProgressMode;
    isDark: boolean;
    cardVariant?: OrbCardVariant;
    accessibilityLabel?: string;
    testID?: string;
}

/**
 * Monochrome luminous orb progress bar for indeterminate model loading and
 * unloading transitions, calibrated to the parent card's dark/light and
 * idle/loaded surface theme.
 */
const OrbProgressBar: React.FC<OrbProgressBarProps> = ({
    active = true,
    mode = 'loading',
    isDark,
    cardVariant = 'idle',
    accessibilityLabel,
    testID,
}) => {
    const isUnloading = mode === 'unloading';
    const isLoadedCard = cardVariant === 'loaded';

    const trackWidthSV = useSharedValue(0);
    const sweepSV = useSharedValue(isUnloading ? 1 : 0);
    const pulseSV = useSharedValue(0);
    const activeSV = useSharedValue(active ? 1 : 0);
    const isUnloadingSV = useSharedValue(isUnloading ? 1 : 0);

    useEffect(() => {
        isUnloadingSV.value = isUnloading ? 1 : 0;

        if (active) {
            activeSV.value = withTiming(1, {
                duration: 180,
                easing: Easing.out(Easing.cubic),
            });
            cancelAnimation(sweepSV);
            cancelAnimation(pulseSV);

            if (isUnloading) {
                sweepSV.value = 1;
                sweepSV.value = withRepeat(
                    withTiming(0, {
                        duration: 1550,
                        easing: Easing.inOut(Easing.sin),
                    }),
                    -1,
                    true,
                );
                pulseSV.value = 0;
                pulseSV.value = withRepeat(
                    withTiming(1, {
                        duration: 900,
                        easing: Easing.inOut(Easing.sin),
                    }),
                    -1,
                    true,
                );
            } else {
                sweepSV.value = 0;
                sweepSV.value = withRepeat(
                    withTiming(1, {
                        duration: 1300,
                        easing: Easing.inOut(Easing.sin),
                    }),
                    -1,
                    true,
                );
                pulseSV.value = 0;
                pulseSV.value = withRepeat(
                    withTiming(1, {
                        duration: 760,
                        easing: Easing.inOut(Easing.sin),
                    }),
                    -1,
                    true,
                );
            }
        } else {
            cancelAnimation(sweepSV);
            cancelAnimation(pulseSV);
            activeSV.value = withTiming(0, {
                duration: 180,
                easing: Easing.out(Easing.cubic),
            });
        }

        return () => {
            cancelAnimation(sweepSV);
            cancelAnimation(pulseSV);
        };
    }, [active, activeSV, isUnloading, isUnloadingSV, pulseSV, sweepSV]);

    const handleTrackLayout = useCallback(
        (event: LayoutChangeEvent) => {
            const measured = event.nativeEvent.layout.width;
            if (measured > 0) {
                trackWidthSV.value = measured;
            }
        },
        [trackWidthSV],
    );

    const trailAnimStyle = useAnimatedStyle(() => {
        const w = trackWidthSV.value;
        if (w <= 0) {
            return {
                opacity: 0,
                transform: [{ translateX: -TRAIL_WIDTH }],
            };
        }
        const maxTravel = Math.max(0, w - ORB_HALO_SIZE);
        const orbCenterX = sweepSV.value * maxTravel + ORB_HALO_SIZE / 2;
        const trailX = orbCenterX - TRAIL_WIDTH / 2;
        const trailOpacity =
            activeSV.value *
            interpolate(
                pulseSV.value,
                [0, 1],
                isUnloadingSV.value === 1 ? [0.85, 0.48] : [0.76, 1],
            );
        return {
            opacity: trailOpacity,
            transform: [{ translateX: trailX }],
        };
    }, [activeSV, isUnloadingSV, pulseSV, sweepSV, trackWidthSV]);

    const orbGroupStyle = useAnimatedStyle(() => {
        const w = trackWidthSV.value;
        if (w <= 0) {
            return {
                opacity: 0,
                transform: [{ translateX: 0 }, { scale: 1 }],
            };
        }
        const maxTravel = Math.max(0, w - ORB_HALO_SIZE);
        const x = sweepSV.value * maxTravel;
        const scale = interpolate(
            pulseSV.value,
            [0, 1],
            isUnloadingSV.value === 1 ? [0.98, 0.86] : [0.92, 1.08],
        );
        return {
            opacity: activeSV.value,
            transform: [{ translateX: x }, { scale }],
        };
    }, [activeSV, isUnloadingSV, pulseSV, sweepSV, trackWidthSV]);

    const orbHaloAnimStyle = useAnimatedStyle(() => {
        const opacity = interpolate(
            pulseSV.value,
            [0, 1],
            isUnloadingSV.value === 1 ? [0.68, 0.28] : [0.45, 0.88],
        );
        return { opacity };
    }, [isUnloadingSV, pulseSV]);

    const trailColors = useMemo(() => {
        if (isDark) {
            const edgeGlow = isLoadedCard
                ? 'rgba(255, 255, 255, 0.34)'
                : 'rgba(255, 255, 255, 0.24)';
            const coreGlow = isLoadedCard
                ? 'rgba(255, 255, 255, 0.82)'
                : 'rgba(255, 255, 255, 0.68)';
            return [
                'rgba(255, 255, 255, 0)',
                edgeGlow,
                coreGlow,
                edgeGlow,
                'rgba(255, 255, 255, 0)',
            ];
        }
        const edgeGlow = isLoadedCard
            ? 'rgba(9, 10, 13, 0.26)'
            : 'rgba(9, 10, 13, 0.18)';
        const coreGlow = isLoadedCard
            ? 'rgba(9, 10, 13, 0.65)'
            : 'rgba(9, 10, 13, 0.52)';
        return [
            'rgba(9, 10, 13, 0)',
            edgeGlow,
            coreGlow,
            edgeGlow,
            'rgba(9, 10, 13, 0)',
        ];
    }, [isDark, isLoadedCard]);

    const themeStyles = useMemo(
        () =>
            StyleSheet.create({
                rail: {
                    backgroundColor: isDark
                        ? isLoadedCard
                            ? 'rgba(255, 255, 255, 0.14)'
                            : 'rgba(255, 255, 255, 0.085)'
                        : isLoadedCard
                          ? 'rgba(9, 10, 13, 0.11)'
                          : 'rgba(0, 0, 0, 0.075)',
                    borderColor: isDark
                        ? isLoadedCard
                            ? 'rgba(255, 255, 255, 0.26)'
                            : 'rgba(255, 255, 255, 0.13)'
                        : isLoadedCard
                          ? 'rgba(9, 10, 13, 0.2)'
                          : 'rgba(0, 0, 0, 0.1)',
                },
                orbHalo: {
                    backgroundColor: isDark
                        ? isLoadedCard
                            ? 'rgba(255, 255, 255, 0.28)'
                            : 'rgba(255, 255, 255, 0.22)'
                        : isLoadedCard
                          ? 'rgba(9, 10, 13, 0.22)'
                          : 'rgba(9, 10, 13, 0.16)',
                },
                orbCore: {
                    backgroundColor: isDark
                        ? '#FFFFFF'
                        : isLoadedCard
                          ? '#090A0D'
                          : '#111111',
                    shadowColor: isDark ? '#FFFFFF' : '#090A0D',
                },
                orbSpecular: {
                    backgroundColor: isDark
                        ? 'rgba(9, 10, 13, 0.18)'
                        : 'rgba(255, 255, 255, 0.42)',
                },
            }),
        [isDark, isLoadedCard],
    );

    const a11yLabel =
        accessibilityLabel ?? (isUnloading ? 'Unloading model' : 'Loading model');

    return (
        <View
            testID={testID}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={a11yLabel}
            accessibilityState={{ busy: active }}
            onLayout={handleTrackLayout}
            style={styles.trackContainer}>
            <View style={[styles.rail, themeStyles.rail]}>
                <Reanimated.View style={[styles.trailWrap, trailAnimStyle]}>
                    <LinearGradient
                        colors={trailColors}
                        start={TRAIL_START}
                        end={TRAIL_END}
                        pointerEvents="none"
                        style={styles.trailGradient}
                    />
                </Reanimated.View>
            </View>

            <Reanimated.View
                pointerEvents="none"
                style={[styles.orbGroup, orbGroupStyle]}>
                <Reanimated.View
                    style={[styles.orbHalo, themeStyles.orbHalo, orbHaloAnimStyle]}
                />
                <View style={[styles.orbCore, themeStyles.orbCore]}>
                    <View style={[styles.orbSpecular, themeStyles.orbSpecular]} />
                </View>
            </Reanimated.View>
        </View>
    );
};

export default memo(OrbProgressBar);

const styles = StyleSheet.create({
    trackContainer: {
        width: '100%',
        height: TRACK_HEIGHT,
        justifyContent: 'center',
        position: 'relative',
    },
    rail: {
        width: '100%',
        height: RAIL_HEIGHT,
        borderRadius: RAIL_HEIGHT / 2,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    trailWrap: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        width: TRAIL_WIDTH,
    },
    trailGradient: {
        flex: 1,
    },
    orbGroup: {
        position: 'absolute',
        top: (TRACK_HEIGHT - ORB_HALO_SIZE) / 2,
        left: 0,
        width: ORB_HALO_SIZE,
        height: ORB_HALO_SIZE,
        alignItems: 'center',
        justifyContent: 'center',
    },
    orbHalo: {
        position: 'absolute',
        width: ORB_HALO_SIZE,
        height: ORB_HALO_SIZE,
        borderRadius: ORB_HALO_SIZE / 2,
    },
    orbCore: {
        width: ORB_CORE_SIZE,
        height: ORB_CORE_SIZE,
        borderRadius: ORB_CORE_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        shadowOffset: { width: 0, height: 0 },
        shadowOpacity: 0.45,
        shadowRadius: 4,
        elevation: 3,
    },
    orbSpecular: {
        width: ORB_SPECULAR_SIZE,
        height: ORB_SPECULAR_SIZE,
        borderRadius: ORB_SPECULAR_SIZE / 2,
    },
});
