import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ToolActivity } from '../agentCore/types';
import NativeChatMemoryStorage from '../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage';
import { PERSONALIZATION_STORAGE_KEY } from './personalizationService';

const LEGACY_SESSIONS_STORAGE_KEY = '@aotg/chat_sessions';
const SESSION_INDEX_STORAGE_KEY = '@aotg/chat_session_index_v2';
const SESSION_BODY_PREFIX = '@aotg/chat_session_';
const ACTIVE_SESSION_STORAGE_KEY = '@aotg/active_session_id';
export const MAX_SESSIONS = 200;

export interface Attachment {
  uri: string;
  name: string;
  type: string;
  size?: number;
  mediaType?: 'image' | 'video' | 'videoNote';
  duration?: number;
}

export interface MessageMetrics {
  ttftMs?: number;
  decodeTokPerSec?: number;
  prefillTokPerSec?: number;
  prefillTokens?: number;
  decodeTokens?: number;
  wasInterrupted?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachment?: Attachment;
  modelName?: string;
  backend?: string;
  toolActivity?: ToolActivity;
  metrics?: MessageMetrics;
  isError?: boolean;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  titleLocked?: boolean;
  isDefaultTitle?: boolean;
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
  archived?: boolean;
  incognito?: boolean;
  messageCount: number;
  lastPreview: string;
  modelName?: string;
  backend?: string;
  rollingSummary?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  titleLocked?: boolean;
  isDefaultTitle?: boolean;
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
  archived?: boolean;
  incognito?: boolean;
  messageCount?: number;
  lastPreview?: string;
  rollingSummary?: string;
  messages: ChatMessage[];
  modelName?: string;
  backend?: string;
}

type SessionChangeListener = () => void;

const sessionChangeListeners = new Set<SessionChangeListener>();
const memorySessionMap = new Map<string, ChatSession>();
let memoryActiveSessionId: string | null = null;
let asyncStorageUnavailable = false;
let hasLoggedStorageWarning = false;
let legacySqliteMigrated = false;
let storageQueue: Promise<void> = Promise.resolve();

function emitSessionChanges(): void {
  sessionChangeListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore subscriber UI errors
    }
  });
}

export function subscribeSessionChanges(listener: SessionChangeListener): () => void {
  sessionChangeListeners.add(listener);
  return () => {
    sessionChangeListeners.delete(listener);
  };
}

/**
 * Reset in-memory storage (used for unit tests).
 */
const incognitoSessionsMap = new Map<string, ChatSession>();

export function isIncognitoSessionId(sessionId: string | null | undefined): boolean {
  return Boolean(sessionId && incognitoSessionsMap.has(sessionId));
}

export function clearIncognitoSessions(): void {
  incognitoSessionsMap.clear();
}

export function resetMemoryStoreForTesting(): void {
  memorySessionMap.clear();
  incognitoSessionsMap.clear();
  memoryActiveSessionId = null;
  asyncStorageUnavailable = false;
  hasLoggedStorageWarning = false;
  legacySqliteMigrated = false;
  storageQueue = Promise.resolve();
  sessionChangeListeners.clear();
}

function logStorageFallbackWarning(err: unknown): void {
  if (!hasLoggedStorageWarning) {
    hasLoggedStorageWarning = true;
    console.warn('[chatStorageService] Storage fallback active:', err);
  }
}

function hasNativeDb(): boolean {
  return (
    typeof NativeChatMemoryStorage?.listSessionIndexJson === 'function' &&
    typeof NativeChatMemoryStorage?.upsertSessionJson === 'function'
  );
}

