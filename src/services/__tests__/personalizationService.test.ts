import AsyncStorage from '@react-native-async-storage/async-storage';
import { configureStore } from '@reduxjs/toolkit';
import NativeChatMemoryStorage from '../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage';
import {
  DEFAULT_PERSONALIZATION_STATE,
  MAX_MEMORIES,
  MEMORY_EXPORT_FORMAT,
  PERSONALIZATION_STORAGE_KEY,
  UserMemoryItem,
  UserPersonalizationState,
  computeMemorySimilarity,
  extractExplicitMemoryCue,
  findMatchingMemoryIds,
  hasDurablePersonalSignal,
  loadPersonalizationState,
  mergeImportedPersonalization,
  mergeMemoryItem,
  parseExtractedMemoriesJson,
  parsePersonalizationImport,
  resetPersonalizationStoreForTesting,
  sanitizePersonalizationState,
  savePersonalizationState,
  serializePersonalizationExport,
} from '../personalizationService';
import personalizationReducer, {
  clearAllMemories,
  deleteMemoriesByIds,
  deleteMemory,
  hydratePersonalization,
  importPersonalizationBundle,
  resetPersonalization,
  setAutoExtractEnabled,
  setCustomInstructions,
  setPersonalizationEnabled,
  togglePinMemory,
  updateUserProfile,
  upsertMemory,
} from '../../store/slices/personalizationSlice';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
}));

jest.mock('../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage', () => ({
  __esModule: true,
  default: undefined,
}));

const asyncStorageMock = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
const nativeModuleHost = require('../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage');

function createTestStore() {
  return configureStore({
    reducer: {
      personalization: personalizationReducer,
    },
  });
}

