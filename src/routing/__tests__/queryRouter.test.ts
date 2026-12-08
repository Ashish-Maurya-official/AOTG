const mockRouteTurn = jest.fn();

jest.mock('../../services/llmService', () => ({
  __esModule: true,
  default: {
    routeTurn: (...args: unknown[]) => mockRouteTurn(...args),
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
  extractHttpsUrl,
  lexicalRouteFallback,
  needsLiveWebSearch,
  parseRouterJsonResponse,
  routeUserTurn,
  routeWithSameLLM,
  tryFastRoute,
} from '../queryRouter';
import type { ChatMessage } from '../../services/chatStorageService';

describe('queryRouter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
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
});
