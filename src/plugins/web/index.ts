import NativeAgentTools from '../../native/turbo_modules/AgentTools/NativeAgentTools';
import { chunkText, lexicalRetriever } from '../../rag/retrieval';
import { utf8Length } from '../../agentCore/registry';
import { mergeVisitingSite, subscribeWebProgress } from '../../agentCore/webProgressBus';
import type { AgentPlugin, EvidenceSource, JsonValue, ToolContext, ToolResult, VisitingSiteInfo } from '../../agentCore/types';
import { fuseCrossSiteEvidence } from './crossSiteFusion';
import {
  BLOCKED_TITLE_RE,
  BROAD_TERMS,
  canonicalizeUrl,
  coversSubject,
  discoverSearchLinks,
  ESCALATABLE_HTTP_RE,
  expandOutboundCandidates,
  isBlockedSearchPage,
  isJavaScriptShell,
  matchingTerms,
  publicHttpsUrl,
  splitHttpsUrl,
  topicTerms,
  type DiscoveryRequestItem,
  type ScrapedWebPage,
  type SearchCandidate,
} from './searchDiscovery';
import WebSettings from './settings';

export { publicHttpsUrl };

// Keys expire with the model turn, including when LiveTalk interrupts a request.
interface TurnState {
  allowedUrls: Set<string>;
  restrictedToAllowed: boolean;
  searchesUsed: number;
}

const turnStates = new WeakMap<object, TurnState>();
const SEARCH_TIMEOUT_MS = 15000;
const MAX_TARGET_SITES = 100;
const WAVE_SIZE = 25;
const MAX_TIER2_RENDERS = 6;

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

async function fetchPage(
  url: string,
  context: ToolContext,
  render = false,
  requestKey = context.requestId,
  timeoutMs?: number
): Promise<ScrapedWebPage> {
  if (!NativeAgentTools || context.signal.aborted) throw new Error('Web reading unavailable');
  const cancel = () => { NativeAgentTools?.cancelFetch(requestKey).catch(() => {}); };
  context.signal.addEventListener('abort', cancel);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const address = publicHttpsUrl(url);
    const request = render ? NativeAgentTools.renderPage(requestKey, address) : NativeAgentTools.fetchPage(requestKey, address);
    const raw = timeoutMs === undefined ? await request : await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { cancel(); reject(new Error('Page retrieval timed out')); }, timeoutMs);
      }),
    ]);
    const result: ScrapedWebPage = JSON.parse(raw);
    if (context.signal.aborted) throw new Error('Request cancelled');
    if (typeof result.text !== 'string' || typeof result.fetchedAt !== 'string' || !Array.isArray(result.links)) throw new Error('Invalid page');
    publicHttpsUrl(result.url);
    return result;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    context.signal.removeEventListener('abort', cancel);
  }
}

function normalizeBatchItem(raw: unknown, fallbackUrl: string): ScrapedWebPage {
  if (!raw || typeof raw !== 'object') {
    return { url: fallbackUrl, title: '', text: '', fetchedAt: '', mimeType: '', truncated: false, links: [], error: 'ERR_INVALID_PAGE' };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.error === 'string' && obj.error) {
    return {
      url: typeof obj.url === 'string' ? obj.url : fallbackUrl,
      title: '',
      text: '',
      fetchedAt: '',
      mimeType: '',
      truncated: false,
      httpStatus: typeof obj.httpStatus === 'number' ? obj.httpStatus : undefined,
      links: [],
      error: obj.error,
    };
  }
  if (typeof obj.text !== 'string' || typeof obj.fetchedAt !== 'string' || !Array.isArray(obj.links)) {
    return { url: fallbackUrl, title: '', text: '', fetchedAt: '', mimeType: '', truncated: false, links: [], error: 'ERR_INVALID_PAGE' };
  }
  try {
    publicHttpsUrl(String(obj.url ?? ''));
  } catch {
    return { url: fallbackUrl, title: '', text: '', fetchedAt: '', mimeType: '', truncated: false, links: [], error: 'ERR_INVALID_URL' };
  }
  return obj as unknown as ScrapedWebPage;
}

