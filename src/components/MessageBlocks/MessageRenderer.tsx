import React, { memo, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import { parseMessage } from '../../utils/MessageParser';
import { inspectThinkingBlocks } from '../../utils/codeFenceAndBreak';
import { useTheme } from '../../theme/ThemeProvider';
import BlockquoteBlock from './BlockquoteBlock';
import CalloutBlock from './CalloutBlock';
import CodeBlock from './CodeBlock';
import CsvTableBlock from './CsvTableBlock';
import DetailsBlock from './DetailsBlock';
import DiagramBlock from './DiagramBlock';
import DiffBlock from './DiffBlock';
import ImageBlock from './ImageBlock';
import JsonBlock from './JsonBlock';
import ListBlock from './ListBlock';
import MathBlock from './MathBlock';
import TableBlock from './TableBlock';
import TaskListBlock from './TaskListBlock';
import TerminalBlock from './TerminalBlock';
import TextBlock from './TextBlock';
import ThinkBlock from './ThinkBlock';

const MAX_NESTED_DETAILS_DEPTH = 3;

export interface MessageRendererProps {
    content: string;
    showThinking?: boolean;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
    onPressImage?: (uri: string) => void;
    isStreaming?: boolean;
    thinkingStartedAt?: number;
    textColor?: string;
    depth?: number;
}

const MessageRenderer: React.FC<MessageRendererProps> = memo(({
    content,
    showThinking = true,
    sources,
    onPressCitation,
    onPressImage,
    isStreaming = false,
    thinkingStartedAt,
    textColor,
    depth = 0,
}) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';

    const blocks = useMemo(() => parseMessage(content), [content]);

    const hrColor = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(17, 24, 39, 0.12)';
    const hasOpenStreamingThink = useMemo(
        () => isStreaming && inspectThinkingBlocks(content).hasUnclosedThinking,
        [content, isStreaming],
    );

    return (
        <View style={styles.container}>
            {blocks.map((block, index) => {
                const isLastBlock = index === blocks.length - 1;
                switch (block.type) {
                    case 'code':
                        return (
                            <CodeBlock
                                key={block.id}
                                content={block.content}
                                language={block.language}
                                title={block.alt}
                            />
                        );
                    case 'terminal':
                        return (
                            <TerminalBlock
                                key={block.id}
                                content={block.content}
                                language={block.language}
                            />
                        );
                    case 'diff':
                        return (
                            <DiffBlock
                                key={block.id}
                                content={block.content}
                                language={block.language}
                                title={block.alt}
                            />
                        );
                    case 'csv':
                        return (
                            <CsvTableBlock
                                key={block.id}
                                content={block.content}
                                language={block.language}
                                title={block.alt}
                            />
                        );
                    case 'mermaid':
                        return (
                            <DiagramBlock
                                key={block.id}
                                content={block.content}
                                title={block.alt}
                            />
                        );
                    case 'table':
                        return (
                            <TableBlock
                                key={block.id}
                                content={block.content}
                                sources={sources}
                                onPressCitation={onPressCitation}
                                onPressImage={onPressImage}
                            />
                        );
                    case 'json':
                        return <JsonBlock key={block.id} content={block.content} />;
                    case 'math':
                        return <MathBlock key={block.id} content={block.content} />;
                    case 'image':
                        return (
                            <ImageBlock
                                key={block.id}
                                uri={block.content}
                                alt={block.alt}
                                onPress={onPressImage}
                            />
                        );
                    case 'callout':
                        return (
                            <CalloutBlock
                                key={block.id}
                                content={block.content}
                                kind={block.calloutKind}
                                sources={sources}
                                onPressCitation={onPressCitation}
                                onPressImage={onPressImage}
                            />
                        );
                    case 'taskList':
                        return (
                            <TaskListBlock
                                key={block.id}
                                content={block.content}
                                sources={sources}
                                onPressCitation={onPressCitation}
                                onPressImage={onPressImage}
                            />
                        );
                    case 'list':
                        return (
                            <ListBlock
                                key={block.id}
                                content={block.content}
                                sources={sources}
                                onPressCitation={onPressCitation}
                                onPressImage={onPressImage}
                                textColor={textColor}
                            />
                        );
                    case 'blockquote':
                        return (
                            <BlockquoteBlock
                                key={block.id}
                                content={block.content}
                                sources={sources}
                                onPressCitation={onPressCitation}
                                onPressImage={onPressImage}
                            />
                        );
                    case 'details':
                        return (
                            <DetailsBlock key={block.id} summary={block.alt || 'Details'}>
                                {depth >= MAX_NESTED_DETAILS_DEPTH ? (
                                    <TextBlock
                                        content={block.content}
                                        sources={sources}
                                        onPressCitation={onPressCitation}
                                        onPressImage={onPressImage}
                                        textColor={textColor}
                                    />
                                ) : (
                                    <MessageRenderer
                                        content={block.content}
                                        showThinking={showThinking}
                                        sources={sources}
                                        onPressCitation={onPressCitation}
                                        onPressImage={onPressImage}
                                        isStreaming={isStreaming && isLastBlock}
                                        textColor={textColor}
                                        depth={depth + 1}
                                    />
                                )}
                            </DetailsBlock>
                        );
                    case 'horizontalRule':
                        return (
                            <View
                                key={block.id}
                                style={[styles.horizontalRule, { backgroundColor: hrColor }]}
                            />
                        );
                    case 'think':
                        if (!showThinking) return null;
                        return (
                            <ThinkBlock
                                key={block.id}
                                content={block.content}
                                isStreaming={hasOpenStreamingThink && isLastBlock}
                                startedAt={thinkingStartedAt}
                            >
                                {depth < MAX_NESTED_DETAILS_DEPTH ? (
                                    <MessageRenderer
                                        content={block.content}
                                        showThinking={false}
                                        sources={sources}
                                        onPressCitation={onPressCitation}
                                        onPressImage={onPressImage}
                                        isStreaming={hasOpenStreamingThink && isLastBlock}
                                        textColor={colors.secondaryText}
                                        depth={depth + 1}
                                    />
                                ) : undefined}
                            </ThinkBlock>
                        );
                    case 'text':
                    default:
                        return block.content.trim().length > 0 ? (
                            <TextBlock
                                key={block.id}
                                content={block.content}
                                sources={sources}
                                onPressCitation={onPressCitation}
                                onPressImage={onPressImage}
                                textColor={textColor}
                            />
                        ) : null;
                }
            })}
        </View>
    );
});

const styles = StyleSheet.create({
    container: {
        flexDirection: 'column',
        gap: 2,
    },
    horizontalRule: {
        height: StyleSheet.hairlineWidth,
        marginVertical: 12,
    },
});

export default MessageRenderer;
