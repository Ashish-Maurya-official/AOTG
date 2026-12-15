import type { AgentPlugin, EvidenceSource, JsonValue, ToolContext, ToolResult } from '../../agentCore/types';
import NativeChatMemoryStorage from '../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage';

type MathToken =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
};

const MATH_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => Math.sqrt(x),
  abs: (x) => Math.abs(x),
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  ln: (x) => Math.log(x),
  log: (x, base) => (base === undefined ? Math.log10(x) : Math.log(x) / Math.log(base)),
  log10: (x) => Math.log10(x),
  log2: (x) => Math.log2(x),
  exp: (x) => Math.exp(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  pow: (a, b) => Math.pow(a, b),
};

function tokenizeMath(input: string): MathToken[] {
  const tokens: MathToken[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && i + 1 < input.length && /\d/.test(input[i + 1]))) {
      let end = i;
      while (end < input.length && /[\d.]/.test(input[end])) end++;
      if (end < input.length && (input[end] === 'e' || input[end] === 'E')) {
        let expEnd = end + 1;
        if (expEnd < input.length && (input[expEnd] === '+' || input[expEnd] === '-')) expEnd++;
        if (expEnd < input.length && /\d/.test(input[expEnd])) {
          while (expEnd < input.length && /\d/.test(input[expEnd])) expEnd++;
          end = expEnd;
        }
      }
      const num = Number(input.slice(i, end));
      if (!Number.isFinite(num)) throw new Error(`Invalid number literal near "${input.slice(i, end)}"`);
      tokens.push({ type: 'num', value: num });
      i = end;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let end = i + 1;
      while (end < input.length && /[a-zA-Z0-9_]/.test(input[end])) end++;
      tokens.push({ type: 'id', value: input.slice(i, end).toLowerCase() });
      i = end;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    if ('+-*/%^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`Unsupported character "${ch}" in expression`);
  }
  return tokens;
}

