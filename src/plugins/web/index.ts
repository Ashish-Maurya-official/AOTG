import NativeAgentTools from '../../native/turbo_modules/AgentTools/NativeAgentTools';
import { lexicalRetriever, retrieveContext } from '../../rag/retrieval';
import type { AgentPlugin, JsonValue, ToolContext, ToolResult } from '../../agentCore/types';
import WebSettings from './settings';

interface Page {
  url: string;
  title: string;
  text: string;
  fetchedAt: string;
  mimeType: string;
  truncated: boolean;
  httpStatus?: number;
  links: Array<{ title: string; url: string; snippet?: string }>;
}

// Keys expire with the model turn, including when LiveTalk interrupts a request.
interface TurnState {
  allowedUrls: Set<string>;
  restrictedToAllowed: boolean;
  searchesUsed: number;
}

const turnStates = new WeakMap<object, TurnState>();
const BLOCKED_TITLE_RE = /^(just a moment|access denied|verify you are human|attention required|anomaly|captcha|bot verification|security check|one more step)/i;
const JS_REQUIRED_RE = /(enable javascript|javascript (is |must be )?(enabled|required)|please turn on javascript|checking your browser|please wait while we verify)/i;
const ESCALATABLE_HTTP_RE = /Source unavailable \((403|406|429|503|202)\)|Rendering cancelled/i;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64UrlToUtf8(encoded: string): string | null {
  try {
    const clean = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (clean.length % 4)) % 4;
    const padded = clean + '='.repeat(padLen);
    const bytes: number[] = [];
    for (let i = 0; i < padded.length; i += 4) {
      const c1 = BASE64_ALPHABET.indexOf(padded[i]);
      const c2 = BASE64_ALPHABET.indexOf(padded[i + 1]);
      const c3 = padded[i + 2] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 2]);
      const c4 = padded[i + 3] === '=' ? -1 : BASE64_ALPHABET.indexOf(padded[i + 3]);
      if (c1 < 0 || c2 < 0 || (padded[i + 2] !== '=' && c3 < 0) || (padded[i + 3] !== '=' && c4 < 0)) return null;
      bytes.push(c1 * 4 + Math.floor(c2 / 16));
      if (c3 >= 0) bytes.push((c2 % 16) * 16 + Math.floor(c3 / 4));
      if (c4 >= 0) bytes.push((c3 % 4) * 64 + c4);
    }
    return decodeURIComponent(bytes.map(byte => `%${byte.toString(16).padStart(2, '0')}`).join(''));
  } catch {
    return null;
  }
}

function isSearchEngineChromeHost(host: string): boolean {
  return (
    host === 'duckduckgo.com' ||
    host.endsWith('.duckduckgo.com') ||
    host === 'bing.com' ||
    host.endsWith('.bing.com') ||
    host === 'go.microsoft.com' ||
    host === 'login.live.com'
  );
}

function unwrapSearchResultUrl(rawUrl: string): string | null {
  const linkHost = splitHttpsUrl(rawUrl).host;
  if (linkHost === 'duckduckgo.com' || linkHost.endsWith('.duckduckgo.com')) {
    return new URL(rawUrl).searchParams.get('uddg');
  }
  if (linkHost === 'bing.com' || linkHost.endsWith('.bing.com')) {
    const paramU = new URL(rawUrl).searchParams.get('u');
    if (paramU?.startsWith('a1')) {
      return decodeBase64UrlToUtf8(paramU.slice(2));
    }
  }
  return rawUrl;
}

function isBlockedSearchPage(page: Page): boolean {
  return (
    BLOCKED_TITLE_RE.test(page.title) ||
    /unfortunately, bots|anomaly-modal|complete the following challenge|one last step|unusual traffic/i.test(page.text)
  );
}

