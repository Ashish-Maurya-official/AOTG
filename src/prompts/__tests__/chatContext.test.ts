import type { ChatMessage } from '../../services/chatStorageService';
import { planChatTurn, prepareChatHistory, withContextRetry } from '../chatContext';
import { buildSessionSeedHistory, estimateChatTokens } from '../contextBuilders';
import { readWebPassages } from '../webEvidence';

const user = (text: string): ChatMessage => ({ id: 'u', role: 'user', text });
const reply = (text: string, id = 'a'): ChatMessage => ({ id, role: 'assistant', text });
const overflow = 'Status Code: 3. Message: Input token ids are too long. Exceeding the maximum number of tokens allowed: 1043 >= 1024';
const question = 'What about the second one?';
const context = { timestamp: '2026-12-12 17:00 Sat UTC+05:30' };

function direct(messages: ChatMessage[], limit = 1024, compact = false) {
  return planChatTurn({
    ...prepareChatHistory(messages), context, mode: 'chat_direct', question,
  }, limit, compact);
}

function total(plan: ReturnType<typeof planChatTurn>) {
  return estimateChatTokens(plan.systemInstruction) + estimateChatTokens(plan.prompt) +
    plan.seed.turns.reduce((sum, item) => sum + estimateChatTokens(item.text) + 8, 0) + plan.reserve;
}

