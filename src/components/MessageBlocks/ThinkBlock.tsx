import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import Reanimated, {
    Easing,
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../../theme/ThemeProvider';
import { formatThinkingDuration } from '../AgentToolActivity';
import { ThinkingIcon, ChevronDownIcon } from '../SharedIcons';

const ACCORDION_DURATION_MS = 240;

const getAccordionEasing = () =>
    typeof Easing?.bezier === 'function' ? Easing.bezier(0.22, 1, 0.36, 1) : Easing?.ease;

interface ThinkBlockProps {
    content: string;
    isStreaming?: boolean;
    startedAt?: number;
    children?: React.ReactNode;
}

const ThinkBlock: React.FC<ThinkBlockProps> = memo(({ content, isStreaming = false, startedAt, children }) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';

    const [isExpanded, setIsExpanded] = useState(false);
    const expandedRef = useRef(false);
    const progressSV = useSharedValue(0);
    const contentHeightSV = useSharedValue(0);
    const contentHeightRef = useRef(0);

    const startMsRef = useRef<number | null>(startedAt ?? (isStreaming ? Date.now() : null));
    const wasStreamingRef = useRef(isStreaming);
    const [isAppActive, setIsAppActive] = useState(
        () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
    );
    const [elapsedSec, setElapsedSec] = useState(() =>
        isStreaming && startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0,
    );
    const [completedSec, setCompletedSec] = useState<number | null>(null);

    useEffect(() => {
        const sub = AppState.addEventListener('change', (nextState) => {
            setIsAppActive(nextState === 'active');
        });
        return () => {
            sub.remove();
        };
    }, []);

    useEffect(() => {
        if (isStreaming) {
            const baseStart = startedAt ?? startMsRef.current ?? Date.now();
            startMsRef.current = baseStart;
            wasStreamingRef.current = true;
            const syncElapsed = () => {
                setElapsedSec(Math.max(0, Math.floor((Date.now() - baseStart) / 1000)));
            };
            syncElapsed();
            if (!isAppActive) {
                return undefined;
            }
            const timerId = setInterval(syncElapsed, 1000);
            return () => {
                clearInterval(timerId);
            };
        }

        if (wasStreamingRef.current) {
            wasStreamingRef.current = false;
            const baseStart = startedAt ?? startMsRef.current;
            if (baseStart !== null && baseStart !== undefined) {
                setCompletedSec(Math.max(0, Math.floor((Date.now() - baseStart) / 1000)));
            }
        }
        return undefined;
    }, [isAppActive, isStreaming, startedAt]);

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

    const headerLabel = useMemo(() => {
        if (isStreaming) return `Thinking for ${formatThinkingDuration(elapsedSec)}`;
        const words = content.trim() ? content.trim().split(/\s+/).length : 0;
        const prefix =
            completedSec !== null
                ? `Thought for ${formatThinkingDuration(completedSec)}`
                : 'Thought process';
        if (words > 0) return `${prefix} · ${words} ${words === 1 ? 'word' : 'words'}`;
        return prefix;
    }, [completedSec, content, elapsedSec, isStreaming]);

    const palette = useMemo(
        () => ({
            cardBg: isDark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(17, 24, 39, 0.04)',
            borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(17, 24, 39, 0.09)',
            dividerColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.08)',
        }),
        [isDark],
    );

    return (
        <View
            style={[
                styles.container,
                {
                    borderColor: palette.borderColor,
                    backgroundColor: palette.cardBg,
                },
            ]}>
            <Pressable
                style={styles.header}
                onPress={toggleExpand}
                accessibilityRole="button"
                accessibilityState={{ expanded: isExpanded }}
                accessibilityLabel={headerLabel}>
                <View style={styles.headerLeft}>
                    <ThinkingIcon color={colors.secondaryText} size={15} />
                    <Text numberOfLines={1} style={[styles.headerText, { color: colors.secondaryText }]}>
                        {headerLabel}
                    </Text>
                </View>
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
                    <View style={[styles.contentDivider, { backgroundColor: palette.dividerColor }]} />
                    {children ?? (
                        <Text selectable style={[styles.contentText, { color: colors.secondaryText }]}>
                            {content}
                        </Text>
                    )}
                </View>
            </Reanimated.View>
        </View>
    );
});

const styles = StyleSheet.create({
    container: {
        borderWidth: 1,
        borderRadius: 16,
        marginVertical: 6,
        overflow: 'hidden',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 9,
        paddingHorizontal: 13,
        gap: 10,
    },
    headerLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flex: 1,
        minWidth: 0,
    },
    headerText: {
        fontSize: 13,
        fontWeight: '600',
        flexShrink: 1,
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
        paddingHorizontal: 13,
        paddingBottom: 12,
    },
    contentDivider: {
        height: StyleSheet.hairlineWidth,
        marginBottom: 10,
    },
    contentText: {
        fontSize: 13.5,
        lineHeight: 20,
    },
});

export default ThinkBlock;