describe('personalizationService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    nativeModuleHost.default = undefined;
    resetPersonalizationStoreForTesting();
    asyncStorageMock.getItem.mockResolvedValue(null);
    asyncStorageMock.setItem.mockResolvedValue(undefined);
    asyncStorageMock.removeItem.mockResolvedValue(undefined);
  });

  it('extracts explicit remember, style, set_name, and forget cues accurately', () => {
    expect(extractExplicitMemoryCue('Please remember that I am building the AOTG Android app.')).toEqual({
      action: 'remember',
      text: 'I am building the AOTG Android app',
      category: 'project',
    });

    expect(extractExplicitMemoryCue('Remember I prefer concise bullet answers')).toEqual({
      action: 'remember',
      text: 'I prefer concise bullet answers',
      category: 'preference',
    });

    expect(extractExplicitMemoryCue('From now on, always respond in TypeScript first.')).toEqual({
      action: 'remember',
      text: 'always respond in TypeScript first',
      category: 'style',
    });

    expect(extractExplicitMemoryCue('Call me Ashish!')).toEqual({
      action: 'set_name',
      text: 'Ashish',
      category: 'fact',
    });

    expect(extractExplicitMemoryCue('Please forget my note about PostgreSQL.')).toEqual({
      action: 'forget',
      text: 'PostgreSQL',
      category: 'fact',
    });

    expect(extractExplicitMemoryCue('What is the weather in Tokyo tomorrow?')).toBeNull();
  });

  it('detects durable personal signals while filtering general questions', () => {
    expect(hasDurablePersonalSignal("I'm a mobile engineer living in Bengaluru")).toBe(true);
    expect(hasDurablePersonalSignal('My preferred language is Rust for systems work')).toBe(true);
    expect(hasDurablePersonalSignal('always reply with short examples')).toBe(true);

    expect(hasDurablePersonalSignal('Hi')).toBe(false);
    expect(hasDurablePersonalSignal('What is SQLite FTS4 indexing?')).toBe(false);
    expect(hasDurablePersonalSignal('How do async promises resolve in JS?')).toBe(false);
  });

  it('parses extracted memory JSON safely after stripping thinking blocks and fences', () => {
    const raw = `<think>Extracting durable user traits...</think>
\`\`\`json
{
  "add": [
    { "text": "Works on offline-first React Native apps", "category": "project" },
    { "text": "Prefers concise technical explanations", "category": "preference" },
    { "text": "Third item should be capped", "category": "fact" }
  ],
  "remove": ["mem_old_1", ""]
}
\`\`\``;

    expect(parseExtractedMemoriesJson(raw)).toEqual({
      add: [
        { text: 'Works on offline-first React Native apps', category: 'project' },
        { text: 'Prefers concise technical explanations', category: 'preference' },
      ],
      remove: ['mem_old_1'],
    });

    const gemmaRaw = `<|channel>thought\nChecking facts\n<channel|>{"add": ["Uses Android SQLite"], "remove": []}`;
    expect(parseExtractedMemoriesJson(gemmaRaw)).toEqual({
      add: [{ text: 'Uses Android SQLite', category: 'fact' }],
      remove: [],
    });

    expect(parseExtractedMemoriesJson('not json at all')).toEqual({ add: [], remove: [] });
  });

  it('deduplicates near-identical memories and preserves pinned items up to MAX_MEMORIES', () => {
    expect(
      computeMemorySimilarity('Prefers TypeScript and React Native', 'Prefers TypeScript and React Native'),
    ).toBe(1);

    const existing: UserMemoryItem[] = [
      {
        id: 'mem_1',
        text: 'Prefers concise React Native TypeScript code examples',
        category: 'preference',
        pinned: true,
        source: 'explicit',
        createdAt: 1000,
        updatedAt: 1000,
      },
    ];

    const deduped = mergeMemoryItem(existing, {
      text: 'Prefers concise React Native TypeScript code examples always',
      category: 'style',
      source: 'auto',
      updatedAt: 2000,
    });
    expect(deduped).toHaveLength(1);
    expect(deduped[0].id).toBe('mem_1');
    expect(deduped[0].pinned).toBe(true);
    expect(deduped[0].updatedAt).toBe(2000);

    let capped: UserMemoryItem[] = [
      {
        id: 'pinned_oldest',
        text: 'Critical pinned context about architecture',
        category: 'project',
        pinned: true,
        source: 'manual',
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const domains = ['kotlin', 'swift', 'python', 'rust', 'golang', 'sql', 'chess', 'espresso'];
    const objects = ['compiler', 'shader', 'garden', 'notebook', 'bicycle', 'studio'];
    for (let i = 0; i < MAX_MEMORIES + 5; i += 1) {
      const d = domains[i % domains.length];
      const o = objects[Math.floor(i / domains.length) % objects.length];
      capped = mergeMemoryItem(capped, {
        id: `unpinned_${i}`,
        text: `Enjoys ${d} ${o} batch${i + 10}`,
        category: 'fact',
        source: 'auto',
        createdAt: 100 + i,
        updatedAt: 100 + i,
      });
    }
    expect(capped).toHaveLength(MAX_MEMORIES);
    expect(capped[0].id).toBe('pinned_oldest');
  });

  it('matches memories for forgetting by substring or token overlap', () => {
    const memories: UserMemoryItem[] = [
      {
        id: 'm1',
        text: 'Works on project Phoenix using Kotlin',
        category: 'project',
        source: 'explicit',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'm2',
        text: 'Drinks espresso every morning',
        category: 'fact',
        source: 'auto',
        createdAt: 2,
        updatedAt: 2,
      },
    ];

    expect(findMatchingMemoryIds(memories, 'Phoenix')).toEqual(['m1']);
    expect(findMatchingMemoryIds(memories, 'Kotlin project')).toEqual(['m1']);
    expect(findMatchingMemoryIds(memories, 'quantum physics')).toEqual([]);
  });

  it('classifies generic project intent memories without relying on brand keywords', () => {
    expect(extractExplicitMemoryCue('Remember that I am working on an offline-first CRM codebase')).toEqual({
      action: 'remember',
      text: 'I am working on an offline-first CRM codebase',
      category: 'project',
    });
    expect(extractExplicitMemoryCue('Remember that I prefer concise replies')).toEqual({
      action: 'remember',
      text: 'I prefer concise replies',
      category: 'preference',
    });
  });

  it('serializes, validates, and merges/replaces portable MemoryExportBundle JSON', () => {
    const state: UserPersonalizationState = {
      schemaVersion: 1,
      enabled: false,
      autoExtract: false,
      displayName: 'Ashish',
      roleOrContext: 'Mobile AI Developer',
      customInstructions: 'Always cite exact file paths.',
      memories: [
        {
          id: 'mem_a',
          text: 'Uses llama.cpp locally on Android',
          category: 'project',
          pinned: true,
          source: 'explicit',
          createdAt: 100,
          updatedAt: 200,
        },
      ],
    };

    const bundle = serializePersonalizationExport(state, 55555);
    expect(MEMORY_EXPORT_FORMAT).toBe('personalization_backup_v1');
    expect(bundle.format).toBe(MEMORY_EXPORT_FORMAT);
    expect(bundle.schemaVersion).toBe(1);
    expect(bundle.exportedAt).toBe(55555);
    expect(bundle.profile).toEqual({
      displayName: 'Ashish',
      roleOrContext: 'Mobile AI Developer',
      customInstructions: 'Always cite exact file paths.',
    });

    const parsed = parsePersonalizationImport(JSON.stringify(bundle));
    expect(parsed).toEqual(bundle);

    // Backward-compatible legacy bundle import
    const legacyBundle = { ...bundle, format: 'aotg.personalization.v1' };
    expect(parsePersonalizationImport(JSON.stringify(legacyBundle))).toEqual(legacyBundle);

    expect(parsePersonalizationImport('{bad')).toBeNull();
    expect(parsePersonalizationImport(JSON.stringify({ format: 'wrong', schemaVersion: 1 }))).toBeNull();
    expect(
      parsePersonalizationImport(JSON.stringify({ format: MEMORY_EXPORT_FORMAT, schemaVersion: 2 })),
    ).toBeNull();

    const current: UserPersonalizationState = {
      schemaVersion: 1,
      enabled: true,
      autoExtract: false,
      displayName: 'Existing Name',
      roleOrContext: '',
      customInstructions: 'Keep answers brief.',
      memories: [
        {
          id: 'mem_local',
          text: 'Prefers dark mode',
          category: 'preference',
          pinned: false,
          source: 'manual',
          createdAt: 10,
          updatedAt: 10,
        },
      ],
    };

    const merged = mergeImportedPersonalization(current, parsed!, 'merge');
    expect(merged.enabled).toBe(true);
    expect(merged.autoExtract).toBe(false);
    expect(merged.displayName).toBe('Existing Name');
    expect(merged.roleOrContext).toBe('Mobile AI Developer');
    expect(merged.customInstructions).toContain('Keep answers brief.');
    expect(merged.customInstructions).toContain('Always cite exact file paths.');
    expect(merged.memories.map((m) => m.id)).toEqual(['mem_a', 'mem_local']);

    const replaced = mergeImportedPersonalization(current, parsed!, 'replace');
    expect(replaced.enabled).toBe(true);
    expect(replaced.autoExtract).toBe(false);
    expect(replaced.displayName).toBe('Ashish');
    expect(replaced.memories).toHaveLength(1);
    expect(replaced.memories[0].id).toBe('mem_a');
  });

  it('persists and loads personalization via AsyncStorage fallback cleanly', async () => {
    const empty = await loadPersonalizationState();
    expect(empty).toEqual(DEFAULT_PERSONALIZATION_STATE);

    const next = sanitizePersonalizationState({
      displayName: 'Ashish',
      roleOrContext: 'Engineer',
      customInstructions: 'No fluff',
      memories: [{ id: 'm1', text: 'Uses dark glass UI', category: 'preference', source: 'manual' }],
    });

    await savePersonalizationState(next);
    expect(asyncStorageMock.setItem).toHaveBeenCalledWith(
      PERSONALIZATION_STORAGE_KEY,
      expect.any(String),
    );

    const savedPayload = asyncStorageMock.setItem.mock.calls[0][1];
    asyncStorageMock.getItem.mockResolvedValueOnce(savedPayload);
    const loaded = await loadPersonalizationState();
    expect(loaded.displayName).toBe('Ashish');
    expect(loaded.memories).toHaveLength(1);
    expect(loaded.memories[0].text).toBe('Uses dark glass UI');
  });

  it('uses NativeChatMemoryStorage SQLite bridge and migrates legacy AsyncStorage state when available', async () => {
    const legacyState = sanitizePersonalizationState({
      displayName: 'LegacyUser',
      memories: [{ id: 'legacy_1', text: 'Legacy fact', category: 'fact', source: 'explicit' }],
    });
    const nativeMock: Partial<NonNullable<typeof NativeChatMemoryStorage>> = {
      migrateLegacyJson: jest.fn(async () => true),
      getPersonalizationJson: jest.fn(async () => JSON.stringify(legacyState)),
      savePersonalizationJson: jest.fn(async () => true),
    };
    nativeModuleHost.default = nativeMock;

    asyncStorageMock.getItem.mockResolvedValueOnce(JSON.stringify(legacyState));
    const loaded = await loadPersonalizationState();

    expect(nativeMock.migrateLegacyJson).toHaveBeenCalledWith('', '', JSON.stringify(legacyState));
    expect(asyncStorageMock.removeItem).toHaveBeenCalledWith(PERSONALIZATION_STORAGE_KEY);
    expect(nativeMock.getPersonalizationJson).toHaveBeenCalledTimes(1);
    expect(loaded.displayName).toBe('LegacyUser');

    await savePersonalizationState({ ...loaded, displayName: 'UpdatedSQLiteUser' });
    expect(nativeMock.savePersonalizationJson).toHaveBeenCalledWith(
      expect.stringContaining('UpdatedSQLiteUser'),
    );
    expect(asyncStorageMock.setItem).not.toHaveBeenCalled();
  });

  it('handles all personalizationSlice Redux actions and persists snapshots', () => {
    const store = createTestStore();

    store.dispatch(setPersonalizationEnabled(false));
    expect(store.getState().personalization.enabled).toBe(false);

    store.dispatch(setAutoExtractEnabled(false));
    expect(store.getState().personalization.autoExtract).toBe(false);

    store.dispatch(updateUserProfile({ displayName: '  Ashish ', roleOrContext: ' RN Engineer ' }));
    expect(store.getState().personalization.displayName).toBe('Ashish');
    expect(store.getState().personalization.roleOrContext).toBe('RN Engineer');

    store.dispatch(setCustomInstructions('Line 1\n\n\n\nLine 2'));
    expect(store.getState().personalization.customInstructions).toBe('Line 1\n\nLine 2');

    store.dispatch(upsertMemory({ id: 'a', text: 'First memory item', category: 'fact', source: 'manual' }));
    store.dispatch(upsertMemory({ id: 'b', text: 'Second memory item', category: 'project', source: 'explicit' }));
    store.dispatch(togglePinMemory('a'));
    expect(store.getState().personalization.memories[0].id).toBe('a');
    expect(store.getState().personalization.memories[0].pinned).toBe(true);

    store.dispatch(deleteMemoriesByIds(['b']));
    expect(store.getState().personalization.memories).toHaveLength(1);

    const exportBundle = serializePersonalizationExport({
      ...store.getState().personalization,
      displayName: 'ImportedUser',
      memories: [
        {
          id: 'imp_1',
          text: 'Imported SQLite preference',
          category: 'preference',
          source: 'manual',
          createdAt: 100,
          updatedAt: 100,
        },
      ],
    });
    store.dispatch(importPersonalizationBundle({ bundle: exportBundle, mode: 'merge' }));
    expect(store.getState().personalization.memories).toHaveLength(2);

    store.dispatch(deleteMemory('imp_1'));
    expect(store.getState().personalization.memories).toHaveLength(1);

    store.dispatch(clearAllMemories());
    expect(store.getState().personalization.memories).toEqual([]);

    store.dispatch(hydratePersonalization({ ...DEFAULT_PERSONALIZATION_STATE, displayName: 'Hydrated' }));
    expect(store.getState().personalization.displayName).toBe('Hydrated');

    store.dispatch(resetPersonalization());
    expect(store.getState().personalization).toEqual(DEFAULT_PERSONALIZATION_STATE);
  });
});
