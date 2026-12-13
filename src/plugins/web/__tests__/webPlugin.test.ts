jest.mock('../../../native/turbo_modules/AgentTools/NativeAgentTools', () => ({
  __esModule: true,
  default: {
    fetchBatch: jest.fn(),
    fetchPage: jest.fn(),
    cancelFetch: jest.fn(async () => true),
    searchSources: jest.fn(async () => '[]'),
  },
}));

jest.mock('../settings', () => () => null);

jest.mock('../../../routing/queryRouter', () => ({
  generateRelatedSearchQueries: jest.fn(async ({ query }: { query: string }) => [query]),
}));

import NativeAgentTools from '../../../native/turbo_modules/AgentTools/NativeAgentTools';
import webPlugin from '../index';
import { resetSearchEngineBreakers } from '../searchDiscovery';

describe('webPlugin web_search retry state & cap', () => {
  const webSearch = webPlugin.tools.find(t => t.name === 'web_search')!;
  const mockBatchFetch = NativeAgentTools!.fetchBatch as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    resetSearchEngineBreakers();
  });

  it('skips previously scraped URLs across retries, accumulates pages, and enforces 1+5 retry limit', async () => {
    const seenBatchUrls: string[] = [];

    mockBatchFetch.mockImplementation(async (_batchId: string, payloadJson: string) => {
      const items = JSON.parse(payloadJson) as Array<{ id: string; url: string }>;
      return JSON.stringify(
        items.map(item => {
          seenBatchUrls.push(item.url);
          if (item.url.includes('duckduckgo.com') || item.url.includes('bing.com') || item.url.includes('brave.com')) {
            const q = decodeURIComponent(item.url.split('q=')[1]?.split('&')[0] ?? '');
            const link = q.includes('attempt2')
              ? { url: 'https://site-b.example.org/quantum', title: 'Quantum retry findings B' }
              : { url: 'https://site-a.example.org/quantum', title: 'Quantum initial findings A' };
            return {
              url: item.url,
              title: 'SERP',
              text: 'Results',
              fetchedAt: '2026-12-13T10:00:00Z',
              mimeType: 'text/html',
              truncated: false,
              links: [link],
            };
          }
          if (item.url === 'https://site-a.example.org/quantum') {
            return {
              url: item.url,
              title: 'Quantum Site A',
              text: 'Quantum processor milestone A achieved 99.4% fidelity in laboratory benchmark tests in 2026.',
              fetchedAt: '2026-12-13T10:00:00Z',
              mimeType: 'text/html',
              truncated: false,
              links: [],
            };
          }
          if (item.url === 'https://site-b.example.org/quantum') {
            return {
              url: item.url,
              title: 'Quantum Site B',
              text: 'Quantum error correction report B confirmed 120 logical qubits running across superconducting arrays in December 2026.',
              fetchedAt: '2026-12-13T10:00:00Z',
              mimeType: 'text/html',
              truncated: false,
              links: [],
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
        })
      );
    });

    const sharedTurn = {};
    const makeCtx = (reqId: string) => ({
      turn: sharedTurn,
      requestId: reqId,
      generationId: 'turn-1',
      signal: new AbortController().signal,
      maxResultBytes: 18000,
    });

    const r1 = await webSearch.execute({ query: 'quantum processor attempt1', subject: 'quantum' }, makeCtx('r1'));
    expect(r1.status).toBe('ok');
    const p1 = JSON.parse(r1.content);
    expect(p1.attempt).toBe(1);
    expect(p1.pages.map((p: { url: string }) => p.url)).toEqual(['https://site-a.example.org/quantum']);

    seenBatchUrls.length = 0;
    const r2 = await webSearch.execute({ query: 'quantum error correction attempt2', subject: 'quantum' }, makeCtx('r2'));
    expect(r2.status).toBe('ok');
    expect(seenBatchUrls).not.toContain('https://site-a.example.org/quantum');
    expect(seenBatchUrls).toContain('https://site-b.example.org/quantum');
    const p2 = JSON.parse(r2.content);
    expect(p2.attempt).toBe(2);
    expect(p2.totalPagesCount).toBe(2);
    expect(p2.pages).toHaveLength(2);

    // Exhaust remaining searches up to 6 total (1 initial + 5 retries)
    for (let i = 3; i <= 6; i += 1) {
      const ri = await webSearch.execute({ query: `quantum attempt${i}`, subject: 'quantum' }, makeCtx(`r${i}`));
      expect(ri.status).toBe('ok');
    }

    const r7 = await webSearch.execute({ query: 'quantum attempt7', subject: 'quantum' }, makeCtx('r7'));
    expect(r7.status).toBe('unavailable');
    expect(r7.content).toContain('retry limit');
  });
});
