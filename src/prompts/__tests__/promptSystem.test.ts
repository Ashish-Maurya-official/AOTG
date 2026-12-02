import {
  buildPersonalizationLine,
  buildToolsSummary,
  extractLastTwoChats,
  formatCurrentTimestamp,
  getLocalCalendarDateKey,
  sanitizeAssistantHistoryText,
  stripThinkingTags,
} from '../contextBuilders';
import {
  buildRouterPrompts,
  buildSystemPrompt,
  type RoutePromptId,
} from '../promptRegistry';
import type { ChatMessage } from '../../services/chatStorageService';

function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

describe('prompt contextBuilders', () => {
  it('formats local calendar date key and timestamp consistently', () => {
    const sample = new Date(2026, 11, 2, 9, 5, 0);
    expect(getLocalCalendarDateKey(sample)).toBe('2026-12-02');

    const formatted = formatCurrentTimestamp(sample);
    expect(formatted).toMatch(
      /^2026-12-02 09:05 (Sun|Mon|Tue|Wed|Thu|Fri|Sat) UTC[+-]\d{2}:\d{2}$/
    );
  });

  it('strips closed and unclosed thinking tags plus source footers from history', () => {
    expect(stripThinkingTags('<think>hidden</think>Visible answer')).toBe('Visible answer');
    expect(stripThinkingTags('Before<think>unclosed reasoning')).toBe('Before');
    expect(
      stripThinkingTags('<|channel>thought\n{"a":1}\n<channel|>Final JSON')
    ).toBe('Final JSON');

    const cleaned = sanitizeAssistantHistoryText(
      '<|channel>thought\nplan<channel|>Answer text.\n\nSources checked:\n1. Example (https://example.com)'
    );
    expect(cleaned).toBe('Answer text.');
  });

  it('extracts at most last 2 completed chats, skips notices, respects excludeMessageId, and caps length safely', () => {
    const empty = extractLastTwoChats([]);
    expect(empty.turns).toEqual([]);
    expect(empty.formatRecentChatsInline()).toBe('none');

    const longEmojiPrefix = '😀'.repeat(130);
    const longReply = 'B'.repeat(500);
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', text: 'First question' },
      { id: 'a1', role: 'assistant', text: 'First reply' },
      { id: 'u2', role: 'user', text: 'Second question' },
      { id: 'a2', role: 'assistant', text: '<think>secret</think>Second reply\n\nSources checked:\n1. A' },
      { id: 'n1-ctx', role: 'assistant', text: 'Context notice' },
      { id: 'n2-warn', role: 'assistant', text: 'Warn notice' },
      { id: 'u3', role: 'user', text: longEmojiPrefix },
      { id: 'a3', role: 'assistant', text: longReply },
      { id: 'u4', role: 'user', text: '', attachment: { name: 'report.pdf', uri: 'file:///r.pdf', type: 'document' } },
      { id: 'a4', role: 'assistant', text: 'Regenerated target reply' },
      { id: 'u5', role: 'user', text: 'Pending question without answer' },
    ];

    const lastTwo = extractLastTwoChats(messages);
    expect(lastTwo.turns).toHaveLength(4);
    expect(lastTwo.turns[0].role).toBe('user');
    expect(lastTwo.turns[1].role).toBe('assistant');
    expect(lastTwo.turns[2]).toEqual({
      role: 'user',
      text: '[Attachment: report.pdf]',
    });
    expect(lastTwo.turns[3]).toEqual({
      role: 'assistant',
      text: 'Regenerated target reply',
    });

    const totalLen = lastTwo.turns.reduce((acc, t) => acc + t.text.length, 0);
    expect(totalLen).toBeLessThanOrEqual(705);
    expect(lastTwo.turns[0].text.length).toBeLessThanOrEqual(240);
    expect(lastTwo.turns[1].text.length).toBeLessThanOrEqual(400);
    // Ensure UTF-16 surrogate pairs are never left dangling
    expect(encodeURIComponent(lastTwo.turns[0].text)).toBeTruthy();

    const seeds = lastTwo.toSeedMessages();
    expect(seeds).toEqual(lastTwo.turns);
    expect(seeds[0]).not.toBe(lastTwo.turns[0]);

    const excluded = extractLastTwoChats(messages, 'a4');
    expect(excluded.turns.map(t => t.text)).toContain('Second reply');
    expect(excluded.turns.map(t => t.text)).not.toContain('First question');
    expect(excluded.turns.map(t => t.text)).not.toContain('Regenerated target reply');

    const inline = excluded.formatRecentChatsInline();
    expect(inline).toContain('U1: Second question');
    expect(inline).toContain('A1: Second reply');
    expect(inline).toContain('U2: ');
  });

  it('builds compact tools and preference summaries', () => {
    expect(buildToolsSummary(false)).toBe('Tools: off');
    expect(buildToolsSummary(true)).toBe('Tools: web_search, web_read, web_recall');
    expect(buildToolsSummary(true, 'router')).toContain('search(q,s)');
    expect(buildPersonalizationLine()).toBe('Prefs: tone=concise');
    expect(buildPersonalizationLine({ responseTone: 'detailed', language: 'hi' })).toBe(
      'Prefs: tone=detailed, lang=hi'
    );
  });
});

