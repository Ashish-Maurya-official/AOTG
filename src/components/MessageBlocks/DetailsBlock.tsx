import React, { memo, useCallback, useMemo } from 'react';
import { StyleSheet, Text } from 'react-native';
import Reanimated from 'react-native-reanimated';
import { useAppTheme } from '../../theme/useAppTheme';
import { ChevronDownIcon } from '../SharedIcons';
import AnimatedAccordion, { type AccordionHeaderRenderState } from '../common/AnimatedAccordion';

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
    const theme = useAppTheme();

    const containerStyle = useMemo(
        () => [
            styles.container,
            {
                backgroundColor: theme.isDark ? theme.colors.surface : theme.colors.surfaceSolid,
                borderColor: theme.colors.border,
            },
        ],
        [theme.colors.border, theme.colors.surface, theme.colors.surfaceSolid, theme.isDark],
    );

    const renderHeader = useCallback(
        ({ chevronAnimStyle }: AccordionHeaderRenderState) => (
            <>
                <Text numberOfLines={2} style={[styles.summaryText, { color: theme.colors.text }]}>
                    {summary}
                </Text>
                <Reanimated.View style={[styles.chevron, chevronAnimStyle]}>
                    <ChevronDownIcon color={theme.colors.secondaryText} />
                </Reanimated.View>
            </>
        ),
        [summary, theme.colors.secondaryText, theme.colors.text],
    );

    return (
        <AnimatedAccordion
            defaultExpanded={defaultExpanded}
            containerStyle={containerStyle}
            triggerStyle={styles.header}
            dividerColor={theme.colors.divider}
            dividerStyle={styles.divider}
            bodyStyle={styles.bodyMeasure}
            accessibilityLabel={summary}
            renderHeader={renderHeader}
        >
            {children}
        </AnimatedAccordion>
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
    bodyMeasure: {
        paddingHorizontal: 15,
        paddingBottom: 14,
    },
    divider: {
        marginBottom: 12,
    },
});

export default DetailsBlock;
