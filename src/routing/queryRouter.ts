import { extractSourceHost, mergeUniqueSources } from '../agentCore/sourceFooter';
import type { EvidenceSource, ToolResult } from '../agentCore/types';
import { publicHttpsUrl } from '../plugins/web';
import {
  areAllDiscoveryEnginesCoolingDown,
  BROAD_TERMS,
  QUERY_FILLER,
  topicTerms,
  words,
} from '../plugins/web/searchDiscovery';
import {
  extractLastTwoChats,
  formatCurrentTimestamp,
  stripThinkingTags,
} from '../prompts/contextBuilders';
import {
  buildRelatedSearchQueriesPrompts,
  buildRouterPrompts,
  buildSearchSufficiencyPrompts,
} from '../prompts/promptRegistry';
import type { ChatMessage } from '../services/chatStorageService';
import LLMService from '../services/llmService';

export type RouteKind =
  | 'vision'
  | 'audio'
  | 'doc_rag'
  | 'direct'
  | 'search'
  | 'read'
  | 'recall'
  | 'clarify';

export interface RouteDecision {
  route: RouteKind;
  query: string;
  subject: string;
  url: string;
  relatedQueries?: string[];
  resolvedQuestion?: string;
  clarifyPrompt?: string;
  stage: 'stage0' | 'stage1_llm' | 'stage1_fallback';
}

export interface RouteInput {
  query: string;
  messages: ChatMessage[];
  excludeMessageId?: string;
  toolsEnabled: boolean;
  canUseTools?: boolean;
  deepResearch?: boolean;
  hasIndexedSessionDocs?: boolean;
  hasImage?: boolean;
  hasAudio?: boolean;
  hasDocument?: boolean;
  timestamp?: string;
  signal?: AbortSignal;
}

