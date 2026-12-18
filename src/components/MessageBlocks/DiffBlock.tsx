import React, { memo, useCallback, useMemo } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';
import BlockCardFrame from './BlockCardFrame';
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
    const theme = useAppTheme();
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

    const palette = useMemo(() => {
        const { diff } = theme.colors;
        return {
            addRow: { backgroundColor: diff.addBg },
            removeRow: { backgroundColor: diff.removeBg },
            hunkRow: { backgroundColor: diff.hunkBg },
            lineColor: { color: theme.isDark ? diff.contextText : theme.colors.text },
            addText: { color: diff.addText },
            removeText: { color: diff.removeText },
            hunkText: { color: diff.hunkText },
        };
    }, [theme.colors, theme.isDark]);

    return (
        <BlockCardFrame
            label={headerLabel}
            copied={copied}
            onCopy={handleCopy}
            containerStyle={styles.container}
            contentContainerStyle={styles.scrollContent}
        >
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
        </BlockCardFrame>
    );
});

const styles = StyleSheet.create({
    container: {
        borderRadius: 20,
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
