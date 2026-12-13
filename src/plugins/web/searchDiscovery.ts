export interface WebLink {
  title: string;
  url: string;
}

export interface ScrapedWebPage {
  url: string;
  title: string;
  text: string;
  fetchedAt: string;
  mimeType: string;
  truncated: boolean;
  httpStatus?: number;
  iconUrl?: string;
  links: WebLink[];
  nextForms?: Array<Record<string, string>>;
  error?: string;
}

export interface SearchCandidate {
  url: string;
  title: string;
  engine?: SearchEngineId;
  depth?: number;
  score: number;
}

export type SearchEngineId = 'ddg_html' | 'ddg_lite' | 'bing' | 'mojeek' | 'brave';

export interface DiscoveryRequestItem {
  id: string;
  url: string;
  engine: SearchEngineId;
  formParams?: Record<string, string>;
}

export interface DiscoveryTransport {
  batchFetch(items: DiscoveryRequestItem[]): Promise<ScrapedWebPage[]>;
  renderFetch(url: string, key: string): Promise<ScrapedWebPage>;
  hasRender: boolean;
  isAborted(): boolean;
}

export const BLOCKED_TITLE_RE =
  /^(just a moment|access denied|verify you are human|attention required|anomaly|captcha|bot verification|security check|one more step)/i;
export const JS_REQUIRED_RE =
  /(enable javascript|javascript (is |must be )?(enabled|required)|please turn on javascript|checking your browser|please wait while we verify)/i;
export const ESCALATABLE_HTTP_RE =
  /Source unavailable \((403|406|429|503|202)\)|Rendering cancelled|ERR_CAPTCHA_BLOCKED/i;

export const QUERY_FILLER = new Set(
  'a an and are as at by can did do does for from how i in is it me now of on or present that the this to what when where which who why with please find search web website websites online official current currently latest today recent update updates मुझे क्या कैसे की के का में है और'.split(' ')
);
export const BROAD_TERMS = new Set(
  'new news weather forecast results result price information details मौसम समाचार'.split(' ')
);

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const TRACKING_PARAM_RE =
  /^(?:utm_[a-z0-9_]+|fbclid|gclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|igshid|ref_src|ref_url|_hsenc|_hsmi|yclid)$/i;
const NON_WEB_EXT_RE =
  /\.(?:jpe?g|png|gif|webp|svg|ico|mp4|m3u8|webm|mov|avi|mp3|wav|flac|aac|ogg|zip|tar|gz|rar|7z|exe|dmg|apk|css|js|woff2?|ttf|eot)$/i;
const ENGINE_COOLDOWN_MS = 120_000;
const engineCooldownUntil = new Map<SearchEngineId, number>();

export function resetSearchEngineBreakers(): void {
  engineCooldownUntil.clear();
}

export function areAllDiscoveryEnginesCoolingDown(now = Date.now()): boolean {
  const engines: SearchEngineId[] = ['ddg_html', 'ddg_lite', 'bing', 'brave'];
  return engines.every(engine => isEngineCoolingDown(engine, now));
}

function isEngineCoolingDown(engine: SearchEngineId, now = Date.now()): boolean {
  const until = engineCooldownUntil.get(engine) ?? 0;
  if (until > now) return true;
  if (until > 0) engineCooldownUntil.delete(engine);
  return false;
}

function tripEngineBreaker(engine: SearchEngineId, now = Date.now()): void {
  engineCooldownUntil.set(engine, now + ENGINE_COOLDOWN_MS);
}

