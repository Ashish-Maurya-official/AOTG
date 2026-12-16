import {
  buildFallbackTranscriptDigest,
  buildPersonalizationLine,
  buildSessionSeedHistory,
  buildToolsSummary,
  extractLastTwoChats,
  formatCurrentTimestamp,
  formatPersonalizationContext,
  getLocalCalendarDateKey,
  sanitizeAssistantHistoryText,
  stripThinkingTags,
} from '../contextBuilders';
import {
  buildMemoryExtractionPrompts,
  buildRouterPrompts,
  buildSearchSufficiencyPrompts,
  buildSessionSummaryPrompts,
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
  ];

  it('injects current timestamp across all 9 routes and tools/prefs on chat/live routes', () => {
    for (const route of allRoutes) {
      const prompt = buildSystemPrompt(route, {
        timestamp: fixedTs,
        toolsEnabled: true,
        prefs: { responseTone: 'balanced', language: route.startsWith('live_') ? 'en' : undefined },
        recentInline: 'U1: Hello\nA1: Hi',
      });
      expect(prompt).toContain(`Now: ${fixedTs}`);
      expect(prompt).toContain('Tools:');
      if (route !== 'router') {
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

  it('formats personalization context boundedly and suppresses it when disabled', () => {
    expect(
      formatPersonalizationContext({
        schemaVersion: 1,
        enabled: false,
        autoExtract: true,
        displayName: 'Ashish',
        roleOrContext: 'Engineer',
        customInstructions: 'Always brief.',
        memories: [{ id: '1', text: 'Uses React Native', category: 'project', source: 'manual', createdAt: 1, updatedAt: 1 }],
      })
    ).toBe('');

    const formatted = formatPersonalizationContext(
      {
        schemaVersion: 1,
        enabled: true,
        autoExtract: true,
        displayName: 'Ashish',
        roleOrContext: 'Mobile AI Developer',
        customInstructions: 'Prefer TypeScript examples.',
        memories: [
          { id: '1', text: 'Builds AOTG offline assistant', category: 'project', pinned: true, source: 'explicit', createdAt: 1, updatedAt: 1 },
          { id: '2', text: 'Uses SQLite FTS4', category: 'fact', source: 'auto', createdAt: 2, updatedAt: 2 },
        ],
      },
      260
    );
    expect(formatted).toContain('User Profile: Ashish (Mobile AI Developer)');
    expect(formatted).toContain('User Instructions: Prefer TypeScript examples.');
    expect(formatted).toContain('User Memories:');
    expect(formatted.length).toBeLessThanOrEqual(260);
  });

  it('builds dynamic token-budgeted seed history, tracks dropped turns, and builds fallback digest', () => {
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', text: 'Turn one user prompt' },
      { id: 'a1', role: 'assistant', text: 'Turn one assistant answer' },
      { id: 'a1-ctx', role: 'assistant', text: 'internal context notice' },
      { id: 'u2', role: 'user', text: 'Turn two user prompt' },
      { id: 'a2', role: 'assistant', text: 'Turn two assistant answer' },
      { id: 'u3', role: 'user', text: 'Turn three user prompt' },
      { id: 'a3', role: 'assistant', text: 'Turn three assistant answer' },
      { id: 'u4', role: 'user', text: 'Turn four current question' },
    ];

    const seed = buildSessionSeedHistory(messages, {
      excludeMessageId: 'u4',
      maxHistoryTokens: 600,
      maxPairs: 2,
    });
    expect(seed.turns).toEqual([
      { role: 'user', text: 'Turn two user prompt' },
      { role: 'assistant', text: 'Turn two assistant answer' },
      { role: 'user', text: 'Turn three user prompt' },
      { role: 'assistant', text: 'Turn three assistant answer' },
    ]);
    expect(seed.droppedCount).toBe(2);
    expect(seed.oldestKeptIndex).toBe(3);

    const digest = seed.buildFallbackDigest();
    expect(digest).toContain('U: Turn one user prompt');
    expect(digest).toContain('A: Turn one assistant answer');
    expect(digest).not.toContain('internal context notice');
    expect(buildFallbackTranscriptDigest([])).toBe('');
  });

  it('injects personalizationSummary and sessionSummary into answer/live prompts without touching router prompts', () => {
    const direct = buildSystemPrompt('chat_direct', {
      timestamp: fixedTs,
      toolsEnabled: false,
      prefs: {
        responseTone: 'concise',
        personalizationSummary: 'User Profile: Ashish',
      },
      sessionSummary: 'Earlier user configured SQLite storage.',
    });
    expect(direct).toContain('User Profile: Ashish');
    expect(direct).toContain('Earlier Chat Summary: Earlier user configured SQLite storage.');

    const router = buildSystemPrompt('router', {
      timestamp: fixedTs,
      prefs: { personalizationSummary: 'User Profile: Ashish' },
      sessionSummary: 'Should not appear in router',
    });
    expect(router).not.toContain('User Profile: Ashish');
    expect(router).not.toContain('Earlier Chat Summary');

    const extraction = buildMemoryExtractionPrompts(
      'I build offline React Native apps.',
      'Noted, React Native works well.',
      [{ id: 'm1', text: 'Lives in India' }]
    );
    expect(extraction.systemInstruction).toContain('[m1] Lives in India');
    expect(extraction.userPrompt).toContain('I build offline React Native apps.');

    const summary = buildSessionSummaryPrompts('Earlier project context.', [
      { role: 'user', text: 'Switch storage to SQLite FTS4' },
    ]);
    expect(summary.userPrompt).toContain('Earlier project context.');
    expect(summary.userPrompt).toContain('User: Switch storage to SQLite FTS4');

    const sufficiency = buildSearchSufficiencyPrompts({
      userQuestion: 'Who leads it now?',
      triedQueries: ['OpenAI leadership'],
      evidenceDigest: 'What is a CEO?',
      subject: 'OpenAI',
      recentInline: 'U1: Tell me about OpenAI',
      timestamp: fixedTs,
    });
    expect(sufficiency.systemInstruction).toContain('generic definition');
    expect(sufficiency.userPrompt).toContain('Recent chat: U1: Tell me about OpenAI');
  });

  it('strips <thought> and <|channel>thought blocks without altering fenced or inline code examples', () => {
    expect(stripThinkingTags('<thought>hidden</thought>\nVisible reply.')).toBe('Visible reply.');
    expect(stripThinkingTags('<|channel>thought\nplanning<channel|>Clean output.')).toBe('Clean output.');
    expect(stripThinkingTags('<|channel|>thought\ndraft<|end|>Done.')).toBe('Done.');
    expect(stripThinkingTags('<thought>streaming unclosed')).toBe('');

    const codeSample = 'Use `<think>example</think>` or:\n```xml\n<thought>demo</thought>\n```';
    expect(stripThinkingTags(codeSample)).toBe(codeSample);
    expect(sanitizeAssistantHistoryText('<thought>internal</thought>\n\nAnswer\nSources checked:\n- foo')).toBe(
      'Answer'
    );
  });
});
