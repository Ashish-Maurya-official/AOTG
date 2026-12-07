export type BlockType =
    | 'text'
    | 'code'
    | 'terminal'
    | 'table'
    | 'json'
    | 'blockquote'
    | 'horizontalRule'
    | 'think'
    | 'image'
    | 'math'
    | 'taskList'
    | 'callout'
    | 'diff'
    | 'csv'
    | 'mermaid'
    | 'details'
    | 'list';

export type CalloutKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export interface MessageBlock {
    id: string;
    type: BlockType;
    content: string;
    language?: string;
    alt?: string;
    calloutKind?: CalloutKind;
}

const TERMINAL_LANGUAGES = new Set([
    'bash',
    'sh',
    'shell',
    'cmd',
    'zsh',
    'powershell',
    'ps1',
    'fish',
    'terminal',
]);

const DIFF_LANGUAGES = new Set(['diff', 'patch']);

// --- JSON Detection (conservative) ---

const isStandaloneJson = (text: string): boolean => {
    const trimmed = text.trim();
    const isObj = trimmed.startsWith('{') && trimmed.endsWith('}');
    const isArr = trimmed.startsWith('[') && trimmed.endsWith(']');
    if (!isObj && !isArr) return false;
    if (trimmed === '{}' || trimmed === '[]') return false;
    try {
        const parsed = JSON.parse(trimmed);
        return typeof parsed === 'object' && parsed !== null;
    } catch {
        return false;
    }
};

// --- Diff & Fence Helpers ---

const looksLikeDiff = (content: string): boolean => {
    const hasHeaders = /^---\s+\S+/m.test(content) && /^\+\+\+\s+\S+/m.test(content);
    const hasHunk = /^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/m.test(content);
    return hasHeaders || hasHunk;
};

const extractDiffFilename = (content: string): string | undefined => {
    const plusMatch = content.match(/^\+\+\+\s+(?:[ab]\/)?([^\s\n]+)/m);
    if (plusMatch && plusMatch[1] && plusMatch[1] !== '/dev/null') {
        return plusMatch[1];
    }
    const gitMatch = content.match(/^diff --git\s+\S+\s+(?:b\/)?([^\s\n]+)/m);
    return gitMatch?.[1];
};

const extractFenceTitle = (restInfo: string): string | undefined => {
    const trimmed = restInfo.trim();
    if (!trimmed) return undefined;
    const titleAttr = trimmed.match(/(?:title|file|filename)=["']([^"']+)["']/i);
    if (titleAttr?.[1]) return titleAttr[1].trim();
    const cleaned = trimmed.replace(/^["']|["']$/g, '').trim();
    return cleaned || undefined;
};

// --- Line-level helpers ---

const isHorizontalRule = (line: string): boolean => {
    const t = line.trim();
    if (t.length < 3) return false;
    return /^([-*_])(?:\s*\1){2,}\s*$/.test(t);
};

const isTableDelimiterRow = (line: string): boolean => {
    const t = line.trim();
    if (!t || !t.includes('-') || !t.includes('|')) return false;
    return /^\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)+\|?[ \t]*$/.test(t) ||
        /^\|[ \t]*:?-{1,}:?[ \t]*\|[ \t]*$/.test(t);
};

const TASK_ITEM_REGEX = /^[ \t]*[-*+]\s+\[[ xX]\]\s+.+$/;
const LIST_ITEM_REGEX = /^[ \t]*(?:[-*+]|\d+\.)\s+.+$/;

const isTaskItemLine = (line: string): boolean => TASK_ITEM_REGEX.test(line);

const isStandardListItemLine = (line: string): boolean =>
    !isHorizontalRule(line) && !isTaskItemLine(line) && LIST_ITEM_REGEX.test(line);

const parseStandaloneImageLine = (
    line: string,
): { url: string; alt: string } | null => {
    const t = line.trim();
    if (!t) return null;

    const mdMatch = t.match(
        /^!\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^()\s]+(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"([^"\n]*)")?\s*\)$/,
    );
    if (mdMatch) {
        let url = mdMatch[2].trim();
        if (url.startsWith('<') && url.endsWith('>')) {
            url = url.slice(1, -1).trim();
        }
        const alt = (mdMatch[1] || mdMatch[3] || '').trim();
        if (url) {
            return { url, alt };
        }
    }

    if (
        /^(?:https?:\/\/\S+\.(?:png|jpe?g|webp|gif)(?:\?\S*)?|data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+)$/i.test(
            t,
        )
    ) {
        return { url: t, alt: '' };
    }

    return null;
};

