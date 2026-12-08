import React, { memo, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, Platform } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import BlockHeader from './BlockHeader';
import { useCopiedState } from './useCopiedState';

interface TerminalBlockProps {
    content: string;
    language?: string;
}

const TerminalBlock: React.FC<TerminalBlockProps> = memo(({ content, language }) => {
    const { mode } = useTheme();
    const isDark = mode === 'dark';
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

    const { containerStyle, codeTextStyle } = useMemo(
        () => ({
            containerStyle: [
                styles.container,
                {
                    backgroundColor: isDark ? '#14161D' : '#FFFFFF',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(17, 24, 39, 0.10)',
                },
            ],
            codeTextStyle: [
                styles.codeText,
                { color: isDark ? '#D1FAE5' : '#065F46' },
            ],
        }),
        [isDark],
    );

    return (
        <View style={containerStyle}>
            <BlockHeader
                label={label}
                surface={isDark ? 'dark' : 'light'}
                showTrafficLights
                copied={copied}
                onCopy={handleCopy}
            />
            <ScrollView
                horizontal
                nestedScrollEnabled
                showsHorizontalScrollIndicator={true}
                contentContainerStyle={styles.contentContainer}>
                <Text selectable style={codeTextStyle}>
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
        overflow: 'hidden',
    },
    contentContainer: {
        padding: 14,
        minWidth: '100%',
    },
    codeText: {
        fontSize: 13,
        lineHeight: 20,
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
});

export default TerminalBlock;