const URL_RE = /https:\/\/[^\s<>"')\]}]+/i;
const GREETING_RE =
  /^(?:hi|hello|hey|yo|sup|good morning|good afternoon|good evening|thanks|thank you|thx|ty|ok|okay|okay cool|cool|great|nice|bye|goodbye|namaste|नमस्ते|धन्यवाद)(?:\s+(?:there|bro|bot|ai|assistant|sir|friend|ji))?$/iu;
const RECALL_MARKER_RE = /\b(?:saved|offline|bookmark(?:ed)?|my sources|saved pages?)\b/i;
const LIVE_FACT_MARKER_RE =
  /\b(?:202[5-9]|203\d|today|tomorrow|latest|newest version|current|currently|recent|recently|yesterday|this week|this month|this year|weather|rain alert|rainfall|humidity|cyclone watch|flood level|snowfall|forecast|temperature|aqi|air quality|news|headlines|price|cost per kwh|rate|stock|nifty|sensex|bitcoin|ethereum|solana|stock price|market cap|score|scorecard|match|last match|last event|who won|winner|winners|champion|standings|rankings?|president|prime minister|chief justice|governor|pm|ceo|version|release date|changelog|beta|rollout|next season|tax slabs?|slabs?|gdp|repo rate|inflation|cpi|visa|subsidy|toll|fare|metro|ticket|tatkal|fastag|nhai|npci|upi|yatra|start date|updated penalty|specs|specifications|battery life|camera|charging|charge from|oscar|oscars|grammy|emmy|bafta|box office|clinical trial|phase 3|nobel|solar eclipse|launch window|reach orbit|take effect|when did|who is|what happened)\b|\b(?:who|what|which|where|is|are|does|do|did|how|can|leads?)\b.*\bnow\b|\b(?:launch(?:ed)?|released?|open|effective|approved)\b.*\byet\b|\bright now\b|\b(?:usd|eur|gbp|jpy|inr|cad|aud)\s+(?:to|in)\s+(?:usd|eur|gbp|jpy|inr|cad|aud)\b|\b(?:rtx\s*\d{4}|pixel\s*\d+|iphone\s*\d+|galaxy\s*s\d+|android\s*\d+|ios\s*\d+)\b|आज|ताजा|नवीनतम|वर्तमान|मौसम|समाचार|कीमत|भाव|दर|अपडेट|रैंकिंग|चेतावनी|फीस|बर्फबारी|किराया|किस्त|खोज|नियम|वर्जन|अंतिम तिथि|कौन हैं?|(?:^|\s)कब(?=\s|$)|\b(?:aaj|mausam|taaza|taja|bharat|sona|chandi|kiraya|bhav|vartaman|pradhanmantri|rupaya)\b/iu;

const NOISY_QUERY_REPLACEMENTS: Record<string, string> = {
  wheather: 'weather',
  wether: 'weather',
  weathr: 'weather',
  tdy: 'today',
  tday: 'today',
  curnt: 'current',
  crnt: 'current',
  vartaman: 'current',
  hu: 'who',
  wht: 'what',
  whn: 'when',
  bharat: 'India',
  pradhanmantri: 'prime minister',
  nfty: 'nifty',
  sensx: 'sensex',
  forcast: 'forecast',
  stok: 'stock',
  prc: 'price',
  tatkl: 'tatkal',
  fastg: 'fastag',
  evnt: 'event',
  alrt: 'alert',
  vacine: 'vaccine',
  dengi: 'dengue',
  btcoin: 'bitcoin',
  prce: 'price',
  pric: 'price',
  rte: 'rate',
  ltest: 'latest',
  vrsion: 'version',
  versn: 'version',
  relase: 'release',
  relesing: 'release',
  relese: 'release',
  exchnge: 'exchange',
  rite: 'right',
  nw: 'now',
  scor: 'score',
  crickt: 'cricket',
  cmpare: 'compare',
  tikcet: 'ticket',
  tickt: 'ticket',
  rls: 'release',
  dte: 'date',
  chck: 'check',
  chk: 'check',
  cn: 'can',
  u: 'you',
  tel: 'tell',
  aaj: 'today',
  abhi: 'now',
  taaza: 'latest',
  taja: 'latest',
  mausam: 'weather',
  barish: 'rain',
  sona: 'gold',
  chandi: 'silver',
  kiraya: 'fare',
  agla: 'next',
  nayi: 'new',
  naya: 'new',
  kaun: 'who',
  kab: 'when',
  kitna: 'how much',
  kitne: 'how much',
  kaisa: 'how',
  bhav: 'price',
  rupaya: 'INR rupee',
  sarkar: 'government',
  mein: 'in',
  plz: 'please',
  pls: 'please',
  aayega: 'release date',
  hoga: '',
  hai: '',
  hain: '',
  kya: '',
  ka: '',
  ki: '',
  ke: '',
  aur: '',
  par: 'on',
  batao: '',
  bataiye: '',
};

const AMBIGUOUS_BARE_LOOKUP_RE =
  /^(?:weather|temp|temperature|aqi|price|rate|share price|score|news|schedule|ranking|status|result|results|release date|latest update|opening time|closing time|current temperature)\??$/i;
const AMBIGUOUS_UNDERSPECIFIED_RE =
  /^(?:who won|did they win|when does it start|did it rain(?: yesterday)?|is it open today|how much is the ticket|what is the rate today|what are the tax rules|is the train on time|who is the ceo|which version is latest|is visa required|how fast does it charge|what is the battery life|compare both of them|what happened there|check the status|find that update|any new results|tell me the flight status|when is the holiday|what is the closing time)\??$/i;
const CODE_MATH_CREATIVE_RE =
  /^\s*(?:write\s+(?:a|an)\s+(?:c\+\+|cpp|python|java|rust|typescript|javascript|bash|sql|regex|polite|short|haiku|poem|motivational|clean\s+json)|implement\b|solve\b|calculate\b|compute\b|convert\b|proofread\b|translate\b|differentiate\b|explain\s+(?:the\s+time\s+complexity|difference\s+between|what\s+a|how\s+https|how\s+a|big-o|stack\s+vs|rest\s+vs|cap\s+theorem|acid|polymorphism|dependency|recursion|tail\s+call|virtual\s+dom|photosynthesis)|fix\s+the\s+bug|draft\s+\d+)/i;
const STRICT_NON_LIVE_TASK_RE =
  /^\s*(?:translate\b.+\binto\b|proofread\b|fix\s+the\s+bug\b|write\s+(?:a|an)\s+(?:c\+\+|cpp|python|java|rust|typescript|javascript|bash|sql|regex|haiku|poem|polite|motivational|clean\s+json)\b|solve\s+the\s+quadratic\b|implement\b)/i;
const SUFFICIENCY_META_TERMS = new Set([
  'report',
  'reports',
  'announcement',
  'announcements',
  'update',
  'updates',
  'detail',
  'details',
  'overview',
  'guide',
  'summary',
  'status',
  'comparison',
]);

function normalizeNoisyQueryForSearch(text: string): string {
  const replaced = text
    .trim()
    .replace(/\b[a-z]+\b/gi, tok => {
      const mapped = NOISY_QUERY_REPLACEMENTS[tok.toLowerCase()];
      return mapped !== undefined ? mapped : tok;
    })
    .replace(/\bplease\s+tell$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return replaced || text.trim();
}

function resolveClarifyPromptForBareQuery(query: string): string {
  const lower = query.toLowerCase();
  if (/weather|temp|aqi|rain/.test(lower)) {
    return 'Which city or location would you like the weather or AQI for?';
  }
  if (/price|rate|ticket|charge|tax|share/.test(lower)) {
    return 'Which specific item, service, or region do you want pricing or rules for?';
  }
  if (/won|score|ranking|match/.test(lower)) {
    return 'Which sport, team, tournament, or match are you asking about?';
  }
  return 'Could you specify the city, product, person, or event you want checked?';
}

function isCodeMathOrCreativeQuery(query: string): boolean {
  if (STRICT_NON_LIVE_TASK_RE.test(query)) return true;
  return CODE_MATH_CREATIVE_RE.test(query) && !/\b(?:today|latest|current|202[5-9]|price|rate|aqi|weather|score|winners?)\b/i.test(query);
}

/**
 * Extracts separate search subjects for "A vs B" comparisons so discovery fetches both sides.
 */
export function extractComparisonPair(
  query: string
): { left: string; right: string; facet: string } | null {
  const match = query
    .replace(/^\s*compare\s+(?:exact\s+)?/i, '')
    .trim()
    .match(/^(.{2,60}?)\s+(?:vs\.?|versus)\s+(.{2,70})$/i);
  if (!match) return null;
  let left = match[1].trim();
  let rightRaw = match[2].trim();
  let prefixAspect = '';

  const forSplit = left.match(/^(.+?)\s+(?:for|of|between)\s+(.+)$/i);
  if (forSplit && forSplit[2].trim().length >= 3) {
    prefixAspect = forSplit[1].trim();
    left = forSplit[2].trim();
  }

  const facetMatch = rightRaw.match(
    /^(.+?)\s+(battery(?:\s+life)?(?:\s+and\s+cameras?)?|cameras?|specs?|specifications?|benchmarks?|pricing|price|range|charging|dates?|comparison|display|speed.*)$/i
  );
  let right = rightRaw;
  let suffixAspect = '';
  if (facetMatch && facetMatch[1].trim().length >= 3) {
    right = facetMatch[1].trim();
    suffixAspect = facetMatch[2].trim();
  }
  const facet = [prefixAspect, suffixAspect].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  if (left.length < 2 || right.length < 2) return null;
  return { left, right, facet };
}

function isComparisonOrMultipartQuestion(query: string): boolean {
  if (extractComparisonPair(query)) return true;
  if (/\b(?:vs\.?|versus|compare|comparison|difference between|reconcile)\b/i.test(query)) return true;
  return (query.match(/\?/g)?.length ?? 0) >= 2;
}

const FOLLOWUP_BOILERPLATE_TERMS = new Set([
  'recent',
  'latest',
  'today',
  'tell',
  'about',
  'describe',
  'explain',
  'compare',
  'mention',
  'summarize',
  'know',
  'more',
  'please',
  'clarify',
  'information',
  'since',
  'access',
  'publicly',
  'available',
  'knowledge',
  'announcement',
  'announcements',
  'source',
  'sources',
  'based',
  'refers',
  'generally',
  'typically',
  'offers',
  'focuses',
  'features',
  'popular',
  'famous',
  'known',
  'located',
  'assistant',
  'research',
  'deployment',
  'organization',
  'company',
  'entity',
  'specify',
  'cannot',
]);

const NON_ENTITY_CAPITALIZED = new Set([
  'Tell',
  'What',
  'Who',
  'When',
  'Where',
  'Which',
  'Why',
  'How',
  'Does',
  'Do',
  'Did',
  'Is',
  'Are',
  'Can',
  'Could',
  'Compare',
  'Explain',
  'Describe',
  'Mention',
  'Summarize',
  'List',
  'Plan',
  'Yes',
  'No',
  'The',
  'This',
  'That',
  'First',
  'Second',
  'Since',
  'As',
  'However',
  'Generally',
  'For',
  'In',
  'On',
]);

const PRONOUN_OR_REF_RE =
  /\b(?:it|its|they|them|their|that|there|this|these|those|he|she|him|his|her|former|latter|second\s+one|first\s+one)\b/i;
const COUNTER_QUESTION_PREFIX_RE =
  /^(?:(?:what|how)\s+about|what\s+of|instead(?:\s+(?:check|compare|use))?|what\s+changed|and(?:\s+(?:what|how|when|where|who|which|in|for))?)\b/i;
const COUNTER_FACET_ONLY_RE =
  /^(?:weather|aqi|air\s+quality|temp|temperature|rain|battery(?:\s+life)?|camera|cameras|charging|specs|specifications|price|cost|cost\s+in\s+india|price\s+in\s+india|share\s+price|ceo|leader|leadership|revenue|profit|release\s+date|changelog|breaking\s+changes|tomorrow|today|next\s+week|this\s+year|202\d|in\s+india|why|when|how\s+much)\??$/i;

function extractNamedEntitiesFromText(text: string): string[] {
  const cleaned = text.replace(/[?!.,;:()[\]{}"']/g, ' ');
  const matches =
    cleaned.match(
      /\b[A-Z0-9][A-Za-z0-9.+-]*(?:\s+(?:(?:of|and|for|the|Part|AI|Pro|Max|Ultra|Ti|XL|Prime|Series)\s+)?[A-Z0-9][A-Za-z0-9.+-]*){0,3}\b/g
    ) ?? [];
  const results: string[] = [];
  const seen = new Set<string>();

  for (const raw of matches) {
    const tokens = raw.trim().split(/\s+/);
    while (tokens.length > 0 && NON_ENTITY_CAPITALIZED.has(tokens[0])) {
      tokens.shift();
    }
    const candidate = tokens.join(' ').trim();
    if (!candidate || candidate.length < 2) continue;
    if (/^\d+$/.test(candidate)) continue;
    const lowerToks = words(candidate);
    if (!lowerToks.length || lowerToks.every(t => FOLLOWUP_BOILERPLATE_TERMS.has(t) || QUERY_FILLER.has(t))) {
      continue;
    }
    const key = candidate.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      results.push(candidate);
    }
  }
  return results;
}

function extractHistoryAnchorContext(
  messages: ChatMessage[],
  currentQuery: string
): { entity: string; priorTopic: string } {
  const recentWindow = messages.filter(m => m?.text?.trim()).slice(-6);
  if (!recentWindow.length) return { entity: '', priorTopic: '' };

  const ordinalSecond = /\b(?:second|2nd|latter)\b/i.test(currentQuery);
  const ordinalFirst = /\b(?:first|1st|former)\b/i.test(currentQuery);
  let entity = '';

  const prioritizeRoleOrder = [
    ...recentWindow.filter(m => m.role === 'user').reverse(),
    ...recentWindow.filter(m => m.role === 'assistant').reverse(),
  ];

  for (const msg of prioritizeRoleOrder) {
    const named = extractNamedEntitiesFromText(msg.text);
    if (named.length >= 2 && (ordinalSecond || ordinalFirst)) {
      entity = ordinalSecond ? named[1] : named[0];
      break;
    }
    if (named.length > 0) {
      entity = named[0];
      break;
    }
  }

  if (!entity) {
    for (let i = recentWindow.length - 1; i >= 0; i -= 1) {
      const candidateTerms = topicTerms(recentWindow[i].text).filter(
        tok => tok.length >= 3 && !BROAD_TERMS.has(tok) && !FOLLOWUP_BOILERPLATE_TERMS.has(tok)
      );
      if (candidateTerms.length > 0) {
        entity = candidateTerms.slice(0, 3).join(' ');
        break;
      }
    }
  }

  let priorTopic = '';
  const entityWordSet = new Set(words(entity));
  const lastUser = [...recentWindow].reverse().find(m => m.role === 'user');
  if (lastUser?.text) {
    const topicToks = words(normalizeNoisyQueryForSearch(lastUser.text)).filter(
      tok =>
        tok.length >= 2 &&
        !QUERY_FILLER.has(tok) &&
        !FOLLOWUP_BOILERPLATE_TERMS.has(tok) &&
        !entityWordSet.has(tok)
    );
    priorTopic = topicToks.slice(0, 3).join(' ');
  }

  return { entity: sanitizeSearchSubject(entity) || entity, priorTopic };
}

function refineSearchPhrase(query: string): string {
  let out = normalizeNoisyQueryForSearch(query);
  if (!/\bceo\b/i.test(out)) {
    out = out.replace(/\b(?:who\s+)?leads?\b/gi, 'current CEO leadership');
  }
  out = out
    .replace(/\breplacing\s+(?:him|her|them)\b/gi, 'new current CEO successor')
    .replace(/\btake office\b/gi, 'assumed office term start date')
    .replace(/\bhow fast can (.+?) charge from 0 to 100\b/gi, '$1 charging speed 0 to 100 test')
    .replace(/\b(?:does|how much does)\s+(.+?)\s+cost\s+in\s+([a-z]+)\b/gi, '$1 price in $2')
    .replace(/\binflation print\b/gi, 'CPI inflation rate')
    .replace(/\bbreaking changes\b/gi, 'release notes breaking changes');
  return out.replace(/\s+/g, ' ').trim();
}

function hasResolvedEntityOverlap(text: string, entity: string): boolean {
  const entityToks = words(entity).filter(t => t.length >= 2 && !QUERY_FILLER.has(t));
  if (!entityToks.length) return true;
  const textToks = new Set(words(text));
  return entityToks.some(t => textToks.has(t));
}

function isEllipticalOrCounterQuestion(query: string, messages: ChatMessage[]): boolean {
  if (!messages.some(m => m?.text?.trim())) return false;
  const clean = normalizeNoisyQueryForSearch(query);
  if (PRONOUN_OR_REF_RE.test(clean)) return true;
  if (COUNTER_QUESTION_PREFIX_RE.test(clean) || COUNTER_FACET_ONLY_RE.test(clean)) return true;
  const toks = words(clean);
  return clean.includes('?') && toks.length > 0 && toks.length <= 7 && extractNamedEntitiesFromText(clean).length === 0;
}

function resolveFollowupContext(
  query: string,
  messages: ChatMessage[]
): { resolvedQuestion: string; searchKeywords: string; anchorEntity: string } {
  const clean = normalizeNoisyQueryForSearch(query);
  const refined = refineSearchPhrase(clean);
  if (!messages.length) {
    return {
      resolvedQuestion: clean,
      searchKeywords: sanitizeSearchQuery(refined, clean),
      anchorEntity: '',
    };
  }

  const { entity, priorTopic } = extractHistoryAnchorContext(messages, clean);
  if (!entity) {
    return {
      resolvedQuestion: clean,
      searchKeywords: sanitizeSearchQuery(refined, clean),
      anchorEntity: '',
    };
  }

  let resolvedQuestion = clean;
  let searchDraft = refined;
  let resolvedEntity = entity;

  if (PRONOUN_OR_REF_RE.test(clean)) {
    const nounRefRe =
      /\b(?:that|this)\s+(?:tax\s+)?(?:scheme|bridge|airport|train|league|spacecraft|event|law|rule|regime|series|country|city|team|drug|browser|company|model)\b|\b(?:the\s+)?(?:first|1st|second|2nd)\s+one\b|\b(?:it|its|they|them|their|that|there|this|these|those|he|she|him|his|her|former|latter)\b/gi;
    resolvedQuestion = clean.replace(nounRefRe, entity).replace(/\s+/g, ' ').trim();
    searchDraft = refineSearchPhrase(resolvedQuestion);
  } else if (COUNTER_QUESTION_PREFIX_RE.test(clean) || COUNTER_FACET_ONLY_RE.test(clean)) {
    const tail = clean.replace(COUNTER_QUESTION_PREFIX_RE, '').replace(/^\s*(?:is|are|does|did)\s+/i, '').trim();
    const tailClean = tail.replace(/[?!.,]+$/, '').trim();
    const tailEntities = extractNamedEntitiesFromText(tailClean);
    if (!tailClean || COUNTER_FACET_ONLY_RE.test(tailClean) || tailEntities.length === 0) {
      resolvedQuestion = `${entity} ${tail || clean}`.replace(/\s+/g, ' ').trim();
      searchDraft = refineSearchPhrase(resolvedQuestion);
    } else if (priorTopic) {
      const replacementEntity = tailEntities[0] || tailClean;
      resolvedEntity = replacementEntity;
      resolvedQuestion = `${replacementEntity} ${priorTopic}`.replace(/\s+/g, ' ').trim();
      searchDraft = refineSearchPhrase(resolvedQuestion);
    }
  } else if (isEllipticalOrCounterQuestion(clean, messages) && !hasResolvedEntityOverlap(clean, entity)) {
    resolvedQuestion = `${entity} ${clean}`.replace(/\s+/g, ' ').trim();
    searchDraft = `${entity} ${refined}`.replace(/\s+/g, ' ').trim();
  }

  return {
    resolvedQuestion,
    searchKeywords: sanitizeSearchQuery(searchDraft, `${resolvedEntity} ${clean}`),
    anchorEntity: resolvedEntity,
  };
}

export function needsLiveWebSearch(query: string): boolean {
  return LIVE_FACT_MARKER_RE.test(normalizeNoisyQueryForSearch(query));
}

const LEADING_FILLER_RE =
  /^(?:hi|hello|hey|can you|could you|would you|will you|please|pls|kindly|tell me(?: about)?|find out(?: about)?|search(?: the web)?(?: for)?|look up|check(?: for)?|give me|show me|what is(?: the)?|whats|what's|what are(?: the)?|who is(?: the)?|whos|who's|where is(?: the)?|when is(?: the)?|when did|how is(?: the)?|how to|the)\s+/i;

export const MIN_SUFFICIENT_EVIDENCE_CHARS = 280;

export function sanitizeSearchQuery(rawQuery: string, fallbackQuery = ''): string {
  const cleanText = (text: string): string => {
    let value = text.replace(/\s+/g, ' ').trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).trim();
    }
    const siteMatch = value.match(/(?:^|\s)(site:[\w.-]+)(?=\s|$)/i);
    const siteToken = siteMatch?.[1] ?? '';
    if (siteMatch) {
      value = value.replace(siteMatch[0], ' ').replace(/\s+/g, ' ').trim();
    }

    value = normalizeNoisyQueryForSearch(value.replace(/[?!.,;:।]+$/g, '').trim());
    let stripped = value;
    for (let i = 0; i < 6; i += 1) {
      const next = stripped.replace(LEADING_FILLER_RE, '').trim();
      if (next === stripped) break;
      const content = words(next).filter(w => !QUERY_FILLER.has(w));
      if (content.length > 0) {
        stripped = next;
      } else {
        break;
      }
    }
    stripped = stripped.replace(/[?!.,;:।]+$/g, '').replace(/\s+/g, ' ').trim();
    const base = stripped || value;
    const withSite = siteToken && !/(?:^|\s)site:/i.test(base) ? `${base} ${siteToken}`.trim() : base;
    return withSite.slice(0, 180).trim();
  };

  const primary = cleanText(rawQuery);
  if (primary) return primary;
  return fallbackQuery ? cleanText(fallbackQuery) : '';
}

const GENERIC_SUBJECT_FACET_SET = new Set([
  'ceo', 'leader', 'leaders', 'leadership', 'executive', 'president', 'governor', 'director',
  'battery', 'camera', 'cameras', 'charging', 'specs', 'specifications', 'speed', 'performance',
  'temperature', 'temp', 'aqi', 'humidity', 'rain', 'weather', 'forecast',
  'revenue', 'profit', 'mcap', 'capitalization', 'inflation', 'cpi', 'gdp', 'repo', 'rate',
  'price', 'share', 'cost', 'fare', 'toll', 'fee', 'slabs', 'deductions', 'rules',
  'version', 'changelog', 'release', 'date', 'dates', 'update', 'updates', 'notes', 'schedule',
]);

function isGenericFacetOnlySubject(subject: string): boolean {
  const toks = words(subject).filter(t => !QUERY_FILLER.has(t));
  return !toks.length || toks.every(t => BROAD_TERMS.has(t) || GENERIC_SUBJECT_FACET_SET.has(t));
}

export function sanitizeSearchSubject(rawSubject: string): string {
  const cleanedTokens = rawSubject
    .trim()
    .split(/\s+/)
    .map(tok => tok.replace(/^["'([]+|[?!"').\],;:]+$/g, '').trim())
    .filter(tok => tok.length > 0 && !QUERY_FILLER.has(tok.toLowerCase()));

  if (!cleanedTokens.length) return '';
  if (cleanedTokens.length <= 2) {
    return cleanedTokens.join(' ').slice(0, 90);
  }
  const coreTokens = cleanedTokens.filter((tok, idx) => {
    if (!BROAD_TERMS.has(tok.toLowerCase())) return true;
    // Keep capitalized proper-noun prefixes like "New Delhi" or "New York".
    const nextTok = cleanedTokens[idx + 1];
    return /^New$/.test(tok) && !!nextTok && /^[A-Z]/.test(nextTok);
  });
  const selected = coreTokens.length > 0 ? coreTokens : cleanedTokens;
  return selected.slice(0, 3).join(' ').slice(0, 90);
}

export function extractHttpsUrl(text: string): string | null {
  const match = text.match(URL_RE);
  if (!match) return null;
  const cleaned = match[0].replace(/[.,;:!?]+$/, '');
  try {
    return publicHttpsUrl(cleaned);
  } catch {
    return null;
  }
}

export function tryFastRoute(input: RouteInput): RouteDecision | null {
  const query = input.query.trim();
  if (input.hasImage) {
    return { route: 'vision', query, subject: '', url: '', stage: 'stage0' };
  }
  if (input.hasAudio) {
    return { route: 'audio', query, subject: '', url: '', stage: 'stage0' };
  }
  if (input.hasDocument) {
    return { route: 'doc_rag', query, subject: '', url: '', stage: 'stage0' };
  }
  if (
    input.hasIndexedSessionDocs &&
    /\b(?:document|pdf|file|attached|uploaded|page\s*\d+|section\s*\d+|clause|table\s+in|report|resume|invoice|contract|these\s+files|from\s+the\s+file|in\s+the\s+file)\b/i.test(query)
  ) {
    return { route: 'doc_rag', query, subject: '', url: '', stage: 'stage0' };
  }
  if (!input.toolsEnabled) {
    return { route: 'direct', query, subject: '', url: '', stage: 'stage0' };
  }
  const explicitUrl = extractHttpsUrl(query);
  if (explicitUrl) {
    return { route: 'read', query, subject: '', url: explicitUrl, stage: 'stage0' };
  }
  const normalized = query
    .replace(/[!.,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (input.deepResearch && normalized) {
    return finalizeSearchDecision(
      {
        route: 'search',
        query: sanitizeSearchQuery(normalized, normalized),
        subject: '',
        url: '',
        stage: 'stage0',
      },
      query,
      input.messages,
      input.timestamp,
    );
  }
  const wordCount = normalized ? normalized.split(' ').length : 0;
  if (wordCount > 0 && wordCount <= 3 && !query.includes('?') && GREETING_RE.test(normalized)) {
    return { route: 'direct', query, subject: '', url: '', stage: 'stage0' };
  }
  const hasPriorHistory = input.messages.some(m => m?.text?.trim());
  if (!hasPriorHistory && (AMBIGUOUS_BARE_LOOKUP_RE.test(normalized) || AMBIGUOUS_UNDERSPECIFIED_RE.test(normalized))) {
    return {
      route: 'clarify',
      query,
      subject: '',
      url: '',
      clarifyPrompt: resolveClarifyPromptForBareQuery(query),
      stage: 'stage0',
    };
  }
  return null;
}

export function lexicalRouteFallback(query: string, messages: ChatMessage[] = []): RouteDecision {
  const trimmed = query.trim();
  const url = extractHttpsUrl(trimmed);
  if (url) {
    return { route: 'read', query: trimmed, subject: '', url, stage: 'stage1_fallback' };
  }
  if (RECALL_MARKER_RE.test(trimmed)) {
    return { route: 'recall', query: trimmed, subject: '', url: '', stage: 'stage1_fallback' };
  }
  const normalized = normalizeNoisyQueryForSearch(trimmed);
  if (
    !isCodeMathOrCreativeQuery(trimmed) &&
    (LIVE_FACT_MARKER_RE.test(normalized) || isEllipticalOrCounterQuestion(trimmed, messages))
  ) {
    const ctx = resolveFollowupContext(trimmed, messages);
    const subject = sanitizeSearchSubject(ctx.anchorEntity);
    return finalizeSearchDecision(
      {
        route: 'search',
        query: ctx.searchKeywords,
        subject,
        url: '',
        ...(ctx.resolvedQuestion !== trimmed ? { resolvedQuestion: ctx.resolvedQuestion } : {}),
        stage: 'stage1_fallback',
      },
      trimmed,
      messages
    );
  }
  return { route: 'direct', query: trimmed, subject: '', url: '', stage: 'stage1_fallback' };
}

export function parseRouterJsonResponse(
  raw: string,
  originalQuery: string
): RouteDecision | null {
  let cleaned = stripThinkingTags(raw).trim();
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3);
  }
  cleaned = cleaned.trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;

  let parsed: Record<string, unknown>;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    parsed = obj as Record<string, unknown>;
  } catch {
    return null;
  }

  const r = typeof parsed.r === 'string' ? parsed.r.trim().toLowerCase() : '';
  const q = typeof parsed.q === 'string' ? parsed.q.trim() : '';
  const s = typeof parsed.s === 'string' ? sanitizeSearchSubject(parsed.s) : '';
  const rawUrl = typeof parsed.url === 'string' ? parsed.url.trim() : '';
  const parseRelatedArray = (mainQuery: string): string[] => {
    if (!Array.isArray(parsed.related)) return [];
    const seen = new Set<string>(mainQuery ? [mainQuery.toLowerCase()] : []);
    const out: string[] = [];
    for (const item of parsed.related) {
      if (typeof item !== 'string') continue;
      const cleanedItem = sanitizeSearchQuery(item);
      const key = cleanedItem.toLowerCase();
      if (!cleanedItem || cleanedItem.length < 2 || seen.has(key)) continue;
      seen.add(key);
      out.push(cleanedItem);
      if (out.length >= 3) break;
    }
    return out;
  };

  switch (r) {
    case 'direct':
      return { route: 'direct', query: originalQuery.trim(), subject: '', url: '', stage: 'stage1_llm' };
    case 'search': {
      const cleanQ = sanitizeSearchQuery(q || originalQuery, originalQuery);
      const relatedQueries = parseRelatedArray(cleanQ);
      return {
        route: 'search',
        query: cleanQ,
        subject: s,
        url: '',
        ...(relatedQueries.length ? { relatedQueries } : {}),
        stage: 'stage1_llm',
      };
    }
    case 'recall':
      return {
        route: 'recall',
        query: q || originalQuery.trim(),
        subject: s,
        url: '',
        stage: 'stage1_llm',
      };
    case 'clarify':
      return {
        route: 'clarify',
        query: originalQuery.trim(),
        subject: s,
        url: '',
        clarifyPrompt: q || 'Could you share the specific subject, place, or detail you want?',
        stage: 'stage1_llm',
      };
    case 'read': {
      const candidateUrl = rawUrl ? extractHttpsUrl(rawUrl) : null;
      const validUrl = candidateUrl ?? extractHttpsUrl(originalQuery);
      if (validUrl) {
        return {
          route: 'read',
          query: originalQuery.trim(),
          subject: s,
          url: validUrl,
          stage: 'stage1_llm',
        };
      }
      const cleanQ = sanitizeSearchQuery(q || originalQuery, originalQuery);
      const relatedQueries = parseRelatedArray(cleanQ);
      return {
        route: 'search',
        query: cleanQ,
        subject: s,
        url: '',
        ...(relatedQueries.length ? { relatedQueries } : {}),
        stage: 'stage1_llm',
      };
    }
    default:
      return null;
  }
}

function finalizeSearchDecision(
  decision: RouteDecision,
  originalQuery: string,
  messages: ChatMessage[],
  timestamp?: string
): RouteDecision {
  const normalizedOriginal = normalizeNoisyQueryForSearch(originalQuery);
  const ctx = resolveFollowupContext(originalQuery, messages);
  let query = sanitizeSearchQuery(refineSearchPhrase(decision.query || ctx.searchKeywords), ctx.searchKeywords);
  let subject = sanitizeSearchSubject(decision.subject || '');
  if (isGenericFacetOnlySubject(subject)) {
    subject = '';
  }

  if (messages.length > 0 && PRONOUN_OR_REF_RE.test(query)) {
    query = resolveFollowupContext(query, messages).searchKeywords || ctx.searchKeywords;
  }
  if (messages.length > 0 && isEllipticalOrCounterQuestion(originalQuery, messages)) {
    const targetEntity = subject || ctx.anchorEntity;
    if (targetEntity && !hasResolvedEntityOverlap(query, targetEntity)) {
      query = sanitizeSearchQuery(`${targetEntity} ${query}`, ctx.searchKeywords);
    }
    if (!subject && targetEntity) {
      subject = sanitizeSearchSubject(targetEntity) || targetEntity;
    }
  }
  if (!subject && ctx.anchorEntity && hasResolvedEntityOverlap(query, ctx.anchorEntity)) {
    subject = sanitizeSearchSubject(ctx.anchorEntity);
  }

  let relatedQueries = [...(decision.relatedQueries ?? [])];
  const pair = extractComparisonPair(normalizedOriginal);
  if (pair) {
    const pairQueries = [
      `${pair.left}${pair.facet ? ` ${pair.facet}` : ''}`.trim(),
      `${pair.right}${pair.facet ? ` ${pair.facet}` : ''}`.trim(),
    ];
    relatedQueries = [...pairQueries, ...relatedQueries];
    subject = '';
  }

  const filled = fillRelatedQueriesToCount(
    [query, ...relatedQueries],
    query,
    subject || undefined,
    5,
    timestamp
  )
    .slice(1, 5)
    .filter(item => item.toLowerCase() !== query.toLowerCase());

  const resolvedQuestion =
    ctx.resolvedQuestion && ctx.resolvedQuestion.toLowerCase() !== originalQuery.trim().toLowerCase()
      ? ctx.resolvedQuestion
      : decision.resolvedQuestion;

  return {
    ...decision,
    route: 'search',
    query,
    subject,
    url: '',
    ...(filled.length ? { relatedQueries: filled } : {}),
    ...(resolvedQuestion ? { resolvedQuestion } : {}),
  };
}

export async function routeWithSameLLM(input: RouteInput): Promise<RouteDecision> {
  if (input.signal?.aborted) {
    throw new Error('Request cancelled');
  }
  const recentInline = extractLastTwoChats(
    input.messages,
    input.excludeMessageId
  ).formatRecentChatsInline();
  const { systemInstruction, userPrompt } = buildRouterPrompts(input.query, {
    timestamp: input.timestamp || formatCurrentTimestamp(),
    recentInline,
  });

  let raw = '';
  try {
    raw = await LLMService.routeTurn(userPrompt, systemInstruction);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (input.signal?.aborted || /cancel/i.test(msg)) {
      throw err;
    }
    return lexicalRouteFallback(input.query, input.messages);
  }

  if (input.signal?.aborted) {
    throw new Error('Request cancelled');
  }
  const decision = parseRouterJsonResponse(raw, input.query) ?? lexicalRouteFallback(input.query, input.messages);
  const normalizedQuery = normalizeNoisyQueryForSearch(input.query);
  if (
    decision.route === 'direct' &&
    !isCodeMathOrCreativeQuery(input.query) &&
    (LIVE_FACT_MARKER_RE.test(normalizedQuery) || isEllipticalOrCounterQuestion(input.query, input.messages))
  ) {
    const ctx = resolveFollowupContext(input.query, input.messages);
    return finalizeSearchDecision(
      {
        route: 'search',
        query: ctx.searchKeywords,
        subject: sanitizeSearchSubject(ctx.anchorEntity),
        url: '',
        ...(ctx.resolvedQuestion !== input.query.trim() ? { resolvedQuestion: ctx.resolvedQuestion } : {}),
        stage: 'stage1_fallback',
      },
      input.query,
      input.messages,
      input.timestamp
    );
  }
  if (decision.route === 'search') {
    return finalizeSearchDecision(decision, input.query, input.messages, input.timestamp);
  }
  return decision;
}

export async function routeUserTurn(input: RouteInput): Promise<RouteDecision> {
  const fast = tryFastRoute(input);
  if (fast) return fast;
  if (input.canUseTools) {
    // Model supports native function calling: avoid second router prefill/reset on normal turns.
    const lexical = lexicalRouteFallback(input.query, input.messages);
    if (lexical.route === 'recall') {
      return { ...lexical, stage: 'stage0' };
    }
    const normalizedQuery = normalizeNoisyQueryForSearch(input.query);
    if (
      lexical.route === 'search' &&
      !isCodeMathOrCreativeQuery(input.query) &&
      LIVE_FACT_MARKER_RE.test(normalizedQuery)
    ) {
      return finalizeSearchDecision(
        { ...lexical, stage: 'stage0' },
        input.query,
        input.messages,
        input.timestamp,
      );
    }
    return { route: 'direct', query: input.query.trim(), subject: '', url: '', stage: 'stage0' };
  }
  return routeWithSameLLM(input);
}

function resolveSearchYear(timestamp?: string): string {
  const match = timestamp?.match(/^(20\d{2})\b/);
  return match ? match[1] : String(new Date().getFullYear());
}

function buildIntentFacetQueries(
  baseQuery: string,
  subject: string | undefined,
  timestamp?: string
): string[] {
  const cleanBase = baseQuery.replace(/\s+/g, ' ').trim();
  const cleanSubject = subject?.replace(/\s+/g, ' ').trim();
  const entity = cleanSubject || cleanBase;
  const year = resolveSearchYear(timestamp);
  const hasYear = /\b20\d{2}\b/.test(cleanBase);

  if (/\b(?:ceo|chief executive|leader|leadership|president|prime minister|chairman|governor|head coach)\b/i.test(cleanBase)) {
    const wantsCeo = /\bceo|chief executive|leader|leadership\b/i.test(cleanBase);
    return wantsCeo
      ? [
          `${entity} CEO`,
          `${entity} current CEO ${year}`,
          `${entity} executive leadership news`,
          `${entity} wikipedia`,
        ]
      : [
          hasYear ? cleanBase : `${cleanBase} ${year}`,
          `${entity} current news`,
          `${entity} official`,
        ];
  }
  if (/\b(?:weather|temperature|temp|aqi|air quality|rain|forecast|humidity|mausam)\b/i.test(cleanBase)) {
    return [
      `${cleanBase} forecast`,
      `${entity} temperature AQI today`,
      `${entity} weather today`,
    ];
  }
  if (/\b(?:price|share|stock|nifty|sensex|gold|silver|rate|slabs?|tax|gdp|inflation|cpi|repo|fare|toll|fee|cost|exchange)\b/i.test(cleanBase)) {
    return [
      hasYear ? cleanBase : `${cleanBase} ${year}`,
      `${entity} latest price rate`,
      `${entity} official details`,
    ];
  }
  if (/\b(?:version|release|changelog|beta|rollout|android|ios|sdk|react)\b/i.test(cleanBase)) {
    return [
      hasYear ? cleanBase : `${cleanBase} ${year}`,
      `${entity} release notes changelog`,
      `${entity} official announcement`,
    ];
  }
  if (/\b(?:score|scorecard|match|won|winner|champion|rankings?|standings|oscars?|awards?|record)\b/i.test(cleanBase)) {
    return [
      hasYear ? cleanBase : `${cleanBase} ${year}`,
      `${entity} latest results`,
      `${entity} official standings`,
    ];
  }
  return [
    hasYear ? cleanBase : `${cleanBase} ${year}`,
    `${entity} latest news`,
    `${entity} official`,
  ];
}

export function parseRelatedSearchQueries(
  raw: string,
  baseQuery: string,
  maxQueries = 4
): string[] {
  const trimmedBase = baseQuery.trim();
  const siteMatch = trimmedBase.match(/(?:^|\s)(site:[\w.-]+)(?=\s|$)/i);
  const siteToken = siteMatch?.[1];

  let cleaned = stripThinkingTags(raw).trim();
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3);
  }
  cleaned = cleaned.trim();

  let rawItems: unknown[] = [];
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  const arrStart = cleaned.indexOf('[');
  const arrEnd = cleaned.lastIndexOf(']');

  if (objStart !== -1 && objEnd > objStart) {
    try {
      const parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1)) as Record<string, unknown>;
      if (Array.isArray(parsed?.queries)) {
        rawItems = parsed.queries;
      }
    } catch {
      // Fall through to array / line extraction
    }
  }

  if (!rawItems.length && arrStart !== -1 && arrEnd > arrStart) {
    try {
      const parsed = JSON.parse(cleaned.slice(arrStart, arrEnd + 1));
      if (Array.isArray(parsed)) {
        rawItems = parsed;
      }
    } catch {
      // Fall through to line extraction
    }
  }

  if (!rawItems.length && cleaned && !cleaned.startsWith('{')) {
    rawItems = cleaned
      .split(/\r?\n/)
      .map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/^["']|["']$/g, '').trim())
      .filter(Boolean);
  }

  const out: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (candidate: string, alreadyClean = false) => {
    let normalized = (alreadyClean ? candidate : sanitizeSearchQuery(candidate)).replace(/\s+/g, ' ').trim();
    if (!normalized || normalized.length < 2 || normalized.length > 140) return;
    if (siteToken && !/(?:^|\s)site:/i.test(normalized)) {
      normalized = `${normalized} ${siteToken}`;
    }
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(normalized);
  };

  if (trimmedBase) pushUnique(trimmedBase, true);
  for (const item of rawItems) {
    if (out.length >= maxQueries) break;
    if (typeof item === 'string') pushUnique(item);
  }
  return out.slice(0, maxQueries);
}