function enqueueStorage<T>(fn: () => Promise<T>): Promise<T> {
  const result = storageQueue.then(fn);
  storageQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export const UNTITLED_CHAT_FALLBACK = 'New Chat';

export function deriveSessionTitleInfo(
  text?: string,
  attachmentName?: string,
): { title: string; isDefaultTitle: boolean } {
  const cleaned = (text || '')
    .replace(/^[#>*\-\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length > 0) {
    return {
      title: cleaned.length > 32 ? `${cleaned.substring(0, 32)}...` : cleaned,
      isDefaultTitle: false,
    };
  }
  const att = attachmentName?.trim();
  if (att) {
    return { title: att, isDefaultTitle: false };
  }
  return { title: UNTITLED_CHAT_FALLBACK, isDefaultTitle: true };
}

export function deriveSessionTitle(text?: string, attachmentName?: string): string {
  return deriveSessionTitleInfo(text, attachmentName).title;
}

export function isUntitledSession(session: {
  title?: string;
  titleLocked?: boolean;
  isDefaultTitle?: boolean;
}): boolean {
  if (session.titleLocked) return false;
  if (session.isDefaultTitle) return true;
  const trimmed = (session.title || '').trim();
  return trimmed.length === 0 || trimmed === UNTITLED_CHAT_FALLBACK;
}

export function deriveLastPreview(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || msg.id.endsWith('-ctx') || msg.id.endsWith('-warn')) continue;
    const clean = (msg.text || '').replace(/\s+/g, ' ').trim();
    if (clean.length > 0) {
      return clean.length <= 90 ? clean : `${clean.slice(0, 89).trimEnd()}…`;
    }
    if (msg.attachment?.name?.trim()) {
      return `[Attachment: ${msg.attachment.name.trim()}]`;
    }
  }
  return '';
}

function toSummary(session: ChatSession): ChatSessionSummary {
  const hasExplicitTitle = Boolean(session.title && session.title.trim().length > 0);
  const derivedDefault =
    Boolean(session.isDefaultTitle && !session.titleLocked) || !hasExplicitTitle;
  return {
    id: session.id,
    title: hasExplicitTitle ? session.title : UNTITLED_CHAT_FALLBACK,
    ...(session.titleLocked ? { titleLocked: true } : {}),
    ...(derivedDefault ? { isDefaultTitle: true } : {}),
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    ...(session.pinned ? { pinned: true } : {}),
    ...(session.archived ? { archived: true } : {}),
    messageCount: session.messages.length,
    lastPreview: session.lastPreview ?? deriveLastPreview(session.messages),
    ...(session.modelName ? { modelName: session.modelName } : {}),
    ...(session.backend ? { backend: session.backend } : {}),
    ...(session.rollingSummary ? { rollingSummary: session.rollingSummary } : {}),
  };
}

function sortSessionsByOrder<T extends { pinned?: boolean; updatedAt?: number; createdAt?: number }>(
  list: T[],
): T[] {
  return [...list].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
  });
}

function sortSessionsByUpdatedDesc<T extends { updatedAt?: number; createdAt?: number }>(
  list: T[],
): T[] {
  return [...list].sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0),
  );
}

async function readFallbackSessionsMap(): Promise<Map<string, ChatSession>> {
  try {
    const rawIndex = await AsyncStorage.getItem(SESSION_INDEX_STORAGE_KEY);
    if (rawIndex) {
      const summaries = JSON.parse(rawIndex);
      if (Array.isArray(summaries)) {
        const entries = await Promise.all(
          summaries.map(async (summary: ChatSessionSummary) => {
            if (!summary?.id) return null;
            const rawBody = await AsyncStorage.getItem(`${SESSION_BODY_PREFIX}${summary.id}`);
            if (rawBody) {
              try {
                const body = JSON.parse(rawBody) as ChatSession;
                return { ...summary, ...body, messages: Array.isArray(body.messages) ? body.messages : [] };
              } catch {
                return { ...summary, messages: [] };
              }
            }
            return { ...summary, messages: [] };
          }),
        );
        const map = new Map<string, ChatSession>();
        entries.forEach((s) => {
          if (s?.id) map.set(s.id, s);
        });
        memorySessionMap.clear();
        map.forEach((val, key) => memorySessionMap.set(key, val));
        asyncStorageUnavailable = false;
        return map;
      }
    }

    const legacyRaw = await AsyncStorage.getItem(LEGACY_SESSIONS_STORAGE_KEY);
    asyncStorageUnavailable = false;
    if (!legacyRaw) {
      return new Map();
    }
    const parsed = JSON.parse(legacyRaw);
    if (!Array.isArray(parsed)) {
      return new Map();
    }
    const map = new Map<string, ChatSession>();
    parsed.forEach((rawSession: ChatSession) => {
      if (rawSession?.id) {
        map.set(rawSession.id, {
          ...rawSession,
          messages: Array.isArray(rawSession.messages) ? rawSession.messages : [],
        });
      }
    });
    return map;
  } catch (err) {
    asyncStorageUnavailable = true;
    logStorageFallbackWarning(err);
    return new Map(memorySessionMap);
  }
}

