import { mergeUniqueSources } from '../agentCore/sourceFooter';
import type { EvidenceSource, ToolResult } from '../agentCore/types';
import { publicHttpsUrl } from '../plugins/web';
import {
  areAllDiscoveryEnginesCoolingDown,
  BROAD_TERMS,
  QUERY_FILLER,
  words,
} from '../plugins/web/searchDiscovery';
import {
  extractLastTwoChats,
  formatCurrentTimestamp,
  stripThinkingTags,
} from '../prompts/contextBuilders';
import {
  buildRelatedSearchQueriesPrompts,
  buildRouterPrompts,
  buildSearchSufficiencyPrompts,
} from '../prompts/promptRegistry';
import type { ChatMessage } from '../services/chatStorageService';
import LLMService from '../services/llmService';

export type RouteKind =
  | 'vision'
  | 'audio'
  | 'doc_rag'
  | 'direct'
  | 'search'
  | 'read'
  | 'recall'
  | 'clarify';

export interface RouteDecision {
  route: RouteKind;
  query: string;
  subject: string;
  url: string;
  relatedQueries?: string[];
  clarifyPrompt?: string;
  stage: 'stage0' | 'stage1_llm' | 'stage1_fallback';
}

export interface RouteInput {
  query: string;
  messages: ChatMessage[];
  excludeMessageId?: string;
  toolsEnabled: boolean;
  hasImage?: boolean;
  hasAudio?: boolean;
  hasDocument?: boolean;
  timestamp?: string;
  signal?: AbortSignal;
}

const URL_RE = /https:\/\/[^\s<>"')\]}]+/i;
const GREETING_RE =
  /^(?:hi|hello|hey|yo|sup|good morning|good afternoon|good evening|thanks|thank you|thx|ty|ok|okay|cool|great|nice|bye|goodbye|namaste|नमस्ते|धन्यवाद)(?:\s+(?:there|bro|bot|ai|assistant|sir|friend|ji))?$/iu;
const RECALL_MARKER_RE = /\b(?:saved|offline|bookmark(?:ed)?|my sources|saved pages?)\b/i;
const LIVE_FACT_MARKER_RE =
  /\b(?:202[5-9]|203\d|today|latest|current|currently|recent|yesterday|this week|this month|this year|weather|forecast|temperature|news|headlines|price|stock|score|match|winner|president|prime minister|ceo|version|release date|when did|who is|what happened)\b|आज|ताजा|मौसम|समाचार|कीमत|कौन है/iu;

export function needsLiveWebSearch(query: string): boolean {
  return LIVE_FACT_MARKER_RE.test(query.trim());
}

const LEADING_FILLER_RE =
  /^(?:hi|hello|hey|can you|could you|would you|will you|please|pls|kindly|tell me(?: about)?|find out(?: about)?|search(?: the web)?(?: for)?|look up|check(?: for)?|give me|show me|what is(?: the)?|whats|what's|what are(?: the)?|who is(?: the)?|whos|who's|where is(?: the)?|when is(?: the)?|when did|how is(?: the)?|how to|the)\s+/i;

export const MIN_SUFFICIENT_EVIDENCE_CHARS = 280;

export function sanitizeSearchQuery(rawQuery: string, fallbackQuery = ''): string {
  const cleanText = (text: string): string => {
    let value = text.replace(/\s+/g, ' ').trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).trim();
    }
    const siteMatch = value.match(/(?:^|\s)(site:[\w.-]+)(?=\s|$)/i);
    const siteToken = siteMatch?.[1] ?? '';
    if (siteMatch) {
      value = value.replace(siteMatch[0], ' ').replace(/\s+/g, ' ').trim();
    }

    value = value.replace(/[?!.,;:।]+$/g, '').trim();
    let stripped = value;
    for (let i = 0; i < 6; i += 1) {
      const next = stripped.replace(LEADING_FILLER_RE, '').trim();
      if (next === stripped) break;
      const content = words(next).filter(w => !QUERY_FILLER.has(w));
      if (content.length > 0) {
        stripped = next;
      } else {
        break;
      }
    }
    stripped = stripped.replace(/[?!.,;:।]+$/g, '').replace(/\s+/g, ' ').trim();
    const base = stripped || value;
    const withSite = siteToken && !/(?:^|\s)site:/i.test(base) ? `${base} ${siteToken}`.trim() : base;
    return withSite.slice(0, 180).trim();
  };

  const primary = cleanText(rawQuery);
  if (primary) return primary;
  return fallbackQuery ? cleanText(fallbackQuery) : '';
}

