import React, { memo, useCallback, useEffect, useMemo } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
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
import Svg, { Path } from 'react-native-svg';

const TRACK_HEIGHT = 22;
const CENTER_Y = TRACK_HEIGHT / 2;
const WAVELENGTH = 28;
const WAVE_AMPLITUDE = 4.2;
const WAVE_SVG_WIDTH = WAVELENGTH * 36; // 1008px seamless periodic tile
const THUMB_WIDTH = 3.5;

const buildPeriodicWavePath = (): string => {
    const half = WAVELENGTH / 2;
    const ctrlOffset = WAVE_AMPLITUDE * 2;
    const segments: string[] = [
        `M 0 ${CENTER_Y} Q ${half / 2} ${CENTER_Y - ctrlOffset} ${half} ${CENTER_Y}`,
    ];
    for (let x = WAVELENGTH; x <= WAVE_SVG_WIDTH; x += half) {
        segments.push(`T ${x} ${CENTER_Y}`);
    }
    return segments.join(' ');
};

const PERIODIC_WAVE_PATH = buildPeriodicWavePath();

export interface ColorOsWaveProgressBarProps {
    progress: number;
    active: boolean;
    paused?: boolean;
    isDark: boolean;
    testID?: string;
}

/**
 * ColorOS 17 notification media-style undulating sinusoidal progress bar.
 * Flows smoothly along the active track while transferring and flattens
 * into a crisp static rail when paused.
 */
