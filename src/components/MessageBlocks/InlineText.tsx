import React, { memo, useCallback, useMemo } from 'react';
import { Text, StyleSheet, Linking, Platform } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import { useTheme } from '../../theme/ThemeProvider';
import { formatMathText, isValidInlineDollarMath } from '../../utils/mathText';
import { normalizeBreakTagsOutsideCode, splitInlineCodeSpans } from '../../utils/codeFenceAndBreak';

export { formatMathText, isValidInlineDollarMath };

const CODE_SENTINEL_OPEN = '\uE000';
const CODE_SENTINEL_CLOSE = '\uE001';
const CODE_SENTINEL_SPLIT_RE = /(\uE000\d+\uE001)/g;
const CODE_SENTINEL_EXTRACT_RE = /^\uE000(\d+)\uE001$/;

const INLINE_FORMATTING_CORE =
    `<kbd>[^<\\n]+?<\\/kbd>|(?<![\\w*])\\*\\*\\*(?!\\*)[^\\s*](?:[^\\n]*?[^\\s*])?(?<!\\*)\\*\\*\\*(?![\\w*])|(?<=^|[\\s([{"'])___[^\\s_](?:[^\\n]*?[^\\s_])?___(?=$|[\\s.,;:!?)\\]}"'])|==[^\\s=](?:[^\\n]*?[^\\s=])?==|~~[^\\s~](?:[^\\n]*?[^\\s~])?~~|(?<![\\w*])\\*\\*(?!\\*)[^\\s*](?:[^\\n]*?[^\\s*])?(?<!\\*)\\*\\*(?![\\w*])|(?<=^|[\\s([{"'])__[^\\s_](?:[^\\n]*?[^\\s_])?__(?=$|[\\s.,;:!?)\\]}"'])|(?<![\\w*])\\*(?!\\*)[^\\s*](?:[^\\n*]*?[^\\s*])?(?<!\\*)\\*(?![\\w*])|(?<=^|[\\s([{"'])_[^\\s_](?:[^\\n]*?[^\\s_])?_(?=$|[\\s.,;:!?)\\]}"'])|\`[^\`\\n]+?\`|(?<!\\\\)\\$\\$(?:(?!\\$\\$|\\uE000)[^\\n])+?\\$\\$|\\\\\\((?:(?!\\uE000)[^\\n])+?\\\\\\)|(?<!\\\\|\\w)\\$(?!\\s)[^\\n$\\uE000]+?(?<!\\s)\\$(?!\\d)`;

const INLINE_TOKEN_REGEX = new RegExp(
    `(!\\[[^\\]\\n]*\\]\\((?:[^()\\s]+|\\([^()\\s]*\\))+\\)|\\[[^\\]\\n]+\\]\\((?:[^()\\s]+|\\([^()\\s]*\\))+\\)|${INLINE_FORMATTING_CORE}|https?:\\/\\/\\S+|www\\.\\S+)`,
    'gi',
);

const INLINE_TOKEN_NO_LINKS_REGEX = new RegExp(`(${INLINE_FORMATTING_CORE})`, 'gi');
const MAX_NESTED_INLINE_DEPTH = 2;

export interface InlineTextProps {
    text: string;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
    onPressImage?: (uri: string) => void;
}