async function fetchWaveBatch(
  items: Array<{ id: string; url: string; formParams?: Record<string, string> }>,
  batchId: string,
  context: ToolContext
): Promise<ScrapedWebPage[]> {
  if (!NativeAgentTools || context.signal.aborted) throw new Error('Web reading unavailable');
  if (!items.length) return [];

  if (typeof NativeAgentTools.fetchBatch === 'function') {
    const cancel = () => { NativeAgentTools?.cancelFetch(context.requestId).catch(() => {}); };
    context.signal.addEventListener('abort', cancel);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const payload = JSON.stringify(
        items.map(item => ({
          id: `${context.requestId}:${item.id}`,
          url: publicHttpsUrl(item.url),
          ...(item.formParams ? { formParams: item.formParams } : {}),
        }))
      );
      const raw = await Promise.race([
        NativeAgentTools.fetchBatch(`${context.requestId}:${batchId}`, payload),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => { cancel(); reject(new Error('Batch retrieval timed out')); }, 32000);
        }),
      ]);
      if (context.signal.aborted) throw new Error('Request cancelled');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error('Invalid batch response');
      return items.map((item, idx) => normalizeBatchItem(parsed[idx], item.url));
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      context.signal.removeEventListener('abort', cancel);
    }
  }

  // Fallback for environments/tests without native fetchBatch: sequential-prefix-safe concurrent fetchPage.
  const outcomes = await Promise.allSettled(
    items.map((item, index) =>
      fetchPage(
        item.url,
        context,
        false,
        `${context.requestId}:${batchId}-${index}`,
        SEARCH_TIMEOUT_MS
      )
    )
  );
  if (context.signal.aborted) throw new Error('Request cancelled');
  return outcomes.map((outcome, idx) => {
    if (outcome.status === 'fulfilled') return outcome.value;
    const msg = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason ?? 'ERR_FETCH_FAILED');
    const codeMatch = msg.match(/Source unavailable \((\d{3})\)/);
    return {
      url: items[idx].url,
      title: '',
      text: '',
      fetchedAt: '',
      mimeType: '',
      truncated: false,
      httpStatus: codeMatch ? Number(codeMatch[1]) : undefined,
      links: [],
      error: msg,
    };
  });
}

function buildPageEvidence(page: ScrapedWebPage, question: string, budget: number, subject: string[] = []): string {
  const body = page.text.trim();
  if (!body) return '';
  if (!question.trim() || /^(?:summari[sz]e|summary|overview|सारांश|संक्षेप)$/iu.test(question.trim())) {
    return body.length <= budget ? body : body.slice(0, budget).trimEnd();
  }
  const terms = topicTerms(question);
  if (!terms.length) return '';
  const fullContext = `${page.title} ${body}`;
  if (!coversSubject(fullContext, terms, subject) || matchingTerms(terms, fullContext) === 0) return '';
  if (body.length <= budget) return body;

  const chunks = chunkText(body, Math.min(1200, Math.max(400, Math.floor(budget * 0.35))));
  if (!chunks.length) return '';
  const ranked = lexicalRetriever.retrieve(terms.join(' '), chunks, Math.min(12, chunks.length));
  const minMatches = Math.min(terms.length, Math.max(2, Math.ceil(terms.length / 2)));
  const strictPassages = ranked
    .filter(chunk => {
      const ctx = `${page.title} ${chunk.text}`;
      return coversSubject(ctx, terms, subject) && matchingTerms(terms, ctx) >= minMatches;
    })
    .sort((a, b) => matchingTerms(terms, b.text) - matchingTerms(terms, a.text));

  const matched = strictPassages.length
    ? strictPassages
    : ranked.filter(chunk => coversSubject(`${page.title} ${chunk.text}`, terms, subject));

  const core = matched.length
    ? matched
    : coversSubject(page.title, terms, subject) && matchingTerms(terms, page.title) >= Math.min(2, terms.length)
      ? chunks.slice(0, 2)
      : [];

  if (!core.length) return '';

  const picked = new Set<number>();
  let usedChars = 0;
  const tryAddIndex = (idx: number) => {
    if (idx < 0 || idx >= chunks.length || picked.has(idx)) return;
    const sep = picked.size ? 2 : 0;
    if (usedChars + sep + chunks[idx].text.length > budget) return;
    picked.add(idx);
    usedChars += sep + chunks[idx].text.length;
  };
  for (const chunk of core) tryAddIndex(chunk.index);
  if (coversSubject(`${page.title} ${chunks[0].text}`, terms, subject)) tryAddIndex(0);
  for (const chunk of core) {
    tryAddIndex(chunk.index - 1);
    tryAddIndex(chunk.index + 1);
  }
  for (let i = 0; i < chunks.length; i += 1) tryAddIndex(i);

  return chunks
    .filter(chunk => picked.has(chunk.index))
    .map(chunk => chunk.text)
    .join('\n\n')
    .slice(0, budget)
    .trim();
}

