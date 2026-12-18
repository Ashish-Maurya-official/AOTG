import type { ChatMessage } from '../services/chatStorageService';
import type { UserPersonalizationState } from '../services/personalizationService';
import {
  buildAssistantEffectiveSystemPrompt,
  type AssistantProfile,
} from '../store/slices/assistantProfilesSlice';
import { inspectThinkingBlocks } from '../utils/codeFenceAndBreak';

export interface SeedTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface PromptPrefs {
  responseTone?: 'concise' | 'balanced' | 'detailed';
  language?: 'auto' | 'en' | 'hi';
  personalizationSummary?: string;
}

export interface LastTwoChatsResult {
  turns: SeedTurn[];
  toSeedMessages: () => SeedTurn[];
  formatRecentChatsInline: () => string;
}

export interface SessionSeedResult {
  turns: SeedTurn[];
  droppedCount: number;
  oldestKeptIndex: number;
  droppedMessages: ChatMessage[];
  buildFallbackDigest: (maxChars?: number) => string;
}

const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MAX_USER_CHARS = 240;
const MAX_ASSISTANT_CHARS = 400;
const MAX_TOTAL_HISTORY_CHARS = 700;

export function stripThinkingTags(text: string): string {
  return inspectThinkingBlocks(text).stripped;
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
      '- search(q,s): web search (q=crisp keywords, s=1-3 entity words)',
      '- read(url): read https URL',
      '- recall(q): search saved pages',
      '- direct: general knowledge, code, math, writing, chat',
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

export function formatPersonalizationContext(
  state?: UserPersonalizationState | null,
  maxChars: number = 420,
): string {
  if (!state || !state.enabled || maxChars < 40) return '';

  const sections: string[] = [];
  const name = state.displayName.trim();
  const role = state.roleOrContext.trim();
  if (name || role) {
    const profileText = name && role ? `${name} (${role})` : name || role;
    sections.push(`User Profile: ${profileText}`);
  }

  const instructions = state.customInstructions.replace(/\s+/g, ' ').trim();
  if (instructions) {
    sections.push(`User Instructions: ${truncateClean(instructions, Math.min(220, maxChars - 20))}`);
  }

  if (state.memories.length > 0) {
    const usedSoFar = sections.join('\n').length;
    const remainingForMem = maxChars - usedSoFar - (sections.length > 0 ? 12 : 0);
    if (remainingForMem >= 28) {
      const memLines: string[] = [];
      let memLen = 'User Memories:'.length;
      for (const mem of state.memories) {
        const line = `- ${mem.text}`;
        if (memLen + 1 + line.length > remainingForMem) {
          if (memLines.length === 0) {
            const clipped = truncateClean(line, remainingForMem - memLen - 1);
            if (clipped.length > 4) memLines.push(clipped);
          }
          break;
        }
        memLines.push(line);
        memLen += 1 + line.length;
      }
      if (memLines.length > 0) {
        sections.push(`User Memories:\n${memLines.join('\n')}`);
      }
    }
  }

  if (!sections.length) return '';
  return truncateClean(sections.join('\n'), maxChars);
}

/**
 * Composes the unified personalization + active assistant/roleplay instruction block
 * used during startup rehydration, session switches, turn planning, and generation.
 */
export function composeEffectivePersonalizationSummary(
  personalization?: UserPersonalizationState | null,
  activeProfile?: AssistantProfile | null,
  maxChars: number = 420,
): string {
  const baseSummary = formatPersonalizationContext(personalization, maxChars);
  const effectiveProfilePrompt = activeProfile
    ? buildAssistantEffectiveSystemPrompt(activeProfile)
    : '';
  const profileInstruction =
    effectiveProfilePrompt && activeProfile?.name
      ? `Assistant profile (${activeProfile.name}): ${effectiveProfilePrompt}`
      : effectiveProfilePrompt;
  return [baseSummary, profileInstruction].filter(Boolean).join('\n');
}

export function buildFallbackTranscriptDigest(
  messages: ChatMessage[],
  maxChars: number = 460,
): string {
  const cleaned = messages
    .filter((m) => m && !m.id.endsWith('-ctx') && !m.id.endsWith('-warn'))
    .map((m) => {
      const raw =
        m.role === 'user'
          ? m.text.trim() || (m.attachment?.name ? `[Attachment: ${m.attachment.name}]` : '')
          : sanitizeAssistantHistoryText(m.text);
      const compact = raw.replace(/\s+/g, ' ').trim();
      return { role: m.role, text: compact };
    })
    .filter((entry) => entry.text.length > 0);

  if (!cleaned.length) return '';

  const parts: string[] = [];
  let total = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const entry = cleaned[i];
    const prefix = entry.role === 'user' ? 'U: ' : 'A: ';
    const snippet = `${prefix}${truncateClean(entry.text, entry.role === 'user' ? 95 : 120)}`;
    const nextTotal = total + (parts.length > 0 ? 3 : 0) + snippet.length;
    if (nextTotal > maxChars) {
      if (parts.length === 0) {
        parts.push(truncateClean(snippet, maxChars));
      }
      break;
    }
    parts.push(snippet);
    total = nextTotal;
  }

  return parts.join(' | ');
}