export function evaluateMathExpression(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 320) {
    throw new Error('Expression must be 1 to 320 characters.');
  }
  const tokens = tokenizeMath(trimmed);
  if (tokens.length === 0) throw new Error('Empty expression');

  let pos = 0;
  let depth = 0;

  const peek = (): MathToken | undefined => tokens[pos];
  const consume = (): MathToken => tokens[pos++];

  const parseExpression = (): number => parseAddSub();

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (true) {
      const next = peek();
      if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
        consume();
        const right = parseMulDiv();
        left = next.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parseUnary();
    while (true) {
      const next = peek();
      if (next?.type === 'op' && (next.value === '*' || next.value === '/' || next.value === '%')) {
        consume();
        const right = parseUnary();
        if ((next.value === '/' || next.value === '%') && right === 0) {
          throw new Error('Division by zero');
        }
        left = next.value === '*' ? left * right : next.value === '/' ? left / right : left % right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): number => {
    const next = peek();
    if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
      consume();
      const val = parseUnary();
      return next.value === '-' ? -val : val;
    }
    return parsePower();
  };

  const parsePower = (): number => {
    const base = parsePrimary();
    const next = peek();
    if (next?.type === 'op' && next.value === '^') {
      consume();
      const exp = parseUnary();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parsePrimary = (): number => {
    if (++depth > 64) throw new Error('Expression nesting depth exceeded');
    try {
      const next = peek();
      if (!next) throw new Error('Unexpected end of expression');
      if (next.type === 'num') {
        consume();
        return next.value;
      }
      if (next.type === 'lparen') {
        consume();
        const inner = parseExpression();
        if (peek()?.type !== 'rparen') throw new Error('Missing closing parenthesis');
        consume();
        return inner;
      }
      if (next.type === 'id') {
        consume();
        if (peek()?.type === 'lparen') {
          const fn = MATH_FUNCTIONS[next.value];
          if (!fn) throw new Error(`Unknown function "${next.value}"`);
          consume();
          const args: number[] = [];
          if (peek()?.type !== 'rparen') {
            args.push(parseExpression());
            while (peek()?.type === 'comma') {
              consume();
              args.push(parseExpression());
            }
          }
          if (peek()?.type !== 'rparen') throw new Error(`Expected ")" after arguments to ${next.value}`);
          consume();
          if (args.length === 0) throw new Error(`Function "${next.value}" requires at least 1 argument`);
          const res = fn(...args);
          if (!Number.isFinite(res)) throw new Error(`Math result out of range for ${next.value}`);
          return res;
        }
        if (Object.prototype.hasOwnProperty.call(MATH_CONSTANTS, next.value)) {
          return MATH_CONSTANTS[next.value];
        }
        throw new Error(`Unknown identifier "${next.value}"`);
      }
      throw new Error('Unexpected token in expression');
    } finally {
      depth--;
    }
  };

  const result = parseExpression();
  if (pos < tokens.length) throw new Error('Unexpected trailing tokens in expression');
  if (!Number.isFinite(result)) throw new Error('Result is not a finite number');
  return Object.is(result, -0) ? 0 : result;
}

export function sanitizeHtmlSnippet(rawHtml: string): string {
  return rawHtml
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*>/gi, '')
    .replace(/<link\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:href|src|action)\s*=\s*(['"])\s*(?:javascript:|vbscript:|data:text\/html)[\s\S]*?\1/gi, 'href="#"')
    .trim()
    .slice(0, 16000);
}

const localToolsPlugin: AgentPlugin = {
  id: 'aotg_local_tools',
  instructions:
    'Local deterministic tools are available offline: calculate for exact math, datetime for current date/time/timezone/date-diff, search_files for searching attached session documents, and render_html for clean UI/dashboard HTML snippets.',
  tools: [
    {
      name: 'calculate',
      description: 'Safely evaluate an arithmetic or scientific math expression without guessing.',
      statusLabel: 'Calculating',
      parameters: {
        type: 'object',
        properties: {
          expression: {
            type: 'string',
            description: 'Math expression such as "(1250 * 1.18) / 12" or "sqrt(144) + pow(2, 5)"',
            maxLength: 320,
          },
        },
        required: ['expression'],
        additionalProperties: false,
      },
      execute: async (input: Record<string, JsonValue>): Promise<ToolResult> => {
        const expr = String(input.expression ?? '').trim();
        try {
          const value = evaluateMathExpression(expr);
          const formatted = Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(12)));
          return {
            status: 'ok',
            content: `${expr} = ${formatted}`,
            userMessage: `Calculated ${formatted}`,
          };
        } catch (err: any) {
          return {
            status: 'unavailable',
            content: `Calculation failed for "${expr}": ${err?.message || 'invalid expression'}`,
          };
        }
      },
    },
    {
      name: 'datetime',
      description: 'Get current local/UTC date, time, timezone details, or compute time difference against an ISO target date.',
      statusLabel: 'Checking date & time',
      parameters: {
        type: 'object',
        properties: {
          timezone: {
            type: 'string',
            description: 'Optional IANA timezone, e.g. "America/New_York", "Asia/Kolkata", "UTC"',
            maxLength: 64,
          },
          targetDate: {
            type: 'string',
            description: 'Optional ISO 8601 date string to compute difference from current time',
            maxLength: 64,
          },
        },
        required: [],
        additionalProperties: false,
      },
      execute: async (input: Record<string, JsonValue>): Promise<ToolResult> => {
        const now = new Date();
        const tz = typeof input.timezone === 'string' && input.timezone.trim()
          ? input.timezone.trim()
          : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        try {
          const formatted = new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            dateStyle: 'full',
            timeStyle: 'long',
          }).format(now);
          const lines = [
            `Current time (${tz}): ${formatted}`,
            `UTC ISO: ${now.toISOString()}`,
            `Unix timestamp (ms): ${now.getTime()}`,
          ];
          if (typeof input.targetDate === 'string' && input.targetDate.trim()) {
            const target = new Date(input.targetDate.trim());
            if (Number.isNaN(target.getTime())) {
              lines.push(`Target date "${input.targetDate}" could not be parsed as ISO 8601.`);
            } else {
              const diffMs = target.getTime() - now.getTime();
              const diffHours = Number((diffMs / 3_600_000).toFixed(2));
              const diffDays = Number((diffMs / 86_400_000).toFixed(2));
              lines.push(
                `Target (${target.toISOString()}): ${diffDays} days (${diffHours} hours) ${diffMs >= 0 ? 'in the future' : 'ago'}.`,
              );
            }
          }
          return {
            status: 'ok',
            content: lines.join('\n'),
            userMessage: `Checked time in ${tz}`,
          };
        } catch {
          return {
            status: 'unavailable',
            content: `Unsupported timezone "${tz}". Current UTC ISO time is ${now.toISOString()}.`,
          };
        }
      },
    },
    {
      name: 'search_files',
      description: 'Search documents already attached or indexed in the current chat session using hybrid lexical + semantic RAG.',
      statusLabel: 'Searching attached documents',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Focused search keywords or question for the attached files',
            maxLength: 320,
          },
          maxChars: {
            type: 'integer',
            description: 'Maximum context characters to return (default 3500)',
            minimum: 400,
            maximum: 8000,
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
      execute: async (input: Record<string, JsonValue>, context: ToolContext): Promise<ToolResult> => {
        const query = String(input.query ?? '').trim();
        const sessionId = context.sessionId?.trim();
        if (!sessionId) {
          return {
            status: 'no_evidence',
            content: 'No active chat session ID was available to search attached files.',
          };
        }
        const maxChars = typeof input.maxChars === 'number' ? Math.round(input.maxChars) : 3500;
        if (typeof NativeChatMemoryStorage?.querySessionRagJson !== 'function') {
          return {
            status: 'unavailable',
            content: 'Document RAG index is unavailable in this environment.',
          };
        }
        try {
          const raw = await NativeChatMemoryStorage.querySessionRagJson(sessionId, query, maxChars, '');
          const parsed = JSON.parse(raw) as {
            contextText?: string;
            hits?: Array<{ docId?: string; sourceName?: string; fileName?: string; pageLabel?: string; chunkIndex?: number }>;
          };
          const contextText = (parsed?.contextText || '').trim();
          const hits = Array.isArray(parsed?.hits) ? parsed.hits : [];
          if (!contextText || hits.length === 0) {
            return {
              status: 'no_evidence',
              content: `No relevant sections found in attached documents for "${query}".`,
            };
          }
          const sources: EvidenceSource[] = [];
          const seen = new Set<string>();
          for (const h of hits) {
            const resolvedTitle = h.sourceName || h.fileName || 'Attached document';
            const docId = h.docId || resolvedTitle || `doc-${sources.length + 1}`;
            if (seen.has(docId)) continue;
            seen.add(docId);
            sources.push({
              id: docId,
              title: resolvedTitle,
              url: `doc://${encodeURIComponent(docId)}`,
              fetchedAt: new Date().toISOString(),
            });
          }
          return {
            status: 'ok',
            content: contextText,
            sources,
            userMessage: `Found ${hits.length} matching sections`,
          };
        } catch (err: any) {
          return {
            status: 'unavailable',
            content: `Document search failed: ${err?.message || 'unknown error'}`,
          };
        }
      },
    },
    {
      name: 'render_html',
      description: 'Validate and sanitize an interactive HTML card/table/summary so the user can preview it in the message block.',
      statusLabel: 'Preparing HTML preview',
      parameters: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Short title for the preview block',
            maxLength: 80,
          },
          html: {
            type: 'string',
            description: 'Clean HTML snippet (without <script> tags or external tracking)',
            maxLength: 16000,
          },
        },
        required: ['html'],
        additionalProperties: false,
      },
      execute: async (input: Record<string, JsonValue>): Promise<ToolResult> => {
        const sanitized = sanitizeHtmlSnippet(String(input.html ?? ''));
        if (!sanitized) {
          return {
            status: 'no_evidence',
            content: 'HTML snippet was empty after sanitization.',
          };
        }
        const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim() : 'HTML Preview';
        return {
          status: 'ok',
          content: `Sanitized HTML widget "${title}". Include this clean HTML inside a \`\`\`html code block so the user can toggle Preview directly:\n\`\`\`html\n${sanitized}\n\`\`\``,
          userMessage: `Prepared "${title}"`,
        };
      },
    },
  ],
};

export default localToolsPlugin;
