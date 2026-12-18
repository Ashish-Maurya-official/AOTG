import React, { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import { useAppTheme } from '../../theme/useAppTheme';
import { InlineText } from './InlineText';

interface ListBlockProps {
    content: string;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
    onPressImage?: (uri: string) => void;
    textColor?: string;
}

interface ParsedListItem {
    depth: number;
    marker: string;
    body: string;
    isOrdered: boolean;
}

const BULLET_GLYPHS = ['•', '◦', '▪'] as const;

const parseListItems = (raw: string): ParsedListItem[] => {
    const lines = raw.split('\n');
    const items: ParsedListItem[] = [];

    for (const line of lines) {
        if (!line.trim()) continue;
        const bulletMatch = line.match(/^([ \t]*)[-*+]\s+(.*)$/);
        if (bulletMatch) {
            const depth = Math.min(3, Math.floor(bulletMatch[1].replace(/\t/g, '  ').length / 2));
            items.push({
                depth,
                marker: BULLET_GLYPHS[depth % BULLET_GLYPHS.length],
                body: bulletMatch[2],
                isOrdered: false,
            });
            continue;
        }

        const orderedMatch = line.match(/^([ \t]*)(\d+\.)\s+(.*)$/);
        if (orderedMatch) {
            const depth = Math.min(3, Math.floor(orderedMatch[1].replace(/\t/g, '  ').length / 2));
            items.push({
                depth,
                marker: orderedMatch[2],
                body: orderedMatch[3],
                isOrdered: true,
            });
            continue;
        }

        // Indented continuation line appends to previous item
        if (items.length > 0) {
            items[items.length - 1].body = `${items[items.length - 1].body}\n${line.trim()}`;
        }
    }

    return items;
};

const ListBlock: React.FC<ListBlockProps> = memo(({
    content,
    sources,
    onPressCitation,
    onPressImage,
    textColor,
}) => {
    const { colors } = useAppTheme();
    const resolvedColor = textColor ?? colors.text;

    const items = useMemo(() => parseListItems(content), [content]);

    if (items.length === 0) {
        return null;
    }

    return (
        <View style={styles.container}>
            {items.map((item, idx) => (
                <View
                    key={`li-${idx}`}
                    style={[
                        styles.itemRow,
                        item.depth > 0 ? { paddingLeft: item.depth * 16 } : null,
                    ]}>
                    <Text
                        style={[
                            item.isOrdered ? styles.orderedMarker : styles.bulletMarker,
                            { color: colors.secondaryText },
                        ]}>
                        {item.marker}
                    </Text>
                    <Text selectable style={[styles.itemText, { color: resolvedColor }]}>
                        <InlineText
                            text={item.body}
                            sources={sources}
                            onPressCitation={onPressCitation}
                            onPressImage={onPressImage}
                        />
                    </Text>
                </View>
            ))}
        </View>
    );
});

const styles = StyleSheet.create({
    container: {
        flexDirection: 'column',
        gap: 6,
        marginVertical: 2,
    },
    itemRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 8,
    },
    bulletMarker: {
        width: 14,
        fontSize: 16,
        lineHeight: 23,
        textAlign: 'center',
        fontWeight: '600',
    },
    orderedMarker: {
        minWidth: 20,
        fontSize: 14.5,
        lineHeight: 23,
        fontWeight: '600',
    },
    itemText: {
        flex: 1,
        fontSize: 15.5,
        lineHeight: 23,
    },
});

export default ListBlock;
