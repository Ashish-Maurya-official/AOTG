import React from 'react';
import { View, StyleSheet } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import { useTheme } from '../../theme/ThemeProvider';
import TextBlock from './TextBlock';

interface BlockquoteBlockProps {
    content: string;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
}

const BlockquoteBlock: React.FC<BlockquoteBlockProps> = ({ content, sources, onPressCitation }) => {
    const { colors } = useTheme();

    return (
        <View style={[styles.container, { borderLeftColor: colors.primary || '#10A37F' }]}>
            <TextBlock content={content} sources={sources} onPressCitation={onPressCitation} />
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        borderLeftWidth: 3,
        paddingLeft: 12,
        marginVertical: 4,
        opacity: 0.9,
    },
});

export default BlockquoteBlock;
