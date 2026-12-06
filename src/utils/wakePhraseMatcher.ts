export interface WakeMatchResult {
  matched: boolean;
  matchedPhrase: 'hey assistant' | 'hello assistant' | null;
  trailingCommand: string;
}

const HEY_VARIANTS = [
  'hey assistant',
  'hey assistent',
  'hey assistants',
  'hey asistant',
  'a assistant',
  'a assistent',
  'hey a assistant',
  'हे असिस्टेंट',
  'हेय असिस्टेंट',
  'हे असिस्टंट',
];

const HELLO_VARIANTS = [
  'hello assistant',
  'hello assistent',
  'hello assistants',
  'hello asistant',
  'helo assistant',
  'हेलो असिस्टेंट',
  'हेल्लो असिस्टेंट',
  'हेलो असिस्टंट',
];

const OPTIONAL_FILLERS = new Set(['ok', 'okay', 'um', 'uh', 'please']);

const SLEEP_COMMANDS = new Set([
  'stop listening',
  'goodbye assistant',
  'good bye assistant',
  'bye assistant',
  'go to sleep',
  'assistant sleep',
  'stop assistant',
  'अलविदा असिस्टेंट',
  'सुनना बंद करो',
]);

const SEPARATOR_CHARS = new Set([
  ',',
  '.',
  '!',
  '?',
  ';',
  ':',
  '"',
  "'",
  '(',
  ')',
  '[',
  ']',
  '-',
  '–',
  '—',
  '।',
  '…',
]);

function isSeparatorOrPunct(ch: string): boolean {
  return /\s/.test(ch) || SEPARATOR_CHARS.has(ch);
}

const KEEP_CHAR_RE = /[\p{L}\p{N}\u0900-\u097F]/u;

function normalizeWord(word: string): string {
  let out = '';
  for (const ch of word) {
    if (KEEP_CHAR_RE.test(ch)) {
      out += ch.toLowerCase();
    }
  }
  return out;
}

interface TokenSpan {
  normalized: string;
  endExclusive: number;
}

function tokenizeWithSpans(text: string): TokenSpan[] {
  const tokens: TokenSpan[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && isSeparatorOrPunct(text[i])) {
      i++;
    }
    if (i >= text.length) break;
    const start = i;
    while (i < text.length && !isSeparatorOrPunct(text[i])) {
      i++;
    }
    const norm = normalizeWord(text.slice(start, i));
    if (norm.length > 0) {
      tokens.push({ normalized: norm, endExclusive: i });
    }
  }
  return tokens;
}

function cleanTrailingCommand(rawTail: string): string {
  let idx = 0;
  while (idx < rawTail.length && isSeparatorOrPunct(rawTail[idx])) {
    idx++;
  }
  return rawTail.slice(idx).trim();
}

export function matchWakePhrase(
  transcript: string,
  options: { wakeHeyAssistant?: boolean; wakeHelloAssistant?: boolean } = {},
): WakeMatchResult {
  const wakeHeyAssistant = options.wakeHeyAssistant ?? true;
  const wakeHelloAssistant = options.wakeHelloAssistant ?? true;
  const rawTrimmed = transcript.trim();

  if (!rawTrimmed || (!wakeHeyAssistant && !wakeHelloAssistant)) {
    return { matched: false, matchedPhrase: null, trailingCommand: '' };
  }

  const candidates: Array<{ words: string[]; canonical: 'hey assistant' | 'hello assistant' }> = [];
  if (wakeHeyAssistant) {
    for (const variant of HEY_VARIANTS) {
      candidates.push({ words: variant.split(' '), canonical: 'hey assistant' });
    }
  }
  if (wakeHelloAssistant) {
    for (const variant of HELLO_VARIANTS) {
      candidates.push({ words: variant.split(' '), canonical: 'hello assistant' });
    }
  }

  const tokens = tokenizeWithSpans(rawTrimmed);
  if (tokens.length === 0) {
    return { matched: false, matchedPhrase: null, trailingCommand: '' };
  }

  const maxStartIdx = tokens.length >= 3 && OPTIONAL_FILLERS.has(tokens[0].normalized) ? 1 : 0;

  for (let startIdx = 0; startIdx <= maxStartIdx; startIdx++) {
    const remaining = tokens.slice(startIdx);
    for (const candidate of candidates) {
      if (remaining.length < candidate.words.length) continue;
      let allEqual = true;
      for (let i = 0; i < candidate.words.length; i++) {
        if (remaining[i].normalized !== candidate.words[i]) {
          allEqual = false;
          break;
        }
      }
      if (allEqual) {
        const lastToken = remaining[candidate.words.length - 1];
        const trailingCommand = cleanTrailingCommand(rawTrimmed.slice(lastToken.endExclusive));
        return {
          matched: true,
          matchedPhrase: candidate.canonical,
          trailingCommand,
        };
      }
    }
  }

  return { matched: false, matchedPhrase: null, trailingCommand: '' };
}

export function isSleepCommand(transcript: string): boolean {
  const normalized = tokenizeWithSpans(transcript)
    .map(t => t.normalized)
    .join(' ');
  return normalized.length > 0 && SLEEP_COMMANDS.has(normalized);
}