const ColorOsWaveProgressBar: React.FC<ColorOsWaveProgressBarProps> = ({
    progress,
    active,
    paused = false,
    isDark,
    testID,
}) => {
    const safeProgress = Number.isFinite(progress)
        ? Math.min(100, Math.max(0, progress))
        : 0;
    const isFlowing = active && !paused;

    const trackWidthSV = useSharedValue(0);
    const progressSV = useSharedValue(safeProgress);
    const waveAmpSV = useSharedValue(isFlowing ? 1 : 0);
    const phaseSV = useSharedValue(0);

    useEffect(() => {
        progressSV.value = withSpring(safeProgress, {
            damping: 22,
            stiffness: 190,
            mass: 0.75,
        });
    }, [progressSV, safeProgress]);

    useEffect(() => {
        if (isFlowing) {
            waveAmpSV.value = withSpring(1, {
                damping: 14,
                stiffness: 180,
                mass: 0.8,
            });
            cancelAnimation(phaseSV);
            phaseSV.value = 0;
            phaseSV.value = withRepeat(
                withTiming(-WAVELENGTH, {
                    duration: 760,
                    easing: Easing.linear,
                }),
                -1,
                false,
            );
        } else {
            cancelAnimation(phaseSV);
            waveAmpSV.value = withTiming(0, {
                duration: 240,
                easing: Easing.out(Easing.cubic),
            });
        }
        return () => {
            cancelAnimation(phaseSV);
        };
    }, [isFlowing, phaseSV, waveAmpSV]);

    const handleTrackLayout = useCallback(
        (event: LayoutChangeEvent) => {
            const measured = event.nativeEvent.layout.width;
            if (measured > 0) {
                trackWidthSV.value = measured;
            }
        },
        [trackWidthSV],
    );

    const fillWindowStyle = useAnimatedStyle(() => {
        if (trackWidthSV.value <= 0) {
            return { width: `${progressSV.value}%` };
        }
        const px = (progressSV.value / 100) * trackWidthSV.value;
        return {
            width: Math.max(0, Math.min(trackWidthSV.value, px)),
        };
    }, []);

    const waveTransformStyle = useAnimatedStyle(
        () => ({
            opacity: waveAmpSV.value,
            transform: [
                { translateX: phaseSV.value },
                { scaleY: interpolate(waveAmpSV.value, [0, 1], [0.05, 1]) },
            ],
        }),
        [],
    );

    const flatFillAnimStyle = useAnimatedStyle(
        () => ({
            opacity: interpolate(waveAmpSV.value, [0, 1], [1, 0]),
        }),
        [],
    );

    const thumbAnimStyle = useAnimatedStyle(() => {
        if (trackWidthSV.value <= 0) {
            return {
                left: `${progressSV.value}%`,
                opacity: progressSV.value > 0 ? 1 : 0,
            };
        }
        const x = (progressSV.value / 100) * trackWidthSV.value - THUMB_WIDTH / 2;
        return {
            left: Math.max(0, Math.min(trackWidthSV.value - THUMB_WIDTH, x)),
            opacity: progressSV.value > 0 ? 1 : 0,
        };
    }, []);

    const activeInk = isDark ? '#FFFFFF' : '#090A0D';

    const themeStyles = useMemo(
        () =>
            StyleSheet.create({
                rail: {
                    backgroundColor: isDark
                        ? 'rgba(255, 255, 255, 0.14)'
                        : 'rgba(0, 0, 0, 0.12)',
                },
                flatFill: {
                    backgroundColor: isDark
                        ? 'rgba(255, 255, 255, 0.72)'
                        : 'rgba(9, 10, 13, 0.72)',
                },
                thumb: {
                    backgroundColor: isDark ? '#FFFFFF' : '#090A0D',
                    shadowColor: isDark ? '#FFFFFF' : '#090A0D',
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
            accessibilityState={{ busy: isFlowing }}
            onLayout={handleTrackLayout}
            style={styles.trackContainer}>
            {/* Full-width hairline unfilled rail */}
            <View style={[styles.unfilledRail, themeStyles.rail]} />

            {/* Active progress window clipped smoothly to current percentage */}
            <Reanimated.View style={[styles.fillWindow, fillWindowStyle]}>
                <Reanimated.View style={[styles.waveTileWrap, waveTransformStyle]}>
                    <Svg
                        width={WAVE_SVG_WIDTH}
                        height={TRACK_HEIGHT}
                        viewBox={`0 0 ${WAVE_SVG_WIDTH} ${TRACK_HEIGHT}`}>
                        <Path
                            d={PERIODIC_WAVE_PATH}
                            stroke={activeInk}
                            strokeWidth={2.5}
                            strokeLinecap="round"
                            fill="none"
                        />
                    </Svg>
                </Reanimated.View>

                <Reanimated.View
                    style={[
                        styles.flatFillLine,
                        themeStyles.flatFill,
                        flatFillAnimStyle,
                    ]}
                />
            </Reanimated.View>

            {/* ColorOS vertical rounded-capsule thumb indicator */}
            <Reanimated.View
                style={[styles.capsuleThumb, themeStyles.thumb, thumbAnimStyle]}
            />
        </View>
    );
};

export default memo(ColorOsWaveProgressBar);

const styles = StyleSheet.create({
    trackContainer: {
        width: '100%',
        height: TRACK_HEIGHT,
        justifyContent: 'center',
        position: 'relative',
    },
    unfilledRail: {
        position: 'absolute',
        left: 0,
        right: 0,
        top: (TRACK_HEIGHT - 2) / 2,
        height: 2,
        borderRadius: 1,
    },
    fillWindow: {
        position: 'absolute',
        left: 0,
        top: 0,
        height: TRACK_HEIGHT,
        overflow: 'hidden',
        justifyContent: 'center',
    },
    waveTileWrap: {
        position: 'absolute',
        left: 0,
        top: 0,
        width: WAVE_SVG_WIDTH,
        height: TRACK_HEIGHT,
    },
    flatFillLine: {
        position: 'absolute',
        left: 0,
        right: 0,
        top: (TRACK_HEIGHT - 3) / 2,
        height: 3,
        borderRadius: 1.5,
    },
    capsuleThumb: {
        position: 'absolute',
        top: (TRACK_HEIGHT - 14) / 2,
        width: THUMB_WIDTH,
        height: 14,
        borderRadius: 2,
        shadowOffset: { width: 0, height: 0 },
        shadowOpacity: 0.45,
        shadowRadius: 4,
        elevation: 2,
    },
});
