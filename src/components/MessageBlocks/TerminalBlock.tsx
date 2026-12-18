import React, { memo, useCallback, useMemo } from 'react';
import { Text, StyleSheet, Platform } from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';
import BlockCardFrame from './BlockCardFrame';
import { useCopiedState } from './useCopiedState';

interface TerminalBlockProps {
    content: string;
    language?: string;
}

const TerminalBlock: React.FC<TerminalBlockProps> = memo(({ content, language }) => {
    const theme = useAppTheme();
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

    const codeTextStyle = useMemo(
        () => [styles.codeText, { color: theme.colors.terminalText }],
        [theme.colors.terminalText],
    );

    return (
        <BlockCardFrame
            label={label}
            showTrafficLights
            copied={copied}
            onCopy={handleCopy}
            containerStyle={styles.container}
            contentContainerStyle={styles.contentContainer}
        >
            <Text selectable style={codeTextStyle}>
                {formattedPrompt}
            </Text>
        </BlockCardFrame>
    );
});

const styles = StyleSheet.create({
    container: {
        borderRadius: 20,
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
