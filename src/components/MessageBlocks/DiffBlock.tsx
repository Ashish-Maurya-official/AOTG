import React, { memo, useCallback, useMemo } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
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
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';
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

    const palette = useMemo(
        () => ({
            containerStyle: [
                styles.container,
                {
                    backgroundColor: isDark ? '#14161D' : '#FFFFFF',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(17, 24, 39, 0.10)',
                },
            ],
            addRow: { backgroundColor: isDark ? 'rgba(48, 209, 88, 0.14)' : 'rgba(22, 163, 74, 0.10)' },
            removeRow: { backgroundColor: isDark ? 'rgba(255, 69, 58, 0.15)' : 'rgba(220, 38, 38, 0.09)' },
            hunkRow: { backgroundColor: isDark ? 'rgba(147, 197, 253, 0.08)' : 'rgba(37, 99, 235, 0.07)' },
            lineColor: { color: isDark ? '#D1D5DB' : colors.text },
            addText: { color: isDark ? '#86EFAC' : '#166534' },
            removeText: { color: isDark ? '#FCA5A5' : '#991B1B' },
            hunkText: { color: isDark ? '#93C5FD' : '#1D4ED8' },
        }),
        [colors.text, isDark],
    );

    return (
        <View style={palette.containerStyle}>
            <BlockHeader
                label={headerLabel}
                surface={isDark ? 'dark' : 'light'}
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
                                line.kind === 'add' ? palette.addRow : null,
                                line.kind === 'remove' ? palette.removeRow : null,
                                line.kind === 'hunk' ? palette.hunkRow : null,
                            ]}>
                            <Text
                                selectable
                                style={[
                                    styles.lineText,
                                    palette.lineColor,
                                    line.kind === 'add' ? palette.addText : null,
                                    line.kind === 'remove' ? palette.removeText : null,
                                    line.kind === 'hunk' ? palette.hunkText : null,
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
    lineText: {
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
        fontSize: 12.5,
        lineHeight: 18,
    },
});

export default DiffBlock;