export const InlineText = memo(({ text, sources, onPressCitation, onPressImage }: InlineTextProps) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';

    const formulaColor = isDark ? '#FBBF24' : '#B45309';
    const linkColor = isDark ? '#58A6FF' : '#0969DA';
    const citationBg = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(17, 24, 39, 0.09)';
    const inlineCodeBg = isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(17, 24, 39, 0.07)';
    const highlightBg = isDark ? 'rgba(250, 204, 21, 0.22)' : 'rgba(250, 204, 21, 0.34)';
    const kbdBg = isDark ? '#272932' : '#E5E7EB';

    const citationBadgeStyle = useMemo(
        () => [styles.citationBadge, { backgroundColor: citationBg, color: colors.text }],
        [citationBg, colors.text],
    );
    const inlineCodeStyle = useMemo(
        () => [styles.inlineCode, { backgroundColor: inlineCodeBg, color: colors.text }],
        [inlineCodeBg, colors.text],
    );
    const kbdStyle = useMemo(
        () => [styles.kbdChip, { backgroundColor: kbdBg, color: colors.text }],
        [kbdBg, colors.text],
    );
    const highlightStyle = useMemo(
        () => [styles.highlightText, { backgroundColor: highlightBg, color: colors.text }],
        [highlightBg, colors.text],
    );

    const handleOpenUrl = useCallback((rawUrl: string) => {
        let url = rawUrl.trim();
        if (!/^https?:\/\//i.test(url) && !/^(mailto|tel):/i.test(url)) {
            url = `https://${url}`;
        }
        Linking.openURL(url).catch((err) => {
            console.warn('[InlineText] Failed to open URL:', url, err);
        });
    }, []);

    const processed = useMemo(() => {
        const normalized = normalizeBreakTagsOutsideCode(text, '\n');
        const spans = splitInlineCodeSpans(normalized);
        const extracted: string[] = [];
        const canUsePlaceholders =
            !normalized.includes(CODE_SENTINEL_OPEN) && !normalized.includes(CODE_SENTINEL_CLOSE);

        if (!canUsePlaceholders) {
            return { tokenizedText: null as string | null, codeSpans: extracted, rawSpans: spans };
        }

        const rebuilt = spans
            .map((seg) => {
                if (seg.type === 'code') {
                    const id = extracted.length;
                    extracted.push(seg.text);
                    return `${CODE_SENTINEL_OPEN}${id}${CODE_SENTINEL_CLOSE}`;
                }
                return seg.text;
            })
            .join('');

        return { tokenizedText: rebuilt, codeSpans: extracted, rawSpans: spans };
    }, [text]);

    const renderPlainWithCitations = (segment: string, keyPrefix: string | number, wrapInText = true): React.ReactNode => {
        const cleanSegment = segment
            .replace(/\\\$/g, '$')
            .replace(/\\rightarrow/g, '→')
            .replace(/\\leftarrow/g, '←');
        if (!sources?.length) {
            return wrapInText ? <Text key={keyPrefix}>{cleanSegment}</Text> : cleanSegment;
        }
        const citationParts = cleanSegment.split(/(\[\d+(?:\s*,\s*\d+)*\])/g);
        if (citationParts.length === 1) {
            return wrapInText ? <Text key={keyPrefix}>{cleanSegment}</Text> : cleanSegment;
        }
        const rendered = citationParts.map((subPart, subIdx) => {
            const groupMatch = subPart.match(/^\[(\d+(?:\s*,\s*\d+)*)\]$/);
            if (!groupMatch) {
                return wrapInText ? <Text key={`${keyPrefix}-${subIdx}`}>{subPart}</Text> : subPart;
            }
            const nums = groupMatch[1].split(',').map((n) => parseInt(n.trim(), 10));
            if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > sources.length)) {
                return wrapInText ? <Text key={`${keyPrefix}-${subIdx}`}>{subPart}</Text> : subPart;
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
        });
        return wrapInText ? <Text key={keyPrefix}>{rendered}</Text> : rendered;
    };

    const renderCitationAwareSegment = (
        segment: string,
        keyPrefix: string | number,
        wrapInText = true,
    ): React.ReactNode => {
        if (!processed.codeSpans.length || !segment.includes(CODE_SENTINEL_OPEN)) {
            return renderPlainWithCitations(segment, keyPrefix, wrapInText);
        }
        const splitChunks = segment.split(CODE_SENTINEL_SPLIT_RE);
        return splitChunks.map((chunk, chunkIdx) => {
            if (!chunk) return null;
            const sentinelMatch = chunk.match(CODE_SENTINEL_EXTRACT_RE);
            if (sentinelMatch) {
                const codeText = processed.codeSpans[Number(sentinelMatch[1])] ?? '';
                return (
                    <Text key={`${keyPrefix}-code-${chunkIdx}`} style={inlineCodeStyle}>
                        {codeText}
                    </Text>
                );
            }
            return renderPlainWithCitations(chunk, `${keyPrefix}-txt-${chunkIdx}`, wrapInText);
        });
    };

    const renderInlineParts = (
        segment: string,
        depth: number,
        keyPrefix: string,
        allowLinks = true,
        wrapLeafText = true,
    ): React.ReactNode => {
        const regex = allowLinks ? INLINE_TOKEN_REGEX : INLINE_TOKEN_NO_LINKS_REGEX;
        const parts = segment.split(regex);
        const renderNested = (inner: string, nestedKey: string, nestedAllowLinks = allowLinks) =>
            depth < MAX_NESTED_INLINE_DEPTH
                ? renderInlineParts(inner, depth + 1, nestedKey, nestedAllowLinks, true)
                : renderCitationAwareSegment(inner, nestedKey, true);

        return parts.map((part, index) => {
            if (!part) return null;
            const itemKey = `${keyPrefix}-${index}`;

                    // Inline image fallback ![alt](url)
                    if (allowLinks) {
                        const imgMatch = part.match(/^!\[([^\]\n]*)\]\((.+)\)$/);
                        if (imgMatch) {
                            const imgLabel = imgMatch[1]?.trim() ? `[Image: ${imgMatch[1].trim()}]` : '[Image]';
                            return (
                                <Text
                                    key={itemKey}
                                    onPress={() => (onPressImage ? onPressImage(imgMatch[2]) : handleOpenUrl(imgMatch[2]))}
                                    suppressHighlighting={false}
                                    style={[styles.link, { color: linkColor }]}>
                                    {imgLabel}
                                </Text>
                            );
                        }
                    }

                    // Keyboard keycap <kbd>Key</kbd>
                    const kbdMatch = part.match(/^<kbd>([^<\n]+)<\/kbd>$/i);
                    if (kbdMatch) {
                        return (
                            <Text key={itemKey} style={kbdStyle}>
                                {`\u200A${kbdMatch[1].trim()}\u200A`}
                            </Text>
                        );
                    }

                    // Bold + Italic ***text*** or ___text___
                    if (
                        ((part.startsWith('***') && part.endsWith('***')) ||
                            (part.startsWith('___') && part.endsWith('___'))) &&
                        part.length > 6
                    ) {
                        return (
                            <Text key={itemKey} style={[styles.bold, styles.italic]}>
                                {renderNested(part.slice(3, -3), `${itemKey}-bi`)}
                            </Text>
                        );
                    }

                    // Highlight ==text==
                    if (part.startsWith('==') && part.endsWith('==') && part.length > 4) {
                        return (
                            <Text key={itemKey} style={highlightStyle}>
                                {renderNested(part.slice(2, -2), `${itemKey}-h`)}
                            </Text>
                        );
                    }

                    // Strikethrough ~~text~~
                    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
                        return (
                            <Text key={itemKey} style={styles.strikethrough}>
                                {renderNested(part.slice(2, -2), `${itemKey}-s`)}
                            </Text>
                        );
                    }

                    // Bold **text** or __text__ (handles nested math and nested inline styling)
                    if (
                        ((part.startsWith('**') && part.endsWith('**')) ||
                            (part.startsWith('__') && part.endsWith('__'))) &&
                        part.length > 4
                    ) {
                        const inner = part.slice(2, -2);
                        if (
                            inner.startsWith('$') &&
                            inner.endsWith('$') &&
                            inner.length > 2 &&
                            !inner.includes(CODE_SENTINEL_OPEN) &&
                            isValidInlineDollarMath(inner.slice(1, -1))
                        ) {
                            const mathContent = formatMathText(inner.slice(1, -1));
                            return (
                                <Text key={itemKey} style={[styles.formula, styles.bold, { color: formulaColor }]}>
                                    {mathContent}
                                </Text>
                            );
                        }
                        return (
                            <Text key={itemKey} style={styles.bold}>
                                {renderNested(inner, `${itemKey}-b`)}
                            </Text>
                        );
                    }

                    // Italic *text* or _text_ (handles nested math and nested inline styling)
                    if (
                        ((part.startsWith('*') && part.endsWith('*') && !part.startsWith('**')) ||
                            (part.startsWith('_') && part.endsWith('_') && !part.startsWith('__'))) &&
                        part.length > 2
                    ) {
                        const inner = part.slice(1, -1);
                        if (
                            inner.startsWith('$') &&
                            inner.endsWith('$') &&
                            inner.length > 2 &&
                            !inner.includes(CODE_SENTINEL_OPEN) &&
                            isValidInlineDollarMath(inner.slice(1, -1))
                        ) {
                            const mathContent = formatMathText(inner.slice(1, -1));
                            return (
                                <Text key={itemKey} style={[styles.formula, { color: formulaColor }]}>
                                    {mathContent}
                                </Text>
                            );
                        }
                        return (
                            <Text key={itemKey} style={styles.italic}>
                                {renderNested(inner, `${itemKey}-i`)}
                            </Text>
                        );
                    }

                    // Inline code `text` fallback
                    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
                        return (
                            <Text key={itemKey} style={inlineCodeStyle}>
                                {part.slice(1, -1)}
                            </Text>
                        );
                    }

                    // Inline $$...$$ display-style math in paragraph
                    if (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) {
                        const inner = part.slice(2, -2).trim();
                        if (inner.length > 0 && !inner.includes(CODE_SENTINEL_OPEN)) {
                            return (
                                <Text key={itemKey} style={[styles.formula, { color: formulaColor }]}>
                                    {formatMathText(inner)}
                                </Text>
                            );
                        }
                        return renderCitationAwareSegment(part, itemKey, wrapLeafText);
                    }

                    // Inline math \(...\)
                    if (part.startsWith('\\(') && part.endsWith('\\)') && part.length > 4) {
                        return (
                            <Text key={itemKey} style={[styles.formula, { color: formulaColor }]}>
                                {formatMathText(part.slice(2, -2).trim())}
                            </Text>
                        );
                    }

                    // Inline math $text$ (with currency guard)
                    if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
                        const inner = part.slice(1, -1);
                        if (!inner.includes(CODE_SENTINEL_OPEN) && isValidInlineDollarMath(inner)) {
                            return (
                                <Text key={itemKey} style={[styles.formula, { color: formulaColor }]}>
                                    {formatMathText(inner)}
                                </Text>
                            );
                        }
                        return wrapFallbackText(part, itemKey, wrapLeafText);
                    }

                    // Markdown link [text](url)
                    if (allowLinks) {
                        const linkMatch = part.match(/^\[([^\]\n]+)\]\((.+)\)$/);
                        if (linkMatch) {
                            const label = linkMatch[1];
                            const hasPlainOnly =
                                !label.includes(CODE_SENTINEL_OPEN) &&
                                !INLINE_TOKEN_NO_LINKS_REGEX.test(label) &&
                                (!sources?.length || !/\[\d+(?:\s*,\s*\d+)*\]/.test(label));
                            INLINE_TOKEN_NO_LINKS_REGEX.lastIndex = 0;
                            return (
                                <Text
                                    key={itemKey}
                                    onPress={() => handleOpenUrl(linkMatch[2])}
                                    suppressHighlighting={false}
                                    style={[styles.link, { color: linkColor }]}>
                                    {hasPlainOnly ? label : renderNested(label, `${itemKey}-l`, false)}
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
                                <Text key={itemKey}>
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
                    }

                    return renderCitationAwareSegment(part, itemKey, wrapLeafText);
                });
    };

    function wrapFallbackText(part: string, key: string, wrap: boolean) {
        return wrap ? <Text key={key}>{part}</Text> : part;
    }

    if (processed.tokenizedText !== null) {
        return <>{renderInlineParts(processed.tokenizedText, 0, 'r', true)}</>;
    }

    return (
        <>
            {processed.rawSpans.map((seg, idx) =>
                seg.type === 'code' ? (
                    <Text key={`raw-c-${idx}`} style={inlineCodeStyle}>
                        {seg.text}
                    </Text>
                ) : (
                    <React.Fragment key={`raw-t-${idx}`}>
                        {renderInlineParts(seg.text, 0, `rt-${idx}`, true)}
                    </React.Fragment>
                ),
            )}
        </>
    );
});

const styles = StyleSheet.create({
    bold: {
        fontWeight: '700',
    },
    italic: {
        fontStyle: 'italic',
    },
    strikethrough: {
        textDecorationLine: 'line-through',
    },
    inlineCode: {
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
        fontSize: 13,
        paddingHorizontal: 5,
        borderRadius: 5,
        overflow: 'hidden',
    },
    kbdChip: {
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
        fontSize: 12,
        fontWeight: '600',
        borderRadius: 5,
        overflow: 'hidden',
    },
    highlightText: {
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
        borderRadius: 5,
        overflow: 'hidden',
    },
});
