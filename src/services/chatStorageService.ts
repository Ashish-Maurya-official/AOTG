import AsyncStorage from '@react-native-async-storage/async-storage';
import type { BackgroundRequest, ToolActivity } from '../agentCore/types';

const SESSIONS_STORAGE_KEY = '@aotg/chat_sessions';
const ACTIVE_SESSION_STORAGE_KEY = '@aotg/active_session_id';
const MAX_SESSIONS = 50;

export interface Attachment {
    uri: string;
    name: string;
    type: string;
    size?: number;
}

export interface ChatMessage {
    id: string;
    role: 'user' | 'assistant';
    text: string;
    attachment?: Attachment;
    modelName?: string;
    backend?: string;
    toolActivity?: ToolActivity;
    background?: BackgroundRequest & { id: string; modelId: string; createdAt: number; state: 'pending' | 'done' };
}

export interface ChatSession {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    messages: ChatMessage[];
    modelName?: string;
    backend?: string;
}

// In-memory fallback stores to guarantee zero-crash operation even if native AsyncStorage module is unavailable
let memorySessions: ChatSession[] = [];
let memoryActiveSessionId: string | null = null;
let hasLoggedStorageWarning = false;

/**
 * Reset in-memory storage (used for unit tests).
 */
export function resetMemoryStoreForTesting(): void {
    memorySessions = [];
    memoryActiveSessionId = null;
    hasLoggedStorageWarning = false;
    storageQueue = Promise.resolve();
}

/**
 * Load all persisted chat sessions, sorted with newest first.
 * Falls back to in-memory store if native AsyncStorage is unavailable.
 */
export async function loadSessions(): Promise<ChatSession[]> {
    try {
        const raw = await AsyncStorage.getItem(SESSIONS_STORAGE_KEY);
        if (!raw) return memorySessions;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return memorySessions;
        const sorted = parsed.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        memorySessions = sorted;
        return sorted;
    } catch {
        return memorySessions;
    }
}

let storageQueue: Promise<void> = Promise.resolve();

const backgroundListeners = new Set<(sessionId: string, message: ChatMessage) => void>();
const removalListeners = new Set<(id: string) => void>();

export function onBackgroundMessage(listener: (sessionId: string, message: ChatMessage) => void) {
    backgroundListeners.add(listener);
    return () => { backgroundListeners.delete(listener); };
}

export function onBackgroundRemoval(listener: (id: string) => void) {
    removalListeners.add(listener);
}

function notifyRemoved(previous: ChatSession[], next: ChatSession[]) {
    for (const session of previous) {
        const kept = next.find(item => item.id === session.id);
        if (session === kept) continue;
        for (const { background } of session.messages) {
            if (background?.state === 'pending' && !kept?.messages.some(m => m.background?.id === background.id)) {
                removalListeners.forEach(fn => fn(background.id));
            }
        }
    }
}

// Durable jobs require proof of ownership on disk even when ordinary chat uses its memory fallback.
async function storedSessions(): Promise<ChatSession[]> {
    return JSON.parse(await AsyncStorage.getItem(SESSIONS_STORAGE_KEY) ?? '[]');
}

export async function pendingBackgroundMessages() {
    await storageQueue;
    const sessions = await storedSessions();
    return sessions.flatMap(session => session.messages.flatMap(message =>
        message.background?.state === 'pending' ?
            [{ ...message.background, sessionId: session.id, messageId: message.id }] : []));
}

export function showBackgroundFailure(id: string, text: string) {
    for (const session of memorySessions) {
        const message = session.messages.find(item => item.background?.id === id);
        if (message?.background?.state !== 'pending') continue;
        const updated: ChatMessage = { ...message, text, background: { ...message.background, state: 'done' } };
        session.messages = session.messages.map(item => item === message ? updated : item);
        backgroundListeners.forEach(listener => listener(session.id, updated));
    }
}

export function finishBackgroundMessage(id: string, text: string, eligible: () => boolean = () => true): Promise<void> {
    const operation = storageQueue.then(async () => {
        const sessions = await storedSessions();
        const session = sessions.find(s => s.messages.some(m => m.background?.id === id));
        const message = session?.messages.find(item => item.background?.id === id);
        if (!session || message?.background?.state !== 'pending' || !eligible()) return;
        const updated: ChatMessage = { ...message, text, background: { ...message.background, state: 'done' } };
        session.messages = session.messages.map(item => item === message ? updated : item);
        await AsyncStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
        memorySessions = sessions;
        backgroundListeners.forEach(listener => listener(session.id, updated));
    });
    storageQueue = operation.catch(() => {});
    return operation;
}

