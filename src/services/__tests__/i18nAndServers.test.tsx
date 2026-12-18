import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Platform } from 'react-native';

const mockAsyncStore = new Map<string, string>();
const mockSecureStore = new Map<string, string>();

const mockStartLocalServer = jest.fn(async (port: number, allowLan: boolean, _token: string) => ({
  running: true,
  port,
  allowLan,
  host: allowLan ? '0.0.0.0' : '127.0.0.1',
  url: `http://127.0.0.1:${port}/v1`,
  modelLoaded: true,
  modelName: 'gemma-4-E2B',
}));
const mockStopLocalServer = jest.fn(async () => true);
const mockGetLocalServerStatus = jest.fn(async () => ({
  running: false,
  port: 11435,
  allowLan: false,
  host: '127.0.0.1',
  url: 'http://127.0.0.1:11435/v1',
  modelLoaded: false,
  modelName: '',
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (k: string) => mockAsyncStore.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => {
      mockAsyncStore.set(k, v);
    }),
    removeItem: jest.fn(async (k: string) => {
      mockAsyncStore.delete(k);
    }),
  },
}));

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    cancelAnimation: jest.fn(),
  };
});

jest.mock('react-native-svg', () => {
  const ReactLib = require('react');
  class MockSvg extends ReactLib.Component<Record<string, unknown>> {
    render() {
      return ReactLib.createElement('SvgMock', this.props, this.props.children);
    }
  }
  return { __esModule: true, default: MockSvg, Path: MockSvg };
});

jest.mock('../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage', () => ({
  __esModule: true,
  default: {
    saveSecureToken: jest.fn(async (k: string, v: string) => {
      mockSecureStore.set(k, v);
      return true;
    }),
    getSecureToken: jest.fn(async (k: string) => mockSecureStore.get(k) ?? ''),
    deleteSecureToken: jest.fn(async (k: string) => {
      mockSecureStore.delete(k);
      return true;
    }),
  },
}));

jest.mock('../../native/turbo_modules/LLM/NativeLLM', () => ({
  __esModule: true,
  default: {
    startLocalServer: (port: number, allowLan: boolean, token: string) =>
      mockStartLocalServer(port, allowLan, token),
    stopLocalServer: () => mockStopLocalServer(),
    getLocalServerStatus: () => mockGetLocalServerStatus(),
  },
}));

jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: {
    setString: jest.fn(),
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 16, bottom: 16, left: 0, right: 0 }),
}));

jest.mock('../../theme/ThemeProvider', () => ({
  useTheme: () => ({
    mode: 'dark',
    colors: {
      background: '#000000',
      card: '#111111',
      text: '#FFFFFF',
      secondaryText: '#A1A1AA',
      border: '#27272A',
      primary: '#2563EB',
    },
  }),
}));

jest.mock('react-redux', () => ({
  useSelector: (selector: (s: any) => any) =>
    selector({
      theme: { themeMode: 'dark', locale: 'en' },
    }),
}));

