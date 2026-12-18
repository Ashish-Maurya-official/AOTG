import AsyncStorage from '@react-native-async-storage/async-storage';
import NativeChatMemoryStorage from '../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage';

export type MemoryCategory = 'fact' | 'preference' | 'project' | 'style';
export type MemorySource = 'explicit' | 'auto' | 'manual' | 'imported';

export interface UserMemoryItem {
  id: string;
  text: string;
  category: MemoryCategory;
  pinned?: boolean;
  source: MemorySource;
  createdAt: number;
  updatedAt: number;
}

export interface UserPersonalizationState {
  schemaVersion: number;
  enabled: boolean;
  autoExtract: boolean;
  displayName: string;
  roleOrContext: string;
  customInstructions: string;
  memories: UserMemoryItem[];
}

export interface MemoryExportBundle {
  format: 'personalization_backup_v1' | 'aotg.personalization.v1';
  schemaVersion: 1;
  exportedAt: number;
  profile: {
    displayName: string;
    roleOrContext: string;
    customInstructions: string;
  };
  memories: UserMemoryItem[];
}

export interface ExplicitMemoryCue {
  action: 'remember' | 'forget' | 'set_name';
  text: string;
  category: MemoryCategory;
}

export interface ExtractedMemoryPayload {
  add: Array<{ text: string; category: MemoryCategory }>;
  remove: string[];
}

export const PERSONALIZATION_STORAGE_KEY = '@aotg/personalization_v1';
export const PERSONALIZATION_SCHEMA_VERSION = 1;
export const MEMORY_EXPORT_FORMAT = 'personalization_backup_v1';
export const MAX_MEMORIES = 32;
export const MAX_MEMORY_CHARS = 120;
export const MAX_DISPLAY_NAME_CHARS = 40;
export const MAX_ROLE_CONTEXT_CHARS = 140;
export const MAX_CUSTOM_INSTRUCTIONS_CHARS = 360;

export const DEFAULT_PERSONALIZATION_STATE: UserPersonalizationState = {
  schemaVersion: PERSONALIZATION_SCHEMA_VERSION,
  enabled: true,
  autoExtract: true,
  displayName: '',
  roleOrContext: '',
  customInstructions: '',
  memories: [],
};

const VALID_CATEGORIES: Set<MemoryCategory> = new Set(['fact', 'preference', 'project', 'style']);
const VALID_SOURCES: Set<MemorySource> = new Set(['explicit', 'auto', 'manual', 'imported']);
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'are', 'was',
  'were', 'user', 'prefers', 'likes', 'uses', 'about', 'into', 'your', 'you',
]);

let memoryPersonalization: UserPersonalizationState | null = null;
let personalizationStorageUnavailable = false;
let legacyPersonalizationChecked = false;
let personalizationQueue: Promise<void> = Promise.resolve();

export function resetPersonalizationStoreForTesting(): void {
  memoryPersonalization = null;
  personalizationStorageUnavailable = false;
  legacyPersonalizationChecked = false;
  personalizationQueue = Promise.resolve();
}

function cleanSingleLine(raw: unknown, maxChars: number): string {
  if (typeof raw !== 'string') return '';
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  return normalized.length <= maxChars ? normalized : normalized.slice(0, maxChars).trimEnd();
}

function cleanMultiLine(raw: unknown, maxChars: number): string {
  if (typeof raw !== 'string') return '';
  const normalized = raw
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!normalized) return '';
  return normalized.length <= maxChars ? normalized : normalized.slice(0, maxChars).trimEnd();
}

function normalizeCategory(raw: unknown): MemoryCategory {
  return typeof raw === 'string' && VALID_CATEGORIES.has(raw as MemoryCategory)
    ? (raw as MemoryCategory)
    : 'fact';
}

function normalizeSource(raw: unknown): MemorySource {
  return typeof raw === 'string' && VALID_SOURCES.has(raw as MemorySource)
    ? (raw as MemorySource)
    : 'manual';
}

function cloneState(state: UserPersonalizationState): UserPersonalizationState {
  return {
    schemaVersion: PERSONALIZATION_SCHEMA_VERSION,
    enabled: state.enabled,
    autoExtract: state.autoExtract,
    displayName: state.displayName,
    roleOrContext: state.roleOrContext,
    customInstructions: state.customInstructions,
    memories: state.memories.map((m) => ({ ...m })),
  };
}

