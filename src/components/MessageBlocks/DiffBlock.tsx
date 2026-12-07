import React, { memo, useCallback, useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import BlockHeader from './BlockHeader';
import { useCopiedState } from './useCopiedState';

interface DiffBlockProps {
    content: string;
    language?: string;
    title?: string;
}

type DiffLineKind = 'add' | 'remove' | 'hunk' | 'context';

interface ParsedDiffLine {
    kind: DiffLineKind;
    text: string;
}

const classifyDiffLine = (line: string): DiffLineKind => {
    if (
        line.startsWith('@@') ||
        line.startsWith('diff ') ||
        line.startsWith('+++') ||
        line.startsWith('---') ||
        line.startsWith('index ')
    ) {
        return 'hunk';
    }
    if (line.startsWith('+')) return 'add';
    if (line.startsWith('-')) return 'remove';
    return 'context';
};

const DiffBlock: React.FC<DiffBlockProps> = memo(({ content, language, title }) => {
    const { copied, copy } = useCopiedState();

    const handleCopy = useCallback(() => {
        copy(content);
    }, [content, copy]);

    const lines = useMemo<ParsedDiffLine[]>(
        () =>
            content.split('\n').map((line) => ({
                kind: classifyDiffLine(line),
                text: line || ' ',
            })),
        [content],
    );

    const headerLabel = useMemo(() => {
        const base = language === 'patch' ? 'patch' : 'diff';
        return title ? `${base} · ${title}` : base;
    }, [language, title]);

    return (
        <View style={styles.container}>
            <BlockHeader
                label={headerLabel}
                surface="dark"
                copied={copied}
                onCopy={handleCopy}
            />
            <ScrollView
                horizontal
                nestedScrollEnabled
                showsHorizontalScrollIndicator
                contentContainerStyle={styles.scrollContent}>
                <View style={styles.linesColumn}>
                    {lines.map((line, idx) => (
                        <View
                            key={`diff-${idx}`}
                            style={[
                                styles.lineRow,
                                line.kind === 'add' ? styles.addRow : null,
                                line.kind === 'remove' ? styles.removeRow : null,
                                line.kind === 'hunk' ? styles.hunkRow : null,
                            ]}>
                            <Text
                                selectable
                                style={[
                                    styles.lineText,
                                    line.kind === 'add' ? styles.addText : null,
                                    line.kind === 'remove' ? styles.removeText : null,
                                    line.kind === 'hunk' ? styles.hunkText : null,
                                ]}>
                                {line.text}
                            </Text>
                        </View>
                    ))}
                </View>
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
    scrollContent: {
        paddingVertical: 10,
        paddingHorizontal: 10,
        minWidth: '100%',
    },
    linesColumn: {
        flexDirection: 'column',
        gap: 3,
        minWidth: '100%',
    },
    lineRow: {
        paddingHorizontal: 10,
        paddingVertical: 3,
        borderRadius: 8,
    },
    addRow: {
        backgroundColor: 'rgba(48, 209, 88, 0.14)',
    },
    removeRow: {
        backgroundColor: 'rgba(255, 69, 58, 0.15)',
    },
    hunkRow: {
        backgroundColor: 'rgba(147, 197, 253, 0.08)',
    },
    lineText: {
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
        fontSize: 12.5,
        lineHeight: 18,
        color: '#D1D5DB',
    },
    addText: {
        color: '#86EFAC',
    },
    removeText: {
        color: '#FCA5A5',
    },
    hunkText: {
        color: '#93C5FD',
    },
});

export default DiffBlock;
