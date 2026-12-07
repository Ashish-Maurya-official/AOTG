import React, { memo, useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Platform } from 'react-native';
import BlockHeader from './BlockHeader';
import { useCopiedState } from './useCopiedState';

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

const CodeBlock: React.FC<CodeBlockProps> = memo(({ content, language, title }) => {
    const { copied, copy } = useCopiedState();
    const [viewMode, setViewMode] = useState<'scroll' | 'wrap'>('scroll');

    const handleCopy = useCallback(() => {
        copy(content);
    }, [content, copy]);

    const handleSelectToggle = useCallback((key: string) => {
        setViewMode(key === 'wrap' ? 'wrap' : 'scroll');
    }, []);

    const headerLabel = useMemo(() => {
        const langLabel = getLanguageLabel(language || '');
        const lineCount = content ? content.split('\n').length : 0;
        const base = title ? `${langLabel} · ${title}` : langLabel;
        return lineCount > 0 ? `${base} · ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}` : base;
    }, [content, language, title]);

    return (
        <View style={styles.container}>
            <BlockHeader
                label={headerLabel}
                surface="dark"
                copied={copied}
                onCopy={handleCopy}
                toggleOptions={WRAP_TOGGLE_OPTIONS}
                selectedToggle={viewMode}
                onSelectToggle={handleSelectToggle}
            />
            {viewMode === 'scroll' ? (
                <ScrollView
                    horizontal
                    nestedScrollEnabled
                    showsHorizontalScrollIndicator={true}
                    contentContainerStyle={styles.scrollContent}>
                    <Text selectable style={styles.codeText}>
                        {content}
                    </Text>
                </ScrollView>
            ) : (
                <View style={styles.wrapContent}>
                    <Text selectable style={styles.codeText}>
                        {content}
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
        borderColor: 'rgba(255, 255, 255, 0.10)',
        backgroundColor: '#14161D',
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
        color: '#E5E7EB',
        fontSize: 13,
        lineHeight: 20,
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
});

export default CodeBlock;