async function readFallbackIndexOnly(): Promise<ChatSessionSummary[]> {
  try {
    const rawIndex = await AsyncStorage.getItem(SESSION_INDEX_STORAGE_KEY);
    asyncStorageUnavailable = false;
    if (rawIndex) {
      const parsed = JSON.parse(rawIndex);
      if (Array.isArray(parsed)) {
        return sortSessionsByOrder(
          parsed.filter((item): item is ChatSessionSummary => Boolean(item && item.id)),
        );
      }
    }
    const legacyRaw = await AsyncStorage.getItem(LEGACY_SESSIONS_STORAGE_KEY);
    if (!legacyRaw) return [];
    const legacyParsed = JSON.parse(legacyRaw);
    if (!Array.isArray(legacyParsed)) return [];
    return sortSessionsByOrder(
      legacyParsed
        .filter((s): s is ChatSession => Boolean(s && s.id))
        .map((s) => toSummary({ ...s, messages: Array.isArray(s.messages) ? s.messages : [] })),
    );
  } catch (err) {
    asyncStorageUnavailable = true;
    logStorageFallbackWarning(err);
    return sortSessionsByOrder(Array.from(memorySessionMap.values()).map(toSummary));
  }
}

async function persistFallbackIndex(summaries: ChatSessionSummary[]): Promise<void> {
  await AsyncStorage.setItem(SESSION_INDEX_STORAGE_KEY, JSON.stringify(summaries));
  await AsyncStorage.removeItem(LEGACY_SESSIONS_STORAGE_KEY).catch(() => {});
}

function pruneFallbackMap(map: Map<string, ChatSession>): string[] {
  if (map.size <= MAX_SESSIONS) return [];
  const candidates = Array.from(map.values())
    .filter((s) => !s.pinned)
    .sort((a, b) => {
      const archDiff = Number(Boolean(b.archived)) - Number(Boolean(a.archived));
      if (archDiff !== 0) return archDiff;
      return (a.updatedAt || a.createdAt || 0) - (b.updatedAt || b.createdAt || 0);
    });
  const removedIds: string[] = [];
  let excess = map.size - MAX_SESSIONS;
  for (const item of candidates) {
    if (excess <= 0) break;
    map.delete(item.id);
    removedIds.push(item.id);
    excess -= 1;
  }
  return removedIds;
}

async function ensureLegacyMigratedToSqlite(): Promise<void> {
  if (legacySqliteMigrated || !hasNativeDb()) return;
  legacySqliteMigrated = true;
  try {
    const legacyMap = await readFallbackSessionsMap();
    const legacyList = Array.from(legacyMap.values());
    const legacyActive = (await AsyncStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)) || '';
    const legacyPers = (await AsyncStorage.getItem(PERSONALIZATION_STORAGE_KEY)) || '';
    if (legacyList.length > 0 || legacyActive || legacyPers) {
      await NativeChatMemoryStorage!.migrateLegacyJson(
        legacyList.length > 0 ? JSON.stringify(legacyList) : '',
        legacyActive,
        legacyPers,
      );
      await Promise.all([
        AsyncStorage.removeItem(LEGACY_SESSIONS_STORAGE_KEY).catch(() => {}),
        AsyncStorage.removeItem(SESSION_INDEX_STORAGE_KEY).catch(() => {}),
        AsyncStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY).catch(() => {}),
        AsyncStorage.removeItem(PERSONALIZATION_STORAGE_KEY).catch(() => {}),
        ...legacyList.map((s) => AsyncStorage.removeItem(`${SESSION_BODY_PREFIX}${s.id}`).catch(() => {})),
      ]);
    }
  } catch {
    // Non-fatal migration failure; fallback stays safe
  }
}

/**
 * Load lightweight session metadata sorted with pinned first, then updatedAt descending.
 */
export function loadSessionIndex(): Promise<ChatSessionSummary[]> {
  return enqueueStorage(async () => {
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        const raw = await NativeChatMemoryStorage!.listSessionIndexJson();
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? sortSessionsByOrder(parsed) : [];
      } catch {
        // Fall through to AsyncStorage fallback
      }
    }
    return readFallbackIndexOnly();
  });
}

