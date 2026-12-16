import React, { memo, useCallback, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import BlockHeader from './BlockHeader';
import { useCopiedState } from './useCopiedState';

interface DiagramBlockProps {
    content: string;
    title?: string;
}

interface FlowStepChain {
    nodes: Array<{ id: string; label: string; edgeLabel?: string }>;
}

interface ParsedDiagram {
    diagramType: string;
    chains: FlowStepChain[];
}

const cleanNodeToken = (raw: string): { id: string; label?: string } => {
    const t = raw.trim();
    const shapeMatch = t.match(
        /^([A-Za-z0-9_.-]+)\s*(?:\(\[([^\]]+)\]\)|\(\(([^)]+)\)\)|\[\(([^)]+)\)\]|\{\{([^}]+)\}\}|\[\/([^\]/]+)(?:\/|\\)\]|\[\\([^\]\\]+)(?:\/|\\)\]|\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})$/,
    );
    if (shapeMatch) {
        const label = (
            shapeMatch[2] ||
            shapeMatch[3] ||
            shapeMatch[4] ||
            shapeMatch[5] ||
            shapeMatch[6] ||
            shapeMatch[7] ||
            shapeMatch[8] ||
            shapeMatch[9] ||
            shapeMatch[10] ||
            ''
        )
            .replace(/^["']|["']$/g, '')
            .trim();
        return { id: shapeMatch[1], label: label || shapeMatch[1] };
    }
    return { id: t };
};

const parseMermaidContent = (raw: string): ParsedDiagram => {
    const lines = raw
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('%%'));

    const firstLine = (lines[0] || '').toLowerCase();
    let diagramType = 'FLOW';
    if (firstLine.startsWith('sequencediagram')) diagramType = 'SEQUENCE';
    else if (firstLine.startsWith('statediagram')) diagramType = 'STATE';
    else if (firstLine.startsWith('classdiagram')) diagramType = 'CLASS';
    else if (firstLine.startsWith('erdiagram')) diagramType = 'ER';

    const labels = new Map<string, string>();
    const chains: FlowStepChain[] = [];

    const registerToken = (token: string): { id: string; label: string } => {
        const parsed = cleanNodeToken(token);
        if (parsed.label) {
            labels.set(parsed.id, parsed.label);
        }
        return { id: parsed.id, label: labels.get(parsed.id) || parsed.id };
    };

    for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx];
        if (
            idx === 0 &&
            /^(?:flowchart|graph|sequencediagram|statediagram(?:-v2)?|classdiagram|erdiagram)\b/i.test(line)
        ) {
            continue;
        }
        if (
            /^(?:subgraph|end|style|classDef|class|linkStyle|click|participant|actor|note|alt|else|opt|loop|par|rect|activate|deactivate|direction|title)\b/i.test(
                line,
            )
        ) {
            continue;
        }

        // Sequence diagram: A ->> B: message
        const seqMatch =
            (diagramType === 'SEQUENCE' || !line.includes('|')) &&
            line.match(/^([^:\-\n]+?)\s*(?:-->>|->>|->|-->)\s*([^:\n]+?)\s*:\s*(.+)$/);
        if (seqMatch) {
            const from = registerToken(seqMatch[1]);
            const to = registerToken(seqMatch[2]);
            chains.push({
                nodes: [
                    { id: from.id, label: from.label, edgeLabel: seqMatch[3].trim() },
                    { id: to.id, label: to.label },
                ],
            });
            continue;
        }

        // Flowchart chain with optional edge arrows: A --> B, A -->|label| C, A -.->|label| D
        const edgeRegex =
            /\s*(?:(?:-\.->|-->|==>)\s*\|([^|]+)\||--+\|([^|]+)\|-->|--+\s+([^-\n]+?)\s+-->|-\.\s+([^.\n]+?)\s+\.->|==+\s+([^=\n]+?)\s+==>|<-->|<==>|-.->|-->|==>|---)\s*/g;
        if (edgeRegex.test(line)) {
            edgeRegex.lastIndex = 0;
            const chainNodes: Array<{ id: string; label: string; edgeLabel?: string }> = [];
            let lastPos = 0;
            let match: RegExpExecArray | null;
            let pendingEdgeLabel: string | undefined;

            while ((match = edgeRegex.exec(line)) !== null) {
                const rawSegment = line.slice(lastPos, match.index);
                const node = registerToken(rawSegment);
                if (chainNodes.length > 0 && pendingEdgeLabel) {
                    chainNodes[chainNodes.length - 1].edgeLabel = pendingEdgeLabel;
                }
                chainNodes.push({ id: node.id, label: node.label });
                pendingEdgeLabel = (match[1] || match[2] || match[3] || match[4] || match[5] || '').trim() || undefined;
                lastPos = match.index + match[0].length;
            }

            const tailSegment = line.slice(lastPos).replace(/;\s*$/, '');
            if (tailSegment.trim()) {
                const tailNode = registerToken(tailSegment);
                if (chainNodes.length > 0 && pendingEdgeLabel) {
                    chainNodes[chainNodes.length - 1].edgeLabel = pendingEdgeLabel;
                }
                chainNodes.push({ id: tailNode.id, label: tailNode.label });
            }

            if (chainNodes.length >= 2) {
                chains.push({ nodes: chainNodes });
                continue;
            }
        }

        // Standalone node definition A[Label]
        const standalone = cleanNodeToken(line.replace(/;\s*$/, ''));
        if (standalone.label) {
            labels.set(standalone.id, standalone.label);
        }
    }

    // Re-apply resolved labels across all chains (handles forward references)
    for (const chain of chains) {
        for (const node of chain.nodes) {
            node.label = labels.get(node.id) || node.label;
        }
    }

    return { diagramType, chains };
};