export function sanitizeSearchSubject(rawSubject: string): string {
  const cleanedTokens = rawSubject
    .trim()
    .split(/\s+/)
    .map(tok => tok.replace(/^["'([]+|[?!"').\],;:]+$/g, '').trim())
    .filter(tok => tok.length > 0 && !QUERY_FILLER.has(tok.toLowerCase()));

  if (!cleanedTokens.length) return '';
  if (cleanedTokens.length <= 2) {
    return cleanedTokens.join(' ').slice(0, 90);
  }
  const coreTokens = cleanedTokens.filter((tok, idx) => {
    if (!BROAD_TERMS.has(tok.toLowerCase())) return true;
    // Keep capitalized proper-noun prefixes like "New Delhi" or "New York".
    const nextTok = cleanedTokens[idx + 1];
    return /^New$/.test(tok) && !!nextTok && /^[A-Z]/.test(nextTok);
  });
  const selected = coreTokens.length > 0 ? coreTokens : cleanedTokens;
  return selected.slice(0, 3).join(' ').slice(0, 90);
}

export function extractHttpsUrl(text: string): string | null {
  const match = text.match(URL_RE);
  if (!match) return null;
  const cleaned = match[0].replace(/[.,;:!?]+$/, '');
  try {
    return publicHttpsUrl(cleaned);
  } catch {
    return null;
  }
}

export function tryFastRoute(input: RouteInput): RouteDecision | null {
  const query = input.query.trim();
  if (input.hasImage) {
    return { route: 'vision', query, subject: '', url: '', stage: 'stage0' };
  }
  if (input.hasAudio) {
    return { route: 'audio', query, subject: '', url: '', stage: 'stage0' };
  }
  if (input.hasDocument) {
    return { route: 'doc_rag', query, subject: '', url: '', stage: 'stage0' };
  }
  if (!input.toolsEnabled) {
    return { route: 'direct', query, subject: '', url: '', stage: 'stage0' };
  }
  const explicitUrl = extractHttpsUrl(query);
  if (explicitUrl) {
    return { route: 'read', query, subject: '', url: explicitUrl, stage: 'stage0' };
  }
  const normalized = query
    .replace(/[!.,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const wordCount = normalized ? normalized.split(' ').length : 0;
  if (wordCount > 0 && wordCount <= 3 && !query.includes('?') && GREETING_RE.test(normalized)) {
    return { route: 'direct', query, subject: '', url: '', stage: 'stage0' };
  }
  return null;
}

export function lexicalRouteFallback(query: string): RouteDecision {
  const trimmed = query.trim();
  const url = extractHttpsUrl(trimmed);
  if (url) {
    return { route: 'read', query: trimmed, subject: '', url, stage: 'stage1_fallback' };
  }
  if (RECALL_MARKER_RE.test(trimmed)) {
    return { route: 'recall', query: trimmed, subject: '', url: '', stage: 'stage1_fallback' };
  }
  if (LIVE_FACT_MARKER_RE.test(trimmed)) {
    return {
      route: 'search',
      query: sanitizeSearchQuery(trimmed, trimmed),
      subject: '',
      url: '',
      stage: 'stage1_fallback',
    };
  }
  return { route: 'direct', query: trimmed, subject: '', url: '', stage: 'stage1_fallback' };
}

export function parseRouterJsonResponse(
  raw: string,
  originalQuery: string
): RouteDecision | null {
  let cleaned = stripThinkingTags(raw).trim();
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3);
  }
  cleaned = cleaned.trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;

  let parsed: Record<string, unknown>;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    parsed = obj as Record<string, unknown>;
  } catch {
    return null;
  }

  const r = typeof parsed.r === 'string' ? parsed.r.trim().toLowerCase() : '';
  const q = typeof parsed.q === 'string' ? parsed.q.trim() : '';
  const s = typeof parsed.s === 'string' ? sanitizeSearchSubject(parsed.s) : '';
  const rawUrl = typeof parsed.url === 'string' ? parsed.url.trim() : '';
  const parseRelatedArray = (mainQuery: string): string[] => {
    if (!Array.isArray(parsed.related)) return [];
    const seen = new Set<string>(mainQuery ? [mainQuery.toLowerCase()] : []);
    const out: string[] = [];
    for (const item of parsed.related) {
      if (typeof item !== 'string') continue;
      const cleanedItem = sanitizeSearchQuery(item);
      const key = cleanedItem.toLowerCase();
      if (!cleanedItem || cleanedItem.length < 2 || seen.has(key)) continue;
      seen.add(key);
      out.push(cleanedItem);
      if (out.length >= 3) break;
    }
    return out;
  };

  switch (r) {
    case 'direct':
      return { route: 'direct', query: originalQuery.trim(), subject: '', url: '', stage: 'stage1_llm' };
    case 'search': {
      const cleanQ = sanitizeSearchQuery(q || originalQuery, originalQuery);
      const relatedQueries = parseRelatedArray(cleanQ);
      return {
        route: 'search',
        query: cleanQ,
        subject: s,
        url: '',
        ...(relatedQueries.length ? { relatedQueries } : {}),
        stage: 'stage1_llm',
      };
    }
    case 'recall':
      return {
        route: 'recall',
        query: q || originalQuery.trim(),
        subject: s,
        url: '',
        stage: 'stage1_llm',
      };
    case 'clarify':
      return {
        route: 'clarify',
        query: originalQuery.trim(),
        subject: s,
        url: '',
        clarifyPrompt: q || 'Could you share the specific subject, place, or detail you want?',
        stage: 'stage1_llm',
      };
    case 'read': {
      const candidateUrl = rawUrl ? extractHttpsUrl(rawUrl) : null;
      const validUrl = candidateUrl ?? extractHttpsUrl(originalQuery);
      if (validUrl) {
        return {
          route: 'read',
          query: originalQuery.trim(),
          subject: s,
          url: validUrl,
          stage: 'stage1_llm',
        };
      }
      const cleanQ = sanitizeSearchQuery(q || originalQuery, originalQuery);
      const relatedQueries = parseRelatedArray(cleanQ);
      return {
        route: 'search',
        query: cleanQ,
        subject: s,
        url: '',
        ...(relatedQueries.length ? { relatedQueries } : {}),
        stage: 'stage1_llm',
      };
    }
    default:
      return null;
  }
}

export async function routeWithSameLLM(input: RouteInput): Promise<RouteDecision> {
  if (input.signal?.aborted) {
    throw new Error('Request cancelled');
  }
  const recentInline = extractLastTwoChats(
    input.messages,
    input.excludeMessageId
  ).formatRecentChatsInline();
  const { systemInstruction, userPrompt } = buildRouterPrompts(input.query, {
    timestamp: input.timestamp || formatCurrentTimestamp(),
    recentInline,
  });

  let raw = '';
  try {
    raw = await LLMService.routeTurn(userPrompt, systemInstruction);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (input.signal?.aborted || /cancel/i.test(msg)) {
      throw err;
    }
    return lexicalRouteFallback(input.query);
  }

  if (input.signal?.aborted) {
    throw new Error('Request cancelled');
  }
  return parseRouterJsonResponse(raw, input.query) ?? lexicalRouteFallback(input.query);
}

export async function routeUserTurn(input: RouteInput): Promise<RouteDecision> {
  return tryFastRoute(input) ?? routeWithSameLLM(input);
}

const RELATED_QUERY_FACETS = [
  'official',
  'latest update',
  'details',
  'overview',
  'news',
  'report',
  'summary',
  'facts',
  'analysis',
  'guide',
  'timeline',
  'comparison',
] as const;

export function parseRelatedSearchQueries(
  raw: string,
  baseQuery: string,
  maxQueries = 4
): string[] {
  const trimmedBase = baseQuery.trim();
  const siteMatch = trimmedBase.match(/(?:^|\s)(site:[\w.-]+)(?=\s|$)/i);
  const siteToken = siteMatch?.[1];

  let cleaned = stripThinkingTags(raw).trim();
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3);
  }
  cleaned = cleaned.trim();

  let rawItems: unknown[] = [];
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  const arrStart = cleaned.indexOf('[');
  const arrEnd = cleaned.lastIndexOf(']');

  if (objStart !== -1 && objEnd > objStart) {
    try {
      const parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1)) as Record<string, unknown>;
      if (Array.isArray(parsed?.queries)) {
        rawItems = parsed.queries;
      }
    } catch {
      // Fall through to array / line extraction
    }
  }

  if (!rawItems.length && arrStart !== -1 && arrEnd > arrStart) {
    try {
      const parsed = JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
      if (Array.isArray(parsed)) {
        rawItems = parsed;
      }
    } catch {
      // Fall through to line extraction
    }
  }

  if (!rawItems.length && cleaned && !cleaned.startsWith('{')) {
    rawItems = cleaned
      .split(/\r?\n/)
      .map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/^["']|["']$/g, '').trim())
      .filter(Boolean);
  }

  const out: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (candidate: string, alreadyClean = false) => {
    let normalized = (alreadyClean ? candidate : sanitizeSearchQuery(candidate)).replace(/\s+/g, ' ').trim();
    if (!normalized || normalized.length < 2 || normalized.length > 140) return;
    if (siteToken && !/(?:^|\s)site:/i.test(normalized)) {
      normalized = `${normalized} ${siteToken}`;
    }
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(normalized);
  };

  if (trimmedBase) pushUnique(trimmedBase, true);
  for (const item of rawItems) {
    if (out.length >= maxQueries) break;
    if (typeof item === 'string') pushUnique(item);
  }
  return out.slice(0, maxQueries);
}