/**
 * Persist or update a chat session. Capped at MAX_SESSIONS (50), pruning oldest.
 * Serialized via storageQueue to prevent race conditions during rapid message saving.
 * Seamlessly falls back to in-memory store if native AsyncStorage module is null/unlinked.
 */
export function saveSession(session: ChatSession): Promise<void> {
    storageQueue = storageQueue.then(async () => {
        try {
            const sessions = await loadSessions();
            const previous = sessions.slice();
            const existingIndex = sessions.findIndex((s) => s.id === session.id);
            if (existingIndex >= 0) {
                // Foreground snapshots can predate a background delivery.
                const completed = new Map(sessions[existingIndex].messages.flatMap(m =>
                    m.background?.state === 'done' ? [[m.background.id, m] as const] : []));
                sessions[existingIndex] = completed.size ? { ...session, messages: session.messages.map(m =>
                    m.background?.state === 'pending' ? completed.get(m.background.id) ?? m : m) } : session;
            } else {
                sessions.unshift(session);
            }
            // Keep sorted by updatedAt descending
            sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            const capped = sessions.slice(0, MAX_SESSIONS);
            memorySessions = capped;
            await AsyncStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(capped));
            notifyRemoved(previous, capped);
        } catch (err) {
            if (!hasLoggedStorageWarning) {
                hasLoggedStorageWarning = true;
                console.warn('[chatStorageService] Native AsyncStorage module is unavailable. Using in-memory fallback store:', err);
            }
        }
    }).catch(() => {
        // Prevent unhandled promise rejection in queue
    });
    return storageQueue;
}

/**
 * Delete a specific chat session by ID.
 * Serialized via storageQueue to prevent race conditions.
 */
export function deleteSession(sessionId: string): Promise<void> {
    storageQueue = storageQueue.then(async () => {
        try {
            const sessions = await loadSessions();
            const filtered = sessions.filter((s) => s.id !== sessionId);
            memorySessions = filtered;
            await AsyncStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(filtered));
            notifyRemoved(sessions, filtered);
        } catch (err) {
            if (!hasLoggedStorageWarning) {
                hasLoggedStorageWarning = true;
                console.warn('[chatStorageService] Native AsyncStorage module is unavailable. Using in-memory fallback store:', err);
            }
        }

        try {
            const activeId = await loadActiveSessionId();
            if (activeId === sessionId) {
                await saveActiveSessionId(null);
            }
        } catch {
            // In-memory fallback
            if (memoryActiveSessionId === sessionId) {
                memoryActiveSessionId = null;
            }
        }
    }).catch(() => {
        // Prevent unhandled promise rejection in queue
    });
    return storageQueue;
}

/**
 * Read the ID of the last active chat session.
 */
export async function loadActiveSessionId(): Promise<string | null> {
    try {
        const stored = await AsyncStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
        if (stored) {
            memoryActiveSessionId = stored;
            return stored;
        }
        return memoryActiveSessionId;
    } catch {
        return memoryActiveSessionId;
    }
}

/**
 * Save the ID of the active chat session (or clear it if null).
 */
export async function saveActiveSessionId(sessionId: string | null): Promise<void> {
    memoryActiveSessionId = sessionId;
    try {
        if (sessionId) {
            await AsyncStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, sessionId);
        } else {
            await AsyncStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
        }
    } catch (err) {
        if (!hasLoggedStorageWarning) {
            hasLoggedStorageWarning = true;
            console.warn('[chatStorageService] Native AsyncStorage module is unavailable. Using in-memory fallback store:', err);
        }
    }
}

/**
 * Generate a new ChatSession with an optional initial user message.
 */
export function createSession(
    initialMessage?: ChatMessage,
    modelName?: string,
    backend?: string
): ChatSession {
    const now = Date.now();
    let title = 'New Chat';
    if (initialMessage?.text && initialMessage.text.trim().length > 0) {
        const trimmed = initialMessage.text.trim();
        title = trimmed.length > 32 ? `${trimmed.substring(0, 32)}...` : trimmed;
    } else if (initialMessage?.attachment?.name) {
        title = initialMessage.attachment.name;
    }

    return {
        id: `${now}-${Math.random().toString(36).substring(2, 9)}`,
        title,
        createdAt: now,
        updatedAt: now,
        messages: initialMessage ? [initialMessage] : [],
        modelName,
        backend,
    };
}
