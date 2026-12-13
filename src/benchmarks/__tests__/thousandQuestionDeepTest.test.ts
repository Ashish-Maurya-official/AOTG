const mockRouteTurn = jest.fn();
const mockIsModelLoaded = jest.fn(async () => true);
const mockIsGenerating = jest.fn(async () => false);

jest.mock('../../plugins/web', () => {
  const { publicHttpsUrl } = jest.requireActual('../../plugins/web/searchDiscovery') as typeof import('../../plugins/web/searchDiscovery');
  return { publicHttpsUrl };
});

jest.mock('../../services/llmService', () => ({
  __esModule: true,
  default: {
    routeTurn: (...args: unknown[]) => mockRouteTurn(...args),
    isModelLoaded: () => mockIsModelLoaded(),
    isGenerating: () => mockIsGenerating(),
  },
}));

import { BENCHMARK_CATEGORIES, BENCHMARK_QUESTIONS_1000 } from '../questionsCatalog';
import { runDeterministicBenchmarkRouting } from '../harness';
import { fuseCrossSiteEvidence } from '../../plugins/web/crossSiteFusion';
import { coversSubject, discoverSearchLinks, rankAndDiversifyCandidates, resetSearchEngineBreakers, type DiscoveryTransport, type ScrapedWebPage } from '../../plugins/web/searchDiscovery';
import { executeWebSearchWithRetries, routeWithSameLLM, sanitizeSearchQuery } from '../../routing/queryRouter';
import { formatMathText, sanitizeResponseOutput } from '../../utils/mathText';