function makeMemoryId(now: number): string {
  return `mem_${now}_${Math.random().toString(36).slice(2, 8)}`;
}

function sortAndCapMemories(memories: UserMemoryItem[]): UserMemoryItem[] {
  const sorted = [...memories].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
  });
  return sorted.slice(0, MAX_MEMORIES);
}

export function sanitizeMemoryItem(raw: unknown, now: number = Date.now()): UserMemoryItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const text = cleanSingleLine(obj.text, MAX_MEMORY_CHARS);
  if (text.length < 2) return null;
  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) && obj.createdAt > 0
      ? obj.createdAt
      : now;
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= createdAt
      ? obj.updatedAt
      : createdAt;
  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim()
      : makeMemoryId(createdAt);

  return {
    id,
    text,
    category: normalizeCategory(obj.category),
    pinned: Boolean(obj.pinned),
    source: normalizeSource(obj.source),
    createdAt,
    updatedAt,
  };
}

export function sanitizePersonalizationState(raw: unknown): UserPersonalizationState {
  if (!raw || typeof raw !== 'object') {
    return cloneState(DEFAULT_PERSONALIZATION_STATE);
  }
  const obj = raw as Record<string, unknown>;
  const now = Date.now();
  const seenIds = new Set<string>();
  const rawMemories = Array.isArray(obj.memories) ? obj.memories : [];
  let sanitizedMemories: UserMemoryItem[] = [];

  for (const entry of rawMemories) {
    const item = sanitizeMemoryItem(entry, now);
    if (!item || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    sanitizedMemories = mergeMemoryItem(sanitizedMemories, {
      id: item.id,
      text: item.text,
      category: item.category,
      pinned: item.pinned,
      source: item.source,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    });
  }

  return {
    schemaVersion: PERSONALIZATION_SCHEMA_VERSION,
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : DEFAULT_PERSONALIZATION_STATE.enabled,
    autoExtract:
      typeof obj.autoExtract === 'boolean' ? obj.autoExtract : DEFAULT_PERSONALIZATION_STATE.autoExtract,
    displayName: cleanSingleLine(obj.displayName, MAX_DISPLAY_NAME_CHARS),
    roleOrContext: cleanSingleLine(obj.roleOrContext, MAX_ROLE_CONTEXT_CHARS),
    customInstructions: cleanMultiLine(obj.customInstructions, MAX_CUSTOM_INSTRUCTIONS_CHARS),
    memories: sortAndCapMemories(sanitizedMemories),
  };
}

function tokenizeMemoryWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

export function computeMemorySimilarity(a: string, b: string): number {
  const normA = a.replace(/\s+/g, ' ').trim().toLowerCase();
  const normB = b.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.length >= 18 && normB.length >= 18 && (normA.includes(normB) || normB.includes(normA))) {
    return 0.85;
  }

  const tokensA = new Set(tokenizeMemoryWords(normA));
  const tokensB = new Set(tokenizeMemoryWords(normB));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  tokensA.forEach((tok) => {
    if (tokensB.has(tok)) intersection += 1;
  });
  const union = tokensA.size + tokensB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function mergeMemoryItem(
  existing: UserMemoryItem[],
  incoming: {
    id?: string;
    text: string;
    category?: MemoryCategory;
    pinned?: boolean;
    source?: MemorySource;
    createdAt?: number;
    updatedAt?: number;
  },
): UserMemoryItem[] {
  const cleanText = cleanSingleLine(incoming.text, MAX_MEMORY_CHARS);
  if (cleanText.length < 2) return existing;

  const now = incoming.updatedAt ?? Date.now();
  const byIdIdx = incoming.id ? existing.findIndex((m) => m.id === incoming.id) : -1;
  let matchIdx = byIdIdx;

  if (matchIdx < 0) {
    let bestScore = 0;
    existing.forEach((item, idx) => {
      const score = computeMemorySimilarity(item.text, cleanText);
      if (score >= 0.72 && score > bestScore) {
        bestScore = score;
        matchIdx = idx;
      }
    });
  }

  const next = existing.map((item) => ({ ...item }));
  if (matchIdx >= 0) {
    const prev = next[matchIdx];
    next[matchIdx] = {
      id: prev.id,
      text: cleanText,
      category: normalizeCategory(incoming.category ?? prev.category),
      pinned: incoming.pinned !== undefined ? Boolean(incoming.pinned) : Boolean(prev.pinned),
      source: incoming.source ? normalizeSource(incoming.source) : prev.source,
      createdAt: prev.createdAt,
      updatedAt: Math.max(now, prev.updatedAt),
    };
  } else {
    const createdAt = incoming.createdAt ?? now;
    next.unshift({
      id: incoming.id?.trim() || makeMemoryId(createdAt),
      text: cleanText,
      category: normalizeCategory(incoming.category),
      pinned: Boolean(incoming.pinned),
      source: normalizeSource(incoming.source ?? 'manual'),
      createdAt,
      updatedAt: Math.max(now, createdAt),
    });
  }

  return sortAndCapMemories(next);
}

export function extractExplicitMemoryCue(userMessage: string): ExplicitMemoryCue | null {
  const trimmed = userMessage.replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.length > 260) return null;

  const forgetMatch = trimmed.match(
    /^(?:please\s+)?forget\s+(?:that|about|my\s+note\s+about)?\s*(.+?)[.!?]*$/i,
  );
  if (forgetMatch?.[1] && forgetMatch[1].trim().length >= 3) {
    return {
      action: 'forget',
      text: cleanSingleLine(forgetMatch[1], MAX_MEMORY_CHARS),
      category: 'fact',
    };
  }

  const callMeMatch = trimmed.match(
    /^(?:please\s+)?(?:call\s+me|you\s+can\s+call\s+me|address\s+me\s+as)\s+([A-Za-z][A-Za-z0-9 .'-]{1,36})[.!?]*$/i,
  );
  if (callMeMatch?.[1]) {
    return {
      action: 'set_name',
      text: cleanSingleLine(callMeMatch[1], MAX_DISPLAY_NAME_CHARS),
      category: 'fact',
    };
  }

  const styleRuleMatch = trimmed.match(
    /^(?:from\s+now\s+on(?:\s*,)?\s*)?(?:please\s+)?always\s+(?:respond|reply|answer|write|explain|use|format)\s+(.+?)[.!?]*$/i,
  );
  if (styleRuleMatch?.[1] && styleRuleMatch[1].trim().length >= 4) {
    const ruleBody = trimmed
      .replace(/^from\s+now\s+on(?:\s*,)?\s*/i, '')
      .replace(/[.!?]+$/, '');
    return {
      action: 'remember',
      text: cleanSingleLine(ruleBody, MAX_MEMORY_CHARS),
      category: 'style',
    };
  }

  const rememberMatch = trimmed.match(
    /^(?:please\s+)?(?:remember|keep\s+in\s+mind|note)\s+(?:that\s+)?(.+?)[.!?]*$/i,
  );
  if (rememberMatch?.[1] && rememberMatch[1].trim().length >= 4) {
    const fact = cleanSingleLine(rememberMatch[1], MAX_MEMORY_CHARS);
    const category: MemoryCategory = /\b(prefer|like|style|format|concise|detailed|short|bullet)\b/i.test(fact)
      ? 'preference'
      : /\b(project|app|repo|codebase|architecture|service|workspace|building|working on|developing|maintaining)\b/i.test(fact)
        ? 'project'
        : 'fact';
    return {
      action: 'remember',
      text: fact,
      category,
    };
  }

  return null;
}

export function findMatchingMemoryIds(memories: UserMemoryItem[], targetQuery: string): string[] {
  const cleanTarget = targetQuery.trim().toLowerCase();
  if (!cleanTarget) return [];
  const targetTokens = new Set(tokenizeMemoryWords(cleanTarget));
  return memories
    .filter((item) => {
      const lower = item.text.toLowerCase();
      if (lower.includes(cleanTarget)) return true;
      if (targetTokens.size === 0) return false;
      const itemTokens = tokenizeMemoryWords(lower);
      const overlap = itemTokens.filter((tok) => targetTokens.has(tok)).length;
      return overlap >= Math.min(2, targetTokens.size);
    })
    .map((item) => item.id);
}

const PERSONAL_SIGNAL_RE =
  /\b(i am|i'm|im|my\s+(?:name|job|role|work|project|app|company|city|country|favorite|preferred|stack|language|device)|i\s+(?:work|live|prefer|use|like|love|hate|dislike|am\s+building|am\s+working)|call\s+me|always\s+(?:answer|reply|respond|use)|never\s+(?:use|include))\b/i;

export function hasDurablePersonalSignal(userMessage: string): boolean {
  const trimmed = userMessage.trim();
  if (trimmed.length < 12) return false;
  if (/^(what|who|when|where|why|how)\s+/i.test(trimmed) && !/\b(my|i'm|i am|prefer)\b/i.test(trimmed)) {
    return false;
  }
  return PERSONAL_SIGNAL_RE.test(trimmed);
}

export function parseExtractedMemoriesJson(raw: string): ExtractedMemoryPayload {
  const stripped = raw
    .replace(/<(think|thinking|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '')
    .replace(/<\|channel>thought[\s\S]*?(?:<channel\|>|$)/gi, '')
    .trim();

  let cleaned = stripped;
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
  if (start === -1 || end <= start) {
    return { add: [], remove: [] };
  }

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    const rawAdd = Array.isArray(parsed?.add) ? parsed.add : [];
    const rawRemove = Array.isArray(parsed?.remove) ? parsed.remove : [];

    const add: Array<{ text: string; category: MemoryCategory }> = [];
    for (const item of rawAdd) {
      if (add.length >= 2) break;
      if (typeof item === 'string') {
        const text = cleanSingleLine(item, MAX_MEMORY_CHARS);
        if (text.length >= 4) add.push({ text, category: 'fact' });
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const text = cleanSingleLine(obj.text, MAX_MEMORY_CHARS);
        if (text.length >= 4) {
          add.push({ text, category: normalizeCategory(obj.category) });
        }
      }
    }

    const remove = rawRemove
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      .map((id) => id.trim());

    return { add, remove };
  } catch {
    return { add: [], remove: [] };
  }
}

export function serializePersonalizationExport(
  state: UserPersonalizationState,
  exportedAt: number = Date.now(),
): MemoryExportBundle {
  const clean = sanitizePersonalizationState(state);
  return {
    format: MEMORY_EXPORT_FORMAT,
    schemaVersion: 1,
    exportedAt,
    profile: {
      displayName: clean.displayName,
      roleOrContext: clean.roleOrContext,
      customInstructions: clean.customInstructions,
    },
    memories: clean.memories.map((m) => ({ ...m })),
  };
}

export function parsePersonalizationImport(rawJson: string): MemoryExportBundle | null {
  if (typeof rawJson !== 'string' || !rawJson.trim() || rawJson.length > 512_000) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const supportedFormat =
      parsed.format === MEMORY_EXPORT_FORMAT || parsed.format === 'aotg.personalization.v1'
        ? parsed.format
        : null;
    if (!supportedFormat || parsed.schemaVersion !== 1) {
      return null;
    }
    const profileRaw =
      parsed.profile && typeof parsed.profile === 'object'
        ? (parsed.profile as Record<string, unknown>)
        : {};
    const sanitized = sanitizePersonalizationState({
      schemaVersion: 1,
      enabled: true,
      autoExtract: true,
      displayName: profileRaw.displayName,
      roleOrContext: profileRaw.roleOrContext,
      customInstructions: profileRaw.customInstructions,
      memories: Array.isArray(parsed.memories) ? parsed.memories : [],
    });
    const exportedAt =
      typeof parsed.exportedAt === 'number' && Number.isFinite(parsed.exportedAt) && parsed.exportedAt > 0
        ? parsed.exportedAt
        : Date.now();
    return {
      format: supportedFormat,
      schemaVersion: 1,
      exportedAt,
      profile: {
        displayName: sanitized.displayName,
        roleOrContext: sanitized.roleOrContext,
        customInstructions: sanitized.customInstructions,
      },
      memories: sanitized.memories,
    };
  } catch {
    return null;
  }
}

export function mergeImportedPersonalization(
  current: UserPersonalizationState,
  bundle: MemoryExportBundle,
  mode: 'merge' | 'replace' = 'merge',
): UserPersonalizationState {
  const base = sanitizePersonalizationState(current);
  if (mode === 'replace') {
    return sanitizePersonalizationState({
      schemaVersion: PERSONALIZATION_SCHEMA_VERSION,
      enabled: base.enabled,
      autoExtract: base.autoExtract,
      displayName: bundle.profile.displayName,
      roleOrContext: bundle.profile.roleOrContext,
      customInstructions: bundle.profile.customInstructions,
      memories: bundle.memories.map((m) => ({
        ...m,
        source: m.source || 'imported',
      })),
    });
  }

  let mergedMemories = base.memories.map((m) => ({ ...m }));
  for (const incoming of bundle.memories) {
    const existsById = mergedMemories.some((m) => m.id === incoming.id);
    mergedMemories = mergeMemoryItem(mergedMemories, {
      ...incoming,
      source: existsById ? incoming.source : 'imported',
    });
  }

  let customInstructions = base.customInstructions;
  if (!customInstructions && bundle.profile.customInstructions) {
    customInstructions = bundle.profile.customInstructions;
  } else if (
    customInstructions &&
    bundle.profile.customInstructions &&
    !customInstructions.toLowerCase().includes(bundle.profile.customInstructions.toLowerCase())
  ) {
    customInstructions = cleanMultiLine(
      `${customInstructions}\n${bundle.profile.customInstructions}`,
      MAX_CUSTOM_INSTRUCTIONS_CHARS,
    );
  }

  return sanitizePersonalizationState({
    schemaVersion: PERSONALIZATION_SCHEMA_VERSION,
    enabled: base.enabled,
    autoExtract: base.autoExtract,
    displayName: base.displayName || bundle.profile.displayName,
    roleOrContext: base.roleOrContext || bundle.profile.roleOrContext,
    customInstructions,
    memories: mergedMemories,
  });
}

async function migrateLegacyPersonalizationIfNeeded(): Promise<void> {
  if (legacyPersonalizationChecked || typeof NativeChatMemoryStorage?.migrateLegacyJson !== 'function') {
    return;
  }
  legacyPersonalizationChecked = true;
  try {
    const legacy = await AsyncStorage.getItem(PERSONALIZATION_STORAGE_KEY);
    if (legacy) {
      await NativeChatMemoryStorage.migrateLegacyJson('', '', legacy);
      await AsyncStorage.removeItem(PERSONALIZATION_STORAGE_KEY).catch(() => {});
    }
  } catch {
    // Keep non-fatal fallback if native or AsyncStorage check fails
  }
}

export async function loadPersonalizationState(): Promise<UserPersonalizationState> {
  const resultPromise = personalizationQueue.then(async (): Promise<UserPersonalizationState> => {
    if (typeof NativeChatMemoryStorage?.getPersonalizationJson === 'function') {
      try {
        await migrateLegacyPersonalizationIfNeeded();
        const rawNative = await NativeChatMemoryStorage.getPersonalizationJson();
        if (!rawNative) {
          return cloneState(DEFAULT_PERSONALIZATION_STATE);
        }
        const parsed = sanitizePersonalizationState(JSON.parse(rawNative));
        memoryPersonalization = parsed;
        personalizationStorageUnavailable = false;
        return cloneState(parsed);
      } catch {
        // Fall through to AsyncStorage / in-memory fallback
      }
    }

    try {
      const raw = await AsyncStorage.getItem(PERSONALIZATION_STORAGE_KEY);
      personalizationStorageUnavailable = false;
      if (!raw) {
        return cloneState(DEFAULT_PERSONALIZATION_STATE);
      }
      const parsed = sanitizePersonalizationState(JSON.parse(raw));
      memoryPersonalization = parsed;
      return cloneState(parsed);
    } catch {
      personalizationStorageUnavailable = true;
      return cloneState(memoryPersonalization ?? DEFAULT_PERSONALIZATION_STATE);
    }
  });
  personalizationQueue = resultPromise.then(() => undefined, () => undefined);
  return resultPromise;
}

export function savePersonalizationState(state: UserPersonalizationState): Promise<void> {
  const clean = sanitizePersonalizationState(state);
  const serialized = JSON.stringify(clean);
  personalizationQueue = personalizationQueue
    .then(async () => {
      if (typeof NativeChatMemoryStorage?.savePersonalizationJson === 'function') {
        try {
          await migrateLegacyPersonalizationIfNeeded();
          await NativeChatMemoryStorage.savePersonalizationJson(serialized);
          memoryPersonalization = clean;
          personalizationStorageUnavailable = false;
          return;
        } catch {
          // Fall through to AsyncStorage / memory fallback
        }
      }

      try {
        await AsyncStorage.setItem(PERSONALIZATION_STORAGE_KEY, serialized);
        memoryPersonalization = clean;
        personalizationStorageUnavailable = false;
      } catch {
        personalizationStorageUnavailable = true;
        if (personalizationStorageUnavailable) {
          memoryPersonalization = clean;
        }
      }
    })
    .catch(() => {});
  return personalizationQueue;
}
