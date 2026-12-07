import React, { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { EvidenceSource } from '../../agentCore/types';
import { useTheme } from '../../theme/ThemeProvider';
import { InlineText } from './InlineText';

interface TaskListBlockProps {
    content: string;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
    onPressImage?: (uri: string) => void;
}

interface ParsedTaskItem {
    checked: boolean;
    depth: number;
    text: string;
}

const parseTaskItems = (raw: string): ParsedTaskItem[] => {
    const lines = raw.split('\n');
    const items: ParsedTaskItem[] = [];
    for (const line of lines) {
        const match = line.match(/^([ \t]*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
        if (!match) continue;
        const depth = Math.min(3, Math.floor(match[1].replace(/\t/g, '  ').length / 2));
        items.push({
            depth,
            checked: match[2].toLowerCase() === 'x',
            text: match[3].trim(),
        });
    }
    return items;
};

const TaskListBlock: React.FC<TaskListBlockProps> = memo(({
    content,
    sources,
    onPressCitation,
    onPressImage,
}) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';

    const items = useMemo(() => parseTaskItems(content), [content]);

    const palette = useMemo(
        () => ({
            checkedBg: isDark ? '#FFFFFF' : '#111827',
            checkedIcon: isDark ? '#090A0D' : '#FFFFFF',
            uncheckedBorder: isDark ? 'rgba(255, 255, 255, 0.34)' : 'rgba(17, 24, 39, 0.30)',
        }),
        [isDark],
    );

    if (items.length === 0) {
        return null;
    }

    return (
        <View style={styles.container}>
            {items.map((item, idx) => (
                <View
                    key={`task-${idx}`}
                    style={[
                        styles.row,
                        item.depth > 0 ? { paddingLeft: item.depth * 18 } : null,
                    ]}>
                    {item.checked ? (
                        <View style={[styles.checkboxChecked, { backgroundColor: palette.checkedBg }]}>
                            <Svg width={11} height={11} viewBox="0 0 24 24" fill="none">
                                <Path
                                    d="M5 12.5 9.5 17 19 7.5"
                                    stroke={palette.checkedIcon}
                                    strokeWidth={3}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                />
                            </Svg>
                        </View>
                    ) : (
                        <View
                            style={[
                                styles.checkboxUnchecked,
                                { borderColor: palette.uncheckedBorder },
                            ]}
                        />
                    )}
                    <Text
                        selectable
                        style={[
                            styles.itemText,
                            { color: item.checked ? colors.text : colors.secondaryText },
                        ]}>
                        <InlineText
                            text={item.text}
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
        gap: 9,
        marginVertical: 4,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
    },
    checkboxChecked: {
        width: 18,
        height: 18,
        borderRadius: 6,
        marginTop: 2.5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    checkboxUnchecked: {
        width: 18,
        height: 18,
        borderRadius: 6,
        borderWidth: 1.5,
        marginTop: 2.5,
    },
    itemText: {
        flex: 1,
        fontSize: 15.5,
        lineHeight: 23,
    },
});

export default TaskListBlock;