async function readPage(input: Record<string, JsonValue>, context: ToolContext): Promise<ToolResult> {
  const address = publicHttpsUrl(input.url as string);
  const targetHost = splitHttpsUrl(address).host.replace(/^www\./i, '');
  const state = getTurnState(context);
  if (state.restrictedToAllowed && !state.allowedUrls.has(address)) return {
    status: 'unavailable',
    userMessage: 'URL was not in verified search results',
    content: 'Choose an exact source or link returned this turn. Ask the user to open a separate request for a different address.',
  };

  context.onProgress?.({
    stage: 'visit_website',
    statusLabel: 'Reading from',
    detail: targetHost,
    activeUrl: address,
    visitingSites: [{ url: address }],
    sources: [{ id: context.requestId, title: targetHost, url: address, fetchedAt: '' }],
  });

  let page: ScrapedWebPage | undefined;
  let initialBlocked = false;
  if (input.render !== true) {
    try {
      page = await fetchPage(address, context, false, context.requestId, SEARCH_TIMEOUT_MS);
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
      (page.text.trim().length < 80 || isJavaScriptShell(page)));

  if (shouldRender) {
    const activeVisitUrl = page ? page.url : address;
    context.onProgress?.({
      stage: 'visit_website',
      statusLabel: 'Reading from',
      detail: targetHost,
      activeUrl: activeVisitUrl,
      ...(page?.iconUrl ? { activeIconUrl: page.iconUrl } : {}),
      visitingSites: [{ url: activeVisitUrl, ...(page?.iconUrl ? { iconUrl: page.iconUrl } : {}) }],
    });
    try {
      page = await fetchPage(activeVisitUrl, context, true, context.requestId, SEARCH_TIMEOUT_MS);
    } catch (error) {
      if (context.signal.aborted) throw error;
      if (!page || page.text.trim().length < 80 || isJavaScriptShell(page)) {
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
  const offset = typeof input.offset === 'number' && input.offset >= 0 ? Math.floor(input.offset) : 0;
  const evidenceBudget = Math.max(400, Math.floor(context.maxResultBytes * 0.84));
  const isHtml = page.mimeType === 'text/html' || page.mimeType === 'application/xhtml+xml';
  if (!shouldRender && !BLOCKED_TITLE_RE.test(page.title) && isHtml && NativeAgentTools?.renderPage) {
    const quickMatch = buildPageEvidence(page, question, evidenceBudget);
    if (!quickMatch && page.text.length > 600) {
      context.onProgress?.({
        stage: 'visit_website',
        statusLabel: 'Reading from',
        detail: targetHost,
        activeUrl: page.url,
        ...(page.iconUrl ? { activeIconUrl: page.iconUrl } : {}),
        visitingSites: [{ url: page.url, ...(page.iconUrl ? { iconUrl: page.iconUrl } : {}) }],
      });
      try {
        const rendered = await fetchPage(page.url, context, true, context.requestId, SEARCH_TIMEOUT_MS);
        if (rendered.text.trim().length >= 80 && !BLOCKED_TITLE_RE.test(rendered.title)) {
          page = rendered;
        }
      } catch (error) {
        if (context.signal.aborted) throw error;
      }
    }
  }

  const blocked = BLOCKED_TITLE_RE.test(page.title);
  if (blocked || isJavaScriptShell(page) || page.text.trim().length < 80) return {
    status: 'unavailable',
    userMessage: 'Page requires JavaScript verification or sign-in',
    content: 'Page blocked or empty. Read another URL instead.',
  };

  const fullBody = page.text.trim();
  if (offset >= fullBody.length) return {
    status: 'no_evidence',
    userMessage: 'No additional content after this offset',
    content: 'Reached the end of this page. Try another result URL if more information is needed.',
  };
  let text = offset > 0
    ? fullBody.slice(offset, offset + evidenceBudget).trimEnd()
    : buildPageEvidence(page, question, evidenceBudget);
  if (!text) return { status: 'no_evidence', userMessage: 'No matching passage on this page',
    content: 'The page did not provide a relevant passage. Try another result or refine the query.' };
  const links = page.links.slice(0, 5).map(link => ({ title: link.title, url: link.url }));
  const sources = [{
    id: context.requestId,
    title: page.title,
    url: page.url,
    fetchedAt: page.fetchedAt,
    ...(page.iconUrl ? { iconUrl: page.iconUrl } : {}),
  }];
  const resolvedUrl = page.url;
  const resolvedTitle = page.title;
  const pageWasTruncated = page.truncated;
  const response = (): ToolResult => {
    const nextPos = offset + text.length;
    const hasMore = nextPos < fullBody.length;
    const truncated = text.length < fullBody.length || pageWasTruncated;
    return {
      status: truncated ? 'partial' : 'ok',
      sources,
      content: JSON.stringify({
        url: resolvedUrl,
        title: resolvedTitle,
        question,
        evidence: text,
        links,
        truncated,
        ...(hasMore ? { nextOffset: nextPos } : {}),
      }),
    };
  };
  while (utf8Length(JSON.stringify(response())) > context.maxResultBytes) {
    if (links.length) links.pop();
    else if (text.length > 100) text = text.slice(0, Math.floor(text.length * 0.75)).trimEnd();
    else return { status: 'unavailable', content: 'Insufficient context for page evidence and its source URL.' };
  }
  recordSources(context, [address, page.url, ...links.map(link => link.url)]);
  return response();
}

function isChallengeError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return ESCALATABLE_HTTP_RE.test(msg);
}

async function search(input: Record<string, JsonValue>, context: ToolContext): Promise<ToolResult> {
  const state = getTurnState(context);
  if (state.searchesUsed >= 3) return {
    status: 'unavailable', content: 'Search limit for turn reached; read returned URLs.',
  };
  const suppliedQuery = (input.query as string).trim();
  const subjectText = typeof input.subject === 'string' ? input.subject.trim() : '';
  const subject = topicTerms(subjectText);
  const query = matchingTerms(subject, suppliedQuery) === subject.length ? suppliedQuery : `${subjectText} ${suppliedQuery}`.trim();
  const site = query.match(/(?:^|\s)site:([\w.-]+)(?=\s|$)/i);
  const siteDomain = site?.[1]?.toLowerCase();
  const baseTerms = topicTerms(site ? query.replace(site[0], ' ') : query);
  if (!baseTerms.length || baseTerms.every(term => BROAD_TERMS.has(term))) {
    return { status: 'no_evidence', userMessage: 'A more specific search is needed',
      content: 'Use the subject, place, product, or event from the user’s question. Ask for the missing detail if the user did not supply it.' };
  }
  state.searchesUsed += 1;
  const startedAt = Date.now();

  let discoveredCount = 0;
  let scrapedCount = 0;
  let targetCount = MAX_TARGET_SITES;
  let verifiedCount = 0;
  let waveBaseScraped = 0;
  let inWaveFetch = false;
  let visitingSites: VisitingSiteInfo[] = [];
  const verifiedPreview: EvidenceSource[] = [];

  const suppliedRelated = Array.isArray(input.related_queries)
    ? input.related_queries
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .map(q => q.trim())
        .slice(0, 10)
    : [];

  let searchQueries: string[] = suppliedRelated.length ? suppliedRelated : [query];
  if (!suppliedRelated.length) {
    context.onProgress?.({
      stage: 'web_search',
      statusLabel: 'Finding relevant sources',
      detail: 'Asking model for 10 related search queries',
      progressRatio: 0.02,
    });
    try {
      const { generateRelatedSearchQueries } = require('../../routing/queryRouter') as typeof import('../../routing/queryRouter');
      const expanded = await generateRelatedSearchQueries({
        query,
        subject: subjectText,
        maxQueries: 10,
        signal: context.signal,
      });
      if (expanded.length) {
        searchQueries = expanded;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (context.signal.aborted || /cancel/i.test(msg)) {
        throw err;
      }
    }
  }
  if (context.signal.aborted) throw new Error('Request cancelled');

  const terms = searchQueries.length > 1
    ? [
        ...new Set([
          ...baseTerms,
          ...searchQueries
            .slice(1)
            .flatMap(q => topicTerms(siteDomain ? q.replace(/(?:^|\s)site:[\w.-]+(?=\s|$)/gi, ' ') : q)),
        ]),
      ].slice(0, 48)
    : baseTerms;

  const emitSearchProgress = (
    customLabel?: string,
    stage: 'web_search' | 'visit_website' | 'summarizing' = 'visit_website',
    customDetail?: string,
    progressRatio?: number,
    activeUrl?: string,
    activeIconUrl?: string
  ) => {
    if (stage === 'visit_website' && activeUrl) {
      visitingSites = mergeVisitingSite(visitingSites, activeUrl, activeIconUrl);
    }
    const lastVisited =
      stage === 'visit_website'
        ? (activeUrl
            ? { url: activeUrl, iconUrl: activeIconUrl }
            : visitingSites[visitingSites.length - 1])
        : undefined;
    context.onProgress?.({
      stage,
      statusLabel: customLabel ?? 'Exploring multiple sources',
      detail:
        customDetail ??
        `Reading ${scrapedCount} of ${targetCount} websites · ${verifiedCount} verified`,
      ...(progressRatio !== undefined ? { progressRatio } : {}),
      ...(stage === 'visit_website' && lastVisited
        ? {
            activeUrl: lastVisited.url,
            ...(lastVisited.iconUrl ? { activeIconUrl: lastVisited.iconUrl } : {}),
            visitingSites,
          }
        : {}),
      ...(verifiedPreview.length ? { sources: verifiedPreview.slice(0, 25) } : {}),
    });
  };

  emitSearchProgress(
    'Exploring the web',
    'web_search',
    searchQueries.length > 1
      ? `Searching ${searchQueries.length} related queries to gather URLs`
      : 'Discovering relevant website links'
  );

  const unsubProgress = subscribeWebProgress(context.requestId, payload => {
    if (!inWaveFetch || context.signal.aborted) return;
    if (payload.batchId?.includes(':discover')) return;
    if (typeof payload.completed === 'number' || typeof payload.activeUrl === 'string') {
      const completedCount = typeof payload.completed === 'number' ? payload.completed : 0;
      const liveScraped = Math.min(targetCount, waveBaseScraped + completedCount);
      const ratio = targetCount > 0 ? Math.min(0.85, (liveScraped / targetCount) * 0.85) : undefined;
      emitSearchProgress(
        'Gathering information',
        'visit_website',
        `Reading ${liveScraped} of ${targetCount} websites · ${verifiedCount} verified`,
        ratio,
        payload.activeUrl,
        payload.activeIconUrl
      );
    }
  });

  try {
    let discoverRound = 0;
    const discovery = await discoverSearchLinks({
      query,
      relatedQueries: searchQueries,
      terms,
      subject,
      siteDomain,
      maxCandidates: MAX_TARGET_SITES,
      startedAt,
      transport: {
        batchFetch: (items: DiscoveryRequestItem[]) =>
          fetchWaveBatch(items, `discover-${discoverRound++}`, context),
        renderFetch: (url: string, _key: string) =>
          fetchPage(url, context, true, context.requestId, SEARCH_TIMEOUT_MS),
        hasRender: !!NativeAgentTools?.renderPage,
        isAborted: () => context.signal.aborted,
      },
    });

    if (context.signal.aborted) throw new Error('Request cancelled');
    const candidates = discovery.candidates;
    if (!candidates.length) {
      return {
        status: discovery.sawOrganicLinks ? 'no_evidence' : 'unavailable',
        userMessage: discovery.sawChallenge
          ? 'Search engines blocked automated lookup'
          : discovery.sawOrganicLinks
            ? 'No results matched the subject'
            : 'Could not extract search results',
        content: 'No relevant result was available. Retry with simpler core terms or ask for a direct URL.',
      };
    }

    discoveredCount = candidates.length;
    targetCount = Math.min(MAX_TARGET_SITES, discoveredCount);
    emitSearchProgress('Exploring multiple sources', 'visit_website', `Found ${discoveredCount} candidate links`, 0.05);

    const queue: SearchCandidate[] = [...candidates];
    const queuedOrVisited = new Set<string>(candidates.map(c => c.url));
    const visitedUrls = new Set<string>();
    const hostCounts = new Map<string, number>();
    const scrapedPages: ScrapedWebPage[] = [];
    const seenScrapedUrls = new Set<string>();
    const seenScrapedHosts = new Set<string>();
    const renderQueue: SearchCandidate[] = [];
    const fallbackRenderQueue: SearchCandidate[] = [];

    const recordScrapedPage = (page: ScrapedWebPage): boolean => {
      if (page.httpStatus === 202 || isBlockedSearchPage(page) || isJavaScriptShell(page)) return false;
      const body = page.text.trim();
      if (body.length < 80) return false;
      const canonPageUrl = (() => {
        try {
          return canonicalizeUrl(page.url);
        } catch {
          return page.url;
        }
      })();
      if (seenScrapedUrls.has(canonPageUrl)) return false;
      seenScrapedUrls.add(canonPageUrl);
      scrapedPages.push(page);

      const fullCtx = `${page.title} ${body}`;
      const relevant = coversSubject(fullCtx, terms, subject) && matchingTerms(terms, fullCtx) > 0;
      if (relevant) {
        verifiedCount += 1;
        try {
          seenScrapedHosts.add(splitHttpsUrl(page.url).host);
        } catch {
          // Ignore malformed host
        }
        if (verifiedPreview.length < 25) {
          verifiedPreview.push({
            id: `${context.requestId}-p-${verifiedCount}`,
            title: page.title,
            url: page.url,
            fetchedAt: page.fetchedAt,
            ...(page.iconUrl ? { iconUrl: page.iconUrl } : {}),
          });
        }
      }
      return relevant;
    };

    let waveIndex = 0;
    while (queue.length > 0 && visitedUrls.size < MAX_TARGET_SITES && Date.now() - startedAt < 80000) {
      const remainingCap = MAX_TARGET_SITES - visitedUrls.size;
      const waveBatch: SearchCandidate[] = [];
      while (queue.length > 0 && waveBatch.length < Math.min(WAVE_SIZE, remainingCap)) {
        const next = queue.shift()!;
        if (visitedUrls.has(next.url)) continue;
        visitedUrls.add(next.url);
        try {
          const h = splitHttpsUrl(next.url).host;
          hostCounts.set(h, (hostCounts.get(h) ?? 0) + 1);
        } catch {
          // Ignore host parse error
        }
        waveBatch.push(next);
      }
      if (!waveBatch.length) break;

      waveBaseScraped = scrapedCount;
      inWaveFetch = true;
      if (waveBatch[0]?.url) {
        emitSearchProgress(
          'Exploring multiple sources',
          'visit_website',
          `Reading ${scrapedCount} of ${targetCount} websites · ${verifiedCount} verified`,
          targetCount > 0 ? Math.min(0.85, (scrapedCount / targetCount) * 0.85) : undefined,
          waveBatch[0].url
        );
      }
      let fetchedWave: ScrapedWebPage[];
      try {
        fetchedWave = await fetchWaveBatch(
          waveBatch.map((cand, idx) => ({ id: `w${waveIndex}-${idx}`, url: cand.url })),
          `w${waveIndex}`,
          context
        );
      } finally {
        inWaveFetch = false;
      }
      if (context.signal.aborted) throw new Error('Request cancelled');
      scrapedCount = visitedUrls.size;
      for (let i = 0; i < waveBatch.length; i += 1) {
        const fetchedPage = fetchedWave[i];
        const siteUrl = fetchedPage?.url || waveBatch[i].url;
        visitingSites = mergeVisitingSite(visitingSites, siteUrl, fetchedPage?.iconUrl);
      }

      const waveScrapedPages: ScrapedWebPage[] = [];
      for (let i = 0; i < waveBatch.length; i += 1) {
        const candidate = waveBatch[i];
        const page = fetchedWave[i];
        if (!page) continue;
        if (page.error) {
          if (isChallengeError(page.error) || page.httpStatus === 202) {
            renderQueue.push(candidate);
          }
          continue;
        }
        const isHtmlPage = page.mimeType === 'text/html' || page.mimeType === 'application/xhtml+xml';
        const emptyHtml = isHtmlPage && page.text.trim().length === 0;
        if (page.httpStatus === 202 || isJavaScriptShell(page) || (!isBlockedSearchPage(page) && emptyHtml)) {
          renderQueue.push(candidate);
          continue;
        }
        if (isBlockedSearchPage(page)) continue;
        waveScrapedPages.push(page);
        const isRelevant = recordScrapedPage(page);
        if (!isRelevant && isHtmlPage && page.text.trim().length >= 200) {
          fallbackRenderQueue.push(candidate);
        }
      }

      // Dynamic depth-1 outbound link expansion if fewer than 100 unique websites are queued/visited.
      if (visitedUrls.size + queue.length < MAX_TARGET_SITES && waveScrapedPages.length > 0 && Date.now() - startedAt < 70000) {
        const needed = MAX_TARGET_SITES - visitedUrls.size - queue.length;
        const expanded = expandOutboundCandidates(
          waveScrapedPages,
          queuedOrVisited,
          hostCounts,
          terms,
          subject,
          needed,
          siteDomain
        );
        for (const extra of expanded) {
          if (queuedOrVisited.add(extra.url)) {
            queue.push(extra);
          }
        }
        discoveredCount = Math.min(MAX_TARGET_SITES, discoveredCount + expanded.length);
        targetCount = Math.min(MAX_TARGET_SITES, Math.max(discoveredCount, visitedUrls.size));
      }

      emitSearchProgress(
        'Picking out key details',
        'visit_website',
        `Reading ${scrapedCount} of ${targetCount} websites · ${verifiedCount} verified`,
        targetCount > 0 ? Math.min(0.85, (scrapedCount / targetCount) * 0.85) : undefined
      );
      waveIndex += 1;
    }

    // Selective Tier-2 silent WebView escalation (zero modal) for top-ranked JS shells / 403s.
    const toRender = renderQueue.length ? renderQueue : fallbackRenderQueue;
    if (verifiedCount < 12 && toRender.length > 0 && NativeAgentTools?.renderPage && Date.now() - startedAt < 90000) {
      const prioritizedRender = [
        ...toRender.filter(item => !seenScrapedHosts.has(splitHttpsUrl(item.url).host)),
        ...toRender.filter(item => seenScrapedHosts.has(splitHttpsUrl(item.url).host)),
      ];
      const renderCandidates = prioritizedRender.slice(0, MAX_TIER2_RENDERS);
      let renderedAttempted = 0;
      for (const candidate of renderCandidates) {
        if (context.signal.aborted || Date.now() - startedAt >= 98000) break;
        if (verifiedCount >= 12 || (!renderQueue.length && verifiedCount >= 2)) break;
        renderedAttempted += 1;
        emitSearchProgress(
          'Gathering information',
          'visit_website',
          `Rendering ${renderedAttempted} of ${renderCandidates.length} interactive sites`,
          0.85 + (renderedAttempted / Math.max(1, renderCandidates.length)) * 0.08,
          candidate.url
        );
        try {
          const rendered = await fetchPage(candidate.url, context, true, context.requestId, SEARCH_TIMEOUT_MS);
          if (rendered.iconUrl || rendered.url !== candidate.url) {
            emitSearchProgress(
              'Gathering information',
              'visit_website',
              `Rendering ${renderedAttempted} of ${renderCandidates.length} interactive sites`,
              0.85 + (renderedAttempted / Math.max(1, renderCandidates.length)) * 0.08,
              rendered.url,
              rendered.iconUrl
            );
          }
          recordScrapedPage(rendered);
        } catch (error) {
          if (context.signal.aborted) throw error;
        }
        if (renderedAttempted >= MAX_TIER2_RENDERS) break;
      }
    }

    emitSearchProgress(
      verifiedCount > 0 ? 'Cross-checking findings' : 'Organizing findings',
      'summarizing',
      verifiedCount > 0
        ? `Comparing findings across ${verifiedCount} verified ${verifiedCount === 1 ? 'site' : 'sites'}`
        : 'Selecting relevant passages',
      0.95
    );

    // Cross-site SimHash dedup + global BM25 + recency + domain diversity fusion.
    const evidenceCharBudget = Math.max(400, Math.floor(context.maxResultBytes * 0.72));
    const fused = fuseCrossSiteEvidence(scrapedPages, terms, subject, evidenceCharBudget, {
      requestId: context.requestId,
      maxSources: 25,
    });

    if (!fused.pages.length) {
      return {
        status: discovery.sawChallenge || renderQueue.length > 0 ? 'unavailable' : 'no_evidence',
        userMessage:
          discovery.sawChallenge || renderQueue.length > 0
            ? 'Websites blocked automated scraping'
            : 'No matching evidence found in visited websites',
        content: 'Visited websites did not provide verified evidence for this query. Try more specific keywords or provide a direct URL.',
      };
    }

    const pagesOut = fused.pages.map(p => ({ url: p.url, title: p.title, text: p.text }));
    const sourcesOut: EvidenceSource[] = [...fused.sources];

    const buildPayloadJson = () =>
      JSON.stringify({
        question: suppliedQuery,
        visitedCount: visitedUrls.size,
        pages: pagesOut,
        note: 'Answer directly from scraped website passages above and cite sources inline with [1], [2].',
      });

    const fits = () =>
      utf8Length(
        JSON.stringify({
          status: 'ok',
          content: buildPayloadJson(),
          ...(sourcesOut.length ? { sources: sourcesOut } : {}),
        })
      ) <= context.maxResultBytes;

    while (!fits()) {
      if (pagesOut.length > 1) {
        pagesOut.pop();
      } else if (sourcesOut.length > 1) {
        sourcesOut.pop();
      } else if (pagesOut[0] && pagesOut[0].text.length > 120) {
        pagesOut[0].text = pagesOut[0].text.slice(0, Math.floor(pagesOut[0].text.length * 0.75)).trimEnd();
      } else {
        return {
          status: 'unavailable',
          content: 'The available context cannot fit a complete source. Start a shorter conversation.',
        };
      }
    }

    state.restrictedToAllowed = true;
    recordSources(context, [
      ...candidates.map(c => c.url),
      ...scrapedPages.map(p => p.url),
      ...sourcesOut.map(s => s.url),
    ]);
    return {
      status: 'ok',
      content: buildPayloadJson(),
      ...(sourcesOut.length ? { sources: sourcesOut } : {}),
    };
  } finally {
    unsubProgress();
  }
}

const webPlugin: AgentPlugin = {
  id: 'web',
  Settings: WebSettings,
  instructions: '',
  tools: [
    {
      name: 'web_read',
      description: 'Read full text and links from an HTTPS page. Use another URL if info is missing, pass offset=nextOffset on long pages, or render=true for JS.',
      statusLabel: 'Reading from',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'HTTPS URL from the user, search results, or a read page.', maxLength: 2048 },
          render: { type: 'boolean', description: 'Render JS when static HTML lacks content.' },
          question: { type: 'string', description: 'Optional focus query; omit or use summarize for full overview.', maxLength: 500 },
          offset: { type: 'integer', minimum: 0, maximum: 128000, description: 'Optional character offset to read further down a long page.' },
        },
        required: ['url'],
        additionalProperties: false,
      },
      execute: readPage,
    },
    {
      name: 'web_recall',
      description: 'Search saved offline pages on this phone.',
      statusLabel: 'Finding relevant knowledge',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Keywords in the saved source', maxLength: 300 },
        },
        required: ['query'],
        additionalProperties: false,
      },
      async execute(input, context) {
        if (!NativeAgentTools) return { status: 'unavailable', content: 'Saved sources unavailable.' };
        const rows: Array<Pick<ScrapedWebPage, 'url' | 'title' | 'fetchedAt' | 'text'>> =
          JSON.parse(await NativeAgentTools.searchSources(input.query as string));
        const ranked = lexicalRetriever.retrieve(
          input.query as string,
          rows.map((row, index) => ({ index, text: row.text, metadata: row.url })),
          3
        );
        if (!ranked.length) return { status: 'no_evidence', content: 'No matching saved passage.' };
        recordSources(context, ranked.map(({ index }) => rows[index].url));
        return {
          status: 'ok',
          content: ranked.map(chunk => `Saved from ${chunk.metadata}: ${chunk.text}`).join('\n\n'),
          sources: ranked.map(({ index }) => ({
            id: `${context.requestId}-${index}`,
            title: rows[index].title,
            url: rows[index].url,
            fetchedAt: rows[index].fetchedAt,
          })),
        };
      },
    },
    {
      name: 'web_search',
      description: 'Discover links across search engines, visit and scrape up to 100 websites, and return verified passages.',
      statusLabel: 'Exploring the web',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Public search terms with subject, requested fact, place, version or date.', maxLength: 300 },
          subject: { type: 'string', description: 'Exact identifying entity from the question.', maxLength: 90 },
          related_queries: {
            type: 'array',
            description: 'Optional list of up to 10 related search queries for discovering URLs.',
            maxItems: 10,
            items: { type: 'string', maxLength: 300 },
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
      execute: search,
    },
  ],
};
export default webPlugin;