const parseCalloutContent = (
    innerLines: string[],
): { kind: CalloutKind; body: string } | null => {
    const firstIdx = innerLines.findIndex((l) => l.trim().length > 0);
    if (firstIdx < 0) return null;

    const firstLine = innerLines[firstIdx].trim();
    const ghMatch = firstLine.match(
        /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s+(.*))?$/i,
    );
    if (ghMatch) {
        const kind = ghMatch[1].toLowerCase() as CalloutKind;
        const remainder = (ghMatch[2] || '').trim();
        const nextLines = [...innerLines];
        if (remainder) {
            nextLines[firstIdx] = remainder;
        } else {
            nextLines.splice(firstIdx, 1);
        }
        return { kind, body: nextLines.join('\n').trim() };
    }

    const boldMatch = firstLine.match(
        /^\*\*(Note|Tip|Important|Warning|Caution):?\*\*\s*:?\s*(.*)$/i,
    );
    if (boldMatch) {
        const kind = boldMatch[1].toLowerCase() as CalloutKind;
        const remainder = (boldMatch[2] || '').trim();
        const nextLines = [...innerLines];
        if (remainder) {
            nextLines[firstIdx] = remainder;
        } else {
            nextLines.splice(firstIdx, 1);
        }
        return { kind, body: nextLines.join('\n').trim() };
    }

    return null;
};

// --- Prose / non-fenced segment scanner ---

