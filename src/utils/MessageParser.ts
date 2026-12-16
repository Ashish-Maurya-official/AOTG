import {
    CHANNEL_THOUGHT_CLOSE_RE,
    CHANNEL_THOUGHT_OPEN_RE,
    THINK_TAG_NAMES_RE,
    closesFence,
    findRegexOutsideInlineCode,
    openingFence,
    splitTableRow,
    stripFenceContainerPrefix,
    type FenceInfo,
} from './codeFenceAndBreak';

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
    'console',
    'pwsh',
    'bat',
    'batch',
    'dos',
    'shellscript',
    'sh-session',
    'shell-session',
    'term',
]);

const DIFF_LANGUAGES = new Set(['diff', 'patch', 'gitdiff', 'udiff']);

// --- JSON Detection (conservative) ---

const isStandaloneJson = (text: string): boolean => {
    const trimmed = text.trim();
    const isObj = trimmed.startsWith('{') && trimmed.endsWith('}');
    const isArr = trimmed.startsWith('[') && trimmed.endsWith(']');
    if (!isObj && !isArr) return false;
    if (trimmed === '{}' || trimmed === '[]') return false;
    try {
        const parsed = JSON.parse(trimmed);
        if (typeof parsed !== 'object' || parsed === null) return false;
        if (
            Array.isArray(parsed) &&
            !trimmed.includes('\n') &&
            parsed.every((item) => typeof item === 'number')
        ) {
            return false;
        }
        return true;
    } catch {
        return false;
    }
};

// --- Diff, Mermaid, HTML & Fence Helpers ---

const looksLikeDiff = (content: string): boolean => {
    const hasHeaders = /^---\s+\S+/m.test(content) && /^\+\+\+\s+\S+/m.test(content);
    const hasHunk = /^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/m.test(content);
    const hasGitDiff =
        /^diff --git\s+\S+\s+\S+/m.test(content) &&
        /^(?:index\s+|new file mode|deleted file mode|---\s+|@@\s+)/m.test(content);
    return hasHeaders || hasHunk || hasGitDiff;
};

const looksLikeMermaid = (content: string): boolean => {
    const lines = content
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('%%'));
    if (lines.length < 2) return false;
    if (!/^(?:flowchart|graph|sequencediagram|statediagram(?:-v2)?|classdiagram|erdiagram)\b/i.test(lines[0])) {
        return false;
    }
    const body = lines.slice(1).join('\n');
    return /(?:-->|-.->|==>|---|--|<<|->>|-->>|\|\|--|o\{|participant\b|state\b|class\b)/.test(body);
};