function extractSearchResults(page: Page): Array<{ url: string; title: string; snippet?: string }> {
  return page.links
    .flatMap(link => {
      try {
        if (!link.title?.trim()) return [];
        const target = unwrapSearchResultUrl(link.url);
        if (!target) return [];
        const cleanUrl = publicHttpsUrl(target);
        const host = splitHttpsUrl(cleanUrl).host;
        if (isSearchEngineChromeHost(host)) return [];
        const snippet = link.snippet?.trim();
        return [{
          url: cleanUrl,
          title: link.title.trim().slice(0, 200),
          ...(snippet && snippet !== link.title.trim() ? { snippet: snippet.slice(0, 180) } : {}),
        }];
      } catch {
        return [];
      }
    })
    .filter((result, index, all) => all.findIndex(other => other.url === result.url) === index)
    .slice(0, 6);
}

function getTurnState(context: ToolContext): TurnState {
  const key = context.turn ?? context;
  let state = turnStates.get(key);
  if (!state) {
    state = { allowedUrls: new Set<string>(), restrictedToAllowed: false, searchesUsed: 0 };
    turnStates.set(key, state);
  }
  return state;
}

function recordSources(context: ToolContext, urls: string[]): void {
  if (context.signal.aborted) return;
  const state = getTurnState(context);
  for (const url of urls) {
    try {
      state.allowedUrls.add(publicHttpsUrl(url));
    } catch {
      // Skip malformed secondary links extracted from page HTML.
    }
  }
}

function splitHttpsUrl(value: string): { host: string; suffix: string } {
  const withoutHash = value.split('#')[0];
  if (value.length > 2048 || !/^https:\/\//i.test(withoutHash)) {
    throw new Error('Only public HTTPS URLs are supported');
  }
  for (let i = 0; i < withoutHash.length; i += 1) {
    const code = withoutHash.charCodeAt(i);
    if (code <= 32 || code === 127) {
      throw new Error('Only public HTTPS URLs are supported');
    }
  }
  const rest = withoutHash.slice('https://'.length);
  const slashIndex = rest.search(/[/?]/);
  const authority = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
  const suffix = slashIndex === -1 ? '' : rest.slice(slashIndex);
  if (!authority || authority.includes('@')) {
    throw new Error('Only public HTTPS URLs are supported');
  }
  if (authority.startsWith('[')) {
    const ipv6 = /^(\[[^\]]+\])(?::(\d+))?$/.exec(authority);
    if (!ipv6 || (ipv6[2] && ipv6[2] !== '443')) {
      throw new Error('Only public HTTPS URLs are supported');
    }
    return { host: ipv6[1].toLowerCase(), suffix };
  }
  const parts = authority.split(':');
  if (parts.length > 2 || !parts[0] || (parts.length === 2 && parts[1] !== '443')) {
    throw new Error('Only public HTTPS URLs are supported');
  }
  return { host: parts[0].toLowerCase(), suffix };
}

export function publicHttpsUrl(value: string): string {
  const { host, suffix } = splitHttpsUrl(value);
  return `https://${host}${suffix || '/'}`;
}

async function fetchPage(
  url: string,
  context: ToolContext,
  render = false,
  requestKey = context.requestId
): Promise<Page> {
  if (!NativeAgentTools || context.signal.aborted) throw new Error('Web reading unavailable');
  const cancel = () => { NativeAgentTools?.cancelFetch(context.requestId).catch(() => {}); };
  context.signal.addEventListener('abort', cancel);
  try {
    const address = publicHttpsUrl(url);
    const result: Page = JSON.parse(render
      ? await NativeAgentTools.renderPage(requestKey, address)
      : await NativeAgentTools.fetchPage(requestKey, address));
    if (context.signal.aborted) throw new Error('Request cancelled');
    if (typeof result.text !== 'string' || typeof result.fetchedAt !== 'string' || !Array.isArray(result.links)) throw new Error('Invalid page');
    publicHttpsUrl(result.url);
    return result;
  } finally { context.signal.removeEventListener('abort', cancel); }
}

const MAX_CANDIDATE_SITES = 100;
const SCRAPE_BATCH_SIZE = 6;

interface SearchCandidate {
  url: string;
  title: string;
  snippet?: string;
  score?: number;
  matchedCount?: number;
}

