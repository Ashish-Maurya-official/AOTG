import NativeAgentTools from '../../native/turbo_modules/AgentTools/NativeAgentTools';
import { chunkText, lexicalRetriever, retrieveContext } from '../../rag/retrieval';
import { utf8Length } from '../../agentCore/registry';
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

function isJavaScriptShell(page: Page): boolean {
  return page.text.trim().length < 600 && JS_REQUIRED_RE.test(page.text);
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
    .slice(0, 20);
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
  requestKey = context.requestId,
  timeoutMs?: number
): Promise<Page> {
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
    const result: Page = JSON.parse(raw);
    if (context.signal.aborted) throw new Error('Request cancelled');
    if (typeof result.text !== 'string' || typeof result.fetchedAt !== 'string' || !Array.isArray(result.links)) throw new Error('Invalid page');
    publicHttpsUrl(result.url);
    return result;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    context.signal.removeEventListener('abort', cancel);
  }
}

interface SearchCandidate {
  url: string;
  title: string;
  snippet?: string;
}

const QUERY_FILLER = new Set(
  'a an and are as at by can did do does for from how i in is it me of on or that the this to what when where which who why with please find search web website websites online official current latest today recent update updates मुझे क्या कैसे की के का में है और'.split(' ')
);
const BROAD_TERMS = new Set('new news weather forecast results result price information details मौसम समाचार'.split(' '));

function words(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
}

function topicTerms(query: string): string[] {
  return [...new Set(words(query).filter(term => !QUERY_FILLER.has(term)))];
}

function matchingTerms(terms: string[], text: string): number {
  const vocabulary = new Set(words(text));
  return terms.reduce((count, term) => count + Number(vocabulary.has(term)), 0);
}

function coversSubject(text: string, terms: string[], subject: string[]): boolean {
  if (subject.length) return matchingTerms(subject, text) === subject.length;
  const identifiers = terms.filter(term => !BROAD_TERMS.has(term));
  return !identifiers.length || matchingTerms(identifiers, text) > 0;
}

function rankResults(candidates: SearchCandidate[], terms: string[], subject: string[]): SearchCandidate[] {
  const seen = new Set<string>();
  const ranked = candidates.flatMap(candidate => {
    if (seen.has(candidate.url)) return [];
    const { host, suffix } = splitHttpsUrl(candidate.url);
    const path = suffix.split('?')[0];
    const label = candidate.title + ' ' + host + ' ' + path;
    const description = label + ' ' + (candidate.snippet || '');
    if (!coversSubject(description, terms, subject)) return [];
    const matches = matchingTerms(terms, description);
    if (matches < Math.min(2, terms.length)) return [];
    seen.add(candidate.url);
    const score = matches * 4 + matchingTerms(terms, candidate.title) * 2 +
      matchingTerms(terms, path) + Number(path.length > 1) * 0.25;
    return [{ candidate, score }];
  });
  return ranked.sort((a, b) => b.score - a.score).map(item => item.candidate);
}

