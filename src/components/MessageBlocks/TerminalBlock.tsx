import React, { memo, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, Platform } from 'react-native';
import BlockHeader from './BlockHeader';
import { useCopiedState } from './useCopiedState';

interface TerminalBlockProps {
    content: string;
    language?: string;
}

const TerminalBlock: React.FC<TerminalBlockProps> = memo(({ content, language }) => {
    const { copied, copy } = useCopiedState();

    const handleCopy = useCallback(() => {
        copy(content);
    }, [content, copy]);

    const label = useMemo(() => (language ? `terminal · ${language}` : 'terminal'), [language]);
    const formattedPrompt = useMemo(() => {
        const trimmed = content.trimStart();
        if (trimmed.startsWith('$ ') || trimmed.startsWith('# ')) {
            return content;
        }
        return `$ ${content}`;
    }, [content]);

    return (
        <View style={styles.container}>
            <BlockHeader
                label={label}
                surface="dark"
                showTrafficLights
                copied={copied}
                onCopy={handleCopy}
            />
            <ScrollView
                horizontal
                nestedScrollEnabled
                showsHorizontalScrollIndicator={true}
                contentContainerStyle={styles.contentContainer}>
                <Text selectable style={styles.codeText}>
                    {formattedPrompt}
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
        borderColor: 'rgba(255, 255, 255, 0.10)',
        backgroundColor: '#14161D',
        overflow: 'hidden',
    },
    contentContainer: {
        padding: 14,
        minWidth: '100%',
    },
    codeText: {
        color: '#D1FAE5',
        fontSize: 13,
        lineHeight: 20,
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
});

export default TerminalBlock;