function tokenizeQuery(text: string): string[] {
  const all = text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const substantive = [...new Set(all)].filter(token => token.length >= 2);
  return substantive.length ? substantive : [...new Set(all)];
}

function computeTokenWeights(tokens: string[], corpusTexts: string[]): Map<string, number> {
  const total = Math.max(1, corpusTexts.length);
  const weights = new Map<string, number>();
  for (const token of tokens) {
    let df = 0;
    for (const doc of corpusTexts) {
      if (doc.includes(token)) df += 1;
    }
    const idf = Math.log(1 + total / (df + 1));
    const lenFactor = Math.min(2.5, 0.5 + token.length / 4);
    weights.set(token, idf * lenFactor);
  }
  return weights;
}

function scoreTextRelevance(
  haystack: string,
  tokens: string[],
  weights: Map<string, number>
): { score: number; matchedCount: number; coverage: number } {
  if (!tokens.length) return { score: 1, matchedCount: 0, coverage: 1 };
  const lower = haystack.normalize('NFKC').toLowerCase();
  let score = 0;
  let matchedCount = 0;
  let totalWeight = 0;
  for (const token of tokens) {
    const w = weights.get(token) ?? 1;
    totalWeight += w;
    if (lower.includes(token)) {
      score += w;
      matchedCount += 1;
    }
  }
  return {
    score,
    matchedCount,
    coverage: totalWeight > 0 ? score / totalWeight : 0,
  };
}

function rankDiverseCandidates(items: SearchCandidate[], tokens: string[], limit: number): SearchCandidate[] {
  const unique: SearchCandidate[] = [];
  const seenUrls = new Set<string>();
  for (const item of items) {
    if (!seenUrls.has(item.url)) {
      seenUrls.add(item.url);
      unique.push(item);
    }
  }
  const corpus = unique.map(item => `${item.title} ${item.snippet ?? ''} ${item.url}`.toLowerCase());
  const weights = computeTokenWeights(tokens, corpus);
  const scored = unique.map((item, idx) => {
    const rel = scoreTextRelevance(corpus[idx], tokens, weights);
    return { ...item, score: rel.score, matchedCount: rel.matchedCount };
  });
  const anyMatched = scored.some(item => (item.matchedCount ?? 0) > 0);
  const filtered = anyMatched && tokens.length >= 2
    ? scored.filter(item => (item.matchedCount ?? 0) > 0)
    : scored;
  filtered.sort((a, b) => (b.matchedCount ?? 0) - (a.matchedCount ?? 0) || (b.score ?? 0) - (a.score ?? 0));

  const byDistinctHost: SearchCandidate[] = [];
  const seenHosts = new Set<string>();
  const overflow: SearchCandidate[] = [];
  for (const item of filtered) {
    const host = splitHttpsUrl(item.url).host;
    if (!seenHosts.has(host)) {
      seenHosts.add(host);
      byDistinctHost.push(item);
    } else {
      overflow.push(item);
    }
  }
  return [...byDistinctHost, ...overflow].slice(0, limit);
}

function buildPageEvidence(page: Page, question: string, budget: number): string {
  const fullText = page.text.trim();
  if (fullText.length <= budget) return fullText;
  const trimmedQ = question.trim();
  if (trimmedQ && !/\bsummari[sz]e|summary|overview\b/iu.test(trimmedQ)) {
    const headBudget = Math.floor(budget * 0.45);
    const head = fullText.slice(0, headBudget).trim();
    const rest = fullText.slice(headBudget);
    const restBudget = Math.max(0, budget - head.length - 2);
    if (restBudget > 120) {
      const matched = retrieveContext(trimmedQ, rest, restBudget) || retrieveContext('summarize', rest, restBudget);
      if (matched) return `${head}\n\n${matched}`.slice(0, budget).trim();
    }
    return fullText.slice(0, budget).trim();
  }
  return (retrieveContext('summarize', fullText, budget) || fullText.slice(0, budget)).trim();
}

