import { publicHttpsUrl } from '../plugins/web';
import {
  extractLastTwoChats,
  formatCurrentTimestamp,
  stripThinkingTags,
} from '../prompts/contextBuilders';
import { buildRelatedSearchQueriesPrompts, buildRouterPrompts } from '../prompts/promptRegistry';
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
    return { route: 'search', query: trimmed, subject: '', url: '', stage: 'stage1_fallback' };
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
  const s = typeof parsed.s === 'string' ? parsed.s.trim() : '';
  const rawUrl = typeof parsed.url === 'string' ? parsed.url.trim() : '';

  switch (r) {
    case 'direct':
      return { route: 'direct', query: originalQuery.trim(), subject: '', url: '', stage: 'stage1_llm' };
    case 'search':
      return {
        route: 'search',
        query: q || originalQuery.trim(),
        subject: s,
        url: '',
        stage: 'stage1_llm',
      };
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
      return {
        route: 'search',
        query: q || originalQuery.trim(),
        subject: s,
        url: '',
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
  'latest update',
  'official',
  'overview',
  'details',
  'analysis',
  'report',
  'guide',
  'news',
  'summary',
  'facts',
  'timeline',
  'comparison',
] as const;

export function parseRelatedSearchQueries(
  raw: string,
  baseQuery: string,
  maxQueries = 10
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
  const pushUnique = (candidate: string) => {
    let normalized = candidate.replace(/\s+/g, ' ').trim();
    if (!normalized || normalized.length < 2 || normalized.length > 140) return;
    if (siteToken && !/(?:^|\s)site:/i.test(normalized)) {
      normalized = `${normalized} ${siteToken}`;
    }
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(normalized);
  };

  if (trimmedBase) pushUnique(trimmedBase);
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
  timestamp?: string;
  signal?: AbortSignal;
}): Promise<string[]> {
  if (input.signal?.aborted) {
    throw new Error('Request cancelled');
  }
  const baseQuery = input.query.trim();
  if (!baseQuery) return [];
  const maxQueries = Math.max(1, input.maxQueries ?? 10);

  const loaded = await LLMService.isModelLoaded?.().catch(() => false);
  const busy = await LLMService.isGenerating?.().catch(() => false);
  if (!loaded || busy) {
    return [baseQuery];
  }

  const { systemInstruction, userPrompt } = buildRelatedSearchQueriesPrompts(baseQuery, {
    timestamp: input.timestamp || formatCurrentTimestamp(),
    subject: input.subject,
    maxQueries,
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

  return fillRelatedQueriesToCount(parsed, baseQuery, input.subject, maxQueries);
}
