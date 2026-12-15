const mockQuerySessionRagJson = jest.fn();

jest.mock('react-native', () => ({
  StyleSheet: {
    create: <T extends Record<string, unknown>>(s: T) => s,
    hairlineWidth: 1,
  },
  Text: 'Text',
  View: 'View',
}));

jest.mock('../../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage', () => ({
  __esModule: true,
  default: {
    querySessionRagJson: (...args: unknown[]) => mockQuerySessionRagJson(...args),
  },
}));

import localToolsPlugin, {
  evaluateMathExpression,
  sanitizeHtmlSnippet,
} from '../index';
import { extractSafeHtmlPreviewNodes } from '../../../components/MessageBlocks/HtmlPreviewCard';

const dummyContext = {
  requestId: 'req-1',
  generationId: 'gen-1',
  signal: new AbortController().signal,
  maxResultBytes: 12000,
  sessionId: 'sess-123',
};

describe('localTools deterministic offline tools', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('evaluates arithmetic, operator precedence, functions, and scientific notation cleanly without eval', () => {
    expect(evaluateMathExpression('2 + 3 * 4')).toBe(14);
    expect(evaluateMathExpression('(2 + 3) * 4')).toBe(20);
    expect(evaluateMathExpression('2 ^ 3 ^ 2')).toBe(512);
    expect(evaluateMathExpression('-5 + sqrt(144) / 3')).toBe(-1);
    expect(evaluateMathExpression('max(10, pow(2, 5), 7)')).toBe(32);
    expect(evaluateMathExpression('1.5e2 + 50')).toBe(200);
    expect(() => evaluateMathExpression('10 / 0')).toThrow(/zero/i);
    expect(() => evaluateMathExpression('process.exit(1)')).toThrow();
  });

  it('executes calculate and datetime tools properly', async () => {
    const calcTool = localToolsPlugin.tools.find((t) => t.name === 'calculate')!;
    const okRes = await calcTool.execute({ expression: 'round(12.345 * 2)' }, dummyContext);
    expect(okRes.status).toBe('ok');
    expect(okRes.content).toContain('25');

    const dtTool = localToolsPlugin.tools.find((t) => t.name === 'datetime')!;
    const dtRes = await dtTool.execute({ timezone: 'UTC', targetDate: '2030-01-01T00:00:00Z' }, dummyContext);
    expect(dtRes.status).toBe('ok');
    expect(dtRes.content).toContain('UTC ISO:');

    const badTz = await dtTool.execute({ timezone: 'Mars/Olympus_Mons' }, dummyContext);
    expect(badTz.status).toBe('unavailable');
  });

  it('queries session documents via search_files without crash when sessionId missing', async () => {
    const searchFiles = localToolsPlugin.tools.find((t) => t.name === 'search_files')!;
    const noSess = await searchFiles.execute({ query: 'budget' }, { ...dummyContext, sessionId: undefined });
    expect(noSess.status).toBe('no_evidence');

    mockQuerySessionRagJson.mockResolvedValueOnce(
      JSON.stringify({
        contextText: '[S1] Q4 Revenue reached $14.2M.',
        hits: [{ docId: 'doc-9', sourceName: 'q4_report.pdf', pageLabel: 'Page 2', chunkIndex: 0 }],
      }),
    );
    const hitRes = await searchFiles.execute({ query: 'revenue' }, dummyContext);
    expect(hitRes.status).toBe('ok');
    expect(hitRes.content).toContain('14.2M');
    expect(hitRes.sources?.[0].title).toBe('q4_report.pdf');
    expect(hitRes.sources?.[0].url).toBe('doc://doc-9');
  });

  it('sanitizes XSS vectors in render_html and parses preview nodes cleanly', async () => {
    const dirty = '<div><h1>Dashboard</h1><p onclick="evil()">Revenue up 20%</p><script>alert(1)</script><a href="javascript:steal()">Click</a><button>Export</button></div>';
    const cleaned = sanitizeHtmlSnippet(dirty);
    expect(cleaned).not.toContain('<script>');
    expect(cleaned).not.toContain('onclick');
    expect(cleaned).not.toContain('javascript:');

    const renderTool = localToolsPlugin.tools.find((t) => t.name === 'render_html')!;
    const res = await renderTool.execute({ title: 'KPIs', html: dirty }, dummyContext);
    expect(res.status).toBe('ok');
    expect(res.content).toContain('```html');

    const nodes = extractSafeHtmlPreviewNodes(cleaned);
    expect(nodes.some((n) => n.kind === 'heading' && n.text === 'Dashboard')).toBe(true);
    expect(nodes.some((n) => n.kind === 'paragraph' && n.text.includes('Revenue up 20%'))).toBe(true);
    expect(nodes.some((n) => n.kind === 'badge' && n.text === 'Export')).toBe(true);
  });
});