async function readPage(input: Record<string, JsonValue>, context: ToolContext): Promise<ToolResult> {
  const address = publicHttpsUrl(input.url as string);
  const state = getTurnState(context);
  if (state.restrictedToAllowed && !state.allowedUrls.has(address)) return {
    status: 'unavailable',
    userMessage: 'URL was not in verified search results',
    content: 'Choose an exact source or link returned this turn. Ask the user to open a separate request for a different address.',
  };

  let page: Page | undefined;
  let initialBlocked = false;
  if (input.render !== true) {
    try {
      page = await fetchPage(address, context, false);
    } catch (error) {
      if (context.signal.aborted) throw error;
      const msg = error instanceof Error ? error.message : String(error ?? '');
      if (!/Source unavailable \((403|406|429|503|202)\)/i.test(msg)) throw error;
      initialBlocked = true;
    }
  }

  const shouldRender =
    input.render === true ||
    initialBlocked ||
    (page !== undefined &&
      !BLOCKED_TITLE_RE.test(page.title) &&
      (page.mimeType === 'text/html' || page.mimeType === 'application/xhtml+xml') &&
      (page.text.trim().length < 80 || JS_REQUIRED_RE.test(page.text)));

  if (shouldRender) {
    try {
      page = await fetchPage(page ? page.url : address, context, true);
    } catch (error) {
      if (context.signal.aborted) throw error;
      if (!page || page.text.trim().length < 80 || JS_REQUIRED_RE.test(page.text)) {
        const msg = error instanceof Error ? error.message : '';
        if (!ESCALATABLE_HTTP_RE.test(msg) && initialBlocked) {
          return {
            status: 'unavailable',
            userMessage: 'Website blocked automated access or requires sign-in',
            content: 'This page requires JavaScript, login, or human verification, or has no extractable text. Ask the user to open/share its content. Current facts were not verified.',
          };
        }
        throw error;
      }
    }
  }

  if (!page) {
    return {
      status: 'unavailable',
      userMessage: 'Could not retrieve this webpage',
      content: 'This page could not be loaded cleanly. Current facts were not verified.',
    };
  }

  const question = typeof input.question === 'string' ? input.question : 'summarize';
  const evidenceBudget = Math.max(400, Math.floor(context.maxResultBytes * 0.78));
  const isHtml = page.mimeType === 'text/html' || page.mimeType === 'application/xhtml+xml';
  if (!shouldRender && !BLOCKED_TITLE_RE.test(page.title) && isHtml && NativeAgentTools?.renderPage) {
    const quickMatch = retrieveContext(question, page.text, evidenceBudget);
    if (!quickMatch && page.text.length > 600) {
      try {
        const rendered = await fetchPage(page.url, context, true);
        if (rendered.text.trim().length >= 80 && !BLOCKED_TITLE_RE.test(rendered.title)) {
          page = rendered;
        }
      } catch (error) {
        if (context.signal.aborted) throw error;
      }
    }
  }

  const blocked = BLOCKED_TITLE_RE.test(page.title);
  if (blocked || page.text.trim().length < 80) return {
    status: 'unavailable',
    userMessage: 'Page requires JavaScript verification or sign-in',
    content: 'Page blocked or empty. Read another URL instead.',
  };

  const text = buildPageEvidence(page, question, evidenceBudget);
  const links = page.links.slice(0, 5);
  recordSources(context, [address, page.url, ...links.map(link => link.url)]);
  return {
    status: text.length < page.text.trim().length || page.truncated ? 'partial' : 'ok',
    content: JSON.stringify({
      evidence: text,
      links,
      truncated: text.length < page.text.trim().length || page.truncated,
      note: 'Answer from evidence with URL. Read a link or another site if info is missing.',
    }),
    sources: [{ id: context.requestId, title: page.title, url: page.url, fetchedAt: page.fetchedAt }],
  };
}

