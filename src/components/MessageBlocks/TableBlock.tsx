import React, { memo, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import { useAppTheme } from '../../theme/useAppTheme';
import {
    markdownToPlainText,
    normalizeBreakTagsOutsideCode,
    splitTableRow,
} from '../../utils/codeFenceAndBreak';
import BlockCardFrame from './BlockCardFrame';
import { type HeaderToggleOption } from './BlockHeader';
import { InlineText } from './InlineText';
import { useCopiedState } from './useCopiedState';

export type CellAlignment = 'left' | 'center' | 'right';

export interface StructuredTableCardProps {
    headers: string[];
    rows: string[][];
    alignments?: CellAlignment[];
    titleLabel: string;
    copyPayload: string;
    copyLabel?: string;
    plainCells?: boolean;
    rawContent?: string;
    toggleOptions?: Array<HeaderToggleOption<string>>;
    selectedToggle?: string;
    onSelectToggle?: (key: string) => void;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
    onPressImage?: (uri: string) => void;
}

const stripMarkdownForWidth = (raw: string): number => {
    const withLineBreaks = normalizeBreakTagsOutsideCode(raw, '\n');
    const longestLine = withLineBreaks
        .split('\n')
        .reduce((max, line) => Math.max(max, markdownToPlainText(line).length), 0);
    return longestLine;
};

const escapeCsvField = (cell: string): string => {
    const clean = normalizeBreakTagsOutsideCode(cell, ' ').trim();
    if (/[",\n]/.test(clean)) {
        return `"${clean.replace(/"/g, '""')}"`;
    }
    return clean;
};

const parseAlignment = (delimiterCell: string): CellAlignment => {
    const trimmed = delimiterCell.trim();
    const startsColon = trimmed.startsWith(':');
    const endsColon = trimmed.endsWith(':');
    if (startsColon && endsColon) return 'center';
    if (endsColon) return 'right';
    return 'left';
};

const ALIGN_STYLES = {
    left: { textAlign: 'left' as const },
    center: { textAlign: 'center' as const },
    right: { textAlign: 'right' as const },
};

export const StructuredTableCard: React.FC<StructuredTableCardProps> = memo(({
    headers,
    rows,
    alignments,
    titleLabel,
    copyPayload,
    copyLabel = 'Copy CSV',
    plainCells = false,
    rawContent,
    toggleOptions,
    selectedToggle,
    onSelectToggle,
    sources,
    onPressCitation,
    onPressImage,
}) => {
    const theme = useAppTheme();
    const { copied, copy } = useCopiedState();

    const handleCopy = useCallback(() => {
        copy(copyPayload);
    }, [copy, copyPayload]);

    const colWidths = useMemo(
        () =>
            headers.map((headerCell, colIdx) => {
                let maxLen = plainCells
                    ? headerCell.length
                    : stripMarkdownForWidth(headerCell);
                for (const row of rows) {
                    const cell = row[colIdx] || '';
                    const len = plainCells ? cell.length : stripMarkdownForWidth(cell);
                    if (len > maxLen) maxLen = len;
                }
                return Math.max(76, Math.min(maxLen * 8.2 + 28, 280));
            }),
        [headers, plainCells, rows],
    );

    const palette = useMemo(
        () => ({
            cardBg: theme.isDark ? '#1B1D24' : theme.colors.surfaceSolid,
            headerRowBg: theme.colors.surfaceTableRow,
            zebraRowBg: theme.colors.surfaceTableZebra,
            rowDivider: theme.colors.divider,
            headerText: theme.colors.codeHeaderText,
            rawBg: theme.isDark ? theme.colors.surfaceSolid : theme.colors.background,
        }),
        [theme.colors, theme.isDark],
    );

    const showRaw = selectedToggle === 'raw' && typeof rawContent === 'string';

    return (
        <BlockCardFrame
            label={titleLabel}
            copied={copied}
            onCopy={handleCopy}
            copyLabel={copyLabel}
            toggleOptions={toggleOptions}
            selectedToggle={selectedToggle}
            onSelectToggle={onSelectToggle}
            backgroundColor={palette.cardBg}
            containerStyle={styles.wrapper}
            contentContainerStyle={
                showRaw
                    ? [styles.rawContainer, { backgroundColor: palette.rawBg }]
                    : styles.tableScrollContent
            }
        >
            {showRaw ? (
                <Text selectable style={[styles.rawText, { color: theme.colors.text }]}>
                    {rawContent}
                </Text>
            ) : (
                <View style={styles.tableContainer}>
                        <View
                            style={[
                                styles.row,
                                styles.headerRowBottom,
                                {
                                    backgroundColor: palette.headerRowBg,
                                    borderBottomColor: palette.rowDivider,
                                },
                            ]}>
                            {headers.map((cell, colIndex) => {
                                const alignStyle = ALIGN_STYLES[alignments?.[colIndex] || 'left'];
                                return (
                                    <View
                                        key={`header-${colIndex}`}
                                        style={[
                                            styles.cell,
                                            { width: colWidths[colIndex] },
                                            colIndex < headers.length - 1
                                                ? { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: palette.rowDivider }
                                                : null,
                                        ]}>
                                        <Text
                                            selectable
                                            style={[styles.headerText, alignStyle, { color: palette.headerText }]}>
                                            {plainCells ? (
                                                cell
                                            ) : (
                                                <InlineText
                                                    text={cell}
                                                    sources={sources}
                                                    onPressCitation={onPressCitation}
                                                    onPressImage={onPressImage}
                                                />
                                            )}
                                        </Text>
                                    </View>
                                );
                            })}
                        </View>

                        {rows.map((row, rowIndex) => (
                            <View
                                key={`row-${rowIndex}`}
                                style={[
                                    styles.row,
                                    rowIndex % 2 === 1 ? { backgroundColor: palette.zebraRowBg } : null,
                                    rowIndex < rows.length - 1
                                        ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.rowDivider }
                                        : null,
                                ]}>
                                {headers.map((_, cellIndex) => {
                                    const cellText = row[cellIndex] ?? '';
                                    const alignStyle = ALIGN_STYLES[alignments?.[cellIndex] || 'left'];
                                    return (
                                        <View
                                            key={`cell-${rowIndex}-${cellIndex}`}
                                            style={[
                                                styles.cell,
                                                { width: colWidths[cellIndex] },
                                                cellIndex < headers.length - 1
                                                    ? { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: palette.rowDivider }
                                                    : null,
                                            ]}>
                                            <Text selectable style={[styles.cellText, alignStyle, { color: theme.colors.text }]}>
                                                {plainCells ? (
                                                    cellText
                                                ) : (
                                                    <InlineText
                                                        text={cellText}
                                                        sources={sources}
                                                        onPressCitation={onPressCitation}
                                                        onPressImage={onPressImage}
                                                    />
                                                )}
                                            </Text>
                                        </View>
                                    );
                                })}
                            </View>
                        ))}
                </View>
            )}
        </BlockCardFrame>
    );
});

interface TableBlockProps {
    content: string;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
    onPressImage?: (uri: string) => void;
}

const TableBlock: React.FC<TableBlockProps> = memo(({
    content,
    sources,
    onPressCitation,
    onPressImage,
}) => {
    const parsed = useMemo(() => {
        const lines = content
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);

        const rawRows = lines.map(splitTableRow);

        let detectedAlignments: CellAlignment[] = [];
        const dataRows: string[][] = [];

        for (let rowIdx = 0; rowIdx < rawRows.length; rowIdx++) {
            const row = rawRows[rowIdx];
            const isSeparator =
                rowIdx === 1 &&
                row.length > 0 &&
                row.every((cell) => /^:?-{1,}:?$/.test(cell.replace(/\s+/g, '')));
            if (isSeparator) {
                if (detectedAlignments.length === 0) {
                    detectedAlignments = row.map(parseAlignment);
                }
                continue;
            }
            if (row.length > 0) {
                dataRows.push(row);
            }
        }

        if (dataRows.length === 0) {
            return null;
        }

        const headers = dataRows[0];
        const body = dataRows.slice(1);
        const csvLines = [headers, ...body].map((row) => row.map(escapeCsvField).join(','));

        return {
            headers,
            body,
            alignments: detectedAlignments,
            csvPayload: csvLines.join('\n'),
        };
    }, [content]);

    if (!parsed) {
        return null;
    }

    const rowWord = parsed.body.length === 1 ? 'row' : 'rows';

    return (
        <StructuredTableCard
            headers={parsed.headers}
            rows={parsed.body}
            alignments={parsed.alignments}
            titleLabel={`Table · ${parsed.body.length} ${rowWord}`}
            copyPayload={parsed.csvPayload}
            copyLabel="Copy CSV"
            sources={sources}
            onPressCitation={onPressCitation}
            onPressImage={onPressImage}
        />
    );
});

const styles = StyleSheet.create({
    wrapper: {
        borderRadius: 20,
    },
    tableScrollContent: {
        minWidth: '100%',
    },
    tableContainer: {
        flexDirection: 'column',
        minWidth: '100%',
    },
    row: {
        flexDirection: 'row',
    },
    headerRowBottom: {
        borderBottomWidth: 1,
    },
    cell: {
        paddingVertical: 10,
        paddingHorizontal: 13,
        justifyContent: 'center',
    },
    headerText: {
        fontWeight: '700',
        fontSize: 12.5,
        letterSpacing: 0.2,
    },
    cellText: {
        fontSize: 13.5,
        lineHeight: 19,
    },
    rawContainer: {
        padding: 14,
        minWidth: '100%',
    },
    rawText: {
        fontSize: 12.5,
        lineHeight: 19,
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
});

export default TableBlock;