import {
  APP_LOCALES,
  DICTIONARIES,
  EN_DICT,
  formatPlural,
  getResponseToneLabel,
  getStreamingModeLabel,
  isRtlLocale,
  translate,
} from '../../i18n';
import themeReducer, {
  LOCALE_STORAGE_KEY,
  loadPersistedLocale,
  setAppLocale,
} from '../../store/slices/themeSlice';
import {
  generateRandomApiToken,
  getLocalApiServerStatus,
  getOrCreateLocalApiToken,
  getOrCreateLocalApiTokenWithStatus,
  loadLocalApiServerConfig,
  rotateLocalApiToken,
  saveLocalApiServerConfig,
  startLocalApiServer,
  stopLocalApiServer,
} from '../localApiServerService';
import {
  fetchRemoteServerModels,
  loadRemoteServerApiKey,
  loadRemoteServersState,
  normalizeOpenAiBaseUrl,
  parseOpenAiSseChunkLines,
  saveRemoteServerApiKey,
  saveRemoteServersState,
  streamRemoteChatCompletion,
  subscribeRemoteServersChanged,
} from '../remoteServerService';
import ApiServerModal from '../../components/ApiServerModal';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe('Step 8: i18n, local HTTP server & remote OpenAI client', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockAsyncStore.clear();
    mockSecureStore.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('supports EN/HI/ES/AR localization, RTL flag for Arabic, and Redux locale persistence', async () => {
    expect(APP_LOCALES.map(l => l.code)).toEqual(['en', 'hi', 'es', 'ar']);
    expect(translate('en', 'catAppearance')).toBe('Appearance');
    expect(translate('hi', 'catAppearance')).not.toBe('Appearance');
    expect(translate('es', 'catAppearance')).toBe('Apariencia');
    expect(translate('ar', 'catAppearance')).not.toBe('Appearance');
    expect(isRtlLocale('ar')).toBe(true);
    expect(isRtlLocale('en')).toBe(false);

    const updated = themeReducer({ themeMode: 'system', locale: 'en' }, setAppLocale('ar'));
    expect(updated.locale).toBe('ar');
    expect(mockAsyncStore.get(LOCALE_STORAGE_KEY)).toBe('ar');

    expect(await loadPersistedLocale()).toBe('ar');

    // Placeholder interpolation, locale-aware plurals, enum label mapping & dictionary parity
    expect(translate('en', 'serverStatusFormat', { name: 'Local' })).toBe('Server · Local');
    expect(translate('hi', 'thinkingForLabel', { duration: '4s' })).toContain('4s');
    expect(formatPlural('en', 1, { one: '{count} chat', other: '{count} chats' })).toBe('1 chat');
    expect(formatPlural('en', 3, { one: '{count} chat', other: '{count} chats' })).toBe('3 chats');
    expect(formatPlural('ar', 0, { zero: 'لا جلسات', one: 'جلسة', two: 'جلستان', few: '{count} جلسات', other: '{count} جلسة' })).toBe('لا جلسات');
    expect(formatPlural('ar', 5, { zero: 'لا جلسات', one: 'جلسة', two: 'جلستان', few: '{count} جلسات', other: '{count} جلسة' })).toBe('5 جلسات');
    expect(getStreamingModeLabel('Smooth Typewriter', 'es')).toBe('Flujo continuo');
    expect(getResponseToneLabel('concise', 'en')).toBe('Concise');

    const enKeys = Object.keys(EN_DICT).sort();
    for (const loc of APP_LOCALES) {
      expect(Object.keys(DICTIONARIES[loc.code]).sort()).toEqual(enKeys);
    }
  });

  it('creates/rotates Keystore tokens and controls native Android HTTP server', async () => {
    const tok1 = generateRandomApiToken();
    expect(tok1.startsWith('aotg_')).toBe(true);
    expect(tok1.length).toBeGreaterThanOrEqual(24);

    const createdInfo = await getOrCreateLocalApiTokenWithStatus();
    expect(createdInfo.persistedInKeystore).toBe(true);
    const created = createdInfo.token;
    expect(created.startsWith('aotg_')).toBe(true);
    expect(await getOrCreateLocalApiToken()).toBe(created);

    const rotated = await rotateLocalApiToken();
    expect(rotated).not.toBe(created);

    await saveLocalApiServerConfig({ port: 12000, allowLan: true });
    expect(await loadLocalApiServerConfig()).toEqual({ port: 12000, allowLan: true });

    const prevOs = Platform.OS;
    (Platform as any).OS = 'android';
    try {
      await expect(startLocalApiServer({ port: 12000, allowLan: false }, '   ')).rejects.toThrow(/token/i);
      const started = await startLocalApiServer({ port: 12000, allowLan: true }, rotated);
      expect(started.running).toBe(true);
      expect(mockStartLocalServer).toHaveBeenCalledWith(12000, true, rotated);
      expect(await getLocalApiServerStatus()).not.toBeNull();
      expect(await stopLocalApiServer()).toBe(true);
      expect(mockStopLocalServer).toHaveBeenCalled();
    } finally {
      (Platform as any).OS = prevOs;
    }
  });

  it('normalizes OpenAI URLs, parses SSE chunks, notifies listeners, and streams remote replies', async () => {
    expect(normalizeOpenAiBaseUrl('http://192.168.1.50:11434')).toBe('http://192.168.1.50:11434/v1');
    expect(normalizeOpenAiBaseUrl('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1');
    expect(normalizeOpenAiBaseUrl('ftp://invalid')).toBe('');

    const sseText =
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":" world"}}]}\n' +
      'data: [DONE]\n';
    const parsed = parseOpenAiSseChunkLines(sseText, 0);
    expect(parsed.deltas).toEqual(['Hello', ' world']);
    expect(parsed.done).toBe(true);

    await saveRemoteServerApiKey('prof1', 'sk-secret-123');
    expect(await loadRemoteServerApiKey('prof1')).toBe('sk-secret-123');

    const listener = jest.fn();
    const unsub = subscribeRemoteServersChanged(listener);
    await saveRemoteServersState({
      enabled: true,
      activeProfileId: 'prof1',
      activeModelId: 'llama3.2',
      profiles: [
        {
          id: 'prof1',
          name: 'Ollama',
          preset: 'ollama',
          baseUrl: 'http://127.0.0.1:11434/v1',
          defaultModelId: 'llama3.2',
          hasApiKey: true,
        },
      ],
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect((await loadRemoteServersState()).activeModelId).toBe('llama3.2');
    unsub();

    globalThis.fetch = jest.fn(async (url: any) => {
      if (String(url).endsWith('/models')) {
        return {
          ok: true,
          json: async () => ({ data: [{ id: 'llama3.2' }, { id: 'qwen2.5' }] }),
        } as any;
      }
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'Remote hi!' } }] }),
      } as any;
    }) as any;

    const models = await fetchRemoteServerModels('http://127.0.0.1:11434', 'sk-secret-123');
    expect(models).toEqual(['llama3.2', 'qwen2.5']);

    // Force non-XHR fetch path in test env to verify completion flow cleanly
    const origXhr = (globalThis as any).XMLHttpRequest;
    (globalThis as any).XMLHttpRequest = undefined;
    try {
      const tokens: string[] = [];
      const res = await streamRemoteChatCompletion({
        baseUrl: 'http://127.0.0.1:11434',
        apiKey: 'sk-secret-123',
        model: 'llama3.2',
        messages: [{ role: 'user', content: 'Hi' }],
        onToken: t => tokens.push(t),
      });
      expect(res.text).toBe('Remote hi!');
      expect(tokens).toEqual(['Remote hi!']);
    } finally {
      (globalThis as any).XMLHttpRequest = origXhr;
    }
  });

  it('renders ApiServerModal remote & local tabs and requires confirmation before routing to a saved server', async () => {
    const { Alert } = require('react-native');
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    globalThis.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ data: [{ id: 'gemma3:4b' }] }),
    })) as any;

    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(<ApiServerModal visible={true} onClose={jest.fn()} initialTab="remote" />);
      await Promise.resolve();
    });

    const saveBtn = tree.root.findByProps({ testID: 'remote-test-save-btn' });
    await act(async () => {
      await saveBtn.props.onPress();
    });

    // Test & save keeps remote routing disabled until confirmed by the user
    const saved = await loadRemoteServersState();
    expect(saved.enabled).toBe(false);
    expect(saved.activeModelId).toBe('gemma3:4b');
    expect(saved.profiles.length).toBe(1);

    const profileId = saved.profiles[0].id;
    const useBtn = tree.root.findByProps({ testID: `remote-use-server-${profileId}` });
    await act(async () => {
      useBtn.props.onPress();
    });

    expect(alertSpy).toHaveBeenCalled();
    const lastAlert = alertSpy.mock.calls[alertSpy.mock.calls.length - 1];
    expect(String(lastAlert[0])).toContain('for chat?');
    expect(String(lastAlert[1])).toContain('127.0.0.1:11434');
    const confirmAction = (lastAlert[2] as Array<{ text: string; onPress?: () => void }>)?.find(
      (b) => b.text === 'Use server',
    );
    expect(confirmAction).toBeDefined();
    await act(async () => {
      confirmAction?.onPress?.();
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    });

    const activated = await loadRemoteServersState();
    expect(activated.enabled).toBe(true);
    expect(activated.activeProfileId).toBe(profileId);
    alertSpy.mockRestore();

    const localTab = tree.root.findByProps({ testID: 'api-tab-local' });
    await act(async () => {
      localTab.props.onPress();
    });
    expect(tree.root.findByProps({ testID: 'local-server-port-input' })).toBeTruthy();

    await act(async () => {
      tree.unmount();
    });
  });
});