function fillRelatedQueriesToCount(
  existing: string[],
  baseQuery: string,
  subject: string | undefined,
  maxQueries: number,
  timestamp?: string
): string[] {
  const result = [...existing];
  const seen = new Set(result.map(q => q.toLowerCase()));
  const cleanBase = baseQuery.replace(/\s+/g, ' ').trim();
  const cleanSubject = subject?.replace(/\s+/g, ' ').trim();
  const baseWords = new Set(cleanBase.toLowerCase().split(/\s+/));

  const tryPush = (candidate: string) => {
    const clean = candidate.replace(/\s+/g, ' ').trim();
    if (!clean || result.length >= maxQueries) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  };

  if (cleanSubject && !cleanBase.toLowerCase().includes(cleanSubject.toLowerCase())) {
    tryPush(`${cleanSubject} ${cleanBase}`);
  }

  const distilled = words(cleanBase)
    .filter(w => !QUERY_FILLER.has(w))
    .slice(0, 4)
    .join(' ');
  if (distilled && distilled.toLowerCase() !== cleanBase.toLowerCase()) {
    tryPush(distilled);
  }

  for (const facetQuery of buildIntentFacetQueries(cleanBase, cleanSubject, timestamp)) {
    if (result.length >= maxQueries) break;
    const facetTokens = words(facetQuery);
    if (facetTokens.length > 0 && baseWords.size <= facetTokens.length && facetTokens.every(tok => baseWords.has(tok))) continue;
    tryPush(facetQuery);
  }

  const fallbackFacets = ['official', 'latest update', 'details', 'news', 'report', 'facts', 'timeline', 'summary', 'comparison', 'analysis', 'guide'];
  for (const facet of fallbackFacets) {
    if (result.length >= maxQueries) break;
    const facetTokens = facet.split(' ');
    if (facetTokens.every(tok => baseWords.has(tok))) continue;
    tryPush(`${cleanBase} ${facet}`);
  }

  return result.slice(0, maxQueries);
}

