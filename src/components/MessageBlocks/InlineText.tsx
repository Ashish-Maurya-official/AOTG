import React, { useCallback } from 'react';
import { Text, StyleSheet, Linking, Platform } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import { useTheme } from '../../theme/ThemeProvider';

const formatMathText = (content: string): string => {
    return content
        .replace(/\\rightarrow/g, '→')
        .replace(/\\leftarrow/g, '←')
        .replace(/\\le(q)?\b/g, '≤')
        .replace(/\\ge(q)?\b/g, '≥')
        .replace(/\\ne(q)?\b/g, '≠')
        .replace(/\\approx/g, '≈')
        .replace(/\\times/g, '×')
        .replace(/\\cdot/g, '·')
        .replace(/\\pm/g, '±')
        .replace(/\\infty/g, '∞')
        .replace(/\\sqrt/g, '√')
        .replace(/\\(log|ln|max|min|sin|cos|tan)\b/g, '$1');
};

export interface InlineTextProps {
    text: string;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
}

export const InlineText = ({ text, sources, onPressCitation }: InlineTextProps) => {
    const { colors, mode } = useTheme();

    // Warm yellowish / amber color for formulas, identical to GPT / Gemini math highlighting
    const formulaColor = mode === 'dark' ? '#FBBF24' : '#D97706';
    const linkColor = mode === 'dark' ? '#58A6FF' : '#0969DA';
    const citationBg = mode === 'dark' ? 'rgba(16, 163, 127, 0.22)' : 'rgba(16, 163, 127, 0.14)';
    const citationBadgeStyle = React.useMemo(
        () => [styles.citationBadge, { backgroundColor: citationBg, color: colors.primary }],
        [citationBg, colors.primary]
    );

    const handleOpenUrl = useCallback((rawUrl: string) => {
        let url = rawUrl.trim();
        // Ensure scheme is present so Android can resolve browser activity
        if (!/^https?:\/\//i.test(url) && !/^(mailto|tel):/i.test(url)) {
            url = `https://${url}`;
        }
        Linking.openURL(url).catch((err) => {
            console.warn('[InlineText] Failed to open URL:', url, err);
        });
    }, []);

    const renderCitationAwareSegment = (segment: string, keyPrefix: string | number) => {
        const cleanSegment = segment.replace(/\\rightarrow/g, '→').replace(/\\leftarrow/g, '←');
        if (!sources?.length) {
            return <Text key={keyPrefix}>{cleanSegment}</Text>;
        }
        const citationParts = cleanSegment.split(/(\[\d+(?:\s*,\s*\d+)*\])/g);
        if (citationParts.length === 1) {
            return <Text key={keyPrefix}>{cleanSegment}</Text>;
        }
        return (
            <Text key={keyPrefix}>
                {citationParts.map((subPart, subIdx) => {
                    const groupMatch = subPart.match(/^\[(\d+(?:\s*,\s*\d+)*)\]$/);
                    if (!groupMatch) {
                        return <Text key={`${keyPrefix}-${subIdx}`}>{subPart}</Text>;
                    }
                    const nums = groupMatch[1].split(',').map(n => parseInt(n.trim(), 10));
                    if (nums.some(n => !Number.isInteger(n) || n < 1 || n > sources.length)) {
                        return <Text key={`${keyPrefix}-${subIdx}`}>{subPart}</Text>;
                    }
                    return (
                        <Text key={`${keyPrefix}-${subIdx}`}>
                            {nums.map((num, nIdx) => (
                                <React.Fragment key={`${keyPrefix}-${subIdx}-${num}`}>
                                    {nIdx > 0 ? ' ' : ''}
                                    <Text
                                        onPress={() => {
                                            const source = sources[num - 1];
                                            if (source) onPressCitation?.(num, source);
                                        }}
                                        suppressHighlighting={false}
                                        style={citationBadgeStyle}>
                                        {`\u200A${num}\u200A`}
                                    </Text>
                                </React.Fragment>
                            ))}
                        </Text>
                    );
                })}
            </Text>
        );
    };

    // Order matters: markdown links first (before $/* inside titles), then inline formatting and bare URLs
    const parts = text.split(/(\[[^\]\n]+\]\((?:[^()\s]+|\([^()\s]*\))+\)|~~.*?~~|\*\*.*?\*\*|\*[^\*]+\*|`.*?`|\$[\s\S]*?\$|https?:\/\/\S+|www\.\S+)/g);

    return (
        <>
            {parts.map((part, index) => {
                // Strikethrough ~~text~~
                if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
                    return (
                        <Text key={index} style={{ textDecorationLine: 'line-through' }}>
                            {part.slice(2, -2)}
                        </Text>
                    );
                }
                // Bold **text** (handles nested math like **$O(\log N)$**)
                if (part.startsWith('**') && part.endsWith('**')) {
                    const inner = part.slice(2, -2);
                    if (inner.startsWith('$') && inner.endsWith('$') && inner.length > 2) {
                        const mathContent = formatMathText(inner.slice(1, -1));
                        return (
                            <Text
                                key={index}
                                style={[styles.formula, { color: formulaColor, fontWeight: 'bold' }]}>
                                {mathContent}
                            </Text>
                        );
                    }
                    return (
                        <Text key={index} style={{ fontWeight: 'bold' }}>
                            {renderCitationAwareSegment(inner, `b-${index}`)}
                        </Text>
                    );
                }
                // Italic *text* (handles nested math like *$O(N)$*)
                if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
                    const inner = part.slice(1, -1);
                    if (inner.startsWith('$') && inner.endsWith('$') && inner.length > 2) {
                        const mathContent = formatMathText(inner.slice(1, -1));
                        return (
                            <Text
                                key={index}
                                style={[styles.formula, { color: formulaColor }]}>
                                {mathContent}
                            </Text>
                        );
                    }
                    return (
                        <Text key={index} style={{ fontStyle: 'italic' }}>
                            {renderCitationAwareSegment(inner, `i-${index}`)}
                        </Text>
                    );
                }
                // Inline code `text`
                if (part.startsWith('`') && part.endsWith('`')) {
                    return (
                        <Text key={index} style={[styles.inlineCode, { backgroundColor: colors.border, color: colors.text }]}>
                            {part.slice(1, -1)}
                        </Text>
                    );
                }
                // Inline math / formula $text$
                if (part.startsWith('$') && part.endsWith('$')) {
                    const mathContent = formatMathText(part.slice(1, -1));
                    return (
                        <Text
                            key={index}
                            style={[styles.formula, { color: formulaColor }]}>
                            {mathContent}
                        </Text>
                    );
                }
                // Markdown link [text](url)
                const linkMatch = part.match(/^\[([^\]\n]+)\]\((.+)\)$/);
                if (linkMatch) {
                    return (
                        <Text
                            key={index}
                            onPress={() => handleOpenUrl(linkMatch[2])}
                            suppressHighlighting={false}
                            style={[styles.link, { color: linkColor }]}>
                            {linkMatch[1]}
                        </Text>
                    );
                }
                // Bare URL https://... or www....
                if (/^(https?:\/\/|www\.)\S+$/i.test(part)) {
                    let url = part;
                    while (
                        url.length > 0 &&
                        (/[.,;:!?]$/.test(url) ||
                            (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)))
                    ) {
                        url = url.slice(0, -1);
                    }
                    const trailing = part.slice(url.length);
                    return (
                        <Text key={index}>
                            <Text
                                onPress={() => handleOpenUrl(url)}
                                suppressHighlighting={false}
                                style={[styles.link, { color: linkColor }]}>
                                {url}
                            </Text>
                            {trailing ? <Text>{trailing}</Text> : null}
                        </Text>
                    );
                }

                // Clean up loose escaped latex and format inline numeric citations in normal text
                return renderCitationAwareSegment(part, index);
            })}
        </>
    );
};

const styles = StyleSheet.create({
    inlineCode: {
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
        fontSize: 13,
        paddingHorizontal: 4,
        borderRadius: 4,
        overflow: 'hidden',
    },
    formula: {
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
        fontStyle: 'italic',
        fontWeight: '500',
        letterSpacing: 0.2,
    },
    link: {
        textDecorationLine: 'underline',
        fontWeight: '500',
    },
    citationBadge: {
        fontSize: 11,
        fontWeight: '700',
        borderRadius: 4,
        overflow: 'hidden',
    },
});
