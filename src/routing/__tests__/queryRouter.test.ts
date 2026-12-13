const mockRouteTurn = jest.fn();
const mockIsModelLoaded = jest.fn(async () => true);
const mockIsGenerating = jest.fn(async () => false);

jest.mock('../../services/llmService', () => ({
  __esModule: true,
  default: {
    routeTurn: (...args: unknown[]) => mockRouteTurn(...args),
    isModelLoaded: () => mockIsModelLoaded(),
    isGenerating: () => mockIsGenerating(),
  },
}));

jest.mock('../../plugins/web', () => ({
  publicHttpsUrl: (raw: string) => {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') {
      throw new Error('Only https URLs are supported');
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) {
      throw new Error('Blocked local URL');
    }
    return parsed.toString();
  },
}));

import {
  buildBroadenedFallbackQuery,
  evaluateSearchSufficiency,
  executeWebSearchWithRetries,
  extractHttpsUrl,
  generateRelatedSearchQueries,
  lexicalRouteFallback,
  needsLiveWebSearch,
  parseRelatedSearchQueries,
  parseRouterJsonResponse,
  parseSufficiencyJsonResponse,
  routeUserTurn,
  routeWithSameLLM,
  sanitizeSearchQuery,
  sanitizeSearchSubject,
  tryFastRoute,
} from '../queryRouter';
import { resetSearchEngineBreakers } from '../../plugins/web/searchDiscovery';
import type { ChatMessage } from '../../services/chatStorageService';

