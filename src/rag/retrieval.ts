export interface EvidenceChunk {
  index: number;
  text: string;
  metadata: string;
  headingPath?: string[];
}

export interface ChunkTextOptions {
  overlapChars?: number;
  preserveHeaders?: boolean;
}

export interface Retriever {
  retrieve(query: string, chunks: EvidenceChunk[], limit: number): EvidenceChunk[];
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'is', 'are', 'was', 'were', 'what', 'which', 'of', 'for', 'to', 'in', 'and', 'है', 'हैं', 'का', 'की', 'के', 'में', 'क्या']);
const LOCATOR_TAG_RE = /^\[(?:Page|Sheet|Slide) \d+\]/i;
const MARKDOWN_HEADING_RE = /^(#{1,6})\s+(.+)$/;

function terms(text: string): string[] {
  return (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter(term => !STOP_WORDS.has(term));
}

function truncateText(text: string, limit: number): string {
  let end = Math.min(text.length, Math.max(0, Math.floor(limit)));
  if (end > 0 && end < text.length && text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end--;
  return text.slice(0, end);
}

/**
 * Finds the best natural break index (paragraph, line, sentence, or word) inside maxLen.
 * Falls back to UTF-16 surrogate-safe truncation when no break character exists.
 */
function findBoundarySplitEnd(text: string, maxLen: number): number {
  const safeMax = truncateText(text, maxLen).length;
  if (text.length <= safeMax || safeMax <= 0) return text.length;

  const minFloor = Math.max(1, Math.floor(safeMax * 0.5));
  const paraBreak = text.lastIndexOf('\n\n', safeMax);
  if (paraBreak >= minFloor) return paraBreak;

  const lineBreak = text.lastIndexOf('\n', safeMax);
  if (lineBreak >= minFloor) return lineBreak;

  for (let i = safeMax - 1; i >= minFloor; i -= 1) {
    const ch = text[i];
    const next = text[i + 1];
    if ((ch === '.' || ch === '?' || ch === '!' || ch === '।') && (!next || /\s/.test(next))) {
      return i + 1;
    }
  }

  for (let i = safeMax; i >= minFloor; i -= 1) {
    if (/\s/.test(text[i - 1])) {
      let trimmedEnd = i;
      while (trimmedEnd > minFloor && /\s/.test(text[trimmedEnd - 1])) trimmedEnd--;
      return trimmedEnd > minFloor ? trimmedEnd : i;
    }
  }

  return safeMax;
}

function formatHeaderPrefix(headings: string[], maxLen: number): string {
  if (!headings.length || maxLen <= 0) return '';
  const selected = headings.slice(-2);
  let joined = selected.join('\n');
  if (joined.length > maxLen) {
    joined = selected[selected.length - 1];
  }
  return joined.length <= maxLen ? joined : truncateText(joined, maxLen).trimEnd();
}

function stripLeadingHeadings(text: string, headings?: string[]): { headingBlock: string; body: string } {
  const lines = text.split('\n');
  let cursor = 0;
  const foundHeadings: string[] = [];
  const targetSet = headings?.length ? new Set(headings.map(h => h.trim())) : null;

  while (cursor < lines.length) {
    const trimmed = lines[cursor].trim();
    if (!trimmed) {
      if (foundHeadings.length > 0) {
        cursor += 1;
        continue;
      }
      break;
    }
    if (MARKDOWN_HEADING_RE.test(trimmed) && (!targetSet || targetSet.has(trimmed))) {
      foundHeadings.push(trimmed);
      cursor += 1;
      continue;
    }
    break;
  }

  if (!foundHeadings.length) return { headingBlock: '', body: text };
  return {
    headingBlock: foundHeadings.join('\n'),
    body: lines.slice(cursor).join('\n').trimStart(),
  };
}

function extractOverlapTail(prevText: string, prevHeadings: string[], overlapTarget: number): string {
  if (overlapTarget <= 0 || !prevText) return '';
  const { body } = prevHeadings.length ? stripLeadingHeadings(prevText, prevHeadings) : { body: prevText };
  const cleanBody = body.trim();
  if (!cleanBody) return '';
  if (cleanBody.length <= overlapTarget) return cleanBody;

  let start = cleanBody.length - overlapTarget;
  if (start > 0 && start < cleanBody.length && cleanBody.charCodeAt(start) >= 0xdc00 && cleanBody.charCodeAt(start) <= 0xdfff) {
    start += 1;
  }

  const tail = cleanBody.slice(start);
  const maxAdvance = Math.floor(tail.length * 0.55);
  const sentenceMatch = tail.slice(0, maxAdvance).match(/[.?!।]\s+/);
  if (sentenceMatch && sentenceMatch.index !== undefined) {
    const snapped = tail.slice(sentenceMatch.index + sentenceMatch[0].length).trimStart();
    if (snapped) return snapped;
  }

  const wsIdx = tail.search(/\s+/);
  if (wsIdx > 0 && wsIdx < tail.length - 12) {
    return tail.slice(wsIdx).trimStart();
  }
  return tail.trimStart();
}

/**
 * Splits text into bounded chunks with optional section-header propagation and overlap.
 */
export function chunkText(text: string, maxChars = 1200, options?: ChunkTextOptions): EvidenceChunk[] {
  const limit = Number.isFinite(maxChars) ? Math.max(64, Math.min(4000, Math.floor(maxChars))) : 1200;
  const preserveHeaders = options?.preserveHeaders === true;
  const rawOverlap = options?.overlapChars ?? 0;
  const overlapTarget =
    Number.isFinite(rawOverlap) && rawOverlap > 0
      ? Math.min(Math.floor(limit * 0.3), Math.floor(rawOverlap))
      : 0;
  const smartSplit = preserveHeaders || overlapTarget > 0;
  const headerMaxLen = Math.max(48, Math.floor(limit * 0.25));

  const chunks: EvidenceChunk[] = [];
  let location = '';
  let headingStack: Array<{ level: number; line: string }> = [];
  let pendingHeadings: string[] = [];
  let buffer = '';
  let bufferLocation = '';
  let bufferHeadings: string[] = [];
  let bufferIncludesPending = false;
  let bufferAllowsOverlap = false;
  let lastFlushed: { text: string; headings: string[]; location: string; headerKey: string } | null = null;

  const headingKeyOf = (headings: string[]) => headings.join('\n');

  const buildMetadata = (loc: string, headings: string[], index: number) =>
    loc || (headings.length ? headings.map(h => h.replace(/^#+\s*/, '')).join(' > ') : `[Section ${index + 1}]`);

  const emitChunk = (
    bodyText: string,
    loc: string,
    headings: string[],
    allowOverlap: boolean,
    explicitHeaders = false
  ) => {
    const cleanBody = bodyText.trim();
    if (!cleanBody) return;
    const headerKey = headingKeyOf(headings);
    const sameSectionAsLast =
      lastFlushed !== null &&
      lastFlushed.location === loc &&
      lastFlushed.headerKey === headerKey;

    const headerPrefix =
      preserveHeaders && !explicitHeaders && headings.length > 0
        ? formatHeaderPrefix(headings, Math.min(headerMaxLen, Math.max(0, limit - cleanBody.length - 4)))
        : '';

    const prefixBase = headerPrefix ? `${headerPrefix}\n\n` : '';
    const overlapBudget =
      allowOverlap && sameSectionAsLast && overlapTarget > 0
        ? Math.min(overlapTarget, Math.max(0, limit - prefixBase.length - cleanBody.length - 2))
        : 0;
    const overlap =
      overlapBudget >= 24 && lastFlushed
        ? extractOverlapTail(lastFlushed.text, lastFlushed.headings, overlapBudget)
        : '';

    let assembled = `${prefixBase}${overlap ? `${overlap}\n\n` : ''}${cleanBody}`;
    if (assembled.length > limit) {
      assembled = truncateText(assembled, limit).trimEnd();
    }
    if (!assembled) return;

    chunks.push({
      index: chunks.length,
      text: assembled,
      metadata: buildMetadata(loc, headings, chunks.length),
      ...(headings.length ? { headingPath: headings } : {}),
    });
    lastFlushed = { text: assembled, headings: [...headings], location: loc, headerKey };
  };

  const flushBuffer = () => {
    const trimmed = buffer.trim();
    if (trimmed) {
      emitChunk(trimmed, bufferLocation, bufferHeadings, bufferAllowsOverlap, bufferIncludesPending);
    }
    buffer = '';
    bufferLocation = '';
    bufferHeadings = [];
    bufferIncludesPending = false;
    bufferAllowsOverlap = false;
  };

  const sections = text.replace(/\r\n/g, '\n').split(/(?=\[(?:Page|Sheet|Slide) \d+\])|\n\s*\n/);
  for (const rawSection of sections) {
    const pageTag = rawSection.match(LOCATOR_TAG_RE)?.[0];
    if (pageTag) {
      flushBuffer();
      location = pageTag;
      if (/^\[(?:Sheet|Slide) /i.test(pageTag)) {
        headingStack = [];
        pendingHeadings = [];
      }
      lastFlushed = null;
    }

    let section = rawSection.trim();
    if (!section) continue;

    if (preserveHeaders) {
      let consumedHeadingOnly = false;
      while (section) {
        const firstNl = section.indexOf('\n');
        const firstLine = (firstNl === -1 ? section : section.slice(0, firstNl)).trim();
        const headingMatch = firstLine.match(MARKDOWN_HEADING_RE);
        if (!headingMatch) break;
        const level = headingMatch[1].length;
        const normalizedHeading = `${headingMatch[1]} ${headingMatch[2].trim()}`;
        headingStack = [...headingStack.filter(h => h.level < level), { level, line: normalizedHeading }];
        pendingHeadings = headingStack.map(h => h.line);
        if (firstNl === -1) {
          consumedHeadingOnly = true;
          section = '';
          break;
        }
        section = section.slice(firstNl + 1).trim();
      }
      if (consumedHeadingOnly || !section) continue;
    }

    const activeHeadings = headingStack.map(h => h.line);
    const pendingBlock = pendingHeadings.length ? pendingHeadings.join('\n\n') : '';
    const candidateSection = pendingBlock ? `${pendingBlock}\n\n${section}` : section;
    const candidateHasHeading = pendingBlock.length > 0;

    if (candidateSection.length > limit) {
      flushBuffer();

      if (!smartSplit) {
        for (let offset = 0; offset < rawSection.length;) {
          const chunk = truncateText(rawSection.slice(offset, offset + limit + 1), limit);
          offset += chunk.length;
          if (chunk.trim()) {
            chunks.push({
              index: chunks.length,
              text: chunk.trim(),
              metadata: buildMetadata(location, activeHeadings, chunks.length),
              ...(activeHeadings.length ? { headingPath: [...activeHeadings] } : {}),
            });
          }
        }
      } else {
        const firstHeaderPrefix = candidateHasHeading ? '' : preserveHeaders ? formatHeaderPrefix(activeHeadings, headerMaxLen) : '';
        const repeatHeaderPrefix = preserveHeaders ? formatHeaderPrefix(activeHeadings, headerMaxLen) : '';
        const sourceText = candidateHasHeading ? candidateSection : rawSection.trim();
        let offset = 0;
        let carryOverlap = '';
        let sliceIdx = 0;

        while (offset < sourceText.length) {
          const headerForSlice = sliceIdx === 0 ? firstHeaderPrefix : repeatHeaderPrefix;
          const headerSep = headerForSlice ? headerForSlice.length + 2 : 0;
          const overlapPrefix = sliceIdx > 0 && carryOverlap ? `${carryOverlap} ` : '';
          const bodyBudget = Math.max(32, limit - headerSep - overlapPrefix.length);
          const remaining = sourceText.slice(offset);
          const end = remaining.length <= bodyBudget ? remaining.length : findBoundarySplitEnd(remaining, bodyBudget);
          const partRaw = remaining.slice(0, Math.max(1, end));
          const partTrimmed = partRaw.trim();
          const finalText = `${headerForSlice ? `${headerForSlice}\n\n` : ''}${overlapPrefix}${partTrimmed}`;

          if (partTrimmed) {
            const clipped = finalText.length <= limit ? finalText : truncateText(finalText, limit).trimEnd();
            chunks.push({
              index: chunks.length,
              text: clipped,
              metadata: buildMetadata(location, activeHeadings, chunks.length),
              ...(activeHeadings.length ? { headingPath: [...activeHeadings] } : {}),
            });
            lastFlushed = {
              text: clipped,
              headings: [...activeHeadings],
              location,
              headerKey: headingKeyOf(activeHeadings),
            };
            carryOverlap = overlapTarget > 0 ? extractOverlapTail(partTrimmed, activeHeadings, overlapTarget) : '';
          }

          let nextOffset = offset + Math.max(1, end);
          while (nextOffset < sourceText.length && /\s/.test(sourceText[nextOffset])) nextOffset += 1;
          if (nextOffset <= offset) nextOffset = offset + 1;
          offset = nextOffset;
          sliceIdx += 1;
        }
      }
      pendingHeadings = [];
      continue;
    }

    if (!buffer) {
      buffer = candidateSection;
      bufferLocation = location;
      bufferHeadings = [...activeHeadings];
      bufferIncludesPending = candidateHasHeading;
      bufferAllowsOverlap = !candidateHasHeading;
      pendingHeadings = [];
    } else if (!candidateHasHeading && buffer.length + 2 + candidateSection.length <= limit) {
      buffer += `\n\n${candidateSection}`;
    } else if (
      candidateHasHeading &&
      bufferHeadings.length > 0 &&
      activeHeadings[0] === bufferHeadings[0] &&
      buffer.length + 2 + candidateSection.length <= limit
    ) {
      buffer += `\n\n${candidateSection}`;
      pendingHeadings = [];
    } else {
      flushBuffer();
      buffer = candidateSection;
      bufferLocation = location;
      bufferHeadings = [...activeHeadings];
      bufferIncludesPending = candidateHasHeading;
      bufferAllowsOverlap = !candidateHasHeading;
      pendingHeadings = [];
    }
  }

  flushBuffer();
  if (pendingHeadings.length > 0) {
    emitChunk(pendingHeadings.join('\n\n'), location, headingStack.map(h => h.line), false, true);
  }
  return chunks;
}

/**
 * Merges ordered chunks from one document/page while stripping duplicate heading lines and boundary overlaps.
 */
export function mergeEvidenceChunks(chunks: EvidenceChunk[]): string {
  if (!chunks.length) return '';
  let merged = '';
  let lastHeadings: string[] = [];

  for (let i = 0; i < chunks.length; i += 1) {
    const curr = chunks[i];
    const clean = curr.text.trim();
    if (!clean) continue;

    if (!merged) {
      merged = clean;
      lastHeadings = curr.headingPath ? [...curr.headingPath] : [];
      continue;
    }

    const prev = chunks[i - 1];
    const currHeadings = curr.headingPath ?? [];
    let part = clean;

    if (currHeadings.length > 0 && lastHeadings.length > 0) {
      const stripped = stripLeadingHeadings(part, currHeadings);
      if (stripped.headingBlock) {
        const headingLines = stripped.headingBlock.split('\n');
        const keptHeadings = headingLines.filter(line => !lastHeadings.includes(line));
        part = keptHeadings.length ? `${keptHeadings.join('\n')}\n\n${stripped.body}` : stripped.body;
      }
    }

    let separator = '\n\n';
    if (curr.index === prev.index + 1) {
      const { body: partBody } = stripLeadingHeadings(part);
      const isPlainContinuation = partBody === part;
      const maxScan = Math.min(280, merged.length, part.length);
      if (isPlainContinuation && maxScan >= 12) {
        let overlapLen = 0;
        for (let len = maxScan; len >= 12; len -= 1) {
          if (merged.endsWith(part.slice(0, len))) {
            overlapLen = len;
            break;
          }
        }
        if (overlapLen > 0) {
          const remainder = part.slice(overlapLen);
          const trimmedRemainder = remainder.trimStart();
          if (!trimmedRemainder) {
            lastHeadings = currHeadings.length ? [...currHeadings] : lastHeadings;
            continue;
          }
          separator = remainder.startsWith('\n') ? '\n\n' : /^[.,;:!?)\]]/.test(trimmedRemainder) ? '' : ' ';
          part = trimmedRemainder;
        }
      }
    }

    if (part) {
      merged += `${separator}${part}`;
      lastHeadings = currHeadings.length ? [...currHeadings] : lastHeadings;
    }
  }

  return merged.trim();
}

export const lexicalRetriever: Retriever = {
  retrieve(query, chunks, limit) {
    const queryTerms = [...new Set(terms(query))];
    if (!queryTerms.length) return [];
    const vocabulary = new Set(queryTerms);
    const documents = chunks.map(chunk => {
      const tokens = terms(chunk.text);
      const frequencies = new Map<string, number>();
      tokens.forEach(token => { if (vocabulary.has(token)) frequencies.set(token, (frequencies.get(token) || 0) + 1); });
      return { chunk, frequencies, length: tokens.length };
    });
    const average = documents.reduce((sum, document) => sum + document.length, 0) / Math.max(1, documents.length) || 1;
    const df = new Map(queryTerms.map(term => [term, documents.filter(document => document.frequencies.has(term)).length]));
    return documents.map(document => ({
      chunk: document.chunk,
      score: queryTerms.reduce((score, term) => {
        const frequency = document.frequencies.get(term) || 0;
        const idf = Math.log(1 + (documents.length - (df.get(term) || 0) + 0.5) / ((df.get(term) || 0) + 0.5));
        return score + idf * frequency * 2.2 / (frequency + 1.2 * (0.25 + (0.75 * document.length) / average));
      }, 0),
    })).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.chunk.index - b.chunk.index)
      .slice(0, Math.max(0, limit)).map(item => item.chunk);
  },
};

export function retrieveContext(query: string, text: string, maxChars: number, retriever: Retriever = lexicalRetriever): string {
  if (!Number.isFinite(maxChars) || maxChars <= 0) return '';
  const chunks = chunkText(text, 1200, { overlapChars: 160, preserveHeaders: true });
  const overview = !query.trim() || /\b(summari[sz]e|summary|overview)\b|सारांश|संक्षेप/iu.test(query);
  // Summaries explicitly sample sections; a failed relevance match never falls back to the opening page.
  const matched = overview ? chunks.filter((_, index) => index % Math.max(1, Math.ceil(chunks.length / 6)) === 0).slice(0, 6)
    : retriever.retrieve(query, chunks, 6);
  const opening = chunks[0] ? `${chunks[0].metadata}\n${chunks[0].text}` : '';
  const matchedLen = matched.reduce(
    (sum, chunk, idx) => sum + chunk.metadata.length + 1 + chunk.text.length + (idx > 0 ? 2 : 0),
    0
  );
  const canAppendOpening =
    !overview &&
    matched.length > 0 &&
    chunks.length > 0 &&
    !matched.some(c => c.index === chunks[0].index) &&
    matchedLen + (matchedLen > 0 ? 2 : 0) + opening.length <= maxChars;
  const selected = canAppendOpening ? [...matched, chunks[0]] : matched;
  const sectionBudget = Math.max(0, Math.floor((maxChars - Math.max(0, selected.length - 1) * 2) / Math.max(1, selected.length)));
  const context = selected.map(chunk => {
    const evidence = `${chunk.metadata}\n${chunk.text}`;
    return overview ? truncateText(evidence, sectionBudget) : evidence;
  }).join('\n\n');
  return truncateText(context, maxChars);
}