describe('promptRegistry', () => {
  const fixedTs = '2026-12-02 10:15 Tue UTC+05:30';
  const allRoutes: RoutePromptId[] = [
    'router',
    'chat_direct',
    'chat_grounded',
    'doc_rag',
    'vision',
    'audio',
    'live_auto',
    'live_en',
    'live_hi',
    'agent_vision',
    'agent_text',
  ];

  it('injects current timestamp across all 11 routes and tools/prefs on chat/live routes', () => {
    for (const route of allRoutes) {
      const prompt = buildSystemPrompt(route, {
        timestamp: fixedTs,
        toolsEnabled: true,
        prefs: { responseTone: 'balanced', language: route.startsWith('live_') ? 'en' : undefined },
        recentInline: 'U1: Hello\nA1: Hi',
      });
      expect(prompt).toContain(`Now: ${fixedTs}`);
      if (!route.startsWith('agent_')) {
        expect(prompt).toContain('Tools:');
      }
      if (route !== 'router' && !route.startsWith('agent_')) {
        expect(prompt).toContain('Prefs: tone=balanced');
      }
    }
  });

  it('keeps prompt token sizes compact per route', () => {
    expect(approxTokens(buildSystemPrompt('router', { timestamp: fixedTs }))).toBeLessThanOrEqual(140);
    expect(
      approxTokens(buildSystemPrompt('chat_direct', { timestamp: fixedTs, toolsEnabled: true }))
    ).toBeLessThanOrEqual(90);
    expect(
      approxTokens(buildSystemPrompt('chat_grounded', { timestamp: fixedTs, toolsEnabled: true }))
    ).toBeLessThanOrEqual(110);
    expect(
      approxTokens(buildSystemPrompt('doc_rag', { timestamp: fixedTs, toolsEnabled: false }))
    ).toBeLessThanOrEqual(70);
    expect(
      approxTokens(buildSystemPrompt('vision', { timestamp: fixedTs, toolsEnabled: false }))
    ).toBeLessThanOrEqual(65);
    expect(
      approxTokens(buildSystemPrompt('audio', { timestamp: fixedTs, toolsEnabled: false }))
    ).toBeLessThanOrEqual(65);
    expect(
      approxTokens(buildSystemPrompt('live_auto', { timestamp: fixedTs, toolsEnabled: true }))
    ).toBeLessThanOrEqual(85);
    expect(
      approxTokens(buildSystemPrompt('agent_vision', { timestamp: fixedTs }))
    ).toBeLessThanOrEqual(150);
  });

  it('buildRouterPrompts forces toolsEnabled summary and trims user message', () => {
    const { systemInstruction, userPrompt } = buildRouterPrompts('  latest gold price  ', {
      timestamp: fixedTs,
      recentInline: 'U1: hi\nA1: hello',
    });
    expect(systemInstruction).toContain(`Now: ${fixedTs}`);
    expect(systemInstruction).toContain('- search(q,s):');
    expect(systemInstruction).toContain('U1: hi\nA1: hello');
    expect(userPrompt).toBe('latest gold price');
  });
});
