import React, { memo, useCallback, useMemo } from 'react';
import { Platform, StyleSheet, Text } from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';
import BlockCardFrame from './BlockCardFrame';
import { formatMathText } from '../../utils/mathText';
import { useCopiedState } from './useCopiedState';

interface MathBlockProps {
    content: string;
}

const MathBlock: React.FC<MathBlockProps> = memo(({ content }) => {
    const theme = useAppTheme();
    const { copied, copy } = useCopiedState();

    const formatted = useMemo(() => formatMathText(content.trim()), [content]);

    const handleCopy = useCallback(() => {
        copy(content.trim());
    }, [content, copy]);

    if (!formatted) {
        return null;
    }

    return (
        <BlockCardFrame
            label="MATH"
            copied={copied}
            onCopy={handleCopy}
            copyLabel="Copy LaTeX"
            containerStyle={styles.container}
            contentContainerStyle={styles.scrollContent}
            backgroundColor={theme.isDark ? theme.colors.surface : theme.colors.surfaceSolid}
        >
            <Text selectable style={[styles.mathText, { color: theme.colors.text }]}>
                {formatted}
            </Text>
        </BlockCardFrame>
    );
});

const styles = StyleSheet.create({
    container: {
        borderRadius: 20,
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
