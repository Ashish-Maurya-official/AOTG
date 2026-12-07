import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import Reanimated, {
    Easing,
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../../theme/ThemeProvider';
import { ChevronDownIcon } from '../SharedIcons';

const ACCORDION_DURATION_MS = 240;

const getAccordionEasing = () =>
    typeof Easing?.bezier === 'function' ? Easing.bezier(0.22, 1, 0.36, 1) : Easing?.ease;

interface DetailsBlockProps {
    summary: string;
    defaultExpanded?: boolean;
    children?: React.ReactNode;
}

const DetailsBlock: React.FC<DetailsBlockProps> = memo(({
    summary,
    defaultExpanded = false,
    children,
}) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';

    const [isExpanded, setIsExpanded] = useState(defaultExpanded);
    const expandedRef = useRef(defaultExpanded);
    const progressSV = useSharedValue(defaultExpanded ? 1 : 0);
    const contentHeightSV = useSharedValue(0);
    const contentHeightRef = useRef(0);

    useEffect(() => {
        return () => {
            cancelAnimation(progressSV);
        };
    }, [progressSV]);

    const handleBodyLayout = useCallback(
        (event: LayoutChangeEvent) => {
            const nextHeight = event.nativeEvent.layout.height;
            if (nextHeight > 0 && Math.abs(contentHeightRef.current - nextHeight) > 0.5) {
                contentHeightRef.current = nextHeight;
                contentHeightSV.value = nextHeight;
            }
        },
        [contentHeightSV],
    );

    const chevronAnimStyle = useAnimatedStyle(
        () => ({
            transform: [{ rotate: `${Math.round(progressSV.value * 180)}deg` }],
        }),
        [progressSV],
    );

    const clipAnimStyle = useAnimatedStyle(() => {
        const h = contentHeightSV.value;
        if (h <= 0) {
            return { height: 0 };
        }
        return {
            height: Math.max(0, progressSV.value * h),
        };
    }, [contentHeightSV, progressSV]);

    const toggleExpand = useCallback(() => {
        const next = !expandedRef.current;
        expandedRef.current = next;
        const easing = getAccordionEasing();
        progressSV.value = withTiming(next ? 1 : 0, {
            duration: ACCORDION_DURATION_MS,
            ...(easing ? { easing } : {}),
        });
        setIsExpanded(next);
    }, [progressSV]);

    const palette = useMemo(
        () => ({
            cardBg: isDark ? 'rgba(255, 255, 255, 0.045)' : '#FFFFFF',
            borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(17, 24, 39, 0.10)',
            dividerColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.08)',
        }),
        [isDark],
    );

    return (
        <View
            style={[
                styles.container,
                {
                    backgroundColor: palette.cardBg,
                    borderColor: palette.borderColor,
                },
            ]}>
            <Pressable
                style={styles.header}
                onPress={toggleExpand}
                accessibilityRole="button"
                accessibilityState={{ expanded: isExpanded }}
                accessibilityLabel={summary}>
                <Text numberOfLines={2} style={[styles.summaryText, { color: colors.text }]}>
                    {summary}
                </Text>
                <Reanimated.View style={[styles.chevron, chevronAnimStyle]}>
                    <ChevronDownIcon color={colors.secondaryText} />
                </Reanimated.View>
            </Pressable>

            <Reanimated.View
                pointerEvents={isExpanded ? 'auto' : 'none'}
                accessibilityElementsHidden={!isExpanded}
                importantForAccessibility={isExpanded ? 'auto' : 'no-hide-descendants'}
                style={[styles.bodyClip, clipAnimStyle]}>
                <View onLayout={handleBodyLayout} style={styles.bodyMeasure}>
                    <View style={[styles.divider, { backgroundColor: palette.dividerColor }]} />
                    {children}
                </View>
            </Reanimated.View>
        </View>
    );
});

const styles = StyleSheet.create({
    container: {
        marginVertical: 8,
        borderRadius: 20,
        borderWidth: 1,
        overflow: 'hidden',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 15,
        paddingVertical: 13,
        gap: 12,
    },
    summaryText: {
        flex: 1,
        fontSize: 15,
        fontWeight: '700',
        lineHeight: 20,
    },
    chevron: {
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 2,
    },
    bodyClip: {
        overflow: 'hidden',
    },
    bodyMeasure: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        paddingHorizontal: 15,
        paddingBottom: 14,
    },
    divider: {
        height: StyleSheet.hairlineWidth,
        marginBottom: 12,
    },
});

export default DetailsBlock;
