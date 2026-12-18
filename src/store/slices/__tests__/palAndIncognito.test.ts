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
import assistantProfilesReducer, {
  BUILT_IN_ASSISTANT_PROFILES,
  buildAssistantEffectiveSystemPrompt,
  deleteCustomAssistantProfile,
  exportAssistantProfileJson,
  hydrateAssistantProfiles,
  parseDraftedAssistantProfileJson,
  parseImportedAssistantProfileJson,
  resolveActiveAssistantProfile,
  setActiveAssistantProfile,
  upsertCustomAssistantProfile,
} from '../assistantProfilesSlice';
import * as legacyPalShim from '../palSlice';
import {
  clearIncognitoSessions,
  createSession,
  duplicateSession,
  exportAllSessionsArchiveJson,
  exportSelectedSessionsArchiveJson,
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

  it('manages built-in and custom assistant profiles cleanly in Redux', () => {
    const store = configureStore({ reducer: { pal: assistantProfilesReducer } });
    store.dispatch(setActiveAssistantProfile('pal_coder'));
    expect(store.getState().pal.activePalId).toBe('pal_coder');
    expect(legacyPalShim.selectPal).toBe(setActiveAssistantProfile);

    store.dispatch(
      upsertCustomAssistantProfile({
        id: 'pal_custom_test',
        name: 'SQL Mentor',
        systemPrompt: 'Always explain query plans.',
        temperature: 5, // clamps to 2
      }),
    );
    expect(store.getState().pal.customPals[0].temperature).toBe(2);

    store.dispatch(setActiveAssistantProfile('pal_custom_test'));
    const active = resolveActiveAssistantProfile(store.getState().pal.activePalId, store.getState().pal.customPals);
    expect(active.name).toBe('SQL Mentor');

    // Deleting active custom profile resets activePalId back to default
    store.dispatch(deleteCustomAssistantProfile('pal_custom_test'));
    expect(store.getState().pal.activePalId).toBe('pal_default');

    store.dispatch(hydrateAssistantProfiles({ activePalId: 'nonexistent', customPals: [] }));
    expect(store.getState().pal.activePalId).toBe(BUILT_IN_ASSISTANT_PROFILES[0].id);
    expect(BUILT_IN_ASSISTANT_PROFILES[0].name).toBe('General assistant');

    // Rich roleplay fields + JSON export/import round-trip + legacy compatibility + AI draft parser
    store.dispatch(
      upsertCustomAssistantProfile({
        id: 'pal_rp_test',
        name: 'Detective Vega',
        kind: 'roleplay',
        greeting: 'Rain lashes the window. What case do we have?',
        suggestedPrompts: ['Inspect the ledger', 'Check alibi timelines'],
        accentColor: '#3B82F6',
        topK: 32,
        topP: 0.9,
        systemPrompt: 'Respond sharply in character.',
        roleplayFields: {
          aiRole: 'Lead Detective',
          userRole: 'Partner',
          world: '1990s Neo-Noir harbor precinct',
        },
      }),
    );
    const rp = resolveActiveAssistantProfile('pal_rp_test', store.getState().pal.customPals);
    expect(buildAssistantEffectiveSystemPrompt(rp)).toContain('Your Role: Lead Detective');
    expect(buildAssistantEffectiveSystemPrompt(rp)).toContain('Respond sharply in character.');
    const exportedJson = exportAssistantProfileJson(rp);
    expect(JSON.parse(exportedJson).format).toBe('assistant_profile_v1');
    const parsedImport = parseImportedAssistantProfileJson(exportedJson);
    expect(parsedImport.kind).toBe('roleplay');
    expect(parsedImport.suggestedPrompts).toEqual(['Inspect the ledger', 'Check alibi timelines']);

    // Legacy export format & error cases
    const legacyProfile = parseImportedAssistantProfileJson(
      JSON.stringify({ format: 'aotg_pal_v1', name: 'Legacy Helper', systemPrompt: 'Be helpful.' }),
    );
    expect(legacyProfile.name).toBe('Legacy Helper');
    expect(() => parseImportedAssistantProfileJson('{invalid')).toThrow(
      'This file isn’t valid JSON. Check the file or choose another one.',
    );
    expect(() => parseImportedAssistantProfileJson(JSON.stringify({ systemPrompt: 'Missing name' }))).toThrow(
      'This profile needs a name. Add one to the file and try again.',
    );

    const drafted = parseDraftedAssistantProfileJson(
      '```json\n{"description":"Code helper","systemPrompt":"Write Rust safely.","greeting":"Hi!","suggestedPrompts":["Check ownership"]}\n```',
      'Rust Coach',
    );
    expect(drafted.systemPrompt).toBe('Write Rust safely.');
    expect(drafted.suggestedPrompts).toEqual(['Check ownership']);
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
    expect(JSON.parse(archiveJson).format).toBe('chat_backup_v1');
    expect(archiveJson).toContain('Regular persistent question');
    expect(archiveJson).not.toContain('Secret incognito prompt');

    clearIncognitoSessions();
    expect(isIncognitoSessionId(incognito.id)).toBe(false);

    // Clear fallback store and re-import archive (supports both new and legacy formats)
    resetMemoryStoreForTesting();
    asyncStore.clear();
    const res = await importSessionsArchiveJson(archiveJson);
    expect(res.importedCount).toBe(1);
    const legacyRes = await importSessionsArchiveJson(
      JSON.stringify({ format: 'aotg_backup_v1', sessions: [regular] }),
    );
    expect(legacyRes.importedCount).toBe(1);
    await expect(importSessionsArchiveJson(JSON.stringify({ hello: 'world' }))).rejects.toThrow(
      'This file doesn’t contain a list of chats. Choose a chat backup and try again.',
    );
    const restored = await loadSessions();
    expect(restored.some((s) => s.id === regular.id)).toBe(true);

    // Duplicate session & selective archive export
    const copy = await duplicateSession(regular.id);
    expect(copy).not.toBeNull();
    expect(copy?.id).not.toBe(regular.id);
    expect(copy?.title).toContain('(Copy)');
    expect(copy?.messages).toHaveLength(1);

    const selectiveJson = await exportSelectedSessionsArchiveJson([regular.id, copy!.id, 'missing_id']);
    const parsedSelective = JSON.parse(selectiveJson);
    expect(parsedSelective.sessionCount).toBe(2);
  });
});