async function search(input: Record<string, JsonValue>, context: ToolContext): Promise<ToolResult> {
  const state = getTurnState(context);
  if (state.searchesUsed >= 3) return {
    status: 'unavailable', content: 'Search limit for turn reached; read returned URLs.',
  };
  const query = input.query as string;
  const queryTokens = tokenizeQuery(query);
  const ddgHtml = new URL('https://html.duckduckgo.com/html/');
  ddgHtml.searchParams.set('q', query);
  const ddgLite = new URL('https://lite.duckduckgo.com/lite/');
  ddgLite.searchParams.set('q', query);
  const bingP1 = new URL('https://www.bing.com/search');
  bingP1.searchParams.set('q', query);
  bingP1.searchParams.set('ensearch', '1');
  const bingP2 = new URL('https://www.bing.com/search');
  bingP2.searchParams.set('q', query);
  bingP2.searchParams.set('ensearch', '1');
  bingP2.searchParams.set('first', '11');
  const bingP3 = new URL('https://www.bing.com/search');
  bingP3.searchParams.set('q', query);
  bingP3.searchParams.set('ensearch', '1');
  bingP3.searchParams.set('first', '21');

  const discovered: SearchCandidate[] = [];
  let sawChallenge = false;
  let subSeq = 0;
  const nextReqKey = () => `${context.requestId}:${++subSeq}`;

  // Fetch multi-engine search pages sequentially/in small batches cleanly.
  const searchWaves = [
    [ddgHtml.toString(), ddgLite.toString(), bingP1.toString()],
    [bingP2.toString(), bingP3.toString()],
  ];
  for (const wave of searchWaves) {
    if (context.signal.aborted) throw new Error('Request cancelled');
    const waveResults = await Promise.allSettled(
      wave.map(endpoint => fetchPage(endpoint, context, false, nextReqKey()))
    );
    for (const outcome of waveResults) {
      if (outcome.status === 'fulfilled') {
        if (isBlockedSearchPage(outcome.value)) {
          sawChallenge = true;
        } else {
          discovered.push(...extractSearchResults(outcome.value));
        }
      }
    }
    if (context.signal.aborted) throw new Error('Request cancelled');
    if (discovered.length >= 20) break;
  }

  // If raw HTTP search engines are blocked or throttled on mobile carrier IPs, escalate once to Chromium WebView.
  if (!discovered.length && !context.signal.aborted && NativeAgentTools?.renderPage) {
    try {
      const rendered = await fetchPage(bingP1.toString(), context, true);
      if (isBlockedSearchPage(rendered)) {
        sawChallenge = true;
      } else {
        discovered.push(...extractSearchResults(rendered));
      }
    } catch {
      if (context.signal.aborted) throw new Error('Request cancelled');
    }
  }

  let frontier = rankDiverseCandidates(discovered, queryTokens, MAX_CANDIDATE_SITES);
  if (!frontier.length) return {
    status: 'unavailable',
    userMessage: sawChallenge
      ? 'Search engines blocked automated lookup — paste a direct HTTPS URL'
      : 'No web search results extracted — paste a direct HTTPS URL',
    content: 'Search blocked or empty. Ask for a URL; do not guess.',
  };

  state.searchesUsed += 1;
  state.restrictedToAllowed = true;
  recordSources(context, frontier.map(result => result.url));

  const scrapeDeadline = Date.now() + 16000;
  const visitedUrls = new Set<string>();
  const queuedUrls = new Set(frontier.map(item => item.url));
  const collectedRaw: Array<{ page: Page; host: string; relevance: number; matchedCount: number }> = [];
  const fallbackCandidates: SearchCandidate[] = [];

  let cursor = 0;
  while (
    cursor < frontier.length &&
    visitedUrls.size < MAX_CANDIDATE_SITES &&
    Date.now() < scrapeDeadline
  ) {
    if (context.signal.aborted) throw new Error('Request cancelled');
    // Stop early once several strong distinct-domain pages are verified.
    if (collectedRaw.filter(item => item.relevance >= 0.5).length >= 5) break;

    const batch: SearchCandidate[] = [];
    while (cursor < frontier.length && batch.length < SCRAPE_BATCH_SIZE) {
      const candidate = frontier[cursor];
      cursor += 1;
      if (!visitedUrls.has(candidate.url)) {
        visitedUrls.add(candidate.url);
        batch.push(candidate);
      }
    }
    if (!batch.length) break;

    const batchOutcomes = await Promise.allSettled(
      batch.map(candidate => fetchPage(candidate.url, context, false, nextReqKey()))
    );
    const batchTexts = batchOutcomes.map(outcome =>
      outcome.status === 'fulfilled' ? `${outcome.value.title} ${outcome.value.text.slice(0, 4000)}`.toLowerCase() : ''
    );
    const pageWeights = computeTokenWeights(queryTokens, batchTexts.filter(Boolean));

    batchOutcomes.forEach((outcome, index) => {
      const candidate = batch[index];
      if (outcome.status !== 'fulfilled') {
        fallbackCandidates.push(candidate);
        return;
      }
      const fetched = outcome.value;
      if (BLOCKED_TITLE_RE.test(fetched.title) || fetched.text.trim().length < 80 || JS_REQUIRED_RE.test(fetched.text)) {
        fallbackCandidates.push(candidate);
        return;
      }
      const rel = scoreTextRelevance(`${fetched.title} ${fetched.text.slice(0, 6000)}`, queryTokens, pageWeights);
      if (rel.matchedCount > 0 || queryTokens.length <= 1) {
        collectedRaw.push({
          page: fetched,
          host: splitHttpsUrl(fetched.url).host,
          relevance: rel.coverage,
          matchedCount: rel.matchedCount,
        });
        // Expand frontier dynamically with high-relevance outbound links up to 100 sites.
        if (frontier.length < MAX_CANDIDATE_SITES && fetched.links.length) {
          const outbound = rankDiverseCandidates(
            fetched.links.map(l => ({ url: l.url, title: l.title, snippet: l.snippet })),
            queryTokens,
            20
          ).filter(item => (item.matchedCount ?? 0) > 0 && !queuedUrls.has(item.url));
          for (const extra of outbound) {
            if (frontier.length >= MAX_CANDIDATE_SITES) break;
            queuedUrls.add(extra.url);
            frontier.push(extra);
            recordSources(context, [extra.url]);
          }
        }
      } else {
        fallbackCandidates.push(candidate);
      }
    });
  }

  // Fallback to one Chromium render if static HTTP scraping found zero usable sites.
  if (!collectedRaw.length && fallbackCandidates.length && !context.signal.aborted && Date.now() < scrapeDeadline && NativeAgentTools?.renderPage) {
    try {
      const rendered = await fetchPage(fallbackCandidates[0].url, context, true);
      if (!BLOCKED_TITLE_RE.test(rendered.title) && rendered.text.trim().length >= 80) {
        const weights = computeTokenWeights(queryTokens, [`${rendered.title} ${rendered.text.slice(0, 4000)}`.toLowerCase()]);
        const rel = scoreTextRelevance(`${rendered.title} ${rendered.text.slice(0, 6000)}`, queryTokens, weights);
        collectedRaw.push({
          page: rendered,
          host: splitHttpsUrl(rendered.url).host,
          relevance: rel.coverage,
          matchedCount: rel.matchedCount,
        });
      }
    } catch {
      if (context.signal.aborted) throw new Error('Request cancelled');
    }
  }

  // Sort by highest query-token coverage & relevance, picking diverse websites up to budget.
  collectedRaw.sort((a, b) => b.matchedCount - a.matchedCount || b.relevance - a.relevance);
  const packedSiteCount = Math.min(5, Math.max(1, collectedRaw.length));
  const perSiteBudget = Math.max(350, Math.floor((context.maxResultBytes * 0.74) / packedSiteCount));
  const pages: Array<{ url: string; title: string; text: string; truncated: boolean }> = [];
  const sources: NonNullable<ToolResult['sources']> = [];
  const packedHosts = new Set<string>();

  for (const item of collectedRaw) {
    if (pages.length >= 5) break;
    if (packedHosts.has(item.host) && collectedRaw.some(other => !packedHosts.has(other.host) && !pages.some(p => p.url === other.page.url))) {
      continue;
    }
    packedHosts.add(item.host);
    const text = buildPageEvidence(item.page, query, perSiteBudget);
    pages.push({
      url: item.page.url,
      title: item.page.title,
      text,
      truncated: text.length < item.page.text.trim().length || item.page.truncated,
    });
    sources.push({
      id: `${context.requestId}-${pages.length}`,
      title: item.page.title,
      url: item.page.url,
      fetchedAt: item.page.fetchedAt,
    });
    recordSources(context, [item.page.url, ...item.page.links.slice(0, 8).map(l => l.url)]);
  }

  const remainingCandidates = frontier
    .filter(item => !pages.some(p => p.url === item.url))
    .slice(0, 8)
    .map(({ url, title, snippet }) => ({ url, title, ...(snippet ? { snippet } : {}) }));

  return {
    status: 'ok',
    content: JSON.stringify(
      pages.length
        ? {
            scannedSites: visitedUrls.size,
            pages,
            moreResults: remainingCandidates,
            note: 'Answer directly from pages with URLs. Call web_read on moreResults if info is missing.',
          }
        : {
            results: remainingCandidates,
            note: 'Call web_read on relevant URLs to render/read full pages.',
          }
    ),
    ...(sources.length ? { sources } : {}),
  };
}