function fillRelatedQueriesToCount(
  existing: string[],
  baseQuery: string,
  subject: string | undefined,
  maxQueries: number
): string[] {
  const result = [...existing];
  const seen = new Set(result.map(q => q.toLowerCase()));
  const cleanBase = baseQuery.replace(/\s+/g, ' ').trim();
  const cleanSubject = subject?.replace(/\s+/g, ' ').trim();
  const baseWords = new Set(cleanBase.toLowerCase().split(/\s+/));

  const tryPush = (candidate: string) => {
    const clean = candidate.replace(/\s+/g, ' ').trim();
    if (!clean || result.length >= maxQueries) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  };

  if (cleanSubject && !cleanBase.toLowerCase().includes(cleanSubject.toLowerCase())) {
    tryPush(`${cleanSubject} ${cleanBase}`);
  }

  const distilled = words(cleanBase)
    .filter(w => !QUERY_FILLER.has(w))
    .slice(0, 4)
    .join(' ');
  if (distilled && distilled.toLowerCase() !== cleanBase.toLowerCase()) {
    tryPush(distilled);
  }

  for (const facet of RELATED_QUERY_FACETS) {
    if (result.length >= maxQueries) break;
    const facetTokens = facet.split(' ');
    if (facetTokens.every(tok => baseWords.has(tok))) continue;
    tryPush(`${cleanBase} ${facet}`);
  }

  return result.slice(0, maxQueries);
}