/**
 * Load a single full session by ID.
 */
export function loadSessionById(sessionId: string): Promise<ChatSession | null> {
  return enqueueStorage(async () => {
    if (!sessionId) return null;
    if (incognitoSessionsMap.has(sessionId)) {
      return incognitoSessionsMap.get(sessionId) ?? null;
    }
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        const raw = await NativeChatMemoryStorage!.getSessionJson(sessionId);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as ChatSession;
        return parsed?.id ? parsed : null;
      } catch {
        // Fall through
      }
    }
    try {
      const rawBody = await AsyncStorage.getItem(`${SESSION_BODY_PREFIX}${sessionId}`);
      asyncStorageUnavailable = false;
      if (rawBody) {
        return JSON.parse(rawBody) as ChatSession;
      }
      const map = await readFallbackSessionsMap();
      return map.get(sessionId) ?? null;
    } catch {
      asyncStorageUnavailable = true;
      return memorySessionMap.get(sessionId) ?? null;
    }
  });
}

/**
 * Load all persisted chat sessions sorted newest-first by updatedAt.
 */
export function loadSessions(): Promise<ChatSession[]> {
  return enqueueStorage(async () => {
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        const raw = await NativeChatMemoryStorage!.exportAllSessionsJson();
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? sortSessionsByUpdatedDesc(parsed) : [];
      } catch {
        // Fall through
      }
    }
    if (asyncStorageUnavailable && memorySessionMap.size > 0) {
      return sortSessionsByUpdatedDesc(Array.from(memorySessionMap.values()));
    }
    const map = await readFallbackSessionsMap();
    return sortSessionsByUpdatedDesc(Array.from(map.values()));
  });
}

/**
 * Persist or update a chat session, preserving existing metadata flags when omitted.
 */
export function saveSession(session: ChatSession): Promise<void> {
  return enqueueStorage(async () => {
    if (session.incognito) {
      const sanitized: ChatSession = {
        ...session,
        incognito: true,
        messages: Array.isArray(session.messages) ? session.messages : [],
        messageCount: Array.isArray(session.messages) ? session.messages.length : 0,
        lastPreview: session.lastPreview ?? deriveLastPreview(session.messages || []),
      };
      incognitoSessionsMap.set(sanitized.id, sanitized);
      emitSessionChanges();
      return;
    }
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        await NativeChatMemoryStorage!.upsertSessionJson(JSON.stringify(session));
        emitSessionChanges();
        return;
      } catch {
        // Fall through
      }
    }

    const map = await readFallbackSessionsMap();
    const existing = map.get(session.id);
    const merged: ChatSession = {
      ...existing,
      ...session,
      titleLocked: session.titleLocked ?? existing?.titleLocked,
      pinned: session.pinned ?? existing?.pinned,
      archived: session.archived ?? existing?.archived,
      rollingSummary:
        session.rollingSummary !== undefined ? session.rollingSummary : existing?.rollingSummary,
      messages: Array.isArray(session.messages) ? session.messages : [],
      messageCount: Array.isArray(session.messages) ? session.messages.length : 0,
      lastPreview: session.lastPreview ?? deriveLastPreview(session.messages || []),
    };
    map.set(merged.id, merged);
    const droppedIds = pruneFallbackMap(map);

    memorySessionMap.clear();
    map.forEach((val, key) => memorySessionMap.set(key, val));

    try {
      await AsyncStorage.setItem(`${SESSION_BODY_PREFIX}${merged.id}`, JSON.stringify(merged));
      const indexList = sortSessionsByOrder(Array.from(map.values()).map(toSummary));
      await persistFallbackIndex(indexList);
      for (const droppedId of droppedIds) {
        await AsyncStorage.removeItem(`${SESSION_BODY_PREFIX}${droppedId}`).catch(() => {});
      }
      asyncStorageUnavailable = false;
    } catch (err) {
      asyncStorageUnavailable = true;
      logStorageFallbackWarning(err);
    }
    emitSessionChanges();
  }).catch(() => {});
}

