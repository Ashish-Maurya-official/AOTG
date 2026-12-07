import React, { memo, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import { useTheme } from '../../theme/ThemeProvider';
import TextBlock from './TextBlock';

interface BlockquoteBlockProps {
    content: string;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
    onPressImage?: (uri: string) => void;
}

const BlockquoteBlock: React.FC<BlockquoteBlockProps> = memo(({
    content,
    sources,
    onPressCitation,
    onPressImage,
}) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';

    const containerStyle = useMemo(
        () => [
            styles.container,
            {
                borderLeftColor: isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(17, 24, 39, 0.28)',
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.035)' : 'rgba(17, 24, 39, 0.03)',
            },
        ],
        [isDark],
    );

    const quoteColor = useMemo(
        () => (isDark ? '#D1D5DB' : colors.secondaryText),
        [colors.secondaryText, isDark],
    );

    return (
        <View style={containerStyle}>
            <TextBlock
                content={content}
                sources={sources}
                onPressCitation={onPressCitation}
                onPressImage={onPressImage}
                textColor={quoteColor}
                italic
            />
        </View>
    );
});

const styles = StyleSheet.create({
    container: {
        borderLeftWidth: 3,
        borderTopRightRadius: 12,
        borderBottomRightRadius: 12,
        paddingLeft: 13,
        paddingRight: 12,
        paddingVertical: 8,
        marginVertical: 6,
    },
});

export default BlockquoteBlock;
