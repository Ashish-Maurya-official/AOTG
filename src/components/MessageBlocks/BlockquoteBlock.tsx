import React, { memo, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import { useAppTheme } from '../../theme/useAppTheme';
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
    const { colors } = useAppTheme();

    const containerStyle = useMemo(
        () => [
            styles.container,
            {
                borderLeftColor: colors.blockquoteBorder,
                backgroundColor: colors.blockquoteBg,
            },
        ],
        [colors.blockquoteBg, colors.blockquoteBorder],
    );

    return (
        <View style={containerStyle}>
            <TextBlock
                content={content}
                sources={sources}
                onPressCitation={onPressCitation}
                onPressImage={onPressImage}
                textColor={colors.blockquoteText}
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
