import React, { memo, useCallback, useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import BlockHeader from './BlockHeader';
import { formatMathText } from '../../utils/mathText';
import { useCopiedState } from './useCopiedState';

interface MathBlockProps {
    content: string;
}

const MathBlock: React.FC<MathBlockProps> = memo(({ content }) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';
    const { copied, copy } = useCopiedState();

    const formatted = useMemo(() => formatMathText(content.trim()), [content]);

    const handleCopy = useCallback(() => {
        copy(content.trim());
    }, [content, copy]);

    const cardColors = useMemo(
        () => ({
            backgroundColor: isDark ? 'rgba(255, 255, 255, 0.045)' : '#FFFFFF',
            borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(17, 24, 39, 0.10)',
        }),
        [isDark],
    );

    if (!formatted) {
        return null;
    }

    return (
        <View style={[styles.container, cardColors]}>
            <BlockHeader
                label="MATH"
                surface={isDark ? 'dark' : 'light'}
                copied={copied}
                onCopy={handleCopy}
                copyLabel="Copy LaTeX"
            />
            <ScrollView
                horizontal
                nestedScrollEnabled
                showsHorizontalScrollIndicator
                contentContainerStyle={styles.scrollContent}>
                <Text selectable style={[styles.mathText, { color: colors.text }]}>
                    {formatted}
                </Text>
            </ScrollView>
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
    scrollContent: {
        paddingVertical: 16,
        paddingHorizontal: 18,
        minWidth: '100%',
        justifyContent: 'center',
        alignItems: 'center',
    },
    mathText: {
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
        fontSize: 15,
        lineHeight: 22,
        letterSpacing: 0.3,
        textAlign: 'center',
    },
});

export default MathBlock;