const webPlugin: AgentPlugin = {
  id: 'web', Settings: WebSettings,
  tools: [
    {
      name: 'web_read', description: 'Read full text and links from an HTTPS page. Use another URL if info is missing, or render=true for JS.',
      statusLabel: 'Reading page…',
      parameters: { type: 'object', properties: {
        url: { type: 'string', description: 'HTTPS URL from the user, search results, or a read page.', maxLength: 2048 },
        render: { type: 'boolean', description: 'Render JS when static HTML lacks content.' },
        question: { type: 'string', description: 'Optional focus query; omit or use summarize for full overview.', maxLength: 500 },
      }, required: ['url'], additionalProperties: false }, execute: readPage,
    },
    {
      name: 'web_recall', description: 'Search saved offline pages on this phone.',
      statusLabel: 'Checking saved sources…',
      parameters: { type: 'object', properties: {
        query: { type: 'string', description: 'Keywords in the saved source', maxLength: 300 },
      }, required: ['query'], additionalProperties: false },
      async execute(input, context) {
        if (!NativeAgentTools) return { status: 'unavailable', content: 'Saved sources unavailable.' };
        const rows: Array<Pick<Page, 'url' | 'title' | 'fetchedAt' | 'text'>> =
          JSON.parse(await NativeAgentTools.searchSources(input.query as string));
        const ranked = lexicalRetriever.retrieve(input.query as string, rows.map((row, index) => ({
          index, text: row.text, metadata: row.url,
        })), 3);
        if (!ranked.length) return { status: 'no_evidence', content: 'No matching saved passage.' };
        recordSources(context, ranked.map(({ index }) => rows[index].url));
        return { status: 'ok', content: ranked.map(chunk => `Saved from ${chunk.metadata}: ${chunk.text}`).join('\n\n'),
          sources: ranked.map(({ index }) => ({ id: `${context.requestId}-${index}`, title: rows[index].title,
            url: rows[index].url, fetchedAt: rows[index].fetchedAt })) };
      },
    },
    {
      name: 'web_search', description: 'Search multiple engines and scan up to 100 related websites dynamically. Use web_read for full text or more URLs.',
      statusLabel: 'Searching related sites…',
      parameters: { type: 'object', properties: {
        query: { type: 'string', description: 'Complete subject search query preserving all key entities and terms (never a single generic word).', maxLength: 300 },
      }, required: ['query'], additionalProperties: false }, execute: search,
    },
  ],
};
export default webPlugin;
