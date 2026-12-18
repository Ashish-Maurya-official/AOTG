export interface FenceInfo {
  marker: '`' | '~';
  length: number;
  indentPrefix: string;
  info: string;
}

export interface CodeSpanSegment {
  type: 'text' | 'code';
  text: string;
  raw: string;
}

export const THINK_TAG_NAMES_RE = /<(think|thought|thinking|reasoning)\b[^>]*>/i;
export const CHANNEL_THOUGHT_OPEN_RE = /<\|channel\|?>thought\b[ \t]*/i;
export const CHANNEL_THOUGHT_CLOSE_RE = /(?:<channel\|>|<\|channel\|>|<\|end\|>)/i;

const CONTAINER_PREFIX_RE = /^([ \t>]*)/;
const OPENING_FENCE_RE = /^(`{3,}|~{3,})(.*)$/;
const CLOSING_FENCE_RE = /^(`{3,}|~{3,})[ \t]*$/;
const BREAK_TAG_RE = /<br[ \t]*\/?>/gi;

const countPrecedingBackslashes = (text: string, index: number): number => {
  let count = 0;
  let pos = index - 1;
  while (pos >= 0 && text[pos] === '\\') {
    count++;
    pos--;
  }
  return count;
};

/**
 * CommonMark fenced code opener supporting optional blockquote/list container prefixes.
 * Rejects backtick fences whose info string contains another backtick (which is a single-line code span).
 */
export const openingFence = (line: string): FenceInfo | undefined => {
  const prefixMatch = CONTAINER_PREFIX_RE.exec(line);
  const indentPrefix = prefixMatch ? prefixMatch[1] : '';
  const body = line.slice(indentPrefix.length);
  const match = OPENING_FENCE_RE.exec(body);
  if (!match) return undefined;
  const marker = match[1][0] as '`' | '~';
  const info = match[2];
  if (marker === '`' && info.includes('`')) {
    return undefined;
  }
  return {
    marker,
    length: match[1].length,
    indentPrefix,
    info,
  };
};

export const closesFence = (line: string, fence: FenceInfo): boolean => {
  const prefixMatch = CONTAINER_PREFIX_RE.exec(line);
  const body = prefixMatch ? line.slice(prefixMatch[1].length) : line;
  const match = CLOSING_FENCE_RE.exec(body);
  return (
    match !== null &&
    match[1][0] === fence.marker &&
    match[1].length >= fence.length
  );
};

/**
 * Strips one matching container prefix (e.g. `> ` or indentation inside a blockquote/list)
 * from a fenced line so inner code/diff/mermaid blocks keep clean content.
 */
export const stripFenceContainerPrefix = (line: string, containerPrefix: string): string => {
  if (!containerPrefix) return line;
  if (line.startsWith(containerPrefix)) {
    return line.slice(containerPrefix.length);
  }
  if (containerPrefix.includes('>')) {
    return line.replace(/^[ \t]*(?:>[ \t]?)+/, '');
  }
  let idx = 0;
  while (idx < containerPrefix.length && idx < line.length && (line[idx] === ' ' || line[idx] === '\t')) {
    idx++;
  }
  return line.slice(idx);
};

/**
 * Splits a single line into plain text and balanced N-backtick inline code spans in O(n) time.
 */
export const splitInlineCodeSpans = (line: string): CodeSpanSegment[] => {
  if (!line.includes('`')) {
    return line ? [{ type: 'text', text: line, raw: line }] : [];
  }

  const runs: Array<{ start: number; end: number }> = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '`' || countPrecedingBackslashes(line, i) % 2 === 1) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < line.length && line[end] === '`') {
      end++;
    }
    runs.push({ start: i, end });
    i = end;
  }

  if (runs.length < 2) {
    return line ? [{ type: 'text', text: line, raw: line }] : [];
  }

  const closer = new Array<number>(runs.length).fill(-1);
  const lastOfLength = new Map<number, number>();
  for (let k = runs.length - 1; k >= 0; k--) {
    const len = runs[k].end - runs[k].start;
    closer[k] = lastOfLength.get(len) ?? -1;
    lastOfLength.set(len, k);
  }

  const segments: CodeSpanSegment[] = [];
  let cursor = 0;
  for (let k = 0; k < runs.length; k++) {
    const closeIdx = closer[k];
    if (closeIdx === -1) continue;
    const openRun = runs[k];
    const closeRun = runs[closeIdx];
    if (openRun.start > cursor) {
      const plain = line.slice(cursor, openRun.start);
      segments.push({ type: 'text', text: plain, raw: plain });
    }
    const raw = line.slice(openRun.start, closeRun.end);
    const inner = line.slice(openRun.end, closeRun.start);
    segments.push({ type: 'code', text: inner, raw });
    cursor = closeRun.end;
    k = closeIdx;
  }

  if (cursor < line.length) {
    const tail = line.slice(cursor);
    segments.push({ type: 'text', text: tail, raw: tail });
  }

  return segments;
};

