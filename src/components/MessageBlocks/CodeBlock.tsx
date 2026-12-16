import React, { memo, useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Platform } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import BlockHeader from './BlockHeader';
import { useCopiedState } from './useCopiedState';
import HtmlPreviewCard from './HtmlPreviewCard';
import { CodeTokenKind, detectCodeLanguage, getCodePalette, tokenizeCode } from './codeSyntaxHighlighter';

interface CodeBlockProps {
    content: string;
    language?: string;
    title?: string;
}

const LANGUAGE_LABELS: Record<string, string> = {
    js: 'JavaScript',
    javascript: 'JavaScript',
    ts: 'TypeScript',
    typescript: 'TypeScript',
    py: 'Python',
    python: 'Python',
    kt: 'Kotlin',
    rb: 'Ruby',
    rs: 'Rust',
    cpp: 'C++',
    'c++': 'C++',
    cs: 'C#',
    csharp: 'C#',
    objc: 'Objective-C',
    objective_c: 'Objective-C',
    yml: 'YAML',
    md: 'Markdown',
    gql: 'GraphQL',
    graphql: 'GraphQL',
    hs: 'Haskell',
    ex: 'Elixir',
    clj: 'Clojure',
    txt: 'Plain Text',
    plaintext: 'Plain Text',
    text: 'Plain Text',
};

const ACRONYM_LANGS = new Set([
    'sql', 'css', 'html', 'xml', 'jsx', 'tsx', 'php', 'ini', 'toml',
    'yaml', 'json', 'scss', 'less', 'sass', 'wasm', 'cuda', 'glsl',
    'hlsl', 'csv', 'svg', 'asm', 'nasm', 'vhdl',
]);

const getLanguageLabel = (lang: string): string => {
    if (!lang) return 'Code';
    const mapped = LANGUAGE_LABELS[lang];
    if (mapped) return mapped;
    if (ACRONYM_LANGS.has(lang)) {
        return lang.toUpperCase();
    }
    return lang.charAt(0).toUpperCase() + lang.slice(1);
};

const WRAP_TOGGLE_OPTIONS = [
    { key: 'scroll', label: 'Scroll' },
    { key: 'wrap', label: 'Wrap' },
];

const HTML_TOGGLE_OPTIONS = [
    { key: 'preview', label: 'Preview' },
    { key: 'scroll', label: 'Scroll' },
    { key: 'wrap', label: 'Wrap' },
];

const CodeBlock: React.FC<CodeBlockProps> = memo(({ content, language, title }) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';
    const { copied, copy } = useCopiedState();
    const effectiveLanguage = useMemo(() => {
        const trimmed = (language || '').trim().toLowerCase();
        return trimmed || detectCodeLanguage(content);
    }, [content, language]);
    const isHtml = effectiveLanguage === 'html' || effectiveLanguage === 'htm';
    const [viewMode, setViewMode] = useState<'preview' | 'scroll' | 'wrap'>('scroll');

    const handleCopy = useCallback(() => {
        copy(content);
    }, [content, copy]);

    const handleSelectToggle = useCallback((key: string) => {
        if (key === 'preview' && isHtml) {
            setViewMode('preview');
            return;
        }
        setViewMode(key === 'wrap' ? 'wrap' : 'scroll');
    }, [isHtml]);

    const headerLabel = useMemo(() => {
        const langLabel = getLanguageLabel(effectiveLanguage);
        const lineCount = content ? content.split('\n').length : 0;
        const base = title ? `${langLabel} · ${title}` : langLabel;
        return lineCount > 0 ? `${base} · ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}` : base;
    }, [content, effectiveLanguage, title]);

    const { containerStyle, codeTextStyle, tokenStyles } = useMemo(() => {
        const palette = getCodePalette(isDark, colors.text);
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
                { color: palette.plain },
            ],
            tokenStyles: {
                plain: { color: palette.plain },
                comment: { color: palette.comment },
                control: { color: palette.control },
                keyword: { color: palette.keyword },
                constant: { color: palette.constant },
                string: { color: palette.string },
                number: { color: palette.number },
                type: { color: palette.type },
                function: { color: palette.function },
                property: { color: palette.property },
                tag: { color: palette.tag },
                attribute: { color: palette.attribute },
                operator: { color: palette.operator },
            } as Record<CodeTokenKind, { color: string }>,
        };
    }, [colors.text, isDark]);

    const tokens = useMemo(() => tokenizeCode(content, effectiveLanguage), [content, effectiveLanguage]);

    const renderedContent = useMemo(
        () =>
            tokens.length > 0
                ? tokens.map((token, i) =>
                    token.kind === 'plain' ? (
                        token.text
                    ) : (
                        <Text key={i} style={tokenStyles[token.kind]}>
                            {token.text}
                        </Text>
                    ),
                )
                : content,
        [content, tokenStyles, tokens],
    );

    return (
        <View style={containerStyle}>
            <BlockHeader
                label={headerLabel}
                surface={isDark ? 'dark' : 'light'}
                copied={copied}
                onCopy={handleCopy}
                toggleOptions={isHtml ? HTML_TOGGLE_OPTIONS : WRAP_TOGGLE_OPTIONS}
                selectedToggle={viewMode}
                onSelectToggle={handleSelectToggle}
            />
            {viewMode === 'preview' && isHtml ? (
                <HtmlPreviewCard html={content} isDark={isDark} textColor={colors.text} />
            ) : viewMode === 'scroll' ? (
                <ScrollView
                    horizontal
                    nestedScrollEnabled
                    showsHorizontalScrollIndicator={true}
                    contentContainerStyle={styles.scrollContent}>
                    <Text selectable style={codeTextStyle}>
                        {renderedContent}
                    </Text>
                </ScrollView>
            ) : (
                <View style={styles.wrapContent}>
                    <Text selectable style={codeTextStyle}>
                        {renderedContent}
                    </Text>
                </View>
            )}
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
        padding: 14,
        minWidth: '100%',
    },
    wrapContent: {
        padding: 14,
    },
    codeText: {
        fontSize: 13,
        lineHeight: 20,
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
});

export default CodeBlock;
