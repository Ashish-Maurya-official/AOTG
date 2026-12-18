import React, { memo, useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import { useAppTheme } from '../../theme/useAppTheme';
import { InlineText } from './InlineText';

export interface TextBlockProps {
    content: string;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
    onPressImage?: (uri: string) => void;
    textColor?: string;
    italic?: boolean;
}

type ParsedTextSegment =
    | { type: 'heading'; level: number; text: string }
    | { type: 'paragraph'; text: string };

const parseEditorialSegments = (raw: string): ParsedTextSegment[] => {
    const lines = raw.split('\n');
    const segments: ParsedTextSegment[] = [];
    let paragraphLines: string[] = [];

    const flushParagraph = () => {
        if (paragraphLines.length === 0) return;
        const joined = paragraphLines.join('\n').trim();
        if (joined.length > 0) {
            segments.push({ type: 'paragraph', text: joined });
        }
        paragraphLines = [];
    };

    for (const line of lines) {
        if (line.trim() === '') {
            flushParagraph();
            continue;
        }
        const headingMatch = line.match(/^(#{1,6})\s+(.*)/);
        if (headingMatch) {
            flushParagraph();
            segments.push({
                type: 'heading',
                level: headingMatch[1].length,
                text: headingMatch[2].trim(),
            });
            continue;
        }
        paragraphLines.push(line);
    }

    flushParagraph();
    return segments;
};

const getHeadingStyle = (level: number) => {
    if (level === 1) return styles.h1;
    if (level === 2) return styles.h2;
    if (level === 3) return styles.h3;
    return styles.h4;
};

const TextBlock: React.FC<TextBlockProps> = memo(({
    content,
    sources,
    onPressCitation,
    onPressImage,
    textColor,
    italic = false,
}) => {
    const { colors } = useAppTheme();
    const resolvedColor = textColor ?? colors.text;

    const segments = useMemo(() => parseEditorialSegments(content), [content]);

    if (segments.length === 0) {
        return null;
    }

    return (
        <View style={styles.container}>
            {segments.map((seg, idx) => {
                if (seg.type === 'heading') {
                    return (
                        <Text
                            key={`h-${idx}`}
                            selectable
                            style={[
                                getHeadingStyle(seg.level),
                                idx === 0 ? styles.firstHeading : null,
                                { color: resolvedColor },
                            ]}>
                            <InlineText
                                text={seg.text}
                                sources={sources}
                                onPressCitation={onPressCitation}
                                onPressImage={onPressImage}
                            />
                        </Text>
                    );
                }

                return (
                    <Text
                        key={`p-${idx}`}
                        selectable
                        style={[
                            styles.paragraph,
                            italic ? styles.italic : null,
                            { color: resolvedColor },
                        ]}>
                        <InlineText
                            text={seg.text}
                            sources={sources}
                            onPressCitation={onPressCitation}
                            onPressImage={onPressImage}
                        />
                    </Text>
                );
            })}
        </View>
    );
});

const styles = StyleSheet.create({
    container: {
        flexDirection: 'column',
        gap: 8,
    },
    firstHeading: {
        marginTop: 0,
    },
    h1: {
        fontSize: 22,
        lineHeight: 28,
        fontWeight: '700',
        letterSpacing: -0.2,
        marginTop: 6,
    },
    h2: {
        fontSize: 19,
        lineHeight: 25,
        fontWeight: '700',
        letterSpacing: -0.1,
        marginTop: 5,
    },
    h3: {
        fontSize: 17,
        lineHeight: 23,
        fontWeight: '700',
        marginTop: 3,
    },
    h4: {
        fontSize: 15.5,
        lineHeight: 22,
        fontWeight: '700',
        marginTop: 2,
    },
    paragraph: {
        fontSize: 15.5,
        lineHeight: 23,
    },
    italic: {
        fontStyle: 'italic',
    },
});

export default TextBlock;