describe('queryRouter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsModelLoaded.mockResolvedValue(true);
    mockIsGenerating.mockResolvedValue(false);
  });

  it('extracts and validates public https URLs while rejecting local/non-https URLs', () => {
    expect(extractHttpsUrl('Read https://example.com/news.')).toBe('https://example.com/news');
    expect(extractHttpsUrl('Check http://example.com')).toBeNull();
    expect(extractHttpsUrl('Check https://localhost:8080/api')).toBeNull();
  });

  it('routes Stage-0 deterministic fast paths without LLM call', () => {
    const base = { messages: [] as ChatMessage[], toolsEnabled: true };

    expect(tryFastRoute({ ...base, query: 'describe', hasImage: true })?.route).toBe('vision');
    expect(tryFastRoute({ ...base, query: 'transcribe', hasAudio: true })?.route).toBe('audio');
    expect(tryFastRoute({ ...base, query: 'summarize', hasDocument: true })?.route).toBe('doc_rag');
    expect(tryFastRoute({ ...base, query: 'latest news', toolsEnabled: false })?.route).toBe('direct');
    expect(
      tryFastRoute({ ...base, query: 'Check https://reactnative.dev/docs/getting-started' })
    ).toEqual({
      route: 'read',
      query: 'Check https://reactnative.dev/docs/getting-started',
      subject: '',
      url: 'https://reactnative.dev/docs/getting-started',
      stage: 'stage0',
    });

    expect(tryFastRoute({ ...base, query: 'hi!' })?.route).toBe('direct');
    expect(tryFastRoute({ ...base, query: 'namaste' })?.route).toBe('direct');
    // Questions and multi-word queries escalate to Stage 1
    expect(tryFastRoute({ ...base, query: 'hi?' })).toBeNull();
    expect(tryFastRoute({ ...base, query: 'who won the match today' })).toBeNull();
  });

  it('parses router JSON output cleanly after stripping thinking tags with inner braces', () => {
    const withThought =
      '<|channel>thought\nConsidering {"draft": true} vs search.\n<channel|>\n```json\n{"r":"search","q":"India gold price today","s":"gold price","url":""}\n```';
    expect(parseRouterJsonResponse(withThought, 'gold rate now?')).toEqual({
      route: 'search',
      query: 'India gold price today',
      subject: 'gold price',
      url: '',
      stage: 'stage1_llm',
    });

    // read route without valid https URL downgrades safely to search
    expect(
      parseRouterJsonResponse('{"r":"read","q":"react native blog","s":"react native","url":"http://bad.com"}', 'open react native blog')
    ).toEqual({
      route: 'search',
      query: 'react native blog',
      subject: 'react native',
      url: '',
      stage: 'stage1_llm',
    });

    expect(
      parseRouterJsonResponse('{"r":"clarify","q":"Which city do you want weather for?","s":"weather","url":""}', 'weather?')
    ).toEqual({
      route: 'clarify',
      query: 'weather?',
      subject: 'weather',
      url: '',
      clarifyPrompt: 'Which city do you want weather for?',
      stage: 'stage1_llm',
    });
  });

  it('provides accurate lexical fallback when Stage-1 LLM returns malformed JSON or throws', async () => {
    expect(lexicalRouteFallback('find it in my saved pages').route).toBe('recall');
    expect(lexicalRouteFallback('latest ipl score today').route).toBe('search');
    expect(lexicalRouteFallback('explain binary search').route).toBe('direct');
    expect(needsLiveWebSearch('latest ipl score today')).toBe(true);
    expect(needsLiveWebSearch('explain binary search')).toBe(false);
    expect(needsLiveWebSearch('write a haiku about rain')).toBe(false);

    mockRouteTurn.mockResolvedValueOnce('not valid json at all');
    const badJsonDecision = await routeWithSameLLM({
      query: 'weather in Delhi today',
      messages: [],
      toolsEnabled: true,
    });
    expect(badJsonDecision.route).toBe('search');
    expect(badJsonDecision.stage).toBe('stage1_fallback');

    mockRouteTurn.mockRejectedValueOnce(new Error('Router timeout'));
    const errDecision = await routeWithSameLLM({
      query: 'show my bookmarked articles',
      messages: [],
      toolsEnabled: true,
    });
    expect(errDecision.route).toBe('recall');
    expect(errDecision.stage).toBe('stage1_fallback');
  });

  it('rethrows cancellations cleanly and injects last 2 chats into Stage-1 router prompt', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      routeWithSameLLM({
        query: 'follow up',
        messages: [],
        toolsEnabled: true,
        signal: controller.signal,
      })
    ).rejects.toThrow(/cancel/i);

    mockRouteTurn.mockResolvedValueOnce(
      '{"r":"search","q":"current CEO of OpenAI","s":"OpenAI CEO","url":""}'
    );
    const history: ChatMessage[] = [
      { id: 'u1', role: 'user', text: 'Tell me about OpenAI' },
      { id: 'a1', role: 'assistant', text: 'OpenAI builds AI models.' },
    ];
    const result = await routeUserTurn({
      query: 'who leads it now?',
      messages: history,
      toolsEnabled: true,
      timestamp: '2026-12-02 10:30 Tue UTC+05:30',
    });

    expect(result.route).toBe('search');
    expect(result.stage).toBe('stage1_llm');
    expect(mockRouteTurn).toHaveBeenCalledTimes(1);
    expect(mockRouteTurn.mock.calls[0][0]).toBe('who leads it now?');
    expect(mockRouteTurn.mock.calls[0][1]).toContain('U1: Tell me about OpenAI');
    expect(mockRouteTurn.mock.calls[0][1]).toContain('A1: OpenAI builds AI models.');
  });

  it('parses up to 10 unique related search queries and preserves site filters', () => {
    const raw = `<think>plan</think>
\`\`\`json
{"queries":[
  "nextjs 16 release",
  "Next.js 16 changelog",
  "Next.js 16 release notes",
  "Next.js 16 breaking changes",
  "Next.js 16 server actions",
  "Next.js 16 turbopack",
  "Next.js 16 app router",
  "Next.js 16 caching",
  "Next.js 16 migration guide",
  "Next.js 16 performance benchmarks"
]}
\`\`\``;
    const queries = parseRelatedSearchQueries(raw, 'nextjs 16 release site:nextjs.org', 10);

    expect(queries).toHaveLength(10);
    expect(queries[0]).toBe('nextjs 16 release site:nextjs.org');
    expect(queries.every(q => q.includes('site:nextjs.org'))).toBe(true);
    expect(new Set(queries.map(q => q.toLowerCase())).size).toBe(10);
  });

  it('asks the loaded LLM for 10 related queries, fills remaining facets if short, and falls back when busy', async () => {
    mockRouteTurn.mockResolvedValueOnce('{"queries":["SpaceX Starship flight 7","Starship IFT-7 launch window"]}');

    const expanded = await generateRelatedSearchQueries({
      query: 'SpaceX Starship flight 7',
      subject: 'SpaceX',
      maxQueries: 10,
      timestamp: '2026-12-08 10:30 Tue UTC+05:30',
    });

    expect(mockRouteTurn).toHaveBeenCalledTimes(1);
    expect(expanded).toHaveLength(10);
    expect(expanded[0]).toBe('SpaceX Starship flight 7');
    expect(expanded).toContain('Starship IFT-7 launch window');
    expect(new Set(expanded.map(q => q.toLowerCase())).size).toBe(10);

    mockIsModelLoaded.mockResolvedValueOnce(false);
    const unloaded = await generateRelatedSearchQueries({ query: 'SpaceX Starship flight 7' });
    expect(unloaded).toEqual(['SpaceX Starship flight 7']);

    mockIsGenerating.mockResolvedValueOnce(true);
    const busy = await generateRelatedSearchQueries({ query: 'SpaceX Starship flight 7' });
    expect(busy).toEqual(['SpaceX Starship flight 7']);
    expect(mockRouteTurn).toHaveBeenCalledTimes(1);
  });

  it('sanitizes noisy queries/subjects and parses optional router related queries', () => {
    expect(sanitizeSearchQuery('Can you please tell me what is the weather in New Delhi today?')).toBe(
      'weather in New Delhi today'
    );
    expect(sanitizeSearchQuery('Search the web for site:nextjs.org app router caching!')).toBe(
      'app router caching site:nextjs.org'
    );
    expect(sanitizeSearchSubject('the current New Delhi weather forecast news')).toBe('New Delhi');
    expect(sanitizeSearchSubject('gold price')).toBe('gold price');

    const withRelated = parseRouterJsonResponse(
      '{"r":"search","q":"Please tell me the latest SpaceX Starship flight 7 launch date?","s":"the SpaceX Starship launch news updates","url":"","related":["Starship IFT-7 launch window","SpaceX flight 7 FAA license"]}',
      'When is Starship flight 7 launching?'
    );
    expect(withRelated).toEqual({
      route: 'search',
      query: 'latest SpaceX Starship flight 7 launch date',
      subject: 'SpaceX Starship launch',
      url: '',
      relatedQueries: ['Starship IFT-7 launch window', 'SpaceX flight 7 FAA license'],
      stage: 'stage1_llm',
    });

    const fallbackDecision = lexicalRouteFallback('Could you please tell me the latest IPL score today?');
    expect(fallbackDecision.route).toBe('search');
    expect(fallbackDecision.query).toBe('latest IPL score today');
  });

  it('evaluates sufficiency strictly and avoids repeating previously tried retry queries', async () => {
    const sufficientPayload = JSON.stringify({
      pages: [
        { url: 'https://a.example.org', title: 'Source A', text: 'A'.repeat(220) },
        { url: 'https://b.example.org', title: 'Source B', text: 'B'.repeat(220) },
      ],
    });
    mockRouteTurn.mockResolvedValueOnce('{"sufficient":true,"missing":"","q":"","s":"","related":[]}');
    const okRes = await evaluateSearchSufficiency({
      userQuestion: 'Explain sodium-ion battery cost in 2026',
      currentQuery: 'sodium-ion battery cost 2026',
      subject: 'sodium-ion battery',
      triedQueries: [],
      toolResultStatus: 'ok',
      toolResultContent: sufficientPayload,
      sourcesCount: 2,
    });
    expect(okRes.sufficient).toBe(true);

    // Forces insufficient when scraper returned empty/sparse content even if LLM says sufficient, and skips already-tried queries
    mockRouteTurn.mockResolvedValueOnce(
      '{"sufficient":true,"missing":"Missing official price breakdown","q":"sodium-ion battery cost 2026","s":"current sodium ion battery pricing news","related":["sodium ion pack kwh price 2026"]}'
    );
    const retryRes = await evaluateSearchSufficiency({
      userQuestion: 'Sodium-ion battery price per kWh in 2026',
      currentQuery: 'sodium-ion battery cost 2026',
      subject: 'sodium-ion',
      triedQueries: ['sodium-ion battery cost 2026'],
      toolResultStatus: 'no_evidence',
      toolResultContent: 'No matching evidence.',
      sourcesCount: 0,
    });
    expect(retryRes.sufficient).toBe(false);
    expect(retryRes.nextQuery).toBe('sodium ion pack kwh price 2026');
    expect(retryRes.nextSubject).toBe('sodium ion battery');

    const fallback = buildBroadenedFallbackQuery(
      'Compare Samsung S25 Ultra vs iPhone 16 Pro battery',
      'Samsung S25 Ultra site:gsmarena.com',
      'Samsung S25 Ultra',
      new Set(['samsung s25 ultra site:gsmarena.com', 'samsung s25 ultra'])
    );
    expect(fallback.toLowerCase()).not.toContain('site:');
    expect(fallback.length).toBeGreaterThan(0);

    expect(parseSufficiencyJsonResponse('{"sufficient":false,"missing":"need date","q":"x","s":"y","related":["z"]}'))
      .toEqual({
        sufficient: false,
        reason: 'need date',
        nextQuery: 'x',
        nextSubject: 'y',
        nextRelatedQueries: ['z'],
      });
  });

  it('executes web search loop up to 5 retries, accumulates sources, and stops on sufficiency', async () => {
    resetSearchEngineBreakers();
    const richText = 'Confirmed verified detailed passage covering all aspects of the answer in depth. '.repeat(6);
    const executeSearch = jest
      .fn()
      .mockResolvedValueOnce({
        status: 'no_evidence',
        content: 'No results.',
        sources: [],
      })
      .mockResolvedValueOnce({
        status: 'ok',
        content: JSON.stringify({ pages: [{ url: 'https://one.example.org', title: 'Part 1', text: richText }] }),
        sources: [{ id: '1', title: 'Part 1', url: 'https://one.example.org', fetchedAt: '2026-12-13T00:00:00Z' }],
      })
      .mockResolvedValueOnce({
        status: 'ok',
        content: JSON.stringify({
          pages: [
            { url: 'https://one.example.org', title: 'Part 1', text: richText },
            { url: 'https://two.example.org', title: 'Part 2', text: richText },
          ],
        }),
        sources: [{ id: '2', title: 'Part 2', url: 'https://two.example.org', fetchedAt: '2026-12-13T00:00:00Z' }],
      });

    mockRouteTurn
      .mockResolvedValueOnce('{"sufficient":false,"missing":"empty","q":"query attempt two","s":"Topic","related":[]}')
      .mockResolvedValueOnce('{"sufficient":false,"missing":"need second source","q":"query attempt three","s":"Topic","related":[]}')
      .mockResolvedValueOnce('{"sufficient":true,"missing":"","q":"","s":"","related":[]}');

    const progressLabels: string[] = [];
    const controller = new AbortController();
    const res = await executeWebSearchWithRetries({
      userQuestion: 'Full topic comparison',
      initialQuery: 'query attempt one',
      initialSubject: 'Topic',
      signal: controller.signal,
      executeSearch,
      onRetryProgress: info => progressLabels.push(info.statusLabel),
    });

    expect(res.attemptsUsed).toBe(3);
    expect(executeSearch).toHaveBeenCalledTimes(3);
    expect(res.sources).toHaveLength(2);
    expect(progressLabels).toContain('Retrying web search (1/5)');
    expect(progressLabels).toContain('Retrying web search (2/5)');
  });

  it('caps search retries at 5 (6 attempts total) and preserves best accumulated sources', async () => {
    resetSearchEngineBreakers();
    const richText = 'Partial verified data segment returned from an earlier search attempt. '.repeat(6);
    const executeSearch = jest.fn(async (_args, _turnState, info) => {
      if (info.attempt === 2) {
        return {
          status: 'ok' as const,
          content: JSON.stringify({ pages: [{ url: 'https://keep.example.org', title: 'Kept', text: richText }] }),
          sources: [{ id: 'k', title: 'Kept', url: 'https://keep.example.org', fetchedAt: '2026-12-13T00:00:00Z' }],
        };
      }
      return { status: 'no_evidence' as const, content: 'No results.', sources: [] };
    });

    mockRouteTurn
      .mockResolvedValueOnce('{"sufficient":false,"missing":"g1","q":"retry query 2","s":"","related":[]}')
      .mockResolvedValueOnce('{"sufficient":false,"missing":"g2","q":"retry query 3","s":"","related":[]}')
      .mockResolvedValueOnce('{"sufficient":false,"missing":"g3","q":"retry query 4","s":"","related":[]}')
      .mockResolvedValueOnce('{"sufficient":false,"missing":"g4","q":"retry query 5","s":"","related":[]}')
      .mockResolvedValueOnce('{"sufficient":false,"missing":"g5","q":"retry query 6","s":"","related":[]}');

    const res = await executeWebSearchWithRetries({
      userQuestion: 'Obscure detail query',
      initialQuery: 'initial query 1',
      signal: new AbortController().signal,
      executeSearch,
    });

    expect(res.attemptsUsed).toBe(6);
    expect(executeSearch).toHaveBeenCalledTimes(6);
    expect(res.toolResult.status).toBe('ok');
    expect(res.sources.map(s => s.url)).toEqual(['https://keep.example.org']);
  });

  it('refines follow-up and elliptical counter-questions with entity anchoring, intent facets, and sufficiency context', async () => {
    // 1. Pronoun follow-up where 2B LLM emits unresolved pronoun and empty subject
    mockRouteTurn.mockResolvedValueOnce('{"r":"search","q":"Who leads it now","s":"","url":""}');
    const ceoDecision = await routeWithSameLLM({
      query: 'Who leads it now?',
      messages: [
        { id: 'u1', role: 'user', text: 'Tell me about OpenAI' },
        { id: 'a1', role: 'assistant', text: 'OpenAI is an AI research and deployment organization.' },
      ],
      toolsEnabled: true,
      timestamp: '2026-12-13 15:00 Sun UTC+05:30',
    });
    expect(ceoDecision.route).toBe('search');
    expect(ceoDecision.query.toLowerCase()).toContain('openai');
    expect(ceoDecision.query.toLowerCase()).toContain('ceo');
    expect(ceoDecision.subject).toBe('OpenAI');
    expect(ceoDecision.resolvedQuestion).toContain('OpenAI');
    expect(ceoDecision.relatedQueries?.some(q => /openai current ceo 2026/i.test(q))).toBe(true);

    // 1b. Pronoun follow-up where 2B LLM puts generic role "CEO" into s and drops OpenAI from q
    mockRouteTurn.mockResolvedValueOnce('{"r":"search","q":"who is the current CEO","s":"CEO","url":""}');
    const genericSubjDecision = await routeWithSameLLM({
      query: 'Who leads it now?',
      messages: [
        { id: 'u1', role: 'user', text: 'Tell me about OpenAI' },
        { id: 'a1', role: 'assistant', text: 'OpenAI is an AI research and deployment organization.' },
      ],
      toolsEnabled: true,
      timestamp: '2026-12-13 15:00 Sun UTC+05:30',
    });
    expect(genericSubjDecision.subject).toBe('OpenAI');
    expect(genericSubjDecision.query.toLowerCase()).toContain('openai');

    // 2. Elliptical location-swap counter-question ("What about Mumbai?")
    mockRouteTurn.mockResolvedValueOnce('{"r":"direct","q":"","s":"","url":""}');
    const citySwap = await routeWithSameLLM({
      query: 'What about Mumbai?',
      messages: [
        { id: 'u1', role: 'user', text: 'What is the weather forecast in New Delhi today?' },
        { id: 'a1', role: 'assistant', text: 'New Delhi is 18C with hazy skies.' },
      ],
      toolsEnabled: true,
    });
    expect(citySwap.route).toBe('search');
    expect(citySwap.query.toLowerCase()).toContain('mumbai');
    expect(citySwap.query.toLowerCase()).toContain('weather');
    expect(citySwap.subject).toBe('Mumbai');

    // 3. Elliptical facet counter-question ("And charging speed?") + ordinal resolution
    mockRouteTurn.mockResolvedValueOnce('{"r":"direct","q":"","s":"","url":""}');
    const facetFollowup = await routeWithSameLLM({
      query: 'And charging speed?',
      messages: [
        { id: 'u1', role: 'user', text: 'Tell me about OnePlus 13' },
        { id: 'a1', role: 'assistant', text: 'OnePlus 13 uses a Snapdragon flagship chip.' },
      ],
      toolsEnabled: true,
    });
    expect(facetFollowup.route).toBe('search');
    expect(facetFollowup.query.toLowerCase()).toContain('oneplus 13');
    expect(facetFollowup.query.toLowerCase()).toContain('charging');
    expect(facetFollowup.subject).toBe('OnePlus 13');

    mockRouteTurn.mockResolvedValueOnce('{"r":"direct","q":"","s":"","url":""}');
    const ordinalDecision = await routeWithSameLLM({
      query: 'Compare the second one with RTX 4080',
      messages: [
        { id: 'u1', role: 'user', text: 'List NVIDIA RTX 4070 Ti and RTX 5080' },
        { id: 'a1', role: 'assistant', text: 'First is RTX 4070 Ti; second is RTX 5080.' },
      ],
      toolsEnabled: true,
    });
    expect(ordinalDecision.route).toBe('search');
    expect(ordinalDecision.query).toContain('RTX 5080');
    expect(ordinalDecision.query).toContain('RTX 4080');

    // 4. Sufficiency refinement receives recentInline and keeps entity on retry
    mockRouteTurn.mockResolvedValueOnce(
      '{"sufficient":false,"missing":"Need company CEO name, not general CEO definition","q":"current CEO executive team","s":"OpenAI","related":["who is CEO of OpenAI"]}'
    );
    const suf = await evaluateSearchSufficiency({
      userQuestion: 'Who leads OpenAI now?',
      currentQuery: 'CEO leadership OpenAI',
      subject: 'OpenAI',
      recentInline: 'U1: Tell me about OpenAI | A1: OpenAI builds AI models.',
      triedQueries: ['CEO leadership OpenAI'],
      toolResultStatus: 'ok',
      toolResultContent: JSON.stringify({
        pages: [{ url: 'https://www.investopedia.com/terms/c/ceo.asp', title: 'What is a CEO?', text: 'A CEO leads a company. '.repeat(20) }],
      }),
      sourcesCount: 1,
      timestamp: '2026-12-13 15:00 Sun UTC+05:30',
    });
    expect(suf.sufficient).toBe(false);
    expect(suf.nextQuery.toLowerCase()).toContain('openai');
    expect(suf.nextSubject).toBe('OpenAI');
    expect(mockRouteTurn.mock.calls[mockRouteTurn.mock.calls.length - 1][0]).toContain('Recent chat:');
  });
});