export async function generateRelatedSearchQueries(input: {
  query: string;
  subject?: string;
  maxQueries?: number;
  excludeQueries?: string[];
  timestamp?: string;
  signal?: AbortSignal;
}): Promise<string[]> {
  if (input.signal?.aborted) {
    throw new Error('Request cancelled');
  }
  const baseQuery = input.query.trim();
  if (!baseQuery) return [];
  const maxQueries = Math.max(1, input.maxQueries ?? 4);

  const loaded = await LLMService.isModelLoaded?.().catch(() => false);
  const busy = await LLMService.isGenerating?.().catch(() => false);
  if (!loaded || busy) {
    return [baseQuery];
  }

  const { systemInstruction, userPrompt } = buildRelatedSearchQueriesPrompts(baseQuery, {
    timestamp: input.timestamp || formatCurrentTimestamp(),
    subject: input.subject,
    maxQueries,
    excludeQueries: input.excludeQueries,
  });

  let parsed: string[] = [baseQuery];
  try {
    const raw = await LLMService.routeTurn(userPrompt, systemInstruction);
    if (input.signal?.aborted) {
      throw new Error('Request cancelled');
    }
    parsed = parseRelatedSearchQueries(raw, baseQuery, maxQueries);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (input.signal?.aborted || /cancel/i.test(msg)) {
      throw err;
    }
  }

  const excludeSet = new Set(
    (input.excludeQueries ?? []).map(q => q.replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean)
  );
  const filled = fillRelatedQueriesToCount(parsed, baseQuery, input.subject, maxQueries, input.timestamp);
  if (!excludeSet.size) return filled;
  const filtered = filled.filter((q, idx) => idx === 0 || !excludeSet.has(q.toLowerCase()));
  return filtered.length ? filtered : [baseQuery];
}