const looksLikeHtml = (content: string): boolean => {
    const trimmed = content.trim();
    return /^<!doctype\s+html\b/i.test(trimmed) || /^<html(?:\s+[^>]*)?>/i.test(trimmed);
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

const hasUnescapedTablePipe = (line: string): boolean =>
    /^\s*\|/.test(line) || splitTableRow(line).length > 1;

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

        const beginEnvMatch = trimmed.match(/^\\begin\{(equation|align|aligned|gather|gathered|cases)(\*?)\}/);
        if (beginEnvMatch) {
            const envFull = `${beginEnvMatch[1]}${beginEnvMatch[2]}`;
            const endToken = `\\end{${envFull}}`;
            flushText();
            if (trimmed.endsWith(endToken) && trimmed.length > beginEnvMatch[0].length + endToken.length) {
                blocks.push({
                    id: `block-${counter.value++}`,
                    type: 'math',
                    content: trimmed,
                });
                i++;
                continue;
            }
            const mathLines: string[] = [line];
            let j = i + 1;
            while (j < lines.length) {
                mathLines.push(lines[j]);
                if (lines[j].includes(endToken)) {
                    j++;
                    break;
                }
                j++;
            }
            blocks.push({
                id: `block-${counter.value++}`,
                type: 'math',
                content: mathLines.join('\n').trim(),
            });
            i = j;
            continue;
        }

        // 2. Markdown Table (header row with unescaped | matching delimiter column count)
        if (
            hasUnescapedTablePipe(line) &&
            i + 1 < lines.length &&
            isTableDelimiterRow(lines[i + 1]) &&
            splitTableRow(line).length === splitTableRow(lines[i + 1]).length
        ) {
            flushText();
            const tableLines = [line, lines[i + 1]];
            let j = i + 2;
            while (j < lines.length && lines[j].trim() !== '' && hasUnescapedTablePipe(lines[j])) {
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

        // 2b. Standalone single-line or multi-line JSON block inside prose
        const canStartSingleJson =
            (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
            (trimmed.startsWith('[') && trimmed.endsWith(']'));
        if (canStartSingleJson && isStandaloneJson(trimmed)) {
            flushText();
            blocks.push({
                id: `block-${counter.value++}`,
                type: 'json',
                content: trimmed,
            });
            i++;
            continue;
        }

        const canStartMultilineJson =
            trimmed === '{' ||
            trimmed === '[' ||
            /^\{["'][^"'\n]+["']\s*:/.test(trimmed) ||
            /^\[\s*\{/.test(trimmed);
        if (canStartMultilineJson && !isStandaloneJson(trimmed)) {
            const closeChar = trimmed.startsWith('{') ? '}' : ']';
            const candidateLines: string[] = [trimmed];
            let matchedSlice: string | null = null;
            let matchedEnd = i;
            for (let j = i + 1; j < lines.length && j - i < 200; j++) {
                candidateLines.push(lines[j]);
                const endTrim = lines[j].trimEnd();
                if (endTrim.endsWith(closeChar)) {
                    const joinedCandidate = candidateLines.join('\n').trim();
                    if (isStandaloneJson(joinedCandidate)) {
                        matchedSlice = joinedCandidate;
                        matchedEnd = j;
                        break;
                    }
                }
            }
            if (matchedSlice) {
                flushText();
                blocks.push({
                    id: `block-${counter.value++}`,
                    type: 'json',
                    content: matchedSlice,
                });
                i = matchedEnd + 1;
                continue;
            }
        }

        // 3. Setext headings (Title\n=== or Subtitle\n--- without preceding blank line) & Horizontal rule
        if (
            textBuffer.length > 0 &&
            textBuffer[textBuffer.length - 1].trim().length > 0 &&
            !/^\s*#{1,6}\s/.test(textBuffer[textBuffer.length - 1]) &&
            /^(?:={3,}|-{3,})\s*$/.test(trimmed)
        ) {
            const lastIdx = textBuffer.length - 1;
            const prefix = trimmed.startsWith('=') ? '# ' : '## ';
            textBuffer[lastIdx] = `${prefix}${textBuffer[lastIdx].trim()}`;
            i++;
            continue;
        }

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

// --- Top-level fence, thinking, HTML document & details scanner ---

const FIND_DETAILS_REGEX = /(?:^|\n)([ \t]*<details(?:\s+[^>]*)?>)/i;

const findNextFenceOpener = (
    src: string,
    fromPos: number,
): { index: number; lineEnd: number; fence: FenceInfo } | null => {
    let cursor = fromPos;
    while (cursor < src.length) {
        const nextNl = src.indexOf('\n', cursor);
        const lineEnd = nextNl >= 0 ? nextNl : src.length;
        const line = src.slice(cursor, lineEnd);
        const fence = openingFence(line);
        if (fence) {
            return { index: cursor, lineEnd, fence };
        }
        if (nextNl < 0) break;
        cursor = nextNl + 1;
    }
    return null;
};

const findNextHtmlDocOpener = (
    src: string,
    fromPos: number,
): { index: number; endIdx: number } | null => {
    let cursor = fromPos;
    while (cursor < src.length) {
        const nextNl = src.indexOf('\n', cursor);
        const lineEnd = nextNl >= 0 ? nextNl : src.length;
        const line = src.slice(cursor, lineEnd);
        const trimmed = line.trim();
        if (/^(?:<!doctype\s+html\b|<html(?:\s+[^>]*)?>)/i.test(trimmed)) {
            const tail = src.slice(cursor);
            const closeMatch = /<\/html\s*>/i.exec(tail);
            if (closeMatch) {
                return { index: cursor, endIdx: cursor + closeMatch.index + closeMatch[0].length };
            }
            const isStandaloneLine = /^(?:<!doctype\s+html[^>]*>|<html\b[^>]*>)$/i.test(trimmed);
            if (isStandaloneLine && /<(?:head|body|style|div|main|section|script|h1|meta|title)\b/i.test(tail)) {
                return { index: cursor, endIdx: src.length };
            }
        }
        if (nextNl < 0) break;
        cursor = nextNl + 1;
    }
    return null;
};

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

    if (lang === 'mermaid' || (!lang && looksLikeMermaid(body))) {
        return {
            id: `block-${counter.value++}`,
            type: 'mermaid',
            content: body,
            language: lang || 'mermaid',
            alt: title,
        };
    }

    if (lang === 'json' || (!lang && isStandaloneJson(body))) {
        return {
            id: `block-${counter.value++}`,
            type: isStandaloneJson(body) ? 'json' : 'code',
            content: body,
            language: 'json',
        };
    }

    const resolvedLang = !lang && looksLikeHtml(body) ? 'html' : lang;

    return {
        id: `block-${counter.value++}`,
        type: 'code',
        content: body,
        language: resolvedLang,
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

        const thinkMatch = findRegexOutsideInlineCode(rest, THINK_TAG_NAMES_RE);
        const channelMatch = findRegexOutsideInlineCode(rest, CHANNEL_THOUGHT_OPEN_RE);
        const detailsMatch = FIND_DETAILS_REGEX.exec(rest);
        const fenceInfo = findNextFenceOpener(src, pos);
        const htmlDocInfo = findNextHtmlDocOpener(src, pos);

        const thinkIdx = thinkMatch ? pos + thinkMatch.index : Infinity;
        const channelIdx = channelMatch ? pos + channelMatch.index : Infinity;
        const detailsIdx = detailsMatch
            ? pos + detailsMatch.index + (detailsMatch[0].startsWith('\n') ? 1 : 0)
            : Infinity;
        const fenceIdx = fenceInfo ? fenceInfo.index : Infinity;
        const htmlIdx = htmlDocInfo ? htmlDocInfo.index : Infinity;

        const nextIdx = Math.min(thinkIdx, channelIdx, detailsIdx, fenceIdx, htmlIdx);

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

        if (nextIdx === channelIdx && channelMatch) {
            const openEnd = nextIdx + channelMatch[0].length;
            const closeMatch = CHANNEL_THOUGHT_CLOSE_RE.exec(src.slice(openEnd));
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

        if (nextIdx === fenceIdx && fenceInfo) {
            const { lineEnd, fence } = fenceInfo;
            if (lineEnd >= src.length) {
                blocks.push(routeFencedBlock(fence.info, '', counter));
                pos = src.length;
                continue;
            }

            let scanPos = lineEnd + 1;
            const bodyLines: string[] = [];
            let afterFencePos = src.length;

            while (scanPos <= src.length) {
                const nextNl = src.indexOf('\n', scanPos);
                const candidateLine = nextNl >= 0 ? src.slice(scanPos, nextNl) : src.slice(scanPos);
                if (closesFence(candidateLine, fence)) {
                    afterFencePos = nextNl >= 0 ? nextNl + 1 : src.length;
                    break;
                }
                bodyLines.push(stripFenceContainerPrefix(candidateLine, fence.indentPrefix));
                if (nextNl < 0) break;
                scanPos = nextNl + 1;
            }

            blocks.push(routeFencedBlock(fence.info, bodyLines.join('\n'), counter));
            pos = afterFencePos;
            continue;
        }

        if (nextIdx === htmlIdx && htmlDocInfo) {
            blocks.push({
                id: `block-${counter.value++}`,
                type: 'code',
                content: src.slice(htmlDocInfo.index, htmlDocInfo.endIdx).trim(),
                language: 'html',
            });
            pos = htmlDocInfo.endIdx;
            continue;
        }
    }

    return blocks;
};