describe('bounded chat context', () => {
  it('keeps citations in evidence order, shares space and drops unused URLs on retry', () => {
    const sources = ['a', 'b', 'c', 'd', 'e'].map(id => ({
      id, title: id, url: `https://${id}.example.org/${'long-path'.repeat(30)}`, fetchedAt: '',
    }));
    const pages = sources.slice(1).reverse().map(s => ({
      url: s.url, text: 'Unrelated background. '.repeat(120) + `Opening date is July 1 for ${s.id}.`,
    }));
    const passages = readWebPassages({ status: 'ok', sources, content: JSON.stringify({ pages }) });
    const turn = { ...prepareChatHistory([]), mode: 'chat_grounded' as const, question: 'Opening date?', context, passages };
    const full = planChatTurn(turn, 1024);
    const compact = planChatTurn(turn, 1024, true);
    expect(full.sources?.map(s => s.id)).toEqual(['e', 'd', 'c', 'b']);
    expect(full.prompt).toContain('July 1 for b');
    expect(full.prompt).not.toContain('https://');
    expect(compact.sources?.length).toBeLessThan(full.sources!.length);
    expect(compact.sources?.[0].id).toBe('e');
    expect(compact.prompt).toContain('[1] e.example.org');
    expect(total(full)).toBeLessThanOrEqual(1024);
  });

  it('binds saved and single page evidence and ignores malformed content', () => {
    const source = { id: 'x', title: 'Page', url: 'https://x.example.org', fetchedAt: '' };
    const read = (content: string) => readWebPassages({ status: 'ok', sources: [source], content });
    expect(read('Saved from https://x.example.org: Hello')).toEqual([{ source, text: 'Hello' }]);
    expect(read(JSON.stringify({ url: source.url, evidence: 'Hello' }))).toEqual([{ source, text: 'Hello' }]);
    expect(read('{"pages":[')).toEqual([]);
  });
  it('keeps the most recent complete exchange after thousands of messages', () => {
    const messages = Array.from({ length: 2000 }, (_, i) => [
      user(`Question ${i}`), reply('Long reply '.repeat(80)),
    ]).flat();
    messages.push(user('Compare Delhi and Mumbai'), reply('First Delhi, second Mumbai.'));
    for (const limit of [512, 1024, 2048, 4096]) {
      const plan = direct(messages, limit);
      expect(total(plan)).toBeLessThanOrEqual(limit);
      expect(plan.seed.turns.slice(-2).map(t => t.text)).toEqual(['Compare Delhi and Mumbai', 'First Delhi, second Mumbai.']);
      expect(plan.prompt).toBe(question);
    }
    expect(messages).toHaveLength(4002);
  });

  it('respects tiny history budgets instead of adding a minimum 700 characters', () => {
    const messages = [user('Hello'), reply('Hello!')];
    expect(buildSessionSeedHistory(messages, { maxHistoryTokens: 0 }).turns).toEqual([]);
    expect(buildSessionSeedHistory(messages, { maxHistoryTokens: 12 }).turns).toEqual([]);
  });

  it.each([[], [reply(' ')], [reply(overflow)], [reply('oops', 'a-failed-warn')],
    [reply('<think>private</think>')], [reply('Request cancelled')], [reply('Old context', 'a-ctx')],
  ])('recovers an unanswered turn without replaying diagnostics %#', (...missing) => {
    const messages = [user('Name two cities'), reply('Delhi and Pune'), user('Compare their weather'), ...missing];
    const plan = direct(messages);
    expect(plan.prompt).toContain('Compare their weather');
    expect(plan.prompt.endsWith(question)).toBe(true);
    expect(plan.seed.turns.map(t => t.text)).toEqual(['Name two cities', 'Delhi and Pune']);
    expect(plan.prompt).not.toContain('Status Code');
  });

  it('combines successive missing turns only once, including after reload', () => {
    const pending = [user('First task'), reply(overflow), user('Second task')];
    const plan = direct(pending);
    expect(plan.prompt).toContain('First task\nSecond task');
    const saved = [...pending, user(question), reply('Completed')];
    const next = direct(JSON.parse(JSON.stringify(saved)));
    expect(next.prompt).toBe(question);
    expect(next.seed.turns[0].text).toContain('Second task');
    expect(next.seed.turns[1].text).toBe('Completed');
    expect(saved[2].text).toBe('Second task');
    expect(direct([user(question), reply(overflow)]).prompt).toBe(question);
    expect(direct([]).prompt).toBe(question);
  });

  it('keeps real replies and strips private reasoning, citations and notices', () => {
    const plan = direct([user('List places'), reply('Note', 'a-warn'),
      reply('<think>private</think>Delhi and Pune\n\nSources checked: xyz')]);
    expect(plan.seed.turns.map(t => t.text)).toEqual(['List places', 'Delhi and Pune']);
    expect(plan.prompt).toBe(question);
  });

  it.each(['chat_grounded', 'doc_rag', 'audio', 'vision'] as const)('fits %s without losing the current question or rules', mode => {
    const plan = planChatTurn({
      ...prepareChatHistory([user('Explain 😀'.repeat(60)), reply('हिन्दी '.repeat(300))]),
      mode, question,
      context: { ...context, prefs: { personalizationSummary: 'name '.repeat(80) }, sessionSummary: 'past '.repeat(150) },
      evidence: mode === 'chat_grounded' || mode === 'doc_rag' ? 'Verified text '.repeat(800) : undefined,
    }, 1024);
    expect(plan.prompt.endsWith(question)).toBe(true);
    expect(plan.systemInstruction).toContain('Refuse exploitation');
    expect(total(plan)).toBeLessThanOrEqual(1024);
    expect(plan.seed.turns.length % 2).toBe(0);
    expect(plan.seed.turns.some(t => /[\uD800-\uDBFF]…/.test(t.text))).toBe(false);
  });

  it('retries 1043 >= 1024 once with the reported cap and a smaller prompt', async () => {
    const run = jest.fn(async (limit: number, compact: boolean) => {
      if (!compact) throw new Error(overflow);
      return direct([user('A or B?'), reply('A and B.'), user('Explain B')], limit, compact);
    });
    const plan = await withContextRetry(4096, run, () => true);
    expect(run.mock.calls).toEqual([[4096, false], [1024, true]]);
    expect(plan.prompt).toContain('Explain B');
    expect(plan.seed.turns[1].text).toBe('A and B.');
    expect(total(plan)).toBeLessThan(1024);
  });

  it('does not retry after cancellation, partial streaming, or a non-context failure', async () => {
    const run = jest.fn().mockRejectedValue(new Error(overflow));
    await expect(withContextRetry(1024, run, () => false)).rejects.toThrow(overflow);
    run.mockRejectedValue(new Error('model unloaded'));
    await expect(withContextRetry(1024, run, () => true)).rejects.toThrow('model unloaded');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('never loops on an oversized single message', async () => {
    const run = jest.fn().mockRejectedValue(new Error(overflow));
    await expect(withContextRetry(1024, run, () => true)).rejects.toThrow('Shorten it');
    expect(run).toHaveBeenCalledTimes(2);
  });
});