async function patchSessionFields(
  sessionId: string,
  patch: Partial<Pick<ChatSessionSummary, 'title' | 'titleLocked' | 'pinned' | 'archived' | 'rollingSummary'>>,
): Promise<ChatSessionSummary | null> {
  return enqueueStorage(async () => {
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        const raw = await NativeChatMemoryStorage!.updateSessionFieldsJson(
          sessionId,
          JSON.stringify(patch),
        );
        if (!raw) return null;
        emitSessionChanges();
        return JSON.parse(raw) as ChatSessionSummary;
      } catch {
        // Fall through
      }
    }

    const map = await readFallbackSessionsMap();
    const existing = map.get(sessionId);
    if (!existing) return null;

    const updated: ChatSession = {
      ...existing,
      ...(patch.title !== undefined && patch.title.trim() ? { title: patch.title.trim() } : {}),
      ...(patch.titleLocked !== undefined ? { titleLocked: patch.titleLocked } : {}),
      ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
      ...(patch.rollingSummary !== undefined ? { rollingSummary: patch.rollingSummary } : {}),
    };
    map.set(sessionId, updated);
    memorySessionMap.set(sessionId, updated);

    try {
      await AsyncStorage.setItem(`${SESSION_BODY_PREFIX}${sessionId}`, JSON.stringify(updated));
      await persistFallbackIndex(sortSessionsByOrder(Array.from(map.values()).map(toSummary)));
      asyncStorageUnavailable = false;
    } catch (err) {
      asyncStorageUnavailable = true;
      logStorageFallbackWarning(err);
    }

    emitSessionChanges();
    return toSummary(updated);
  });
}

export async function renameSession(
  sessionId: string,
  newTitle: string,
): Promise<ChatSessionSummary | null> {
  const clean = newTitle.replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return patchSessionFields(sessionId, {
    title: clean.length > 64 ? `${clean.slice(0, 63).trimEnd()}…` : clean,
    titleLocked: true,
  });
}

export async function togglePinSession(sessionId: string): Promise<boolean> {
  const index = await loadSessionIndex();
  const current = index.find((s) => s.id === sessionId);
  if (!current) return false;
  const nextPinned = !current.pinned;
  const updated = await patchSessionFields(sessionId, { pinned: nextPinned });
  return Boolean(updated?.pinned);
}

export async function toggleArchiveSession(sessionId: string): Promise<boolean> {
  const index = await loadSessionIndex();
  const current = index.find((s) => s.id === sessionId);
  if (!current) return false;
  const nextArchived = !current.archived;
  const updated = await patchSessionFields(sessionId, { archived: nextArchived });
  return Boolean(updated?.archived);
}

export async function updateSessionSummary(
  sessionId: string,
  rollingSummary: string,
): Promise<void> {
  await patchSessionFields(sessionId, { rollingSummary: rollingSummary.trim() });
}

export function searchSessions(
  query: string,
  opts: { includeArchived?: boolean } = {},
): Promise<ChatSessionSummary[]> {
  const includeArchived = Boolean(opts.includeArchived);
  return enqueueStorage(async () => {
    const trimmed = query.trim();
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        const raw = await NativeChatMemoryStorage!.searchSessionsJson(trimmed, includeArchived);
        const parsed = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? sortSessionsByOrder(parsed) : [];
      } catch {
        // Fall through
      }
    }

    const map = await readFallbackSessionsMap();
    const needle = trimmed.toLowerCase();
    const list = Array.from(map.values()).filter((s) => {
      if (!includeArchived && s.archived) return false;
      if (!needle) return true;
      if ((s.title || '').toLowerCase().includes(needle)) return true;
      if ((s.rollingSummary || '').toLowerCase().includes(needle)) return true;
      return (s.messages || []).some((m) => (m.text || '').toLowerCase().includes(needle));
    });
    return sortSessionsByOrder(list.map(toSummary));
  });
}

export function formatSessionAsMarkdown(session: ChatSession): string {
  const header = `# ${session.title || 'Untitled Chat'}\n`;
  const lines = (session.messages || [])
    .filter((m) => m && !m.id.endsWith('-ctx') && !m.id.endsWith('-warn'))
    .map((m) => {
      const speaker =
        m.role === 'user' ? 'User' : `Assistant${m.modelName ? ` (${m.modelName})` : ''}`;
      const body =
        (m.text || '').trim() ||
        (m.attachment?.name ? `[Attachment: ${m.attachment.name}]` : '');
      return `## ${speaker}\n${body}`;
    });
  return [header, ...lines].join('\n\n').trim();
}