const DIAGRAM_TOGGLE_OPTIONS = [
    { key: 'flow', label: 'Flow' },
    { key: 'code', label: 'Code' },
];

const DiagramBlock: React.FC<DiagramBlockProps> = memo(({ content, title }) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';
    const { copied, copy } = useCopiedState();
    const [viewMode, setViewMode] = useState<'flow' | 'code'>('flow');

    const parsed = useMemo(() => parseMermaidContent(content), [content]);

    const handleCopy = useCallback(() => {
        copy(content);
    }, [content, copy]);

    const handleSelectToggle = useCallback((key: string) => {
        setViewMode(key === 'code' ? 'code' : 'flow');
    }, []);

    const palette = useMemo(
        () => ({
            cardBg: isDark ? 'rgba(255, 255, 255, 0.045)' : '#FFFFFF',
            borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(17, 24, 39, 0.10)',
            nodeBg: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(17, 24, 39, 0.05)',
            nodeBorder: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(17, 24, 39, 0.14)',
            terminalNodeBg: isDark ? 'rgba(48, 209, 88, 0.14)' : 'rgba(16, 163, 127, 0.10)',
            terminalNodeBorder: isDark ? 'rgba(48, 209, 88, 0.42)' : 'rgba(16, 163, 127, 0.36)',
            terminalNodeText: isDark ? '#6EE7B7' : '#047857',
            rawBg: isDark ? '#14161D' : '#F3F4F6',
        }),
        [isDark],
    );

    const headerLabel = title ? `${parsed.diagramType} · ${title}` : parsed.diagramType;
    const showCode = viewMode === 'code' || parsed.chains.length === 0;

    return (
        <View
            style={[
                styles.container,
                {
                    backgroundColor: palette.cardBg,
                    borderColor: palette.borderColor,
                },
            ]}>
            <BlockHeader
                label={headerLabel}
                surface={isDark ? 'dark' : 'light'}
                copied={copied}
                onCopy={handleCopy}
                toggleOptions={parsed.chains.length > 0 ? DIAGRAM_TOGGLE_OPTIONS : undefined}
                selectedToggle={viewMode}
                onSelectToggle={handleSelectToggle}
            />

            {showCode ? (
                <ScrollView
                    horizontal
                    nestedScrollEnabled
                    showsHorizontalScrollIndicator
                    contentContainerStyle={[styles.codeScroll, { backgroundColor: palette.rawBg }]}>
                    <Text selectable style={[styles.rawCode, { color: colors.text }]}>
                        {content}
                    </Text>
                </ScrollView>
            ) : (
                <ScrollView
                    horizontal
                    nestedScrollEnabled
                    showsHorizontalScrollIndicator
                    contentContainerStyle={styles.flowScroll}>
                    <View style={styles.chainsCol}>
                        {parsed.chains.map((chain, chainIdx) => (
                            <View key={`chain-${chainIdx}`} style={styles.chainRow}>
                                {chain.nodes.map((node, nodeIdx) => {
                                    const isLastNode = nodeIdx === chain.nodes.length - 1;
                                    return (
                                        <React.Fragment key={`node-${chainIdx}-${nodeIdx}`}>
                                            <View
                                                style={[
                                                    styles.nodePill,
                                                    {
                                                        backgroundColor: isLastNode
                                                            ? palette.terminalNodeBg
                                                            : palette.nodeBg,
                                                        borderColor: isLastNode
                                                            ? palette.terminalNodeBorder
                                                            : palette.nodeBorder,
                                                    },
                                                ]}>
                                                <Text
                                                    style={[
                                                        styles.nodeText,
                                                        {
                                                            color: isLastNode
                                                                ? palette.terminalNodeText
                                                                : colors.text,
                                                        },
                                                    ]}>
                                                    {node.label}
                                                </Text>
                                            </View>

                                            {!isLastNode ? (
                                                <View style={styles.edgeCol}>
                                                    {node.edgeLabel ? (
                                                        <Text style={[styles.edgeLabel, { color: colors.secondaryText }]}>
                                                            {node.edgeLabel}
                                                        </Text>
                                                    ) : null}
                                                    <Text style={[styles.arrowText, { color: colors.secondaryText }]}>
                                                        →
                                                    </Text>
                                                </View>
                                            ) : null}
                                        </React.Fragment>
                                    );
                                })}
                            </View>
                        ))}
                    </View>
                </ScrollView>
            )}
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
    flowScroll: {
        padding: 14,
        minWidth: '100%',
    },
    chainsCol: {
        flexDirection: 'column',
        gap: 10,
    },
    chainRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    nodePill: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 999,
        borderWidth: 1,
    },
    nodeText: {
        fontSize: 13,
        fontWeight: '600',
    },
    edgeCol: {
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
    },
    edgeLabel: {
        fontSize: 10,
        fontWeight: '600',
    },
    arrowText: {
        fontSize: 15,
        fontWeight: '600',
    },
    codeScroll: {
        padding: 14,
        minWidth: '100%',
    },
    rawCode: {
        fontSize: 12.5,
        lineHeight: 19,
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
});

export default DiagramBlock;