/**
 * Replaces `<br>` tags outside fenced code blocks and N-backtick inline code spans.
 */
export const normalizeBreakTagsOutsideCode = (text: string, replacement = ' '): string => {
  if (!/<br/i.test(text)) {
    return text;
  }
  let fence: FenceInfo | undefined;
  return text
    .split('\n')
    .map((line) => {
      if (fence) {
        if (closesFence(line, fence)) {
          fence = undefined;
        }
        return line;
      }
      fence = openingFence(line);
      if (fence) return line;
      return splitInlineCodeSpans(line)
        .map((seg) => (seg.type === 'code' ? seg.raw : seg.raw.replace(BREAK_TAG_RE, replacement)))
        .join('');
    })
    .join('\n');
};

/**
 * Finds the first match of `regex` on `text` that lies outside inline N-backtick code spans.
 */
export const findRegexOutsideInlineCode = (
  text: string,
  regex: RegExp,
): RegExpExecArray | null => {
  if (!text.includes('`')) {
    if (regex.global) regex.lastIndex = 0;
    return regex.exec(text);
  }
  let offset = 0;
  const lines = text.split('\n');
  for (const line of lines) {
    for (const seg of splitInlineCodeSpans(line)) {
      if (seg.type === 'text') {
        if (regex.global) regex.lastIndex = 0;
        const match = regex.exec(seg.raw);
        if (match) {
          match.index = offset + match.index;
          return match;
        }
      }
      offset += seg.raw.length;
    }
    offset += 1;
  }
  return null;
};

/**
 * Splits a GFM table line on unescaped `|` separators outside backtick inline code spans.
 */
export const splitTableRow = (line: string): string[] => {
  const cells: string[] = [];
  let current = '';
  let inBackticks = 0;
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (
    trimmed.endsWith('|') &&
    countPrecedingBackslashes(trimmed, trimmed.length - 1) % 2 === 0
  ) {
    trimmed = trimmed.slice(0, -1);
  }

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|' && inBackticks === 0) {
      current += '|';
      i++;
      continue;
    }
    if (ch === '`' && countPrecedingBackslashes(trimmed, i) % 2 === 0) {
      let runEnd = i + 1;
      while (runEnd < trimmed.length && trimmed[runEnd] === '`') runEnd++;
      const runLen = runEnd - i;
      if (inBackticks === 0) {
        inBackticks = runLen;
      } else if (inBackticks === runLen) {
        inBackticks = 0;
      }
      current += trimmed.slice(i, runEnd);
      i = runEnd - 1;
      continue;
    }
    if (ch === '|' && inBackticks === 0) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
};

const LINK_OR_IMAGE_RE = /!?\[([^[\]\n]*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)/g;
const PAIRED_INLINE_MARKERS: Array<[RegExp, string]> = [
  [/\*\*(?=\S)([^*\n]*[^*\s])\*\*/g, '$1'],
  [/__(?=\S)([^_\n]*[^_\s])__/g, '$1'],
  [/~~(?=\S)([^~\n]*[^~\s])~~/g, '$1'],
  [/[=]=(?=\S)([^=\n]*[^=\s])==/g, '$1'],
  [/<kbd>([^<\n]+)<\/kbd>/gi, '$1'],
  [/(^|[^\w*])\*(?=[^\s*])([^*\n]*[^*\s])\*(?![\w*])/g, '$1$2'],
  [/(^|[^\w_])_(?=[^\s_])([^_\n]*[^_\s])_(?![\w_])/g, '$1$2'],
];

const stripBlockMarkers = (line: string): string =>
  line
    .replace(/^\s{0,3}(>\s?)+/, '')
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '');

const stripInlineMarkers = (text: string): string =>
  PAIRED_INLINE_MARKERS.reduce(
    (out, [pattern, repl]) => out.replace(pattern, repl),
    text.replace(LINK_OR_IMAGE_RE, '$1'),
  );

/**
 * Converts markdown to readable plain text in O(n) time without stripping code contents.
 */