const parsePlainSegment = (
    segment: string,
    counter: { value: number },
): MessageBlock[] => {
    const blocks: MessageBlock[] = [];
    const lines = segment.split('\n');
    let textBuffer: string[] = [];

    const flushText = () => {
        if (textBuffer.length === 0) return;
        let start = 0;
        let end = textBuffer.length - 1;
        while (start <= end && textBuffer[start].trim() === '') start++;
        while (end >= start && textBuffer[end].trim() === '') end--;
        if (start <= end) {
            const joined = textBuffer.slice(start, end + 1).join('\n');
            const trimmed = joined.trim();
            if (trimmed.length > 0) {
                if (isStandaloneJson(trimmed)) {
                    blocks.push({
                        id: `block-${counter.value++}`,
                        type: 'json',
                        content: trimmed,
                    });
                } else {
                    blocks.push({
                        id: `block-${counter.value++}`,
                        type: 'text',
                        content: joined,
                    });
                }
            }
        }
        textBuffer = [];
    };

    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        // 1. Display Math: $$ ... $$ or \[ ... \]
        if (trimmed.startsWith('$$')) {
            if (trimmed.endsWith('$$') && trimmed.length > 4) {
                flushText();
                blocks.push({
                    id: `block-${counter.value++}`,
                    type: 'math',
                    content: trimmed.slice(2, -2).trim(),
                });
                i++;
                continue;
            }
            flushText();
            const firstAfterOpen = trimmed.slice(2);
            const mathLines: string[] = firstAfterOpen ? [firstAfterOpen] : [];
            let j = i + 1;
            let closed = false;
            while (j < lines.length) {
                const candidate = lines[j];
                const candTrim = candidate.trim();
                if (candTrim.endsWith('$$')) {
                    const beforeClose = candTrim.slice(0, -2).trimEnd();
                    if (beforeClose) mathLines.push(beforeClose);
                    closed = true;
                    j++;
                    break;
                }
                mathLines.push(candidate);
                j++;
            }
            const mathBody = mathLines.join('\n').trim();
            if (mathBody || closed) {
                blocks.push({
                    id: `block-${counter.value++}`,
                    type: 'math',
                    content: mathBody,
                });
            }
            i = j;
            continue;
        }

        if (trimmed.startsWith('\\[')) {
            if (trimmed.endsWith('\\]') && trimmed.length > 4) {
                flushText();
                blocks.push({
                    id: `block-${counter.value++}`,
                    type: 'math',
                    content: trimmed.slice(2, -2).trim(),
                });
                i++;
                continue;
            }
            flushText();
            const firstAfterOpen = trimmed.slice(2);
            const mathLines: string[] = firstAfterOpen ? [firstAfterOpen] : [];
            let j = i + 1;
            let closed = false;
            while (j < lines.length) {
                const candidate = lines[j];
                const candTrim = candidate.trim();
                if (candTrim.endsWith('\\]')) {
                    const beforeClose = candTrim.slice(0, -2).trimEnd();
                    if (beforeClose) mathLines.push(beforeClose);
                    closed = true;
                    j++;
                    break;
                }
                mathLines.push(candidate);
                j++;
            }
            const mathBody = mathLines.join('\n').trim();
            if (mathBody || closed) {
                blocks.push({
                    id: `block-${counter.value++}`,
                    type: 'math',
                    content: mathBody,
                });
            }
            i = j;
            continue;
        }

        // 2. Markdown Table (header row with | followed by delimiter row)
        if (
            line.includes('|') &&
            i + 1 < lines.length &&
            isTableDelimiterRow(lines[i + 1])
        ) {
            flushText();
            const tableLines = [line, lines[i + 1]];
            let j = i + 2;
            while (j < lines.length && lines[j].trim() !== '' && lines[j].includes('|')) {
                tableLines.push(lines[j]);
                j++;
            }
            blocks.push({
                id: `block-${counter.value++}`,
                type: 'table',
                content: tableLines.join('\n').trim(),
            });
            i = j;
            continue;
        }

        // 3. Horizontal rule
        if (isHorizontalRule(line)) {
            flushText();
            blocks.push({
                id: `block-${counter.value++}`,
                type: 'horizontalRule',
                content: '',
            });
            i++;
            continue;
        }

        // 4. Standalone Image
        const img = parseStandaloneImageLine(line);
        if (img) {
            flushText();
            blocks.push({
                id: `block-${counter.value++}`,
                type: 'image',
                content: img.url,
                alt: img.alt,
            });
            i++;
            continue;
        }

        // 5. Blockquotes & Callouts
        if (line.trimStart().startsWith('>')) {
            flushText();
            const quoteLines: string[] = [];
            while (i < lines.length && lines[i].trimStart().startsWith('>')) {
                quoteLines.push(lines[i].trimStart().replace(/^>\s?/, ''));
                i++;
            }
            const callout = parseCalloutContent(quoteLines);
            if (callout) {
                blocks.push({
                    id: `block-${counter.value++}`,
                    type: 'callout',
                    calloutKind: callout.kind,
                    content: callout.body,
                });
            } else {
                const inner = quoteLines.join('\n');
                if (inner.trim().length > 0) {
                    blocks.push({
                        id: `block-${counter.value++}`,
                        type: 'blockquote',
                        content: inner,
                    });
                }
            }
            continue;
        }

        // 6. Task Lists (- [ ] / - [x])
        if (isTaskItemLine(line)) {
            flushText();
            const taskLines: string[] = [line];
            i++;
            while (i < lines.length) {
                if (isTaskItemLine(lines[i])) {
                    taskLines.push(lines[i]);
                    i++;
                } else if (
                    lines[i].trim() === '' &&
                    i + 1 < lines.length &&
                    isTaskItemLine(lines[i + 1])
                ) {
                    i++;
                } else {
                    break;
                }
            }
            blocks.push({
                id: `block-${counter.value++}`,
                type: 'taskList',
                content: taskLines.join('\n'),
            });
            continue;
        }

        // 7. Bullet & Ordered Lists
        if (isStandardListItemLine(line)) {
            flushText();
            const listLines: string[] = [line];
            i++;
            while (i < lines.length) {
                const cur = lines[i];
                if (isStandardListItemLine(cur)) {
                    listLines.push(cur);
                    i++;
                } else if (
                    /^[ \t]{2,}\S/.test(cur) &&
                    !isTaskItemLine(cur) &&
                    !isHorizontalRule(cur) &&
                    !cur.trimStart().startsWith('>')
                ) {
                    // Wrapped continuation line indented under previous item
                    listLines.push(cur);
                    i++;
                } else if (
                    cur.trim() === '' &&
                    i + 1 < lines.length &&
                    isStandardListItemLine(lines[i + 1])
                ) {
                    // Loose list item separator
                    i++;
                } else {
                    break;
                }
            }
            blocks.push({
                id: `block-${counter.value++}`,
                type: 'list',
                content: listLines.join('\n'),
            });
            continue;
        }

        // 8. Normal text line
        textBuffer.push(line);
        i++;
    }

    flushText();
    return blocks;
};