export interface SearchSufficiencyInput {
  userQuestion: string;
  currentQuery: string;
  subject?: string;
  recentInline?: string;
  triedQueries: string[];
  toolResultStatus: 'ok' | 'partial' | 'no_evidence' | 'unavailable';
  toolResultContent: string;
  sourcesCount: number;
  attempt?: number;
  timestamp?: string;
  signal?: AbortSignal;
}

export interface SearchSufficiencyResult {
  sufficient: boolean;
  reason: string;
  nextQuery: string;
  nextSubject: string;
  nextRelatedQueries: string[];
}

interface ParsedEvidenceDigest {
  pagesCount: number;
  distinctDomains: number;
  totalChars: number;
  digest: string;
  digestLower: string;
}

function summarizeScrapedEvidence(content: string): ParsedEvidenceDigest {
  const trimmed = content.trim();
  if (!trimmed) {
    return { pagesCount: 0, distinctDomains: 0, totalChars: 0, digest: '', digestLower: '' };
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      pages?: Array<{ url?: string; title?: string; text?: string }>;
    };
    if (Array.isArray(parsed.pages)) {
      const domains = new Set<string>();
      const totalChars = parsed.pages.reduce((sum, page) => {
        if (page?.url) domains.add(extractSourceHost(page.url));
        return sum + (typeof page?.text === 'string' ? page.text.trim().length : 0);
      }, 0);
      const digestParts: string[] = [];
      let used = 0;
      for (let i = 0; i < parsed.pages.length && used < 2100; i += 1) {
        const page = parsed.pages[i];
        const title = (page?.title || page?.url || `Source ${i + 1}`).trim();
        const text = (page?.text || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const snippet = `[${i + 1}] ${title}\n${text.slice(0, 420)}`;
        digestParts.push(snippet);
        used += snippet.length + 2;
      }
      const digest = digestParts.join('\n\n').slice(0, 2200);
      return {
        pagesCount: parsed.pages.length,
        distinctDomains: domains.size,
        totalChars,
        digest,
        digestLower: digest.toLowerCase(),
      };
    }
  } catch {
    // Fallback to raw text metrics below
  }
  const fallbackDigest = trimmed.slice(0, 2200);
  return {
    pagesCount: trimmed.length >= MIN_SUFFICIENT_EVIDENCE_CHARS ? 1 : 0,
    distinctDomains: trimmed.length >= MIN_SUFFICIENT_EVIDENCE_CHARS ? 1 : 0,
    totalChars: trimmed.length,
    digest: fallbackDigest,
    digestLower: fallbackDigest.toLowerCase(),
  };
}