function buildPageEvidence(page: Page, question: string, budget: number, subject: string[] = []): string {
  const body = page.text.trim();
  if (!question.trim() || /^(?:summari[sz]e|summary|overview|सारांश|संक्षेप)$/iu.test(question.trim())) {
    return body.length <= budget ? body : retrieveContext('summarize', body, budget);
  }
  const terms = topicTerms(question);
  if (!terms.length) return '';
  const chunks = chunkText(body, Math.min(600, budget));
  const ranked = lexicalRetriever.retrieve(terms.join(' '), chunks, 6);
  const passages = ranked.filter(chunk => {
    const context = page.title + ' ' + chunk.text;
    return coversSubject(context, terms, subject) &&
      matchingTerms(terms, context) >= Math.min(terms.length, Math.max(2, Math.ceil(terms.length / 2)));
  }).sort((a, b) => matchingTerms(terms, b.text) - matchingTerms(terms, a.text));
  return passages.map(chunk => chunk.text).join('\n\n').slice(0, budget).trim();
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
      (page.text.trim().length < 80 || isJavaScriptShell(page)));

  if (shouldRender) {
    try {
      page = await fetchPage(page ? page.url : address, context, true);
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
  if (blocked || isJavaScriptShell(page) || page.text.trim().length < 80) return {
    status: 'unavailable',
    userMessage: 'Page requires JavaScript verification or sign-in',
    content: 'Page blocked or empty. Read another URL instead.',
  };

  let text = buildPageEvidence(page, question, evidenceBudget);
  if (!text) return { status: 'no_evidence', userMessage: 'No matching passage on this page',
    content: 'The page did not provide a relevant passage. Try another result or refine the query.' };
  const links = page.links.slice(0, 5);
  const sources = [{ id: context.requestId, title: page.title, url: page.url, fetchedAt: page.fetchedAt }];
  const response = (): ToolResult => {
    const truncated = text.length < page.text.trim().length || page.truncated;
    return { status: truncated ? 'partial' : 'ok', sources, content: JSON.stringify({ evidence: text, links, truncated }) };
  };
  while (utf8Length(JSON.stringify(response())) > context.maxResultBytes) {
    if (links.length) links.pop();
    else if (text.length > 100) text = text.slice(0, Math.floor(text.length * 0.75)).trimEnd();
    else return { status: 'unavailable', content: 'Insufficient context for page evidence and its source URL.' };
  }
  recordSources(context, [address, page.url, ...links.map(link => link.url)]);
  return response();
}

async function search(input: Record<string, JsonValue>, context: ToolContext): Promise<ToolResult> {
  const state = getTurnState(context);
  if (state.searchesUsed >= 3) return {
    status: 'unavailable', content: 'Search limit for turn reached; read returned URLs.',
  };
  const suppliedQuery = (input.query as string).trim();
  const subjectText = typeof input.subject === 'string' ? input.subject.trim() : '';
  const subject = topicTerms(subjectText);
  const query = matchingTerms(subject, suppliedQuery) === subject.length ? suppliedQuery : subjectText + ' ' + suppliedQuery;
  const site = query.match(/(?:^|\s)site:([\w.-]+)(?=\s|$)/i);
  const terms = topicTerms(site ? query.replace(site[0], ' ') : query);
  if (!terms.length || terms.every(term => BROAD_TERMS.has(term))) {
    return { status: 'no_evidence', userMessage: 'A more specific search is needed',
      content: 'Use the subject, place, product, or event from the user’s question. Ask for the missing detail if the user did not supply it.' };
  }
  state.searchesUsed += 1;
  const encoded = encodeURIComponent(query);
  let sawChallenge = false;
  let sawOrganicLinks = false;
  async function discover(endpoint: string, key: string): Promise<SearchCandidate[]> {
    const page = await fetchPage(endpoint, context, false, context.requestId + ':' + key, 6500);
    if (isBlockedSearchPage(page) || page.httpStatus === 202) { sawChallenge = true; return []; }
    const actual = splitHttpsUrl(page.url);
    const expected = splitHttpsUrl(endpoint);
    const path = (suffix: string) => suffix.split('?')[0].replace(/\/$/, '');
    if (actual.host !== expected.host || path(actual.suffix) !== path(expected.suffix)) return [];
    let links = extractSearchResults(page);
    if (site) {
      const domain = site[1].toLowerCase();
      links = links.filter(link => {
        const host = splitHttpsUrl(link.url).host;
        return host === domain || host.endsWith('.' + domain);
      });
    }
    if (links.length) sawOrganicLinks = true;
    return links;
  }

  const providers = await Promise.allSettled([
    discover('https://html.duckduckgo.com/html/?q=' + encoded, 'ddg'),
    discover('https://www.bing.com/search?q=' + encoded, 'bing'),
  ]);
  if (context.signal.aborted) throw new Error('Request cancelled');
  let candidates = rankResults(providers.flatMap(result => result.status === 'fulfilled' ? result.value : []), terms, subject);
  if (!candidates.length) {
    const lite = await discover('https://lite.duckduckgo.com/lite/?q=' + encoded, 'lite').catch(() => []);
    if (context.signal.aborted) throw new Error('Request cancelled');
    candidates = rankResults(lite, terms, subject);
  }
  if (!candidates.length) return {
    status: sawOrganicLinks ? 'no_evidence' : 'unavailable',
    userMessage: sawChallenge ? 'Search engines blocked automated lookup' :
      sawOrganicLinks ? 'No results matched the subject' : 'Could not extract search results',
    content: 'No relevant result was available. Refine the query with the exact subject or ask for a direct URL.',
  };

  const visits = await Promise.allSettled(candidates.slice(0, 4).map((candidate, index) =>
    fetchPage(candidate.url, context, false, context.requestId + ':page' + index, 8500)));
  if (context.signal.aborted) throw new Error('Request cancelled');

  const pages: Array<{ url: string; text: string }> = [];
  const results: SearchCandidate[] = [];
  const sources: NonNullable<ToolResult['sources']> = [];
  const content = () => JSON.stringify({
    ...(pages.length ? { pages } : {}),
    ...(results.length ? { results } : {}),
    note: 'Cite passages. Read a result URL if the answer is missing.',
  });
  const fits = () => utf8Length(JSON.stringify({ status: 'ok', content: content(),
    ...(sources.length ? { sources } : {}) })) <= context.maxResultBytes;
  for (const outcome of visits) {
    if (outcome.status !== 'fulfilled') continue;
    const page = outcome.value;
    if (page.httpStatus === 202 || isBlockedSearchPage(page) || isJavaScriptShell(page) ||
        page.text.trim().length < 80 || sources.some(source => source.url === page.url)) continue;
    const passage = buildPageEvidence(page, terms.join(' '), Math.min(900, Math.max(180, Math.floor(context.maxResultBytes / 3))), subject);
    if (!passage) continue;
    const source = { id: context.requestId + '-' + (pages.length + 1), title: page.title, url: page.url, fetchedAt: page.fetchedAt };
    sources.push(source);
    pages.push({ url: page.url, text: passage });
    if (!fits()) { pages.pop(); sources.pop(); }
  }
  for (const candidate of candidates) {
    if (sources.some(source => source.url === candidate.url)) continue;
    results.push(candidate);
    if (!fits()) {
      results.pop();
      results.push({ url: candidate.url, title: candidate.title.slice(0, 60) });
      if (!fits()) results.pop();
    }
    if (results.length >= 5) break;
  }
  if (!pages.length && !results.length) return {
    status: 'unavailable', content: 'The available context cannot fit a complete source. Start a shorter conversation.',
  };
  state.restrictedToAllowed = true;
  recordSources(context, [...sources, ...results].map(item => item.url));
  return { status: 'ok', content: content(), ...(sources.length ? { sources } : {}) };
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
      name: 'web_search', description: 'Find pages about a specific subject and visit the strongest matches. Cite retrieved passages. Read a result URL when more evidence is needed.',
      statusLabel: 'Searching related sites…',
      parameters: { type: 'object', properties: {
        query: { type: 'string', description: 'Use public search terms only. Include the named subject and requested fact, plus any place, version or date the user specified.', maxLength: 300 },
        subject: { type: 'string', description: 'The exact identifying name from the question, e.g. Safdarjung or FlatList. Omit for broad questions.', maxLength: 90 },
      }, required: ['query'], additionalProperties: false }, execute: search,
    },
  ],
};
export default webPlugin;