export async function generateRelatedSearchQueries(input: {
  query: string;
  subject?: string;
  maxQueries?: number;
  excludeQueries?: string[];
  timestamp?: string;
  signal?: AbortSignal;
}): Promise<string[]> {
  if (input.signal?.aborted) {
    throw new Error('Request cancelled');
  }
  const baseQuery = input.query.trim();
  if (!baseQuery) return [];
  const maxQueries = Math.max(1, input.maxQueries ?? 4);

  const loaded = await LLMService.isModelLoaded?.().catch(() => false);
  const busy = await LLMService.isGenerating?.().catch(() => false);
  if (!loaded || busy) {
    return [baseQuery];
  }

  const { systemInstruction, userPrompt } = buildRelatedSearchQueriesPrompts(baseQuery, {
    timestamp: input.timestamp || formatCurrentTimestamp(),
    subject: input.subject,
    maxQueries,
    excludeQueries: input.excludeQueries,
  });

  let parsed: string[] = [baseQuery];
  try {
    const raw = await LLMService.routeTurn(userPrompt, systemInstruction);
    if (input.signal?.aborted) {
      throw new Error('Request cancelled');
    }
    parsed = parseRelatedSearchQueries(raw, baseQuery, maxQueries);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (input.signal?.aborted || /cancel/i.test(msg)) {
      throw err;
    }
  }

  const excludeSet = new Set(
    (input.excludeQueries ?? []).map(q => q.replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean)
  );
  const filled = fillRelatedQueriesToCount(parsed, baseQuery, input.subject, maxQueries);
  if (!excludeSet.size) return filled;
  const filtered = filled.filter((q, idx) => idx === 0 || !excludeSet.has(q.toLowerCase()));
  return filtered.length ? filtered : [baseQuery];
}

