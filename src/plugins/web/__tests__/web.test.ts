import NativeAgentTools from '../../../native/turbo_modules/AgentTools/NativeAgentTools';
import webPlugin, { publicHttpsUrl } from '../index';
import { ToolRegistry } from '../../../agentCore/registry';

jest.mock('../../../native/turbo_modules/AgentTools/NativeAgentTools', () => ({
  fetchPage: jest.fn(),
  discoverLinks: jest.fn(),
  renderPage: jest.fn(),
  cancelFetch: jest.fn(async () => true),
  searchSources: jest.fn(async () => '[]'),
}));
jest.mock('../settings', () => ({ __esModule: true, default: () => null }));
jest.mock('../providerSettings', () => ({ getSearchOrigin: async () => '' }));

const native = jest.mocked(NativeAgentTools!);
const page = { url: 'https://example.com/news', title: 'News', fetchedAt: '2026-11-28T10:00:00Z', mimeType: 'text/html',
  text: 'Delhi weather is sunny with temperature 25 degrees. This is the latest weather report published by the station.', links: [], truncated: false };
const context = (userText = page.url) => ({ userText, requestId: 'request', generationId: 'turn',
  signal: new AbortController().signal, maxResultBytes: 3000 });
let registry: ToolRegistry;
beforeEach(() => {
  jest.resetAllMocks();
  native.cancelFetch.mockResolvedValue(true);
  native.discoverLinks.mockImplementation(async (_, url) => JSON.stringify({ url, links: [] }));
  registry = new ToolRegistry(); registry.register(webPlugin);
  native.fetchPage.mockResolvedValue(JSON.stringify(page));
  native.renderPage.mockResolvedValue(JSON.stringify(page));
});

it('reads actual page evidence and preserves its final URL and observation time', async () => {
  const result = await registry.execute('web_read', { url: page.url, question: 'Delhi weather' }, context());
  expect(result.status).toBe('ok');
  expect(result.content).toContain('25 degrees');
  expect(result.sources?.[0]).toMatchObject({ url: page.url, fetchedAt: page.fetchedAt });
});

it('does not manufacture evidence when a source is irrelevant or blocked', async () => {
  await expect(registry.execute('web_read', { url: page.url, question: 'quantum' }, context())).resolves.toMatchObject({ status: 'no_evidence' });
  native.fetchPage.mockResolvedValue(JSON.stringify({ ...page, title: 'Just a moment...' }));
  await expect(registry.execute('web_read', { url: page.url }, context())).resolves.toMatchObject({ status: 'unavailable' });
});

it('keeps direct browsing available when search results are unavailable', async () => {
  await expect(registry.execute('web_search', { query: 'Delhi news' }, context())).resolves.toMatchObject({ status: 'no_evidence' });
  await expect(registry.execute('web_read', { url: page.url }, context())).resolves.toMatchObject({ status: 'ok' });
});

it('never uses search snippets or titles as factual evidence', async () => {
  native.discoverLinks.mockImplementation(async (_, url) => JSON.stringify({ url, links: [
    { url: page.url, title: 'Delhi Weather: 99 degrees', snippet: 'Unverified snippet' },
  ] }));
  native.fetchPage.mockRejectedValue(new Error('Source unavailable (403)'));
  const result = await registry.execute('web_search', { query: 'Delhi weather' }, context());
  expect(result.status).toBe('unavailable');
  expect(result.sources).toBeUndefined();
  expect(result.finalText).toBeTruthy();
  expect(JSON.stringify(result)).not.toMatch(/99 degrees|Unverified snippet/);
  expect(native.renderPage).not.toHaveBeenCalled();
});

it('cancels the native request and discards late output', async () => {
  let finish!: (value: string) => void;
  native.fetchPage.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const controller = new AbortController();
  const pending = registry.execute('web_read', { url: page.url }, { ...context(), signal: controller.signal });
  controller.abort();
  finish(JSON.stringify(page));
  await expect(pending).rejects.toThrow('cancelled');
  expect(native.cancelFetch).toHaveBeenCalledWith('request');
});

it('rejects unsafe URL schemes, embedded credentials and custom ports', () => {
  for (const url of ['http://example.com', 'file:///secret', 'https://user:pass@example.com', 'https://example.com:8443']) {
    expect(() => publicHttpsUrl(url)).toThrow();
  }
});

it('reads only supplied or discovered URLs and ignores the old render flag', async () => {
  const turn = {};
  const user = context('Read ' + page.url + ' and https://second.example.org/report');
  await expect(registry.execute('web_read', { url: page.url, render: true }, { ...user, turn })).resolves.toMatchObject({ status: 'ok' });
  await expect(registry.execute('web_read', { url: 'https://unlisted.example.org/' }, { ...user, turn })).resolves.toMatchObject({ status: 'unavailable' });
  expect(native.fetchPage).toHaveBeenCalledTimes(1);
  expect(native.renderPage).not.toHaveBeenCalled();
});

it('treats challenged discovery as unavailable and never opens a browser', async () => {
  native.discoverLinks.mockImplementation(async (_, url) => JSON.stringify({ url, challenged: true, links: [
    { url: page.url, title: 'Delhi weather' },
  ] }));
  await expect(registry.execute('web_search', { query: 'Delhi weather' }, context())).resolves.toMatchObject({ status: 'unavailable' });
  expect(native.fetchPage).not.toHaveBeenCalled();
  expect(native.renderPage).not.toHaveBeenCalled();
});

it('returns navigational links only when the user requests them', async () => {
  native.discoverLinks.mockImplementation(async (_, url) => JSON.stringify({ url, links: [{ url: page.url, title: 'Delhi Weather' }] }));
  const result = await registry.execute('web_search', { query: 'Delhi weather' }, context('Delhi weather links only'));
  expect(result.content).toContain(page.url);
  expect(result.sources).toBeUndefined();
  expect(native.fetchPage).not.toHaveBeenCalled();
});

