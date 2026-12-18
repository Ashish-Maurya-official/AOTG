import React, { memo, useCallback, useMemo } from 'react';
import { Text, StyleSheet, Platform } from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';
import BlockCardFrame from './BlockCardFrame';
import { useCopiedState } from './useCopiedState';

interface JsonBlockProps {
    content: string;
}

type TokenType = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punctuation';

interface JsonToken {
    type: TokenType;
    value: string;
}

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
    const theme = useAppTheme();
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

    const { codeTextStyle, tokenStyles } = useMemo(() => {
        const { syntax } = theme.colors;
        const boolColor = theme.isDark ? syntax.tag : '#0550AE';
        return {
            codeTextStyle: [
                styles.codeText,
                { color: theme.isDark ? syntax.plain : theme.colors.text },
            ],
            tokenStyles: {
                key: { color: syntax.property },
                string: { color: syntax.string },
                number: { color: syntax.number },
                boolean: { color: boolColor },
                null: { color: boolColor },
                punctuation: { color: theme.isDark ? syntax.punctuation : '#1F2937' },
            } as Record<TokenType, { color: string }>,
        };
    }, [theme.colors, theme.isDark]);

    return (
        <BlockCardFrame
            label={label}
            copied={copied}
            onCopy={handleCopy}
            containerStyle={styles.container}
            contentContainerStyle={styles.contentContainer}
        >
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

export default JsonBlock;
