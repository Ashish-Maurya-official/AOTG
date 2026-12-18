const mockAsyncMap = new Map<string, string>();
const mockSecureMap = new Map<string, string>();
let mockKeystoreAvailable = true;

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockAsyncMap.get(key) ?? null),
    setItem: jest.fn(async (key: string, val: string) => {
      mockAsyncMap.set(key, val);
    }),
  },
}));

const mockSaveSecureToken = jest.fn(async (k: string, v: string) => {
  if (!mockKeystoreAvailable) return false;
  mockSecureMap.set(k, v);
  return true;
});
const mockGetSecureToken = jest.fn(async (k: string) => {
  if (!mockKeystoreAvailable) return '';
  return mockSecureMap.get(k) ?? '';
});
const mockDeleteSecureToken = jest.fn(async (k: string) => {
  if (!mockKeystoreAvailable) return false;
  mockSecureMap.delete(k);
  return true;
});

jest.mock('../../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage', () => ({
  __esModule: true,
  default: {
    saveSecureToken: (k: string, v: string) => mockSaveSecureToken(k, v),
    getSecureToken: (k: string) => mockGetSecureToken(k),
    deleteSecureToken: (k: string) => mockDeleteSecureToken(k),
  },
}));

import {
  resetWebSearchSettingsForTests,
  saveWebSearchSettings,
  WEB_BYOK_KEYSTORE_KEY,
} from '../webProviders';

describe('webProviders secure credential storage', () => {
  beforeEach(() => {
    mockAsyncMap.clear();
    mockSecureMap.clear();
    mockKeystoreAvailable = true;
    jest.clearAllMocks();
    resetWebSearchSettingsForTests();
  });

  it('stores BYOK API key in Keystore and never serializes it to AsyncStorage', async () => {
    const saved = await saveWebSearchSettings({
      byokProvider: 'tavily',
      byokApiKey: '  tvly-secret-key-123  ',
      deepResearchEnabled: true,
      jinaReaderEnabled: true,
    });

    expect(saved.byokApiKey).toBe('tvly-secret-key-123');
    expect(saved.keyStoredInKeystore).toBe(true);
    expect(saved.keySaveFailed).toBeUndefined();
    expect(mockSaveSecureToken).toHaveBeenCalledWith(WEB_BYOK_KEYSTORE_KEY, 'tvly-secret-key-123');

    const storedJson = mockAsyncMap.get('@aotg/web_search_settings_v1') || '{}';
    const parsed = JSON.parse(storedJson);
    expect(parsed.byokProvider).toBe('tavily');
    expect(parsed.deepResearchEnabled).toBe(true);
    expect(parsed.jinaReaderEnabled).toBe(true);
    expect(parsed.byokApiKey).toBeUndefined();
    expect(storedJson).not.toContain('tvly-secret-key-123');

    const cleared = await saveWebSearchSettings({ byokApiKey: '' });
    expect(cleared.byokApiKey).toBe('');
    expect(cleared.keyStoredInKeystore).toBe(false);
    expect(mockDeleteSecureToken).toHaveBeenCalledWith(WEB_BYOK_KEYSTORE_KEY);
  });

  it('migrates legacy plaintext AsyncStorage key into Keystore and strips AsyncStorage', async () => {
    mockAsyncMap.set(
      '@aotg/web_search_settings_v1',
      JSON.stringify({
        deepResearchEnabled: true,
        byokProvider: 'brave',
        byokApiKey: 'brave-legacy-token',
        jinaReaderEnabled: false,
      }),
    );
    resetWebSearchSettingsForTests();
    // Force full reload from storage
    const loaded = await (async () => {
      jest.resetModules();
      const freshMod = require('../webProviders');
      return freshMod.loadWebSearchSettings();
    })();

    expect(loaded.byokProvider).toBe('brave');
    expect(loaded.byokApiKey).toBe('brave-legacy-token');
    expect(loaded.keyStoredInKeystore).toBe(true);
    expect(mockSecureMap.get(WEB_BYOK_KEYSTORE_KEY)).toBe('brave-legacy-token');

    const rewritten = mockAsyncMap.get('@aotg/web_search_settings_v1') || '';
    expect(rewritten).not.toContain('brave-legacy-token');
    expect(JSON.parse(rewritten).byokApiKey).toBeUndefined();
  });

  it('reports keySaveFailed when Keystore is unavailable without falling back to plaintext AsyncStorage', async () => {
    mockKeystoreAvailable = false;
    const saved = await saveWebSearchSettings({
      byokProvider: 'exa',
      byokApiKey: 'exa-unpersisted-secret',
    });

    expect(saved.keySaveFailed).toBe(true);
    expect(saved.keyStoredInKeystore).toBe(false);
    expect(saved.byokApiKey).toBe('');
    const storedJson = mockAsyncMap.get('@aotg/web_search_settings_v1') || '{}';
    expect(storedJson).not.toContain('exa-unpersisted-secret');
  });
});