it('preserves structured metrics when topic terms appear in the page title', async () => {
  const metricsUrl = 'https://weather.example.org/delhi';
  native.fetchPage.mockResolvedValueOnce(JSON.stringify({
    ...page,
    url: metricsUrl,
    title: 'Delhi Weather Today',
    text: 'Temperature: 28°C | Humidity: 42% | Wind: 8 km/h | Visibility: 10 km across all monitoring stations.',
  }));
  const res = await registry.execute('web_read', { url: metricsUrl, question: 'Delhi weather' }, context(metricsUrl));
  expect(res.status).toBe('ok');
  expect(res.content).toContain('28°C');
});

it('cancels stalled provider reads within the live deadline', async () => {
  jest.useFakeTimers();
  try {
    native.discoverLinks.mockImplementation(() => new Promise(() => {}));
    const pending = registry.execute('web_search', { query: 'Delhi weather' }, { ...context(), mode: 'live' });
    await jest.advanceTimersByTimeAsync(5000);
    await expect(pending).resolves.toMatchObject({ status: 'unavailable' });
    expect(native.cancelFetch).toHaveBeenCalled();
    expect(native.fetchPage).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

it('reads the whole website when it fits budget and supports offset continuation on huge pages', async () => {
  const articleUrl = 'https://entertainment.example.org/panchayat-5';
  const fillerMiddle = 'Filming wrapped across rural locations with returning ensemble cast members and new episodes in post-production. '.repeat(5);
  const fullArticle = `Panchayat Season 5 was officially announced by Prime Video. ${fillerMiddle}The premiere is scheduled for December 18, 2026 across India.`;
  native.fetchPage.mockResolvedValueOnce(JSON.stringify({
    ...page,
    url: articleUrl,
    title: 'Panchayat Season 5 Updates',
    text: fullArticle,
    links: [],
  }));

  const fullRes = await registry.execute('web_read', {
    url: articleUrl,
    question: 'Panchayat 5 release date',
  }, { ...context(articleUrl), maxResultBytes: 5000 });
  expect(fullRes.status).toBe('ok');
  expect(fullRes.content).toContain('December 18, 2026');
  expect(fullRes.content).toContain('rural locations');

  const firstHalf = 'Panchayat Season 5 production overview and cast interviews. '.repeat(25);
  const tailSecret = 'Exact streaming launch time is 12:00 AM IST on December 18, 2026.';
  native.fetchPage
    .mockResolvedValueOnce(JSON.stringify({
      ...page,
      url: articleUrl,
      title: 'Panchayat Season 5 Full Guide',
      text: `${firstHalf}${tailSecret}`,
      links: [],
    }))
    .mockResolvedValueOnce(JSON.stringify({
      ...page,
      url: articleUrl,
      title: 'Panchayat Season 5 Full Guide',
      text: `${firstHalf}${tailSecret}`,
      links: [],
    }));

  const continuationContext = { ...context(articleUrl), maxResultBytes: 1500 };
  const part1 = await registry.execute('web_read', {
    url: articleUrl,
    question: 'Panchayat Season 5',
  }, continuationContext);
  expect(part1.status).toBe('partial');
  const parsed1 = JSON.parse(part1.content) as { nextOffset?: number; evidence: string };
  expect(parsed1.nextOffset).toBeGreaterThan(0);

  const part2 = await registry.execute('web_read', {
    url: articleUrl,
    question: 'Panchayat Season 5',
    offset: parsed1.nextOffset,
  }, continuationContext);
  expect(part2.content).toContain('12:00 AM IST on December 18, 2026');
});

it('prioritizes distinct websites during web_search and binds the user question to scraped pages', async () => {
  const siteA1 = 'https://news.example.com/panchayat-5-a';
  const siteA2 = 'https://news.example.com/panchayat-5-b';
  const siteB = 'https://official.example.org/panchayat-5';
  native.discoverLinks.mockImplementation(async (_requestId, url) => {
    if (url.includes('bing.com/search')) {
      return JSON.stringify({
        ...page,
        url,
        links: [
          { url: siteA1, title: 'Panchayat 5 News One', snippet: 'Panchayat Season 5 returns in December' },
          { url: siteA2, title: 'Panchayat 5 News Two', snippet: 'Panchayat Season 5 trailer' },
          { url: siteB, title: 'Panchayat 5 Official Schedule', snippet: 'Panchayat Season 5 official release date' },
        ],
      });
    }
    return JSON.stringify({ url, links: [] });
  });
  native.fetchPage.mockImplementation(async (_requestId, url) => {
    if (url === siteA1 || url === siteA2) {
      return JSON.stringify({
        ...page,
        url,
        title: 'Panchayat 5 Update',
        text: 'Panchayat Season 5 has been teased for a December release window according to reports.',
        links: [],
      });
    }
    if (url === siteB) {
      return JSON.stringify({
        ...page,
        url: siteB,
        title: 'Prime Video Official Release Slate',
        text: 'Panchayat Season 5 officially premieres on December 18, 2026 globally on Prime Video.',
        links: [],
      });
    }
    throw new Error('Source unavailable (404)');
  });

  const res = await registry.execute('web_search', {
    query: 'Panchayat 5 release date',
  }, { ...context(), maxResultBytes: 6000 });
  expect(res.status).toBe('ok');
  const urls = res.sources?.map(source => source.url) ?? [];
  expect(urls).toContain(siteA1);
  expect(urls).toContain(siteB);
  expect(res.content).toContain('December 18, 2026');
});