// Allow more space for code, digits and non-Latin scripts than for plain prose.
// LiteRT's tokenizer is model-specific, so the native overflow check is still authoritative.
function tokenUnits(code: number): number {
  if (code > 127) return code >= 0xd800 ? 6 : 4;
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 32 ? 1 : 2;
}

export function estimateChatTokens(text: string): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) units += tokenUnits(text.charCodeAt(i));
  return Math.ceil(units / 3);
}

export function fitChatText(text: string, tokens: number): string {
  if (tokens < 2) return '';
  let remaining = Math.floor(tokens - 2) * 3;
  for (let i = 0; i < text.length; i++) {
    remaining -= tokenUnits(text.charCodeAt(i));
    if (remaining < 0) return truncateClean(text, i + 1);
  }
  return text;
}

export function buildSessionSeedHistory(
  messages: ChatMessage[],
  opts: {
    excludeMessageId?: string;
    maxHistoryTokens?: number;
    maxPairs?: number;
  } = {},
): SessionSeedResult {
  const cutoffIdx = opts.excludeMessageId
    ? messages.findIndex((m) => m.id === opts.excludeMessageId)
    : -1;
  const scoped = cutoffIdx >= 0 ? messages.slice(0, cutoffIdx) : messages;
  const maxPairs = Math.max(1, opts.maxPairs ?? 8);
  let remaining = Math.floor(opts.maxHistoryTokens ?? 1200);

  const candidatePairs: Array<{ user: string; assistant: string; startIdx: number }> = [];
  let pendingAssistant = '';
  let pendingAssistantIdx = -1;

  for (let i = scoped.length - 1; i >= 0 && candidatePairs.length < maxPairs; i -= 1) {
    const msg = scoped[i];
    if (!msg || msg.id === opts.excludeMessageId) continue;
    if (msg.id.endsWith('-ctx') || msg.id.endsWith('-warn')) continue;

    if (msg.role === 'assistant') {
      if (!pendingAssistant) {
        pendingAssistant = sanitizeAssistantHistoryText(msg.text);
        pendingAssistantIdx = i;
      }
      continue;
    }

    if (msg.role === 'user' && pendingAssistant) {
      const userText =
        msg.text.trim() || (msg.attachment ? `[Attachment: ${msg.attachment.name}]` : '');
      if (userText && pendingAssistantIdx >= 0) {
        candidatePairs.push({
          user: truncateClean(userText, 480),
          assistant: truncateClean(pendingAssistant, 900),
          startIdx: i,
        });
        pendingAssistant = '';
        pendingAssistantIdx = -1;
      }
    }
  }

  const keptPairs: Array<{ user: string; assistant: string; startIdx: number }> = [];
  for (const pair of candidatePairs) {
    remaining -= 16; // Role markers and separators for both messages.
    if (remaining < 24) break;
    const cost = estimateChatTokens(pair.user) + estimateChatTokens(pair.assistant);
    if (cost > remaining) {
      if (keptPairs.length) break;
      const user = fitChatText(pair.user, Math.max(remaining * 0.4, remaining - estimateChatTokens(pair.assistant)));
      const assistant = fitChatText(pair.assistant, remaining - estimateChatTokens(user));
      if (user && assistant) keptPairs.push({ user, assistant, startIdx: pair.startIdx });
      break;
    }
    keptPairs.push(pair);
    remaining -= cost;
  }

  keptPairs.reverse();
  const oldestKeptIndex = keptPairs.length > 0 ? keptPairs[0].startIdx : scoped.length;
  const droppedMessages = scoped
    .slice(0, oldestKeptIndex)
    .filter((m) => m && !m.id.endsWith('-ctx') && !m.id.endsWith('-warn'));

  const turns: SeedTurn[] = keptPairs.flatMap((pair) => [
    { role: 'user' as const, text: pair.user },
    { role: 'assistant' as const, text: pair.assistant },
  ]);

  return {
    turns,
    droppedCount: droppedMessages.length,
    oldestKeptIndex,
    droppedMessages,
    buildFallbackDigest: (digestChars = 460) =>
      buildFallbackTranscriptDigest(droppedMessages, digestChars),
  };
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