/**
 * Delete a specific chat session by ID.
 */
export function deleteSession(sessionId: string): Promise<void> {
  return enqueueStorage(async () => {
    if (incognitoSessionsMap.delete(sessionId)) {
      if (memoryActiveSessionId === sessionId) {
        memoryActiveSessionId = null;
      }
      emitSessionChanges();
      return;
    }
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        await NativeChatMemoryStorage!.deleteSession(sessionId);
        emitSessionChanges();
        return;
      } catch {
        // Fall through
      }
    }

    const map = await readFallbackSessionsMap();
    map.delete(sessionId);
    memorySessionMap.delete(sessionId);

    try {
      await AsyncStorage.removeItem(`${SESSION_BODY_PREFIX}${sessionId}`);
      await persistFallbackIndex(sortSessionsByOrder(Array.from(map.values()).map(toSummary)));
      const activeId = await AsyncStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
      if (activeId === sessionId) {
        memoryActiveSessionId = null;
        await AsyncStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
      }
      asyncStorageUnavailable = false;
    } catch (err) {
      asyncStorageUnavailable = true;
      logStorageFallbackWarning(err);
      if (memoryActiveSessionId === sessionId) {
        memoryActiveSessionId = null;
      }
    }
    emitSessionChanges();
  }).catch(() => {});
}

/**
 * Atomically remove all saved conversations and clear active session state.
 */
export function clearAllSessions(): Promise<void> {
  return enqueueStorage(async () => {
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        await NativeChatMemoryStorage!.clearAllSessions();
        memorySessionMap.clear();
        memoryActiveSessionId = null;
        emitSessionChanges();
        return;
      } catch {
        // Fall through
      }
    }

    const map = await readFallbackSessionsMap();
    const ids = Array.from(map.keys());
    memorySessionMap.clear();
    memoryActiveSessionId = null;

    try {
      await Promise.all([
        AsyncStorage.removeItem(SESSION_INDEX_STORAGE_KEY),
        AsyncStorage.removeItem(LEGACY_SESSIONS_STORAGE_KEY),
        AsyncStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY),
        ...ids.map((id) => AsyncStorage.removeItem(`${SESSION_BODY_PREFIX}${id}`)),
      ]);
      asyncStorageUnavailable = false;
    } catch (err) {
      asyncStorageUnavailable = true;
      logStorageFallbackWarning(err);
    }
    emitSessionChanges();
  }).catch(() => {});
}

/**
 * Read the ID of the last active chat session.
 */
export function loadActiveSessionId(): Promise<string | null> {
  return enqueueStorage(async () => {
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        const stored = await NativeChatMemoryStorage!.getActiveSessionId();
        const normalized = stored ? stored : null;
        memoryActiveSessionId = normalized;
        return normalized;
      } catch {
        // Fall through
      }
    }

    try {
      const stored = await AsyncStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
      asyncStorageUnavailable = false;
      memoryActiveSessionId = stored || null;
      return memoryActiveSessionId;
    } catch {
      asyncStorageUnavailable = true;
      return memoryActiveSessionId;
    }
  });
}

/**
 * Save the ID of the active chat session (or clear it if null).
 */
export function saveActiveSessionId(sessionId: string | null): Promise<void> {
  return enqueueStorage(async () => {
    memoryActiveSessionId = sessionId;
    if (sessionId && incognitoSessionsMap.has(sessionId)) {
      return;
    }
    if (hasNativeDb()) {
      try {
        await ensureLegacyMigratedToSqlite();
        await NativeChatMemoryStorage!.setActiveSessionId(sessionId ?? '');
        return;
      } catch {
        // Fall through
      }
    }

    try {
      if (sessionId) {
        await AsyncStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, sessionId);
      } else {
        await AsyncStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
      }
      asyncStorageUnavailable = false;
    } catch (err) {
      asyncStorageUnavailable = true;
      logStorageFallbackWarning(err);
    }
  });
}

/**
 * Generate a new ChatSession with an optional initial user message.
 */
