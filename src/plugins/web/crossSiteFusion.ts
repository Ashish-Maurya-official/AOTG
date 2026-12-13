/* eslint-disable no-bitwise */
import { chunkText, mergeEvidenceChunks } from '../../rag/retrieval';
import type { EvidenceSource } from '../../agentCore/types';
import {
  coversSubject,
  isLowValueSearchHost,
  matchingTerms,
  scoreDomainAndIntent,
  splitHttpsUrl,
  words,
  type ScrapedWebPage,
} from './searchDiscovery';

export interface FusedPage {
  url: string;
  title: string;
  fetchedAt: string;
  iconUrl?: string;
  text: string;
  score: number;
}

export interface FusionResult {
  pages: FusedPage[];
  sources: EvidenceSource[];
}

const BOILERPLATE_MARKERS = [
  'cookie policy',
  'privacy policy',
  'terms of service',
  'terms of use',
  'all rights reserved',
  'accept all cookies',
  'manage cookie preferences',
  'subscribe to our newsletter',
  'skip to main content',
  'sign in to continue',
];

function fnv1a32(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function popcount32(x: number): number {
  let n = x >>> 0;
  n -= (n >>> 1) & 0x55555555;
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0x3f;
}

export function computeSimHash64(text: string): [number, number] {
  const tokens = words(text);
  const weights = new Int32Array(64);
  if (!tokens.length) return [0, 0];

  const features: string[] = [];
  if (tokens.length < 3) {
    features.push(...tokens);
  } else {
    for (let i = 0; i <= tokens.length - 3; i += 1) {
      features.push(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`);
    }
  }

  for (const feat of features) {
    const hi = fnv1a32(feat, 0x811c9dc5);
    const lo = fnv1a32(feat, 0x9e3779b9);
    for (let bit = 0; bit < 32; bit += 1) {
      weights[bit] += (hi >>> bit) & 1 ? 1 : -1;
      weights[bit + 32] += (lo >>> bit) & 1 ? 1 : -1;
    }
  }

  let outHi = 0;
  let outLo = 0;
  for (let bit = 0; bit < 32; bit += 1) {
    if (weights[bit] > 0) outHi |= 1 << bit;
    if (weights[bit + 32] > 0) outLo |= 1 << bit;
  }
  return [outHi >>> 0, outLo >>> 0];
}

export function hammingDistance64(a: [number, number], b: [number, number]): number {
  return popcount32(a[0] ^ b[0]) + popcount32(a[1] ^ b[1]);
}

function buildShingles(text: string): Set<string> {
  const tokens = words(text);
  const set = new Set<string>();
  if (tokens.length < 3) {
    tokens.forEach(t => set.add(t));
    return set;
  }
  for (let i = 0; i <= tokens.length - 3; i += 1) {
    set.add(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`);
  }
  return set;
}

export function shingleJaccard(a: string, b: string): number {
  const setA = buildShingles(a);
  const setB = buildShingles(b);
  if (!setA.size && !setB.size) return 1;
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const shingle of setA) {
    if (setB.has(shingle)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function extractFreshnessBoost(pageText: string, nowMs = Date.now()): number {
  const match = pageText.match(/(?:^|\n)(?:Published|datePublished):\s*([^\n]{4,60})/i);
  if (!match) return 0;
  const parsedMs = Date.parse(match[1].trim());
  if (!Number.isFinite(parsedMs)) return 0;
  const ageDays = Math.max(0, (nowMs - parsedMs) / 86_400_000);
  if (ageDays <= 7) return 1.5;
  if (ageDays <= 30) return 1.0;
  if (ageDays <= 180) return 0.5;
  if (ageDays <= 365) return 0.25;
  return 0;
}

export function isBoilerplateChunk(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (trimmed.length < 40 && !/\d/.test(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  let markerHits = 0;
  for (const marker of BOILERPLATE_MARKERS) {
    if (lower.includes(marker)) markerHits += 1;
  }
  return markerHits >= 2 && trimmed.length < 360;
}

interface CandidatePassage {
  pageIndex: number;
  url: string;
  host: string;
  title: string;
  fetchedAt: string;
  iconUrl?: string;
  chunkIndex: number;
  metadata: string;
  headingPath?: string[];
  text: string;
  simhash: [number, number];
  freq: Map<string, number>;
  length: number;
  baseScore: number;
}

export function fuseCrossSiteEvidence(
  pages: ScrapedWebPage[],
  terms: string[],
  subject: string[],
  maxChars: number,
  options?: { requestId?: string; nowMs?: number; maxSources?: number; query?: string }
): FusionResult {
  if (!pages.length || maxChars <= 0) return { pages: [], sources: [] };
  const nowMs = options?.nowMs ?? Date.now();
  const maxSources = options?.maxSources ?? 25;
  const requestId = options?.requestId ?? 'fusion';
  const queryText = options?.query ?? terms.join(' ');
  const overview = !terms.length;

  const verifiedPages: ScrapedWebPage[] = [];
  const rawPassages: CandidatePassage[] = [];
  const vocab = new Set(terms);

  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const page = pages[pIdx];
    const body = page.text.trim();
    if (body.length < 80) continue;
    const fullContext = `${page.title} ${body}`;
    if (!overview && (!coversSubject(fullContext, terms, subject) || matchingTerms(terms, fullContext) === 0)) {
      continue;
    }

    const host = (() => {
      try {
        return splitHttpsUrl(page.url).host;
      } catch {
        return 'unknown';
      }
    })();
    if (!overview && host !== 'unknown' && isLowValueSearchHost(host, terms)) {
      continue;
    }

    const verifiedIdx = verifiedPages.length;
    verifiedPages.push(page);
    const freshness = extractFreshnessBoost(body, nowMs);
    const domainIntentBoost = overview ? 0 : scoreDomainAndIntent(page.url, page.title, queryText, terms);
    const chunks = chunkText(body, 750, { overlapChars: 140, preserveHeaders: true });
    const titleCovers = overview || coversSubject(page.title, terms, subject);

    let addedForPage = 0;
    for (const chunk of chunks) {
      if (isBoilerplateChunk(chunk.text)) continue;
      const chunkCtx = `${page.title} ${chunk.text}`;
      if (!overview && !coversSubject(chunkCtx, terms, subject)) continue;

      const tokens = words(chunk.text);
      const freq = new Map<string, number>();
      let uniqueTermHits = 0;
      for (const tok of tokens) {
        if (vocab.has(tok)) {
          if (!freq.has(tok)) uniqueTermHits += 1;
          freq.set(tok, (freq.get(tok) ?? 0) + 1);
        }
      }
      if (!overview && uniqueTermHits === 0 && !(titleCovers && chunk.index < 2)) continue;

      const subjectExactBoost =
        subject.length > 0 && matchingTerms(subject, chunk.text) === subject.length ? 2.0 : 0;
      const titleBoost = !overview && matchingTerms(terms, page.title) > 0 ? 0.8 : 0;
      const headingBoost =
        !overview && chunk.headingPath?.length && matchingTerms(terms, chunk.headingPath.join(' ')) > 0
          ? 0.6
          : 0;

      rawPassages.push({
        pageIndex: verifiedIdx,
        url: page.url,
        host,
        title: page.title,
        fetchedAt: page.fetchedAt,
        ...(page.iconUrl ? { iconUrl: page.iconUrl } : {}),
        chunkIndex: chunk.index,
        metadata: chunk.metadata,
        ...(chunk.headingPath ? { headingPath: chunk.headingPath } : {}),
        text: chunk.text,
        simhash: computeSimHash64(chunk.text),
        freq,
        length: Math.max(1, tokens.length),
        baseScore: freshness + subjectExactBoost + titleBoost + headingBoost + domainIntentBoost * 0.5,
      });
      addedForPage += 1;
    }

    if (addedForPage === 0 && chunks.length > 0) {
      const opening = chunks[0].text;
      rawPassages.push({
        pageIndex: verifiedIdx,
        url: page.url,
        host,
        title: page.title,
        fetchedAt: page.fetchedAt,
        ...(page.iconUrl ? { iconUrl: page.iconUrl } : {}),
        chunkIndex: 0,
        metadata: chunks[0].metadata,
        ...(chunks[0].headingPath ? { headingPath: chunks[0].headingPath } : {}),
        text: opening,
        simhash: computeSimHash64(opening),
        freq: new Map(),
        length: Math.max(1, words(opening).length),
        baseScore: freshness + (titleCovers ? 0.8 : 0) + domainIntentBoost * 0.5,
      });
    }
  }

  if (!rawPassages.length) return { pages: [], sources: [] };

  // Global cross-site BM25 scoring
  if (!overview) {
    const nDocs = rawPassages.length;
    const avgLen = rawPassages.reduce((sum, p) => sum + p.length, 0) / nDocs || 1;
    const df = new Map<string, number>();
    for (const term of terms) {
      let count = 0;
      for (const p of rawPassages) {
        if (p.freq.has(term)) count += 1;
      }
      df.set(term, count);
    }

    for (const p of rawPassages) {
      let bm25 = 0;
      for (const term of terms) {
        const tf = p.freq.get(term) ?? 0;
        if (!tf) continue;
        const docFreq = df.get(term) ?? 0;
        const idf = Math.log(1 + (nDocs - docFreq + 0.5) / (docFreq + 0.5));
        bm25 += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * p.length) / avgLen));
      }
      p.baseScore = Math.max(0.05, p.baseScore + bm25);
    }
  }

  // Sort candidate pool descending by raw score before diversity & SimHash dedup selection.
  const pool = [...rawPassages].sort((a, b) => b.baseScore - a.baseScore || a.chunkIndex - b.chunkIndex);
  const selected: CandidatePassage[] = [];
  const domainSelectedCounts = new Map<string, number>();
  const pageCharCounts = new Map<string, number>();
  const perPageSoftCap = verifiedPages.length > 1 ? Math.max(600, Math.floor(maxChars * 0.45)) : maxChars;
  let usedChars = 0;

  while (pool.length > 0 && usedChars < maxChars) {
    let bestIdx = -1;
    let bestEffective = -Infinity;

    const scanLimit = Math.min(pool.length, 60);
    for (let i = 0; i < scanLimit; i += 1) {
      const cand = pool[i];
      const domainCount = domainSelectedCounts.get(cand.host) ?? 0;
      if (verifiedPages.length >= 2 && domainCount >= 3) continue;
      // Strongly prefer distinct hosts before repeating a domain (prevents single-site monopoly on contradictory/ranking queries).
      const effective = cand.baseScore * Math.pow(0.55, domainCount);
      if (effective > bestEffective) {
        bestEffective = effective;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    const picked = pool.splice(bestIdx, 1)[0];

    // Cross-site near-duplicate check (SimHash pre-filter + 3-gram Jaccard > 0.78).
    const isDuplicate = selected.some(existing => {
      if (existing.url === picked.url && existing.chunkIndex === picked.chunkIndex) return true;
      const dist = hammingDistance64(existing.simhash, picked.simhash);
      if (dist <= 8 || existing.length < 15 || picked.length < 15) {
        return shingleJaccard(existing.text, picked.text) > 0.78;
      }
      return false;
    });
    if (isDuplicate) continue;

    const existingPageChars = pageCharCounts.get(picked.url) ?? 0;
    if (existingPageChars >= perPageSoftCap) continue;

    const remainingGlobal = maxChars - usedChars;
    const remainingForPage = perPageSoftCap - existingPageChars;
    const room = Math.min(remainingGlobal, remainingForPage);
    if (room < 120 && selected.length > 0) continue;

    const clippedText =
      picked.text.length <= room ? picked.text : `${picked.text.slice(0, Math.max(0, room - 1)).trimEnd()}…`;
    if (!clippedText) continue;

    selected.push({ ...picked, text: clippedText, baseScore: bestEffective });
    usedChars += clippedText.length + 2;
    domainSelectedCounts.set(picked.host, (domainSelectedCounts.get(picked.host) ?? 0) + 1);
    pageCharCounts.set(picked.url, existingPageChars + clippedText.length + 2);
  }

  // Group passages back by website in descending relevance order.
  const grouped = new Map<string, { url: string; title: string; fetchedAt: string; iconUrl?: string; chunks: CandidatePassage[]; bestScore: number }>();
  for (const item of selected) {
    let entry = grouped.get(item.url);
    if (!entry) {
      entry = {
        url: item.url,
        title: item.title,
        fetchedAt: item.fetchedAt,
        ...(item.iconUrl ? { iconUrl: item.iconUrl } : {}),
        chunks: [],
        bestScore: item.baseScore,
      };
      grouped.set(item.url, entry);
    }
    entry.chunks.push(item);
    entry.bestScore = Math.max(entry.bestScore, item.baseScore);
  }

  const fusedPages: FusedPage[] = [...grouped.values()]
    .sort((a, b) => b.bestScore - a.bestScore)
    .map(entry => {
      const orderedChunks = entry.chunks
        .sort((a, b) => a.chunkIndex - b.chunkIndex)
        .map(c => ({
          index: c.chunkIndex,
          text: c.text,
          metadata: c.metadata,
          ...(c.headingPath ? { headingPath: c.headingPath } : {}),
        }));
      return {
        url: entry.url,
        title: entry.title,
        fetchedAt: entry.fetchedAt,
        ...(entry.iconUrl ? { iconUrl: entry.iconUrl } : {}),
        text: mergeEvidenceChunks(orderedChunks),
        score: entry.bestScore,
      };
    });

  // Build ordered unique EvidenceSources up to maxSources (fused contributors first, then other verified scraped sites).
  const sources: EvidenceSource[] = [];
  const addedSourceUrls = new Set<string>();
  for (const p of fusedPages) {
    if (sources.length >= maxSources) break;
    if (addedSourceUrls.add(p.url)) {
      sources.push({
        id: `${requestId}-${sources.length + 1}`,
        title: p.title,
        url: p.url,
        fetchedAt: p.fetchedAt,
        ...(p.iconUrl ? { iconUrl: p.iconUrl } : {}),
      });
    }
  }
  for (const p of verifiedPages) {
    if (sources.length >= maxSources) break;
    if (addedSourceUrls.add(p.url)) {
      sources.push({
        id: `${requestId}-${sources.length + 1}`,
        title: p.title,
        url: p.url,
        fetchedAt: p.fetchedAt,
        ...(p.iconUrl ? { iconUrl: p.iconUrl } : {}),
      });
    }
  }

  return { pages: fusedPages, sources };
}