export const markdownToPlainText = (markdown: string): string => {
  if (!markdown) return '';
  let fence: FenceInfo | undefined;
  return normalizeBreakTagsOutsideCode(markdown)
    .split('\n')
    .map((line) => {
      if (fence) {
        if (closesFence(line, fence)) {
          fence = undefined;
          return '';
        }
        return line;
      }
      fence = openingFence(line);
      if (fence) return '';
      const stripped = stripBlockMarkers(line);
      return splitInlineCodeSpans(stripped)
        .map((seg) => (seg.type === 'code' ? seg.text : stripInlineMarkers(seg.text)))
        .join('');
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
};

export interface ThinkingInspectionResult {
  stripped: string;
  hasThinking: boolean;
  hasUnclosedThinking: boolean;
}

/**
 * Inspects and strips `<think|thought|thinking|reasoning>` and `<|channel>thought` blocks
 * outside fenced code blocks and N-backtick inline code spans.
 */
export const inspectThinkingBlocks = (text: string): ThinkingInspectionResult => {
  if (!text) {
    return { stripped: text, hasThinking: false, hasUnclosedThinking: false };
  }
  const hasCandidate =
    /<(?:think|thought|thinking|reasoning)\b|<\|channel\|?>thought\b/i.test(text);
  if (!hasCandidate) {
    return { stripped: text, hasThinking: false, hasUnclosedThinking: false };
  }

  let fence: FenceInfo | undefined;
  let activeXmlTag: string | null = null;
  let activeChannel = false;
  let hasThinking = false;
  const outputLines: string[] = [];

  for (const line of text.split('\n')) {
    if (!activeXmlTag && !activeChannel) {
      if (fence) {
        outputLines.push(line);
        if (closesFence(line, fence)) {
          fence = undefined;
        }
        continue;
      }
      fence = openingFence(line);
      if (fence) {
        outputLines.push(line);
        continue;
      }
    }

    let pos = 0;
    let outLine = '';
    let strippedAnythingOnLine = false;

    while (pos < line.length) {
      const rest = line.slice(pos);
      if (activeXmlTag) {
        strippedAnythingOnLine = true;
        const closeRe = new RegExp(`</${activeXmlTag}\\s*>`, 'i');
        const closeMatch = closeRe.exec(rest);
        if (!closeMatch) {
          pos = line.length;
          break;
        }
        pos += closeMatch.index + closeMatch[0].length;
        activeXmlTag = null;
        continue;
      }

      if (activeChannel) {
        strippedAnythingOnLine = true;
        const closeMatch = CHANNEL_THOUGHT_CLOSE_RE.exec(rest);
        if (!closeMatch) {
          pos = line.length;
          break;
        }
        pos += closeMatch.index + closeMatch[0].length;
        activeChannel = false;
        continue;
      }

      const segments = splitInlineCodeSpans(rest);
      let openedThink = false;
      for (const seg of segments) {
        if (seg.type === 'code') {
          outLine += seg.raw;
          pos += seg.raw.length;
          continue;
        }
        const xmlMatch = THINK_TAG_NAMES_RE.exec(seg.text);
        const channelMatch = CHANNEL_THOUGHT_OPEN_RE.exec(seg.text);

        let openerKind: 'xml' | 'channel' | null = null;
        let openerMatch: RegExpExecArray | null = null;
        if (xmlMatch && (!channelMatch || xmlMatch.index <= channelMatch.index)) {
          openerKind = 'xml';
          openerMatch = xmlMatch;
        } else if (channelMatch) {
          openerKind = 'channel';
          openerMatch = channelMatch;
        }

        if (!openerMatch || !openerKind) {
          outLine += seg.text;
          pos += seg.raw.length;
          continue;
        }

        hasThinking = true;
        strippedAnythingOnLine = true;
        outLine += seg.text.slice(0, openerMatch.index);
        pos += openerMatch.index + openerMatch[0].length;

        if (openerKind === 'xml') {
          if (!openerMatch[0].trimEnd().endsWith('/>')) {
            activeXmlTag = openerMatch[1].toLowerCase();
          }
        } else {
          activeChannel = true;
        }
        openedThink = true;
        break;
      }

      if (!openedThink) {
        break;
      }
    }

    if (outLine.length > 0 || !strippedAnythingOnLine) {
      if (!activeXmlTag && !activeChannel && line === '' && !strippedAnythingOnLine) {
        outputLines.push('');
      } else if (outLine.length > 0 || (line === '' && !activeXmlTag && !activeChannel)) {
        outputLines.push(outLine);
      }
    }
  }

  return {
    stripped: outputLines.join('\n'),
    hasThinking,
    hasUnclosedThinking: activeXmlTag !== null || activeChannel,
  };
};

/**
 * Removes thinking tags and surrounding Markdown code fences (`\`\`\`json` / `\`\`\``)
 * from raw model output so downstream JSON extractors see clean text.
 */
export const stripThinkingAndCodeFences = (raw: string): string => {
  let cleaned = inspectThinkingBlocks(raw).stripped.trim();
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3);
  }
  return cleaned.trim();
};

/**
 * Extracts and parses the outermost `{ ... }` JSON object from model output,
 * stripping `<think>` blocks and Markdown code fences first. Returns `null` on failure
 * or when the parsed value is not a plain object.
 */
export function extractJsonObjectFromModelOutput<T extends Record<string, unknown> = Record<string, unknown>>(
  raw: string,
): T | null {
  const cleaned = stripThinkingAndCodeFences(raw);
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}
