import type { ChatMessage } from '../services/chatStorageService';

export interface SeedTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface PromptPrefs {
  responseTone?: 'concise' | 'balanced' | 'detailed';
  language?: 'auto' | 'en' | 'hi';
}

export interface LastTwoChatsResult {
  turns: SeedTurn[];
  toSeedMessages: () => SeedTurn[];
  formatRecentChatsInline: () => string;
}

const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MAX_USER_CHARS = 240;
const MAX_ASSISTANT_CHARS = 400;
const MAX_TOTAL_HISTORY_CHARS = 700;

export function stripThinkingTags(text: string): string {
  return text
    .replace(/<(think|thinking|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '')
    .replace(/<\|channel>thought[\s\S]*?(?:<channel\|>|$)/gi, '');
}

export function sanitizeAssistantHistoryText(text: string): string {
  return stripThinkingTags(text)
    .replace(/(?:\r?\n){1,2}Sources checked:[\s\S]*$|^Sources checked:[\s\S]*$/i, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function truncateClean(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 1) return '';
  let end = maxChars - 1;
  if (end > 0 && text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) {
    end -= 1;
  }
  return `${text.slice(0, end).trimEnd()}…`;
}

export function getLocalCalendarDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatCurrentTimestamp(now: Date = new Date()): string {
  const datePart = getLocalCalendarDateKey(now);
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ddd = DAYS_SHORT[now.getDay()];
  const offsetMin = -now.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const tzH = String(Math.floor(absMin / 60)).padStart(2, '0');
  const tzM = String(absMin % 60).padStart(2, '0');
  return `${datePart} ${hh}:${mm} ${ddd} UTC${sign}${tzH}:${tzM}`;
}

export function buildToolsSummary(
  toolsEnabled: boolean,
  mode: 'router' | 'answer' | 'live' = 'answer'
): string {
  if (mode === 'router') {
    return [
      'Tools:',
      '- search(q,s): web search for current facts, news, prices, weather, events, letest data, or unknown entities or for things you dont know',
      '- read(url): scrape and answer from a specific https URL',
      '- recall(q): search saved offline pages',
      '- direct: general knowledge, coding, math, rewriting, chat, or follow-ups already in context, use only if you are sure you know the answer',
    ].join('\n');
  }
  return toolsEnabled ? 'Tools: web_search, web_read, web_recall' : 'Tools: off';
}

export function buildPersonalizationLine(prefs?: PromptPrefs): string {
  const tone = prefs?.responseTone ?? 'concise';
  if (prefs?.language) {
    return `Prefs: tone=${tone}, lang=${prefs.language}`;
  }
  return `Prefs: tone=${tone}`;
}

function fitPairToBudget(
  pair: { user: string; assistant: string },
  budget: number
): { user: string; assistant: string } {
  if (pair.user.length + pair.assistant.length <= budget) return pair;
  const userCap = Math.min(MAX_USER_CHARS, Math.max(24, Math.floor(budget * 0.4)));
  const user = truncateClean(pair.user, userCap);
  const assistantCap = Math.min(MAX_ASSISTANT_CHARS, Math.max(24, budget - user.length));
  const assistant = truncateClean(pair.assistant, assistantCap);
  return { user, assistant };
}

export function extractLastTwoChats(
  messages: ChatMessage[],
  excludeMessageId?: string
): LastTwoChatsResult {
  const cutoffIdx = excludeMessageId
    ? messages.findIndex(m => m.id === excludeMessageId)
    : -1;
  const scoped = cutoffIdx >= 0 ? messages.slice(0, cutoffIdx) : messages;

  const pairsReversed: Array<{ user: string; assistant: string }> = [];
  let pendingAssistant = '';

  for (let i = scoped.length - 1; i >= 0 && pairsReversed.length < 2; i -= 1) {
    const msg = scoped[i];
    if (!msg || msg.id === excludeMessageId) continue;
    if (msg.id.endsWith('-ctx') || msg.id.endsWith('-warn')) continue;

    if (msg.role === 'assistant') {
      if (!pendingAssistant) {
        pendingAssistant = sanitizeAssistantHistoryText(msg.text);
      }
      continue;
    }

    if (msg.role === 'user' && pendingAssistant) {
      const userText = msg.text.trim() || (msg.attachment ? `[Attachment: ${msg.attachment.name}]` : '');
      if (userText) {
        pairsReversed.push({
          user: truncateClean(userText, MAX_USER_CHARS),
          assistant: truncateClean(pendingAssistant, MAX_ASSISTANT_CHARS),
        });
        pendingAssistant = '';
      }
    }
  }

  let pairs = pairsReversed.reverse();
  if (pairs.length === 2) {
    const total =
      pairs[0].user.length +
      pairs[0].assistant.length +
      pairs[1].user.length +
      pairs[1].assistant.length;
    if (total > MAX_TOTAL_HISTORY_CHARS) {
      const olderLen = pairs[0].user.length + pairs[0].assistant.length;
      const newerBudget = Math.max(420, MAX_TOTAL_HISTORY_CHARS - olderLen);
      const newer = fitPairToBudget(pairs[1], newerBudget);
      const newerLen = newer.user.length + newer.assistant.length;
      const older = fitPairToBudget(pairs[0], Math.max(48, MAX_TOTAL_HISTORY_CHARS - newerLen));
      pairs = [older, newer];
    }
  }

  const turns: SeedTurn[] = pairs.flatMap(pair => [
    { role: 'user' as const, text: pair.user },
    { role: 'assistant' as const, text: pair.assistant },
  ]);

  return {
    turns,
    toSeedMessages: () => turns.map(turn => ({ ...turn })),
    formatRecentChatsInline: () => {
      if (!pairs.length) return 'none';
      return pairs
        .map((pair, idx) => {
          const n = idx + 1;
          const u = pair.user.replace(/\s+/g, ' ').trim();
          const a = pair.assistant.replace(/\s+/g, ' ').trim();
          return `U${n}: ${u}\nA${n}: ${a}`;
        })
        .join('\n');
    },
  };
}
