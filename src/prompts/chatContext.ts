import type { ChatMessage } from '../services/chatStorageService';
import {
  buildSessionSeedHistory,
  estimateChatTokens,
  fitChatText,
  sanitizeAssistantHistoryText,
} from './contextBuilders';
import { buildSystemPrompt, type PromptContext } from './promptRegistry';
import { packWebEvidence, type WebPassage } from './webEvidence';

const TOKEN_LIMIT = /input token ids are too long|exceeding the maximum number of tokens allowed|context (?:window|length) (?:is )?(?:full|exceeded)/i;
const LEGACY_ERROR = /^(?:Status Code:\s*\d+\.\s*Message:|Error:|Could not (?:generate a response|prepare the on-device conversation|load )|Failed to process document:|Request cancelled\.?$|Unknown generation error$|Input token ids are too long)/i;

function combineQuestions(previous: string[], current: string, budget: number): string {
  const questions = previous.filter(text => text !== current);
  if (!questions.length || budget < 32) return current;
  const prefix = 'Earlier unanswered question(s):\n';
  const suffix = '\nCurrent question: ';
  let remaining = budget - estimateChatTokens(prefix + suffix);
  const included: string[] = [];
  for (let i = questions.length - 1; i >= 0 && remaining >= 8; i--) {
    const text = fitChatText(questions[i], remaining);
    if (text) included.unshift(text);
    remaining -= estimateChatTokens(text) + 1;
  }
  return included.length ? prefix + included.join('\n') + suffix + current : current;
}

// Only the prompt changes. Keep the original messages and attachments intact for
// display, editing and regeneration. A real answer closes any pending questions.
export function prepareChatHistory(messages: ChatMessage[]) {
  const history: ChatMessage[] = [];
  let pending: string[] = [];
  let user: ChatMessage | undefined;
  // Eight recent pairs plus four older pairs for the rolling summary. Never
  // reprocess the entire stored transcript on each keystroke or follow-up.
  for (const message of messages.slice(-32)) {
    if (message.role === 'user') {
      if (user?.text.trim()) {
        const text = user.text.trim();
        if (pending[pending.length - 1] !== text) pending.push(text);
        if (pending.length > 3) pending.shift();
      }
      user = message;
      continue;
    }
    if (!user || message.id.endsWith('-warn') || message.id.endsWith('-ctx')) continue;
    const text = sanitizeAssistantHistoryText(message.text);
    if (!text || LEGACY_ERROR.test(text) ||
        message.toolActivity?.state === 'no_evidence') continue;
    const question = user.text.trim() || (user.attachment ? `[Attachment: ${user.attachment.name}]` : '');
    history.push(pending.length ? { ...user, text: combineQuestions(pending, question, 100) } : user, message);
    user = undefined;
    pending = [];
  }
  const last = user?.text.trim();
  if (last && pending[pending.length - 1] !== last) pending.push(last);
  return { history, pending: pending.slice(-3) };
}

export interface ChatTurn extends ReturnType<typeof prepareChatHistory> {
  mode: 'chat_direct' | 'chat_grounded' | 'doc_rag' | 'vision' | 'audio';
  context: PromptContext;
  question: string;
  evidence?: string;
  passages?: WebPassage[];
}

export function planChatTurn(turn: ChatTurn, limit: number, compact = false) {
  const { mode, context, question, pending, history } = turn;
  const media = mode === 'vision' ? 512 : mode === 'audio' ? 256 : 0;
  const reserve = Math.min(512, Math.floor(limit / 4)) + 48 + media;
  const base = { ...context, sessionSummary: '', prefs: { ...context.prefs, personalizationSummary: '' } };
  const required = estimateChatTokens(buildSystemPrompt(mode, base)) + estimateChatTokens(question);
  // Always keep the current question and the route's rules intact.
  let room = Math.max(0, limit - reserve - required);
  if (compact) room = Math.floor(room / 3);
  const combined = combineQuestions(pending, question, Math.floor(room / 2));
  room -= estimateChatTokens(combined) - estimateChatTokens(question);
  let prompt = combined;
  const web = turn.passages && packWebEvidence(turn.passages, question, Math.floor((room - 10) * 0.7));
  if (web) {
    if (!web.text) throw new Error('There’s too little room for sources. Try a shorter question or a larger context.');
    prompt = `Evidence:\n${web.text}\nQuestion: ${combined}`;
    room = Math.max(0, room - estimateChatTokens(prompt) + estimateChatTokens(combined));
  } else if (turn.evidence) {
    const evidence = fitChatText(turn.evidence, Math.max(24, Math.floor(room * 0.6)));
    prompt = `${evidence}\n\nUser Question: ${combined}`;
    room = Math.max(0, room - estimateChatTokens(prompt) + estimateChatTokens(combined));
  }
  const personalizationSummary = fitChatText(context.prefs?.personalizationSummary || '', room / 4);
  room -= estimateChatTokens(personalizationSummary);
  const seed = buildSessionSeedHistory(history, {
    maxHistoryTokens: Math.min(1600, Math.floor(limit * 0.35), room),
    maxPairs: compact ? 1 : 8,
  });
  for (const turnMessage of seed.turns) room -= estimateChatTokens(turnMessage.text) + 8;
  const summary = context.sessionSummary || (seed.droppedCount && room > 10 ? seed.buildFallbackDigest() : '');
  const systemInstruction = buildSystemPrompt(mode, {
    ...context,
    prefs: { ...context.prefs, personalizationSummary },
    sessionSummary: fitChatText(summary, room - 10),
  });
  return { seed, prompt, systemInstruction, reserve, sources: web?.sources };
}

// Tokenizers and media costs vary. Retry once on a fresh conversation, only
// before output starts. The actual native limit can be below the configured cap.
export async function withContextRetry<T>(
  limit: number,
  run: (maxTokens: number, compact: boolean) => Promise<T>,
  canRetry: () => boolean,
): Promise<T> {
  try {
    return await run(limit, false);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!TOKEN_LIMIT.test(message) || !canRetry()) throw error;
    const reported = Number(message.match(/>=\s*(\d+)/)?.[1]);
    try {
      return await run(reported > 0 ? Math.min(limit, reported) : limit, true);
    } catch (retryError) {
      if (!TOKEN_LIMIT.test(String(retryError))) throw retryError;
      throw new Error('This message exceeds the model’s context. Shorten it or choose a larger-context model. Your chat is saved.');
    }
  }
}
