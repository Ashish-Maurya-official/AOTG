import {
  canonicalizeUrl,
  discoverSearchLinks,
  expandOutboundCandidates,
  rankAndDiversifyCandidates,
  resetSearchEngineBreakers,
  type DiscoveryTransport,
  type ScrapedWebPage,
} from '../searchDiscovery';

beforeEach(() => {
  resetSearchEngineBreakers();
});

it('canonicalizes tracking query parameters while keeping meaningful params', () => {
  expect(
    canonicalizeUrl('https://News.Example.ORG/article?id=42&utm_source=x&fbclid=abc&gclid=123#top')
  ).toBe('https://news.example.org/article?id=42');
  expect(canonicalizeUrl('https://example.com/?utm_medium=email')).toBe('https://example.com/');
});

it('paginates DDG via extracted nextForms, trips breakers on 202, and falls back to Brave when <40 links', async () => {
  const calls: Array<{ url: string; formParams?: Record<string, string> }> = [];
  const transport: DiscoveryTransport = {
    hasRender: false,
    isAborted: () => false,
    renderFetch: jest.fn(),
    batchFetch: async items => {
      return items.map(item => {
        calls.push({ url: item.url, formParams: item.formParams });
        if (item.engine === 'ddg_html' && !item.formParams) {
          return {
            url: 'https://html.duckduckgo.com/html/',
            title: 'DuckDuckGo',
            text: 'Search results',
            fetchedAt: '2026-12-02T10:00:00Z',
            mimeType: 'text/html',
            truncated: false,
            links: [
              { url: 'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fone.example.org%2Fbench', title: '2026 AI Benchmarks One' },
            ],
            nextForms: [{ q: 'ai benchmarks', s: '30', dc: '26', vqd: 'vqd-1' }],
          };
        }
        if (item.engine === 'ddg_html' && item.formParams?.s === '30') {
          return {
            url: 'https://html.duckduckgo.com/html/',
            title: 'DuckDuckGo',
            text: 'Search results page 2',
            fetchedAt: '2026-12-02T10:00:00Z',
            mimeType: 'text/html',
            truncated: false,
            links: [
              { url: 'https://duckduckgo.com/l/?uddg=https%3A%2F%2Ftwo.example.org%2Fbench', title: '2026 AI Benchmarks Two' },
            ],
          };
        }
        if (item.engine === 'bing') {
          return {
            url: item.url,
            title: 'Challenge',
            text: '',
            fetchedAt: '',
            mimeType: '',
            truncated: false,
            httpStatus: 202,
            links: [],
            error: 'Source unavailable (202)',
          };
        }
        if (item.engine === 'brave') {
          return {
            url: item.url,
            title: 'Brave Search',
            text: 'Results',
            fetchedAt: '2026-12-02T10:00:00Z',
            mimeType: 'text/html',
            truncated: false,
            links: [
              { url: 'https://three.example.org/ai-benchmarks', title: 'AI Benchmarks Three' },
            ],
          };
        }
        return {
          url: item.url,
          title: 'Empty',
          text: '',
          fetchedAt: '',
          mimeType: 'text/html',
          truncated: false,
          links: [],
        };
      });
    },
  };

  const res = await discoverSearchLinks({
    query: 'ai benchmarks',
    terms: ['ai', 'benchmarks'],
    subject: [],
    startedAt: Date.now(),
    transport,
  });

  const urls = res.candidates.map(c => c.url);
  expect(urls).toContain('https://one.example.org/bench');
  expect(urls).toContain('https://two.example.org/bench');
  expect(urls).toContain('https://three.example.org/ai-benchmarks');
  expect(calls.some(c => c.formParams?.s === '30' && c.formParams?.vqd === 'vqd-1')).toBe(true);
  expect(res.sawChallenge).toBe(true);

  // Subsequent query skips Bing while circuit breaker is open.
  calls.length = 0;
  await discoverSearchLinks({
    query: 'ai benchmarks',
    terms: ['ai', 'benchmarks'],
    subject: [],
    startedAt: Date.now(),
    transport,
  });
  expect(calls.some(c => c.url.includes('bing.com'))).toBe(false);
});

it('enforces <=3 host cap unless site: is specified and interleaves distinct hosts', () => {
  const raw = [
    ...Array.from({ length: 6 }, (_, i) => ({
      url: `https://alpha.example.org/p${i}`,
      title: 'Quantum benchmark results',
      engine: 'bing' as const,
      rank: i,
    })),
    { url: 'https://beta.example.org/p0', title: 'Quantum benchmark overview', engine: 'ddg_html' as const, rank: 0 },
    { url: 'https://gamma.example.org/p0', title: 'Quantum benchmark chart', engine: 'mojeek' as const, rank: 0 },
  ];

  const diversified = rankAndDiversifyCandidates(raw, ['quantum', 'benchmark'], [], 20, 3);
  const alphaCount = diversified.filter(c => c.url.includes('alpha.example.org')).length;
  expect(alphaCount).toBe(3);
  // First 3 slots hit 3 distinct hosts before taking a 2nd link from alpha.
  expect(new Set(diversified.slice(0, 3).map(c => new URL(c.url).hostname)).size).toBe(3);

  const siteScoped = rankAndDiversifyCandidates(raw, ['quantum', 'benchmark'], [], 20, 3, 'alpha.example.org');
  expect(siteScoped.filter(c => c.url.includes('alpha.example.org')).length).toBe(6);
});

it('expands depth-1 outbound links up to 100 unique websites', () => {
  const pages: ScrapedWebPage[] = [
    {
      url: 'https://hub.example.org/index',
      title: '2026 GPU Benchmarks Hub',
      text: 'Links to detailed benchmark reports across 2026 hardware.',
      fetchedAt: '2026-12-02T10:00:00Z',
      mimeType: 'text/html',
      truncated: false,
      links: Array.from({ length: 120 }, (_, i) => ({
        url: `https://site${i}.example.net/gpu-benchmarks-2026`,
        title: `2026 GPU Benchmarks Report ${i}`,
      })),
    },
  ];
  const expanded = expandOutboundCandidates(
    pages,
    new Set(['https://hub.example.org/index']),
    new Map(),
    ['2026', 'gpu', 'benchmarks'],
    [],
    99
  );
  expect(expanded).toHaveLength(99);
  expect(expanded.every(c => c.depth === 1)).toBe(true);
});
