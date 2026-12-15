const asyncStore = new Map<string, string>();
const mockSetItem = jest.fn(async (k: string, v: string) => {
  asyncStore.set(k, v);
});
const mockGetItem = jest.fn(async (k: string) => asyncStore.get(k) ?? null);
const mockRemoveItem = jest.fn(async (k: string) => {
  asyncStore.delete(k);
});

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: (k: string) => mockGetItem(k),
    setItem: (k: string, v: string) => mockSetItem(k, v),
    removeItem: (k: string) => mockRemoveItem(k),
  },
}));

jest.mock('../../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage', () => ({
  __esModule: true,
  default: null,
}));

import { configureStore } from '@reduxjs/toolkit';
import palReducer, {
  BUILT_IN_PALS,
  deleteCustomPal,
  hydratePals,
  resolveActivePal,
  selectPal,
  upsertCustomPal,
} from '../palSlice';
import {
  clearIncognitoSessions,
  createSession,
  exportAllSessionsArchiveJson,
  importSessionsArchiveJson,
  isIncognitoSessionId,
  loadSessions,
  resetMemoryStoreForTesting,
  saveSession,
} from '../../../services/chatStorageService';

describe('palSlice & Incognito / Bulk Backup storage', () => {
  beforeEach(() => {
    asyncStore.clear();
    jest.clearAllMocks();
    resetMemoryStoreForTesting();
  });

  it('manages built-in and custom personas cleanly in Redux', () => {
    const store = configureStore({ reducer: { pal: palReducer } });
    store.dispatch(selectPal('pal_coder'));
    expect(store.getState().pal.activePalId).toBe('pal_coder');

    store.dispatch(
      upsertCustomPal({
        id: 'pal_custom_test',
        name: 'SQL Mentor',
        systemPrompt: 'Always explain query plans.',
        temperature: 5, // clamps to 2
      }),
    );
    expect(store.getState().pal.customPals[0].temperature).toBe(2);

    store.dispatch(selectPal('pal_custom_test'));
    const active = resolveActivePal(store.getState().pal.activePalId, store.getState().pal.customPals);
    expect(active.name).toBe('SQL Mentor');

    // Deleting active custom pal resets activePalId back to default
    store.dispatch(deleteCustomPal('pal_custom_test'));
    expect(store.getState().pal.activePalId).toBe('pal_default');

    store.dispatch(hydratePals({ activePalId: 'nonexistent', customPals: [] }));
    expect(store.getState().pal.activePalId).toBe(BUILT_IN_PALS[0].id);
  });

  it('keeps incognito sessions memory-only and supports bulk JSON backup excluding incognito', async () => {
    const regular = createSession(
      { id: 'u1', role: 'user', text: 'Regular persistent question' },
      'Gemma 4',
      'GPU',
    );
    await saveSession(regular);
    mockSetItem.mockClear();

    const incognito = createSession(
      { id: 'u2', role: 'user', text: 'Secret incognito prompt' },
      'Gemma 4',
      'GPU',
      { incognito: true },
    );
    await saveSession(incognito);

    expect(isIncognitoSessionId(incognito.id)).toBe(true);
    expect(mockSetItem).not.toHaveBeenCalled();

    const archiveJson = await exportAllSessionsArchiveJson();
    expect(archiveJson).toContain('Regular persistent question');
    expect(archiveJson).not.toContain('Secret incognito prompt');

    clearIncognitoSessions();
    expect(isIncognitoSessionId(incognito.id)).toBe(false);

    // Clear fallback store and re-import archive
    resetMemoryStoreForTesting();
    asyncStore.clear();
    const res = await importSessionsArchiveJson(archiveJson);
    expect(res.importedCount).toBe(1);
    const restored = await loadSessions();
    expect(restored.some((s) => s.id === regular.id)).toBe(true);
  });
});