export function buildBroadenedFallbackQuery(
  userQuestion: string,
  currentQuery: string,
  subject: string | undefined,
  triedQueries: Set<string>
): string {
  const candidates: string[] = [];
  const withoutSite = currentQuery.replace(/(?:^|\s)site:[\w.-]+(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').trim();
  if (withoutSite && withoutSite !== currentQuery.trim()) {
    candidates.push(withoutSite);
  }

  const cleanSubject = sanitizeSearchSubject(subject || '');
  const refinedQ = refineSearchPhrase(userQuestion);
  const questionClean = sanitizeSearchQuery(
    cleanSubject && !hasResolvedEntityOverlap(refinedQ, cleanSubject) ? `${cleanSubject} ${refinedQ}` : refinedQ
  );
  const pair = extractComparisonPair(normalizeNoisyQueryForSearch(userQuestion));
  if (pair) {
    candidates.push(`${pair.left}${pair.facet ? ` ${pair.facet}` : ''}`.trim());
    candidates.push(`${pair.right}${pair.facet ? ` ${pair.facet}` : ''}`.trim());
  }
  if (questionClean) candidates.push(questionClean);

  const entityTerms = words(cleanSubject || '').filter(w => !QUERY_FILLER.has(w));
  const coreTerms = [...new Set([
    ...entityTerms,
    ...words(`${withoutSite || currentQuery} ${refinedQ}`).filter(w => !QUERY_FILLER.has(w) && !PRONOUN_OR_REF_RE.test(w)),
  ])];

  for (const facetQuery of buildIntentFacetQueries(questionClean || withoutSite || currentQuery, cleanSubject || undefined)) {
    candidates.push(facetQuery);
  }
  if (coreTerms.length > 0) {
    candidates.push(coreTerms.slice(0, 4).join(' '));
    candidates.push(coreTerms.slice(0, 3).join(' '));
    candidates.push(`${coreTerms.slice(0, 3).join(' ')} latest`);
  }

  for (const candidate of candidates) {
    const clean = sanitizeSearchQuery(candidate);
    if (!clean) continue;
    if (!triedQueries.has(clean.toLowerCase())) {
      return clean;
    }
  }
  return '';
}

export function parseSufficiencyJsonResponse(
  raw: string
): Omit<SearchSufficiencyResult, 'sufficient'> & { sufficient: boolean | null } {
  let cleaned = stripThinkingTags(raw).trim();
  if (cleaned.startsWith('```json')) cleaned = cleaned.slice(7);
  else if (cleaned.startsWith('```')) cleaned = cleaned.slice(3);
  if (cleaned.endsWith('```')) cleaned = cleaned.slice(0, -3);
  cleaned = cleaned.trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return { sufficient: null, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
  }

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    const sufficient = typeof parsed.sufficient === 'boolean' ? parsed.sufficient : null;
    const reason =
      typeof parsed.missing === 'string'
        ? parsed.missing.trim()
        : typeof parsed.reason === 'string'
          ? parsed.reason.trim()
          : '';
    const nextQuery = typeof parsed.q === 'string' ? sanitizeSearchQuery(parsed.q) : '';
    const nextSubject = typeof parsed.s === 'string' ? sanitizeSearchSubject(parsed.s) : '';
    const relatedRaw = Array.isArray(parsed.related) ? parsed.related : [];
    const seen = new Set<string>(nextQuery ? [nextQuery.toLowerCase()] : []);
    const nextRelatedQueries: string[] = [];
    for (const item of relatedRaw) {
      if (typeof item !== 'string') continue;
      const cleanItem = sanitizeSearchQuery(item);
      const key = cleanItem.toLowerCase();
      if (!cleanItem || seen.has(key)) continue;
      seen.add(key);
      nextRelatedQueries.push(cleanItem);
      if (nextRelatedQueries.length >= 3) break;
    }
    return { sufficient, reason, nextQuery, nextSubject, nextRelatedQueries };
  } catch {
    return { sufficient: null, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
  }
}

export async function evaluateSearchSufficiency(
  input: SearchSufficiencyInput
): Promise<SearchSufficiencyResult> {
  if (input.signal?.aborted) {
    throw new Error('Request cancelled');
  }

  const evidence = summarizeScrapedEvidence(input.toolResultContent);
  const structurallyInsufficient =
    input.toolResultStatus === 'no_evidence' ||
    input.toolResultStatus === 'unavailable' ||
    evidence.pagesCount === 0 ||
    evidence.totalChars < MIN_SUFFICIENT_EVIDENCE_CHARS;

  const triedSet = new Set(
    [input.currentQuery, ...input.triedQueries]
      .map(q => q.replace(/\s+/g, ' ').trim().toLowerCase())
      .filter(Boolean)
  );

  if (
    !structurallyInsufficient &&
    input.toolResultStatus === 'ok' &&
    evidence.pagesCount >= 3 &&
    evidence.distinctDomains >= 3 &&
    evidence.totalChars >= 1400
  ) {
    const normalizedQuestion = normalizeNoisyQueryForSearch(input.userQuestion);
    const hasTopicCoverage = (text: string, minRatio: number, minAbsolute: number): boolean => {
      const coreTerms = topicTerms(text).filter(
        term => !BROAD_TERMS.has(term) && !SUFFICIENCY_META_TERMS.has(term)
      );
      if (!coreTerms.length) return true;
      const covered = coreTerms.filter(term => {
        if (evidence.digestLower.includes(term)) return true;
        const stem = term.length >= 6 ? term.slice(0, 6) : term;
        return stem.length >= 5 && evidence.digestLower.includes(stem);
      }).length;
      return covered >= Math.min(minAbsolute, coreTerms.length) && covered / coreTerms.length >= minRatio;
    };

    const comparisonPair = extractComparisonPair(normalizedQuestion);
    const isComparison = isComparisonOrMultipartQuestion(normalizedQuestion);
    const fastPassComparison =
      comparisonPair !== null &&
      hasTopicCoverage(comparisonPair.left, 0.5, 2) &&
      hasTopicCoverage(comparisonPair.right, 0.5, 2);

    if (
      (!isComparison && hasTopicCoverage(normalizedQuestion, 0.65, 1)) ||
      fastPassComparison ||
      (isComparison && (input.attempt ?? 1) >= 2 && hasTopicCoverage(normalizedQuestion, 0.5, 2))
    ) {
      return { sufficient: true, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
    }
  }

  const loaded = await LLMService.isModelLoaded?.().catch(() => false);
  const busy = await LLMService.isGenerating?.().catch(() => false);

  const buildFallbackResult = (reason: string): SearchSufficiencyResult => {
    const fallbackNext = buildBroadenedFallbackQuery(
      input.userQuestion,
      input.currentQuery,
      input.subject,
      triedSet
    );
    return {
      sufficient: false,
      reason,
      nextQuery: fallbackNext,
      nextSubject: '',
      nextRelatedQueries: [],
    };
  };

  if (!loaded || busy) {
    if (!structurallyInsufficient && evidence.pagesCount >= 2 && evidence.totalChars >= 650) {
      return { sufficient: true, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
    }
    return buildFallbackResult(
      evidence.pagesCount === 0 ? 'No matching sources returned' : 'Insufficient scraped detail'
    );
  }

  const scrapeStatus =
    input.toolResultStatus === 'ok' || input.toolResultStatus === 'partial'
      ? `${input.toolResultStatus} (${evidence.pagesCount} pages, ${evidence.totalChars} chars, ${input.sourcesCount} sources)`
      : `${input.toolResultStatus}: ${input.toolResultContent.slice(0, 140)}`;

  const { systemInstruction, userPrompt } = buildSearchSufficiencyPrompts({
    userQuestion: input.userQuestion,
    triedQueries: [...triedSet],
    evidenceDigest: structurallyInsufficient && evidence.pagesCount === 0 ? '' : evidence.digest,
    scrapeStatus,
    subject: input.subject,
    recentInline: input.recentInline,
    timestamp: input.timestamp || formatCurrentTimestamp(),
  });

  try {
    const raw = await LLMService.routeTurn(userPrompt, systemInstruction);
    if (input.signal?.aborted) {
      throw new Error('Request cancelled');
    }
    const parsed = parseSufficiencyJsonResponse(raw);
    const isSufficient = !structurallyInsufficient && parsed.sufficient === true;
    if (isSufficient) {
      return { sufficient: true, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
    }

    const novelRelated = parsed.nextRelatedQueries
      .map(q => sanitizeSearchQuery(refineSearchPhrase(q), q))
      .filter(q => q && !triedSet.has(q.toLowerCase()));
    let nextQuery =
      parsed.nextQuery && !triedSet.has(parsed.nextQuery.toLowerCase())
        ? sanitizeSearchQuery(refineSearchPhrase(parsed.nextQuery), parsed.nextQuery)
        : novelRelated.shift() ?? '';

    const sanitizedNextSubject =
      parsed.nextSubject && !isGenericFacetOnlySubject(parsed.nextSubject) ? parsed.nextSubject : '';
    const activeEntity = sanitizedNextSubject || sanitizeSearchSubject(input.subject || '');
    if (
      nextQuery &&
      activeEntity &&
      !extractComparisonPair(nextQuery) &&
      !hasResolvedEntityOverlap(nextQuery, activeEntity)
    ) {
      const anchored = sanitizeSearchQuery(`${activeEntity} ${nextQuery}`, nextQuery);
      if (anchored && !triedSet.has(anchored.toLowerCase())) {
        nextQuery = anchored;
      }
    }

    if (!nextQuery || triedSet.has(nextQuery.toLowerCase())) {
      nextQuery = buildBroadenedFallbackQuery(
        input.userQuestion,
        input.currentQuery,
        activeEntity,
        triedSet
      );
    }

    const enrichedRelated = [...novelRelated];
    for (const fq of buildIntentFacetQueries(nextQuery || input.currentQuery, activeEntity || undefined, input.timestamp)) {
      if (enrichedRelated.length >= 3) break;
      const cleanFq = sanitizeSearchQuery(fq);
      if (
        cleanFq &&
        !triedSet.has(cleanFq.toLowerCase()) &&
        cleanFq.toLowerCase() !== nextQuery.toLowerCase() &&
        !enrichedRelated.some(r => r.toLowerCase() === cleanFq.toLowerCase())
      ) {
        enrichedRelated.push(cleanFq);
      }
    }

    return {
      sufficient: false,
      reason: parsed.reason || (structurallyInsufficient ? 'Insufficient web data retrieved' : 'Additional details needed'),
      nextQuery,
      nextSubject: activeEntity,
      nextRelatedQueries: enrichedRelated.slice(0, 3),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (input.signal?.aborted || /cancel/i.test(msg)) {
      throw err;
    }
    if (!structurallyInsufficient && evidence.pagesCount >= 2 && evidence.totalChars >= 650) {
      return { sufficient: true, reason: '', nextQuery: '', nextSubject: '', nextRelatedQueries: [] };
    }
    return buildFallbackResult('Retrying with broader keywords');
  }
}

export const MAX_SEARCH_RETRIES = 5;

export interface ExecuteWebSearchLoopInput {
  userQuestion: string;
  initialQuery: string;
  initialSubject?: string;
  initialRelatedQueries?: string[];
  recentInline?: string;
  signal: AbortSignal;
  timestamp?: string;
  maxRetries?: number;
  deepResearch?: boolean;
  mode?: 'chat' | 'live';
  executeSearch: (
    args: {
      query: string;
      subject?: string;
      related_queries?: string[];
      max_sites?: number;
      deep_research?: boolean;
      mode?: 'fast' | 'deep_research' | 'live';
    },
    turnState: object,
    attemptInfo: { attempt: number; maxAttempts: number; previousSources: EvidenceSource[] }
  ) => Promise<ToolResult>;
  onRetryProgress?: (info: {
    stage: 'web_search' | 'planning_search' | 'verifying' | 'refining_search';
    statusLabel: string;
    detail: string;
    attempt: number;
    maxAttempts: number;
    sources: EvidenceSource[];
  }) => void;
}

export interface ExecuteWebSearchLoopResult {
  toolResult: ToolResult;
  attemptsUsed: number;
  sources: EvidenceSource[];
}

function alignSourcesWithResultContent(
  baseResult: ToolResult,
  cumulativeSources: EvidenceSource[]
): EvidenceSource[] {
  if (!cumulativeSources.length) return [];
  try {
    const parsed = JSON.parse(baseResult.content) as { pages?: Array<{ url?: string }> };
    if (!Array.isArray(parsed.pages) || !parsed.pages.length) return cumulativeSources;
    const byUrl = new Map(cumulativeSources.map(src => [src.url, src]));
    const ordered: EvidenceSource[] = [];
    const seen = new Set<string>();
    for (const page of parsed.pages) {
      if (!page?.url) continue;
      const matched = byUrl.get(page.url);
      if (matched && !seen.has(matched.url)) {
        seen.add(matched.url);
        ordered.push(matched);
      }
    }
    for (const src of cumulativeSources) {
      if (!seen.has(src.url)) {
        seen.add(src.url);
        ordered.push(src);
      }
    }
    return ordered;
  } catch {
    return cumulativeSources;
  }
}

export async function executeWebSearchWithRetries(
  input: ExecuteWebSearchLoopInput
): Promise<ExecuteWebSearchLoopResult> {
  const isDeepResearch = input.mode !== 'live' && input.deepResearch === true;
  const defaultRetries =
    input.mode === 'live'
      ? 0
      : input.deepResearch === false
        ? 1
        : MAX_SEARCH_RETRIES;
  const maxRetries = Math.max(0, Math.min(MAX_SEARCH_RETRIES, input.maxRetries ?? defaultRetries));
  const maxAttempts = 1 + maxRetries;
  const searchTurnState = {};
  const triedQueries: string[] = [];
  const seenQueryKeys = new Set<string>();

  const recordTried = (q: string) => {
    const clean = q.replace(/\s+/g, ' ').trim();
    const key = clean.toLowerCase();
    if (!clean || seenQueryKeys.has(key)) return;
    seenQueryKeys.add(key);
    triedQueries.push(clean);
  };

  let currentQuery = sanitizeSearchQuery(input.initialQuery, input.userQuestion);
  let currentSubject = sanitizeSearchSubject(input.initialSubject || '');
  let currentRelated = (input.initialRelatedQueries ?? [])
    .map(q => sanitizeSearchQuery(q))
    .filter(q => q && q.toLowerCase() !== currentQuery.toLowerCase());

  let cumulativeSources: EvidenceSource[] = [];
  let bestUsableResult: ToolResult | null = null;
  let bestScore = -1;
  let lastResult: ToolResult = {
    status: 'no_evidence',
    userMessage: 'No matching evidence found in visited websites',
    content: 'Visited websites did not provide verified evidence for this query.',
  };
  let attemptsUsed = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (input.signal.aborted) {
      throw new Error('Request cancelled');
    }

    attemptsUsed = attempt;
    recordTried(currentQuery);
    for (const rel of currentRelated) {
      recordTried(rel);
    }

    if (attempt > 1) {
      input.onRetryProgress?.({
        stage: 'refining_search',
        statusLabel: `Retrying web search (${attempt - 1}/${maxRetries})`,
        detail: `Searching: ${currentQuery}`,
        attempt,
        maxAttempts,
        sources: cumulativeSources,
      });
    }

    const toolArgs: {
      query: string;
      subject?: string;
      related_queries?: string[];
      max_sites: number;
      deep_research?: boolean;
      mode?: 'fast' | 'deep_research' | 'live';
    } = {
      query: currentQuery,
      max_sites: isDeepResearch ? 100 : input.mode === 'live' ? 4 : 5,
      deep_research: isDeepResearch,
      mode: input.mode === 'live' ? 'live' : isDeepResearch ? 'deep_research' : 'fast',
      ...(currentSubject ? { subject: currentSubject } : {}),
      ...(isDeepResearch && currentRelated.length
        ? { related_queries: [currentQuery, ...currentRelated].slice(0, 10) }
        : {}),
    };

    const result = await input.executeSearch(toolArgs, searchTurnState, {
      attempt,
      maxAttempts,
      previousSources: cumulativeSources,
    });
    if (input.signal.aborted) {
      throw new Error('Request cancelled');
    }

    lastResult = result;
    cumulativeSources = mergeUniqueSources(cumulativeSources, result.sources);

    if (result.status === 'ok' || result.status === 'partial') {
      const stats = summarizeScrapedEvidence(result.content);
      const score = stats.pagesCount * 1000 + stats.totalChars;
      if (stats.pagesCount > 0 && score >= bestScore) {
        bestScore = score;
        bestUsableResult = result;
      }
    }

    if (attempt >= maxAttempts) {
      break;
    }

    if (result.status === 'unavailable' && areAllDiscoveryEnginesCoolingDown() && !bestUsableResult) {
      break;
    }

    const hasUsablePages =
      (result.status === 'ok' || result.status === 'partial') &&
      summarizeScrapedEvidence(result.content).pagesCount > 0;
    input.onRetryProgress?.({
      stage: hasUsablePages ? 'verifying' : 'refining_search',
      statusLabel: hasUsablePages ? 'Checking if more details are needed' : 'Refining search query',
      detail: hasUsablePages
        ? `Reviewing ${cumulativeSources.length || 1} verified ${cumulativeSources.length === 1 ? 'source' : 'sources'}`
        : `Preparing retry ${attempt} of ${maxRetries}`,
      attempt,
      maxAttempts,
      sources: cumulativeSources,
    });

    const assessment = await evaluateSearchSufficiency({
      userQuestion: input.userQuestion,
      currentQuery,
      subject: currentSubject,
      recentInline: input.recentInline,
      triedQueries,
      toolResultStatus: result.status,
      toolResultContent: result.content,
      sourcesCount: cumulativeSources.length,
      attempt,
      timestamp: input.timestamp,
      signal: input.signal,
    });

    if (assessment.sufficient) {
      break;
    }

    const nextQ = sanitizeSearchQuery(assessment.nextQuery);
    if (!nextQ || seenQueryKeys.has(nextQ.toLowerCase())) {
      break;
    }

    currentQuery = nextQ;
    currentSubject = assessment.nextSubject;
    currentRelated = assessment.nextRelatedQueries.filter(
      q => q && !seenQueryKeys.has(q.toLowerCase()) && q.toLowerCase() !== nextQ.toLowerCase()
    );
  }

  const resolvedBase = bestUsableResult ?? lastResult;
  const alignedSources = alignSourcesWithResultContent(resolvedBase, cumulativeSources);
  const toolResult: ToolResult = alignedSources.length
    ? { ...resolvedBase, sources: alignedSources }
    : resolvedBase;

  return {
    toolResult,
    attemptsUsed,
    sources: alignedSources,
  };
}