export interface SearchSufficiencyInput {
  userQuestion: string;
  currentQuery: string;
  subject?: string;
  triedQueries: string[];
  toolResultStatus: 'ok' | 'partial' | 'no_evidence' | 'unavailable';
  toolResultContent: string;
  sourcesCount: number;
  timestamp?: string;
  signal?: AbortSignal;
}

export interface SearchSufficiencyResult {
  sufficient: boolean;
  reason: string;
  nextQuery: string;
  nextSubject: string;
  nextRelatedQueries: string[];
}

interface ParsedEvidenceDigest {
  pagesCount: number;
  totalChars: number;
  digest: string;
}

function summarizeScrapedEvidence(content: string): ParsedEvidenceDigest {
  const trimmed = content.trim();
  if (!trimmed) {
    return { pagesCount: 0, totalChars: 0, digest: '' };
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      pages?: Array<{ url?: string; title?: string; text?: string }>;
    };
    if (Array.isArray(parsed.pages)) {
      const totalChars = parsed.pages.reduce(
        (sum, page) => sum + (typeof page?.text === 'string' ? page.text.trim().length : 0),
        0
      );
      const digestParts: string[] = [];
      let used = 0;
      for (let i = 0; i < parsed.pages.length && used < 2100; i += 1) {
        const page = parsed.pages[i];
        const title = (page?.title || page?.url || `Source ${i + 1}`).trim();
        const text = (page?.text || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const snippet = `[${i + 1}] ${title}\n${text.slice(0, 420)}`;
        digestParts.push(snippet);
        used += snippet.length + 2;
      }
      return {
        pagesCount: parsed.pages.length,
        totalChars,
        digest: digestParts.join('\n\n').slice(0, 2200),
      };
    }
  } catch {
    // Fallback to raw text metrics below
  }
  return {
    pagesCount: trimmed.length >= MIN_SUFFICIENT_EVIDENCE_CHARS ? 1 : 0,
    totalChars: trimmed.length,
    digest: trimmed.slice(0, 2200),
  };
}