export function splitHttpsUrl(value: string): { host: string; suffix: string } {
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

export function canonicalizeUrl(value: string): string {
  const clean = publicHttpsUrl(value);
  const { host, suffix } = splitHttpsUrl(clean);
  const qIndex = suffix.indexOf('?');
  if (qIndex === -1) return `https://${host}${suffix || '/'}`;
  const path = suffix.slice(0, qIndex) || '/';
  const rawQuery = suffix.slice(qIndex + 1);
  if (!rawQuery) return `https://${host}${path}`;
  const kept = rawQuery.split('&').filter(part => {
    if (!part) return false;
    const rawKey = part.split('=')[0];
    let decodedKey = rawKey;
    try {
      decodedKey = decodeURIComponent(rawKey);
    } catch {
      // Keep rawKey if malformed percent encoding
    }
    return !TRACKING_PARAM_RE.test(decodedKey);
  });
  return kept.length ? `https://${host}${path}?${kept.join('&')}` : `https://${host}${path}`;
}

function decodeBase64UrlToUtf8(encoded: string): string | null {
  try {
    const clean = encoded.trim().replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/');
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

export function isSearchEngineChromeHost(host: string): boolean {
  return (
    host === 'duckduckgo.com' ||
    host.endsWith('.duckduckgo.com') ||
    host === 'bing.com' ||
    host.endsWith('.bing.com') ||
    host === 'bingj.com' ||
    host.endsWith('.bingj.com') ||
    host === 'go.microsoft.com' ||
    host === 'login.live.com' ||
    host === 'mojeek.com' ||
    host.endsWith('.mojeek.com') ||
    host === 'search.brave.com' ||
    host.endsWith('.search.brave.com')
  );
}

export function isNonWebAssetUrl(url: string): boolean {
  const path = splitHttpsUrl(url).suffix.split('?')[0];
  return NON_WEB_EXT_RE.test(path);
}

export function unwrapSearchResultUrl(rawUrl: string): string | null {
  const linkHost = splitHttpsUrl(rawUrl).host;
  if (linkHost === 'duckduckgo.com' || linkHost.endsWith('.duckduckgo.com')) {
    return new URL(rawUrl).searchParams.get('uddg');
  }
  if (linkHost === 'bing.com' || linkHost.endsWith('.bing.com')) {
    const parsed = new URL(rawUrl);
    for (const key of ['u', 'url', 'r']) {
      const param = parsed.searchParams.get(key);
      if (!param) continue;
      if (param.startsWith('a1')) return decodeBase64UrlToUtf8(param.slice(2));
      if (/^https:\/\//i.test(param)) return param;
    }
    if (/^\/(?:ck\/a|aclick)/i.test(parsed.pathname)) return null;
  }
  return rawUrl;
}

export function isBlockedSearchPage(page: { title: string; text: string }): boolean {
  return (
    BLOCKED_TITLE_RE.test(page.title) ||
    /unfortunately, bots|anomaly-modal|complete the following challenge|one last step|unusual traffic/i.test(page.text)
  );
}

export function isJavaScriptShell(page: { text: string }): boolean {
  return page.text.trim().length < 600 && JS_REQUIRED_RE.test(page.text);
}

export function words(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
}

export function topicTerms(query: string): string[] {
  return [...new Set(words(query).filter(term => !QUERY_FILLER.has(term)))];
}

export function matchingTerms(terms: string[], text: string): number {
  if (!terms.length) return 0;
  const vocabulary = new Set(words(text));
  return terms.reduce((count, term) => count + Number(vocabulary.has(term)), 0);
}

export function coversSubject(text: string, terms: string[], subject: string[]): boolean {
  if (subject.length) {
    const hits = matchingTerms(subject, text);
    if (hits === subject.length) return true;
    // Allow a missing generic descriptor, never a different model, place or version.
    const core = subject.filter(term => !/^(?:news|weather|forecast|price|details|official|मौसम|समाचार)$/.test(term));
    return core.length >= 1 && core.length < subject.length && matchingTerms(core, text) === core.length;
  }
  const identifiers = terms.filter(term => !BROAD_TERMS.has(term));
  return !identifiers.length || matchingTerms(identifiers, text) > 0;
}

// Small tie-breaker only. A matching domain alone cannot qualify a passage.
export function publisherBonus(host: string, subject: string[]): number {
  if (/\.(?:gov|gov\.[a-z]{2}|nic\.in)$/i.test(host)) return 1;
  const labels = host.split('.');
  return subject.some(term => term.length >= 4 && !BROAD_TERMS.has(term) && labels.includes(term)) ? 1 : 0;
}

export function matchesSearchProvider(actualUrl: string, expectedUrl: string): boolean {
  const actual = splitHttpsUrl(actualUrl);
  const expected = splitHttpsUrl(expectedUrl);
  const actualPath = actual.suffix.split('?')[0].replace(/\/$/, '');
  const expectedPath = expected.suffix.split('?')[0].replace(/\/$/, '');
  if (actual.host === expected.host && actualPath === expectedPath) return true;
  if (expected.host.endsWith('.duckduckgo.com')) {
    return (
      (actual.host === 'duckduckgo.com' || actual.host.endsWith('.duckduckgo.com')) &&
      (actualPath === '' || actualPath === expectedPath || actualPath === '/html' || actualPath === '/lite')
    );
  }
  if (expected.host.endsWith('.bing.com')) {
    return (actual.host === 'bing.com' || actual.host.endsWith('.bing.com')) && actualPath === '/search';
  }
  if (expected.host.endsWith('.mojeek.com')) {
    return (actual.host === 'mojeek.com' || actual.host.endsWith('.mojeek.com')) && actualPath === '/search';
  }
  if (expected.host.endsWith('.brave.com')) {
    return (actual.host === 'search.brave.com' || actual.host.endsWith('.brave.com')) && actualPath === '/search';
  }
  return false;
}

function extractLinksFromSerpPage(
  page: ScrapedWebPage,
  engine: SearchEngineId,
  siteDomain?: string
): Array<{ url: string; title: string; engine: SearchEngineId; rank: number }> {
  const seen = new Set<string>();
  const results: Array<{ url: string; title: string; engine: SearchEngineId; rank: number }> = [];
  for (let i = 0; i < page.links.length; i += 1) {
    const link = page.links[i];
    try {
      const title = link.title?.trim();
      if (!title) continue;
      const target = unwrapSearchResultUrl(link.url);
      if (!target) continue;
      const cleanUrl = canonicalizeUrl(target);
      const host = splitHttpsUrl(cleanUrl).host;
      if (isSearchEngineChromeHost(host) || isNonWebAssetUrl(cleanUrl)) continue;
      if (siteDomain && host !== siteDomain && !host.endsWith(`.${siteDomain}`)) continue;
      if (seen.has(cleanUrl)) continue;
      seen.add(cleanUrl);
      results.push({ url: cleanUrl, title: title.slice(0, 200), engine, rank: results.length });
    } catch {
      // Ignore malformed candidate links
    }
  }
  return results;
}

interface RawDiscoveredLink {
  url: string;
  title: string;
  engine: SearchEngineId;
  rank: number;
}

export function rankAndDiversifyCandidates(
  rawLinks: RawDiscoveredLink[],
  terms: string[],
  subject: string[],
  maxCount: number,
  hostCap = 3,
  siteDomain?: string,
  excludedUrls?: Set<string>
): SearchCandidate[] {
  const byUrl = new Map<
    string,
    { url: string; title: string; engines: Set<SearchEngineId>; bestRank: number; baseScore: number; hits: number }
  >();

  const minStrict = Math.min(2, terms.length);
  const strictMatches: Array<{ item: RawDiscoveredLink; bonus: number }> = [];
  const relaxedMatches: Array<{ item: RawDiscoveredLink; bonus: number }> = [];
  const tailOrganic: Array<{ item: RawDiscoveredLink; bonus: number }> = [];

  for (const item of rawLinks) {
    if (excludedUrls?.has(item.url)) continue;
    try {
      const { host, suffix } = splitHttpsUrl(item.url);
      const path = suffix.split('?')[0];
      const label = `${item.title} ${host} ${path}`;
      const covers = coversSubject(label, terms, subject);
      const matches = matchingTerms(terms, label);
      if (covers && matches >= minStrict) {
        strictMatches.push({ item, bonus: 12 });
      } else if (matches >= 1) {
        relaxedMatches.push({ item, bonus: covers ? 6 : 2 });
      } else if (!subject.length) {
        tailOrganic.push({ item, bonus: 0 });
      }
    } catch {
      // Ignore malformed candidate
    }
  }

  const chosenRaw =
    strictMatches.length >= 20
      ? strictMatches
      : strictMatches.length + relaxedMatches.length >= 10
        ? [...strictMatches, ...relaxedMatches]
        : [...strictMatches, ...relaxedMatches, ...tailOrganic];

  for (const { item, bonus } of chosenRaw) {
    const { host, suffix } = splitHttpsUrl(item.url);
    const path = suffix.split('?')[0];
    const label = `${item.title} ${host} ${path}`;
    const matches = matchingTerms(terms, label);
    const titleMatches = matchingTerms(terms, item.title);
    const pathMatches = matchingTerms(terms, path);
    const rankBonus = Math.max(0, 1.5 - item.rank * 0.05);
    const score =
      bonus +
      matches * 4 +
      titleMatches * 2 +
      pathMatches +
      rankBonus + publisherBonus(host, subject) +
      Number(path.length > 1) * 0.25;

    const existing = byUrl.get(item.url);
    if (!existing) {
      byUrl.set(item.url, {
        url: item.url,
        title: item.title,
        engines: new Set([item.engine]),
        bestRank: item.rank,
        baseScore: score,
        hits: 1,
      });
    } else {
      existing.engines.add(item.engine);
      existing.bestRank = Math.min(existing.bestRank, item.rank);
      if (item.title.length > existing.title.length) existing.title = item.title;
      existing.baseScore = Math.max(existing.baseScore, score);
      existing.hits += 1;
    }
  }

  const scored: SearchCandidate[] = [...byUrl.values()]
    .map(entry => ({
      url: entry.url,
      title: entry.title,
      engine: [...entry.engines][0],
      depth: 0,
      score: entry.baseScore + (entry.engines.size - 1) * 2.5 + Math.min(4, (entry.hits - 1) * 1.5),
    }))
    .sort((a, b) => b.score - a.score);

  const effectiveHostCap = siteDomain ? maxCount : hostCap;
  const hostBuckets = new Map<string, SearchCandidate[]>();
  const hostOrder: string[] = [];

  for (const item of scored) {
    const host = splitHttpsUrl(item.url).host;
    let bucket = hostBuckets.get(host);
    if (!bucket) {
      bucket = [];
      hostBuckets.set(host, bucket);
      hostOrder.push(host);
    }
    if (bucket.length < effectiveHostCap) {
      bucket.push(item);
    }
  }

  // Interleave across hosts so wave 1 hits max distinct websites first.
  const diversified: SearchCandidate[] = [];
  for (let tier = 0; tier < effectiveHostCap && diversified.length < maxCount; tier += 1) {
    for (const host of hostOrder) {
      const bucket = hostBuckets.get(host);
      if (bucket && bucket[tier]) {
        diversified.push(bucket[tier]);
        if (diversified.length >= maxCount) break;
      }
    }
  }
  return diversified;
}

export function expandOutboundCandidates(
  pages: ScrapedWebPage[],
  alreadySeenUrls: Set<string>,
  hostCounts: Map<string, number>,
  terms: string[],
  subject: string[],
  needed: number,
  siteDomain?: string,
  hostCap = 3
): SearchCandidate[] {
  if (needed <= 0 || !pages.length) return [];
  const effectiveHostCap = siteDomain ? 100 : hostCap;
  const scored: SearchCandidate[] = [];
  const seenLocal = new Set<string>();
  const minMatches = Math.min(2, terms.length);

  for (const page of pages) {
    for (const link of page.links) {
      try {
        if (!link.title?.trim()) continue;
        const cleanUrl = canonicalizeUrl(link.url);
        if (alreadySeenUrls.has(cleanUrl) || seenLocal.has(cleanUrl)) continue;
        const { host, suffix } = splitHttpsUrl(cleanUrl);
        if (isSearchEngineChromeHost(host) || isNonWebAssetUrl(cleanUrl)) continue;
        if (siteDomain && host !== siteDomain && !host.endsWith(`.${siteDomain}`)) continue;
        if ((hostCounts.get(host) ?? 0) >= effectiveHostCap) continue;
        const path = suffix.split('?')[0];
        const label = `${link.title} ${host} ${path}`;
        if (!coversSubject(label, terms, subject)) continue;
        const matches = matchingTerms(terms, label);
        if (matches < minMatches) continue;
        seenLocal.add(cleanUrl);
        const score = matches * 4 + matchingTerms(terms, link.title) * 2 + matchingTerms(terms, path);
        scored.push({ url: cleanUrl, title: link.title.trim().slice(0, 160), depth: 1, score });
      } catch {
        // Ignore malformed outbound links
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const picked: SearchCandidate[] = [];
  const localHostCounts = new Map(hostCounts);
  for (const candidate of scored) {
    if (picked.length >= needed) break;
    const host = splitHttpsUrl(candidate.url).host;
    const count = localHostCounts.get(host) ?? 0;
    if (count >= effectiveHostCap) continue;
    localHostCounts.set(host, count + 1);
    picked.push(candidate);
  }
  return picked;
}

export async function discoverSearchLinks(params: {
  query: string;
  relatedQueries?: string[];
  terms: string[];
  subject: string[];
  siteDomain?: string;
  maxCandidates?: number;
  excludedUrls?: Set<string>;
  discoveryBudgetMs?: number;
  startedAt: number;
  transport: DiscoveryTransport;
}): Promise<{
  candidates: SearchCandidate[];
  sawChallenge: boolean;
  sawOrganicLinks: boolean;
}> {
  const {
    query,
    relatedQueries,
    terms,
    subject,
    siteDomain,
    maxCandidates = 100,
    excludedUrls,
    discoveryBudgetMs = 40000,
    startedAt,
    transport,
  } = params;
  const round2CutoffMs = Math.round(discoveryBudgetMs * 0.625);
  const round3CutoffMs = Math.round(discoveryBudgetMs * 0.75);
  const renderStartCutoffMs = Math.round(discoveryBudgetMs * 0.875);
  const encoded = encodeURIComponent(query);
  const seenQueries = new Set<string>([query.trim().toLowerCase()]);
  const extraQueries = (relatedQueries ?? [])
    .map(item => item.trim())
    .filter(item => {
      const key = item.toLowerCase();
      if (!item || seenQueries.has(key)) return false;
      seenQueries.add(key);
      return true;
    })
    .slice(0, 9);
  const rawCollected: RawDiscoveredLink[] = [];
  let sawChallenge = false;
  let sawOrganicLinks = false;

  const ddgNextForms: Array<{ engine: 'ddg_html' | 'ddg_lite'; url: string; formParams: Record<string, string> }> = [];
  let bingCount = 0;

  const processResponses = (
    requests: DiscoveryRequestItem[],
    responses: ScrapedWebPage[]
  ): void => {
    for (let i = 0; i < requests.length; i += 1) {
      const req = requests[i];
      const page = responses[i];
      if (!page) continue;
      if (page.error) {
        if (ESCALATABLE_HTTP_RE.test(page.error) || page.httpStatus === 202 || page.httpStatus === 403 || page.httpStatus === 429) {
          sawChallenge = true;
          tripEngineBreaker(req.engine);
        }
        continue;
      }
      if (isBlockedSearchPage(page) || page.httpStatus === 202) {
        sawChallenge = true;
        tripEngineBreaker(req.engine);
        continue;
      }
      if (!matchesSearchProvider(page.url, req.url)) continue;
      const extracted = extractLinksFromSerpPage(page, req.engine, siteDomain);
      if (extracted.length > 0) {
        sawOrganicLinks = true;
        rawCollected.push(...extracted);
      }
      if (req.engine === 'bing') bingCount += extracted.length;
      if ((req.engine === 'ddg_html' || req.engine === 'ddg_lite') && Array.isArray(page.nextForms)) {
        for (const formParams of page.nextForms) {
          ddgNextForms.push({
            engine: req.engine,
            url: req.engine === 'ddg_html' ? 'https://html.duckduckgo.com/html/' : 'https://lite.duckduckgo.com/lite/',
            formParams,
          });
        }
      }
    }
  };

  const runDiscoveryBatches = async (items: DiscoveryRequestItem[]): Promise<void> => {
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25);
      const responses = await transport.batchFetch(chunk);
      if (transport.isAborted()) throw new Error('Request cancelled');
      processResponses(chunk, responses);
    }
  };

  // Round 1: Multi-engine concurrent discovery (starts with DDG HTML for deterministic compatibility).
  const round1: DiscoveryRequestItem[] = [];
  if (!isEngineCoolingDown('ddg_html')) {
    round1.push({ id: 'd1-ddg', url: `https://html.duckduckgo.com/html/?q=${encoded}`, engine: 'ddg_html' });
  }
  if (!isEngineCoolingDown('bing')) {
    round1.push({ id: 'd1-bing1', url: `https://www.bing.com/search?q=${encoded}&first=1`, engine: 'bing' });
    round1.push({ id: 'd1-bing2', url: `https://www.bing.com/search?q=${encoded}&first=11`, engine: 'bing' });
  }
  if (!isEngineCoolingDown('ddg_lite')) {
    round1.push({ id: 'd1-lite', url: `https://lite.duckduckgo.com/lite/?q=${encoded}`, engine: 'ddg_lite' });
  }
  extraQueries.forEach((extraQuery, idx) => {
    const encodedExtra = encodeURIComponent(extraQuery);
    if (!isEngineCoolingDown('ddg_html')) {
      round1.push({ id: `rq${idx}-ddg`, url: `https://html.duckduckgo.com/html/?q=${encodedExtra}`, engine: 'ddg_html' });
    } else if (!isEngineCoolingDown('ddg_lite')) {
      round1.push({ id: `rq${idx}-lite`, url: `https://lite.duckduckgo.com/lite/?q=${encodedExtra}`, engine: 'ddg_lite' });
    }
    if (!isEngineCoolingDown('bing')) {
      round1.push({ id: `rq${idx}-bing`, url: `https://www.bing.com/search?q=${encodedExtra}&first=1`, engine: 'bing' });
    }
  });

  if (round1.length > 0) {
    await runDiscoveryBatches(round1);
  }

  let candidates = rankAndDiversifyCandidates(rawCollected, terms, subject, maxCandidates, 3, siteDomain, excludedUrls);

  // Round 2: Real DDG POST pagination + Bing/Mojeek next pages when primary pages were multi-result.
  if (candidates.length < maxCandidates && Date.now() - startedAt < round2CutoffMs) {
    const round2: DiscoveryRequestItem[] = [];
    const formsForRound2 = ddgNextForms.splice(0, 4);
    formsForRound2.forEach((entry, idx) => {
      if (!isEngineCoolingDown(entry.engine)) {
        round2.push({
          id: `d2-${entry.engine}-${idx}`,
          url: entry.url,
          engine: entry.engine,
          formParams: entry.formParams,
        });
      }
    });
    if (bingCount >= 5 && !isEngineCoolingDown('bing')) {
      round2.push(
        { id: 'd2-bing3', url: `https://www.bing.com/search?q=${encoded}&first=21`, engine: 'bing' },
        { id: 'd2-bing4', url: `https://www.bing.com/search?q=${encoded}&first=31`, engine: 'bing' },
        { id: 'd2-bing5', url: `https://www.bing.com/search?q=${encoded}&first=41`, engine: 'bing' }
      );
    }
    if (round2.length > 0) {
      await runDiscoveryBatches(round2);
      candidates = rankAndDiversifyCandidates(rawCollected, terms, subject, maxCandidates, 3, siteDomain, excludedUrls);
    }
  }

  // Round 3: DDG page 3 chaining + Brave Search fallback when < 40 candidates.
  if (candidates.length < Math.min(40, maxCandidates) && Date.now() - startedAt < round3CutoffMs) {
    const round3: DiscoveryRequestItem[] = [];
    const formsForRound3 = ddgNextForms.splice(0, 2);
    formsForRound3.forEach((entry, idx) => {
      if (!isEngineCoolingDown(entry.engine)) {
        round3.push({
          id: `d3-${entry.engine}-${idx}`,
          url: entry.url,
          engine: entry.engine,
          formParams: entry.formParams,
        });
      }
    });
    if ((candidates.length === 0 || (candidates.length < 40 && sawOrganicLinks)) && !isEngineCoolingDown('brave')) {
      round3.push(
        { id: 'd3-brave0', url: `https://search.brave.com/search?q=${encoded}&offset=0`, engine: 'brave' },
        { id: 'd3-brave1', url: `https://search.brave.com/search?q=${encoded}&offset=1`, engine: 'brave' }
      );
    }
    if (round3.length > 0) {
      await runDiscoveryBatches(round3);
      candidates = rankAndDiversifyCandidates(rawCollected, terms, subject, maxCandidates, 3, siteDomain, excludedUrls);
    }
  }

  // Round 4: Silent WebView fallback ONLY if all static HTML search discovery yielded 0 candidates.
  if (!candidates.length && !transport.isAborted() && transport.hasRender && Date.now() - startedAt < renderStartCutoffMs) {
    const fallbackTargets: Array<{ url: string; engine: SearchEngineId; key: string }> = [
      { url: `https://www.bing.com/search?q=${encoded}`, engine: 'bing', key: 'bing-render' },
      { url: `https://html.duckduckgo.com/html/?q=${encoded}`, engine: 'ddg_html', key: 'ddg-render' },
    ];
    for (const target of fallbackTargets) {
      if (transport.isAborted() || Date.now() - startedAt >= discoveryBudgetMs) break;
      try {
        const rendered = await transport.renderFetch(target.url, target.key);
        if (transport.isAborted()) throw new Error('Request cancelled');
        if (isBlockedSearchPage(rendered) || rendered.httpStatus === 202) {
          sawChallenge = true;
          continue;
        }
        if (!matchesSearchProvider(rendered.url, target.url)) continue;
        const extracted = extractLinksFromSerpPage(rendered, target.engine, siteDomain);
        if (extracted.length) {
          sawOrganicLinks = true;
          rawCollected.push(...extracted);
          candidates = rankAndDiversifyCandidates(rawCollected, terms, subject, maxCandidates, 3, siteDomain, excludedUrls);
          if (candidates.length > 0) break;
        }
      } catch (err) {
        if (transport.isAborted()) throw err;
        const msg = err instanceof Error ? err.message : String(err ?? '');
        if (ESCALATABLE_HTTP_RE.test(msg)) sawChallenge = true;
      }
    }
  }

  return { candidates, sawChallenge, sawOrganicLinks };
}
