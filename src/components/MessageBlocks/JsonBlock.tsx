import React, { memo, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView, Platform } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import BlockHeader from './BlockHeader';
import { useCopiedState } from './useCopiedState';

interface JsonBlockProps {
    content: string;
}

type TokenType = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punctuation';

interface JsonToken {
    type: TokenType;
    value: string;
}

const DARK_TOKEN_COLORS: Record<TokenType, string> = {
    key: '#9CDCFE',
    string: '#CE9178',
    number: '#B5CEA8',
    boolean: '#569CD6',
    null: '#569CD6',
    punctuation: '#D4D4D4',
};

const LIGHT_TOKEN_COLORS: Record<TokenType, string> = {
    key: '#0451A5',
    string: '#A31515',
    number: '#098658',
    boolean: '#0550AE',
    null: '#0550AE',
    punctuation: '#1F2937',
};

const tokenizeJson = (json: string): JsonToken[] => {
    const tokens: JsonToken[] = [];
    const regex = /("(?:\\.|[^"\\])*"\s*(?=:))|(:\s*)|("(?:\\.|[^"\\])*")|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(\btrue\b|\bfalse\b)|(\bnull\b)|([[\]{}.,])|(\s+)/g;

    let match: RegExpExecArray | null;
    while ((match = regex.exec(json)) !== null) {
        const [, key, colon, str, num, bool, nul, punct, space] = match;
        if (key) {
            tokens.push({ type: 'key', value: key.replace(/\s*$/, '') });
        } else if (colon) {
            tokens.push({ type: 'punctuation', value: colon });
        } else if (str) {
            tokens.push({ type: 'string', value: str });
        } else if (num) {
            tokens.push({ type: 'number', value: num });
        } else if (bool) {
            tokens.push({ type: 'boolean', value: bool });
        } else if (nul) {
            tokens.push({ type: 'null', value: nul });
        } else if (punct) {
            tokens.push({ type: 'punctuation', value: punct });
        } else if (space) {
            tokens.push({ type: 'punctuation', value: space });
        }
    }

    return tokens;
};

const JsonBlock: React.FC<JsonBlockProps> = memo(({ content }) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';
    const { copied, copy } = useCopiedState();

    const { formatted, tokens, label } = useMemo(() => {
        let pretty: string;
        let nextLabel = 'json';
        try {
            const parsed = JSON.parse(content);
            pretty = JSON.stringify(parsed, null, 2);
            if (Array.isArray(parsed)) {
                nextLabel = `json · ${parsed.length} ${parsed.length === 1 ? 'item' : 'items'}`;
            } else if (typeof parsed === 'object' && parsed !== null) {
                const count = Object.keys(parsed).length;
                nextLabel = `json · ${count} ${count === 1 ? 'key' : 'keys'}`;
            }
        } catch {
            pretty = content;
        }
        return { formatted: pretty, tokens: tokenizeJson(pretty), label: nextLabel };
    }, [content]);

    const handleCopy = useCallback(() => {
        copy(formatted);
    }, [copy, formatted]);

    const { containerStyle, codeTextStyle, tokenStyles } = useMemo(() => {
        const palette = isDark ? DARK_TOKEN_COLORS : LIGHT_TOKEN_COLORS;
        return {
            containerStyle: [
                styles.container,
                {
                    backgroundColor: isDark ? '#14161D' : '#FFFFFF',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(17, 24, 39, 0.10)',
                },
            ],
            codeTextStyle: [
                styles.codeText,
                { color: isDark ? '#E5E7EB' : colors.text },
            ],
            tokenStyles: {
                key: { color: palette.key },
                string: { color: palette.string },
                number: { color: palette.number },
                boolean: { color: palette.boolean },
                null: { color: palette.null },
                punctuation: { color: palette.punctuation },
            } as Record<TokenType, { color: string }>,
        };
    }, [colors.text, isDark]);

    return (
        <View style={containerStyle}>
            <BlockHeader
                label={label}
                surface={isDark ? 'dark' : 'light'}
                copied={copied}
                onCopy={handleCopy}
            />
            <ScrollView
                horizontal
                nestedScrollEnabled
                showsHorizontalScrollIndicator={true}
                contentContainerStyle={styles.contentContainer}>
                <Text selectable style={codeTextStyle}>
                    {tokens.length > 0 ? (
                        tokens.map((token, i) => (
                            <Text key={i} style={tokenStyles[token.type]}>
                                {token.value}
                            </Text>
                        ))
                    ) : (
                        formatted
                    )}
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

export default JsonBlock;