export function createSession(
  initialMessage?: ChatMessage,
  modelName?: string,
  backend?: string,
  options?: { incognito?: boolean },
): ChatSession {
  const now = Date.now();
  const messages = initialMessage ? [initialMessage] : [];
  const derived = options?.incognito
    ? { title: 'Temporary chat', isDefaultTitle: false }
    : deriveSessionTitleInfo(initialMessage?.text, initialMessage?.attachment?.name);

  return {
    id: `${options?.incognito ? 'incog-' : ''}${now}-${Math.random().toString(36).substring(2, 9)}`,
    title: derived.title,
    ...(derived.isDefaultTitle ? { isDefaultTitle: true } : {}),
    createdAt: now,
    updatedAt: now,
    pinned: false,
    archived: false,
    ...(options?.incognito ? { incognito: true } : {}),
    messageCount: messages.length,
    lastPreview: deriveLastPreview(messages),
    messages,
    modelName,
    backend,
  };
}

function buildSessionsArchiveEnvelope(sessions: ChatSession[]): string {
  return JSON.stringify(
    {
      format: 'chat_backup_v1',
      exportedAt: Date.now(),
      sessionCount: sessions.length,
      sessions,
    },
    null,
    2,
  );
}

export async function exportAllSessionsArchiveJson(): Promise<string> {
  const sessions = (await loadSessions()).filter((s) => !s.incognito);
  return buildSessionsArchiveEnvelope(sessions);
}

export async function exportSelectedSessionsArchiveJson(
  sessionIds: string[],
): Promise<string> {
  const uniqueIds = Array.from(new Set(sessionIds.filter(Boolean)));
  const sessions: ChatSession[] = [];
  for (const id of uniqueIds) {
    const loaded = await loadSessionById(id);
    if (loaded && !loaded.incognito) {
      sessions.push(loaded);
    }
  }
  return buildSessionsArchiveEnvelope(sessions);
}

export async function duplicateSession(sessionId: string): Promise<ChatSession | null> {
  const source = await loadSessionById(sessionId);
  if (!source) return null;
  const now = Date.now();
  const template = createSession(
    { id: `dup_${now}`, role: 'user', text: source.title || 'New Chat' },
    source.modelName,
    source.backend,
    source.incognito ? { incognito: true } : undefined,
  );
  const baseTitle =
    (source.title || 'New Chat').replace(/\s+\(Copy\)$/i, '').trim() || 'New Chat';
  const copyTitleRaw = `${baseTitle} (Copy)`;
  const copyTitle =
    copyTitleRaw.length > 64 ? `${copyTitleRaw.slice(0, 63).trimEnd()}…` : copyTitleRaw;
  const cloned: ChatSession = {
    ...source,
    id: template.id,
    title: copyTitle,
    titleLocked: true,
    pinned: false,
    archived: false,
    createdAt: now,
    updatedAt: now,
    messages: Array.isArray(source.messages)
      ? source.messages.map((m) => ({ ...m }))
      : [],
  };
  await saveSession(cloned);
  return cloned;
}

export async function importSessionsArchiveJson(
  rawJson: string,
): Promise<{ importedCount: number; skippedCount: number }> {
  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('This file doesn’t contain a list of chats. Choose a chat backup and try again.');
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.sessions)
      ? parsed.sessions
      : null;
  if (!rawList) {
    throw new Error('This file doesn’t contain a list of chats. Choose a chat backup and try again.');
  }
  let importedCount = 0;
  let skippedCount = 0;
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !Array.isArray(item.messages)) {
      skippedCount++;
      continue;
    }
    const clean: ChatSession = {
      id: item.id,
      title: typeof item.title === 'string' && item.title.trim() ? item.title : 'Imported Chat',
      titleLocked: Boolean(item.titleLocked),
      createdAt: Number(item.createdAt) || Date.now(),
      updatedAt: Number(item.updatedAt) || Date.now(),
      pinned: Boolean(item.pinned),
      archived: Boolean(item.archived),
      rollingSummary: typeof item.rollingSummary === 'string' ? item.rollingSummary : '',
      messages: item.messages,
      modelName: typeof item.modelName === 'string' ? item.modelName : undefined,
      backend: typeof item.backend === 'string' ? item.backend : undefined,
    };
    await saveSession(clean);
    importedCount++;
  }
  return { importedCount, skippedCount };
}