export function buildBroadenedFallbackQuery(
  userQuestion: string,
  currentQuery: string,
  subject: string | undefined,
  triedQueries: Set<string>
): string {
  const candidates: string[] = [];
  const withoutSite = currentQuery.replace(/(?:^|\s)site:[\w.-]+(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').trim();
  if (withoutSite && withoutSite !== currentQuery.trim()) {
    candidates.push(withoutSite);
  }

  const questionClean = sanitizeSearchQuery(userQuestion);
  if (questionClean) candidates.push(questionClean);

  const entityTerms = words(subject || '').filter(w => !QUERY_FILLER.has(w));
  const coreTerms = [...new Set([
    ...entityTerms,
    ...words(`${withoutSite || currentQuery} ${userQuestion}`).filter(w => !QUERY_FILLER.has(w)),
  ])];

  if (coreTerms.length > 0) {
    candidates.push(coreTerms.slice(0, 4).join(' '));
    candidates.push(coreTerms.slice(0, 3).join(' '));
    candidates.push(`${coreTerms.slice(0, 3).join(' ')} latest`);
    candidates.push(`${coreTerms.slice(0, 3).join(' ')} overview`);
  }

  for (const candidate of candidates) {
    const clean = sanitizeSearchQuery(candidate);
    if (!clean) continue;
    if (!triedQueries.has(clean.toLowerCase())) {
      return clean;
    }
  }
  return '';
}

export function parseSufficiencyJsonResponse(
  raw: string
): Omit<SearchSufficiencyResult, 'sufficient'> & { sufficient: boolean | null } {
  let cleaned = stripThinkingTags(raw).trim();
  if (cleaned.startsWith('```json')) cleaned = cleaned.slice(7);
  else if (cleaned.startsWith('```')) cleaned = cleaned.slice(3);
  if (cleaned.endsWith('```')) cleaned = cleaned.slice(0, -3);
  cleaned = cleaned.trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return { sufficient: null, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
  }

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    const sufficient = typeof parsed.sufficient === 'boolean' ? parsed.sufficient : null;
    const reason =
      typeof parsed.missing === 'string'
        ? parsed.missing.trim()
        : typeof parsed.reason === 'string'
          ? parsed.reason.trim()
          : '';
    const nextQuery = typeof parsed.q === 'string' ? sanitizeSearchQuery(parsed.q) : '';
    const nextSubject = typeof parsed.s === 'string' ? sanitizeSearchSubject(parsed.s) : '';
    const relatedRaw = Array.isArray(parsed.related) ? parsed.related : [];
    const seen = new Set<string>(nextQuery ? [nextQuery.toLowerCase()] : []);
    const nextRelatedQueries: string[] = [];
    for (const item of relatedRaw) {
      if (typeof item !== 'string') continue;
      const cleanItem = sanitizeSearchQuery(item);
      const key = cleanItem.toLowerCase();
      if (!cleanItem || seen.has(key)) continue;
      seen.add(key);
      nextRelatedQueries.push(cleanItem);
      if (nextRelatedQueries.length >= 3) break;
    }
    return { sufficient, reason, nextQuery, nextSubject, nextRelatedQueries };
  } catch {
    return { sufficient: null, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
  }
}

export async function evaluateSearchSufficiency(
  input: SearchSufficiencyInput
): Promise<SearchSufficiencyResult> {
  if (input.signal?.aborted) {
    throw new Error('Request cancelled');
  }

  const evidence = summarizeScrapedEvidence(input.toolResultContent);
  const structurallyInsufficient =
    input.toolResultStatus === 'no_evidence' ||
    input.toolResultStatus === 'unavailable' ||
    evidence.pagesCount === 0 ||
    evidence.totalChars < MIN_SUFFICIENT_EVIDENCE_CHARS;

  const triedSet = new Set(
    [input.currentQuery, ...input.triedQueries]
      .map(q => q.replace(/\s+/g, ' ').trim().toLowerCase())
      .filter(Boolean)
  );

  const loaded = await LLMService.isModelLoaded?.().catch(() => false);
  const busy = await LLMService.isGenerating?.().catch(() => false);

  const buildFallbackResult = (reason: string): SearchSufficiencyResult => {
    const fallbackNext = buildBroadenedFallbackQuery(
      input.userQuestion,
      input.currentQuery,
      input.subject,
      triedSet
    );
    return {
      sufficient: false,
      reason,
      nextQuery: fallbackNext,
      nextSubject: '',
      nextRelatedQueries: [],
    };
  };

  if (!loaded || busy) {
    if (!structurallyInsufficient && evidence.pagesCount >= 2 && evidence.totalChars >= 650) {
      return { sufficient: true, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
    }
    return buildFallbackResult(
      evidence.pagesCount === 0 ? 'No matching sources returned' : 'Insufficient scraped detail'
    );
  }

  const scrapeStatus =
    input.toolResultStatus === 'ok' || input.toolResultStatus === 'partial'
      ? `${input.toolResultStatus} (${evidence.pagesCount} pages, ${evidence.totalChars} chars, ${input.sourcesCount} sources)`
      : `${input.toolResultStatus}: ${input.toolResultContent.slice(0, 140)}`;

  const { systemInstruction, userPrompt } = buildSearchSufficiencyPrompts({
    userQuestion: input.userQuestion,
    triedQueries: [...triedSet],
    evidenceDigest: structurallyInsufficient && evidence.pagesCount === 0 ? '' : evidence.digest,
    scrapeStatus,
    subject: input.subject,
    timestamp: input.timestamp || formatCurrentTimestamp(),
  });

  try {
    const raw = await LLMService.routeTurn(userPrompt, systemInstruction);
    if (input.signal?.aborted) {
      throw new Error('Request cancelled');
    }
    const parsed = parseSufficiencyJsonResponse(raw);
    const isSufficient = !structurallyInsufficient && parsed.sufficient === true;
    if (isSufficient) {
      return { sufficient: true, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
    }

    const novelRelated = parsed.nextRelatedQueries.filter(q => !triedSet.has(q.toLowerCase()));
    let nextQuery =
      parsed.nextQuery && !triedSet.has(parsed.nextQuery.toLowerCase())
        ? parsed.nextQuery
        : novelRelated.shift() ?? '';

    if (!nextQuery) {
      nextQuery = buildBroadenedFallbackQuery(
        input.userQuestion,
        input.currentQuery,
        parsed.nextSubject || input.subject,
        triedSet
      );
    }

    return {
      sufficient: false,
      reason: parsed.reason || (structurallyInsufficient ? 'Insufficient web data retrieved' : 'Additional details needed'),
      nextQuery,
      nextSubject: parsed.nextSubject || sanitizeSearchSubject(input.subject || ''),
      nextRelatedQueries: novelRelated,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (input.signal?.aborted || /cancel/i.test(msg)) {
      throw err;
    }
    if (!structurallyInsufficient && evidence.pagesCount >= 2 && evidence.totalChars >= 650) {
      return { sufficient: true, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
    }
    return buildFallbackResult('Retrying with broader keywords');
  }
}

export const MAX_SEARCH_RETRIES = 5;

export interface ExecuteWebSearchLoopInput {
  userQuestion: string;
  initialQuery: string;
  initialSubject?: string;
  initialRelatedQueries?: string[];
  signal: AbortSignal;
  timestamp?: string;
  maxRetries?: number;
  executeSearch: (
    args: { query: string; subject?: string; related_queries?: string[]; max_sites?: number },
    turnState: object,
    attemptInfo: { attempt: number; maxAttempts: number; previousSources: EvidenceSource[] }
  ) => Promise<ToolResult>;
  onRetryProgress?: (info: {
    stage: 'web_search';
    statusLabel: string;
    detail: string;
    attempt: number;
    maxAttempts: number;
    sources: EvidenceSource[];
  }) => void;
}

export interface ExecuteWebSearchLoopResult {
  toolResult: ToolResult;
  attemptsUsed: number;
  sources: EvidenceSource[];
}

export async function executeWebSearchWithRetries(
  input: ExecuteWebSearchLoopInput
): Promise<ExecuteWebSearchLoopResult> {
  const maxRetries = Math.max(0, Math.min(MAX_SEARCH_RETRIES, input.maxRetries ?? MAX_SEARCH_RETRIES));
  const maxAttempts = 1 + maxRetries;
  const searchTurnState = {};
  const triedQueries: string[] = [];
  const seenQueryKeys = new Set<string>();

  const recordTried = (q: string) => {
    const clean = q.replace(/\s+/g, ' ').trim();
    const key = clean.toLowerCase();
    if (!clean || seenQueryKeys.has(key)) return;
    seenQueryKeys.add(key);
    triedQueries.push(clean);
  };

  let currentQuery = sanitizeSearchQuery(input.initialQuery, input.userQuestion);
  let currentSubject = sanitizeSearchSubject(input.initialSubject || '');
  let currentRelated = (input.initialRelatedQueries ?? [])
    .map(q => sanitizeSearchQuery(q))
    .filter(q => q && q.toLowerCase() !== currentQuery.toLowerCase());

  let cumulativeSources: EvidenceSource[] = [];
  let bestUsableResult: ToolResult | null = null;
  let bestScore = -1;
  let lastResult: ToolResult = {
    status: 'no_evidence',
    userMessage: 'No matching evidence found in visited websites',
    content: 'Visited websites did not provide verified evidence for this query.',
  };
  let attemptsUsed = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (input.signal.aborted) {
      throw new Error('Request cancelled');
    }

    attemptsUsed = attempt;
    recordTried(currentQuery);
    for (const rel of currentRelated) {
      recordTried(rel);
    }

    if (attempt > 1) {
      input.onRetryProgress?.({
        stage: 'web_search',
        statusLabel: `Retrying web search (${attempt - 1}/${maxRetries})`,
        detail: `Searching: ${currentQuery}`,
        attempt,
        maxAttempts,
        sources: cumulativeSources,
      });
    }

    const toolArgs: { query: string; subject?: string; related_queries?: string[]; max_sites: number } = {
      query: currentQuery,
      max_sites: 30,
      ...(currentSubject ? { subject: currentSubject } : {}),
      ...(currentRelated.length ? { related_queries: [currentQuery, ...currentRelated].slice(0, 10) } : {}),
    };

    const result = await input.executeSearch(toolArgs, searchTurnState, {
      attempt,
      maxAttempts,
      previousSources: cumulativeSources,
    });
    if (input.signal.aborted) {
      throw new Error('Request cancelled');
    }

    lastResult = result;
    cumulativeSources = mergeUniqueSources(cumulativeSources, result.sources);

    if (result.status === 'ok' || result.status === 'partial') {
      const stats = summarizeScrapedEvidence(result.content);
      const score = stats.pagesCount * 1000 + stats.totalChars;
      if (stats.pagesCount > 0 && score >= bestScore) {
        bestScore = score;
        bestUsableResult = result;
      }
    }

    if (attempt >= maxAttempts) {
      break;
    }

    if (result.status === 'unavailable' && areAllDiscoveryEnginesCoolingDown() && !bestUsableResult) {
      break;
    }

    const hasUsablePages =
      (result.status === 'ok' || result.status === 'partial') &&
      summarizeScrapedEvidence(result.content).pagesCount > 0;
    input.onRetryProgress?.({
      stage: 'web_search',
      statusLabel: hasUsablePages ? 'Checking if more details are needed' : 'Refining search query',
      detail: hasUsablePages
        ? `Reviewing ${cumulativeSources.length || 1} verified ${cumulativeSources.length === 1 ? 'source' : 'sources'}`
        : `Preparing retry ${attempt} of ${maxRetries}`,
      attempt,
      maxAttempts,
      sources: cumulativeSources,
    });

    const assessment = await evaluateSearchSufficiency({
      userQuestion: input.userQuestion,
      currentQuery,
      subject: currentSubject,
      triedQueries,
      toolResultStatus: result.status,
      toolResultContent: result.content,
      sourcesCount: cumulativeSources.length,
      timestamp: input.timestamp,
      signal: input.signal,
    });

    if (assessment.sufficient) {
      break;
    }

    const nextQ = sanitizeSearchQuery(assessment.nextQuery);
    if (!nextQ || seenQueryKeys.has(nextQ.toLowerCase())) {
      break;
    }

    currentQuery = nextQ;
    currentSubject = assessment.nextSubject;
    currentRelated = assessment.nextRelatedQueries.filter(
      q => q && !seenQueryKeys.has(q.toLowerCase()) && q.toLowerCase() !== nextQ.toLowerCase()
    );
  }

  const resolvedBase = bestUsableResult ?? lastResult;
  const toolResult: ToolResult = cumulativeSources.length
    ? { ...resolvedBase, sources: cumulativeSources }
    : resolvedBase;

  return {
    toolResult,
    attemptsUsed,
    sources: cumulativeSources,
  };
}
