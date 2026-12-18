import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Reanimated from 'react-native-reanimated';
import { useAppActive } from '../../hooks/useAppActive';
import { useAppTheme } from '../../theme/useAppTheme';
import { formatThinkingDuration } from '../AgentToolActivity';
import { ThinkingIcon, ChevronDownIcon } from '../SharedIcons';
import AnimatedAccordion, { type AccordionHeaderRenderState } from '../common/AnimatedAccordion';

interface ThinkBlockProps {
    content: string;
    isStreaming?: boolean;
    startedAt?: number;
    children?: React.ReactNode;
}

const ThinkBlock: React.FC<ThinkBlockProps> = memo(({ content, isStreaming = false, startedAt, children }) => {
    const theme = useAppTheme();
    const isAppActive = useAppActive();

    const startMsRef = useRef<number | null>(startedAt ?? (isStreaming ? Date.now() : null));
    const wasStreamingRef = useRef(isStreaming);
    const [elapsedSec, setElapsedSec] = useState(() =>
        isStreaming && startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0,
    );
    const [completedSec, setCompletedSec] = useState<number | null>(null);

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

    const containerStyle = useMemo(
        () => [
            styles.container,
            {
                borderColor: theme.colors.border,
                backgroundColor: theme.isDark ? theme.colors.surface : theme.colors.surfaceSubtle,
            },
        ],
        [theme.colors.border, theme.colors.surface, theme.colors.surfaceSubtle, theme.isDark],
    );

    const renderHeader = useCallback(
        ({ chevronAnimStyle }: AccordionHeaderRenderState) => (
            <>
                <View style={styles.headerLeft}>
                    <ThinkingIcon color={theme.colors.secondaryText} size={15} />
                    <Text
                        numberOfLines={1}
                        style={[styles.headerText, { color: theme.colors.secondaryText }]}>
                        {headerLabel}
                    </Text>
                </View>
                <Reanimated.View style={[styles.chevron, chevronAnimStyle]}>
                    <ChevronDownIcon color={theme.colors.secondaryText} />
                </Reanimated.View>
            </>
        ),
        [headerLabel, theme.colors.secondaryText],
    );

    return (
        <AnimatedAccordion
            containerStyle={containerStyle}
            triggerStyle={styles.header}
            dividerColor={theme.colors.divider}
            dividerStyle={styles.contentDivider}
            bodyStyle={styles.bodyMeasure}
            accessibilityLabel={headerLabel}
            renderHeader={renderHeader}
        >
            {children ?? (
                <Text selectable style={[styles.contentText, { color: theme.colors.secondaryText }]}>
                    {content}
                </Text>
            )}
        </AnimatedAccordion>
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
    bodyMeasure: {
        paddingHorizontal: 13,
        paddingBottom: 12,
    },
    contentDivider: {
        marginBottom: 10,
    },
    contentText: {
        fontSize: 13.5,
        lineHeight: 20,
    },
});

export default ThinkBlock;