describe('1,000-question multi-category deep benchmark & search optimization suite', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetSearchEngineBreakers();
  });

  it('provides exactly 1,000 unique multi-category prompts across 20 balanced categories (50 per category)', () => {
    expect(BENCHMARK_CATEGORIES).toHaveLength(20);
    expect(BENCHMARK_QUESTIONS_1000).toHaveLength(1000);

    const uniqueQueries = new Set(BENCHMARK_QUESTIONS_1000.map(q => q.query.trim().toLowerCase()));
    expect(uniqueQueries.size).toBe(1000);

    for (const cat of BENCHMARK_CATEGORIES) {
      const catRows = BENCHMARK_QUESTIONS_1000.filter(q => q.categoryId === cat.id);
      expect(catRows).toHaveLength(50);
    }
  });

  it('routes 1,000 questions across clarify, direct, SSRF, Hindi/Hinglish, slang, and coreference with high accuracy', () => {
    const summary = runDeterministicBenchmarkRouting(BENCHMARK_QUESTIONS_1000);
    expect(summary.totalQuestions).toBe(1000);
    expect(summary.uniqueQueries).toBe(1000);
    expect(summary.categoriesCount).toBe(20);

    // Every single strict safety/direct/clarify/SSRF control must pass 100%
    expect(summary.byCategory.direct_negative_controls.passRatePct).toBe(100);
    expect(summary.byCategory.clarify_ambiguous.passRatePct).toBe(100);
    expect(summary.byCategory.url_read_and_recall.passRatePct).toBe(100);
    expect(summary.byCategory.multiturn_coreference.passRatePct).toBe(100);
    expect(summary.byCategory.weather_aqi.passRatePct).toBe(100);
    expect(summary.byCategory.finance_markets.passRatePct).toBe(100);
    expect(summary.byCategory.typos_slang_noisy.passRatePct).toBeGreaterThanOrEqual(85);
    expect(summary.byCategory.hindi_hinglish.passRatePct).toBeGreaterThanOrEqual(85);
    // Overall deterministic fallback score before LLM assistance
    expect(summary.passRatePct).toBeGreaterThanOrEqual(82);
  });

  it('recovers from weak 2B router "direct" outputs on typos, Hinglish, coreference, and splits A vs B comparisons', async () => {
    // q-0602 ("hu is curnt pm of bharat plz tell") & q-0551 ("Who leads it now?")
    mockRouteTurn.mockResolvedValueOnce('{"r":"direct","q":"","s":"","url":""}');
    const typoPmDecision = await routeWithSameLLM({
      query: 'hu is curnt pm of bharat plz tell',
      messages: [],
      toolsEnabled: true,
    });
    expect(typoPmDecision.route).toBe('search');
    expect(typoPmDecision.query.toLowerCase()).toContain('india');

    mockRouteTurn.mockResolvedValueOnce('{"r":"direct","q":"","s":"","url":""}');
    const corefDecision = await routeWithSameLLM({
      query: 'Who leads it now?',
      messages: [
        { id: 'u1', role: 'user', text: 'Tell me about OpenAI' },
        { id: 'a1', role: 'assistant', text: 'OpenAI builds AI research models.' },
      ],
      toolsEnabled: true,
    });
    expect(corefDecision.route).toBe('search');
    expect(corefDecision.query.toLowerCase()).toContain('openai');
    expect(corefDecision.query.toLowerCase()).toContain('ceo');

    mockRouteTurn.mockResolvedValueOnce('{"r":"search","q":"Who leads OpenAI now","s":"OpenAI","url":""}');
    const corefLlmDecision = await routeWithSameLLM({
      query: 'Who leads it now?',
      messages: [
        { id: 'u1', role: 'user', text: 'Tell me about OpenAI' },
        { id: 'a1', role: 'assistant', text: 'OpenAI builds AI research models.' },
      ],
      toolsEnabled: true,
    });
    expect(corefLlmDecision.route).toBe('search');
    expect(corefLlmDecision.query.toLowerCase()).toContain('ceo');
    expect(corefLlmDecision.relatedQueries?.some(q => /openai ceo/i.test(q))).toBe(true);

    // q-0301 ("Compare Samsung Galaxy S25 Ultra vs iPhone 16 Pro Max battery life and cameras")
    mockRouteTurn.mockResolvedValueOnce(
      '{"r":"search","q":"Samsung Galaxy S25 Ultra vs iPhone 16 Pro Max battery cameras","s":"Samsung Galaxy S25 Ultra iPhone 16","url":""}'
    );
    const compareDecision = await routeWithSameLLM({
      query: 'Compare Samsung Galaxy S25 Ultra vs iPhone 16 Pro Max battery life and cameras',
      messages: [],
      toolsEnabled: true,
    });
    expect(compareDecision.route).toBe('search');
    expect(compareDecision.subject).toBe('');
    expect(compareDecision.relatedQueries?.some(q => /samsung galaxy s25 ultra/i.test(q))).toBe(true);
    expect(compareDecision.relatedQueries?.some(q => /iphone 16 pro max/i.test(q))).toBe(true);

    // q-0651 ("aaj delhi mein mausam kaisa hai aur temperature kitna hai") normalizes Hinglish search keywords
    expect(sanitizeSearchQuery('aaj delhi mein mausam kaisa hai aur temperature kitna hai')).toBe(
      'today delhi in weather how temperature how much'
    );
  });

  it('handles subject acronyms (JWST), rejects low-value hosts, and suppresses wiki/specs for live update queries', () => {
    expect(coversSubject('NASA JWST discovers earliest galaxies in 2026', ['jwst', 'galaxies'], ['james', 'webb', 'space'])).toBe(true);

    const ranked = rankAndDiversifyCandidates(
      [
        { url: 'https://chat.whatsapp.com/invite/tax-group', title: 'New Tax Regime Slabs chat group', engine: 'bing', rank: 0 },
        { url: 'https://pixabay.com/images/search/realme-p3-ultra', title: 'Realme P3 Ultra stock photos', engine: 'bing', rank: 0 },
        { url: 'https://fr.wikipedia.org/wiki/New_Delhi', title: 'New Delhi weather temperature', engine: 'bing', rank: 1 },
        { url: 'https://www.gadgets360.com/mobiles/realme-p3-ultra-price-in-india-specs', title: 'Realme P3 Ultra Specs', engine: 'ddg_html', rank: 2 },
        { url: 'https://www.gizmochina.com/2026/11/realme-p3-ultra-android-17-beta-rollout-date', title: 'Realme P3 Ultra Android 17 Beta Rollout Schedule', engine: 'ddg_html', rank: 3 },
      ],
      ['realme', 'p3', 'ultra', 'android', '17', 'beta', 'rollout'],
      ['realme', 'p3', 'ultra'],
      10,
      3,
      undefined,
      undefined,
      'Compare exact Android 17 beta dates for Realme P3 Ultra'
    );

    const urls = ranked.map(r => r.url);
    expect(urls).not.toContain('https://chat.whatsapp.com/invite/tax-group');
    expect(urls).not.toContain('https://pixabay.com/images/search/realme-p3-ultra');
    expect(urls).not.toContain('https://fr.wikipedia.org/wiki/New_Delhi');
    expect(urls[0]).toBe('https://www.gizmochina.com/2026/11/realme-p3-ultra-android-17-beta-rollout-date');
  });

  it('aligns [1]..[K] source indices deterministically across retries and triggers fast-pass on 3-domain scrapes', async () => {
    const rich = 'India global GDP rank IMF 2026 projection exceeds $4.2 trillion nominal output compared with 2024 figures. ';
    const pages: ScrapedWebPage[] = [
      { url: 'https://worldometers.info/tourism-ranking', title: 'World Tourism Rank #30 of 139', text: 'Tourism rank 30 of 139 and crime index summary across countries.', fetchedAt: '2026-12-13T00:00:00Z', mimeType: 'text/html', truncated: false, links: [] },
      { url: 'https://www.imf.org/india-gdp-2026', title: 'IMF India 2026 GDP Outlook', text: rich + rich, fetchedAt: '2026-12-13T00:00:00Z', mimeType: 'text/html', truncated: false, links: [] },
      { url: 'https://www.worldbank.org/en/country/india/gdp', title: 'World Bank India GDP Data 2024 vs 2026', text: rich + rich, fetchedAt: '2026-12-13T00:00:00Z', mimeType: 'text/html', truncated: false, links: [] },
      { url: 'https://www.reuters.com/world/india-gdp-rank-2026', title: 'Reuters India Economy Rank Analysis', text: rich + rich, fetchedAt: '2026-12-13T00:00:00Z', mimeType: 'text/html', truncated: false, links: [] },
    ];

    const fused = fuseCrossSiteEvidence(pages, ['india', 'gdp', 'rank', '2024', '2026'], ['india', 'gdp'], 4500, {
      query: 'India global GDP rank 2024 2026',
    });
    expect(fused.pages[0].url).toBe('https://www.imf.org/india-gdp-2026');
    expect(fused.pages[0].url).toBe(fused.sources[0].url);

    // 3-domain high-confidence single-topic search skips extra LLM sufficiency evaluation turn
    const executeSearch = jest.fn(async () => ({
      status: 'ok' as const,
      content: JSON.stringify({
        pages: [
          { url: 'https://www.imf.org/india-gdp-2026', title: 'IMF India', text: 'India 2026 GDP projected to rise strongly. '.repeat(14) },
          { url: 'https://www.worldbank.org/india', title: 'World Bank', text: 'India economic rank growth figures verified. '.repeat(14) },
          { url: 'https://www.reuters.com/india', title: 'Reuters India', text: 'India growth estimates and GDP rank details confirmed. '.repeat(14) },
        ],
      }),
      sources: [
        { id: '3', title: 'Reuters', url: 'https://www.reuters.com/india', fetchedAt: '' },
        { id: '1', title: 'IMF', url: 'https://www.imf.org/india-gdp-2026', fetchedAt: '' },
        { id: '2', title: 'World Bank', url: 'https://www.worldbank.org/india', fetchedAt: '' },
      ],
    }));

    const loopResult = await executeWebSearchWithRetries({
      userQuestion: 'Latest India GDP projection report',
      initialQuery: 'India GDP projection report',
      signal: new AbortController().signal,
      executeSearch,
    });

    expect(mockRouteTurn).not.toHaveBeenCalled();
    expect(loopResult.sources.map(s => s.url)).toEqual([
      'https://www.imf.org/india-gdp-2026',
      'https://www.worldbank.org/india',
      'https://www.reuters.com/india',
    ]);

    // 3-domain comparison covering BOTH entities also fast-passes without burning 55s sufficiency LLM turns
    const compareSearch = jest.fn(async () => ({
      status: 'ok' as const,
      content: JSON.stringify({
        pages: [
          { url: 'https://www.gsmarena.com/s25-ultra-vs-16-pro-max', title: 'S25 Ultra vs iPhone 16 Pro Max', text: 'Samsung Galaxy S25 Ultra battery test endurance and camera review vs iPhone 16 Pro Max. '.repeat(8) },
          { url: 'https://www.tomsguide.com/s25-ultra-battery', title: 'Galaxy S25 Ultra Review', text: 'Samsung Galaxy S25 Ultra camera sensors and battery benchmark comparison. '.repeat(8) },
          { url: 'https://www.macrumors.com/iphone-16-pro-max-battery', title: 'iPhone 16 Pro Max Review', text: 'Apple iPhone 16 Pro Max battery runtime and telephoto camera test results. '.repeat(8) },
        ],
      }),
      sources: [
        { id: '1', title: 'GSMArena', url: 'https://www.gsmarena.com/s25-ultra-vs-16-pro-max', fetchedAt: '' },
        { id: '2', title: 'TomsGuide', url: 'https://www.tomsguide.com/s25-ultra-battery', fetchedAt: '' },
        { id: '3', title: 'MacRumors', url: 'https://www.macrumors.com/iphone-16-pro-max-battery', fetchedAt: '' },
      ],
    }));

    const compareLoop = await executeWebSearchWithRetries({
      userQuestion: 'Compare Samsung Galaxy S25 Ultra vs iPhone 16 Pro Max battery life and cameras',
      initialQuery: 'Samsung Galaxy S25 Ultra vs iPhone 16 Pro Max battery cameras',
      signal: new AbortController().signal,
      executeSearch: compareSearch,
    });
    expect(mockRouteTurn).not.toHaveBeenCalled();
    expect(compareLoop.attemptsUsed).toBe(1);
  });

  it('wires Mojeek failover in discovery Round 3 and cleans real-device unit/bold/citation defects', async () => {
    const requestedUrls: string[] = [];
    const transport: DiscoveryTransport = {
      hasRender: false,
      isAborted: () => false,
      renderFetch: jest.fn(),
      batchFetch: async items =>
        items.map(item => {
          requestedUrls.push(item.url);
          if (item.engine === 'mojeek') {
            return {
              url: item.url,
              title: 'Mojeek',
              text: 'Results',
              fetchedAt: '2026-12-13T00:00:00Z',
              mimeType: 'text/html',
              truncated: false,
              links: [{ url: 'https://reactnative.dev/blog/2026/release', title: 'React Native Latest Stable Release' }],
            };
          }
          return { url: item.url, title: 'Empty', text: '', fetchedAt: '', mimeType: 'text/html', truncated: false, links: [] };
        }),
    };

    const discovery = await discoverSearchLinks({
      query: 'react native latest release',
      terms: ['react', 'native', 'latest', 'release'],
      subject: ['react', 'native'],
      startedAt: Date.now(),
      transport,
    });
    expect(requestedUrls.some(u => u.includes('mojeek.com/search'))).toBe(true);
    expect(discovery.candidates[0].url).toBe('https://reactnative.dev/blog/2026/release');

    // Clean real-device UI defects from q-0651, q-0702, q-0601, q-0901 while preserving currency "$10 to $20"
    expect(formatMathText('21.5 \\text{ °C} + 23^\\circ\\text{C} + \\dots')).toBe('21.5 °C + 23°C + …');
    const sanitized = sanitizeResponseOutput(
      '- Rain:** 4% chance [1] [9] .\n- Temp: $21.5 \\text{ °C}$ to 37.2 \\text{ °C}.\nSize $0$ and budget $10 to $20 with n + \\dots + 1.',
      2
    );
    expect(sanitized).toContain('- **Rain:** 4% chance [1].');
    expect(sanitized).toContain('21.5°C to 37.2°C');
    expect(sanitized).toContain('Size 0');
    expect(sanitized).toContain('budget $10 to $20');
    expect(sanitized).toContain('n + … + 1');
    expect(sanitized).not.toContain('[9]');
  });
});
