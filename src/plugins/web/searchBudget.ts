import type { ToolResult } from '../../agentCore/types';

export const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 64;

interface CacheEntry {
  expiresAt: number;
  result: ToolResult;
}

const searchResultCache = new Map<string, CacheEntry>();
const inFlightSearches = new Map<string, Promise<ToolResult>>();

export function buildSearchCacheKey(params: {
  query: string;
  subject?: string;
  deepResearch: boolean;
  provider?: string;
  mode?: string;
  maxSites?: number;
}): string {
  const normQuery = params.query.replace(/\s+/g, ' ').trim().toLowerCase();
  const normSubject = (params.subject || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return [
    params.mode || 'chat',
    params.deepResearch ? 'deep' : 'fast',
    params.provider || 'builtin',
    String(params.maxSites ?? ''),
    normSubject,
    normQuery,
  ].join('|');
}

export function getCachedSearchResult(key: string, now = Date.now()): ToolResult | null {
  const entry = searchResultCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    searchResultCache.delete(key);
    return null;
  }
  // LRU refresh
  searchResultCache.delete(key);
  searchResultCache.set(key, entry);
  return entry.result;
}

export function setCachedSearchResult(
  key: string,
  result: ToolResult,
  ttlMs = SEARCH_CACHE_TTL_MS,
  now = Date.now(),
): void {
  if (result.status !== 'ok' && result.status !== 'partial') return;
  if (searchResultCache.has(key)) {
    searchResultCache.delete(key);
  }
  while (searchResultCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchResultCache.keys().next().value;
    if (oldestKey === undefined) break;
    searchResultCache.delete(oldestKey);
  }
  searchResultCache.set(key, {
    expiresAt: now + ttlMs,
    result,
  });
}

export function getInFlightSearch(key: string): Promise<ToolResult> | undefined {
  return inFlightSearches.get(key);
}

export function setInFlightSearch(key: string, promise: Promise<ToolResult>): Promise<ToolResult> {
  inFlightSearches.set(key, promise);
  const cleanup = () => {
    if (inFlightSearches.get(key) === promise) {
      inFlightSearches.delete(key);
    }
  };
  promise.then(cleanup, cleanup);
  return promise;
}

export function resetWebSearchCacheForTests(): void {
  searchResultCache.clear();
  inFlightSearches.clear();
}

export function clipAtSafeBoundary(text: string, maxChars: number): string {
  const safeMax = Math.max(0, Math.floor(maxChars));
  if (text.length <= safeMax) return text;
  let end = safeMax;
  if (end > 0 && text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) {
    end -= 1;
  }
  const minFloor = Math.floor(end * 0.65);
  const para = text.lastIndexOf('\n\n', end);
  if (para >= minFloor) return text.slice(0, para).trimEnd();
  const space = text.lastIndexOf(' ', end);
  if (space >= minFloor) return text.slice(0, space).trimEnd();
  return text.slice(0, end).trimEnd();
}

export function budgetSearchHits<T extends { title: string; url: string; snippet?: string }>(
  hits: T[],
  maxTotalChars = 2400,
  maxSnippetChars = 320,
): T[] {
  const out: T[] = [];
  let used = 0;
  for (const hit of hits) {
    const clippedSnippet = hit.snippet ? clipAtSafeBoundary(hit.snippet, maxSnippetChars) : undefined;
    const cost = hit.title.length + hit.url.length + (clippedSnippet?.length ?? 0);
    if (out.length > 0 && used + cost > maxTotalChars) break;
    used += cost;
    out.push(clippedSnippet !== undefined ? { ...hit, snippet: clippedSnippet } : hit);
  }
  return out;
}

export function budgetPageExcerpt(text: string, maxChars = 4200): string {
  return clipAtSafeBoundary(text.trim(), maxChars);
}