// --- Top-level fence, thinking & details scanner ---

const FIND_THINK_REGEX = /<(think|thinking|reasoning)\b[^>]*>/i;
const FIND_DETAILS_REGEX = /(?:^|\n)([ \t]*<details(?:\s+[^>]*)?>)/i;
const FIND_FENCE_REGEX = /(?:^|\n)([ \t]{0,3}(`{3,}|~{3,})[^\n]*)/;

const findClosingDetails = (src: string, fromPos: number): { endIdx: number; closeLen: number } | null => {
    const tagRegex = /<\/?details\b[^>]*>/gi;
    tagRegex.lastIndex = fromPos;
    let depth = 1;
    let match: RegExpExecArray | null;
    while ((match = tagRegex.exec(src)) !== null) {
        if (match[0].toLowerCase().startsWith('</')) {
            depth--;
            if (depth === 0) {
                return { endIdx: match.index, closeLen: match[0].length };
            }
        } else {
            depth++;
        }
    }
    return null;
};

const routeFencedBlock = (
    infoString: string,
    rawBody: string,
    counter: { value: number },
): MessageBlock => {
    const trimmedInfo = infoString.trim();
    const spaceIdx = trimmedInfo.search(/\s/);
    const lang = (spaceIdx >= 0 ? trimmedInfo.slice(0, spaceIdx) : trimmedInfo).toLowerCase();
    const title = spaceIdx >= 0 ? extractFenceTitle(trimmedInfo.slice(spaceIdx + 1)) : undefined;
    const body = rawBody.replace(/\n$/, '');

    if (TERMINAL_LANGUAGES.has(lang)) {
        return {
            id: `block-${counter.value++}`,
            type: 'terminal',
            content: body,
            language: lang,
        };
    }

    if (DIFF_LANGUAGES.has(lang) || (!lang && looksLikeDiff(body))) {
        return {
            id: `block-${counter.value++}`,
            type: 'diff',
            content: body,
            language: lang || 'diff',
            alt: title || extractDiffFilename(body),
        };
    }

    if (lang === 'csv' || lang === 'tsv') {
        return {
            id: `block-${counter.value++}`,
            type: 'csv',
            content: body,
            language: lang,
            alt: title,
        };
    }

    if (lang === 'mermaid') {
        return {
            id: `block-${counter.value++}`,
            type: 'mermaid',
            content: body,
            language: lang,
            alt: title,
        };
    }

    if (lang === 'json') {
        return {
            id: `block-${counter.value++}`,
            type: isStandaloneJson(body) ? 'json' : 'code',
            content: body,
            language: 'json',
        };
    }

    return {
        id: `block-${counter.value++}`,
        type: 'code',
        content: body,
        language: lang,
        alt: title,
    };
};

// --- Main parser ---

export const parseMessage = (text: string): MessageBlock[] => {
    const blocks: MessageBlock[] = [];
    if (!text) return blocks;

    const src = text.replace(/\r\n/g, '\n');
    const counter = { value: 0 };
    let pos = 0;

    while (pos < src.length) {
        const rest = src.slice(pos);

        const thinkMatch = FIND_THINK_REGEX.exec(rest);
        const detailsMatch = FIND_DETAILS_REGEX.exec(rest);
        const fenceMatch = FIND_FENCE_REGEX.exec(rest);

        const thinkIdx = thinkMatch ? pos + thinkMatch.index : Infinity;
        const detailsIdx = detailsMatch
            ? pos + detailsMatch.index + (detailsMatch[0].startsWith('\n') ? 1 : 0)
            : Infinity;
        const fenceIdx = fenceMatch
            ? pos + fenceMatch.index + (fenceMatch[0].startsWith('\n') ? 1 : 0)
            : Infinity;

        const nextIdx = Math.min(thinkIdx, detailsIdx, fenceIdx);

        if (nextIdx === Infinity) {
            blocks.push(...parsePlainSegment(rest, counter));
            break;
        }

        if (nextIdx > pos) {
            blocks.push(...parsePlainSegment(src.slice(pos, nextIdx), counter));
        }

        if (nextIdx === thinkIdx && thinkMatch) {
            const tagName = thinkMatch[1].toLowerCase();
            const openEnd = nextIdx + thinkMatch[0].length;
            const closeRegex = new RegExp(`</${tagName}>`, 'i');
            const closeMatch = closeRegex.exec(src.slice(openEnd));
            const inner = closeMatch
                ? src.slice(openEnd, openEnd + closeMatch.index)
                : src.slice(openEnd);

            blocks.push({
                id: `block-${counter.value++}`,
                type: 'think',
                content: inner.trim(),
            });

            pos = closeMatch ? openEnd + closeMatch.index + closeMatch[0].length : src.length;
            continue;
        }

        if (nextIdx === detailsIdx && detailsMatch) {
            const openTagLen = detailsMatch[1].length;
            const openEnd = nextIdx + openTagLen;
            const closeInfo = findClosingDetails(src, openEnd);
            const rawInner = closeInfo
                ? src.slice(openEnd, closeInfo.endIdx)
                : src.slice(openEnd);

            const summaryMatch = rawInner.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
            const summaryText = summaryMatch
                ? summaryMatch[1].replace(/<[^>]+>/g, '').trim()
                : 'Details';
            const innerBody = summaryMatch
                ? rawInner.replace(summaryMatch[0], '').trim()
                : rawInner.trim();

            blocks.push({
                id: `block-${counter.value++}`,
                type: 'details',
                content: innerBody,
                alt: summaryText || 'Details',
            });

            pos = closeInfo ? closeInfo.endIdx + closeInfo.closeLen : src.length;
            continue;
        }

        if (nextIdx === fenceIdx && fenceMatch) {
            const lineEndRel = src.indexOf('\n', nextIdx);
            const openLine = lineEndRel >= 0 ? src.slice(nextIdx, lineEndRel) : src.slice(nextIdx);
            const fenceTokens = openLine.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
            const fenceMarker = fenceTokens ? fenceTokens[1] : '```';
            const infoString = fenceTokens ? fenceTokens[2] : '';
            const fenceChar = fenceMarker[0];
            const fenceLen = fenceMarker.length;

            if (lineEndRel < 0) {
                // Only opening fence line typed so far
                blocks.push(routeFencedBlock(infoString, '', counter));
                pos = src.length;
                continue;
            }

            let scanPos = lineEndRel + 1;
            const closeLineRegex = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
            let bodyEnd = src.length;
            let afterFencePos = src.length;

            while (scanPos <= src.length) {
                const nextNl = src.indexOf('\n', scanPos);
                const candidateLine = nextNl >= 0 ? src.slice(scanPos, nextNl) : src.slice(scanPos);
                if (closeLineRegex.test(candidateLine)) {
                    bodyEnd = scanPos;
                    afterFencePos = nextNl >= 0 ? nextNl + 1 : src.length;
                    break;
                }
                if (nextNl < 0) break;
                scanPos = nextNl + 1;
            }

            blocks.push(routeFencedBlock(infoString, src.slice(lineEndRel + 1, bodyEnd), counter));
            pos = afterFencePos;
            continue;
        }
    }

    return blocks;
};
