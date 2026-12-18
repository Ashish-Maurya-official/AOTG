import AsyncStorage from '@react-native-async-storage/async-storage';
import NativeChatMemoryStorage from '../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage';
import {
    MAX_SESSIONS,
    loadSessionIndex,
    loadSessionById,
    loadSessions,
    saveSession,
    renameSession,
    togglePinSession,
    toggleArchiveSession,
    updateSessionSummary,
    searchSessions,
    formatSessionAsMarkdown,
    deleteSession,
    clearAllSessions,
    loadActiveSessionId,
    saveActiveSessionId,
    createSession,
    isUntitledSession,
    subscribeSessionChanges,
    resetMemoryStoreForTesting,
    ChatSession,
} from '../chatStorageService';

jest.mock('@react-native-async-storage/async-storage', () => ({
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
}));

jest.mock('../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage', () => ({
    __esModule: true,
    default: undefined,
}));

const nativeModuleHost = require('../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage');

describe('chatStorageService', () => {
    let kvStore: Map<string, string>;

    beforeEach(() => {
        jest.clearAllMocks();
        nativeModuleHost.default = undefined;
        resetMemoryStoreForTesting();
        kvStore = new Map();
        (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) =>
            kvStore.has(key) ? kvStore.get(key)! : null,
        );
        (AsyncStorage.setItem as jest.Mock).mockImplementation(async (key: string, val: string) => {
            kvStore.set(key, val);
        });
        (AsyncStorage.removeItem as jest.Mock).mockImplementation(async (key: string) => {
            kvStore.delete(key);
        });
    });

    it('creates a session with trimmed auto-title', () => {
        const session = createSession({
            id: '1',
            role: 'user',
            text: 'How do I optimize React Native performance on low memory devices?',
        });
        expect(session.id).toBeDefined();
        expect(session.title.length).toBeLessThanOrEqual(35); // 32 chars + '...'
        expect(session.messages).toHaveLength(1);
    });

    it('creates a session with attachment name as fallback title', () => {
        const session = createSession({
            id: '2',
            role: 'user',
            text: '',
            attachment: {
                uri: 'file://path',
                name: 'document.pdf',
                type: 'application/pdf',
            },
        });
        expect(session.title).toBe('document.pdf');
    });

    it('loads legacy sessions sorted by updatedAt descending', async () => {
        const mockSessions: ChatSession[] = [
            { id: '1', title: 'Older', createdAt: 100, updatedAt: 200, messages: [] },
            { id: '2', title: 'Newer', createdAt: 100, updatedAt: 500, messages: [] },
        ];
        kvStore.set('@aotg/chat_sessions', JSON.stringify(mockSessions));

        const result = await loadSessions();
        expect(result).toHaveLength(2);
        expect(result[0].id).toBe('2');
        expect(result[1].id).toBe('1');
    });

    it('saves sharded v2 sessions, migrates legacy list, caps at MAX_SESSIONS, and preserves pinned', async () => {
        const existing: ChatSession[] = [
            {
                id: 'pinned-oldest',
                title: 'Pinned Important',
                createdAt: 1,
                updatedAt: 1,
                pinned: true,
                messages: [],
            },
            ...Array.from({ length: MAX_SESSIONS - 1 }, (_, i) => ({
                id: `session-${i}`,
                title: `Session ${i}`,
                createdAt: 1000 + i,
                updatedAt: 1000 + i,
                messages: [],
            })),
        ];
        kvStore.set('@aotg/chat_sessions', JSON.stringify(existing));

        const newSession: ChatSession = {
            id: 'session-new',
            title: 'Brand New Session',
            createdAt: 999999,
            updatedAt: 999999,
            messages: [{ id: 'm1', role: 'user', text: 'Hello SQLite architecture' }],
        };

        await saveSession(newSession);

        expect(kvStore.has('@aotg/chat_sessions')).toBe(false);
        expect(kvStore.has('@aotg/chat_session_session-0')).toBe(false);
        expect(kvStore.has('@aotg/chat_session_session-new')).toBe(true);
        const indexList = JSON.parse(kvStore.get('@aotg/chat_session_index_v2')!);
        expect(indexList).toHaveLength(MAX_SESSIONS);
        expect(indexList.some((s: ChatSession) => s.id === 'pinned-oldest')).toBe(true);
        expect(indexList.some((s: ChatSession) => s.id === 'session-new')).toBe(true);
    });

    it('deletes session shard and clears activeSessionId if matching', async () => {
        const s1: ChatSession = { id: 'session-1', title: 'Session 1', createdAt: 100, updatedAt: 100, messages: [] };
        const s2: ChatSession = { id: 'session-2', title: 'Session 2', createdAt: 200, updatedAt: 200, messages: [] };
        await saveSession(s1);
        await saveSession(s2);
        kvStore.set('@aotg/active_session_id', 'session-1');

        await deleteSession('session-1');

        expect(kvStore.has('@aotg/chat_session_session-1')).toBe(false);
        expect(kvStore.has('@aotg/chat_session_session-2')).toBe(true);
        const indexList = JSON.parse(kvStore.get('@aotg/chat_session_index_v2')!);
        expect(indexList).toHaveLength(1);
        expect(indexList[0].id).toBe('session-2');
        expect(AsyncStorage.removeItem).toHaveBeenCalledWith('@aotg/active_session_id');
    });

    it('preserves metadata across message saves and supports rename, pin, archive, summary, search, markdown, and clearAllSessions', async () => {
        const listener = jest.fn();
        const unsubscribe = subscribeSessionChanges(listener);

        await saveSession({
            id: 's-meta',
            title: 'Original',
            createdAt: 100,
            updatedAt: 100,
            messages: [{ id: 'u1', role: 'user', text: 'Working on Kotlin SQLite FTS4' }],
        });

        await renameSession('s-meta', 'SQLite Architecture Notes');
        await togglePinSession('s-meta');
        await updateSessionSummary('s-meta', 'User discussed SQLite FTS4 design.');

        // Subsequent saveSession without metadata flags must preserve pinned/titleLocked/rollingSummary
        await saveSession({
            id: 's-meta',
            title: 'SQLite Architecture Notes',
            createdAt: 100,
            updatedAt: 500,
            messages: [
                { id: 'u1', role: 'user', text: 'Working on Kotlin SQLite FTS4' },
                { id: 'a1-ctx', role: 'assistant', text: 'context note' },
                { id: 'a1', role: 'assistant', text: 'FTS4 unicode61 tokenizer works well.', modelName: 'Gemma' },
            ],
        });

        const reloaded = await loadSessionById('s-meta');
        expect(reloaded?.pinned).toBe(true);
        expect(reloaded?.titleLocked).toBe(true);
        expect(reloaded?.rollingSummary).toBe('User discussed SQLite FTS4 design.');

        const md = formatSessionAsMarkdown(reloaded!);
        expect(md).toContain('# SQLite Architecture Notes');
        expect(md).toContain('## User\nWorking on Kotlin SQLite FTS4');
        expect(md).toContain('## Assistant (Gemma)\nFTS4 unicode61 tokenizer works well.');
        expect(md).not.toContain('context note');

        const hits = await searchSessions('unicode61');
        expect(hits).toHaveLength(1);
        expect(hits[0].id).toBe('s-meta');

        await toggleArchiveSession('s-meta');
        expect(await searchSessions('unicode61', { includeArchived: false })).toHaveLength(0);
        expect(await searchSessions('unicode61', { includeArchived: true })).toHaveLength(1);

        const idx = await loadSessionIndex();
        expect(idx[0].archived).toBe(true);

        await clearAllSessions();
        expect(await loadSessionIndex()).toEqual([]);
        expect(listener).toHaveBeenCalled();
        unsubscribe();
    });

    it('delegates to NativeChatMemoryStorage SQLite bridge and migrates legacy shards cleanly', async () => {
        kvStore.set(
            '@aotg/chat_sessions',
            JSON.stringify([{ id: 'legacy-1', title: 'Legacy Chat', createdAt: 1, updatedAt: 2, messages: [] }]),
        );
        kvStore.set('@aotg/active_session_id', 'legacy-1');

        const nativeMock: Partial<NonNullable<typeof NativeChatMemoryStorage>> = {
            migrateLegacyJson: jest.fn(async () => true),
            listSessionIndexJson: jest.fn(async () =>
                JSON.stringify([{ id: 'legacy-1', title: 'Legacy Chat', createdAt: 1, updatedAt: 2, messageCount: 0, lastPreview: '' }]),
            ),
            getSessionJson: jest.fn(async (id: string) =>
                id === 'legacy-1'
                    ? JSON.stringify({ id: 'legacy-1', title: 'Legacy Chat', createdAt: 1, updatedAt: 2, messages: [] })
                    : '',
            ),
            upsertSessionJson: jest.fn(async () => true),
            updateSessionFieldsJson: jest.fn(async () =>
                JSON.stringify({ id: 'legacy-1', title: 'Renamed SQLite', titleLocked: true, createdAt: 1, updatedAt: 2, messageCount: 0, lastPreview: '' }),
            ),
            searchSessionsJson: jest.fn(async () => JSON.stringify([])),
            deleteSession: jest.fn(async () => true),
            clearAllSessions: jest.fn(async () => true),
            getActiveSessionId: jest.fn(async () => 'legacy-1'),
            setActiveSessionId: jest.fn(async () => true),
            exportAllSessionsJson: jest.fn(async () => JSON.stringify([])),
        };
        nativeModuleHost.default = nativeMock;

        const idx = await loadSessionIndex();
        expect(nativeMock.migrateLegacyJson).toHaveBeenCalledTimes(1);
        expect(kvStore.has('@aotg/chat_sessions')).toBe(false);
        expect(kvStore.has('@aotg/active_session_id')).toBe(false);
        expect(idx).toHaveLength(1);

        await renameSession('legacy-1', 'Renamed SQLite');
        expect(nativeMock.updateSessionFieldsJson).toHaveBeenCalledWith(
            'legacy-1',
            JSON.stringify({ title: 'Renamed SQLite', titleLocked: true }),
        );

        await searchSessions('query', { includeArchived: true });
        expect(nativeMock.searchSessionsJson).toHaveBeenCalledWith('query', true);

        expect(await loadActiveSessionId()).toBe('legacy-1');
        await saveActiveSessionId('next-1');
        expect(nativeMock.setActiveSessionId).toHaveBeenCalledWith('next-1');

        await clearAllSessions();
        expect(nativeMock.clearAllSessions).toHaveBeenCalledTimes(1);
    });

    it('saves and loads activeSessionId correctly', async () => {
        (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('test-session-id');
        const activeId = await loadActiveSessionId();
        expect(activeId).toBe('test-session-id');

        await saveActiveSessionId('test-session-id');
        expect(AsyncStorage.setItem).toHaveBeenCalledWith('@aotg/active_session_id', 'test-session-id');

        await saveActiveSessionId(null);
        expect(AsyncStorage.removeItem).toHaveBeenCalledWith('@aotg/active_session_id');
    });

    it('gracefully handles null native AsyncStorage module without throwing, falling back to in-memory storage', async () => {
        const nativeNullError = new Error('AsyncStorageError: Native module is null, cannot access legacy storage');
        (AsyncStorage.getItem as jest.Mock).mockRejectedValue(nativeNullError);
        (AsyncStorage.setItem as jest.Mock).mockRejectedValue(nativeNullError);
        (AsyncStorage.removeItem as jest.Mock).mockRejectedValue(nativeNullError);

        // 1. Initial load should return empty array without throwing
        const initial = await loadSessions();
        expect(initial).toEqual([]);

        // 2. Saving a session should succeed into in-memory store
        const sessionA: ChatSession = {
            id: 'session-a',
            title: 'In Memory Session',
            createdAt: 1000,
            updatedAt: 1000,
            messages: [{ id: 'm1', role: 'user', text: 'Hello' }],
        };
        await saveSession(sessionA);

        // 3. Loading sessions should retrieve the in-memory session
        const loaded = await loadSessions();
        expect(loaded).toHaveLength(1);
        expect(loaded[0].id).toBe('session-a');
        expect(loaded[0].title).toBe('In Memory Session');

        // 4. Saving and loading active session ID in memory
        await saveActiveSessionId('session-a');
        const activeId = await loadActiveSessionId();
        expect(activeId).toBe('session-a');

        // 5. Deleting session in memory
        await deleteSession('session-a');
        const afterDelete = await loadSessions();
        expect(afterDelete).toHaveLength(0);

        // Empty prompt sets isDefaultTitle without relying on localized UI strings; explicit 'New Chat' lock is respected
        const untitled = createSession(undefined);
        expect(untitled.isDefaultTitle).toBe(true);
        expect(isUntitledSession(untitled)).toBe(true);

        await saveSession(untitled);
        await renameSession(untitled.id, 'New Chat');
        const locked = await loadSessionById(untitled.id);
        expect(locked?.titleLocked).toBe(true);
        expect(locked?.title).toBe('New Chat');
        expect(isUntitledSession(locked!)).toBe(false);
    });
});
