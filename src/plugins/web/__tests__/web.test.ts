import NativeAgentTools from '../../../native/turbo_modules/AgentTools/NativeAgentTools';
import webPlugin, { publicHttpsUrl } from '../index';
import { ToolRegistry } from '../../../agentCore/registry';

jest.mock('../../../native/turbo_modules/AgentTools/NativeAgentTools', () => ({
  fetchPage: jest.fn(),
  renderPage: jest.fn(),
  cancelFetch: jest.fn(async () => true),
  searchSources: jest.fn(async () => '[]'),
}));
jest.mock('../settings', () => ({ __esModule: true, default: () => null }));

const native = jest.mocked(NativeAgentTools!);
const page = { url: 'https://example.com/news', title: 'News', fetchedAt: '2026-11-28T10:00:00Z', mimeType: 'text/html',
  text: 'Delhi weather is sunny with temperature 25 degrees. This is the latest weather report published by the station.', links: [], truncated: false };
const context = () => ({ requestId: 'request', generationId: 'turn', signal: new AbortController().signal, maxResultBytes: 3000 });
let registry: ToolRegistry;
beforeEach(() => {
  jest.clearAllMocks();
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
  native.fetchPage.mockResolvedValueOnce(JSON.stringify({ ...page, links: [] }));
  await expect(registry.execute('web_search', { query: 'Delhi news' }, context())).resolves.toMatchObject({ status: 'unavailable' });
  await expect(registry.execute('web_read', { url: page.url }, context())).resolves.toMatchObject({ status: 'ok' });
});

it('returns discovery URLs without treating search snippets as verified evidence', async () => {
  native.fetchPage.mockImplementation(async (_, url) => JSON.stringify({ ...page, url, links: [
    { url: 'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fnews', title: 'Delhi News' },
    { url: 'file:///secret', title: 'Unsafe' },
  ], text: 'Unverified snippet' }));
  const result = await registry.execute('web_search', { query: 'news & weather', subject: 'Delhi' }, context());
  expect(native.fetchPage.mock.calls[0][1]).toContain('html.duckduckgo.com/html/');
  expect(native.fetchPage.mock.calls[0][1]).toContain('q=Delhi%20news%20%26%20weather');
  expect(result.content).toContain(page.url);
  expect(result.content).not.toContain('Unverified snippet');
  expect(result.sources).toBeUndefined();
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

it('allows multiple direct URLs in one turn and allows web_search after web_recall', async () => {
  const sharedTurn = {};
  const secondPage = { ...page, url: 'https://second.example.com/report', text: 'Delhi temperature is 26 degrees tomorrow with clear skies across northern plains.' };
  (native.searchSources as jest.Mock).mockResolvedValueOnce(JSON.stringify([{
    url: 'https://saved.example.com/note', title: 'Saved', fetchedAt: page.fetchedAt,
    text: 'Delhi weather archival baseline report for seasonal comparison.',
  }]));
  await expect(registry.execute('web_recall', { query: 'Delhi weather' }, { ...context(), turn: sharedTurn })).resolves.toMatchObject({ status: 'ok' });
  await expect(registry.execute('web_read', { url: page.url, question: 'Delhi weather' }, { ...context(), turn: sharedTurn })).resolves.toMatchObject({ status: 'ok' });
  native.fetchPage.mockResolvedValueOnce(JSON.stringify(secondPage));
  await expect(registry.execute('web_read', { url: secondPage.url, question: 'temperature' }, { ...context(), turn: sharedTurn })).resolves.toMatchObject({ status: 'ok' });
  native.fetchPage.mockResolvedValueOnce(JSON.stringify({
    ...page,
    url: 'https://html.duckduckgo.com/html/',
    links: [{ url: 'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fdiscovered.example.com%2Fpost', title: 'Delhi weather forecast' }],
  }));
  await expect(registry.execute('web_search', { query: 'Delhi weather forecast' }, { ...context(), turn: sharedTurn })).resolves.toMatchObject({ status: 'ok' });
  await expect(registry.execute('web_read', { url: 'https://unlisted.example.com/fake' }, { ...context(), turn: sharedTurn })).resolves.toMatchObject({ status: 'unavailable' });
  native.fetchPage.mockResolvedValueOnce(JSON.stringify({ ...page, url: 'https://discovered.example.com/post' }));
  await expect(registry.execute('web_read', { url: 'https://discovered.example.com/post', question: 'Delhi weather' }, { ...context(), turn: sharedTurn })).resolves.toMatchObject({ status: 'ok' });
});

it('handles DuckDuckGo challenge pages cleanly without fabricating results', async () => {
  native.fetchPage.mockResolvedValue(JSON.stringify({
    ...page,
    title: 'DuckDuckGo',
    text: 'Unfortunately, bots use DuckDuckGo too. Anomaly-modal verification required.',
    links: [{ url: 'https://example.com/help', title: 'Help' }],
  }));
  native.renderPage.mockResolvedValueOnce(JSON.stringify({ ...page, title: 'Just a moment...', links: [] }));
  await expect(registry.execute('web_search', { query: 'Delhi news' }, context())).resolves.toMatchObject({
    status: 'unavailable',
    userMessage: expect.stringContaining('Search engines blocked'),
  });
});

it('escalates blocked or JS-gated pages to Chromium renderPage and supports Bing failover search', async () => {
  native.fetchPage.mockRejectedValueOnce(new Error('Source unavailable (403)'));
  native.renderPage.mockResolvedValueOnce(JSON.stringify({
    ...page,
    text: 'India live temperature is 29 degrees across Delhi and Mumbai today according to Chromium.',
  }));
  const readRes = await registry.execute('web_read', { url: page.url, question: 'temperature' }, context());
  expect(readRes.status).toBe('ok');
  expect(native.renderPage).toHaveBeenCalledWith('request', page.url);
  expect(readRes.content).toContain('29 degrees');

  // Base64url("https://mausam.imd.gov.in/weather")
  const bingClick = 'https://www.bing.com/ck/a?!&&u=a1aHR0cHM6Ly9tYXVzYW0uaW1kLmdvdi5pbi93ZWF0aGVy';
  native.fetchPage
    .mockRejectedValueOnce(new Error('Source unavailable (202)'))
    .mockResolvedValueOnce(JSON.stringify({
      ...page,
      url: 'https://www.bing.com/search?q=india+weather',
      links: [{ url: bingClick, title: 'IMD Weather', snippet: 'Official India forecast' }],
    }))
    .mockRejectedValueOnce(new Error('Page unavailable'));
  const searchRes = await registry.execute('web_search', { query: 'india weather' }, context());
  expect(searchRes.status).toBe('ok');
  expect(searchRes.content).toContain('https://mausam.imd.gov.in/weather');
  expect(searchRes.content).toContain('Official India forecast');
});
